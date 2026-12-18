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
const { t, computeZoomPan, computeAddedFrameBox, setOptions } = workbench._test;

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
        showToast() {},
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
            return { splitCalls, exportCalls, onChangedCalls };
        },
    };
}

Promise.all([
    createInteractiveWorkbench('object').run(),
    createInteractiveWorkbench('throw').run(),
]).then(results => {
    for (const result of results) {
        assert.deepEqual(result.splitCalls, ['strip-a']);
        assert.deepEqual(result.exportCalls, ['strip-a']);
        assert.equal(result.onChangedCalls, 1);
    }
    console.log('strip-workbench helpers verified.');
}).catch(error => {
    console.error(error);
    process.exitCode = 1;
});
