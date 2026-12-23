const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadWorkbench() {
    const source = fs.readFileSync(path.join(__dirname, 'strip-workbench.js'), 'utf8');
    const window = {
        __TAURI__: { core: { invoke: async () => ({}) } },
    };
    vm.runInNewContext(source, {
        window,
        document: { getElementById: () => null },
        console,
        Math,
        Number,
        String,
        Array,
        Set,
        Map,
        Image: class {},
        HTMLElement: class {},
    });
    return window.NexFilmStripWorkbench;
}

const workbench = loadWorkbench();
assert.ok(workbench?._test, 'test hooks should be exposed');
const {
    t,
    computeZoomPan,
    computeAddedFrameBox,
    constrainTiltedResize,
    getFrameOrientation,
    normalizeQuarterTurns,
    setOptions,
} = workbench._test;

// t(key, params) must forward placeholders instead of dropping params.
setOptions({
    i18nText: (key, params) => key === 'strip.splitPartial'
        ? `Some strips could not be split (${params.count} failed).`
        : key,
});
assert.equal(
    t('strip.splitPartial', { count: 3 }),
    'Some strips could not be split (3 failed).'
);
assert.equal(t('strip.unknown.key'), 'strip.unknown.key');

// Wheel zoom keeps the image point under the pointer fixed even though the
// image is centred in the canvas.
const layout = { left: 300, top: 150, width: 400, height: 200 };
const zoomed = computeZoomPan({
    currentZoom: 1,
    currentPanX: 0,
    currentPanY: 0,
    nextZoom: 2,
    layout,
    offsetX: 600,
    offsetY: 220,
});
assert.equal(zoomed.zoom, 2);
const beforePointX = (600 - layout.left) / layout.width;
const beforePointY = (220 - layout.top) / layout.height;
const afterLeft = (1000 - layout.width * 2) / 2 + zoomed.panX;
const afterTop = (500 - layout.height * 2) / 2 + zoomed.panY;
assert.ok(Math.abs((600 - afterLeft) / (layout.width * 2) - beforePointX) < 1e-9);
assert.ok(Math.abs((220 - afterTop) / (layout.height * 2) - beforePointY) < 1e-9);
assert.ok(zoomed.panX < 0, 'zooming to the right of centre pans the image left');
assert.ok(Math.abs(zoomed.panY - 30) < 1e-9);

// Extreme source aspect ratios must stay inside the normalized source bounds
// while preserving the target frame aspect.
const ultraWidePrevious = { x: 0.9, y: 0.5, width: 0.1, height: 0.95 };
const wideBox = computeAddedFrameBox({
    axis: 'horizontal',
    imageAspect: 25,
    aspect: 1.5,
    previous: ultraWidePrevious,
    angle: 0,
});
assert.ok(wideBox.width > 0 && wideBox.width <= 0.95);
assert.ok(wideBox.height > 0 && wideBox.height <= 0.95);
assert.ok(wideBox.x >= 0 && wideBox.x + wideBox.width <= 1 + 1e-9);
assert.ok(wideBox.y >= 0 && wideBox.y + wideBox.height <= 1 + 1e-9);
assert.ok(
    Math.abs((wideBox.width * 25) / wideBox.height - 1.5) < 1e-9,
    'horizontal frame aspect must be preserved after clamping'
);

const ultraTallBox = computeAddedFrameBox({
    axis: 'vertical',
    imageAspect: 1 / 25,
    aspect: 1.0,
    previous: ultraWidePrevious,
    angle: 0,
});
assert.ok(ultraTallBox.width > 0 && ultraTallBox.width <= 0.95);
assert.ok(ultraTallBox.height > 0 && ultraTallBox.height <= 0.95);
assert.ok(ultraTallBox.x >= 0 && ultraTallBox.x + ultraTallBox.width <= 1 + 1e-9);
assert.ok(ultraTallBox.y >= 0 && ultraTallBox.y + ultraTallBox.height <= 1 + 1e-9);
assert.ok(
    Math.abs((ultraTallBox.width * (1 / 25)) / ultraTallBox.height - 1.0) < 1e-9,
    'vertical frame aspect must be preserved after clamping'
);

let verticalPrevious = { x: 0.05, y: 0.05, width: 0.72, height: 0.18 };
for (let index = 0; index < 3; index++) {
    const next = computeAddedFrameBox({
        axis: 'vertical',
        imageAspect: 1 / 3,
        aspect: 1.333,
        previous: verticalPrevious,
        angle: 0,
    });
    assert.equal(next.x, verticalPrevious.x, 'vertical added frames keep the previous x');
    assert.ok(
        next.y >= verticalPrevious.y + verticalPrevious.height,
        'vertical added frames must advance below the previous frame'
    );
    assert.ok(next.y + next.height <= 1 + 1e-9, 'vertical added frames must stay in bounds');
    verticalPrevious = next;
}

assert.deepEqual(
    [0, 1, 2, 3, -1, -4, 5].map(normalizeQuarterTurns),
    [0, 1, 2, 3, 3, 0, 1],
    'quarter turns must normalize modulo 4'
);
assert.deepEqual(
    [0, 1, 2, 3].map(value => getFrameOrientation({ rotate_90_count: value }).topEdge),
    ['top', 'left', 'bottom', 'right'],
    'the indicator edge must name the source edge that becomes the top after rotating'
);
const orientationStates = [0, 1, 2, 3].map(value =>
    getFrameOrientation({ rotate_90_count: value })
);
assert.deepEqual(
    orientationStates.map(state => state.badge),
    ['', '↻90°', '180°', '↺90°'],
    'each quarter turn must map to its canvas badge'
);
assert.deepEqual(
    orientationStates.map(state => state.stateKey),
    [
        'strip.orientation0',
        'strip.orientationRight90',
        'strip.orientation180',
        'strip.orientationLeft90',
    ],
    'each quarter turn must map to its orientation state label'
);

function frameEdgeMidpoint(frame, edge, imageWidth, imageHeight) {
    const radians = (frame.angle_degrees || 0) * Math.PI / 180;
    const centerX = frame.x + frame.width / 2;
    const centerY = frame.y + frame.height / 2;
    let localX = 0;
    let localY = 0;
    if (edge === 'left') localX = -frame.width / 2;
    if (edge === 'right') localX = frame.width / 2;
    if (edge === 'top') localY = -frame.height / 2;
    if (edge === 'bottom') localY = frame.height / 2;
    const pixelX = localX * imageWidth;
    const pixelY = localY * imageHeight;
    return {
        x: centerX + (pixelX * Math.cos(radians) - pixelY * Math.sin(radians)) / imageWidth,
        y: centerY + (pixelX * Math.sin(radians) + pixelY * Math.cos(radians)) / imageHeight,
    };
}

const tiltedRightStart = {
    x: 0.6,
    y: 0.2,
    width: 0.35,
    height: 0.4,
    angle_degrees: 8,
};
const tiltedRight = constrainTiltedResize({
    start: tiltedRightStart,
    edge: 'right',
    candidateWidth: 0.7,
    candidateHeight: tiltedRightStart.height,
    imageWidth: 1000,
    imageHeight: 800,
});
assert.ok(tiltedRight.width < 0.7, 'expansion past the canvas edge must be capped');
assert.ok(tiltedRight.width > tiltedRightStart.width);
assert.ok(tiltedRight.x >= 0 && tiltedRight.x + tiltedRight.width <= 1 + 1e-9);
assert.ok(tiltedRight.y >= 0 && tiltedRight.y + tiltedRight.height <= 1 + 1e-9);
const fixedLeftBefore = frameEdgeMidpoint(tiltedRightStart, 'left', 1000, 800);
const fixedLeftAfter = frameEdgeMidpoint({ ...tiltedRightStart, ...tiltedRight }, 'left', 1000, 800);
assert.ok(Math.abs(fixedLeftBefore.x - fixedLeftAfter.x) < 1e-9, 'fixed left edge must not slide in x');
assert.ok(Math.abs(fixedLeftBefore.y - fixedLeftAfter.y) < 1e-9, 'fixed left edge must not slide in y');

const tiltedTopStart = {
    x: 0.2,
    y: 0.01,
    width: 0.4,
    height: 0.3,
    angle_degrees: -6,
};
const tiltedTop = constrainTiltedResize({
    start: tiltedTopStart,
    edge: 'top',
    candidateWidth: tiltedTopStart.width,
    candidateHeight: 0.5,
    imageWidth: 1200,
    imageHeight: 900,
});
assert.ok(tiltedTop.height < 0.5 && tiltedTop.height > tiltedTopStart.height);
assert.ok(tiltedTop.x >= 0 && tiltedTop.x + tiltedTop.width <= 1 + 1e-9);
assert.ok(tiltedTop.y >= 0 && tiltedTop.y + tiltedTop.height <= 1 + 1e-9);
const fixedBottomBefore = frameEdgeMidpoint(tiltedTopStart, 'bottom', 1200, 900);
const fixedBottomAfter = frameEdgeMidpoint({ ...tiltedTopStart, ...tiltedTop }, 'bottom', 1200, 900);
assert.ok(Math.abs(fixedBottomBefore.x - fixedBottomAfter.x) < 1e-9, 'fixed bottom edge must not slide in x');
assert.ok(Math.abs(fixedBottomBefore.y - fixedBottomAfter.y) < 1e-9, 'fixed bottom edge must not slide in y');

function createInteractiveWorkbench(cancelMode) {
    const source = fs.readFileSync(path.join(__dirname, 'strip-workbench.js'), 'utf8');
    const elements = new Map();
    const ctx = {
        setTransform() {},
        clearRect() {},
        drawImage() {},
        save() {},
        restore() {},
        translate() {},
        rotate() {},
        fillRect() {},
        strokeRect() {},
        fillText() {},
        beginPath() {},
        closePath() {},
        moveTo() {},
        lineTo() {},
        stroke() {},
        fill() {},
    };
    const createElement = () => ({
        style: {},
        dataset: {},
        hidden: false,
        checked: false,
        value: '',
        textContent: '',
        innerHTML: '',
        classList: { add() {}, remove() {}, toggle() {} },
        setAttribute() {},
        addEventListener() {},
        replaceChildren() {},
        append() {},
        appendChild() {},
        getBoundingClientRect() {
            return { left: 0, top: 0, width: 800, height: 600 };
        },
        setPointerCapture() {},
        releasePointerCapture() {},
    });
    const getElementById = id => {
        if (!elements.has(id)) {
            const element = createElement();
            element.listeners = {};
            element.addEventListener = (type, handler) => {
                (element.listeners[type] ||= []).push(handler);
            };
            if (id === 'strip-workbench-canvas') {
                element.clientWidth = 800;
                element.clientHeight = 600;
                element.width = 0;
                element.height = 0;
                element.getContext = () => ctx;
            }
            if (id === 'strip-safe-inset') element.value = '0.015';
            if (id === 'strip-frame-aspect') element.value = '1.5';
            if (id === 'strip-save-tiff') element.checked = true;
            elements.set(id, element);
        }
        return elements.get(id);
    };
    const splitCalls = [];
    const exportCalls = [];
    const toasts = [];
    let onChangedCalls = 0;
    const invoke = async (command, args) => {
        if (command === 'detect_strip_frames') {
            return {
                parent_frame_id: args.frameId,
                roll_id: 'roll-1',
                file_path: `${args.frameId}.tif`,
                axis: 'horizontal',
                angle_degrees: 0,
                source_width: 1000,
                source_height: 300,
                gate_aspect: 1.5,
                frames: [{
                    x: 0.1,
                    y: 0.1,
                    width: 0.4,
                    height: 0.8,
                    angle_degrees: 0,
                    frame_index: 1,
                }],
            };
        }
        if (command === 'get_embedded_preview') return '';
        if (command === 'split_strip_frame') {
            splitCalls.push(args.frameId);
            return [];
        }
        if (command === 'export_strip_subframes_as_tiff') {
            exportCalls.push(args.frameId);
            if (cancelMode === 'throw') throw 'Cancelled';
            if (cancelMode === 'fail') throw new Error('disk full while writing TIFF');
            return { cancelled: true };
        }
        if (command === 'get_strip_candidate_ids') return [];
        return {};
    };
    const window = {
        __TAURI__: { core: { invoke } },
        devicePixelRatio: 1,
        addEventListener() {},
    };
    vm.runInNewContext(source, {
        window,
        document: { getElementById, createElement },
        console,
        Math,
        Number,
        String,
        Array,
        Set,
        Map,
        Image: class {},
        HTMLElement: class {},
    });
    const workbench = window.NexFilmStripWorkbench;
    workbench.init({
        i18nText: key => key,
        showToast(message, kind) {
            toasts.push({ message, kind });
        },
        onChanged: async () => {
            onChangedCalls++;
        },
        getRollCandidateIds: async () => [],
    });
    return {
        async run() {
            await workbench.open([
                { id: 'strip-a', file_path: 'A.tif' },
                { id: 'strip-b', file_path: 'B.tif' },
            ]);
            const confirm = getElementById('btn-strip-confirm');
            await confirm.listeners.click[0]();
            return { splitCalls, exportCalls, onChangedCalls, toasts };
        },
    };
}

async function createOrientationWorkbench() {
    const source = fs.readFileSync(path.join(__dirname, 'strip-workbench.js'), 'utf8');
    const elements = new Map();
    const preview = {
        drawImages: 0,
        rotations: [],
    };
    const mainDraw = {
        strokes: 0,
        texts: [],
    };
    const ctx = {
        setTransform() {},
        clearRect() {},
        drawImage() {},
        save() {},
        restore() {},
        translate() {},
        rotate() {},
        fillRect() {},
        strokeRect() {},
        fillText() {},
        beginPath() {},
        closePath() {},
        moveTo() {},
        lineTo() {},
        stroke() {
            mainDraw.strokes++;
        },
        fill() {},
    };
    ctx.fillText = text => {
        mainDraw.texts.push(String(text));
    };
    const previewCtx = {
        setTransform() {},
        clearRect() {},
        save() {},
        restore() {},
        beginPath() {},
        rect() {},
        clip() {},
        translate() {},
        scale() {},
        rotate(angle) {
            preview.rotations.push(angle);
        },
        drawImage() {
            preview.drawImages++;
        },
        strokeRect() {},
    };
    const createElement = () => ({
        style: {},
        dataset: {},
        hidden: false,
        checked: false,
        value: '',
        textContent: '',
        innerHTML: '',
        disabled: false,
        classList: { add() {}, remove() {}, toggle() {} },
        setAttribute() {},
        addEventListener() {},
        replaceChildren() {},
        append() {},
        appendChild() {},
        getBoundingClientRect() {
            return { left: 0, top: 0, width: 800, height: 600 };
        },
        setPointerCapture() {},
        releasePointerCapture() {},
    });
    const getElementById = id => {
        if (!elements.has(id)) {
            const element = createElement();
            element.listeners = {};
            element.addEventListener = (type, handler) => {
                (element.listeners[type] ||= []).push(handler);
            };
            if (id === 'strip-workbench-canvas') {
                element.clientWidth = 800;
                element.clientHeight = 600;
                element.width = 0;
                element.height = 0;
                element.getContext = () => ctx;
            }
            if (id === 'strip-frame-preview-canvas') {
                element.clientWidth = 260;
                element.clientHeight = 120;
                element.width = 0;
                element.height = 0;
                element.getContext = () => previewCtx;
            }
            if (id === 'strip-safe-inset') element.value = '0.015';
            if (id === 'strip-frame-aspect') element.value = '1.5';
            elements.set(id, element);
        }
        return elements.get(id);
    };
    const splitFrames = [];
    const invoke = async (command, args) => {
        if (command === 'detect_strip_frames') {
            return {
                parent_frame_id: args.frameId,
                roll_id: 'roll-1',
                file_path: 'strip.tif',
                axis: 'horizontal',
                angle_degrees: 0,
                source_width: 1200,
                source_height: 600,
                gate_aspect: 1.5,
                frames: [
                    {
                        x: 0.04,
                        y: 0.08,
                        width: 0.42,
                        height: 0.84,
                        angle_degrees: 1.0,
                        frame_index: 1,
                        existing_frame_id: 'old-a',
                        rotate_90_count: 0,
                    },
                    {
                        x: 0.52,
                        y: 0.08,
                        width: 0.42,
                        height: 0.84,
                        angle_degrees: -2.0,
                        frame_index: 2,
                        existing_frame_id: 'old-b',
                        rotate_90_count: 2,
                    },
                ],
            };
        }
        if (command === 'get_embedded_preview') return 'preview-data';
        if (command === 'split_strip_frame') {
            splitFrames.push(...(args.frames || []));
            return [];
        }
        return {};
    };
    class MockImage {
        constructor() {
            this.naturalWidth = 1200;
            this.naturalHeight = 600;
        }
        set src(value) {
            this._src = value;
            this.onload?.();
        }
        get src() {
            return this._src || '';
        }
    }
    const window = {
        __TAURI__: { core: { invoke } },
        devicePixelRatio: 1,
        addEventListener() {},
    };
    vm.runInNewContext(source, {
        window,
        document: { getElementById, createElement },
        console,
        Math,
        Number,
        String,
        Array,
        Set,
        Map,
        Image: MockImage,
        HTMLElement: class {},
    });
    const workbench = window.NexFilmStripWorkbench;
    workbench.init({
        i18nText: key => key,
        showToast() {},
        onChanged: async () => {},
        getRollCandidateIds: async () => [],
    });
    await workbench.open([{ id: 'parent', file_path: 'strip.tif' }]);
    const angle = getElementById('strip-frame-angle');
    const ccw = getElementById('btn-strip-rotate-ccw');
    const cw = getElementById('btn-strip-rotate-cw');
    const reset = getElementById('btn-strip-rotate-reset');
    const orientationState = getElementById('strip-orientation-state');
    const applyAll = getElementById('btn-strip-apply-orientation');
    const frames = workbench._test.getActiveFrames();
    assert.equal(frames.length, 2);
    assert.equal(frames[0].angle_degrees, 1.0);
    assert.equal(frames[1].angle_degrees, -2.0);
    assert.equal(frames[0].rotate_90_count, 0);
    assert.equal(frames[1].rotate_90_count, 2);
    assert.equal(reset.disabled, true, 'reset is disabled at 0 degrees');
    assert.equal(orientationState.textContent, '#1 · strip.orientation0');
    assert.ok(preview.drawImages > 0, 'selecting a frame draws its local preview');
    assert.ok(
        mainDraw.texts.includes('#2 180°'),
        'rotated frames show their rotation badge on the main canvas'
    );
    assert.equal(
        mainDraw.strokes,
        0,
        'the selected 0-degree frame must not draw a direction indicator edge'
    );

    angle.listeners.input[0]({ target: { value: '3.5' } });
    assert.equal(frames[0].angle_degrees, 3.5, 'tilt edit applies to the selected frame');
    assert.equal(frames[1].angle_degrees, -2.0, 'tilt edit must not touch other frames');

    mainDraw.strokes = 0;
    mainDraw.texts = [];
    const previewDrawsBeforeRotate = preview.drawImages;
    preview.rotations = [];
    cw.listeners.click[0]();
    assert.equal(frames[0].rotate_90_count, 1);
    assert.equal(frames[1].rotate_90_count, 2, 'single-frame rotate must not touch other frames');
    assert.equal(reset.disabled, false, 'reset is enabled after rotating');
    assert.equal(orientationState.textContent, '#1 · strip.orientationRight90');
    assert.ok(
        mainDraw.texts.includes('#1 ↻90°'),
        'selected rotated frame shows the clockwise badge'
    );
    assert.ok(mainDraw.strokes > 0, 'selected rotated frame draws its top-edge highlight');
    assert.ok(mainDraw.texts.includes('strip.previewTopLabel'));
    assert.ok(preview.drawImages > previewDrawsBeforeRotate, 'rotation redraws the preview');
    assert.ok(
        preview.rotations.some(angleValue => Math.abs(angleValue - Math.PI / 2) < 1e-9),
        'the preview applies the clockwise quarter turn'
    );
    ccw.listeners.click[0]();
    assert.equal(frames[0].rotate_90_count, 0, 'counter-clockwise rotation normalizes modulo 4');
    cw.listeners.click[0]();
    assert.equal(frames[0].rotate_90_count, 1);

    reset.listeners.click[0]();
    assert.equal(frames[0].rotate_90_count, 0, 'reset returns the selected frame to 0 degrees');
    assert.equal(frames[1].rotate_90_count, 2, 'reset must not touch other frames');
    assert.equal(reset.disabled, true, 'reset is disabled again after returning to 0 degrees');
    assert.equal(orientationState.textContent, '#1 · strip.orientation0');
    cw.listeners.click[0]();
    assert.equal(frames[0].rotate_90_count, 1);

    applyAll.listeners.click[0]();
    assert.deepEqual(
        frames.map(frame => ({ angle: frame.angle_degrees, turns: frame.rotate_90_count })),
        [
            { angle: 3.5, turns: 1 },
            { angle: 3.5, turns: 1 },
        ],
        'apply to strip must copy orientation and tilt to every frame'
    );
    assert.equal(frames[0].existing_frame_id, 'old-a');
    assert.equal(frames[1].existing_frame_id, 'old-b');
    assert.ok(frames[0].rotate_90_count >= 0 && frames[0].rotate_90_count < 4);

    const confirm = getElementById('btn-strip-confirm');
    await confirm.listeners.click[0]();
    assert.equal(splitFrames.length, 2);
    assert.equal(splitFrames[0].existing_frame_id, 'old-a');
    assert.equal(splitFrames[1].existing_frame_id, 'old-b');
    assert.deepEqual(
        splitFrames.map(frame => ({ angle: frame.angle_degrees, turns: frame.rotate_90_count })),
        [
            { angle: 3.5, turns: 1 },
            { angle: 3.5, turns: 1 },
        ]
    );
}

async function createSafeInsetWorkbench() {
    const source = fs.readFileSync(path.join(__dirname, 'strip-workbench.js'), 'utf8');
    const elements = new Map();
    const mainDraw = { drawImages: 0 };
    const previewDraw = { drawImages: 0 };
    const ctx = {
        setTransform() {},
        clearRect() {},
        drawImage() {
            mainDraw.drawImages++;
        },
        save() {},
        restore() {},
        translate() {},
        rotate() {},
        fillRect() {},
        strokeRect() {},
        fillText() {},
        beginPath() {},
        closePath() {},
        moveTo() {},
        lineTo() {},
        stroke() {},
        fill() {},
    };
    const previewCtx = {
        setTransform() {},
        clearRect() {},
        save() {},
        restore() {},
        beginPath() {},
        rect() {},
        clip() {},
        translate() {},
        scale() {},
        rotate() {},
        drawImage() {
            previewDraw.drawImages++;
        },
        strokeRect() {},
    };
    const createElement = () => ({
        style: {},
        dataset: {},
        hidden: false,
        checked: false,
        value: '',
        textContent: '',
        innerHTML: '',
        disabled: false,
        classList: { add() {}, remove() {}, toggle() {} },
        setAttribute() {},
        addEventListener() {},
        replaceChildren() {},
        append() {},
        appendChild() {},
        setPointerCapture() {},
        releasePointerCapture() {},
    });
    const getElementById = id => {
        if (!elements.has(id)) {
            const element = createElement();
            element.listeners = {};
            element.addEventListener = (type, handler) => {
                (element.listeners[type] ||= []).push(handler);
            };
            if (id === 'strip-workbench-canvas') {
                element.clientWidth = 800;
                element.clientHeight = 600;
                element.width = 0;
                element.height = 0;
                element.getContext = () => ctx;
            }
            if (id === 'strip-frame-preview-canvas') {
                element.clientWidth = 260;
                element.clientHeight = 120;
                element.width = 0;
                element.height = 0;
                element.getContext = () => previewCtx;
            }
            if (id === 'strip-safe-inset') {
                element.value = '0.015';
                element.min = '0';
                element.max = '0.12';
            }
            if (id === 'strip-frame-angle') {
                element.value = '0';
                element.min = '-8';
                element.max = '8';
            }
            if (id === 'strip-frame-aspect') element.value = '1.5';
            elements.set(id, element);
        }
        return elements.get(id);
    };
    const splitFrames = [];
    let detectCalls = 0;
    const invoke = async (command, args) => {
        if (command === 'detect_strip_frames') {
            detectCalls++;
            return {
                parent_frame_id: args.frameId,
                roll_id: 'roll-1',
                file_path: 'strip.tif',
                axis: 'horizontal',
                angle_degrees: 0,
                source_width: 1200,
                source_height: 600,
                gate_aspect: 1.5,
                frames: [
                    {
                        x: 0.04,
                        y: 0.08,
                        width: 0.42,
                        height: 0.84,
                        angle_degrees: 0,
                        frame_index: 1,
                        rotate_90_count: 0,
                    },
                    {
                        x: 0.52,
                        y: 0.08,
                        width: 0.42,
                        height: 0.84,
                        angle_degrees: 0,
                        frame_index: 2,
                        rotate_90_count: 0,
                    },
                ],
            };
        }
        if (command === 'get_embedded_preview') return 'preview-data';
        if (command === 'split_strip_frame') {
            splitFrames.push(...(args.frames || []).map(frame => ({ ...frame })));
            return [];
        }
        return {};
    };
    class MockImage {
        constructor() {
            this.naturalWidth = 1200;
            this.naturalHeight = 600;
        }
        set src(value) {
            this._src = value;
            this.onload?.();
        }
        get src() {
            return this._src || '';
        }
    }
    const window = {
        __TAURI__: { core: { invoke } },
        devicePixelRatio: 1,
        addEventListener() {},
    };
    vm.runInNewContext(source, {
        window,
        document: { getElementById, createElement },
        console,
        Math,
        Number,
        String,
        Array,
        Set,
        Map,
        Image: MockImage,
        HTMLElement: class {},
    });
    const workbench = window.NexFilmStripWorkbench;
    workbench.init({
        i18nText: key => key,
        showToast() {},
        onChanged: async () => {},
        getRollCandidateIds: async () => [],
    });
    await workbench.open([{ id: 'parent', file_path: 'strip.tif' }]);

    const frames = workbench._test.getActiveFrames();
    const inset = getElementById('strip-safe-inset');
    const canvas = getElementById('strip-workbench-canvas');
    const confirm = getElementById('btn-strip-confirm');
    const initial = frames.map(frame => ({
        x: frame.x,
        y: frame.y,
        width: frame.width,
        height: frame.height,
        cx: frame.x + frame.width / 2,
        cy: frame.y + frame.height / 2,
    }));
    assert.ok(frames.every(frame => frame.base_region), 'each frame stores its un-inset base region');
    assert.equal(inset.style['--val'], '12.5%', 'safe-inset range initializes its CSS fill safely');

    const mainBefore = mainDraw.drawImages;
    const previewBefore = previewDraw.drawImages;
    inset.value = '0.06';
    inset.listeners.input[0]({ target: inset });
    const scaleToSixPercent = (1 - 0.12) / (1 - 0.03);
    frames.forEach((frame, index) => {
        const before = initial[index];
        assert.ok(Math.abs(frame.width - before.width * scaleToSixPercent) < 1e-9);
        assert.ok(Math.abs(frame.height - before.height * scaleToSixPercent) < 1e-9);
        assert.ok(Math.abs(frame.x + frame.width / 2 - before.cx) < 1e-9);
        assert.ok(Math.abs(frame.y + frame.height / 2 - before.cy) < 1e-9);
    });
    assert.equal(inset.style['--val'], '50%');
    assert.ok(mainDraw.drawImages > mainBefore, 'dragging the inset redraws the main canvas immediately');
    assert.ok(previewDraw.drawImages > previewBefore, 'dragging the inset redraws the selected preview immediately');

    const mainAfterFirst = mainDraw.drawImages;
    const previewAfterFirst = previewDraw.drawImages;
    inset.value = '0.015';
    inset.listeners.input[0]({ target: inset });
    frames.forEach((frame, index) => {
        const before = initial[index];
        assert.ok(Math.abs(frame.x - before.x) < 1e-9);
        assert.ok(Math.abs(frame.y - before.y) < 1e-9);
        assert.ok(Math.abs(frame.width - before.width) < 1e-9);
        assert.ok(Math.abs(frame.height - before.height) < 1e-9);
    });
    assert.ok(mainDraw.drawImages > mainAfterFirst);
    assert.ok(previewDraw.drawImages > previewAfterFirst);

    // Drag the first frame 3% of the image width to the right.
    const layout = { left: 24, top: 112, width: 752, height: 376 };
    const startX = layout.left + (frames[0].x + frames[0].width / 2) * layout.width;
    const startY = layout.top + (frames[0].y + frames[0].height / 2) * layout.height;
    const pointer = {
        button: 0,
        pointerId: 1,
        clientX: startX,
        clientY: startY,
        offsetX: startX,
        offsetY: startY,
        preventDefault() {},
    };
    canvas.listeners.pointerdown[0](pointer);
    canvas.listeners.pointermove[0]({ ...pointer, clientX: startX + 0.03 * layout.width });
    canvas.listeners.pointerup[0]({ ...pointer, clientX: startX + 0.03 * layout.width });
    const moved = {
        x: frames[0].x,
        y: frames[0].y,
        width: frames[0].width,
        height: frames[0].height,
        cx: frames[0].x + frames[0].width / 2,
        cy: frames[0].y + frames[0].height / 2,
    };
    assert.ok(Math.abs(moved.x - (initial[0].x + 0.03)) < 1e-6, 'manual drag moves the frame');
    assert.ok(Math.abs(moved.cx - (initial[0].cx + 0.03)) < 1e-6);

    inset.value = '0.06';
    inset.listeners.input[0]({ target: inset });
    assert.ok(Math.abs(frames[0].x + frames[0].width / 2 - moved.cx) < 1e-9);
    assert.ok(Math.abs(frames[0].y + frames[0].height / 2 - moved.cy) < 1e-9);
    assert.ok(Math.abs(frames[0].width - moved.width * scaleToSixPercent) < 1e-9);
    inset.value = '0.015';
    inset.listeners.input[0]({ target: inset });
    assert.ok(Math.abs(frames[0].x - moved.x) < 1e-9, 'manual position survives inset round-trip');
    assert.ok(Math.abs(frames[0].width - moved.width) < 1e-9);

    // Confirm uses the exact previewed regions without forcing a re-detect.
    inset.value = '0.06';
    inset.listeners.input[0]({ target: inset });
    const previewed = frames.map(frame => ({ ...frame }));
    const detectsBeforeConfirm = detectCalls;
    await confirm.listeners.click[0]();
    assert.equal(detectCalls, detectsBeforeConfirm, 'confirming the preview does not re-run detection');
    assert.equal(splitFrames.length, previewed.length);
    splitFrames.forEach((frame, index) => {
        assert.ok(Math.abs(frame.x - previewed[index].x) < 1e-9);
        assert.ok(Math.abs(frame.y - previewed[index].y) < 1e-9);
        assert.ok(Math.abs(frame.width - previewed[index].width) < 1e-9);
        assert.ok(Math.abs(frame.height - previewed[index].height) < 1e-9);
    });
}

Promise.all([
    createInteractiveWorkbench('object').run(),
    createInteractiveWorkbench('throw').run(),
    createInteractiveWorkbench('fail').run(),
]).then(async results => {
    for (const result of results.slice(0, 2)) {
        assert.deepEqual(result.splitCalls, ['strip-a']);
        assert.deepEqual(result.exportCalls, ['strip-a']);
        assert.equal(result.onChangedCalls, 1);
    }
    const failed = results[2];
    assert.deepEqual(failed.splitCalls, ['strip-a', 'strip-b']);
    assert.deepEqual(failed.exportCalls, ['strip-a', 'strip-b']);
    assert.equal(failed.onChangedCalls, 1);
    const errorToast = failed.toasts.find(toast => toast.kind === 'error');
    assert.ok(errorToast, 'a failed TIFF export must surface an error toast');
    assert.match(errorToast.message, /disk full while writing TIFF/);
    assert.ok(
        !failed.toasts.some(toast => toast.kind === 'success'),
        'a failed TIFF export must never report success'
    );
    await createOrientationWorkbench();
    await createSafeInsetWorkbench();
    console.log('strip-workbench helpers verified.');
}).catch(error => {
    console.error(error);
    process.exitCode = 1;
});
