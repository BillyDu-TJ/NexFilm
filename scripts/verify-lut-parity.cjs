// Compare the real WebGL tetrahedral sampler extracted from ui/main.js with a
// CPU implementation of the same interpolation over a non-trivial 3D LUT.
const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const root = path.resolve(__dirname, '..');
const frontend = fs.readFileSync(path.join(root, 'ui', 'main.js'), 'utf8');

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
const srgbToLinear = extractFunction(fragment, 'srgbToLinearChannel');
const lutDomainInput = extractFunction(fragment, 'lutDomainInput');
const printFinish = extractFunction(fragment, 'applyPrintFinish');
const normalizeDomain = extractFunction(fragment, 'normalizeLutDomain');
const tetrahedral = extractFunction(fragment, 'sampleTetrahedralLut3D');

const size = 5;
const domainMin = [-0.25, 0.0, 0.1];
const domainMax = [1.25, 1.0, 1.1];
const lut = [];
for (let blue = 0; blue < size; blue += 1) {
    for (let green = 0; green < size; green += 1) {
        for (let red = 0; red < size; red += 1) {
            const r = red / (size - 1);
            const g = green / (size - 1);
            const b = blue / (size - 1);
            lut.push(
                0.03 + 0.72 * r * r + 0.18 * g + 0.07 * b,
                0.02 + 0.12 * r + 0.76 * g + 0.08 * b * b,
                0.04 + 0.08 * r + 0.16 * g + 0.7 * b
            );
        }
    }
}

function normalizeInput(value) {
    return value.map((channel, index) => Math.min(
        1,
        Math.max(0, (channel - domainMin[index]) / (domainMax[index] - domainMin[index]))
    ));
}

function cpuSample(input) {
    const normalized = normalizeInput(input);
    const position = normalized.map(value => value * (size - 1));
    const low = position.map(value => Math.floor(value));
    const high = low.map(value => Math.min(value + 1, size - 1));
    const fraction = position.map((value, index) => value - low[index]);
    const texel = (r, g, b) => {
        const index = ((b * size + g) * size + r) * 3;
        return [lut[index], lut[index + 1], lut[index + 2]];
    };
    const c000 = texel(low[0], low[1], low[2]);
    const c111 = texel(high[0], high[1], high[2]);
    const c100 = texel(high[0], low[1], low[2]);
    const c010 = texel(low[0], high[1], low[2]);
    const c001 = texel(low[0], low[1], high[2]);
    const c110 = texel(high[0], high[1], low[2]);
    const c101 = texel(high[0], low[1], high[2]);
    const c011 = texel(low[0], high[1], high[2]);
    const [r, g, b] = fraction;
    let weights;
    let colors;
    if (r > g) {
        if (g > b) {
            weights = [1 - r, r - g, g - b, b];
            colors = [c000, c100, c110, c111];
        } else if (r > b) {
            weights = [1 - r, r - b, b - g, g];
            colors = [c000, c100, c101, c111];
        } else {
            weights = [1 - b, b - r, r - g, g];
            colors = [c000, c001, c101, c111];
        }
    } else if (b > g) {
        weights = [1 - b, b - g, g - r, r];
        colors = [c000, c001, c011, c111];
    } else if (b > r) {
        weights = [1 - g, g - b, b - r, r];
        colors = [c000, c010, c011, c111];
    } else {
        weights = [1 - g, g - r, r - b, b];
        colors = [c000, c010, c110, c111];
    }
    return [0, 1, 2].map(channel =>
        weights.reduce((sum, weight, index) => sum + weight * colors[index][channel], 0)
    );
}

function cpuSrgbToLinear(value) {
    const v = Math.min(1, Math.max(0, value));
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

function cpuLutDomainInput(rgb, cineonLog) {
    if (!cineonLog) return rgb.map(value => Math.min(1, Math.max(0, value)));
    const offset = 10 ** ((95 - 685) / 300);
    return rgb.map(value => {
        const linear = cpuSrgbToLinear(value);
        const scaled = linear * (1 - offset) + offset;
        const code = (685 + 300 * Math.log10(scaled)) / 1023;
        return Math.min(685 / 1023, Math.max(95 / 1023, code));
    });
}

function cpuPrintFinish(rgb, paperTint, printContrast) {
    const smoothstep = value => {
        const x = Math.min(1, Math.max(0, value));
        return x * x * (3 - 2 * x);
    };
    const contrast = Math.min(1, Math.max(-1, printContrast));
    const contrasted = rgb.map(value => contrast >= 0
        ? value + (smoothstep(value) - value) * contrast
        : value + ((0.5 + (value - 0.5) * 0.65) - value) * -contrast
    );
    const tint = Math.min(1, Math.max(-1, paperTint));
    return [
        contrasted[0] * (1 + 0.04 * tint),
        contrasted[1],
        contrasted[2] * (1 - 0.04 * tint),
    ];
}

const inputs = [
    [0.0, 0.0, 0.0],
    [1.0, 1.0, 1.0],
    [0.2, 0.4, 0.8],
    [0.9, 0.1, 0.35],
    [0.33, 0.66, 0.12],
    [0.05, 0.95, 0.55],
    [0.72, 0.18, 0.91],
    [0.5, 0.5, 0.5],
    [0.875, 0.25, 0.625],
    [0.125, 0.75, 0.375],
];
const expected = inputs.map(cpuSample);
const domainInputs = [
    [0, 0, 0],
    [0.01, 0.01, 0.01],
    [0.05, 0.05, 0.05],
    [0.105, 0.105, 0.105],
    [0.2, 0.2, 0.2],
    [0.5, 0.5, 0.5],
    [1, 1, 1],
];
const printInputs = [
    [0.5, 0.5, 0.5],
    [0.25, 0.25, 0.25],
    [0.8, 0.2, 0.4],
    [0.1, 0.5, 0.9],
];
const printParams = [
    [0.0, 0.0],
    [0.4, 0.6],
    [-0.5, -0.3],
];
const expectedDomain = domainInputs.map(input => cpuLutDomainInput(input, true));
const expectedPrint = printParams.flatMap(([tint, contrast]) =>
    printInputs.map(input => cpuPrintFinish(input, tint, contrast))
);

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
    lut,
    domainMin,
    domainMax,
    inputs,
    expected,
    domainInputs,
    expectedDomain,
    printInputs,
    printParams,
    expectedPrint,
    srgbToLinear,
    lutDomainInput,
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
    try {
        const vertexSource = \`#version 300 es
        void main() {
            vec2 position = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)) * 2.0 - 1.0;
            gl_Position = vec4(position, 0.0, 1.0);
        }\`;
        const fragmentSource = \`#version 300 es
        precision highp float;
        precision highp sampler3D;
        uniform sampler3D u_lut3d;
        uniform vec3 u_lut_domain_min;
        uniform vec3 u_lut_domain_max;
        uniform int u_lut_domain;
        uniform vec3 u_input;
        uniform int u_pass;
        uniform float u_print_paper_tint;
        uniform float u_print_contrast;
        out vec4 outColor;
        \${spec.srgbToLinear}
        \${spec.lutDomainInput}
        \${spec.printFinish}
        \${spec.normalizeDomain}
        \${spec.tetrahedral}
        void main() {
            if (u_pass == 0) {
                outColor = vec4(sampleTetrahedralLut3D(u_input), 1.0);
            } else if (u_pass == 1) {
                outColor = vec4(lutDomainInput(u_input), 1.0);
            } else {
                outColor = vec4(applyPrintFinish(u_input), 1.0);
            }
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
        gl.uniform3fv(gl.getUniformLocation(program, 'u_input'), spec.inputs[0]);

        const rgba = new Float32Array(spec.lut.length / 3 * 4);
        for (let index = 0; index < spec.lut.length / 3; index += 1) {
            rgba[index * 4] = spec.lut[index * 3];
            rgba[index * 4 + 1] = spec.lut[index * 3 + 1];
            rgba[index * 4 + 2] = spec.lut[index * 3 + 2];
            rgba[index * 4 + 3] = 1;
        }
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
        const values = [];
        const domainValues = [];
        const printValues = [];
        const inputLocation = gl.getUniformLocation(program, 'u_input');
        const domainLocation = gl.getUniformLocation(program, 'u_lut_domain');
        gl.uniform1i(domainLocation, 1);
        const passLocation = gl.getUniformLocation(program, 'u_pass');
        const printTintLocation = gl.getUniformLocation(program, 'u_print_paper_tint');
        const printContrastLocation = gl.getUniformLocation(program, 'u_print_contrast');
        const readPass = (pass, input, tint = 0, contrast = 0) => {
            gl.uniform1i(passLocation, pass);
            gl.uniform1f(printTintLocation, tint);
            gl.uniform1f(printContrastLocation, contrast);
            gl.uniform3fv(inputLocation, input);
            gl.viewport(0, 0, 1, 1);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
            const readback = new Float32Array(4);
            gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, readback);
            const error = gl.getError();
            if (error !== gl.NO_ERROR) throw new Error('WebGL error ' + error);
            return [readback[0], readback[1], readback[2]];
        };
        for (const input of spec.inputs) {
            values.push(readPass(0, input));
        }
        for (const input of spec.domainInputs) {
            domainValues.push(readPass(1, input));
        }
        for (const [tint, contrast] of spec.printParams) {
            for (const input of spec.printInputs) {
                printValues.push(readPass(2, input, tint, contrast));
            }
        }
        finish({ ok: true, values, domainValues, printValues });
    } catch (error) {
        finish({ ok: false, error: String(error && error.message || error) });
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
    ], { encoding: 'utf8', timeout: 30000 });
    if (run.error) throw run.error;
    const match = run.stdout.match(/<pre id="result">([^<]+)<\/pre>/);
    if (!match) throw new Error(`Browser did not return parity data: ${run.stderr.trim()}`);
    const result = JSON.parse(
        match[1].replaceAll('&quot;', '"').replaceAll('&amp;', '&').replaceAll('&lt;', '<')
    );
    if (!result.ok) throw new Error(result.error);
    const maximumDelta = (actual, reference) => {
        let maximum = 0;
        actual.forEach((value, patchIndex) => {
            value.forEach((channelValue, channel) => {
                maximum = Math.max(
                    maximum,
                    Math.abs(channelValue - reference[patchIndex][channel])
                );
            });
        });
        return maximum;
    };
    const tetrahedralDelta = maximumDelta(result.values, expected);
    const domainDelta = maximumDelta(result.domainValues, expectedDomain);
    const printDelta = maximumDelta(result.printValues, expectedPrint);
    assert.ok(
        tetrahedralDelta < 2e-6,
        `WebGL/CPU tetrahedral LUT delta ${tetrahedralDelta} exceeds tolerance`
    );
    assert.ok(
        domainDelta < 2e-6,
        `WebGL/CPU Cineon-domain delta ${domainDelta} exceeds tolerance`
    );
    assert.ok(
        printDelta < 2e-6,
        `WebGL/CPU print-finish delta ${printDelta} exceeds tolerance`
    );
    assert.ok(
        Math.abs(expectedDomain[0][0] - 95 / 1023) < 1e-6
            && Math.abs(expectedDomain[expectedDomain.length - 1][0] - 685 / 1023) < 1e-6,
        'Cineon domain endpoints do not match the 10-bit 95/685 range'
    );
    console.log(
        `WebGL/CPU LUT parity verified (tetra ${tetrahedralDelta.toExponential(2)}, `
        + `Cineon ${domainDelta.toExponential(2)}, print ${printDelta.toExponential(2)}).`
    );
} finally {
    if (tempDir.startsWith(`${targetRoot}${path.sep}`) && !tempDir.includes('test_picture')) {
        fs.rmSync(tempDir, { recursive: true, force: true });
    }
}
