const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const main = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8');

function slice(startMarker, endMarker) {
    const start = main.indexOf(startMarker);
    const end = main.indexOf(endMarker, start);
    assert.ok(start >= 0 && end > start, `missing source range ${startMarker}`);
    return main.slice(start, end);
}

const productionSource = [
    slice('let dustCommitInFlight = null;', 'function cloneDustSpots('),
    slice('function setDustMode(enabled)', 'function decodeBase64Bytes('),
    slice('async function performDustCommit(commit)', 'async function commitDustSpots('),
    slice('function cancelDustGesture()', 'function handleDustMouseDown('),
    slice('function handleDustMouseDown(event)', 'function handleDustMouseMove('),
    slice('async function finishDustGesture()', 'function handleDustMouseUp('),
    `
globalThis.__dustHarness = {
    get dustActiveGesture() { return dustActiveGesture; },
    get pendingOrderCount() { return pendingDustGestureOrders.size; },
};
`,
].join('\n');

function mockElement() {
    const classes = new Set();
    return {
        disabled: false,
        title: '',
        attributes: {},
        classList: {
            add(name) { classes.add(name); },
            remove(name) { classes.delete(name); },
            toggle(name, force) {
                const enabled = force === undefined
                    ? !classes.has(name)
                    : Boolean(force);
                if (enabled) classes.add(name);
                else classes.delete(name);
                return enabled;
            },
            contains(name) { return classes.has(name); },
        },
        setAttribute(name, value) {
            this.attributes[name] = value;
        },
    };
}

function createHarness() {
    const invokeCalls = [];
    let spotSequence = 0;
    const context = {
        console,
        setTimeout,
        clearTimeout,
        isDustMode: true,
        activeId: 'frame-1',
        currentImageRequestToken: 1,
        developOperationRevision: 0,
        currentDustSpots: [],
        dustPainting: null,
        dustPendingSourceOffset: null,
        dustStickyCloneOffset: null,
        dustPointer: null,
        histogramReadbackReady: false,
        proxyWidth: 1000,
        proxyHeight: 1000,
        dustMode: 'heal',
        dustFeatherPercent: 50,
        dustOpacityPercent: 100,
        isSpacePressed: false,
        isPanning: false,
        panX: 0,
        panY: 0,
        isCropMode: false,
        isPerspectiveMode: false,
        isCalibrationMode: false,
        btnDust: mockElement(),
        dustPanel: mockElement(),
        dustOverlay: mockElement(),
        dustInteractionReady: () => true,
        dustEventSourceUv: () => [0.2, 0.2],
        dustSpotId: () => `dust-${++spotSequence}`,
        updateDustModeAvailability() {},
        showToast() {},
        i18nText: key => key,
        updateDustPanelState() {},
        drawDustOverlay() {},
        scheduleDustOverlayDraw() {},
        requestRender() {},
        updateCanvasTransform() {},
        setCropMode() {},
        setPerspectiveMode() {},
        exitCalibrationMode() {},
        clearDevelopSamplingTools() {},
        refreshDustAccentColor() {},
        dustRadiusNormalized: () => 0.01,
        simplifyDustPolyline: points => points,
        suggestDustSource: async () => [0, 0],
        pushUndoState() {},
        applyDustPatchResult() {},
        requestDustThumbnailRefresh() {},
        diagnosticErrorText: error => String(error),
        ensureProxyPrepared: async () => null,
        cloneDustSpots: spots => JSON.parse(JSON.stringify(Array.isArray(spots) ? spots : [])),
        invoke: async (command, args) => {
            invokeCalls.push({ command, args });
            if (command === 'set_dust_spots') return { spots: args.spots };
            return {};
        },
    };
    vm.createContext(context);
    vm.runInContext(productionSource, context);
    context.commitDustSpots = async (spots = context.currentDustSpots) => {
        context.currentDustSpots = JSON.parse(JSON.stringify(spots));
        return context.enqueueDustCommit(context.currentDustSpots);
    };
    return { context, invokeCalls };
}

async function withTimeout(promise, label) {
    let timer;
    try {
        return await Promise.race([
            promise,
            new Promise((_, reject) => {
                timer = setTimeout(() => reject(new Error(`${label} timed out`)), 300);
            }),
        ]);
    } finally {
        clearTimeout(timer);
    }
}

async function runScenario(cancelWithModeToggle) {
    const { context, invokeCalls } = createHarness();
    const mouseDown = { button: 0, preventDefault() {}, stopPropagation() {} };

    context.handleDustMouseDown(mouseDown);
    assert.ok(context.dustPainting, 'first mousedown should reserve a gesture');
    assert.equal(context.__dustHarness.pendingOrderCount, 1);

    if (cancelWithModeToggle) {
        context.setDustMode(false);
        context.setDustMode(true);
    } else {
        context.cancelDustGesture();
    }
    assert.equal(context.dustPainting, null);
    assert.equal(
        context.__dustHarness.pendingOrderCount,
        0,
        'cancelling must release the reserved gesture-order node'
    );

    context.handleDustMouseDown(mouseDown);
    assert.ok(context.dustPainting, 'a new stroke should start after cancellation');
    const finish = context.finishDustGesture();
    await withTimeout(context.flushDustCommitQueue(), 'flushDustCommitQueue');
    await withTimeout(finish, 'finishDustGesture');

    assert.equal(invokeCalls.length, 1, 'the new stroke should commit exactly once');
    assert.equal(invokeCalls[0].command, 'set_dust_spots');
    assert.equal(invokeCalls[0].args.spots.length, 1);
    assert.equal(context.__dustHarness.dustActiveGesture, null);
    assert.equal(context.__dustHarness.pendingOrderCount, 0);
}

function mouseDownEvent(overrides = {}) {
    return {
        button: 0,
        clientX: 0,
        clientY: 0,
        altKey: false,
        preventDefault() {},
        stopPropagation() {},
        ...overrides,
    };
}

function setDustSourceUv(context, uv) {
    context.dustEventSourceUv = () => uv.slice();
}

function assertArrayEqual(actual, expected, message) {
    assert.deepEqual(JSON.parse(JSON.stringify(actual)), expected, message);
}

async function completeDustStroke(context) {
    const finish = context.finishDustGesture();
    await withTimeout(context.flushDustCommitQueue(), 'flushDustCommitQueue');
    await withTimeout(finish, 'finishDustGesture');
}

async function runStickyCloneScenario() {
    const { context } = createHarness();
    const mouseDown = mouseDownEvent();
    const suggestCalls = [];
    context.dustMode = 'clone';
    context.suggestDustSource = async spot => {
        suggestCalls.push(JSON.parse(JSON.stringify(spot)));
        return [0.11, 0.22];
    };

    // Automatic source selection must never become a sticky clone offset.
    setDustSourceUv(context, [0.25, 0.25]);
    context.handleDustMouseDown(mouseDown);
    assert.equal(context.dustPainting.sourceOffset, null);
    assert.equal(context.dustPainting.stickyOffset, null);
    await completeDustStroke(context);
    assert.equal(suggestCalls.length, 1, 'Clone without a source should request a suggestion');
    assertArrayEqual(context.currentDustSpots.at(-1).source_offset, [0.11, 0.22]);
    assert.equal(
        context.dustStickyCloneOffset,
        null,
        'an automatic suggestion must not populate the sticky clone offset'
    );

    // Explicit Alt+Click locks the offset on the first Clone stroke.
    setDustSourceUv(context, [0.75, 0.5]);
    context.handleDustMouseDown(mouseDownEvent({ altKey: true }));
    assertArrayEqual(context.dustPendingSourceOffset, [0.75, 0.5]);
    assert.equal(context.dustStickyCloneOffset, null);
    setDustSourceUv(context, [0.25, 0.125]);
    context.handleDustMouseDown(mouseDown);
    assertArrayEqual(context.dustPainting.sourceOffset, [0.75, 0.5]);
    assert.equal(context.dustPainting.stickyOffset, null);
    await completeDustStroke(context);
    assertArrayEqual(context.currentDustSpots.at(-1).source_offset, [0.5, 0.375]);
    assertArrayEqual(context.dustStickyCloneOffset, [0.5, 0.375]);
    assert.equal(suggestCalls.length, 1, 'explicit Clone sources must skip source suggestions');

    // Later Clone strokes reuse the locked relative offset without Alt.
    setDustSourceUv(context, [0.125, 0.25]);
    context.handleDustMouseDown(mouseDown);
    assert.equal(context.dustPainting.sourceOffset, null);
    assertArrayEqual(context.dustPainting.stickyOffset, [0.5, 0.375]);
    await completeDustStroke(context);
    assertArrayEqual(context.currentDustSpots.at(-1).source_offset, [0.5, 0.375]);
    assert.equal(suggestCalls.length, 1, 'sticky Clone strokes must not invoke the suggestion fallback');

    // Choosing a new source drops the old sticky offset until that stroke commits.
    setDustSourceUv(context, [0.875, 0.5]);
    context.handleDustMouseDown(mouseDownEvent({ altKey: true }));
    assertArrayEqual(context.dustPendingSourceOffset, [0.875, 0.5]);
    assert.equal(context.dustStickyCloneOffset, null);
    setDustSourceUv(context, [0.375, 0.5]);
    context.handleDustMouseDown(mouseDown);
    await completeDustStroke(context);
    assertArrayEqual(context.currentDustSpots.at(-1).source_offset, [0.5, 0]);
    assertArrayEqual(context.dustStickyCloneOffset, [0.5, 0]);

    context.cancelDustGesture();
    assert.equal(context.dustStickyCloneOffset, null, 'cancelDustGesture must clear sticky Clone');

    setDustSourceUv(context, [0.75, 0.5]);
    context.handleDustMouseDown(mouseDownEvent({ altKey: true }));
    setDustSourceUv(context, [0.25, 0.125]);
    context.handleDustMouseDown(mouseDown);
    await completeDustStroke(context);
    assertArrayEqual(context.dustStickyCloneOffset, [0.5, 0.375]);
    context.setDustMode(false);
    assert.equal(context.isDustMode, false);
    assert.equal(context.dustStickyCloneOffset, null, 'setDustMode(false) must clear sticky Clone');

    // Heal keeps an Alt+Click source single-use and never becomes sticky.
    context.setDustMode(true);
    context.dustMode = 'heal';
    setDustSourceUv(context, [0.75, 0.5]);
    context.handleDustMouseDown(mouseDownEvent({ altKey: true }));
    setDustSourceUv(context, [0.25, 0.125]);
    context.handleDustMouseDown(mouseDown);
    assertArrayEqual(context.dustPainting.sourceOffset, [0.75, 0.5]);
    assert.equal(context.dustPainting.stickyOffset, null);
    await completeDustStroke(context);
    assertArrayEqual(context.currentDustSpots.at(-1).source_offset, [0.5, 0.375]);
    assert.equal(context.dustStickyCloneOffset, null);
    const suggestionsBeforeHealStroke = suggestCalls.length;
    setDustSourceUv(context, [0.125, 0.25]);
    context.handleDustMouseDown(mouseDown);
    await completeDustStroke(context);
    assertArrayEqual(context.currentDustSpots.at(-1).source_offset, [0, 0]);
    assert.equal(context.dustStickyCloneOffset, null);
    assert.equal(suggestCalls.length, suggestionsBeforeHealStroke);
}

function runCursorSyncScenario() {
    const { context } = createHarness();
    const overlay = context.dustOverlay.classList;
    context.isDustMode = true;

    context.isPanning = false;
    context.isSpacePressed = false;
    context.syncDustOverlayCursorClasses({ space: false, alt: true });
    assert.equal(overlay.contains('is-panning'), false);
    assert.equal(overlay.contains('is-source-picker'), true);

    context.syncDustOverlayCursorClasses({ space: true, alt: true });
    assert.equal(overlay.contains('is-panning'), true, 'Space must show the panning cursor');
    assert.equal(
        overlay.contains('is-source-picker'),
        false,
        'panning must take priority over Alt source picking'
    );

    context.isPanning = true;
    context.syncDustOverlayCursorClasses({ space: false, alt: true });
    assert.equal(overlay.contains('is-panning'), true);
    assert.equal(
        overlay.contains('is-source-picker'),
        false,
        'active panning must take priority over Alt source picking'
    );

    context.isPanning = false;
    context.syncDustOverlayCursorClasses({ space: false, alt: true });
    assert.equal(overlay.contains('is-panning'), false);
    assert.equal(overlay.contains('is-source-picker'), true);

    context.isDustMode = false;
    context.syncDustOverlayCursorClasses({ space: true, alt: true });
    assert.equal(overlay.contains('is-panning'), false);
    assert.equal(overlay.contains('is-source-picker'), false);
}

runScenario(false)
    .then(() => runScenario(true))
    .then(runStickyCloneScenario)
    .then(() => runCursorSyncScenario())
    .then(() => {
        console.log('Dust gesture queue and sticky Clone tests passed.');
    })
    .catch(error => {
        console.error(error);
        process.exitCode = 1;
    });
