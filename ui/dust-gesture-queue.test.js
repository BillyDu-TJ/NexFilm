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
    return {
        disabled: false,
        title: '',
        attributes: {},
        classList: { add() {}, remove() {}, toggle() {} },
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
        dustPointer: null,
        histogramReadbackReady: false,
        proxyWidth: 1000,
        proxyHeight: 1000,
        dustMode: 'heal',
        dustFeatherPercent: 50,
        dustOpacityPercent: 100,
        isSpacePressed: false,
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

runScenario(false)
    .then(() => runScenario(true))
    .then(() => {
        console.log('Dust gesture cancellation queue tests passed.');
    })
    .catch(error => {
        console.error(error);
        process.exitCode = 1;
    });
