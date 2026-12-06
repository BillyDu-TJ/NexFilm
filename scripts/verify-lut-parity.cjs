// Compare the real WebGL print-fork functions extracted from ui/main.js with
// the Rust CPU reference produced by `print_fork_parity_fixture`.
// The fixture covers negatives, positives, camera-native rolloff, >1.0
// highlight headroom, B&W neutralization, paper tint, print contrast, the
// print opacity mix, and the look-stage display-sRGB end slot.
const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const root = path.resolve(__dirname, '..');
const frontend = fs.readFileSync(path.join(root, 'ui', 'main.js'), 'utf8');
const fixtureRoot = path.join(root, 'target', 'lut-parity');
const fixturePath = path.join(fixtureRoot, 'rust-print-fork.json');

function extractTemplate(name) {
    const marker = `const ${name} = \``;
    const start = frontend.indexOf(marker);
    if (start < 0) throw new Error(`Missing ${name} in ui/main.js`);
    const contentStart = start + marker.length;
    const end = frontend.indexOf('`;', contentStart);
    if (end < 0) throw new Error(`Unterminated ${name} in ui/main.js`);
    return frontend.slice(contentStart, end);
}

function extractFunction(source, name) {
    const signatureMatch = source.match(new RegExp(`(?:float|vec3)\\s+${name}\\s*\\(`));
    const signature = signatureMatch ? signatureMatch.index : -1;
    if (signature == null || signature < 0) {
        throw new Error(`Missing ${name} in develop shader`);
    }
    const brace = source.indexOf('{', signature);
    if (brace < 0) throw new Error(`Missing body for ${name}`);
    let depth = 0;
    for (let index = brace; index < source.length; index += 1) {
        if (source[index] === '{') depth += 1;
        if (source[index] === '}') {
            depth -= 1;
            if (depth === 0) return source.slice(signature, index + 1);
        }
    }
    throw new Error(`Unterminated ${name}`);
}

const fragment = extractTemplate('fsSource');
const srgbUnclamped = extractFunction(fragment, 'srgbToLinearChannelUnclamped');
const cineonHeadroom = extractFunction(fragment, 'encodePrintCineonHeadroom');
const cameraChannelUnclamped = extractFunction(fragment, 'applyCameraDisplayGammaChannelUnclamped');
const cameraUnclamped = extractFunction(fragment, 'applyCameraDisplayGammaUnclamped');
const printFinish = extractFunction(fragment, 'applyPrintFinish');
const normalizeDomain = extractFunction(fragment, 'normalizeLutDomain');
const tetrahedral = extractFunction(fragment, 'sampleTetrahedralLut3D');

// Regenerate the Rust reference whenever the engine or shader changes.
const stale = !fs.existsSync(fixturePath)
    || fs.statSync(fixturePath).mtimeMs < fs.statSync(path.join(root, 'src', 'commands.rs')).mtimeMs
    || fs.statSync(fixturePath).mtimeMs < fs.statSync(path.join(root, 'ui', 'main.js')).mtimeMs;
if (stale) {
    const run = childProcess.spawnSync(
        'cargo',
        ['test', '--locked', '--lib', 'print_fork_parity_fixture', '--', '--nocapture'],
        { cwd: root, encoding: 'utf8', timeout: 180000 },
    );
    if (run.error) throw run.error;
    if (run.status !== 0) {
        throw new Error(`Rust print-fork fixture failed:\n${run.stdout}\n${run.stderr}`);
    }
}
const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));
assert.ok(fixture.cases.length >= 400, 'fixture does not cover the fork matrix');

function cpuCineonCode(linear) {
    const offset = 10 ** ((95 - 685) / 300);
    const scaled = Math.max(linear, 0) * (1 - offset) + offset;
    const code = (685 + 300 * Math.log10(scaled)) / 1023;
    return Math.min(1, Math.max(95 / 1023, code));
}

const headroomInputs = [0.0, 0.18, 1.0, 2.0, 4.0];
const expectedHeadroom = headroomInputs.map(cpuCineonCode);
assert.ok(
    Math.abs(expectedHeadroom[3] - 0.75718835) < 1e-7
        && Math.abs(expectedHeadroom[4] - 0.84512081) < 1e-7,
    'Cineon headroom constants drifted from the audited print model',
);

const size = fixture.lut.size;
const domainMin = [0, 0, 0];
const domainMax = [1, 1, 1];
const cases = fixture.cases;

const chromeCandidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
];
const browser = chromeCandidates.find(candidate => candidate && fs.existsSync(candidate));
if (!browser) throw new Error('Chrome or Edge was not found');

const payload = JSON.stringify({
    size,
    lut: fixture.lut.rgba,
    domainMin,
    domainMax,
    cases,
    headroomInputs,
    expectedHeadroom,
    srgbUnclamped,
    cineonHeadroom,
    cameraChannelUnclamped,
    cameraUnclamped,
    printFinish,
    normalizeDomain,
    tetrahedral,
}).replaceAll('<', '\\u003c');

const targetRoot = path.join(root, 'target');
fs.mkdirSync(targetRoot, { recursive: true });
const tempDir = fs.mkdtempSync(path.join(targetRoot, 'verify-lut-parity-'));
const htmlPath = path.join(tempDir, 'parity.html');
const html = `<!doctype html><meta charset="utf-8"><canvas id="c" width="1" height="1"></canvas>
<script type="application/json" id="spec">${payload}</script>
<pre id="result">pending</pre>
<script>
const spec = JSON.parse(document.getElementById('spec').textContent);
const output = document.getElementById('result');
function finish(value) { output.textContent = JSON.stringify(value); }
const gl = document.getElementById('c').getContext('webgl2', { antialias: false });
if (!gl) {
    finish({ ok: false, error: 'WebGL2 unavailable' });
} else if (!gl.getExtension('EXT_color_buffer_float')) {
    finish({ ok: false, error: 'EXT_color_buffer_float unavailable' });
} else {
    const compile = (type, source) => {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
            throw new Error(gl.getShaderInfoLog(shader) || 'shader compile failed');
        }
        return shader;
    };
    let fragmentSource = null;
    try {
        const vertexSource = \`#version 300 es
        void main() {
            vec2 position = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)) * 2.0 - 1.0;
            gl_Position = vec4(position, 0.0, 1.0);
        }\`;
        fragmentSource = \`#version 300 es
        precision highp float;
        precision highp sampler3D;
        uniform sampler3D u_lut3d;
        uniform vec3 u_lut_domain_min;
        uniform vec3 u_lut_domain_max;
        uniform vec3 u_work;
        uniform vec3 u_base_display;
        uniform vec3 u_baseline;
        uniform float u_inv_gamma;
        uniform float u_opacity;
        uniform float u_print_paper_tint;
        uniform float u_print_contrast;
        uniform int u_positive;
        uniform int u_camera_native;
        uniform int u_bw;
        uniform int u_stage;
        uniform int u_pass;
        out vec4 outColor;
        float getLuma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
        \${spec.srgbUnclamped}
        \${spec.cineonHeadroom}
        \${spec.cameraChannelUnclamped}
        \${spec.cameraUnclamped}
        \${spec.printFinish}
        \${spec.normalizeDomain}
        \${spec.tetrahedral}
        void main() {
            if (u_pass == 0) {
                outColor = vec4(encodePrintCineonHeadroom(u_work), 1.0);
                return;
            }
            if (u_stage == 0) {
                vec3 look_color = sampleTetrahedralLut3D(clamp(u_baseline, 0.0, 1.0));
                outColor = vec4(mix(u_baseline, look_color, u_opacity), 1.0);
                return;
            }
            vec3 print_linear;
            if (u_positive == 1) {
                print_linear = pow(max(u_work, vec3(0.0)), vec3(u_inv_gamma));
                if (u_bw == 1) print_linear = vec3(getLuma(print_linear));
            } else {
                vec3 unrolled = u_camera_native == 1
                    ? applyCameraDisplayGammaUnclamped(max(u_work, vec3(0.0)), u_inv_gamma)
                    : pow(max(u_work, vec3(0.0)), vec3(u_inv_gamma));
                if (u_bw == 1) unrolled = vec3(getLuma(unrolled));
                print_linear = vec3(
                    srgbToLinearChannelUnclamped(unrolled.r),
                    srgbToLinearChannelUnclamped(unrolled.g),
                    srgbToLinearChannelUnclamped(unrolled.b)
                );
            }
            vec3 lut_in = encodePrintCineonHeadroom(print_linear);
            vec3 print_display = sampleTetrahedralLut3D(lut_in);
            outColor = vec4(
                applyPrintFinish(mix(u_base_display, print_display, u_opacity)),
                1.0
            );
        }\`;
        const program = gl.createProgram();
        gl.attachShader(program, compile(gl.VERTEX_SHADER, vertexSource));
        gl.attachShader(program, compile(gl.FRAGMENT_SHADER, fragmentSource));
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
            throw new Error(gl.getProgramInfoLog(program) || 'link failed');
        }
        gl.useProgram(program);
        gl.uniform3fv(gl.getUniformLocation(program, 'u_lut_domain_min'), spec.domainMin);
        gl.uniform3fv(gl.getUniformLocation(program, 'u_lut_domain_max'), spec.domainMax);

        const rgba = new Float32Array(spec.lut);
        const lutTexture = gl.createTexture();
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_3D, lutTexture);
        gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA32F, spec.size, spec.size, spec.size, 0, gl.RGBA, gl.FLOAT, rgba);
        gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
        gl.uniform1i(gl.getUniformLocation(program, 'u_lut3d'), 0);

        const colorTarget = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, colorTarget);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 1, 1, 0, gl.RGBA, gl.FLOAT, null);
        const framebuffer = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, colorTarget, 0);
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
            throw new Error('float framebuffer incomplete');
        }
        const readPass = (uniforms, label) => {
            gl.getError();
            for (const [name, value] of Object.entries(uniforms)) {
                if (value === undefined || value === null) continue;
                const location = gl.getUniformLocation(program, name);
                if (location === null) {
                    throw new Error('missing uniform ' + name);
                }
                const intUniforms = new Set([
                    'u_pass', 'u_stage', 'u_positive', 'u_camera_native', 'u_bw',
                ]);
                if (Array.isArray(value)) {
                    gl.uniform3fv(location, value);
                } else if (intUniforms.has(name)) {
                    gl.uniform1i(location, value);
                } else {
                    gl.uniform1f(location, value);
                }
                const setError = gl.getError();
                if (setError !== gl.NO_ERROR) {
                    throw new Error('WebGL error ' + setError + ' while setting ' + name + ' in ' + label);
                }
            }
            gl.viewport(0, 0, 1, 1);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
            const drawError = gl.getError();
            if (drawError !== gl.NO_ERROR) {
                throw new Error('WebGL error ' + drawError + ' while drawing ' + label);
            }
            const readback = new Float32Array(4);
            gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, readback);
            const error = gl.getError();
            if (error !== gl.NO_ERROR) throw new Error('WebGL error ' + error);
            return [readback[0], readback[1], readback[2]];
        };

        const headroom = [];
        for (const input of spec.headroomInputs) {
            headroom.push(readPass({
                u_pass: 0,
                u_work: [input, input, input],
            }, 'headroom ' + input));
        }
        const values = [];
        for (let caseIndex = 0; caseIndex < spec.cases.length; caseIndex += 1) {
            const item = spec.cases[caseIndex];
            const isLook = item.stage === 'look';
            values.push(readPass({
                u_pass: 1,
                u_stage: isLook ? 0 : 1,
                u_work: item.work,
                u_base_display: item.base_display,
                u_baseline: item.baseline,
                u_inv_gamma: item.inv_gamma,
                u_opacity: item.opacity,
                u_print_paper_tint: item.tint,
                u_print_contrast: item.contrast,
                u_positive: item.is_positive ? 1 : 0,
                u_camera_native: item.camera_native ? 1 : 0,
                u_bw: item.is_bw ? 1 : 0,
            }, 'case ' + caseIndex + ' stage ' + item.stage));
        }
        finish({ ok: true, headroom, values });
    } catch (error) {
        finish({
            ok: false,
            error: String(error && error.message || error),
            fragment: typeof fragmentSource === 'string' ? fragmentSource : null,
        });
    }
}
</script>`;

try {
    fs.writeFileSync(htmlPath, html);
    const run = childProcess.spawnSync(browser, [
        '--headless=new',
        '--no-sandbox',
        '--disable-gpu-sandbox',
        '--enable-webgl',
        '--ignore-gpu-blocklist',
        '--use-angle=swiftshader',
        '--dump-dom',
        pathToFileURL(htmlPath).href,
    ], { encoding: 'utf8', timeout: 60000 });
    if (run.error) throw run.error;
    const match = run.stdout.match(/<pre id="result">([^<]+)<\/pre>/);
    if (!match) throw new Error(`Browser did not return parity data: ${run.stderr.trim()}`);
    const result = JSON.parse(
        match[1]
            .replaceAll('&lt;', '<')
            .replaceAll('&gt;', '>')
            .replaceAll('&quot;', '"')
            .replaceAll('&amp;', '&')
    );
    if (process.env.NEXFILM_DUMP_PARITY === '1' && result.fragment) {
        fs.writeFileSync(path.join(root, 'target', 'lut-parity', 'webgl-fragment.glsl'), result.fragment);
    }
    if (!result.ok) throw new Error(result.error);

    const maximumDelta = (actual, expected) => {
        let maximum = 0;
        actual.forEach((value, index) => {
            for (let channel = 0; channel < 3; channel += 1) {
                maximum = Math.max(maximum, Math.abs(value[channel] - expected[index][channel]));
            }
        });
        return maximum;
    };

    let headroomDelta = 0;
    result.headroom.forEach((value, index) => {
        const expectedCode = expectedHeadroom[index];
        value.forEach(channel => {
            headroomDelta = Math.max(headroomDelta, Math.abs(channel - expectedCode));
        });
    });
    assert.ok(
        headroomDelta < 2e-6,
        `WebGL/CPU print Cineon headroom delta ${headroomDelta} exceeds tolerance`,
    );

    const expected = cases.map(item => item.output);
    const forkDelta = maximumDelta(result.values, expected);
    assert.ok(
        forkDelta < 1e-5,
        `WebGL/Rust print-fork and look-slot delta ${forkDelta} exceeds 1e-5`,
    );
    assert.ok(
        cases.some(item => item.stage === 'print' && item.work[0] > 1.0),
        'fixture does not exercise >1.0 highlight headroom',
    );
    assert.ok(
        cases.some(item => item.stage === 'print' && item.is_bw),
        'fixture does not exercise the B&W print fork',
    );
    assert.ok(
        cases.some(item => item.stage === 'look'),
        'fixture does not exercise the look-stage end slot',
    );
    console.log(
        `WebGL/Rust print-fork parity verified over ${cases.length} cases `
        + `(fork ${forkDelta.toExponential(2)}, headroom ${headroomDelta.toExponential(2)}).`,
    );
} finally {
    if (
        tempDir.startsWith(`${targetRoot}${path.sep}`)
        && !tempDir.includes('test_picture')
        && process.env.NEXFILM_KEEP_PARITY !== '1'
    ) {
        fs.rmSync(tempDir, { recursive: true, force: true });
    } else if (process.env.NEXFILM_KEEP_PARITY === '1') {
        console.error(`[parity] kept harness at ${htmlPath}`);
    }
}
