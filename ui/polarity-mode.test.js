const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {
    cloneSettingsValue,
    createCopyPayload,
    mergeCopyPayload,
} = require('./settings-copy.js');

const main = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8');

function assertArrayEqual(actual, expected, message) {
    assert.deepEqual(Array.from(actual), expected, message);
}

function plain(value) {
    return JSON.parse(JSON.stringify(value));
}

function extract(startMarker, endMarker) {
    const start = main.indexOf(startMarker);
    const end = main.indexOf(endMarker, start);
    assert.ok(start >= 0 && end > start, `missing source range ${startMarker}`);
    return main.slice(start, end);
}

const polaritySource = [
    extract('function densityDefaultsForPolarity(', 'function resetLocalDensityDefaults('),
    extract('function resetLocalDensityDefaults(', 'function positiveFrameHasProcessedState('),
    extract('function positiveFrameHasProcessedState(', '// Master D-Min/D-Max'),
    extract('function updateAutoColorActionLabel(', 'function updatePipelineStatus('),
    extract('function updateInvertActionLayout(', 'function updateAutoInvertAvailability('),
    extract('function updateAutoInvertAvailability(', 'function updateFilmModeButtons('),
    extract('function positiveRollSupportsPreprocess(', "// The frames a Roll's film base"),
    extract('function updateFilmModeButtons(', 'function updatePolarityUI('),
    extract('function updatePolarityUI(', '// Base analysis belongs'),
    extract('function applyCachedFrameState(', 'function uniqueItemsByPath('),
    extract('async function selectFilmMode(', 'async function setActiveFrameInversion('),
    extract('async function runAutoOptimize(', "document.getElementById('btn-reset-crop')"),
    extract('function exitCalibrationMode()', 'btnRecalibrate.addEventListener'),
    extract('async function restoreEditHistory(', "window.addEventListener('keydown'"),
].join('\n');

const pasteHandlerMatch = main.match(
    /btnPasteSettings\.addEventListener\('click', async \(\) => \{([\s\S]*?)\n\}\);/
);
assert.ok(pasteHandlerMatch, 'Paste Settings handler source was not found');
const pasteHandlerSource = `async function runPasteHandler() {${pasteHandlerMatch[1]}\n}`;

const importPolarityHandlerMatch = main.match(
    /listen\('import_polarity_updated', \(event\) => \{([\s\S]*?)\n\}\);/
);
assert.ok(importPolarityHandlerMatch, 'import_polarity_updated listener was not found');
const importPolarityHandlerSource =
    `function handleImportPolarityUpdated(event) {${importPolarityHandlerMatch[1]}\n}`;

function fakeButton(id) {
    return {
        id,
        disabled: false,
        textContent: '',
        title: '',
        dataset: {},
        attributes: {},
        classList: {
            values: new Set(),
            toggle(name, force) {
                const next = force === undefined ? !this.values.has(name) : Boolean(force);
                if (next) this.values.add(name);
                else this.values.delete(name);
                return next;
            },
            contains(name) {
                return this.values.has(name);
            },
        },
        setAttribute(name, value) {
            this.attributes[name] = String(value);
        },
        hasAttribute(name) {
            return Object.prototype.hasOwnProperty.call(this.attributes, name);
        },
        toggleAttribute(name, force) {
            const present = this.hasAttribute(name);
            const next = force === undefined ? !present : Boolean(force);
            if (next) this.attributes[name] = '';
            else delete this.attributes[name];
            return next;
        },
        closest() {
            return null;
        },
    };
}

function fakeLoadingUI(...initialClasses) {
    const classes = new Set(initialClasses);
    return {
        classList: {
            add(...names) {
                names.forEach(name => classes.add(name));
            },
            remove(...names) {
                names.forEach(name => classes.delete(name));
            },
            contains(name) {
                return classes.has(name);
            },
        },
    };
}

function createContext(overrides = {}) {
    const buttons = {
        btnModeNegative: fakeButton('btn-mode-negative'),
        btnModePositive: fakeButton('btn-mode-positive'),
        btnModeBw: fakeButton('btn-mode-bw'),
        btnAutoColor: fakeButton('btn-auto-color'),
        btnAutoColorRoll: fakeButton('btn-auto-color-roll'),
    };
    const itemIndex = new Map();
    const allLibraryItems = [];
    const liveThumbnailById = new Map();
    const imageStates = new Map();
    const calls = {
        invoke: [],
        backendParams: [],
        ensureProxyDisplayed: [],
        revealPreviewCanvas: [],
        renderWebGL: 0,
        requestRender: 0,
        renderLibrary: [],
        thumbnailSync: 0,
        dustAvailability: 0,
        flushPending: 0,
        persistGeometry: 0,
        toast: [],
        publishedThumbnails: [],
    };
    const context = {
        ...buttons,
        calls,
        itemIndex,
        allLibraryItems,
        liveThumbnailById,
        imageStates,
        activeId: 'frame-1',
        currentImageRequestToken: 11,
        currentFilmMode: 'Color',
        currentFilmPolarity: 'negative',
        currentInversionEnabled: false,
        autoInvertAppliedActiveImage: false,
        activeFrameKeepsRollAnchorNegative: false,
        proxyHasAnalyzedBase: false,
        activeProxyIsFull: false,
        proxyPixels: null,
        hasProcessedActiveImage: true,
        histogramReadbackReady: true,
        currentDMin: [0.1, 0.1, 0.1],
        currentDMax: [2.0, 2.0, 2.0],
        currentDMinOffset: 0,
        currentDMaxOffset: 0,
        currentDustSpots: [],
        current_geom: {
            crop_rect: { x: 0, y: 0, width: 1, height: 1 },
            angle: 0,
            flip_h: false,
            flip_v: false,
            rotate_90_count: 0,
            calibration_points: null,
            calibration_confirmed: false,
        },
        currentPipelineState: { contract: 'legacy_v1', density_anchors: {} },
        currentPipelineContract: 'legacy_v1',
        currentBaseDensity: [0.2, 0.3, 0.4],
        currentBaseColor: null,
        currentProxyDomain: 'legacy_linear_srgb',
        isCalibrationMode: false,
        calibrationRevision: 0,
        calibrationDragState: null,
        autoInvertRollProgress: null,
        isCropMode: false,
        developOperationRevision: 3,
        geometrySyncPending: 0,
        geometrySyncChain: Promise.resolve(),
        historyRestoreInProgress: false,
        undoStacks: {},
        redoStacks: {},
        previewCanvas: { style: {} },
        console,
        i18nText: key => ({
            'develop.autoOptimize': 'Preprocess',
            'develop.autoPreprocessRoll': 'Preprocess Roll',
            'develop.autoInvert': 'Auto Invert',
            'develop.autoInvertRoll': 'Invert Whole Roll',
            'errors.autoOptimize': 'Preprocess failed: {error}',
            'develop.pasteFilmBaseInherited': 'Inherited film base',
            'develop.pastePolarityProtected': 'Polarity protected',
        }[key] || key),
        showToast(message, kind) {
            calls.toast.push({ message, kind });
        },
        pushUndoState() {},
        pushHistoryState(stack, state) {
            if (state) stack.push(state);
        },
        flushPendingBackendSync: async () => {
            calls.flushPending += 1;
        },
        flushDustCommitQueue: async () => {},
        commitDustSpots: async () => {},
        updateBackendParams: async (targetId, params, generation) => {
            calls.backendParams.push([targetId, params, generation]);
            return context.invoke('update_tuning_parameters', {
                id: targetId,
                params,
                rollId: context.findKnownItem(targetId)?.roll_id || 'LOOSE_DEFAULT',
                generation,
            });
        },
        setMode(mode) {
            context.currentFilmMode = mode === 'BW' || mode === 'B&W' ? 'BW' : 'Color';
            context.updateFilmModeButtons();
        },
        updateDMinMaxDisplay() {},
        applyMasterDensityOffsetSliders() {},
        updatePipelineStatus() {},
        updateDustModeAvailability() {
            calls.dustAvailability += 1;
        },
        updateAutoInvertAvailability() {
            context.btnAutoColor.disabled = !context.activeId
                || context.isCalibrationMode
                || Boolean(context.autoInvertRollProgress);
            context.btnAutoColorRoll.disabled = context.currentFilmPolarity === 'positive'
                || context.isCalibrationMode
                || !context.rollHasCompleteAnchors(context.getDevelopRollId())
                || Boolean(context.autoInvertRollProgress);
        },
        getDevelopRollId: () => 'roll-1',
        rollHasCompleteAnchors: () => false,
        allRolls: [],
        isLooseImportRoll: () => false,
        pipelineRequiresFilmArea: () => false,
        ensureProxyDisplayed: async (id, options) => {
            calls.ensureProxyDisplayed.push({ id, options });
            context.activeProxyIsFull = true;
            context.proxyPixels = new Uint16Array(4);
            return true;
        },
        ensureProxyPrepared: async () => true,
        revealPreviewCanvasIfReady: (id, token) => {
            calls.revealPreviewCanvas.push({ id, token });
            return true;
        },
        renderWebGL: () => {
            calls.renderWebGL += 1;
        },
        requestRender: () => {
            calls.requestRender += 1;
        },
        renderLibraryAndFilmstrip: async skipFetch => {
            calls.renderLibrary.push(skipFetch);
        },
        requestThumbnailSync: () => {
            calls.thumbnailSync += 1;
        },
        publishThumbnailUpdate: (id, thumbnail, options) => {
            calls.publishedThumbnails.push({ id, thumbnail, options });
        },
        restoreLutForImage: async () => {},
        persistGeometryQueued: async () => {
            calls.persistGeometry += 1;
        },
        reloadDevelopProxy: async () => true,
        updateCanvasTransform() {},
        updateCropOverlay() {},
        updateThumbnailPlaceholderLayout() {},
        hideThumbnailPlaceholder() {},
        showThumbnailPlaceholder() {},
        uprightThumbnailSrc: async src => src,
        setDevelopInspectorCalibrationLocked() {},
        document: {
            getElementById: () => ({
                classList: { add() {}, remove() {} },
                style: {},
            }),
        },
        NexFilmGeometry: { normalizeGeometryState: value => value },
        rememberItem(item) {
            if (!item?.id) return item;
            const merged = { ...(itemIndex.get(item.id) || {}), ...item };
            itemIndex.set(merged.id, merged);
            return merged;
        },
        findKnownItem(id) {
            return itemIndex.get(id) || allLibraryItems.find(item => item.id === id) || null;
        },
        upsertLibraryItem(item) {
            if (!item?.id) return;
            const known = context.rememberItem(item);
            const index = allLibraryItems.findIndex(candidate => candidate.id === known.id);
            if (index >= 0) allLibraryItems[index] = { ...allLibraryItems[index], ...known };
            else allLibraryItems.push(known);
        },
        invoke: async (command, args) => {
            calls.invoke.push({ command, args });
            if (command === 'set_frames_film_polarity') {
                return args.frameIds.map(id => ({
                    id,
                    roll_id: 'roll-1',
                    film_polarity: args.polarity,
                    inversion_enabled: false,
                    thumbnail_base64: 'embedded-thumb',
                    embedded_thumbnail_base64: 'embedded-thumb',
                    rendered_thumbnail_base64: null,
                    thumbnail_kind: 'embedded',
                    base_analyzed: false,
                }));
            }
            if (command === 'restore_image_edit_state') return {};
            return {};
        },
        saveCurrentState() {
            return {
                film_mode: context.currentFilmMode,
                film_polarity: context.currentFilmPolarity,
                inversion_enabled: context.currentFilmPolarity === 'positive'
                    ? false
                    : Boolean(context.currentInversionEnabled),
                d_min: context.currentDMin.slice(),
                d_max: context.currentDMax.slice(),
                d_min_offset: context.currentDMinOffset,
                d_max_offset: context.currentDMaxOffset,
                positive_preprocess: JSON.parse(JSON.stringify(context.getPositivePreprocess())),
                dust_spots: context.currentDustSpots.slice(),
                exposure: context.exposureValue ?? 0,
            };
        },
        captureEditState() {
            return {
                params: context.saveCurrentState(),
                geom: JSON.parse(JSON.stringify(context.current_geom)),
                pipeline_state: JSON.parse(JSON.stringify(context.currentPipelineState)),
                base_density: context.currentBaseDensity.slice(),
                base_color: context.currentBaseColor ? { ...context.currentBaseColor } : null,
                auto_invert_applied: Boolean(context.autoInvertAppliedActiveImage),
                proxy_has_analyzed_base: Boolean(context.proxyHasAnalyzedBase),
                keeps_roll_anchor_negative: Boolean(context.activeFrameKeepsRollAnchorNegative),
                proxy_domain: context.currentProxyDomain,
            };
        },
        updateUIFromParams(params) {
            context.currentFilmMode = params.film_mode === 'BW' ? 'BW' : 'Color';
            context.currentFilmPolarity = params.film_polarity === 'positive'
                ? 'positive'
                : 'negative';
            context.currentInversionEnabled = context.currentFilmPolarity === 'positive'
                ? false
                : Boolean(params.inversion_enabled);
            context.currentDMin = params.d_min.slice();
            context.currentDMax = params.d_max.slice();
            context.currentDMinOffset = Number(params.d_min_offset) || 0;
            context.currentDMaxOffset = Number(params.d_max_offset) || 0;
            context.setPositivePreprocess(params.positive_preprocess);
            context.exposureValue = Number(params.exposure) || 0;
            context.autoInvertAppliedActiveImage = context.currentFilmPolarity === 'positive'
                || context.currentInversionEnabled;
            context.updatePolarityUI();
        },
        cloneSettingsValue,
        mergeCopyPayload,
        updatePolarityUI() {},
        baseColorFromDensity: () => ({ base_r: 32768, base_g: 32768, base_b: 32768 }),
        setBatchApplyDisabled() {},
        updateCanvasTransform() {},
        ...overrides,
    };
    context.rememberItem = context.rememberItem.bind(context);
    context.findKnownItem = context.findKnownItem.bind(context);
    context.upsertLibraryItem = context.upsertLibraryItem.bind(context);
    vm.createContext(context);
    vm.runInContext(polaritySource, context, { filename: 'ui/main.js#polarity' });
    context.getPositivePreprocess = () => vm.runInContext(
        'currentPositivePreprocess',
        context
    );
    context.setPositivePreprocess = value => {
        context.__positivePreprocessInput = value;
        vm.runInContext(
            'currentPositivePreprocess = normalizePositivePreprocess(__positivePreprocessInput); delete __positivePreprocessInput;',
            context
        );
    };
    return context;
}

(async () => {
    {
        const context = createContext();
        context.activeId = null;
        context.updateFilmModeButtons();
        assert.equal(context.btnModeNegative.disabled, true);
        assert.equal(context.btnModePositive.disabled, true);
        assert.equal(context.btnModeBw.disabled, true);

        context.activeId = 'frame-1';
        context.currentFilmPolarity = 'negative';
        context.currentInversionEnabled = false;
        context.updateFilmModeButtons();
        assert.equal(context.btnModeNegative.disabled, false);
        assert.equal(context.btnModePositive.disabled, false);
        assert.equal(context.btnModeBw.disabled, false);
        assert.equal(context.btnModeNegative.classList.contains('is-active'), true);
        assert.equal(context.btnModePositive.classList.contains('is-active'), false);

        context.currentInversionEnabled = true;
        context.updateFilmModeButtons();
        assert.equal(
            context.btnModeNegative.classList.contains('is-active'),
            true,
            'an inverted negative must still highlight the Negative capsule'
        );
        assert.equal(context.btnModePositive.classList.contains('is-active'), false);

        context.currentFilmPolarity = 'positive';
        context.currentFilmMode = 'BW';
        context.updateFilmModeButtons();
        assert.equal(context.btnModeBw.classList.contains('is-active'), true);
        assert.equal(context.btnModePositive.classList.contains('is-active'), false);
    }

    {
        const context = createContext();
        context.currentFilmPolarity = 'negative';
        context.currentInversionEnabled = true;
        context.currentFilmMode = 'Color';
        context.currentDMin = [0.2, 0.2, 0.2];
        context.currentDMax = [1.8, 1.8, 1.8];
        context.proxyHasAnalyzedBase = true;
        context.activeFrameKeepsRollAnchorNegative = true;
        context.liveThumbnailById.set('frame-1', { thumbnail_base64: 'stale' });
        context.upsertLibraryItem({
            id: 'frame-1',
            embedded_thumbnail_base64: 'embedded-thumb',
            rendered_thumbnail_base64: 'rendered-thumb',
            film_polarity: 'negative',
            inversion_enabled: true,
            base_analyzed: true,
        });
        await context.selectFilmMode('positive');

        assert.equal(context.calls.invoke[0].command, 'set_frames_film_polarity');
        assert.equal(context.calls.invoke[0].args.frameIds.length, 1);
        assert.equal(context.calls.invoke[0].args.frameIds[0], 'frame-1');
        assert.equal(context.calls.invoke[0].args.polarity, 'positive');
        assert.equal(context.calls.invoke.some(call => call.command === 'set_frame_inversion'), false);
        assert.equal(context.calls.flushPending, 1);
        assert.equal(context.currentFilmPolarity, 'positive');
        assert.equal(context.currentInversionEnabled, false);
        assert.equal(context.currentFilmMode, 'Color');
        assertArrayEqual(context.currentDMin, [0, 0, 0]);
        assertArrayEqual(context.currentDMax, [3, 3, 3]);
        assert.equal(context.proxyHasAnalyzedBase, false);
        assert.equal(context.activeFrameKeepsRollAnchorNegative, false);
        assert.equal(context.btnModePositive.classList.contains('is-active'), true);
        assert.equal(context.btnAutoColor.dataset.i18n, 'develop.autoOptimize');
        assert.equal(context.btnAutoColor.textContent, 'Preprocess');
        assert.equal(context.btnAutoColor.classList.contains('is-primary-invert'), true);
        assert.equal(context.calls.ensureProxyDisplayed.length, 1);
        assert.equal(context.calls.ensureProxyDisplayed[0].options.persistThumbnail, false);
        assert.deepEqual(context.calls.renderLibrary, [true]);
        assert.equal(context.liveThumbnailById.has('frame-1'), false);
        const cached = context.findKnownItem('frame-1');
        assert.equal(cached.film_polarity, 'positive');
        assert.equal(cached.inversion_enabled, false);
        assert.equal(cached.base_analyzed, false);
        assert.equal(cached.rendered_thumbnail_base64, null);
        assert.equal(cached.thumbnail_base64, 'embedded-thumb');
    }

    {
        const context = createContext();
        context.currentFilmPolarity = 'positive';
        context.currentInversionEnabled = false;
        context.currentFilmMode = 'Color';
        context.currentDMin = [0.2, 0.2, 0.2];
        context.currentDMax = [2.8, 2.8, 2.8];
        context.activeProxyIsFull = true;
        context.proxyPixels = new Uint16Array(4);
        context.liveThumbnailById.set('frame-1', { thumbnail_base64: 'stale' });
        context.upsertLibraryItem({
            id: 'frame-1',
            embedded_thumbnail_base64: 'embedded-thumb',
            rendered_thumbnail_base64: 'rendered-thumb',
            film_polarity: 'positive',
            inversion_enabled: false,
            base_analyzed: false,
        });
        await context.selectFilmMode('negative');

        assert.equal(context.calls.invoke[0].command, 'set_frames_film_polarity');
        assert.equal(context.calls.invoke[0].args.polarity, 'negative');
        assert.equal(context.currentFilmPolarity, 'negative');
        assert.equal(context.currentInversionEnabled, false);
        assert.equal(context.autoInvertAppliedActiveImage, false);
        assertArrayEqual(context.currentDMin, [0.1, 0.1, 0.1]);
        assertArrayEqual(context.currentDMax, [2, 2, 2]);
        assert.equal(context.proxyHasAnalyzedBase, false);
        assert.equal(context.btnModeNegative.classList.contains('is-active'), true);
        assert.equal(context.btnAutoColor.dataset.i18n, 'develop.autoInvert');
        assert.equal(context.btnAutoColor.textContent, 'Auto Invert');
        assert.equal(context.btnAutoColor.classList.contains('is-primary-invert'), true);
        assert.equal(context.calls.revealPreviewCanvas.length, 1);
        assert.equal(context.calls.thumbnailSync, 0);
        assert.equal(context.calls.dustAvailability > 0, true);
        const cached = context.findKnownItem('frame-1');
        assert.equal(cached.film_polarity, 'negative');
        assert.equal(cached.inversion_enabled, false);
        assert.equal(cached.base_analyzed, false);
    }

    {
        const context = createContext();
        context.currentFilmPolarity = 'positive';
        context.currentInversionEnabled = false;
        context.currentDMin = [0.2, 0.2, 0.2];
        context.currentDMax = [2.8, 2.8, 2.8];
        context.activeProxyIsFull = true;
        context.proxyPixels = new Uint16Array(4);
        await context.selectFilmMode('bw');
        assert.equal(context.currentFilmPolarity, 'positive');
        assert.equal(context.currentInversionEnabled, false);
        assert.equal(context.currentFilmMode, 'BW');
        assertArrayEqual(context.currentDMin, [0.2, 0.2, 0.2]);
        assert.equal(context.btnModeBw.classList.contains('is-active'), true);
        assert.equal(context.calls.thumbnailSync, 1);
        assert.equal(context.calls.invoke.some(call => call.command === 'set_frames_film_polarity'), false);

        await context.selectFilmMode('positive');
        assert.equal(context.currentFilmPolarity, 'positive');
        assert.equal(context.currentFilmMode, 'Color');
        assertArrayEqual(context.currentDMin, [0.2, 0.2, 0.2]);
        assert.equal(context.btnModePositive.classList.contains('is-active'), true);
        assert.equal(context.calls.invoke.some(call => call.command === 'set_frames_film_polarity'), false);
        assert.equal(context.calls.thumbnailSync, 2);

        context.currentFilmPolarity = 'negative';
        context.currentInversionEnabled = true;
        context.currentDMin = [0.2, 0.2, 0.2];
        context.currentDMax = [1.8, 1.8, 1.8];
        await context.selectFilmMode('bw');
        assert.equal(context.currentFilmPolarity, 'negative');
        assert.equal(context.currentInversionEnabled, true);
        assert.equal(context.currentFilmMode, 'BW');
        await context.selectFilmMode('negative');
        assert.equal(context.currentFilmPolarity, 'negative');
        assert.equal(context.currentInversionEnabled, true);
        assert.equal(context.currentFilmMode, 'Color');
        assertArrayEqual(context.currentDMin, [0.2, 0.2, 0.2]);
    }

    {
        const context = createContext();
        context.currentFilmPolarity = 'positive';
        context.currentInversionEnabled = false;
        context.currentFilmMode = 'Color';
        context.currentDMin = [0.2, 0.2, 0.2];
        context.currentDMax = [2.8, 2.8, 2.8];
        context.activeProxyIsFull = true;
        context.proxyPixels = new Uint16Array(4);
        context.upsertLibraryItem({
            id: 'frame-1',
            embedded_thumbnail_base64: 'embedded-thumb',
            film_polarity: 'positive',
            inversion_enabled: false,
            base_analyzed: false,
        });
        const currentState = context.captureEditState();
        const previousNegative = {
            ...currentState,
            params: {
                ...currentState.params,
                film_polarity: 'negative',
                inversion_enabled: true,
                d_min: [0.2, 0.2, 0.2],
                d_max: [1.8, 1.8, 1.8],
            },
        };
        context.undoStacks['frame-1'] = [previousNegative];
        context.redoStacks['frame-1'] = [];
        await context.restoreEditHistory('undo');

        const restoreCall = context.calls.invoke.find(call => call.command === 'restore_image_edit_state');
        assert.ok(restoreCall, 'cross-polarity undo must call restore_image_edit_state');
        assert.equal(restoreCall.args.params.film_polarity, 'negative');
        assert.equal(restoreCall.args.params.inversion_enabled, true);
        assert.equal(context.currentFilmPolarity, 'negative');
        assert.equal(context.currentInversionEnabled, true);
        assert.equal(context.btnModeNegative.classList.contains('is-active'), true);
        assert.equal(context.calls.thumbnailSync, 1);
        assert.equal(context.calls.dustAvailability > 0, true);
        const cached = context.findKnownItem('frame-1');
        assert.equal(cached.film_polarity, 'negative');
        assert.equal(cached.inversion_enabled, true);

        await context.restoreEditHistory('redo');
        assert.equal(context.currentFilmPolarity, 'positive');
        assert.equal(context.currentInversionEnabled, false);
        assert.equal(context.btnModePositive.classList.contains('is-active'), true);
        assert.equal(context.calls.thumbnailSync, 2);
        assert.equal(context.findKnownItem('frame-1').film_polarity, 'positive');
    }

    {
        const context = createContext();
        context.currentFilmPolarity = 'positive';
        context.currentInversionEnabled = false;
        context.currentFilmMode = 'Color';
        context.currentDMin = [0.1, 0.1, 0.1];
        context.currentDMax = [2.8, 2.8, 2.8];
        context.setPositivePreprocess({
            enabled: true,
            wb_gain: [1.04, 1.0, 0.96],
            exposure_ev: 0.5,
            shadow_lift: 0.4,
            highlight_rolloff: 0.5,
        });
        context.activeProxyIsFull = true;
        context.proxyPixels = new Uint16Array(4);
        const processedState = context.captureEditState();
        context.undoStacks['frame-1'] = [{
            ...processedState,
            params: {
                ...processedState.params,
                d_min: [0, 0, 0],
                d_max: [3, 3, 3],
                positive_preprocess: context.defaultPositivePreprocess(),
            },
        }];
        context.redoStacks['frame-1'] = [];

        await context.restoreEditHistory('undo');
        const restoreCall = context.calls.invoke.find(
            call => call.command === 'restore_image_edit_state'
        );
        assert.ok(
            restoreCall,
            'undoing positive preprocess must use the full pipeline restore path'
        );
        assert.equal(restoreCall.args.params.positive_preprocess.enabled, false);
        assert.equal(context.getPositivePreprocess().enabled, false);
        assert.equal(context.btnAutoColor.classList.contains('is-primary-invert'), true);

        await context.restoreEditHistory('redo');
        assert.equal(context.getPositivePreprocess().enabled, true);
        assert.equal(context.btnAutoColor.classList.contains('is-primary-invert'), false);
    }

    {
        const context = createContext();
        context.currentFilmPolarity = 'positive';
        context.currentInversionEnabled = false;
        context.currentFilmMode = 'Color';
        context.currentDMin = [0.2, 0.2, 0.2];
        context.currentDMax = [2.8, 2.8, 2.8];
        context.activeId = 'pos-1';
        context.currentImageRequestToken = 7;
        context.updateUIFromParams = function updateUIFromParams(params) {
            context.currentFilmPolarity = params.film_polarity === 'positive' ? 'positive' : 'negative';
            context.currentInversionEnabled = context.currentFilmPolarity === 'positive'
                ? false
                : Boolean(params.inversion_enabled);
            context.currentDMin = params.d_min.slice();
            context.currentDMax = params.d_max.slice();
            context.currentDMinOffset = Number(params.d_min_offset) || 0;
            context.currentDMaxOffset = Number(params.d_max_offset) || 0;
            context.exposureValue = Number(params.exposure) || 0;
        };
        const geom = JSON.parse(JSON.stringify(context.current_geom));
        context.copiedSettings = createCopyPayload(
            {
                film_mode: 'Color',
                film_polarity: 'positive',
                inversion_enabled: false,
                d_min: [0.15, 0.15, 0.15],
                d_max: [2.9, 2.9, 2.9],
                exposure: 0.4,
            },
            geom,
            ['filmBase', 'densityLimits', 'exposure'],
            {
                base_density: [0.3, 0.4, 0.5],
                film_polarity: 'positive',
                invert_active: true,
            }
        );
        vm.runInContext(pasteHandlerSource, context, { filename: 'ui/main.js#paste' });
        await context.runPasteHandler();

        assert.equal(
            context.calls.invoke.some(call => call.command === 'apply_film_base'),
            false,
            'positive-to-positive paste must never call apply_film_base'
        );
        assert.equal(context.currentFilmPolarity, 'positive');
        assert.equal(context.currentInversionEnabled, false);
        assert.equal(context.calls.backendParams.length, 1);
        assert.equal(context.calls.thumbnailSync, 1);
        assertArrayEqual(context.currentDMin, [0.15, 0.15, 0.15]);
        assertArrayEqual(context.currentDMax, [2.9, 2.9, 2.9]);
        assert.equal(context.exposureValue, 0.4);
    }

    {
        const context = createContext();
        context.currentFilmPolarity = 'negative';
        context.currentFilmMode = 'BW';
        context.currentInversionEnabled = false;
        context.currentDMin = [0.2, 0.2, 0.2];
        context.currentDMax = [1.8, 1.8, 1.8];
        context.setPositivePreprocess({
            enabled: true,
            wb_gain: [1.04, 1.0, 0.96],
            exposure_ev: 0.5,
            shadow_lift: 0.4,
            highlight_rolloff: 0.5,
        });
        context.upsertLibraryItem({
            id: 'frame-1',
            roll_id: 'roll-1',
            film_polarity: 'negative',
            film_mode: 'BW',
            embedded_thumbnail_base64: 'embedded-thumb',
            rendered_thumbnail_base64: 'rendered-thumb',
        });
        await context.selectFilmMode('positive');

        assert.equal(context.calls.invoke[0].command, 'set_frames_film_polarity');
        assert.equal(context.calls.invoke[0].args.polarity, 'positive');
        assert.equal(context.calls.invoke[0].args.frameIds[0], 'frame-1');
        const updateIndex = context.calls.invoke.findIndex(
            call => call.command === 'update_tuning_parameters'
        );
        assert.ok(
            updateIndex > 0,
            'switching from a BW negative to Positive must persist synced parameters'
        );
        const updateCall = context.calls.invoke[updateIndex];
        assert.equal(updateCall.args.id, 'frame-1');
        assert.equal(updateCall.args.params.film_mode, 'Color');
        assert.equal(updateCall.args.params.film_polarity, 'positive');
        assert.equal(updateCall.args.params.inversion_enabled, false);
        assert.equal(updateCall.args.params.positive_preprocess.enabled, false);
        assert.equal(context.calls.backendParams.length, 1);
        assert.equal(context.currentFilmMode, 'Color');
        assert.equal(context.getPositivePreprocess().enabled, false);
        const cached = context.imageStates.get('frame-1');
        assert.ok(cached, 'selectFilmMode must refresh imageStates');
        assert.deepEqual(plain(cached.params), plain(updateCall.args.params));
        assert.deepEqual(plain(cached.geom), plain(context.current_geom));
        assert.deepEqual(plain(cached.pipeline_state), plain(context.currentPipelineState));
    }

    {
        const context = createContext();
        context.currentFilmPolarity = 'positive';
        context.currentInversionEnabled = false;
        context.currentFilmMode = 'Color';
        context.activeProxyIsFull = true;
        context.proxyPixels = new Uint16Array(4);
        context.currentDMin = [0.05, 0.04, 0.03];
        context.currentDMax = [2.6, 2.6, 2.6];
        context.setPositivePreprocess({
            enabled: true,
            wb_gain: [1.04, 1.0, 0.96],
            exposure_ev: 0.5,
            shadow_lift: 0.4,
            highlight_rolloff: 0.5,
        });
        context.updatePolarityUI();
        assert.equal(context.btnAutoColor.classList.contains('is-primary-invert'), false);

        await context.selectFilmMode('negative');
        assert.equal(context.currentFilmPolarity, 'negative');
        await context.selectFilmMode('positive');
        assert.equal(context.currentFilmPolarity, 'positive');
        assert.equal(context.getPositivePreprocess().enabled, false);
        assert.equal(
            context.btnAutoColor.classList.contains('is-primary-invert'),
            true,
            'returning to an unprocessed Positive must highlight Preprocess again'
        );

        const staleState = context.imageStates.get('frame-1') || {};
        context.imageStates.set('frame-1', {
            ...staleState,
            params: {
                ...(staleState.params || {}),
                positive_preprocess: { enabled: true },
            },
        });
        context.updatePolarityUI();
        assert.equal(
            context.btnAutoColor.classList.contains('is-primary-invert'),
            true,
            'stale imageStates must not hide the live unprocessed state'
        );

        const beforeBackendCalls = context.calls.backendParams.length;
        let releaseBackendUpdate;
        const pendingBackendUpdate = new Promise(resolve => {
            releaseBackendUpdate = resolve;
        });
        context.updateBackendParams = (...args) => {
            context.calls.backendParams.push(args);
            return pendingBackendUpdate;
        };
        context.invoke = async (command, args) => {
            context.calls.invoke.push({ command, args });
            if (command === 'analyze_proxy_density_limits') {
                return {
                    d_min: [0.02, 0.02, 0.02],
                    d_max: [2.6, 2.6, 2.6],
                    positive_preprocess: {
                        enabled: true,
                        wb_gain: [1.03, 1.0, 0.97],
                        exposure_ev: 0.4,
                        shadow_lift: 0.6,
                        highlight_rolloff: 0.5,
                    },
                };
            }
            return {};
        };
        const optimize = context.runAutoOptimize();
        for (
            let turn = 0;
            turn < 100 && context.calls.backendParams.length === beforeBackendCalls;
            turn++
        ) {
            await Promise.resolve();
        }
        assert.equal(
            context.calls.backendParams.length,
            beforeBackendCalls + 1,
            'Preprocess must reach backend persistence'
        );
        assert.equal(context.getPositivePreprocess().enabled, true);
        assert.equal(
            context.btnAutoColor.classList.contains('is-primary-invert'),
            false,
            'Preprocess must clear the highlight before backend persistence completes'
        );
        releaseBackendUpdate();
        assert.equal(await optimize, true);
        const cached = context.imageStates.get('frame-1');
        assert.ok(cached, 'runAutoOptimize must refresh imageStates');
        assert.deepEqual(
            plain(cached.params),
            plain(context.calls.backendParams[beforeBackendCalls][1])
        );
        assert.equal(cached.params.positive_preprocess.enabled, true);
        assert.deepEqual(plain(cached.geom), plain(context.current_geom));
        assert.deepEqual(plain(cached.pipeline_state), plain(context.currentPipelineState));
    }

    {
        const context = createContext();
        context.currentFilmPolarity = 'negative';
        context.currentInversionEnabled = true;
        context.currentFilmMode = 'Color';
        context.currentDMin = [0.2, 0.2, 0.2];
        context.currentDMax = [1.8, 1.8, 1.8];
        context.isCalibrationMode = true;
        context.calibrationRevision = 0;
        context.activeProxyIsFull = true;
        context.proxyPixels = new Uint16Array(4);
        context.histogramReadbackReady = true;
        context.imageStates.set('frame-1', {
            params: { film_polarity: 'negative' },
            geom: {},
            pipeline_state: {},
        });
        context.importEventMatchesSession = () => true;
        context.upsertLibraryItem({
            id: 'frame-1',
            film_polarity: 'negative',
            inversion_enabled: true,
            embedded_thumbnail_base64: 'embedded-thumb',
            rendered_thumbnail_base64: 'rendered-thumb',
        });
        context.calls.revealPreviewCanvas.length = 0;
        context.calls.renderWebGL = 0;
        context.calls.requestRender = 0;
        vm.runInContext(importPolarityHandlerSource, context, {
            filename: 'ui/main.js#import_polarity_updated',
        });
        context.handleImportPolarityUpdated({
            payload: {
                polarity: 'positive',
                frame_ids: ['frame-1'],
                roll_id: 'roll-1',
            },
        });

        assert.equal(
            context.isCalibrationMode,
            false,
            'import polarity update must leave negative calibration mode'
        );
        assert.equal(context.calibrationRevision, 1);
        assert.equal(context.imageStates.has('frame-1'), false);
        assert.equal(context.histogramReadbackReady, false);
        assert.equal(context.currentFilmPolarity, 'positive');
        assert.equal(context.currentInversionEnabled, false);
        assert.equal(context.autoInvertAppliedActiveImage, true);
        assert.equal(context.btnModePositive.classList.contains('is-active'), true);
        assert.equal(context.btnModeNegative.classList.contains('is-active'), false);
        assert.equal(context.btnAutoColor.dataset.i18n, 'develop.autoOptimize');
        assert.equal(context.btnAutoColor.textContent, 'Preprocess');
        assert.equal(context.btnAutoColor.classList.contains('is-primary-invert'), true);
        assert.equal(context.calls.revealPreviewCanvas.length, 1);
        assert.equal(context.calls.revealPreviewCanvas[0].id, 'frame-1');
        assert.equal(context.calls.renderWebGL, 1);
        assert.equal(context.calls.requestRender, 2);
        assert.equal(context.findKnownItem('frame-1').film_polarity, 'positive');
        assert.equal(context.findKnownItem('frame-1').inversion_enabled, false);
    }

    {
        const context = createContext();
        context.currentFilmPolarity = 'positive';
        context.activeProxyIsFull = true;
        context.proxyPixels = new Uint16Array(4);
        context.setPositivePreprocess({ enabled: false });
        let ensureProxyCalls = 0;
        context.ensureProxyPrepared = () => {
            ensureProxyCalls += 1;
            return new Promise(() => {});
        };
        const order = [];
        context.renderWebGL = () => {
            order.push('render');
            context.calls.renderWebGL += 1;
        };
        context.updateBackendParams = async (...args) => {
            order.push('persist');
            context.calls.backendParams.push(args);
            return {};
        };
        context.invoke = async (command, args) => {
            context.calls.invoke.push({ command, args });
            if (command === 'analyze_proxy_density_limits') {
                return {
                    d_min: [0.02, 0.02, 0.02],
                    d_max: [2.6, 2.6, 2.6],
                    positive_preprocess: {
                        enabled: true,
                        wb_gain: [1.03, 1.0, 0.97],
                        exposure_ev: 0.4,
                        shadow_lift: 0.6,
                        highlight_rolloff: 0.5,
                    },
                };
            }
            return {};
        };

        const result = await context.runAutoOptimize();
        assert.equal(result, true);
        assert.equal(
            ensureProxyCalls,
            0,
            'a complete active proxy must not wait on proxy preparation'
        );
        assert.equal(
            context.calls.persistGeometry,
            0,
            'preprocess without calibration points must not persist unchanged geometry'
        );
        assert.equal(context.calls.renderWebGL, 1);
        assert.deepEqual(
            order,
            ['render', 'persist'],
            'the full proxy must render before backend parameter persistence'
        );
        assert.equal(context.imageStates.has('frame-1'), true);
    }

    {
        const context = createContext();
        context.currentFilmPolarity = 'positive';
        context.activeProxyIsFull = true;
        context.proxyPixels = new Uint16Array(4);
        context.setPositivePreprocess({ enabled: false });
        let ensureProxyCalls = 0;
        let analyzeCalls = 0;
        context.ensureProxyPrepared = async () => {
            ensureProxyCalls += 1;
            return true;
        };
        context.invoke = async (command, args) => {
            context.calls.invoke.push({ command, args });
            if (command === 'analyze_proxy_density_limits') {
                analyzeCalls += 1;
                if (analyzeCalls === 1) throw new Error('PROXY_NOT_READY');
                return {
                    d_min: [0.02, 0.02, 0.02],
                    d_max: [2.6, 2.6, 2.6],
                    positive_preprocess: {
                        enabled: true,
                        wb_gain: [1.03, 1.0, 0.97],
                        exposure_ev: 0.4,
                        shadow_lift: 0.6,
                        highlight_rolloff: 0.5,
                    },
                };
            }
            return {};
        };

        const result = await context.runAutoOptimize();
        assert.equal(result, true);
        assert.equal(
            ensureProxyCalls,
            1,
            'PROXY_NOT_READY must trigger one proxy-preparation fallback'
        );
        assert.equal(analyzeCalls, 2, 'analysis must retry once after proxy preparation');
        assert.equal(context.calls.renderWebGL, 1);
    }

    {
        const context = createContext();
        context.currentFilmPolarity = 'positive';
        context.activeProxyIsFull = true;
        context.proxyPixels = new Uint16Array(4);
        context.setPositivePreprocess({ enabled: false });
        context.developOperationRevision = 7;
        context.current_geom.rotate_90_count = 1;
        context.current_geom.crop_rect.x = 0.125;
        const staleChain = Promise.reject(
            new Error('STALE_DEVELOPMENT_OPERATION')
        );
        staleChain.catch(() => {});
        context.geometrySyncChain = staleChain;
        context.geometrySyncPending = 1;
        const queuedGeometry = [];
        context.persistGeometryQueued = async (id, geom, generation) => {
            context.calls.persistGeometry += 1;
            queuedGeometry.push({
                id,
                geom: plain(geom),
                generation,
            });
            await context.geometrySyncChain.catch(() => {});
            context.geometrySyncPending = 0;
        };
        context.invoke = async (command, args) => {
            context.calls.invoke.push({ command, args });
            if (command === 'analyze_proxy_density_limits') {
                return {
                    d_min: [0.02, 0.02, 0.02],
                    d_max: [2.6, 2.6, 2.6],
                    positive_preprocess: {
                        enabled: true,
                        wb_gain: [1.03, 1.0, 0.97],
                        exposure_ev: 0.4,
                        shadow_lift: 0.6,
                        highlight_rolloff: 0.5,
                    },
                };
            }
            return {};
        };

        const result = await context.runAutoOptimize();
        assert.equal(result, true);
        assert.equal(context.calls.persistGeometry, 1);
        assert.deepEqual(queuedGeometry, [{
            id: 'frame-1',
            geom: plain(context.current_geom),
            generation: 8,
        }]);
        assert.equal(context.developOperationRevision, 8);
        assert.equal(context.calls.renderWebGL, 1);
    }

    {
        const context = createContext();
        context.currentFilmPolarity = 'positive';
        context.activeProxyIsFull = true;
        context.proxyPixels = new Uint16Array(4);
        context.setPositivePreprocess({ enabled: false });
        const loadingUI = fakeLoadingUI('hidden');
        context.document = {
            getElementById: id => id === 'loading-proxy-ui' ? loadingUI : null,
        };
        let analyzeStarted = false;
        let resolveLimits;
        context.invoke = async (command, args) => {
            context.calls.invoke.push({ command, args });
            if (command === 'analyze_proxy_density_limits') {
                analyzeStarted = true;
                return new Promise(resolve => {
                    resolveLimits = resolve;
                });
            }
            return {};
        };

        const optimize = context.runAutoOptimize();
        for (let turn = 0; turn < 100 && !analyzeStarted; turn++) {
            await Promise.resolve();
        }
        assert.equal(analyzeStarted, true, 'Preprocess must reach backend analysis');
        assert.equal(
            loadingUI.classList.contains('flex'),
            true,
            'Preprocess must show the shared rotating loading mask while running'
        );
        assert.equal(loadingUI.classList.contains('hidden'), false);
        assert.equal(
            context.btnAutoColor.hasAttribute('aria-busy'),
            true,
            'Preprocess must mark its primary action busy while running'
        );

        resolveLimits({
            d_min: [0.02, 0.02, 0.02],
            d_max: [2.6, 2.6, 2.6],
            positive_preprocess: {
                enabled: true,
                wb_gain: [1.03, 1.0, 0.97],
                exposure_ev: 0.4,
                shadow_lift: 0.6,
                highlight_rolloff: 0.5,
            },
        });
        assert.equal(await optimize, true);
        assert.equal(loadingUI.classList.contains('hidden'), true);
        assert.equal(loadingUI.classList.contains('flex'), false);
        assert.equal(context.btnAutoColor.hasAttribute('aria-busy'), false);
    }

    {
        const context = createContext();
        context.currentFilmPolarity = 'positive';
        context.activeProxyIsFull = true;
        context.proxyPixels = new Uint16Array(4);
        context.setPositivePreprocess({ enabled: false });
        const loadingUI = fakeLoadingUI('hidden');
        context.document = {
            getElementById: id => id === 'loading-proxy-ui' ? loadingUI : null,
        };
        let analyzeCalls = 0;
        context.invoke = async (command, args) => {
            context.calls.invoke.push({ command, args });
            if (command === 'analyze_proxy_density_limits') {
                analyzeCalls += 1;
                throw new Error('simulated positive analysis failure');
            }
            return {};
        };

        assert.equal(await context.runAutoOptimize(), false);
        assert.equal(analyzeCalls, 1);
        assert.equal(loadingUI.classList.contains('hidden'), true);
        assert.equal(loadingUI.classList.contains('flex'), false);
        assert.equal(context.btnAutoColor.hasAttribute('aria-busy'), false);
    }

    console.log('Polarity mode and cross-polarity edit-state tests passed.');
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
