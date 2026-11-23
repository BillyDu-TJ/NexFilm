const childProcess = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const root = path.resolve(__dirname, '..');
const frontend = fs.readFileSync(path.join(root, 'ui', 'main.js'), 'utf8');
const targetRoot = path.join(root, 'target');

function extractTemplate(name) {
    const marker = `const ${name} = \``;
    const start = frontend.indexOf(marker);
    if (start < 0) throw new Error(`Missing ${name} in ui/main.js`);
    const contentStart = start + marker.length;
    const end = frontend.indexOf('`;', contentStart);
    if (end < 0) throw new Error(`Unterminated ${name} in ui/main.js`);
    return frontend.slice(contentStart, end);
}

const chromeCandidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
];
const browser = chromeCandidates.find((candidate) => candidate && fs.existsSync(candidate));
if (!browser) throw new Error('Chrome or Edge was not found');

const sources = JSON.stringify({
    vertex: extractTemplate('vsSource'),
    fragment: extractTemplate('fsSource'),
}).replaceAll('<', '\\u003c');

const html = `<!doctype html><meta charset="utf-8"><canvas id="c" width="4" height="4"></canvas>
<pre id="result">pending</pre><script>
const sources = ${sources};
const resultElement = document.getElementById('result');
const canvas = document.getElementById('c');
const gl = canvas.getContext('webgl2', {
    antialias: false,
    alpha: false,
    preserveDrawingBuffer: true,
});
function finish(result) {
    resultElement.textContent = JSON.stringify(result);
}
function fail(stage, error) {
    finish({ ok: false, stage, log: String(error && error.message || error) });
}
if (!gl) {
    fail('context', 'WebGL2 unavailable');
} else {
    try {
        const colorBufferFloat = Boolean(gl.getExtension('EXT_color_buffer_float'));
        const colorBufferHalfFloat = Boolean(gl.getExtension('EXT_color_buffer_half_float'));
        const textureFloatLinear = Boolean(gl.getExtension('OES_texture_float_linear'));
        if (!colorBufferFloat && !colorBufferHalfFloat) {
            throw new Error('RGBA16F is not color-renderable');
        }

        function compile(type, source) {
            const shader = gl.createShader(type);
            gl.shaderSource(shader, source);
            gl.compileShader(shader);
            if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
                throw new Error(gl.getShaderInfoLog(shader) || 'shader compile failed');
            }
            return shader;
        }
        const program = gl.createProgram();
        gl.attachShader(program, compile(gl.VERTEX_SHADER, sources.vertex));
        gl.attachShader(program, compile(gl.FRAGMENT_SHADER, sources.fragment));
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
            throw new Error(gl.getProgramInfoLog(program) || 'program link failed');
        }
        gl.useProgram(program);

        const vao = gl.createVertexArray();
        gl.bindVertexArray(vao);
        const positionLoc = gl.getAttribLocation(program, 'a_position');
        const positionBuffer = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
            -1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1,
        ]), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(positionLoc);
        gl.vertexAttribPointer(positionLoc, 2, gl.FLOAT, false, 0, 0);
        const texcoordLoc = gl.getAttribLocation(program, 'a_texcoord');
        const texcoordBuffer = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, texcoordBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
            0, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 1,
        ]), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(texcoordLoc);
        gl.vertexAttribPointer(texcoordLoc, 2, gl.FLOAT, false, 0, 0);

        const loc = (name) => gl.getUniformLocation(program, name);
        const placeholder = new Uint8Array([0, 0, 0, 255]);
        const lut1d = gl.createTexture();
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, lut1d);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, placeholder);
        gl.uniform1i(loc('u_lut1d'), 1);
        const lut3d = gl.createTexture();
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_3D, lut3d);
        gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, 1, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, placeholder);
        gl.uniform1i(loc('u_lut3d'), 2);
        const curveLut = gl.createTexture();
        gl.activeTexture(gl.TEXTURE3);
        gl.bindTexture(gl.TEXTURE_2D, curveLut);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, placeholder);
        gl.uniform1i(loc('u_curve_lut'), 3);
        gl.uniform1i(loc('u_image'), 0);

        gl.uniform1i(loc('u_mode'), 1);
        gl.uniform1i(loc('u_invert_enabled'), 0);
        gl.uniform1i(loc('u_legacy_pipeline'), 0);
        gl.uniform1i(loc('u_capture_corrected_pipeline'), 0);
        gl.uniform1f(loc('u_preview_texture_scale'), 1);
        gl.uniform1i(loc('u_preview_texture_linear'), 1);
        gl.uniform3f(loc('u_base_density'), 0.2, 0.2, 0.2);
        gl.uniform3f(loc('u_dmin'), 0, 0, 0);
        gl.uniform3f(loc('u_dmax'), 2, 2, 2);
        gl.uniform1f(loc('u_dmin_trim'), 0);
        gl.uniform1f(loc('u_dmax_trim'), 0);
        gl.uniform1f(loc('u_master_exposure'), 0);
        gl.uniform3f(loc('u_exposure'), 0, 0, 0);
        gl.uniform1f(loc('u_gamma'), 1);
        gl.uniform1f(loc('u_contrast'), 0);
        gl.uniform1f(loc('u_saturation'), 0);
        gl.uniform1f(loc('u_temperature'), 0);
        gl.uniform1f(loc('u_tint'), 0);
        gl.uniform1f(loc('u_highlights'), 0);
        gl.uniform1f(loc('u_shadows'), 0);
        gl.uniform1i(loc('u_has_lut'), 0);
        gl.uniform1i(loc('u_lut_is_1d'), 0);
        gl.uniform1f(loc('u_lut_opacity'), 0);
        gl.uniform1i(loc('u_has_curve'), 0);
        gl.uniform4f(loc('u_perspective'), 0, 0, 0, 1);
        gl.uniform1f(loc('u_lens_distortion'), 0);
        gl.uniform4f(loc('u_crop'), 0, 0, 1, 1);
        gl.uniform2f(loc('u_sprocket_uv'), -1, -1);
        gl.uniform1f(loc('u_sprocket_tolerance'), 0.1);
        gl.uniform1f(loc('u_sprocket_feather'), 0.05);
        gl.uniform1i(loc('u_has_sprocket_target_color'), 0);
        gl.uniform3f(loc('u_sprocket_target_color'), 0, 0, 0);
        gl.uniform2fv(loc('u_calib_pts[0]'), new Float32Array([
            0, 0, 1, 0, 1, 1, 0, 1,
        ]));
        gl.uniform1i(loc('u_scope_warning'), 0);
        gl.uniform1f(loc('u_shadow_threshold'), 0);
        gl.uniform1f(loc('u_highlight_threshold'), 1);
        gl.uniform1i(loc('u_alpha_guard'), 1);
        gl.uniformMatrix3fv(loc('u_positive_to_display'), false, new Float32Array([
            1, 0, 0, 0, 1, 0, 0, 0, 1,
        ]));
        gl.uniform1i(loc('u_camera_native_display'), 0);

        function createTexture(width, height, pixels, mipmap) {
            const texture = gl.createTexture();
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, texture);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
            gl.texParameteri(
                gl.TEXTURE_2D,
                gl.TEXTURE_MIN_FILTER,
                mipmap ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR
            );
            gl.texImage2D(
                gl.TEXTURE_2D,
                0,
                gl.RGBA16F,
                width,
                height,
                0,
                gl.RGBA,
                gl.FLOAT,
                pixels
            );
            while (gl.getError() !== gl.NO_ERROR) { /* drain upload errors */ }
            let mipmapError = gl.NO_ERROR;
            if (mipmap) {
                gl.generateMipmap(gl.TEXTURE_2D);
                mipmapError = gl.getError();
            }
            return { texture, mipmapError };
        }

        function draw(texture, sampling, capture, matrix) {
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, texture);
            gl.uniform1i(loc('u_high_quality_sampling'), sampling);
            gl.uniform1i(loc('u_capture_corrected_pipeline'), capture);
            gl.uniformMatrix3fv(loc('u_geometry_uv'), false, matrix);
            gl.viewport(0, 0, canvas.width, canvas.height);
            gl.clearColor(0, 0, 0, 1);
            gl.clear(gl.COLOR_BUFFER_BIT);
            gl.drawArrays(gl.TRIANGLES, 0, 6);
            const drawError = gl.getError();
            if (drawError !== gl.NO_ERROR) {
                throw new Error('draw failed with WebGL ' + drawError);
            }
            const pixels = new Uint8Array(canvas.width * canvas.height * 4);
            gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
            return pixels;
        }

        function maxDiff(left, right) {
            let delta = 0;
            for (let index = 0; index < left.length; index += 1) {
                if ((index & 3) === 3) continue;
                delta = Math.max(delta, Math.abs(left[index] - right[index]));
            }
            return delta;
        }

        const uniformPixels = new Float32Array(4 * 4 * 4);
        for (let index = 0; index < uniformPixels.length; index += 4) {
            uniformPixels[index] = 0.4;
            uniformPixels[index + 1] = 0.4;
            uniformPixels[index + 2] = 0.4;
            uniformPixels[index + 3] = 1;
        }
        const uniformTexture = createTexture(4, 4, uniformPixels, true);
        const identity = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
        const halfTexel = new Float32Array([1, 0, 0, 0, 1, 0, 0.125, 0.125, 1]);
        const linear = draw(uniformTexture.texture, 0, 0, identity);
        const bicubicInteger = draw(uniformTexture.texture, 1, 0, identity);
        const bicubicHalfTexel = draw(uniformTexture.texture, 1, 0, halfTexel);
        const uniformMaxDelta = maxDiff(linear, bicubicInteger);
        const halfTexelMaxDelta = maxDiff(linear, bicubicHalfTexel);

        canvas.width = 8;
        canvas.height = 8;
        const capturePixels = new Float32Array(8 * 8 * 4);
        for (let y = 0; y < 8; y += 1) {
            for (let x = 0; x < 8; x += 1) {
                const index = (y * 8 + x) * 4;
                const valid = x >= 2 && x <= 5 && y >= 2 && y <= 5;
                capturePixels[index] = valid ? 0.4 : 0;
                capturePixels[index + 1] = valid ? 0.4 : 0;
                capturePixels[index + 2] = valid ? 0.4 : 0;
                capturePixels[index + 3] = valid ? 1 : 0;
            }
        }
        const captureTexture = createTexture(8, 8, capturePixels, false);
        const captureLinear = draw(captureTexture.texture, 0, 1, identity);
        const captureBicubic = draw(captureTexture.texture, 1, 1, identity);
        const captureEdgeDelta = maxDiff(captureLinear, captureBicubic);
        let hasVisibleCapturePixel = false;
        for (let index = 0; index < captureBicubic.length; index += 4) {
            if (captureBicubic[index] > 0
                || captureBicubic[index + 1] > 0
                || captureBicubic[index + 2] > 0) {
                hasVisibleCapturePixel = true;
                break;
            }
        }

        finish({
            ok: true,
            extensions: { colorBufferFloat, colorBufferHalfFloat, textureFloatLinear },
            mipmapError: uniformTexture.mipmapError,
            uniformMaxDelta,
            halfTexelMaxDelta,
            captureEdgeDelta,
            hasVisibleCapturePixel,
        });
    } catch (error) {
        fail('quality', error);
    }
}
</script>`;

fs.mkdirSync(targetRoot, { recursive: true });
const tempDir = fs.mkdtempSync(path.join(targetRoot, 'verify-webgl-preview-quality-'));
const htmlPath = path.join(tempDir, 'quality.html');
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
    if (!match) {
        throw new Error(`Browser did not return a quality result: ${run.stderr.trim()}`);
    }
    const result = JSON.parse(
        match[1].replaceAll('&quot;', '"').replaceAll('&amp;', '&')
    );
    if (!result.ok) {
        throw new Error(`${result.stage} quality validation failed: ${result.log}`);
    }
    const tolerance = 1 / 255 + 1e-6;
    if (result.mipmapError !== 0) {
        throw new Error(`RGBA16F generateMipmap failed with WebGL ${result.mipmapError}`);
    }
    if (result.uniformMaxDelta > tolerance || result.halfTexelMaxDelta > tolerance) {
        throw new Error(
            `Catmull-Rom unit gain failed (integer ${result.uniformMaxDelta}/255, `
            + `half-texel ${result.halfTexelMaxDelta}/255)`
        );
    }
    if (result.captureEdgeDelta > tolerance) {
        throw new Error(
            `CaptureCorrected mask edge changed by ${result.captureEdgeDelta}/255 in Catmull-Rom mode`
        );
    }
    if (!result.hasVisibleCapturePixel) {
        throw new Error('CaptureCorrected mask test rendered no visible valid pixels');
    }
    console.log(
        `WebGL preview quality verified: mipmap=ok, `
        + `unit-gain=${result.uniformMaxDelta}/${result.halfTexelMaxDelta}, `
        + `capture-edge=${result.captureEdgeDelta}/255.`
    );
} finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
}
