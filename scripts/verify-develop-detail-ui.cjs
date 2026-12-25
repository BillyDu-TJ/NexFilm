// Boots ui/index.html with a minimal Tauri stub in headless Chrome and checks
// the Develop Detail UI: the collapsible sections, the tone curve editor, the
// Detail controls and the WebGL pass chain behind them. The unit contracts live
// in ui/tone-curve.test.js and src/core_math.rs; this one catches wiring that
// only breaks in a browser.
const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const root = path.join(__dirname, '..', 'ui');

const stub = `<script>
window.__uiErrors = [];
window.__eventHandlers = new Map();
window.__emit = async (name, payload) => {
    const event = { event: name, payload };
    for (const handler of window.__eventHandlers.get(name) || []) {
        await handler(event);
    }
};
window.__mockState = {
    updateDelay: 0,
    updateError: false,
    lutDelay: 0,
    applyFilmBaseCalls: 0,
    restoreImageEditStateCalls: 0,
    lutLoadPaths: [],
    lutFailPaths: [],
    openLutPath: null,
    rollFilmstrip: null,
    holdGeometryUpdate: null,
    ipcTrace: null
};
window.addEventListener('error', event => window.__uiErrors.push(
    String(event.message || event.error) + '@' + (event.filename || '') + ':' + event.lineno
));
window.addEventListener('unhandledrejection', event => window.__uiErrors.push('rejection: ' + String(event.reason)));

// A synthetic preview proxy in the transport format the WebGL path expects:
// 28-byte header plus 16-bit RGBA pixels. The preview needs a real frame for the
// Detail chain, the curve table and the scope readback to do any work.
function buildProxyBuffer() {
    const width = 320;
    const height = 214;
    const header = 28;
    const buffer = new ArrayBuffer(header + width * height * 4 * 2);
    const view = new DataView(buffer);
    view.setUint32(0, width, true);
    view.setUint32(4, height, true);
    view.setFloat32(8, 0.35, true);
    view.setFloat32(12, 0.35, true);
    view.setFloat32(16, 0.35, true);
    view.setUint32(20, 1, true);
    view.setUint32(24, 3, true);
    const pixels = new Uint16Array(buffer, header, width * height * 4);
    for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
            const index = (y * width + x) * 4;
            const base = 0.35 + 0.45 * (x / width) + 0.1 * (y / height);
            // The Detail chain needs real detail: a flat gradient would leave
            // every sharpening signal, and every mask, flat by definition.
            const blocks = ((x % 48) < 24 ? 0.5 : 0) + ((y % 40) < 20 ? 0.5 : 0);
            const modulation = 1 + blocks;
            pixels[index] = Math.round((base * 0.14 + 0.01) * modulation * 65535);
            pixels[index + 1] = Math.round((base * 0.155 + 0.008) * modulation * 65535);
            pixels[index + 2] = Math.round((base * 0.13 + 0.012) * modulation * 65535);
            pixels[index + 3] = 65535;
        }
    }
    return buffer;
}

const proxyBuffer = buildProxyBuffer();
const realFetch = window.fetch ? window.fetch.bind(window) : null;
window.fetch = async (input, init) => {
    if (String(input).startsWith('nexfilm-proxy:')) return new Response(proxyBuffer, { status: 200 });
    if (realFetch) return realFetch(input, init);
    throw new Error('fetch unavailable');
};

const previewParams = {
    film_mode: 'Color', d_min: [0.1, 0.1, 0.1], d_max: [2, 2, 2],
    film_polarity: 'negative', inversion_enabled: true,
    exposure: 0, gamma: 1, contrast: 0.1, saturation: 0, temperature: 0, tint: 0,
    exp_r: 0, exp_g: 0, exp_b: 0, highlights: 0, shadows: 0,
    lut_path: null, lut_opacity: 1, working_colorspace: 'linear-srgb',
    sprocker_uv: null, sprocket_uv: null, sprocket_tolerance: 0.1, sprocket_feather: 0.05
};
const previewGeom = {
    crop_rect: { x: 0, y: 0, width: 1, height: 1 }, angle: 0,
    flip_h: false, flip_v: false, rotate_90_count: 0,
    calibration_points: null, calibration_confirmed: true
};
const previewPipeline = {
    contract: 'legacy_v1',
    processing_report: { render_route: 'LegacyDirect', base_source: 'detected_film_base' },
    density_anchors: {},
    render_mapping: { mode: 'preserve_tone', density_low: [0.1, 0.1, 0.1], density_high: [2, 2, 2] }
};
const previewThumb = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="214"><rect width="320" height="214" fill="#50666a"/></svg>'
);
const previewItems = [{
    id: 'a-1', roll_id: 'roll-a', file_path: 'mock/a-1.tif',
    thumbnail_base64: previewThumb, embedded_thumbnail_base64: previewThumb,
    rendered_thumbnail_base64: null, thumbnail_kind: 'embedded',
    state_available: true, file_missing: false,
    base_analyzed: true, developed: true,
    film_polarity: 'negative', inversion_enabled: true,
    pipeline_state: previewPipeline
}, {
    id: 'b-2', roll_id: 'roll-a', file_path: 'mock/b-2.tif',
    thumbnail_base64: previewThumb, embedded_thumbnail_base64: previewThumb,
    rendered_thumbnail_base64: null, thumbnail_kind: 'embedded',
    state_available: true, file_missing: false,
    base_analyzed: true, developed: true,
    film_polarity: 'negative', inversion_enabled: true,
    pipeline_state: previewPipeline
}];
const previewRolls = [{
    roll_id: 'roll-a', date: '2026-07-12', format: '135', film_stock: 'Kodak Gold 200',
    camera: 'Nikon F3', notes: '', image_paths: ['mock/a-1.tif', 'mock/b-2.tif'],
    density_anchors: {}
}];
const clonePreview = value => JSON.parse(JSON.stringify(value));
window.__TAURI__ = {
    core: {
        convertFileSrc: (filePath, protocol) => protocol + '://' + filePath,
        invoke: async (command, args = {}) => {
            if (command === 'get_rolls') return clonePreview(previewRolls);
            if (command === 'get_filmstrip') return clonePreview(previewItems);
            if (command === 'get_roll_filmstrip') {
                return clonePreview(window.__mockState.rollFilmstrip || previewItems);
            }
            if (command === 'get_calibration_profiles') return [];
            if (command === 'get_scanner_profiles') return [];
            if (command === 'get_builtin_luts') return [];
            if (command === 'get_user_cameras' || command === 'get_user_films') return [];
            if (command === 'get_roll_previews') return [previewThumb];
            if (command === 'switch_active_image') {
                return {
                    params: clonePreview(previewParams), geom: clonePreview(previewGeom),
                    base_analyzed: true, developed: true,
                    film_polarity: 'negative', inversion_enabled: true,
                    pipeline_state: clonePreview(previewPipeline)
                };
            }
            if (command === 'prepare_proxy') return true;
            if (command === 'get_embedded_preview' || command === 'get_density_calibration_preview') {
                return previewThumb;
            }
            if (command === 'load_3d_lut') {
                if (window.__mockState.lutDelay) {
                    await new Promise(resolve => setTimeout(resolve, window.__mockState.lutDelay));
                }
                const path = String(args.path || '');
                if (window.__mockState.lutFailPaths.includes(path)) {
                    throw new Error('mock LUT failure');
                }
                window.__mockState.lutLoadPaths.push(path);
                const sample = path.includes('lut-x') ? 0.1 : path.includes('lut-y') ? 0.9 : 0.5;
                const floats = new Float32Array(32).fill(sample);
                return {
                    size: 2,
                    is_1d: false,
                    data: Array.from(new Uint8Array(floats.buffer)),
                };
            }
            if (command === 'open_lut_dialog') {
                return window.__mockState.openLutPath;
            }
            if (command === 'update_tuning_parameters') {
                if (window.__mockState.updateDelay) {
                    await new Promise(resolve => setTimeout(resolve, window.__mockState.updateDelay));
                }
                if (window.__mockState.updateError) throw new Error('mock stale paste failure');
                return null;
            }
            if (command === 'apply_film_base') {
                window.__mockState.applyFilmBaseCalls += 1;
                return {
                    base_density: [0.4, 0.5, 0.6],
                    measured_on_frame: false
                };
            }
            if (command === 'update_geometry') {
                if (window.__mockState.holdGeometryUpdate) {
                    await window.__mockState.holdGeometryUpdate;
                }
                if (Array.isArray(window.__mockState.ipcTrace)) {
                    window.__mockState.ipcTrace.push('update_geometry:' + args.id);
                }
                return null;
            }
            if (command === 'set_thumbnail_data') {
                if (Array.isArray(window.__mockState.ipcTrace)) {
                    window.__mockState.ipcTrace.push('set_thumbnail_data:' + args.id);
                }
                return null;
            }
            if (command === 'restore_image_edit_state') {
                window.__mockState.restoreImageEditStateCalls += 1;
                return null;
            }
            return null;
        }
    },
    event: {
        listen: async (name, handler) => {
            const handlers = window.__eventHandlers.get(name) || [];
            handlers.push(handler);
            window.__eventHandlers.set(name, handlers);
            return () => {
                const current = window.__eventHandlers.get(name) || [];
                window.__eventHandlers.set(name, current.filter(entry => entry !== handler));
            };
        }
    }
};
</script>`;

const probe = `<script>
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const waitFor = async (predicate, attempts = 100) => {
    for (let attempt = 0; attempt < attempts; attempt += 1) {
        if (predicate()) return true;
        await wait(50);
    }
    return Boolean(predicate());
};
const syncScopeReadback = async () => {
    for (let attempt = 0; attempt < 40; attempt += 1) {
        if (!histogramReadbackReady) {
            renderWebGL({ skipInstantThumbnail: true });
        }
        if (histogramReadbackReady) updateDataViz(histogramPixels);
        if (lastPixels && lastPixels.length) return true;
        await wait(50);
    }
    return Boolean(lastPixels && lastPixels.length);
};
const countNonZeroPixels = () => {
    if (!lastPixels || !lastPixels.length) return 0;
    let nonZero = 0;
    for (let index = 0; index < lastPixels.length; index += 4) {
        if (lastPixels[index] || lastPixels[index + 1] || lastPixels[index + 2]) nonZero += 1;
    }
    return nonZero;
};
setTimeout(() => {
    const results = window.__probeResults || (window.__probeResults = {});
    results.errors = window.__uiErrors || [];
    if (window.__uiShotMode) {
        // Only for the optional screenshot: the inspector is inside the Develop
        // view, and errors here must not fail the contract check.
        try { switchView('develop'); } catch (error) { results.shotError = String(error); }
        try {
            const anchor = window.__uiShotAnchor;
            if (anchor) inspectorControls.scrollTop = document.getElementById(anchor).offsetTop - 16;
        } catch (error) { results.shotScrollError = String(error); }
    }
    try {
        results.localeLabels = (() => {
            const previous = window.NexFilmI18n.getLocale();
            window.NexFilmI18n.setLocale('zh-CN');
            const labels = [
                document.querySelector('#inspector-curve h3 span[data-i18n]')?.textContent,
                document.querySelector('#inspector-detail h3 span[data-i18n]')?.textContent,
            ];
            window.NexFilmI18n.setLocale(previous);
            return labels;
        })();
        const group = document.getElementById('inspector-curve');
        const toggle = group.querySelector('[data-collapse-toggle]');
        results.group = Boolean(group);
        results.expandedBefore = !group.classList.contains('is-collapsed');
        toggle.click();
        results.collapsedAfter = group.classList.contains('is-collapsed');
        results.ariaAfter = toggle.getAttribute('aria-expanded');
        toggle.click();
        results.expandedAgain = !group.classList.contains('is-collapsed');
        results.collapsedModules = Array.from(document.querySelectorAll('[data-collapsible-module]'))
            .map(element => element.dataset.collapsibleModule);
        results.headerBackgrounds = Array.from(document.querySelectorAll('[data-collapsible-module]'))
            .map(element => {
                const heading = element.querySelector('h3');
                return element.dataset.collapsibleModule + ':'
                    + getComputedStyle(heading).backgroundColor;
            });
        results.collapseStored = localStorage.getItem('nexfilm-collapsed-modules');
        results.navButtons = document.querySelectorAll('.module-nav-btn').length;
        results.curveChannels = document.querySelectorAll('.tone-curve-channel').length;
        results.detailSliders = ['sharpening-amount', 'sharpening-radius', 'sharpening-detail',
            'sharpening-masking', 'texture', 'clarity', 'dehaze']
            .filter(id => Boolean(document.getElementById(id))).length;
        results.copyOptions = Array.from(document.querySelectorAll('.copy-setting-option'))
            .map(input => input.value)
            .filter(value => ['curve', 'sharpen', 'texture', 'clarity', 'dehaze'].includes(value));
        results.curveLutMidpoint = NexFilmToneCurve.buildLut([[0, 0], [0.5, 0.4], [1, 1]])[256];
        sliders.sharpeningAmount.el.value = '100';
        sliders.sharpeningDetail.el.value = '40';
        sliders.sharpeningMasking.el.value = '30';
        sliders.texture.el.value = '20';
        sliders.clarity.el.value = '25';
        sliders.dehaze.el.value = '30';
        const settings = currentDetailSettings(2560, 1707);
        results.detailSigmas = [
            settings.coarseSigma, settings.fineSigma, settings.textureSigma, settings.claritySigma
        ];
        results.dehazeWindow = [settings.dehazeRadius, settings.dehazeSoften];
        results.detailActive = settings.active;
        if (gl) {
            while (gl.getError() !== gl.NO_ERROR) { /* clear stale errors */ }
            results.floatTargets = Boolean(gl.getExtension('EXT_color_buffer_float'));
            const base = ensureDetailTarget('preview', 'base', 2560, 1707);
            renderDetailStage(
                { full: 'preview', reduced: 'preview-reduced' },
                base,
                null,
                2560,
                1707,
                settings
            );
            results.detailGlError = gl.getError();
            results.detailTargets = Array.from(detailTargets.preview.keys()).sort();
        }
    } catch (error) {
        results.probeError = String(error);
    }
}, 1200);

// The live preview pass: select the frame, drag a curve point, then report the
// GL state and the scope readback. This is the check that catches a pass chain
// that stops drawing.
setTimeout(async () => {
    const results = window.__probeResults || (window.__probeResults = {});
    try {
        switchView('develop');
        await selectImage('a-1');
        await waitFor(() => activeProxyIsFull && Boolean(currentProxyDomain));
        await wait(100);
        results.proxyFull = activeProxyIsFull;
        results.glFailures = [];
        if (gl) {
            for (const name of ['drawArrays', 'readPixels', 'texImage2D', 'texSubImage2D',
                'framebufferTexture2D', 'useProgram', 'bindVertexArray', 'bindTexture',
                'viewport', 'bindFramebuffer', 'uniform1i', 'clear']) {
                const original = gl[name].bind(gl);
                gl[name] = (...args) => {
                    const value = original(...args);
                    const error = gl.getError();
                    if (error !== gl.NO_ERROR) {
                        results.glFailures.push(name + ':' + error);
                    }
                    return value;
                };
            }
        }

        curvePoints.rgb = [[0, 0], [0.4, 0.45], [1, 1]];
        invalidateCurveLut();
        requestRender();
        await wait(250);
        await syncScopeReadback();

        // The Detail controls have to be on for the chain to run at all.
        sliders.sharpeningAmount.el.value = '60';
        sliders.sharpeningDetail.el.value = '30';
        sliders.texture.el.value = '20';
        sliders.clarity.el.value = '20';
        sliders.dehaze.el.value = '15';
        requestRender();
        await wait(250);
        await syncScopeReadback();
        results.histogramBefore = countNonZeroPixels();

        const rect = toneCurveCanvas.getBoundingClientRect();
        const fire = (type, x, y) => toneCurveCanvas.dispatchEvent(new PointerEvent(type, {
            bubbles: true, cancelable: true, pointerId: 21, pointerType: 'mouse',
            clientX: rect.left + rect.width * x, clientY: rect.top + rect.height * y,
        }));
        const before = curvePoints.rgb.map(point => [...point]);
        fire('pointerdown', 0.5, 0.55);
        const downIndex = curveDragIndex;
        for (const [x, y] of [[0.6, 0.62], [0.7, 0.7]]) {
            fire('pointermove', x, y);
            await wait(120);
        }
        const dragged = curvePoints.rgb.map(point => point.map(value => Number(value.toFixed(3))));
        fire('pointerup', 0.7, 0.7);
        await wait(250);
        results.drag = { before, downIndex, dragged, movedX: dragged[downIndex][0] > before[0][0] + 0.05 };

        // The endpoints are real curve endpoints and move freely. Pulling the
        // first one sideways must not create a redundant control point.
        const endpointBefore = curvePoints.rgb.map(point => [...point]);
        fire('pointerdown', 0.0, 0.0);
        for (const [x, y] of [[0.1, 0.05], [0.2, 0.1]]) {
            fire('pointermove', x, y);
            await wait(80);
        }
        fire('pointerup', 0.2, 0.1);
        await wait(200);
        const endpointAfter = curvePoints.rgb.map(point => [...point]);
        results.endpointPull = {
            beforeCount: endpointBefore.length,
            afterCount: endpointAfter.length,
            endpoint: endpointAfter[0],
            nextPoint: endpointAfter[1],
        };

        // The bottom-left dot is the one the plot's rounded corner would clip,
        // so the drag has to start where the dot is actually drawn.
        const previousScroll = inspectorControls.scrollTop;
        inspectorControls.scrollTop = document.getElementById('inspector-curve').offsetTop - 8;
        await wait(120);
        const plot = curveCanvasProjection();
        const canvasRect = toneCurveCanvas.getBoundingClientRect();
        const unitX = canvasRect.width / plot.pixelWidth;
        const unitY = canvasRect.height / plot.pixelHeight;
        const dotX = canvasRect.left + (plot.originX + 0.5) * unitX;
        const dotY = canvasRect.top + (plot.originY + plot.size - 0.5) * unitY;
        const dotTarget = document.elementFromPoint(dotX, dotY);
        results.curvePlotInset = [plot.originX, plot.originY, plot.size];
        results.curveDotTarget = dotTarget ? (dotTarget.id || dotTarget.className || dotTarget.tagName) : null;
        curvePoints.rgb = [[0, 0], [0.5, 0.5], [1, 1]];
        const cornerTarget = dotTarget || toneCurveCanvas;
        const fireAt = (type, clientX, clientY) => cornerTarget.dispatchEvent(new PointerEvent(type, {
            bubbles: true, cancelable: true, pointerId: 51, pointerType: 'mouse',
            clientX, clientY,
        }));
        fireAt('pointerdown', dotX, dotY);
        results.cornerDragIndex = curveDragIndex;
        fireAt('pointermove', dotX, dotY - 26);
        fireAt('pointerup', dotX, dotY - 26);
        results.cornerBlackPoint = curvePoints.rgb.map(point => point.map(v => Number(v.toFixed(3))));
        inspectorControls.scrollTop = previousScroll;

        // Dragging a Detail slider runs the same base-pass/chain sequence, so
        // it has to stay clean too.
        const amountSlider = sliders.sharpeningAmount.el;
        amountSlider.dispatchEvent(new PointerEvent('pointerdown', {
            bubbles: true, pointerId: 31, pointerType: 'mouse',
        }));
        for (const value of ['45', '70', '90']) {
            amountSlider.value = value;
            amountSlider.dispatchEvent(new Event('input', { bubbles: true }));
            await wait(120);
        }
        amountSlider.dispatchEvent(new Event('change', { bubbles: true }));
        amountSlider.dispatchEvent(new PointerEvent('pointerup', {
            bubbles: true, pointerId: 31, pointerType: 'mouse',
        }));
        await wait(250);
        results.detailSliderDrag = { dragging: sliderDragActive };

        // A frame that only moves a Detail slider must leave the base render and
        // every blur in place: one draw call, and pixels identical to a frame
        // whose chain was rebuilt from scratch.
        const originalDrawArrays = gl.drawArrays.bind(gl);
        let drawCalls = 0;
        gl.drawArrays = (...args) => { drawCalls += 1; return originalDrawArrays(...args); };
        const readCanvas = () => {
            const pixels = new Uint8Array(gl.canvas.width * gl.canvas.height * 4);
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            gl.readPixels(
                0, 0, gl.canvas.width, gl.canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels
            );
            return pixels;
        };
        const hashOf = (pixels) => {
            let value = 2166136261;
            for (let index = 0; index < pixels.length; index += 97) {
                value = Math.imul(value ^ pixels[index], 16777619) >>> 0;
            }
            return value;
        };
        // 'spread' is how far the channels are from each other (0 = grayscale),
        // 'range' is how much the picture varies at all.
        const statsOf = (pixels) => {
            let worst = 0;
            let low = 255;
            let high = 0;
            for (let index = 0; index < pixels.length; index += 388) {
                worst = Math.max(worst,
                    Math.abs(pixels[index] - pixels[index + 1]),
                    Math.abs(pixels[index + 1] - pixels[index + 2]));
                low = Math.min(low, pixels[index]);
                high = Math.max(high, pixels[index]);
            }
            return { spread: worst, range: high - low };
        };
        const renderFrame = () => {
            renderWebGL();
            gl.finish();
            return readCanvas();
        };
        const setSlider = (key, value) => {
            sliders[key].el.value = String(value);
            sliders[key].el.dispatchEvent(new Event('input', { bubbles: true }));
        };
        setSlider('sharpeningAmount', 40);
        setSlider('texture', 24);
        sliderDragActive = true;
        renderFrame();
        const dragCounts = [];
        let dragPixels = null;
        for (let index = 0; index < 5; index += 1) {
            setSlider('texture', 25 + index);
            drawCalls = 0;
            dragPixels = renderFrame();
            dragCounts.push(drawCalls);
        }
        results.detailDragDrawCalls = dragCounts;
        const dragHash = hashOf(dragPixels);
        results.finishedHash = dragHash;
        detailStageCache.clear();
        results.detailDragHashMatches = hashOf(renderFrame()) === dragHash;
        sliderDragActive = false;
        results.finishedFrame = statsOf(dragPixels);

        // Alt over a Sharpening control switches the canvas to the grayscale
        // views Lightroom shows; the stored thumbnail keeps the finished frame.
        const pressAlt = (key, pointerId) => {
            const slider = sliders[key].el;
            slider.dispatchEvent(new PointerEvent('pointerdown', {
                bubbles: true, pointerId, pointerType: 'mouse', altKey: true,
            }));
            slider.dispatchEvent(new Event('input', { bubbles: true }));
            return slider;
        };
        const amountDrag = pressAlt('sharpeningAmount', 71);
        const signalPixels = renderFrame();
        results.sharpeningSignalPreview = {
            mode: sharpeningPreviewMode(),
            ...statsOf(signalPixels),
            hash: hashOf(signalPixels),
        };
        // The stored thumbnail runs the same chain with previewMode 0, so it has
        // to stay a finished frame while the canvas shows the Alt view.
        renderDevelopFrame(
            'thumbnail', null, gl.canvas.width, gl.canvas.height, current_geom.crop_rect, 0
        );
        gl.finish();
        const thumbnailPixels = readCanvas();
        results.altPreviewThumbnail = {
            ...statsOf(thumbnailPixels),
            hash: hashOf(thumbnailPixels),
        };
        renderFrame();
        // Radius and Detail have to stay readable before an Amount is set.
        const radiusDrag = pressAlt('sharpeningRadius', 73);
        setSlider('sharpeningAmount', 0);
        results.radiusPreviewAtZeroAmount = {
            mode: sharpeningPreviewMode(),
            ...statsOf(renderFrame()),
        };
        radiusDrag.dispatchEvent(new PointerEvent('pointerup', {
            bubbles: true, pointerId: 73, pointerType: 'mouse',
        }));
        setSlider('sharpeningAmount', 40);
        amountDrag.dispatchEvent(new PointerEvent('pointerup', {
            bubbles: true, pointerId: 71, pointerType: 'mouse',
        }));

        const maskDrag = pressAlt('sharpeningMasking', 72);
        const slider2 = sliders.sharpeningMasking.el;
        slider2.value = '40';
        slider2.dispatchEvent(new Event('input', { bubbles: true }));
        const maskPixels = renderFrame();
        results.sharpeningMaskPreview = {
            mode: sharpeningPreviewMode(),
            ...statsOf(maskPixels),
            hash: hashOf(maskPixels),
        };
        window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Alt' }));
        const finishedPixels = renderFrame();
        results.afterAltRelease = {
            mode: sharpeningPreviewMode(),
            ...statsOf(finishedPixels),
            hash: hashOf(finishedPixels),
        };
        maskDrag.dispatchEvent(new PointerEvent('pointerup', {
            bubbles: true, pointerId: 72, pointerType: 'mouse',
        }));
        results.sharpeningDragReleased = sharpeningDragKey === null;

        const savedRect = previewCanvas.getBoundingClientRect;
        const savedWrapperRect = canvasWrapper.getBoundingClientRect;
        const savedDetailValues = Object.fromEntries(
            ['sharpeningAmount', 'texture', 'clarity', 'dehaze']
                .map(key => [key, sliders[key].el.value])
        );
        const savedDragKey = sharpeningDragKey;
        const savedAlt = sharpeningPreviewAlt;
        previewCanvas.getBoundingClientRect = () => ({
            x: 0, y: 0, left: 0, top: 0,
            width: 8192, height: 5461, right: 8192, bottom: 5461,
        });
        canvasWrapper.getBoundingClientRect = () => ({
            x: 0, y: 0, left: 0, top: 0,
            width: 8192, height: 5461, right: 8192, bottom: 5461,
        });
        for (const key of ['sharpeningAmount', 'texture', 'clarity', 'dehaze']) {
            sliders[key].el.value = '0';
        }
        sharpeningDragKey = 'sharpeningAmount';
        sharpeningPreviewAlt = true;
        results.altLargeRenderTarget = previewRenderTarget(8192, 5461);
        sharpeningDragKey = savedDragKey;
        sharpeningPreviewAlt = savedAlt;
        for (const [key, value] of Object.entries(savedDetailValues)) {
            sliders[key].el.value = value;
        }
        previewCanvas.getBoundingClientRect = savedRect;
        canvasWrapper.getBoundingClientRect = savedWrapperRect;

        const originalEnsureProxyPrepared = ensureProxyPrepared;
        const originalLoadProxyImage = loadProxyImage;
        const originalActivePreviewProxyTarget = activePreviewProxyTarget;
        const originalRequestRender = requestRender;
        let releasePreparation = null;
        let resolutionLoadSucceeds = false;
        let resolutionLoadCalls = 0;
        ensureProxyPrepared = () => new Promise(resolve => { releasePreparation = resolve; });
        loadProxyImage = async () => {
            resolutionLoadCalls += 1;
            return resolutionLoadSucceeds;
        };
        activePreviewProxyTarget = () => null;
        requestRender = () => {};
        previewResolutionAttempts.delete(activeId);
        previewResolutionTarget = 8192;
        const failedUpgrade = refreshActivePreviewResolution();
        results.resolutionAttemptBeforeSuccess = previewResolutionAttempts.has(activeId);
        releasePreparation(8192);
        await failedUpgrade;
        results.resolutionAttemptAfterFailure = previewResolutionAttempts.has(activeId);

        resolutionLoadSucceeds = true;
        previewResolutionTarget = 8192;
        const successfulUpgrade = refreshActivePreviewResolution();
        releasePreparation(8192);
        await successfulUpgrade;
        results.resolutionAttemptAfterSuccess = previewResolutionAttempts.get(activeId) || 0;

        const nativeLongEdge = Math.max(proxyWidth, proxyHeight);
        previewResolutionAttempts.delete(activeId);
        previewResolutionTarget = 8192;
        resolutionLoadCalls = 0;
        const nativeLimitUpgrade = refreshActivePreviewResolution();
        releasePreparation(nativeLongEdge);
        await nativeLimitUpgrade;
        results.resolutionAttemptAtNativeLimit =
            previewResolutionAttempts.get(activeId) || 0;
        results.resolutionLoadCallsAtNativeLimit = resolutionLoadCalls;

        previewResolutionAttempts.delete(activeId);
        previewResolutionTarget = 4096;
        const invalidLimitUpgrade = refreshActivePreviewResolution();
        releasePreparation(0);
        await invalidLimitUpgrade;
        results.resolutionAttemptAfterInvalidLimit =
            previewResolutionAttempts.has(activeId);

        previewResolutionAttempts.delete(activeId);
        previewResolutionTarget = 0;
        ensureProxyPrepared = originalEnsureProxyPrepared;
        loadProxyImage = originalLoadProxyImage;
        activePreviewProxyTarget = originalActivePreviewProxyTarget;
        requestRender = originalRequestRender;

        const savedActiveId = activeId;
        const savedToken = currentImageRequestToken;
        const savedDisplayEntry = proxyDisplayPromises.get(activeId);
        const originalReloadDevelopProxy = reloadDevelopProxy;
        const preparationResolvers = [];
        let reloadCalls = 0;
        ensureProxyPrepared = () => new Promise(resolve => preparationResolvers.push(resolve));
        reloadDevelopProxy = async () => {
            reloadCalls += 1;
            return true;
        };
        currentImageRequestToken = savedToken + 1;
        const oldDisplay = ensureProxyDisplayed(activeId);
        currentImageRequestToken = savedToken + 2;
        const newDisplay = ensureProxyDisplayed(activeId);
        results.displayPromiseIsScopedByToken = oldDisplay !== newDisplay
            && proxyDisplayPromises.get(activeId)?.token === currentImageRequestToken;
        preparationResolvers[0](2560);
        results.staleDisplayResult = await oldDisplay;
        preparationResolvers[1](2560);
        results.currentDisplayResult = await newDisplay;
        results.displayReloadCalls = reloadCalls;
        ensureProxyPrepared = originalEnsureProxyPrepared;
        reloadDevelopProxy = originalReloadDevelopProxy;
        currentImageRequestToken = savedToken;
        activeId = savedActiveId;
        proxyDisplayPromises.delete(savedActiveId);
        if (savedDisplayEntry) proxyDisplayPromises.set(savedActiveId, savedDisplayEntry);

        const savedLutPath = currentLutPath;
        const savedLutId = currentLutId;
        const savedLoadedLutReference = loadedLutReference;
        const savedLutDomain = currentLutDomain;
        const savedHasLut = hasLUT;
        const savedIs1DLut = is1DLUT;
        const savedAutoInvert = autoInvertAppliedActiveImage;
        const savedProxyAnalyzed = proxyHasAnalyzedBase;
        const savedAnalyzedBase = proxyAnalyzedBaseIds.has(savedActiveId);
        const savedKeepRollAnchorNegative = activeFrameKeepsRollAnchorNegative;
        const savedBaseDensity = currentBaseDensity.slice();
        const savedCopiedSettings = copiedSettings;
        const savedPasteDisabled = btnPasteSettings.disabled;
        const savedPasteParams = cloneSettingsValue(saveCurrentState());
        const savedPasteGeom = cloneSettingsValue(current_geom);

        const staleLutToken = savedToken + 10;
        currentImageRequestToken = staleLutToken;
        window.__mockState.lutDelay = 60;
        const staleLut = restoreLutForImage(
            { lut_path: 'slow-a.cube', lut_opacity: 1 },
            { targetId: savedActiveId, token: staleLutToken }
        );
        activeId = 'lut-race-next';
        currentImageRequestToken = staleLutToken + 1;
        await restoreLutForImage(
            { lut_path: null, lut_opacity: 1 },
            { targetId: 'lut-race-next', token: staleLutToken + 1 }
        );
        results.lutStaleResult = await staleLut;
        results.lutRacePath = currentLutPath;
        results.lutRaceHasLut = hasLUT;
        window.__mockState.lutDelay = 0;
        activeId = savedActiveId;
        currentImageRequestToken = savedToken;
        currentLutPath = savedLutPath;
        currentLutId = savedLutId;
        currentLutDomain = savedLutDomain;
        loadedLutReference = savedLoadedLutReference;
        hasLUT = savedHasLut;
        is1DLUT = savedIs1DLut;

        window.__mockState.lutLoadPaths.length = 0;
        const lutSwitchToken = savedToken + 50;
        activeId = 'lut-frame-a';
        currentImageRequestToken = lutSwitchToken;
        await restoreLutForImage(
            { lut_id: 'builtin:test/lut-a', lut_opacity: 1 },
            { targetId: 'lut-frame-a', token: lutSwitchToken }
        );
        activeId = 'lut-frame-b';
        currentImageRequestToken = lutSwitchToken + 1;
        await restoreLutForImage(
            { lut_id: 'builtin:test/lut-b', lut_opacity: 1 },
            { targetId: 'lut-frame-b', token: lutSwitchToken + 1 }
        );
        results.lutSwitchReloaded = window.__mockState.lutLoadPaths.length === 2
            && window.__mockState.lutLoadPaths[1] === 'builtin:test/lut-b'
            && loadedLutReference === 'builtin:test/lut-b';

        activeId = 'lut-frame-a';
        currentImageRequestToken = lutSwitchToken + 2;
        await restoreLutForImage(
            { lut_id: 'builtin:test/lut-a', lut_opacity: 1 },
            { targetId: 'lut-frame-a', token: lutSwitchToken + 2 }
        );
        results.lutUndoReloaded = window.__mockState.lutLoadPaths.length === 3
            && window.__mockState.lutLoadPaths[2] === 'builtin:test/lut-a'
            && loadedLutReference === 'builtin:test/lut-a';

        activeId = 'lut-frame-b';
        currentImageRequestToken = lutSwitchToken + 3;
        await restoreLutForImage(
            { lut_id: 'builtin:test/lut-b', lut_opacity: 1 },
            { targetId: 'lut-frame-b', token: lutSwitchToken + 3 }
        );
        results.lutPasteReloaded = window.__mockState.lutLoadPaths.length === 4
            && window.__mockState.lutLoadPaths[3] === 'builtin:test/lut-b'
            && loadedLutReference === 'builtin:test/lut-b';

        const oldLutOption = document.createElement('option');
        oldLutOption.value = 'builtin:test/existing';
        oldLutOption.textContent = 'Existing';
        const failingLutOption = document.createElement('option');
        failingLutOption.value = 'builtin:test/failing';
        failingLutOption.textContent = 'Failing';
        selectBuiltinLut.append(oldLutOption, failingLutOption);
        currentLutId = 'builtin:test/existing';
        currentLutPath = null;
        currentLutDomain = 'cineon_log';
        selectLutDomain.value = currentLutDomain;
        selectBuiltinLut.value = 'builtin:test/failing';
        window.__mockState.lutFailPaths = ['builtin:test/failing', 'bad-custom.cube'];
        selectBuiltinLut.dispatchEvent(new Event('change'));
        await wait(30);
        results.lutBuiltinFailurePreserved = currentLutId === 'builtin:test/existing'
            && currentLutPath === null
            && currentLutDomain === 'cineon_log'
            && selectBuiltinLut.value === 'builtin:test/existing'
            && selectLutDomain.value === 'cineon_log';

        selectBuiltinLut.value = 'builtin:test/existing';
        window.__mockState.openLutPath = 'bad-custom.cube';
        document.getElementById('btn-load-lut').click();
        await wait(30);
        results.lutCustomFailurePreserved = currentLutId === 'builtin:test/existing'
            && currentLutPath === null
            && currentLutDomain === 'cineon_log'
            && selectBuiltinLut.value === 'builtin:test/existing'
            && selectLutDomain.value === 'cineon_log';
        window.__mockState.lutFailPaths = [];
        window.__mockState.openLutPath = null;
        oldLutOption.remove();
        failingLutOption.remove();

        const savedBuiltinLutCatalog = builtinLutCatalog;
        builtinLutCatalog = [{
            id: 'builtin:test/case-match',
            path: 'C:/Program Files/NexFilm/assets/luts/Kodak Test.cube',
        }];
        const backslash = String.fromCharCode(92);
        results.lutPathCaseMatch = builtinLutEntryForReference(
            'c:/program files/nexfilm/assets/luts/kodak test.cube'
        )?.id === 'builtin:test/case-match';
        results.lutPathFileNameFallback = builtinLutEntryForReference(
            ['D:', 'Old Install', 'assets', 'luts', 'Kodak Test.cube'].join(backslash)
        )?.id === 'builtin:test/case-match';
        builtinLutCatalog = savedBuiltinLutCatalog;

        activeId = savedActiveId;
        currentImageRequestToken = savedToken;
        currentLutPath = savedLutPath;
        currentLutId = savedLutId;
        currentLutDomain = savedLutDomain;
        loadedLutReference = savedLoadedLutReference;
        hasLUT = savedHasLut;
        is1DLUT = savedIs1DLut;

        const exportRollItems = ['roll-export-a', 'roll-export-b', 'roll-export-c'].map(id => ({
            ...clonePreview(previewItems[0]),
            id,
            file_path: 'mock/' + id + '.tif',
            roll_id: 'roll-a',
        }));
        const savedExportView = currentView;
        const savedExportHistoryRoll = historyRollViewId;
        const savedExportHistoryIds = new Set(currentHistoryRollItemIds);
        const savedExportRoll = currentRollViewId;
        const savedExportSelection = new Set(selectedLibraryIds);
        const savedRollFilmstrip = window.__mockState.rollFilmstrip;
        window.__mockState.rollFilmstrip = exportRollItems;
        currentRollViewId = 'roll-a';
        selectedLibraryIds = new Set(['library-frame']);
        const exportCounts = {};
        for (const [name, view, historyRoll, historyIds] of [
            ['historyList', 'history', null, new Set()],
            ['historyOtherRoll', 'history', 'roll-other', new Set(['history-other'])],
            ['calibration', 'calibration', null, new Set()],
        ]) {
            currentView = view;
            historyRollViewId = historyRoll;
            currentHistoryRollItemIds = historyIds;
            document.getElementById('btn-export-roll').click();
            await wait(30);
            exportCounts[name] = currentExportIds().length;
            closeExportModal();
        }
        results.exportRollOverrideCounts = exportCounts;
        results.exportRollSelectionAfterExports = [...selectedLibraryIds];
        results.exportRollSelectionUntouched =
            selectedLibraryIds.size === 1 && selectedLibraryIds.has('library-frame');
        currentView = savedExportView;
        historyRollViewId = savedExportHistoryRoll;
        currentHistoryRollItemIds = savedExportHistoryIds;
        currentRollViewId = savedExportRoll;
        selectedLibraryIds = savedExportSelection;
        window.__mockState.rollFilmstrip = savedRollFilmstrip;

        const originalResolutionEnsure = ensureProxyPrepared;
        const originalResolutionLoad = loadProxyImage;
        const originalResolutionTarget = activePreviewProxyTarget;
        const originalResolutionRender = requestRender;
        const switchedPreparationCalls = [];
        let switchedLoadResult = true;
        let switchedLoadCalls = 0;
        ensureProxyPrepared = (id) => new Promise(resolve => {
            switchedPreparationCalls.push({ id, resolve });
        });
        loadProxyImage = async () => {
            switchedLoadCalls += 1;
            return switchedLoadResult;
        };
        activePreviewProxyTarget = () => 8192;
        requestRender = () => {};
        const savedResolutionActive = activeId;
        const savedResolutionToken = currentImageRequestToken;
        const savedResolutionWidth = proxyWidth;
        const savedResolutionHeight = proxyHeight;

        activeId = 'resolution-a';
        currentImageRequestToken = savedResolutionToken + 100;
        proxyWidth = 2560;
        proxyHeight = 1707;
        previewResolutionTarget = 8192;
        const firstResolutionUpgrade = refreshActivePreviewResolution();
        await wait(10);
        activeId = 'resolution-b';
        currentImageRequestToken = savedResolutionToken + 101;
        previewResolutionTarget = 8192;
        schedulePreviewResolutionRefresh();
        await wait(220);
        switchedPreparationCalls[0].resolve(8192);
        await firstResolutionUpgrade;
        // The adaptive-resolution debounce is 350 ms before the new frame's
        // upgrade is dispatched.
        await wait(420);
        results.resolutionSwitchedToB = switchedPreparationCalls
            .some(call => call.id === 'resolution-b');
        const secondResolutionCall = switchedPreparationCalls
            .find(call => call.id === 'resolution-b');
        if (secondResolutionCall) {
            secondResolutionCall.resolve(8192);
            await wait(80);
        }
        results.resolutionSwitchedUpgradeSucceeded =
            switchedLoadCalls >= 1
            && previewResolutionAttempts.get('resolution-b') === 8192;

        if (previewResolutionTimer !== null) {
            clearTimeout(previewResolutionTimer);
            previewResolutionTimer = null;
        }
        previewResolutionTarget = 0;
        switchedPreparationCalls.length = 0;
        switchedLoadCalls = 0;
        switchedLoadResult = false;
        previewResolutionAttempts.delete('resolution-b');
        activeId = 'resolution-fail';
        currentImageRequestToken = savedResolutionToken + 102;
        previewResolutionTarget = 8192;
        const failedSameFrame = refreshActivePreviewResolution();
        await wait(10);
        switchedPreparationCalls[0].resolve(8192);
        await failedSameFrame;
        await wait(240);
        results.sameFrameFailureRetryCount = switchedPreparationCalls
            .filter(call => call.id === 'resolution-fail').length;

        ensureProxyPrepared = originalResolutionEnsure;
        loadProxyImage = originalResolutionLoad;
        activePreviewProxyTarget = originalResolutionTarget;
        requestRender = originalResolutionRender;
        previewResolutionTarget = 0;
        previewResolutionAttempts.delete('resolution-fail');
        activeId = savedResolutionActive;
        currentImageRequestToken = savedResolutionToken;
        proxyWidth = savedResolutionWidth;
        proxyHeight = savedResolutionHeight;

        const lutUploads = [];
        const originalTexImage3D = gl.texImage3D.bind(gl);
        gl.texImage3D = (...args) => {
            const pixels = args[args.length - 1];
            lutUploads.push(Float32Array.from(pixels || [])[0]);
            return originalTexImage3D(...args);
        };
        const savedLutActive = activeId;
        const savedLutToken = currentImageRequestToken;
        const savedLutPathBeforeRace = currentLutPath;
        const savedHasLutBeforeRace = hasLUT;
        window.__mockState.lutDelay = 80;
        activeId = 'lut-a';
        currentImageRequestToken = savedLutToken + 200;
        const lutA = restoreLutForImage(
            { lut_path: 'lut-x.cube', lut_opacity: 1 },
            { targetId: 'lut-a', token: savedLutToken + 200 }
        );
        results.lutPathNotCommittedBeforeUpload = currentLutPath === savedLutPathBeforeRace;
        activeId = 'lut-b';
        currentImageRequestToken = savedLutToken + 201;
        const lutB = restoreLutForImage(
            { lut_path: 'lut-y.cube', lut_opacity: 1 },
            { targetId: 'lut-b', token: savedLutToken + 201 }
        );
        activeId = 'lut-c';
        currentImageRequestToken = savedLutToken + 202;
        const lutC = restoreLutForImage(
            { lut_path: 'lut-y.cube', lut_opacity: 1 },
            { targetId: 'lut-c', token: savedLutToken + 202 }
        );
        await Promise.all([lutA, lutB, lutC]);
        results.lutRapidSwitchPath = currentLutPath;
        results.lutRapidSwitchHasTexture = hasLUT;
        results.lutRapidSwitchUpload = lutUploads[lutUploads.length - 1];
        gl.texImage3D = originalTexImage3D;
        window.__mockState.lutDelay = 0;
        activeId = savedLutActive;
        currentImageRequestToken = savedLutToken;
        currentLutPath = savedLutPathBeforeRace;
        hasLUT = savedHasLutBeforeRace;
        is1DLUT = savedIs1DLut;

        const autoBeforeUninvertedPaste = autoInvertAppliedActiveImage;
        copiedSettings = {
            settings: ['filmBase'],
            params: {},
            geom: {},
            extra: {
                base_density: [0.2, 0.3, 0.4],
                invert_active: false,
            },
        };
        window.__mockState.applyFilmBaseCalls = 0;
        btnPasteSettings.disabled = false;
        btnPasteSettings.click();
        await wait(80);
        results.pasteUninvertedApplyCalls = window.__mockState.applyFilmBaseCalls;
        results.pasteUninvertedStateUnchanged =
            autoInvertAppliedActiveImage === autoBeforeUninvertedPaste;

        copiedSettings = {
            settings: ['perspective'],
            params: {},
            geom: { angle: 7.5 },
        };
        window.__mockState.updateDelay = 60;
        window.__mockState.updateError = true;
        btnPasteSettings.click();
        await wait(15);
        activeId = 'paste-race-next';
        currentImageRequestToken = savedToken + 20;
        await wait(100);
        results.pasteStaleKeptGeometry = Math.abs(current_geom.angle - 7.5) < 1e-9;
        window.__mockState.updateDelay = 0;
        window.__mockState.updateError = false;
        activeId = savedActiveId;
        currentImageRequestToken = savedToken;
        current_geom = cloneSettingsValue(savedPasteGeom);
        updateUIFromParams(savedPasteParams, current_geom);
        saveCurrentState();

        copiedSettings = {
            settings: ['filmBase'],
            params: {},
            geom: {},
            extra: {
                base_density: [0.2, 0.3, 0.4],
                invert_active: true,
            },
        };
        activeFrameKeepsRollAnchorNegative = true;
        const originalReloadForPaste = reloadDevelopProxy;
        let pasteReloadCalls = 0;
        reloadDevelopProxy = async () => {
            pasteReloadCalls += 1;
            return true;
        };
        window.__mockState.applyFilmBaseCalls = 0;
        btnPasteSettings.click();
        await wait(80);
        results.pasteRollAnchorApplyCalls = window.__mockState.applyFilmBaseCalls;
        results.pasteRollAnchorReloadCalls = pasteReloadCalls;
        results.pasteRollAnchorIsPositive = autoInvertAppliedActiveImage;
        reloadDevelopProxy = originalReloadForPaste;
        activeFrameKeepsRollAnchorNegative = savedKeepRollAnchorNegative;
        autoInvertAppliedActiveImage = savedAutoInvert;
        proxyHasAnalyzedBase = savedProxyAnalyzed;
        if (savedAnalyzedBase) proxyAnalyzedBaseIds.add(savedActiveId);
        else proxyAnalyzedBaseIds.delete(savedActiveId);
        currentBaseDensity = savedBaseDensity;
        copiedSettings = savedCopiedSettings;
        btnPasteSettings.disabled = savedPasteDisabled;
        current_geom = cloneSettingsValue(savedPasteGeom);
        updateUIFromParams(savedPasteParams, current_geom);
        saveCurrentState();
        lastHistogramReadAt = 0;
        renderFrame();
        await wait(50);
        await syncScopeReadback();

        gl.drawArrays = originalDrawArrays;

        results.histogramAfter = countNonZeroPixels();
        results.glErrorAfter = gl ? gl.getError() : null;
    } catch (error) {
        results.previewError = String(error) + ' :: ' + (error.stack || '').split('\\n')[1];
    }
    document.title = 'PREVIEWPROBE' + JSON.stringify(results) + 'END';
    window.__previewProbeComplete = true;
}, 2400);

async function runPreviewRegressionProbe() {
    if (!window.__previewProbeComplete) {
        setTimeout(runPreviewRegressionProbe, 500);
        return;
    }
    const results = window.__probeResults || (window.__probeResults = {});
    try {
        const restoredBwState = captureEditState();
        if (restoredBwState) {
            updateUIFromParams(
                { ...restoredBwState.params, film_mode: 'BW' },
                restoredBwState.geom,
            );
            results.bwRestore = {
                active: document.getElementById('btn-mode-bw')
                    ?.classList.contains('is-active'),
                saturationDisabled: document.getElementById('saturation')?.disabled,
            };
            updateUIFromParams(restoredBwState.params, restoredBwState.geom);
        }

        // P1-1: navigation owns a clean selection, but a double-click into
        // Develop owns exactly the frame that is about to be edited.
        switchView('library');
        selectedLibraryIds = new Set(['a-1', 'b-2']);
        lastSelectedLibraryId = 'b-2';
        lastSelectionScope = 'library';
        updateLibrarySelectionUI();
        switchView('develop');
        results.navigationSelectionCleared = {
            selected: selectedLibraryIds.size,
            exportDisabled: btnExportDialog.disabled,
            exportText: btnExportDialog.textContent,
            exportIds: currentExportIds(),
        };

        switchView('library');
        selectedLibraryIds = new Set(['a-1', 'b-2']);
        lastSelectedLibraryId = 'b-2';
        lastSelectionScope = 'library';
        updateLibrarySelectionUI();
        switchView('history');
        results.historyNavigationSelectionCleared = {
            selected: selectedLibraryIds.size,
            exportDisabled: btnExportDialog.disabled,
            exportIds: currentExportIds(),
        };

        switchView('library');
        selectedLibraryIds = new Set(['a-1', 'b-2']);
        lastSelectedLibraryId = 'b-2';
        lastSelectionScope = 'library';
        updateLibrarySelectionUI();
        const libraryCard = createLibraryItemElement(previewItems[0], ['a-1', 'b-2']);
        document.body.appendChild(libraryCard);
        libraryCard.dispatchEvent(new MouseEvent('dblclick', {
            bubbles: true,
            cancelable: true,
            detail: 2,
        }));
        await wait(150);
        results.libraryDoubleClickExport = {
            view: currentView,
            selected: [...selectedLibraryIds],
            exportDisabled: btnExportDialog.disabled,
            exportText: btnExportDialog.textContent,
            exportIds: currentExportIds(),
        };
        libraryCard.remove();

        switchView('history');
        historyRollViewId = 'roll-a';
        currentRollViewId = 'roll-a';
        isRollEditing = true;
        await renderLibraryAndFilmstrip(false);
        await wait(80);
        const historyCard = document.querySelector(
            '#history-internal-grid .library-item[data-id="a-1"]'
        );
        if (!historyCard) throw new Error('History did not render frame a-1');
        historyCard.dispatchEvent(new MouseEvent('dblclick', {
            bubbles: true,
            cancelable: true,
            detail: 2,
        }));
        await wait(150);
        results.historyDoubleClickExport = {
            view: currentView,
            selected: [...selectedLibraryIds],
            exportDisabled: btnExportDialog.disabled,
            exportText: btnExportDialog.textContent,
            exportIds: currentExportIds(),
        };

        // P1-3: Straighten and Film Area calibration are mutually exclusive.
        switchView('develop');
        await selectImage('a-1', { force: true });
        await wait(100);
        enterCalibrationMode();
        const calibrationVisible = !document.getElementById('calibration-overlay')
            .classList.contains('hidden');
        setPerspectiveMode(true);
        results.calibrationPerspectiveExclusive = {
            wasVisible: calibrationVisible,
            calibrationActive: isCalibrationMode,
            perspectiveActive: isPerspectiveMode,
            overlayHidden: document.getElementById('calibration-overlay')
                .classList.contains('hidden'),
            inspectorLocked: developInspector.classList.contains('calibration-locked'),
            blockerHidden: rightPanelBlocker.classList.contains('hidden'),
        };
        setPerspectiveMode(false);

        // P1-5: Undo restores the Roll-anchored negative placeholder; Redo
        // brings the positive canvas back, including the reload path when the
        // retained proxy had to be discarded.
        switchView('develop');
        activeId = 'a-1';
        currentImageRequestToken += 1;
        activeProxyIsFull = true;
        const savedUndo = undoStacks['a-1'];
        const savedRedo = redoStacks['a-1'];
        const savedRestoreFlag = historyRestoreInProgress;
        const savedPlaceholder = activeFrameKeepsRollAnchorNegative;
        const normalState = captureEditState();
        normalState.keeps_roll_anchor_negative = false;
        const rollNegativeState = JSON.parse(JSON.stringify(normalState));
        rollNegativeState.keeps_roll_anchor_negative = true;
        rollNegativeState.auto_invert_applied = false;
        rollNegativeState.proxy_has_analyzed_base = false;
        activeFrameKeepsRollAnchorNegative = false;
        undoStacks['a-1'] = [rollNegativeState];
        redoStacks['a-1'] = [];
        historyRestoreInProgress = false;
        await restoreEditHistory('undo');
        const placeholder = document.getElementById('thumbnail-placeholder');
        let placeholderDrawCalls = 0;
        const originalDrawArraysForPlaceholder = gl.drawArrays.bind(gl);
        gl.drawArrays = (...args) => {
            placeholderDrawCalls += 1;
            return originalDrawArraysForPlaceholder(...args);
        };
        renderWebGL();
        gl.drawArrays = originalDrawArraysForPlaceholder;
        results.rollAnchorUndoPlaceholder = {
            keepsNegative: activeFrameKeepsRollAnchorNegative,
            canvasHidden: previewCanvas.style.display === 'none',
            placeholderVisible: placeholder?.style.display === 'block',
            placeholderRendered: placeholder?.dataset.rendered,
            renderDrawCalls: placeholderDrawCalls,
        };

        const originalRestoreReload = reloadDevelopProxy;
        let restoreReloadCalls = 0;
        reloadDevelopProxy = async () => {
            restoreReloadCalls += 1;
            previewCanvas.style.display = 'block';
            hideThumbnailPlaceholder();
            return true;
        };
        activeProxyIsFull = false;
        proxyPixels = null;
        await restoreEditHistory('redo');
        results.rollAnchorRedoReload = {
            keepsNegative: activeFrameKeepsRollAnchorNegative,
            canvasVisible: previewCanvas.style.display === 'block',
            placeholderHidden: placeholder?.style.display === 'none',
            reloadCalls: restoreReloadCalls,
        };

        activeProxyIsFull = true;
        proxyPixels = new Uint16Array(4);
        await restoreEditHistory('undo');
        await restoreEditHistory('redo');
        results.rollAnchorRedoReveal = {
            keepsNegative: activeFrameKeepsRollAnchorNegative,
            canvasVisible: previewCanvas.style.display === 'block',
            placeholderHidden: placeholder?.style.display === 'none',
            reloadCalls: restoreReloadCalls,
        };
        reloadDevelopProxy = originalRestoreReload;

        const guardedState = captureEditState();
        guardedState.pipeline_state = JSON.parse(JSON.stringify(guardedState.pipeline_state));
        guardedState.pipeline_state.processing_report.fallback_reason =
            'cross-frame restore guard';
        undoStacks['a-1'] = [guardedState];
        redoStacks['a-1'] = [];
        const originalPersistForGuard = persistGeometryQueued;
        let releaseRestorePersist = null;
        persistGeometryQueued = () => new Promise(resolve => {
            releaseRestorePersist = resolve;
        });
        const restoreCallsBeforeGuard = window.__mockState.restoreImageEditStateCalls;
        const guardedRestore = restoreEditHistory('undo');
        await wait(30);
        activeId = 'b-2';
        currentImageRequestToken += 1;
        releaseRestorePersist();
        await guardedRestore;
        results.restoreCrossFrameGuard = {
            restoreCalls: window.__mockState.restoreImageEditStateCalls - restoreCallsBeforeGuard,
            restoreInProgress: historyRestoreInProgress,
        };
        persistGeometryQueued = originalPersistForGuard;
        undoStacks['a-1'] = savedUndo;
        redoStacks['a-1'] = savedRedo;
        historyRestoreInProgress = savedRestoreFlag;
        activeFrameKeepsRollAnchorNegative = savedPlaceholder;
        activeId = 'a-1';
        currentImageRequestToken += 1;

        // P2: a source-limited proxy records the global ceiling, not only the
        // tier whose decode stopped at the native edge.
        const originalEnsureForNative = ensureProxyPrepared;
        const originalLoadForNative = loadProxyImage;
        const originalTargetForNative = activePreviewProxyTarget;
        const originalRenderForNative = requestRender;
        let releaseNativePreparation = null;
        let nativeLoadCalls = 0;
        ensureProxyPrepared = () => new Promise(resolve => {
            releaseNativePreparation = resolve;
        });
        loadProxyImage = async () => {
            nativeLoadCalls += 1;
            return false;
        };
        activePreviewProxyTarget = () => null;
        requestRender = () => {};
        previewResolutionAttempts.delete('a-1');
        previewResolutionTarget = 4096;
        const nativeLimitRefresh = refreshActivePreviewResolution();
        releaseNativePreparation(Math.max(proxyWidth, proxyHeight));
        await nativeLimitRefresh;
        results.resolutionAttemptAtSourceLimit =
            previewResolutionAttempts.get('a-1') || 0;
        results.resolutionLoadCallsAtSourceLimit = nativeLoadCalls;
        ensureProxyPrepared = originalEnsureForNative;
        loadProxyImage = originalLoadForNative;
        activePreviewProxyTarget = originalTargetForNative;
        requestRender = originalRenderForNative;

        // P1-2: import_complete leaves the destructive controls disabled until
        // the delayed button restore actually closes the import transaction.
        switchView('library');
        historyRollViewId = null;
        currentRollViewId = 'roll-a';
        isRollEditing = true;
        initImportToast(1, '900');
        const calibrateDuringImport = btnCalibrateDensity.disabled;
        await window.__emit('import_complete', {
            session_id: '900',
            total: 1,
            processed: 1,
            failed: 0,
            roll_id: 'roll-a',
            imported_paths: ['mock/a-1.tif'],
        });
        const calibrateBeforeDelay = btnCalibrateDensity.disabled;
        await wait(900);
        results.importCalibrationRecovery = {
            duringImport: calibrateDuringImport,
            beforeDelay: calibrateBeforeDelay,
            afterDelay: btnCalibrateDensity.disabled,
            importInProgress,
        };

        // Step 3C: rapid A -> B -> A right after a quarter-turn awaits
        // geometrySyncChain before flushing outgoing thumbnail persistence.
        switchView('develop');
        publishThumbnailUpdate('a-1', previewThumb, { rendered: true });
        await selectImage('a-1', { force: true });
        for (let attempt = 0; attempt < 20 && !proxyHasAnalyzedBase; attempt += 1) {
            await wait(40);
        }
        let releaseGeometryGate = null;
        window.__mockState.holdGeometryUpdate = new Promise(resolve => {
            releaseGeometryGate = resolve;
        });
        window.__mockState.ipcTrace = [];
        applyQuarterTurn('left');
        // Ensure a pending thumbnail persist exists for frame a-1.
        pendingThumbnailPersist = {
            id: 'a-1',
            thumbnail: previewThumb,
            generation: developOperationRevision,
        };
        const switchToB = selectImage('b-2');
        await wait(25);
        const setThumbBeforeGeom = window.__mockState.ipcTrace.indexOf('set_thumbnail_data:a-1');
        releaseGeometryGate();
        window.__mockState.holdGeometryUpdate = null;
        await wait(10);
        const switchBackToA = selectImage('a-1');
        await Promise.all([switchToB, switchBackToA]);
        for (let attempt = 0; attempt < 20 && !proxyHasAnalyzedBase; attempt += 1) {
            await wait(40);
        }
        const geomIndex = window.__mockState.ipcTrace.indexOf('update_geometry:a-1');
        const thumbIndex = window.__mockState.ipcTrace.indexOf('set_thumbnail_data:a-1');
        results.rapidAbaAfterRotate = {
            setThumbBeforeGeom,
            geomIndex,
            thumbIndex,
            activeId,
            autoInvert: autoInvertAppliedActiveImage,
            proxyHasAnalyzedBase,
            canvasVisible: previewCanvas.style.display === 'block',
        };
        window.__mockState.ipcTrace = null;
    } catch (error) {
        results.lateProbeError = String(error) + ' :: '
            + String(error.stack || '').split('\\n')[1];
    }
    document.title = 'PREVIEWPROBE' + JSON.stringify(results) + 'END';
}
setTimeout(runPreviewRegressionProbe, 5000);

if (window.__uiShotMode && window.__uiShotFilmArea) {
    setTimeout(() => {
        try {
            switchView('develop');
            enterCalibrationMode();
            calibrationPoints = [[0.10, 0.13], [0.90, 0.12], [0.90, 0.83], [0.10, 0.82]];
            setFilmAreaAspectLock('3:2', false);
            updateCalibrationPolygon();
        } catch (error) {
            window.__uiErrors.push('film-area screenshot: ' + String(error));
        }
    }, 20000);
}
</script>`;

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

const pagePath = path.join(root, 'develop-detail-verify.html');
const shotPath = process.env.NEXFILM_UI_SHOT;
const shotTheme = process.env.NEXFILM_UI_SHOT_THEME || 'dark';
const shotLanguage = process.env.NEXFILM_UI_SHOT_LANGUAGE || '';
fs.writeFileSync(
    pagePath,
    fs.readFileSync(path.join(root, 'index.html'), 'utf8')
        .replace(
            '<script src="geometry.js"></script>',
            `<script>window.__uiShotMode = ${Boolean(shotPath)};` +
                `window.__uiShotAnchor = ${JSON.stringify(process.env.NEXFILM_UI_SHOT_ANCHOR || '')};` +
                `window.__uiShotFilmArea = ${Boolean(process.env.NEXFILM_UI_SHOT_FILM_AREA)};` +
                `${shotPath ? `localStorage.setItem('nexfilm-theme', ${JSON.stringify(shotTheme)});` : ''}` +
                `${shotPath && shotLanguage ? `localStorage.setItem('nexfilm-language', ${JSON.stringify(shotLanguage)});` : ''}</script>\n` +
                `${stub}\n    <script src="geometry.js"></script>`
        )
        .replace('</body>', `${probe}\n</body>`)
);

let results;
try {
    const args = [
        '--headless=new',
        '--no-sandbox',
        '--disable-gpu-sandbox',
        '--enable-webgl',
        '--allow-file-access-from-files',
        '--ignore-gpu-blocklist',
        '--use-angle=swiftshader',
        '--virtual-time-budget=40000',
        '--window-size=1600,1000',
        '--dump-dom',
        pathToFileURL(pagePath).href,
    ];
    // Set NEXFILM_UI_SHOT=<file> to also capture the rendered inspector.
    if (process.env.NEXFILM_UI_SHOT) {
        args.push(`--screenshot=${process.env.NEXFILM_UI_SHOT}`);
    }
    const run = childProcess.spawnSync(browser, args, { encoding: 'utf8', timeout: 120000 });
    if (run.error) throw run.error;
    const match = run.stdout.match(/<title[^>]*>PREVIEWPROBE([\s\S]*?)END<\/title>/);
    if (!match) {
        const target = path.join(__dirname, '..', 'target');
        fs.mkdirSync(target, { recursive: true });
        fs.writeFileSync(path.join(target, 'verify-develop-detail-ui.failed.html'), run.stdout);
        fs.writeFileSync(path.join(target, 'verify-develop-detail-ui.failed.stderr.txt'), run.stderr);
        throw new Error(`The Develop view did not report its state: ${run.stderr.trim().slice(0, 500)}`);
    }
    const payload = match[1]
        .replaceAll('&quot;', '"')
        .replaceAll('&amp;', '&')
        .replaceAll('&lt;', '<')
        .replaceAll('&gt;', '>');
    results = JSON.parse(payload);
} finally {
    fs.rmSync(pagePath, { force: true });
}

assert.deepEqual(results.errors, [], 'the UI reported uncaught errors');
assert.equal(results.probeError, undefined, `the inspector probe failed: ${results.probeError}`);
assert.deepEqual(
    results.bwRestore,
    { active: true, saturationDisabled: true },
    'restoring a BW frame must keep B&W active instead of falling back to Color',
);
assert.equal(results.group, true, 'the Tone Curve section is missing');
assert.equal(results.expandedBefore, true, 'sections must start expanded');
assert.equal(results.collapsedAfter, true, 'the toggle did not collapse the section');
assert.equal(results.ariaAfter, 'false', 'the toggle did not report its state');
assert.equal(results.expandedAgain, true, 'the toggle did not re-open the section');
assert.deepEqual(
    results.collapsedModules,
    ['density', 'printer', 'curve', 'aesthetics', 'detail', 'sprocket', 'input', 'print'],
    'the collapsible sections do not match the panel order'
);
assert.equal(results.navButtons, 10, 'the module navigation does not carry every section');
assert.equal(results.curveChannels, 4, 'the curve editor is missing a channel tab');
assert.equal(results.detailSliders, 7, 'the Detail panel is missing controls');
assert.deepEqual(
    results.copyOptions,
    ['curve', 'sharpen', 'texture', 'clarity', 'dehaze'],
    'Copy Settings does not carry the curve and detail controls'
);
assert.ok(
    results.curveLutMidpoint > 0.15 && results.curveLutMidpoint < 0.25,
    `the preview curve table is wrong: ${results.curveLutMidpoint}`
);
assert.equal(results.detailActive, true, 'the Detail stage did not activate');
assert.deepEqual(
    results.detailSigmas.map(value => Number(value.toFixed(3))),
    [1, 0.6, 1.6, 7.68],
    'the Detail radii do not follow the shared reference scale'
);
assert.deepEqual(results.dehazeWindow, [40, 10], 'the haze window is wrong');
assert.equal(results.detailGlError, 0, 'the Detail pass chain reported a GL error');
assert.deepEqual(
    results.detailTargets,
    ['base', 'coarse-h', 'coarse-v', 'fine-h', 'fine-v', 'texture-h', 'texture-v'],
    'the Detail chain did not allocate the expected render targets'
);

assert.deepEqual(
    results.localeLabels,
    ['曲线', '细节'],
    'the Tone Curve and Detail headings must follow the interface language'
);
assert.deepEqual(
    results.headerBackgrounds.filter(entry => !entry.endsWith('rgba(0, 0, 0, 0)')),
    [],
    'section headings must not carry a fill'
);
assert.equal(results.previewError, undefined, `the preview probe failed: ${results.previewError}`);
assert.equal(results.proxyFull, true, 'the preview proxy never loaded');
assert.equal(results.drag?.movedX, true, 'a curve drag did not follow the pointer horizontally');
assert.equal(
    results.endpointPull?.afterCount,
    results.endpointPull?.beforeCount,
    'a sideways endpoint drag must not create a redundant control point'
);
assert.ok(
    results.endpointPull?.endpoint?.[0] > 0.15 && results.endpointPull?.endpoint?.[1] > 0.05,
    `the first endpoint must follow the pointer: ${JSON.stringify(results.endpointPull)}`
);
assert.ok(
    results.endpointPull?.endpoint?.[0] < results.endpointPull?.nextPoint?.[0],
    `the first endpoint must not cross its neighbour: ${JSON.stringify(results.endpointPull)}`
);
assert.ok(
    results.curvePlotInset[0] === results.curvePlotInset[1] && results.curvePlotInset[0] > 0,
    `the curve plot must be inset from the canvas edge: ${results.curvePlotInset}`
);
assert.equal(
    results.curveDotTarget,
    'tone-curve-canvas',
    'the bottom-left dot must be drawn where the canvas itself receives the pointer'
);
assert.equal(results.cornerDragIndex, 0, 'a drag from the bottom-left dot must grab the black point');
assert.ok(
    results.cornerBlackPoint[0][1] > 0.02,
    `the black point did not follow the drag: ${JSON.stringify(results.cornerBlackPoint)}`
);
assert.ok(
    Math.abs(results.cornerBlackPoint[0][0]) <= 0.02,
    `the black point keeps its input value within pixel tolerance: ${JSON.stringify(
        results.cornerBlackPoint
    )}`
);
assert.equal(results.detailSliderDrag?.dragging, false, 'a Detail slider drag must release its drag state');
assert.ok(
    results.detailDragDrawCalls.filter(count => count === 1).length >= 4,
    `a Detail drag re-ran passes it could reuse: ${results.detailDragDrawCalls}`
);
assert.equal(
    results.detailDragHashMatches,
    true,
    'a frame that reused the Detail chain must match a rebuilt frame'
);
assert.ok(results.finishedFrame?.spread > 0, 'the finished frame must not be grayscale');
assert.ok(results.finishedFrame?.range > 0, 'the finished frame must carry a picture');
assert.equal(results.sharpeningSignalPreview?.mode, 2, 'Alt over Amount must show the sharpening signal');
assert.equal(results.sharpeningSignalPreview?.spread, 0, 'the sharpening signal view must be grayscale');
assert.ok(
    results.sharpeningSignalPreview?.range > 6,
    `the sharpening signal view must show the edges: ${JSON.stringify(
        results.sharpeningSignalPreview)}`
);
assert.notEqual(
    results.sharpeningSignalPreview?.hash,
    results.finishedHash,
    'the sharpening preview must replace the finished frame'
);
assert.equal(results.sharpeningMaskPreview?.mode, 1, 'Alt over Masking must show the mask');
assert.equal(results.sharpeningMaskPreview?.spread, 0, 'the mask view must be grayscale');
assert.ok(
    results.sharpeningMaskPreview?.range > 40,
    `the mask view must show masked and unmasked areas: ${JSON.stringify(
        results.sharpeningMaskPreview)}`
);
assert.notEqual(
    results.sharpeningMaskPreview?.hash,
    results.sharpeningSignalPreview?.hash,
    'the mask view and the sharpening signal view are different pictures'
);
assert.equal(results.afterAltRelease?.mode, 0, 'releasing Alt must leave the preview');
assert.ok(results.afterAltRelease?.spread > 0, 'releasing Alt must bring the colour back');
assert.equal(results.sharpeningDragReleased, true, 'the Sharpening drag state must be released');
assert.ok(
    results.altLargeRenderTarget?.width <= 4096
        && results.altLargeRenderTarget?.height <= 4096,
    `Alt preview must keep the 4096px Detail ceiling: ${JSON.stringify(
        results.altLargeRenderTarget)}`
);
assert.equal(
    results.resolutionAttemptBeforeSuccess,
    false,
    'an adaptive resolution request must not be recorded before its texture succeeds'
);
assert.equal(
    results.resolutionAttemptAfterFailure,
    false,
    'a failed adaptive resolution request must be retryable'
);
assert.equal(
    results.resolutionAttemptAfterSuccess,
    8192,
    'a successful adaptive resolution request must be recorded'
);
assert.equal(
    results.resolutionAttemptAtNativeLimit,
    8192,
    'a positive native-resolution limit must record the requested tier and stop retrying'
);
assert.equal(
    results.resolutionLoadCallsAtNativeLimit,
    0,
    'a native-resolution limit must not reload the same proxy texture'
);
assert.equal(
    results.resolutionAttemptAfterInvalidLimit,
    false,
    'an invalid prepared-proxy limit must remain retryable'
);
assert.deepEqual(
    results.exportRollOverrideCounts,
    { historyList: 3, historyOtherRoll: 3, calibration: 3 },
    'Export Roll must carry the complete roll independently of the current view selection'
);
assert.equal(
    results.exportRollSelectionUntouched,
    true,
    `Export Roll must not pollute the Library selection: ${
        JSON.stringify(results.exportRollSelectionAfterExports)}`
);
assert.equal(
    results.resolutionSwitchedToB,
    true,
    'a frame upgrade interrupted by a switch must schedule the new frame'
);
assert.equal(
    results.resolutionSwitchedUpgradeSucceeded,
    true,
    'the new frame must complete its high-resolution upgrade'
);
assert.equal(
    results.sameFrameFailureRetryCount,
    1,
    'a same-frame failed upgrade must not retry forever'
);
assert.equal(
    results.displayPromiseIsScopedByToken,
    true,
    're-selecting the same frame must not reuse a stale proxy display promise'
);
assert.equal(
    results.staleDisplayResult,
    false,
    'the stale proxy display request must stop before it reveals the canvas'
);
assert.equal(
    results.currentDisplayResult,
    true,
    'the newest proxy display request must complete'
);
assert.equal(
    results.displayReloadCalls,
    1,
    'only the newest proxy display request may reload the frame'
);
assert.equal(
    results.lutStaleResult,
    false,
    'a LUT that finishes after the active frame changed must be discarded'
);
assert.equal(
    results.lutRacePath,
    null,
    'a stale LUT must not replace the current frame LUT path'
);
assert.equal(
    results.lutRaceHasLut,
    false,
    'a stale LUT must not install a texture on the current frame'
);
assert.equal(
    results.lutSwitchReloaded,
    true,
    'switching from frame A (LUT 1) to frame B (LUT 2) must reload the GPU texture'
);
assert.equal(
    results.lutUndoReloaded,
    true,
    'Undo back to a previous LUT must reload its GPU texture'
);
assert.equal(
    results.lutPasteReloaded,
    true,
    'Paste Settings with a different LUT must reload its GPU texture'
);
assert.equal(
    results.lutBuiltinFailurePreserved,
    true,
    'a failed built-in LUT load must preserve the previously selected LUT and domain'
);
assert.equal(
    results.lutCustomFailurePreserved,
    true,
    'a failed custom LUT load must preserve the previously selected LUT and domain'
);
assert.equal(
    results.lutPathCaseMatch,
    true,
    'built-in LUT path matching must normalize separators and case'
);
assert.equal(
    results.lutPathFileNameFallback,
    true,
    'an old absolute built-in LUT path must fall back by file name'
);
assert.equal(
    results.lutPathNotCommittedBeforeUpload,
    true,
    'restoreLutForImage must not publish the path before the texture upload succeeds'
);
assert.equal(
    results.lutRapidSwitchPath,
    'lut-y.cube',
    'the final frame in an A(X) -> B(Y) -> C(Y) switch must retain LUT Y'
);
assert.equal(
    results.lutRapidSwitchHasTexture,
    true,
    'the final frame must have a LUT texture'
);
assert.equal(
    results.lutRapidSwitchUpload,
    Math.fround(0.9),
    'the uploaded GPU LUT must be Y, not the stale X'
);
assert.equal(
    results.pasteUninvertedApplyCalls,
    0,
    'Paste Settings must not force inversion from an un-inverted source'
);
assert.equal(
    results.pasteUninvertedStateUnchanged,
    true,
    'Paste Settings must leave the target inversion state unchanged'
);
assert.equal(
    results.pasteStaleKeptGeometry,
    true,
    'a failed paste must not roll back a frame selected after it started'
);
assert.equal(
    results.pasteRollAnchorApplyCalls,
    1,
    'Paste Settings must apply a film base from an inverted source'
);
assert.equal(
    results.pasteRollAnchorReloadCalls,
    1,
    'Paste Settings must reveal a staged Roll frame after applying its film base'
);
assert.equal(
    results.pasteRollAnchorIsPositive,
    true,
    'Paste Settings must activate the positive preview for a staged Roll frame'
);
assert.ok(
    results.altPreviewThumbnail?.spread > 0,
    `the stored thumbnail must keep the finished frame: ${JSON.stringify(
        results.altPreviewThumbnail)}`
);
assert.notEqual(
    results.altPreviewThumbnail?.hash,
    results.sharpeningSignalPreview?.hash,
    'the Alt view must not reach the stored thumbnail'
);
assert.equal(
    results.radiusPreviewAtZeroAmount?.mode, 2, 'Alt over Radius must show the sharpening signal'
);
assert.ok(
    results.radiusPreviewAtZeroAmount?.range > 6,
    `the Radius view must show edges before an Amount is set: ${JSON.stringify(
        results.radiusPreviewAtZeroAmount)}`
);
assert.ok(
    results.histogramAfter > results.histogramBefore * 0.9,
    `the scope readback collapsed after the drag: ${results.histogramBefore} -> ${results.histogramAfter}`
);
assert.deepEqual(results.glFailures, [], 'the WebGL passes reported errors');
assert.equal(results.glErrorAfter, 0, 'the WebGL context reported an error after the drag');

const mainSource = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
assert.match(
    mainSource,
    /detailControlsAreActive\(\) \|\| sharpeningPreviewMode\(\) !== 0/,
    'the preview render target must apply the Detail ceiling to Alt sharpening views'
);
assert.doesNotMatch(
    mainSource,
    /previewTextureHalfFloat\s*=\s*false/,
    'a single texture upload failure must not disable RGBA16F for the whole session'
);
assert.match(
    mainSource,
    /previewResolutionAttempts\.clear\(\);/,
    'WebGL context loss must release stale adaptive-resolution attempts'
);
assert.match(
    mainSource,
    /if \(\(pendingSelectId \?\? activeId\) === id && !force\) return;/,
    'selectImage must de-duplicate against the newest requested frame'
);
assert.match(
    mainSource,
    /if \(existing\?\.token === token\) return existing\.promise;/,
    'proxy display promises must be scoped by image request token'
);
assert.match(
    mainSource,
    /const sourceWasInverted = copiedSettings\.extra\?\.invert_active !== false;/,
    'Paste Settings must not force inversion from an un-inverted source'
);
assert.match(
    mainSource,
    /wasKeepingRollAnchorNegative[\s\S]{0,700}?reloadDevelopProxy\(current_geom/,
    'pasting a film base into a staged Roll frame must reveal the developed proxy'
);
assert.match(
    mainSource,
    /await invoke\('load_3d_lut', \{ path: reference \}\);[\s\S]{0,220}?if \(!lutRequestIsCurrent\(request\)\) return false;/,
    'an asynchronously loaded LUT must be discarded after the active frame changes'
);
assert.match(
    mainSource,
    /const alreadyLoaded = hasLUT && loadedLutReference === reference;/,
    'LUT reuse must compare the reference actually uploaded to the GPU texture'
);
assert.match(
    mainSource,
    /if \(params\?\.lut_id \|\| params\?\.lut_path\) \{/,
    'WebGL context recovery must reload built-in as well as custom LUTs'
);
assert.match(
    mainSource,
    /if \(currentView !== 'develop' \|\| hasActiveModalOverlay\(\)\) return;/,
    'Undo/Redo must only run in Develop with no modal open'
);
assert.match(
    mainSource,
    /pipeline_state: JSON\.parse\(JSON\.stringify\(currentPipelineState\)\)/,
    'Undo snapshots must retain the backend pipeline state'
);
assert.match(
    mainSource,
    /invoke\('restore_image_edit_state'[\s\S]{0,260}?pipelineState: nextState\.pipeline_state/,
    'Undo/Redo must restore pipeline state through the backend'
);
assert.match(
    mainSource,
    /lutRequestSeq \+= 1;[\s\S]{0,250}?releaseLutTexture\(\);[\s\S]{0,400}?setMode\('Color'\);/,
    'Reset Color must clear the LUT and return to Color mode'
);
assert.match(
    mainSource,
    /displayPointToOriented\([\s\S]{0,160}?currentDisplayFrame\(\)[\s\S]{0,1800}?decodeProPhotoTransportSample/,
    'White-balance sampling must map the current display frame and decode modern transport samples'
);
assert.match(
    mainSource,
    /if \(isEyedropperActive\) \{[\s\S]{0,180}?if \(isCropMode\) setCropMode\(false\);/,
    'The eyedropper must exit Crop so the overlay cannot swallow the click'
);
assert.match(
    mainSource,
    /if \(selectedCopySettings\(\)\.length === 0\)[\s\S]{0,180}?copySettingsPreset\.dispatchEvent/,
    'Copy Settings must apply the default preset when nothing is selected'
);
assert.match(
    mainSource,
    /quality: parseNumberInput\(exportQuality\)[\s\S]{0,120}?longEdge: parseNumberInput\(exportLongEdge\)/,
    'Export validation must receive zero and empty values instead of coercing defaults'
);
assert.match(
    mainSource,
    /hasActiveModalOverlay\(\)[\s\S]{0,250}?e\.target\?\.tagName === 'SELECT'/,
    'Arrow-key navigation must leave form and modal focus alone'
);
assert.equal(
    results.lateProbeError,
    undefined,
    `the regression probe failed: ${results.lateProbeError}`
);
assert.deepEqual(
    results.navigationSelectionCleared,
    {
        selected: 0,
        exportDisabled: true,
        exportText: 'Export (0)',
        exportIds: [],
    },
    'switching from Library to Develop must clear and repaint the selection'
);
assert.deepEqual(
    results.historyNavigationSelectionCleared,
    {
        selected: 0,
        exportDisabled: true,
        exportIds: [],
    },
    'switching from Library to History must clear the selection and export action'
);
assert.equal(
    results.libraryDoubleClickExport?.view,
    'develop',
    'double-clicking a Library frame must enter Develop'
);
assert.deepEqual(
    results.libraryDoubleClickExport?.exportIds,
    ['a-1'],
    'double-clicking a Library frame must export exactly that frame'
);
assert.equal(results.libraryDoubleClickExport?.exportDisabled, false);
assert.match(results.libraryDoubleClickExport?.exportText || '', /\(1\)$/);
assert.equal(
    results.historyDoubleClickExport?.view,
    'develop',
    'double-clicking a History frame must enter Develop'
);
assert.deepEqual(
    results.historyDoubleClickExport?.exportIds,
    ['a-1'],
    'double-clicking a History frame must export exactly that frame'
);
assert.equal(results.historyDoubleClickExport?.exportDisabled, false);
assert.match(results.historyDoubleClickExport?.exportText || '', /\(1\)$/);
assert.equal(
    results.calibrationPerspectiveExclusive?.wasVisible,
    true,
    'the Film Area overlay must be visible before Straighten is opened'
);
assert.equal(
    results.calibrationPerspectiveExclusive?.calibrationActive,
    false,
    'opening Straighten must exit Film Area calibration'
);
assert.equal(results.calibrationPerspectiveExclusive?.perspectiveActive, true);
assert.equal(results.calibrationPerspectiveExclusive?.overlayHidden, true);
assert.equal(
    results.calibrationPerspectiveExclusive?.inspectorLocked,
    false,
    'opening Straighten must unlock the Develop inspector'
);
assert.equal(results.calibrationPerspectiveExclusive?.blockerHidden, true);
assert.equal(
    results.rollAnchorUndoPlaceholder?.keepsNegative,
    true,
    'Undo must restore the Roll-anchored negative state'
);
assert.equal(
    results.rollAnchorUndoPlaceholder?.canvasHidden,
    true,
    'the positive WebGL canvas must be hidden for a Roll-anchored negative'
);
assert.equal(
    results.rollAnchorUndoPlaceholder?.placeholderVisible,
    true,
    'Undo must show the embedded negative placeholder'
);
assert.equal(results.rollAnchorUndoPlaceholder?.placeholderRendered, 'false');
assert.equal(
    results.rollAnchorUndoPlaceholder?.renderDrawCalls,
    0,
    'renderWebGL must not draw a ProPhoto negative behind the placeholder'
);
assert.equal(
    results.rollAnchorRedoReload?.reloadCalls,
    1,
    'Redo must reload the proxy when the retained pixels were discarded'
);
assert.equal(results.rollAnchorRedoReload?.keepsNegative, false);
assert.equal(results.rollAnchorRedoReload?.canvasVisible, true);
assert.equal(results.rollAnchorRedoReload?.placeholderHidden, true);
assert.equal(
    results.rollAnchorRedoReveal?.reloadCalls,
    1,
    'Redo must reveal an existing proxy without another decode'
);
assert.equal(results.rollAnchorRedoReveal?.keepsNegative, false);
assert.equal(results.rollAnchorRedoReveal?.canvasVisible, true);
assert.equal(results.rollAnchorRedoReveal?.placeholderHidden, true);
assert.deepEqual(
    results.restoreCrossFrameGuard,
    { restoreCalls: 0, restoreInProgress: false },
    'an Undo that outlives its frame must not persist into the new frame'
);
assert.equal(
    results.importCalibrationRecovery?.duringImport,
    true,
    'Calibrate Film must be disabled while an import is active'
);
assert.equal(
    results.importCalibrationRecovery?.beforeDelay,
    true,
    'Calibrate Film must stay disabled until the import toast closes'
);
assert.equal(
    results.importCalibrationRecovery?.afterDelay,
    false,
    'Calibrate Film must re-enable automatically after import completion'
);
assert.equal(results.importCalibrationRecovery?.importInProgress, false);
assert.equal(
    results.resolutionAttemptAtSourceLimit,
    8192,
    'a source-limited proxy must record the full adaptive-resolution ceiling'
);
assert.equal(
    results.resolutionLoadCallsAtSourceLimit,
    0,
    'a source-limited proxy must not reload another texture'
);
assert.equal(
    results.rapidAbaAfterRotate?.setThumbBeforeGeom,
    -1,
    'selectImage must wait for pending geometrySyncChain before persisting thumbnails'
);
assert.ok(
    results.rapidAbaAfterRotate?.geomIndex >= 0
    && results.rapidAbaAfterRotate?.thumbIndex > results.rapidAbaAfterRotate?.geomIndex,
    'update_geometry must settle before set_thumbnail_data during rapid A -> B -> A'
);
assert.equal(
    results.rapidAbaAfterRotate?.activeId,
    'a-1',
    `unexpected activeId: ${JSON.stringify(results.rapidAbaAfterRotate)}`
);
assert.equal(
    results.rapidAbaAfterRotate?.autoInvert,
    true,
    `unexpected autoInvert: ${JSON.stringify(results.rapidAbaAfterRotate)}`
);
assert.equal(
    results.rapidAbaAfterRotate?.proxyHasAnalyzedBase,
    true,
    `unexpected proxyHasAnalyzedBase: ${JSON.stringify(results.rapidAbaAfterRotate)}`
);
assert.equal(
    results.rapidAbaAfterRotate?.canvasVisible,
    true,
    `unexpected canvasVisible: ${JSON.stringify(results.rapidAbaAfterRotate)}`
);

console.log('Develop Detail UI, tone curve editor and WebGL pass chain verified.');
