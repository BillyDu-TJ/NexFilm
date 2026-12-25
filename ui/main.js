const tauriCore = window.__TAURI__?.core;
const tauriEvents = window.__TAURI__?.event;
const tauriApp = window.__TAURI__?.app;
const invoke = tauriCore?.invoke ?? (async () => {
    throw new Error('Tauri runtime unavailable in browser preview');
});
const listen = tauriEvents?.listen ?? (async () => () => {});
const convertFileSrc = tauriCore?.convertFileSrc ?? ((path, protocol) =>
    protocol + '://localhost/' + encodeURIComponent(path));
const i18n = window.NexFilmI18n;
const i18nText = (key, vars = {}) => i18n?.t(key, vars) ?? key;
let appVersionPromise = null;

function getAppVersion() {
    if (!appVersionPromise) {
        appVersionPromise = Promise.resolve()
            .then(() => tauriApp?.getVersion?.())
            .then(version => String(version || '').trim().replace(/^v/i, ''))
            .catch(error => {
                console.error('Could not read the application version', error);
                return '';
            });
    }
    return appVersionPromise;
}
const {
    getContactSheetPageLayout,
    getContactSheetPreviewSize,
    drawContactSheet,
    createContactSheetFilenameStem,
    validateContactSheetFilename,
    contactSheetExtension,
} = window.NexFilmContactSheet;
const {
    getNeutralExposureOffsets,
    solveWhiteBalanceExposureOffsets,
} = window.NexFilmDensity;
const {
    getHistogramScale,
    getHistogramY,
    normalizeScopeChannel,
    getToneZones,
    countOverflow,
} = window.NexFilmHistogram;
const { finiteNumber, clampRangeValue, resetRangeValue, getWheelRangeValue } = window.NexFilmRangeMath;
const { cloneSettingsValue, createCopyPayload, mergeCopyPayload } = window.NexFilmSettingsCopy;
const { updateRangeSelection, getViewSelectableIds } = window.NexFilmSelection;
const {
    normalizeWheelDelta,
    horizontalWheelDelta,
    canScrollBy,
    isTextEditingElement,
    nextDustBrushSize,
    getZoomViewUpdate,
    getCanvasCompositeTransform,
    formatZoomPercent,
    getPreviewProxyTarget,
    selectFilmAreaBatchTargets,
    getNormalizedCropAspect,
    fitCropRectToAspect,
    constrainCropResize,
    thumbnailPixelsAreUsable,
    updateMatchingThumbnails,
    getQuarterTurnAction,
    roundRotationDegrees,
    seekPrecisionRangeValue,
    advancePrecisionRangeDrag,
} = window.NexFilmInteractions;
const {
    createExportInvokeArgs,
    describeResize,
    formatExportTemplate,
    normalizeNamingPreferences,
    resolveNamingTemplate,
    validateExportSettings,
} = window.NexFilmExport;

// DOM: Global
const btnImport = document.getElementById('btn-import');
const btnExportDialog = document.getElementById('btn-export-dialog');
const btnImportTriggers = document.querySelectorAll('.btn-import-trigger');
const toastContainer = document.getElementById('toast-container');
const appVersionLabel = document.getElementById('app-version');
const updatePill = document.getElementById('update-pill');
const updatePillLabel = document.getElementById('update-pill-label');
const updatePillBar = document.getElementById('update-pill-bar');
const updatePillTrack = updatePill?.querySelector('.update-pill-track');
const menuCheckUpdate = document.getElementById('menu-check-update');
const updaterModal = document.getElementById('updater-modal');
const updaterModalContent = document.getElementById('updater-modal-content');
const updaterVersions = document.getElementById('updater-versions');
const updaterStatus = document.getElementById('updater-status');
const updaterBusyNote = document.getElementById('updater-busy-note');
const updaterNotes = document.getElementById('updater-notes');
const updaterDiagnostic = document.getElementById('updater-diagnostic');
const btnCloseUpdater = document.getElementById('btn-close-updater');
const btnUpdatePrimary = document.getElementById('btn-update-primary');
const btnUpdateSnooze = document.getElementById('btn-update-snooze');
const btnUpdateSkip = document.getElementById('btn-update-skip');
const btnUpdateCopyDiagnostic = document.getElementById('btn-update-copy-diagnostic');
const btnUpdateWebsite = document.getElementById('btn-update-website');
const btnUpdateGitHub = document.getElementById('btn-update-github');
const updaterLinkActions = document.querySelector('#updater-modal .updater-link-actions');

// DOM: Navigation & Views
const navHistory = document.getElementById('nav-history');
const navLibrary = document.getElementById('nav-library');
const navDevelop = document.getElementById('nav-develop');
const navCalibration = document.getElementById('nav-calibration');
const navSponsor = document.getElementById('nav-sponsor');
const viewHistory = document.getElementById('view-history');
const viewLibrary = document.getElementById('view-library');
const viewDevelop = document.getElementById('view-develop');
const viewCalibration = document.getElementById('view-calibration');

// DOM: Calibration Config Profiles
const calibrationProfileList = document.getElementById('calibration-profile-list');
const calibrationProfileCount = document.getElementById('calibration-profile-count');
const calibrationEmptyState = document.getElementById('calibration-empty-state');
const calibrationProfileDetail = document.getElementById('calibration-profile-detail');
const calibrationDetailLevel = document.getElementById('calibration-detail-level');
const calibrationDetailAvailability = document.getElementById('calibration-detail-availability');
const calibrationDetailName = document.getElementById('calibration-detail-name');
const calibrationDetailCreated = document.getElementById('calibration-detail-created');
const calibrationDetailCamera = document.getElementById('calibration-detail-camera');
const calibrationDetailLight = document.getElementById('calibration-detail-light');
const calibrationDetailLens = document.getElementById('calibration-detail-lens');
const calibrationDetailReferenceCount = document.getElementById('calibration-detail-reference-count');
const calibrationDetailWarnings = document.getElementById('calibration-detail-warnings');
const calibrationPipeline = document.getElementById('calibration-pipeline');
const calibrationDetailReferences = document.getElementById('calibration-detail-references');
const calibrationProfileModal = document.getElementById('calibration-profile-modal');
const calibrationProfileForm = document.getElementById('calibration-profile-form');
const calibrationProfileModalTitle = document.getElementById('calibration-profile-modal-title');
const calibrationProfileName = document.getElementById('calibration-profile-name');
const calibrationProfileCamera = document.getElementById('calibration-profile-camera');
const calibrationProfileLight = document.getElementById('calibration-profile-light');
const calibrationProfileLens = document.getElementById('calibration-profile-lens');
const calibrationProfileNotes = document.getElementById('calibration-profile-notes');
const calibrationFitDomain = document.getElementById('calibration-fit-domain');
const calibrationFitPatches = document.getElementById('calibration-fit-patches');
const calibrationReferenceEditor = document.getElementById('calibration-reference-editor');
const btnSaveCalibrationProfile = document.getElementById('btn-save-calibration-profile');
const btnNewCalibrationProfile = document.getElementById('btn-new-calibration-profile');
const btnImportScannerProfile = document.getElementById('btn-import-scanner-profile');
const btnEmptyNewCalibrationProfile = document.getElementById('btn-empty-new-calibration-profile');
const btnRunCalibrationSession = document.getElementById('btn-run-calibration-session');
const btnEditCalibrationProfile = document.getElementById('btn-edit-calibration-profile');
const btnDeleteCalibrationProfile = document.getElementById('btn-delete-calibration-profile');
const btnCloseCalibrationProfile = document.getElementById('btn-close-calibration-profile');
const btnCancelCalibrationProfile = document.getElementById('btn-cancel-calibration-profile');
const calibrationDeleteModal = document.getElementById('calibration-delete-modal');
const calibrationDeleteMessage = document.getElementById('calibration-delete-message');
const btnCloseCalibrationDelete = document.getElementById('btn-close-calibration-delete');
const btnCancelCalibrationDelete = document.getElementById('btn-cancel-calibration-delete');
const btnConfirmCalibrationDelete = document.getElementById('btn-confirm-calibration-delete');
const relocateRollModal = document.getElementById('relocate-roll-modal');
const relocateRollFolder = document.getElementById('relocate-roll-folder');
const relocateRollStats = document.getElementById('relocate-roll-stats');
const relocateRollEmpty = document.getElementById('relocate-roll-empty');
const relocateRollDetails = document.getElementById('relocate-roll-details');
const btnCloseRelocateRoll = document.getElementById('btn-close-relocate-roll');
const btnCancelRelocateRoll = document.getElementById('btn-cancel-relocate-roll');
const btnConfirmRelocateRoll = document.getElementById('btn-confirm-relocate-roll');
const developCalibrationProfileSelect = document.getElementById('develop-calibration-profile-select');
const developScannerProfileSelect = document.getElementById('develop-scanner-profile-select');

// DOM: Sponsor Modal
const sponsorModal = document.getElementById('sponsor-modal');
const sponsorModalContent = document.getElementById('sponsor-modal-content');
const btnCloseSponsor = document.getElementById('btn-close-sponsor');

// DOM: Library View
const libraryGrid = document.getElementById('library-grid');
const libraryEmpty = document.getElementById('library-empty');
const stripSuggestionBanner = document.getElementById('strip-suggestion-banner');
const btnStripSuggestionOpen = document.getElementById('btn-strip-suggestion-open');
const btnStripSuggestionDismiss = document.getElementById('btn-strip-suggestion-dismiss');
const btnSelectAll = document.getElementById('btn-select-all');
const librarySelectionCount = document.getElementById('library-selection-count');
const btnDeleteLibraryImages = document.getElementById('btn-delete-library-images');
const btnCalibrateDensity = document.getElementById('btn-calibrate-density');
const btnDeleteDevelopImage = document.getElementById('btn-delete-develop-image');
const btnDeleteRollImages = document.getElementById('btn-delete-roll-images');
const btnEditRoll = document.getElementById('btn-edit-roll');
const btnRelocateRollFolder = document.getElementById('btn-relocate-roll-folder');
const densityCalibrationModal = document.getElementById('density-calibration-modal');
const densityCalibrationContent = document.getElementById('density-calibration-content');
const densityCalibrationPreview = document.getElementById('density-calibration-preview');
const densityCalibrationImage = document.getElementById('density-calibration-image');
const densityCalibrationHint = document.getElementById('density-calibration-hint');
const densityCalibrationSources = document.getElementById('density-calibration-sources');
const densityCalibrationSourceList = document.getElementById('density-calibration-source-list');
const densityBaseStatus = document.getElementById('density-base-status');
const densityFullStatus = document.getElementById('density-full-status');
const densityBaseMarker = document.getElementById('density-marker-base');
const densityFullMarker = document.getElementById('density-marker-full');
const btnSampleDensityBase = document.getElementById('btn-sample-density-base');
const btnSampleDensityFull = document.getElementById('btn-sample-density-full');
const btnConfirmDensityCalibration = document.getElementById('btn-confirm-density-calibration');
const btnCancelDensityCalibration = document.getElementById('btn-cancel-density-calibration');
const btnCloseDensityCalibration = document.getElementById('btn-close-density-calibration');

// DOM: Develop View
const filmstripContainer = document.getElementById('filmstrip-container');
const previewViewport = document.getElementById('preview-viewport');
const canvasWrapper = document.getElementById('canvas-wrapper');
let previewCanvas = document.getElementById('preview-canvas');
const dummyPusher = document.getElementById('dummy-pusher');
const zoomHud = document.getElementById('zoom-hud');
const zoomHudValue = document.getElementById('zoom-hud-value');
const developInspector = document.getElementById('develop-inspector');
const inspectorControls = document.getElementById('inspector-controls');
const rightPanelBlocker = document.getElementById('right-panel-blocker');
const developModuleNav = document.getElementById('develop-module-nav');
const developModuleSlider = document.getElementById('develop-module-slider');

// DOM: Visualization
const histCanvas = document.getElementById('histogram-canvas');
const waveCanvas = document.getElementById('waveform-canvas');
const vizModeTabs = document.getElementById('viz-mode-tabs');
const btnVizHistogram = document.getElementById('btn-viz-histogram');
const btnVizWaveform = document.getElementById('btn-viz-waveform');
const scopeChannelTabs = document.getElementById('scope-channel-tabs');
const scopeClippingToggle = document.getElementById('scope-clipping-toggle');
const scopeCanvasFrame = document.querySelector('.scope-canvas-frame');
const scopeShadowHandle = document.getElementById('scope-shadow-handle');
const scopeHighlightHandle = document.getElementById('scope-highlight-handle');

const histCtx = histCanvas.getContext('2d');
const waveCtx = waveCanvas.getContext('2d');

// DOM: Export Modal
const exportModal = document.getElementById('export-modal');
const exportModalContent = document.getElementById('export-modal-content');
const btnCloseExport = document.getElementById('btn-close-export');
const btnCancelExport = document.getElementById('btn-cancel-export');
const btnConfirmExport = document.getElementById('btn-confirm-export');
const btnChooseExportDir = document.getElementById('btn-choose-export-dir');
const exportSelectionCount = document.getElementById('export-selection-count');
const exportModalSubtitle = document.getElementById('export-modal-subtitle');
const exportOutputSummary = document.getElementById('export-output-summary');
const exportOutputDir = document.getElementById('export-output-dir');
const exportFormat = document.getElementById('export-format');
const exportFormatNote = document.getElementById('export-format-note');
const exportColorSpace = document.getElementById('export-colorspace');
const exportQualityGroup = document.getElementById('export-quality-group');
const exportQuality = document.getElementById('export-quality');
const exportQualityValue = document.getElementById('export-quality-val');
const exportResizeMode = document.getElementById('export-resize-mode');
const exportLongEdgeGroup = document.getElementById('export-long-edge-group');
const exportLongEdge = document.getElementById('export-long-edge');
const exportUpscale = document.getElementById('export-upscale');
const exportSharpening = document.getElementById('export-sharpening');
const exportNamingPreset = document.getElementById('export-naming-preset');
const exportCustomNaming = document.getElementById('export-custom-naming');
const exportNaming = document.getElementById('export-naming');
const exportNamePreview = document.getElementById('export-name-preview');
const exportConflictPolicy = document.getElementById('export-conflict-policy');
const exportWriteExif = document.getElementById('export-write-exif');

// DOM: Contact Sheet Modal
const contactSheetModal = document.getElementById('contact-sheet-modal');
const contactSheetModalContent = document.getElementById('contact-sheet-modal-content');
const btnCloseContactSheet = document.getElementById('btn-close-contact-sheet');
const btnCancelContactSheet = document.getElementById('btn-cancel-contact-sheet');
const btnExportContactSheetConfirm = document.getElementById('btn-export-contact-sheet-confirm');
const btnChooseContactSheetDir = document.getElementById('btn-choose-contact-sheet-dir');
const contactSheetSubtitle = document.getElementById('contact-sheet-subtitle');
const contactSheetPreviewStatus = document.getElementById('contact-sheet-preview-status');
const contactSheetPreviewScroll = document.getElementById('contact-sheet-preview-scroll');
const contactSheetPreviewCanvas = document.getElementById('contact-sheet-preview-canvas');
const contactSheetPreviewEmpty = document.getElementById('contact-sheet-preview-empty');
const contactSheetFilename = document.getElementById('contact-sheet-filename');
const contactSheetFilenameExtension = document.getElementById('contact-sheet-filename-extension');
const contactSheetNamePreview = document.getElementById('contact-sheet-name-preview');
const contactSheetFilenameError = document.getElementById('contact-sheet-filename-error');
const contactSheetOutputDir = document.getElementById('contact-sheet-output-dir');
const contactSheetIncludeBorders = document.getElementById('contact-sheet-include-borders');
const contactSheetFormat = document.getElementById('contact-sheet-format');
const contactSheetResolution = document.getElementById('contact-sheet-resolution');
const contactSheetQualityGroup = document.getElementById('contact-sheet-quality-group');
const contactSheetQuality = document.getElementById('contact-sheet-quality');
const contactSheetQualityValue = document.getElementById('contact-sheet-quality-val');
const contactSheetExportStatus = document.getElementById('contact-sheet-export-status');

const btnModeNegative = document.getElementById('btn-mode-negative');
const btnModePositive = document.getElementById('btn-mode-positive');
const btnModeBw = document.getElementById('btn-mode-bw');

// DOM: Crop & Transform
const btnCropMode = document.getElementById('btn-crop-mode');
const btnPerspectiveMode = document.getElementById('btn-perspective-mode');
const btnRecalibrate = document.getElementById('btn-recalibrate');
const btnAutoArea = document.getElementById('btn-auto-area');
const batchApplyButtons = Array.from(document.querySelectorAll('[data-batch-apply]'));
const btnResetCrop = document.getElementById('btn-reset-crop');
const btnAutoColor = document.getElementById('btn-auto-color');
const btnAutoColorRoll = document.getElementById('btn-auto-color-roll');
const btnSprocketPicker = document.getElementById('btn-sprocket-picker');
const btnResetColor = document.getElementById('btn-reset-color');
const libraryContextMenu = document.getElementById('library-context-menu');
const btnRotateLeft = document.getElementById('btn-rotate-left');
const btnRotateRight = document.getElementById('btn-rotate-right');
const btnFlipH = document.getElementById('btn-flip-h');
const btnFlipV = document.getElementById('btn-flip-v');
const btnDust = document.getElementById('btn-dust');

function setBatchApplyDisabled(disabled) {
    batchApplyButtons.forEach(button => { button.disabled = disabled; });
}

const cropOverlay = document.getElementById('crop-overlay');
const cropMask = document.getElementById('crop-mask');
const cropBox = document.getElementById('crop-box');
const cropGrid = document.getElementById('crop-grid');
const cropEdges = document.getElementById('crop-edges');
const cropHandles = document.getElementById('crop-handles');
const rotateHandleOuter = document.getElementById('rotate-handle-outer');
const perspectiveOverlay = document.getElementById('perspective-overlay');
const cropPanel = document.getElementById('crop-panel');
const btnCloseCrop = document.getElementById('btn-close-crop');
const cropAspectPreset = document.getElementById('crop-aspect-preset');
const cropRotationInput = document.getElementById('crop-rotation-input');
const cropRotationRange = document.getElementById('crop-rotation-range');
const perspectivePanel = document.getElementById('perspective-panel');
const btnClosePerspective = document.getElementById('btn-close-perspective');
const dustPanel = document.getElementById('dust-panel');
const btnCloseDust = document.getElementById('btn-close-dust');
const dustOverlay = document.getElementById('dust-overlay');
const dustOverlayCtx = dustOverlay?.getContext('2d');
const btnDustHeal = document.getElementById('btn-dust-heal');
const btnDustClone = document.getElementById('btn-dust-clone');
const dustSizeInput = document.getElementById('dust-size');
const dustFeatherInput = document.getElementById('dust-feather');
const dustOpacityInput = document.getElementById('dust-opacity');
const dustSizeValue = document.getElementById('val-dust-size');
const dustFeatherValue = document.getElementById('val-dust-feather');
const dustOpacityValue = document.getElementById('val-dust-opacity');
const dustVisualizeInput = document.getElementById('dust-visualize');
const dustThresholdInput = document.getElementById('dust-threshold');
const dustThresholdValue = document.getElementById('val-dust-threshold');
const dustThresholdControl = document.getElementById('dust-threshold-control');
const dustCount = document.getElementById('dust-count');
const btnClearDust = document.getElementById('btn-clear-dust');
const btnResetPerspective = document.getElementById('btn-reset-perspective');
const perspectiveControls = {
    angle: { el: document.getElementById('perspective-rotate'), val: document.getElementById('val-perspective-rotate') },
    perspective_vertical: { el: document.getElementById('perspective-vertical'), val: document.getElementById('val-perspective-vertical') },
    perspective_horizontal: { el: document.getElementById('perspective-horizontal'), val: document.getElementById('val-perspective-horizontal') },
    perspective_aspect: { el: document.getElementById('perspective-aspect'), val: document.getElementById('val-perspective-aspect') },
    perspective_scale: { el: document.getElementById('perspective-scale'), val: document.getElementById('val-perspective-scale') },
};
const lensDistortionControls = {
    barrel: { el: document.getElementById('distortion-barrel'), val: document.getElementById('val-distortion-barrel'), sign: -1 },
    pincushion: { el: document.getElementById('distortion-pincushion'), val: document.getElementById('val-distortion-pincushion'), sign: 1 },
};
const perspectiveConstrain = document.getElementById('perspective-constrain');

const batchApplyModal = document.getElementById('batch-apply-modal');
const batchApplyModalContent = document.getElementById('batch-apply-modal-content');
const btnCloseBatchApply = document.getElementById('btn-close-batch-apply');
const btnCancelBatchApply = document.getElementById('btn-cancel-batch-apply');
const btnConfirmBatchApply = document.getElementById('btn-confirm-batch-apply');

const copySettingsModal = document.getElementById('copy-settings-modal');
const copySettingsContent = document.getElementById('copy-settings-content');
const btnCloseCopySettings = document.getElementById('btn-close-copy-settings');
const btnCancelCopySettings = document.getElementById('btn-cancel-copy-settings');
const btnConfirmCopySettings = document.getElementById('btn-confirm-copy-settings');
const btnCopySelectAll = document.getElementById('btn-copy-select-all');
const btnCopySelectNone = document.getElementById('btn-copy-select-none');
const copySettingsPreset = document.getElementById('copy-settings-preset');
const copySettingsCount = document.getElementById('copy-settings-count');
const copySettingsSourceLabel = document.getElementById('copy-settings-source-label');
const copySettingOptions = Array.from(document.querySelectorAll('.copy-setting-option'));
const copySettingsGroups = Array.from(document.querySelectorAll('.copy-settings-group'));

// DOM: Tone Curve & Detail
const toneCurveCanvas = document.getElementById('tone-curve-canvas');
const toneCurveChannels = document.getElementById('tone-curve-channels');
const toneCurveReadout = document.getElementById('tone-curve-readout');
const btnResetCurve = document.getElementById('btn-reset-curve');
const curveChannelButtons = toneCurveChannels
    ? Array.from(toneCurveChannels.querySelectorAll('.tone-curve-channel'))
    : [];
const curveCtx = toneCurveCanvas ? toneCurveCanvas.getContext('2d') : null;

// Global collapse state of the inspector sections, shared with the theme key.
const COLLAPSED_MODULES_KEY = 'nexfilm-collapsed-modules';
const COLLAPSED_MODULE_NAMES = [
    'density', 'printer', 'curve', 'aesthetics', 'detail', 'sprocket', 'input', 'print',
];
const collapsibleModules = Array.from(document.querySelectorAll('[data-collapsible-module]'));

let curveChannel = 'rgb';
let curvePoints = NexFilmToneCurve.defaultCurveState();
let curveLutDirty = true;
// Bumped whenever the table's contents change: the Detail chain caches its
// pixels behind a key that cannot see inside the texture.
let curveLutRevision = 0;
let curveLutTexture = null;
let hasCurveLut = false;
let curveDragIndex = null;
let curveHoverPoint = null;
let curveDragUndoCaptured = false;
let curveDragChanged = false;
let curveHistogramCache = { key: null, bins: null };

let currentDMin = [0.1, 0.1, 0.1];
let currentDMax = [2.0, 2.0, 2.0];
function densityDefaultsForPolarity(polarity) {
    return polarity === 'positive'
        ? { dMin: [0.0, 0.0, 0.0], dMax: [3.0, 3.0, 3.0] }
        : { dMin: [0.1, 0.1, 0.1], dMax: [2.0, 2.0, 2.0] };
}

function defaultPositivePreprocess() {
    return {
        enabled: false,
        black_floor: [0.0, 0.0, 0.0],
        wb_gain: [1.0, 1.0, 1.0],
        exposure_ev: 0.0,
        shadow_lift: 0.0,
        highlight_rolloff: 0.0
    };
}

function normalizePositivePreprocess(value) {
    const fallback = defaultPositivePreprocess();
    const source = value && typeof value === 'object' ? value : {};
    const gain = Array.isArray(source.wb_gain) && source.wb_gain.length >= 3
        ? source.wb_gain.slice(0, 3).map(channel => {
            const numeric = Number(channel);
            return Number.isFinite(numeric) ? Math.min(1.22, Math.max(0.82, numeric)) : 1.0;
        })
        : fallback.wb_gain;
    const blackFloor = Array.isArray(source.black_floor) && source.black_floor.length >= 3
        ? source.black_floor.slice(0, 3).map(channel => {
            const numeric = Number(channel);
            return Number.isFinite(numeric) ? Math.min(0.035, Math.max(0.0, numeric)) : 0.0;
        })
        : fallback.black_floor;
    const finite = (candidate, minimum, maximum, defaultValue) => {
        const numeric = Number(candidate);
        return Number.isFinite(numeric)
            ? Math.min(maximum, Math.max(minimum, numeric))
            : defaultValue;
    };
    return {
        enabled: Boolean(source.enabled),
        black_floor: blackFloor,
        wb_gain: gain,
        exposure_ev: finite(source.exposure_ev, -0.5, 1.0, 0.0),
        shadow_lift: finite(source.shadow_lift, 0.0, 1.0, 0.0),
        highlight_rolloff: finite(source.highlight_rolloff, 0.0, 1.0, 0.0)
    };
}

let currentPositivePreprocess = defaultPositivePreprocess();

function resetLocalDensityDefaults(polarity) {
    const defaults = densityDefaultsForPolarity(polarity);
    currentDMin = defaults.dMin;
    currentDMax = defaults.dMax;
    currentDMinOffset = 0;
    currentDMaxOffset = 0;
    currentPositivePreprocess = defaultPositivePreprocess();
    updateDMinMaxDisplay();
    applyMasterDensityOffsetSliders();
}

function positiveFrameHasProcessedState() {
    if (Boolean(currentPositivePreprocess?.enabled)) return true;
    const defaults = densityDefaultsForPolarity('positive');
    const endpointsChanged = currentDMin.some(
        (value, index) => Math.abs(Number(value) - defaults.dMin[index]) > 1e-4
    ) || currentDMax.some(
        (value, index) => Math.abs(Number(value) - defaults.dMax[index]) > 1e-4
    );
    return endpointsChanged
        || Math.abs(Number(currentDMinOffset)) > 1e-4
        || Math.abs(Number(currentDMaxOffset)) > 1e-4;
}

function positiveFrameHasRenderedAdjustments(params) {
    if (!params) return false;
    if (params.positive_preprocess?.enabled) return true;
    const defaults = densityDefaultsForPolarity('positive');
    const numeric = (value, fallback) => {
        const parsed = Number(value);
        return Number.isFinite(parsed) ? parsed : fallback;
    };
    const changed = (value, fallback) => Math.abs(numeric(value, fallback) - fallback) > 1e-4;
    const nonZero = value => Math.abs(numeric(value, 0)) > 1e-4;
    const dMinChanged = Array.isArray(params.d_min)
        && defaults.dMin.some((value, index) => Math.abs(numeric(params.d_min[index], value) - value) > 1e-4);
    const dMaxChanged = Array.isArray(params.d_max)
        && defaults.dMax.some((value, index) => Math.abs(numeric(params.d_max[index], value) - value) > 1e-4);
    if (dMinChanged || dMaxChanged
        || nonZero(params.d_min_offset) || nonZero(params.d_max_offset)) {
        return true;
    }
    if (params.film_mode === 'BW'
        || nonZero(params.exposure)
        || changed(params.gamma, 1)
        || nonZero(params.contrast)
        || nonZero(params.saturation)
        || nonZero(params.temperature)
        || nonZero(params.tint)
        || nonZero(params.exp_r)
        || nonZero(params.exp_g)
        || nonZero(params.exp_b)
        || nonZero(params.highlights)
        || nonZero(params.shadows)
        || nonZero(params.sharpening_amount)
        || changed(params.sharpening_radius, 1)
        || changed(params.sharpening_detail, 25)
        || nonZero(params.sharpening_masking)
        || nonZero(params.texture)
        || nonZero(params.clarity)
        || nonZero(params.dehaze)
        || Boolean(params.lut_path)
        || Boolean(params.lut_id)
        || changed(params.lut_opacity, 1)
        || nonZero(params.print_paper_tint)
        || nonZero(params.print_contrast)) {
        return true;
    }
    if (typeof NexFilmToneCurve !== 'undefined' && typeof NexFilmToneCurve.curvesFromParams === 'function') {
        const defaults = NexFilmToneCurve.defaultCurveState();
        if (JSON.stringify(NexFilmToneCurve.curvesFromParams(params)) !== JSON.stringify(defaults)) {
            return true;
        }
    }
    return false;
}
// Master D-Min/D-Max sliders are a manual trim on top of the endpoints the
// active route derived. Keeping them apart lets a sampled Roll keep its fixed
// mapping while the preview stays adjustable.
let currentDMinOffset = 0;
let currentDMaxOffset = 0;
const CHANNEL_CONTROL_SCALE = 0.5;

function effectiveDensityEndpoints() {
    // The trim is scaled per channel so the Master sliders cannot tint the
    // frame. The shader applies the same scale, and the endpoints shown next to
    // the sliders are the ones actually rendered.
    return NexFilmDensity.trimDensityEndpoints(
        currentDMin,
        currentDMax,
        currentDMinOffset,
        currentDMaxOffset,
    );
}

const sliders = {
    masterDmin: { el: document.getElementById('master-dmin'), val: document.getElementById('val-master-dmin') },
    masterDmax: { el: document.getElementById('master-dmax'), val: document.getElementById('val-master-dmax') },
    exposure: { el: document.getElementById('exposure'), val: document.getElementById('val-exposure') },
    gamma: { el: document.getElementById('gamma'), val: document.getElementById('val-gamma') },
    contrast: { el: document.getElementById('contrast'), val: document.getElementById('val-contrast') },
    saturation: { el: document.getElementById('saturation'), val: document.getElementById('val-saturation') },
    temperature: { el: document.getElementById('temperature'), val: document.getElementById('val-temperature') },
    tint: { el: document.getElementById('tint'), val: document.getElementById('val-tint') },
    expr: { el: document.getElementById('expr'), val: document.getElementById('val-expr') },
    expg: { el: document.getElementById('expg'), val: document.getElementById('val-expg') },
    expb: { el: document.getElementById('expb'), val: document.getElementById('val-expb') },
    highlights: { el: document.getElementById('highlights'), val: document.getElementById('val-highlights') },
    shadows: { el: document.getElementById('shadows'), val: document.getElementById('val-shadows') },
    lutOpacity: { el: document.getElementById('lut-opacity'), val: document.getElementById('val-lut-opacity') },
    paperBaseTint: { el: document.getElementById('paper-base-tint'), val: document.getElementById('val-paper-base-tint') },
    printContrast: { el: document.getElementById('print-contrast'), val: document.getElementById('val-print-contrast') },
    sprocketTolerance: { el: document.getElementById('sprocket-tolerance'), val: document.getElementById('val-sprocket-tolerance') },
    sprocketFeather: { el: document.getElementById('sprocket-feather'), val: document.getElementById('val-sprocket-feather') },
    sharpeningAmount: { el: document.getElementById('sharpening-amount'), val: document.getElementById('val-sharpening-amount') },
    sharpeningRadius: { el: document.getElementById('sharpening-radius'), val: document.getElementById('val-sharpening-radius') },
    sharpeningDetail: { el: document.getElementById('sharpening-detail'), val: document.getElementById('val-sharpening-detail') },
    sharpeningMasking: { el: document.getElementById('sharpening-masking'), val: document.getElementById('val-sharpening-masking') },
    texture: { el: document.getElementById('texture'), val: document.getElementById('val-texture') },
    clarity: { el: document.getElementById('clarity'), val: document.getElementById('val-clarity') },
    dehaze: { el: document.getElementById('dehaze'), val: document.getElementById('val-dehaze') }
};

const twoDecimalSliderKeys = new Set([
    'masterDmin', 'masterDmax', 'exposure', 'gamma', 'contrast', 'saturation', 'highlights', 'shadows',
    'temperature', 'tint', 'sprocketTolerance', 'sprocketFeather', 'sharpeningRadius',
    'paperBaseTint', 'printContrast'
]);
// Sharpening and Presence read as plain numbers in Lightroom: 37, not 37.000.
const integerSliderKeys = new Set([
    'sharpeningAmount', 'sharpeningDetail', 'sharpeningMasking', 'texture', 'clarity', 'dehaze'
]);
const formatSliderValue = (key, value) => {
    if (integerSliderKeys.has(key)) return String(Math.round(Number.parseFloat(value) || 0));
    return Number.parseFloat(value).toFixed(twoDecimalSliderKeys.has(key) ? 2 : 3);
};

const imageStates = new Map();
let copiedSettings = null;
let isEyedropperActive = false;
let isSprocketPickerActive = false;
let activeId = null;
let developOperationRevision = 0;
let proxyPixels = null;
let proxyWidth = 0;
let proxyHeight = 0;
let activeProxyIsFull = false;
let hasProcessedActiveImage = false;
// Roll density anchors are calibration metadata, not a request to display an
// inverted image. Keep the visual processing state separate from that metadata
// so a newly opened negative remains untouched until Auto Invert is clicked.
let autoInvertAppliedActiveImage = false;
let currentFilmPolarity = 'negative';
let currentFilmMode = 'Color';
let currentInversionEnabled = false;
// A complete Roll whose current frame has not been inverted deliberately keeps
// the embedded negative thumbnail instead of exposing the staging proxy.
let activeFrameKeepsRollAnchorNegative = false;

let current_geom = NexFilmGeometry.normalizeGeometryState({});
let isCropMode = false;
let isPerspectiveMode = false;
let isDustMode = false;
let currentDustSpots = [];
let dustMode = 'heal';
let dustSizePx = 20;
let dustFeatherPercent = 40;
let dustOpacityPercent = 100;
let dustVisualizeSpots = false;
let dustVisualizeThreshold = 35;
const DUST_REFERENCE_SHORT_EDGE = 2048;
const DUST_PAINT_BRUSH_RGB = '64, 64, 68';
const DUST_PAINT_BRUSH_LAYERS = 14;
const DUST_PAINT_BRUSH_LAYER_ALPHA = 0.038;
let dustAccentColor = '#4893dd';
let dustOverlayDrawFrame = 0;
let dustViewportMapping = null;
let dustPointer = null;
let dustPainting = null;
let dustPendingSourceOffset = null;
let dustStickyCloneOffset = null;
let dustPatchRevision = 0;
let currentImageWidth = 1;
let currentImageHeight = 1;
// True until the proxy reports the active picture's real pixel size. A cached
// thumbnail may only shape the canvas while the size is still unknown.
let imageSizeIsProvisional = true;
let zoomLevel = 1.0;
let zoomHudHideTimer = null;

let originalFilmOptions = document.getElementById('roll-film-select')
    ? Array.from(document.getElementById('roll-film-select').children)
        .map(child => child.cloneNode(true))
    : null;
let missingFileId = null;
let totalImportCount = 0;
let currentImportCount = 0;
let importFailedCount = 0;
let importInProgress = false;
let activeImportSessionId = null;
let pendingStripWorkbenchRollId = null;
const completedImportSessionIds = new Set();
let lastCompletedImportSessionId = null;
let importDialogOpen = false;
let relocateDialogOpen = false;
let relocateInProgress = false;
let importToastHideTimer = null;
let precacheToast = null;
let libraryViewNeedsRefresh = false;

let developLayoutFrame = null;
function requestDevelopLayoutSync() {
    if (developLayoutFrame !== null) cancelAnimationFrame(developLayoutFrame);
    developLayoutFrame = requestAnimationFrame(() => {
        developLayoutFrame = null;
        if (activeId) {
            updateCanvasTransform();
            requestRender();
            schedulePreviewResolutionRefresh();
        }
        requestModuleNavSync();
    });
}

window.addEventListener('resize', requestDevelopLayoutSync);
if (typeof ResizeObserver !== 'undefined' && previewViewport) {
    const developWorkspaceObserver = new ResizeObserver(requestDevelopLayoutSync);
    developWorkspaceObserver.observe(previewViewport);
}

previewViewport.addEventListener('wheel', (e) => {
    if (!activeId) return;
    const viewport = previewViewport.getBoundingClientRect();
    const delta = normalizeWheelDelta(e, viewport.height);
    if (delta.y === 0) return;
    const next = getZoomViewUpdate({
        zoom: zoomLevel,
        deltaY: delta.y,
        minZoom: 0.1,
        maxZoom: 10,
        panX,
        panY,
        pointerX: e.clientX,
        pointerY: e.clientY,
        centerX: viewport.left + viewport.width / 2,
        centerY: viewport.top + viewport.height / 2,
    });
    if (next.zoom === zoomLevel) return;
    e.preventDefault();
    zoomLevel = next.zoom;
    panX = next.panX;
    panY = next.panY;
    updateCanvasTransform();
    if (previewMipmapDirty) requestRender();
    updateZoomHud({ transient: true });
    schedulePreviewResolutionRefresh();
}, { passive: false });

filmstripContainer.addEventListener('wheel', (e) => {
    const delta = normalizeWheelDelta(e, filmstripContainer.clientWidth);
    const horizontalDelta = horizontalWheelDelta(delta);
    const maxScroll = Math.max(0, filmstripContainer.scrollWidth - filmstripContainer.clientWidth);
    if (!canScrollBy(filmstripContainer.scrollLeft, maxScroll, horizontalDelta)) return;
    e.preventDefault();
    filmstripContainer.scrollLeft += horizontalDelta;
}, { passive: false });

function scrollInspectorFromWheel(e) {
    if (!inspectorControls || inspectorControls.contains(e.target)) return;
    const delta = normalizeWheelDelta(e, inspectorControls.clientHeight);
    const maxScroll = Math.max(0, inspectorControls.scrollHeight - inspectorControls.clientHeight);
    if (!canScrollBy(inspectorControls.scrollTop, maxScroll, delta.y)) return;
    e.preventDefault();
    inspectorControls.scrollTop += delta.y;
}

developInspector.addEventListener('wheel', scrollInspectorFromWheel, { passive: false });
developModuleNav?.addEventListener('wheel', scrollInspectorFromWheel, { passive: false });

let isWaveform = false;
let lastPixels = null;
const HIST_W = 256;
const HIST_H = 256;
const histogramPixels = new Uint8Array(HIST_W * HIST_H * 4);
let histogramReadbackReady = false;
let lastHistogramReadAt = 0;
let sliderDragActive = false;
let activeSliderEnd = null;
let rangeWheelCommitTimer = null;
let rangeWheelActiveElement = null;
let rangeWheelArmedElement = null;

// Scrolling over a range input should be harmless until the user explicitly
// clicks that input. Clicking elsewhere disarms the previous range.
document.addEventListener('pointerdown', event => {
    const range = event.target.closest?.('#view-develop input[type="range"]');
    rangeWheelArmedElement = range || null;
});
let scopeChannel = 'rgb';
let scopeClippingPreviewEnabled = false;
let scopeShadowLimit = 0.02;
let scopeHighlightLimit = 0.98;
let scopeThresholdDrag = null;

function getScopeWarningMask() {
    return scopeClippingPreviewEnabled ? 3 : 0;
}

// Library Multi-Selection State
let allLibraryItems = [];
const itemIndex = new Map();
const liveThumbnailById = new Map();
let currentView = 'library'; // library | develop | calibration | history
let selectedLibraryIds = new Set();
let lastSelectedLibraryId = null;
let lastSelectionScope = null;
let currentHistoryRollItemIds = new Set();
let currentDevelopFilmstripItemIds = new Set();
let isDensityReferenceSelectionMode = false;
let densityCalibrationDraft = null;
let activeDensitySampleKind = null;

function hasActiveModalOverlay() {
    const dialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
    for (const dialog of dialogs) {
        if (!dialog.closest('[aria-hidden="true"], .pointer-events-none')) return true;
    }
    return Array.from(document.body.children).some(element =>
        element.matches?.('div.fixed.inset-0')
        && !element.classList.contains('hidden')
        && !element.classList.contains('pointer-events-none')
        && element.getAttribute('aria-hidden') !== 'true'
    );
}

function updateImageSelection(targetId, event, orderedIds, scope) {
    if (isDensityReferenceSelectionMode && scope === 'library') {
        const item = findKnownItem(targetId);
        if (!item || item.status === 'importing' || item.file_missing) return;
        const result = updateRangeSelection({
            orderedIds,
            selectedIds: selectedLibraryIds,
            anchorId: lastSelectionScope === 'density-reference' ? lastSelectedLibraryId : null,
            targetId,
            shiftKey: Boolean(event?.shiftKey),
            additive: true,
        });
        selectedLibraryIds = new Set(result.selectedIds);
        lastSelectedLibraryId = result.anchorId;
        lastSelectionScope = 'density-reference';
        updateLibrarySelectionUI();
        return;
    }
    const sameScope = lastSelectionScope === scope;
    const result = updateRangeSelection({
        orderedIds,
        selectedIds: selectedLibraryIds,
        anchorId: sameScope ? lastSelectedLibraryId : null,
        targetId,
        shiftKey: Boolean(event?.shiftKey),
        additive: Boolean(event?.ctrlKey || event?.metaKey)
    });
    selectedLibraryIds = new Set(result.selectedIds);
    lastSelectedLibraryId = result.anchorId;
    lastSelectionScope = scope;
    updateLibrarySelectionUI();
}

function setSingleImageSelection(id, scope) {
    selectedLibraryIds.clear();
    if (id) selectedLibraryIds.add(id);
    lastSelectedLibraryId = id || null;
    lastSelectionScope = scope || null;
    updateLibrarySelectionUI();
}

function normalizePath(path) {
    return (path || '').replace(/\\/g, '/').toLowerCase();
}

function itemIdentity(item) {
    if (item?.id && item.status !== 'importing') return `id:${item.id}`;
    return itemPathIdentity(item);
}

function itemPathIdentity(item) {
    const rollId = item?.roll_id || 'LOOSE_DEFAULT';
    return `path:${rollId}::${normalizePath(item?.file_path)}`;
}

function rollFrameItems(roll, candidates) {
    const pool = Array.from(candidates || []);
    const frameIds = Array.isArray(roll?.frame_ids) ? roll.frame_ids : [];
    if (frameIds.length > 0) {
        return frameIds
            .map(frameId => pool.find(item => item.id === frameId && item.roll_id === roll.roll_id))
            .filter(Boolean);
    }
    return (roll?.image_paths || [])
        .map(path => pool.find(item =>
            item.roll_id === roll.roll_id
            && normalizePath(item.file_path) === normalizePath(path)
        ))
        .filter(Boolean);
}

function rememberItem(item) {
    if (!item || !item.id) return item;
    const previous = itemIndex.get(item.id) || {};
    const liveThumbnail = liveThumbnailById.get(item.id) || {};
    const merged = { ...previous, ...item, ...liveThumbnail };
    if (merged.rendered_thumbnail_base64) {
        merged.thumbnail_base64 = merged.rendered_thumbnail_base64;
        merged.thumbnail_kind = 'rendered';
    } else if (!merged.thumbnail_base64 && merged.embedded_thumbnail_base64) {
        merged.thumbnail_base64 = merged.embedded_thumbnail_base64;
        merged.thumbnail_kind = 'embedded';
    }
    itemIndex.set(merged.id, merged);
    return merged;
}

function rememberItems(items) {
    (items || []).forEach(rememberItem);
}

function findKnownItem(id) {
    return itemIndex.get(id) || allLibraryItems.find(i => i.id === id) || null;
}

function forgetRollItems(rollIds) {
    const deleted = new Set(rollIds || []);
    if (deleted.size === 0) return;
    const removedItemIds = new Set();
    for (const [id, item] of itemIndex.entries()) {
        if (deleted.has(item.roll_id)) removedItemIds.add(id);
    }
    allLibraryItems = allLibraryItems.filter(item => !deleted.has(item.roll_id));
    removedItemIds.forEach(id => {
        itemIndex.delete(id);
        liveThumbnailById.delete(id);
    });
    selectedLibraryIds = new Set([...selectedLibraryIds].filter(id => !removedItemIds.has(id)));
    if (activeId && removedItemIds.has(activeId)) {
        activeId = null;
    }
    if (pendingSelectId && removedItemIds.has(pendingSelectId)) pendingSelectId = null;
}

function getImageDeletionTargets(ids) {
    const targets = new Map();
    const selectable = pruneImageSelectionToCurrentView();
    for (const id of ids || []) {
        if (!selectable.has(id)) continue;
        const item = findKnownItem(id);
        if (!item || item.status === 'importing' || !item.file_path) continue;
        const target = {
            id: item.id,
            roll_id: item.roll_id || 'LOOSE_DEFAULT',
            file_path: item.file_path
        };
        targets.set(target.id, target);
    }
    return [...targets.values()];
}

function forgetImageItems(targets) {
    const deletedIds = new Set((targets || []).map(target => target.id).filter(Boolean));
    if (deletedIds.size === 0) return new Set();

    const removedIds = new Set();
    for (const [id, item] of itemIndex.entries()) {
        if (deletedIds.has(id)) removedIds.add(id);
    }
    allLibraryItems = allLibraryItems.filter(item => !deletedIds.has(item.id));
    for (const id of removedIds) {
        itemIndex.delete(id);
        liveThumbnailById.delete(id);
        imageStates.delete(id);
        proxyCache.delete(id);
        readyProxyIds.delete(id);
        proxyAnalyzedBaseIds.delete(id);
        proxyPreparePromises.delete(id);
        proxyDisplayPromises.delete(id);
        delete undoStacks[id];
        delete redoStacks[id];
    }
    selectedLibraryIds = new Set([...selectedLibraryIds].filter(id => !removedIds.has(id)));

    // A virtual subframe shares its file path with every sibling. Removing the
    // path from an import view would make the other eleven frames disappear,
    // so only paths with no surviving item left in the library are dropped.
    const survivingPaths = new Set(
        allLibraryItems.map(item => normalizePath(item.file_path)).filter(Boolean)
    );
    const deletedPaths = new Set(
        (targets || [])
            .map(target => normalizePath(target.file_path))
            .filter(path => path && !survivingPaths.has(path))
    );
    if (currentImportSessionPaths) {
        currentImportSessionPaths = currentImportSessionPaths.filter(path => !deletedPaths.has(normalizePath(path)));
    }
    if (activeImportViewPaths) {
        activeImportViewPaths = activeImportViewPaths.filter(path => !deletedPaths.has(normalizePath(path)));
    }
    return removedIds;
}

function upsertLibraryItem(item) {
    if (!item || !item.id) return;
    const known = rememberItem(item);
    const identity = itemIdentity(known);
    const idx = allLibraryItems.findIndex(i => i.id === known.id || itemIdentity(i) === identity);
    if (idx >= 0) {
        if (allLibraryItems[idx].id && allLibraryItems[idx].id !== known.id) {
            itemIndex.delete(allLibraryItems[idx].id);
        }
        allLibraryItems[idx] = { ...allLibraryItems[idx], ...known };
    } else {
        allLibraryItems.push(known);
    }
}

function applyCachedFrameState(targetId, updatedItem, {
    filmPolarity,
    inversionEnabled = false,
    baseAnalyzed = false,
    fallbackToEmbedded = false,
} = {}) {
    if (!targetId) return;
    liveThumbnailById.delete(targetId);
    if (updatedItem) {
        upsertLibraryItem(updatedItem);
        rememberItem(updatedItem);
    }
    const polarity = filmPolarity === 'positive' ? 'positive' : 'negative';
    const patch = {
        film_polarity: polarity,
        inversion_enabled: Boolean(inversionEnabled),
        base_analyzed: polarity === 'negative' && Boolean(baseAnalyzed),
    };
    if (fallbackToEmbedded) {
        patch.rendered_thumbnail_base64 = null;
        patch.thumbnail_kind = 'embedded';
    }
    const known = findKnownItem(targetId);
    if (known) {
        Object.assign(known, patch);
        if (fallbackToEmbedded && known.embedded_thumbnail_base64) {
            known.thumbnail_base64 = known.embedded_thumbnail_base64;
        }
        rememberItem(known);
    }
    for (const item of allLibraryItems) {
        if (!item || item.id !== targetId) continue;
        Object.assign(item, patch);
        if (fallbackToEmbedded && item.embedded_thumbnail_base64) {
            item.thumbnail_base64 = item.embedded_thumbnail_base64;
        }
    }
}

function uniqueItemsByPath(items) {
    const byPath = new Map();
    const noPath = [];
    (items || []).forEach(item => {
        const key = itemIdentity(item);
        if (!normalizePath(item.file_path)) {
            noPath.push(item);
            return;
        }
        const existing = byPath.get(key);
        if (!existing) {
            byPath.set(key, item);
            return;
        }
        const preferNew =
            existing.status === 'importing' ||
            (!!existing.transient_edit && !item.transient_edit) ||
            (!!item.thumbnail_base64 && !existing.thumbnail_base64);
        byPath.set(key, preferNew ? { ...existing, ...item } : { ...item, ...existing });
    });
    return [...byPath.values(), ...noPath];
}

function clearImageSelection() {
    selectedLibraryIds.clear();
    lastSelectedLibraryId = null;
    lastSelectionScope = null;
}

function getLibraryVisibleItems(sourceItems = allLibraryItems) {
    const visible = uniqueItemsByPath(sourceItems);
    return activeImportViewPaths
        ? visible.filter(item => activeImportViewPaths.includes(normalizePath(item.file_path)))
        : visible;
}

function getDevelopFilmstripItems(sourceItems = null) {
    const items = uniqueItemsByPath(
        sourceItems || [...allLibraryItems, ...itemIndex.values()]
    );
    if (currentRollViewId && isRollEditing) {
        const currentRoll = allRolls.find(roll => roll.roll_id === currentRollViewId);
        if (currentRoll) {
            const rollPaths = new Set(currentRoll.image_paths.map(normalizePath));
            return uniqueItemsByPath(items.filter(item =>
                item.roll_id === currentRollViewId
                && rollPaths.has(normalizePath(item.file_path))
            ));
        }
        return uniqueItemsByPath(items.filter(item => item.roll_id === currentRollViewId));
    }
    if (currentImportSessionPaths) {
        return uniqueItemsByPath(items.filter(item =>
            currentImportSessionPaths.includes(normalizePath(item.file_path))
        ));
    }
    return uniqueItemsByPath(items.filter(item =>
        item.roll_id === null || item.roll_id === 'LOOSE_DEFAULT'
    ));
}

function getSelectableIdsForCurrentView() {
    const developFilmstripItemIds = new Set();
    if (currentView === 'develop') {
        currentDevelopFilmstripItemIds.forEach(id => developFilmstripItemIds.add(id));
        getDevelopFilmstripItems().forEach(item => developFilmstripItemIds.add(item.id));
    }
    return getViewSelectableIds({
        currentView,
        libraryItemIds: getLibraryVisibleItems().map(item => item.id),
        historyRollId: historyRollViewId,
        historyItemIds: [...currentHistoryRollItemIds],
        developFilmstripItemIds: [...developFilmstripItemIds],
        activeId,
    });
}

function pruneImageSelectionToCurrentView() {
    const selectable = getSelectableIdsForCurrentView();
    const next = new Set([...selectedLibraryIds].filter(id => selectable.has(id)));
    if (next.size !== selectedLibraryIds.size) {
        selectedLibraryIds = next;
        if (lastSelectedLibraryId && !selectedLibraryIds.has(lastSelectedLibraryId)) {
            lastSelectedLibraryId = null;
        }
    }
    return selectable;
}

function appendMissingSourceBadge(container, item, onActivate = null) {
    if (!item?.file_missing) return;
    const badge = document.createElement('div');
    badge.className = 'absolute right-1 top-1 bg-red-950/90 border border-red-700/70 px-1.5 py-0.5 text-[8px] font-bold tracking-wider text-red-200';
    badge.textContent = i18nText('status.sourceMissing');
    if (onActivate) {
        badge.classList.add('cursor-pointer');
        badge.setAttribute('role', 'button');
        badge.tabIndex = 0;
        badge.addEventListener('click', event => {
            event.stopPropagation();
            onActivate(event);
        });
        badge.addEventListener('keydown', event => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            event.stopPropagation();
            onActivate(event);
        });
    }
    container.appendChild(badge);
}

function appendPolarityBadge(container, item) {
    if (item?.film_polarity !== 'positive') return;
    const badge = document.createElement('div');
    badge.className = 'absolute left-1 top-1 bg-sky-950/90 border border-sky-700/70 px-1.5 py-0.5 text-[8px] font-bold tracking-wider text-sky-200';
    badge.textContent = i18nText('develop.positiveFilm').toUpperCase();
    container.appendChild(badge);
}

// Marks a frame the Roll's film base and leader were sampled from: it is
// reference material, so it never develops and never counts as a photograph.
function appendCalibrationFrameBadge(container, item) {
    if (!item) return;
    const roll = allRolls.find(candidate => candidate.roll_id === item.roll_id);
    const anchors = roll?.density_anchors;
    const sampledIds = Array.isArray(anchors?.sampled_frame_ids)
        ? anchors.sampled_frame_ids.filter(Boolean)
        : [];
    const sampled = Array.isArray(anchors?.sampled_frame_paths)
        ? anchors.sampled_frame_paths
        : [];
    let matches = false;
    if (sampledIds.length > 0) {
        matches = sampledIds.includes(item.id);
    } else if (sampled.length > 0) {
        const path = normalizePath(item.file_path);
        matches = sampled.some(candidate => normalizePath(candidate) === path);
    }
    if (!matches) return;
    const badge = document.createElement('div');
    badge.className = 'absolute left-1 bottom-1 bg-black/75 border border-white/25 px-1.5 py-0.5 text-[8px] font-bold tracking-wider text-zinc-200';
    badge.textContent = i18nText('develop.calibrationFrameBadge');
    badge.title = i18nText('develop.calibrationFrameHint');
    container.appendChild(badge);
}

function uniqueImportPaths(paths) {
    const unique = new Map();
    (paths || []).forEach(path => {
        const key = normalizePath(path);
        if (key && !unique.has(key)) unique.set(key, path);
    });
    return [...unique.values()];
}

let importSkeletonSequence = 0;

function createImportTempItems(paths, rollId) {
    const stamp = `${Date.now()}_${importSkeletonSequence++}`;
    return paths.map((path, index) => ({
        id: `temp_import_${stamp}_${index}`,
        roll_id: rollId,
        file_path: path,
        thumbnail_base64: '',
        status: 'importing',
        in_working_set: true,
        import_session_id: activeImportSessionId
    }));
}

function importEventMatchesSession(payload) {
    const sessionId = payload?.session_id;
    if (sessionId === undefined || sessionId === null || sessionId === '') return true;
    const normalized = String(sessionId);
    if (completedImportSessionIds.has(normalized)) return false;
    const sequence = importSessionSequence(normalized);
    if (
        sequence !== null
        && lastCompletedImportSessionId !== null
        && sequence <= lastCompletedImportSessionId
    ) {
        return false;
    }
    if (activeImportSessionId === null) {
        activeImportSessionId = normalized;
        return true;
    }
    return activeImportSessionId === normalized;
}

function importSessionSequence(sessionId) {
    const text = String(sessionId ?? '');
    return /^\d+$/.test(text) ? BigInt(text) : null;
}

function markImportSessionCompleted(sessionId) {
    if (sessionId === undefined || sessionId === null || sessionId === '') return;
    const normalized = String(sessionId);
    completedImportSessionIds.add(normalized);
    const sequence = importSessionSequence(normalized);
    if (
        sequence !== null
        && (lastCompletedImportSessionId === null || sequence > lastCompletedImportSessionId)
    ) {
        lastCompletedImportSessionId = sequence;
    }
}

const supportedImportExtensions = new Set([
    'dng', 'nef', 'nrw', 'cr2', 'cr3', 'arw', 'srf', 'sr2', 'raf', 'rw2',
    'orf', 'ori', 'srw', 'pef', '3fr', 'erf', 'kdc', 'dcr', 'iiq', 'mos',
    'mrw', 'x3f', 'rwl', 'fff', 'raw', 'tif', 'tiff', 'jpg', 'jpeg', 'png'
]);

function isSupportedImportPath(path) {
    const filename = normalizePath(path).split('/').pop() || '';
    const extension = filename.includes('.') ? filename.split('.').pop() : '';
    return supportedImportExtensions.has(extension);
}

function removeTransientItems(ids) {
    const removed = new Set(ids || []);
    if (removed.size === 0) return;
    allLibraryItems = allLibraryItems.filter(item => !removed.has(item.id));
    removed.forEach(id => {
        itemIndex.delete(id);
        liveThumbnailById.delete(id);
    });
    selectedLibraryIds = new Set([...selectedLibraryIds].filter(id => !removed.has(id)));
}

// Delete Mode State
let isDeleteMode = false;
let selectedRollIds = new Set();

// Calibration State
let isCalibrationMode = false;
let calibrationDragState = null;
let calibrationPoints = [[0.0, 0.0], [1.0, 0.0], [1.0, 1.0], [0.0, 1.0]];
let filmAreaAspectLock = 'free';
const calibrationEdgeIndices = NexFilmGeometry.calibrationEdgeIndices;
let calibrationRevision = 0;
const filmAreaDetectionPromises = new Map();

function setDevelopInspectorCalibrationLocked(locked) {
    if (locked && inspectorControls) inspectorControls.scrollTop = 0;
    developInspector.classList.toggle('calibration-locked', locked);
    rightPanelBlocker.classList.toggle('hidden', !locked);
}

function updateLibrarySelectionUI() {
    pruneImageSelectionToCurrentView();
    const selectedTargets = getImageDeletionTargets(selectedLibraryIds);
    librarySelectionCount.textContent = i18nText('library.selectedCount', { count: selectedLibraryIds.size });
    if (selectedLibraryIds.size > 0) {
        btnExportDialog.disabled = false;
        btnExportDialog.textContent = `${i18nText('actions.export')} (${selectedLibraryIds.size})`;
    } else {
        btnExportDialog.disabled = true;
        btnExportDialog.textContent = `${i18nText('actions.export')} (0)`;
    }
    
    btnDeleteLibraryImages.disabled = importInProgress || selectedTargets.length === 0;
    const selectedCalibrationItems = [...selectedLibraryIds]
        .map(findKnownItem)
        .filter(item => item && item.status !== 'importing' && !item.file_missing);
    btnCalibrateDensity.textContent = i18nText(
        isDensityReferenceSelectionMode ? 'calibration.confirmSelection' : 'calibration.action'
    );
    // The button always stays clickable: in selection mode it confirms the
    // picked frames, and clicking it with nothing picked explains what to do
    // instead of leaving a dead button behind.
    btnCalibrateDensity.disabled = importInProgress || allLibraryItems.length === 0;
    btnCalibrateDensity.classList.toggle('is-selecting', isDensityReferenceSelectionMode);
    btnDeleteRollImages.disabled = importInProgress || selectedTargets.length === 0;
    btnDeleteRollImages.textContent = selectedTargets.length > 0
        ? `${i18nText('actions.deleteSelected')} (${selectedTargets.length})`
        : i18nText('actions.deleteSelected');

    // update visuals
    document.querySelectorAll('#library-grid .library-item[data-id], #history-internal-grid .library-item[data-id]').forEach(child => {
        const id = child.dataset.id;
        if (selectedLibraryIds.has(id)) {
            child.classList.add('selected');
        } else {
            child.classList.remove('selected');
        }
    });
    document.querySelectorAll('#filmstrip-container .film-item[data-id]').forEach(child => {
        const selected = selectedLibraryIds.has(child.dataset.id);
        child.classList.toggle('selected', selected);
        child.setAttribute('aria-selected', String(selected));
    });
    if (typeof updateExportDialogState === 'function') updateExportDialogState();
}

function updateRollDeletionUI() {
    const actionBar = document.getElementById('delete-action-bar');
    const count = document.getElementById('delete-count');
    const confirm = document.getElementById('btn-confirm-delete');
    if (!actionBar || !count || !confirm) return;
    const visible = currentView === 'history' && !historyRollViewId && isDeleteMode;
    actionBar.classList.toggle('hidden', !visible);
    count.textContent = `${selectedRollIds.size} ${i18nText('history.selectedForDeletion').toUpperCase()}`;
    confirm.disabled = selectedRollIds.size === 0;
    confirm.setAttribute('aria-disabled', String(confirm.disabled));
}

btnSelectAll.addEventListener('click', () => {
    const selectable = getSelectableIdsForCurrentView();
    selectable.forEach(id => {
        const item = findKnownItem(id);
        if (!item) return;
        if (isDensityReferenceSelectionMode && (item.status === 'importing' || item.file_missing)) return;
        selectedLibraryIds.add(id);
    });
    lastSelectedLibraryId = null;
    lastSelectionScope = isDensityReferenceSelectionMode ? 'density-reference' : 'library';
    updateLibrarySelectionUI();
});

function setDensityReferenceSelectionMode(enabled) {
    isDensityReferenceSelectionMode = enabled;
    if (enabled) {
        // The frames the user already picked stay picked: entering the mode
        // must not throw the selection away and ask for it a second time.
        lastSelectionScope = 'density-reference';
    } else {
        selectedLibraryIds.clear();
        lastSelectedLibraryId = null;
        lastSelectionScope = null;
    }
    viewLibrary.classList.toggle('density-reference-selection', enabled);
    updateLibrarySelectionUI();
}

function densityReferenceStatus(anchor, sampleCount = 1) {
    if (!anchor) return i18nText('calibration.notSampled');
    const count = Math.max(1, sampleCount);
    return i18nText(count > 1 ? 'calibration.sampledCount' : 'calibration.sampled', { count });
}

function renderDensityCalibrationState() {
    if (!densityCalibrationDraft) return;
    densityBaseStatus.textContent = densityReferenceStatus(
        densityCalibrationDraft.base,
        densityCalibrationDraft.samples?.base?.length || 1,
    );
    densityFullStatus.textContent = densityReferenceStatus(
        densityCalibrationDraft.full,
        densityCalibrationDraft.samples?.full?.length || 1,
    );
    densityBaseStatus.classList.toggle('is-sampled', Boolean(densityCalibrationDraft.base));
    densityFullStatus.classList.toggle('is-sampled', Boolean(densityCalibrationDraft.full));
    btnSampleDensityBase.classList.toggle('is-active', activeDensitySampleKind === 'base');
    btnSampleDensityFull.classList.toggle('is-active', activeDensitySampleKind === 'full');
    densityCalibrationPreview.classList.toggle('is-sampling', Boolean(activeDensitySampleKind));
    btnSampleDensityBase.disabled = densityCalibrationDraft.previewLoading;
    btnSampleDensityFull.disabled = densityCalibrationDraft.previewLoading;
    densityCalibrationHint.classList.toggle('hidden', !activeDensitySampleKind);
    btnConfirmDensityCalibration.disabled = !densityCalibrationDraft.base && !densityCalibrationDraft.full;
}

function renderDensityCalibrationSources() {
    if (!densityCalibrationDraft) return;
    const sourceIds = densityCalibrationDraft.itemIds;
    densityCalibrationSources.classList.toggle('hidden', sourceIds.length < 2);
    densityCalibrationSourceList.replaceChildren();
    sourceIds.forEach((id, index) => {
        const item = findKnownItem(id);
        if (!item) return;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'density-calibration-source';
        button.classList.toggle('is-active', id === densityCalibrationDraft.itemId);
        button.setAttribute('aria-pressed', String(id === densityCalibrationDraft.itemId));
        button.setAttribute('aria-label', pathStem(item.file_path));
        button.title = pathStem(item.file_path);

        const thumbnail = getThumbnailSrc(id);
        if (thumbnail) {
            const image = document.createElement('img');
            image.src = thumbnail;
            image.alt = '';
            image.draggable = false;
            button.appendChild(image);
        } else {
            const fallback = document.createElement('span');
            fallback.textContent = String(index + 1);
            button.appendChild(fallback);
        }
        button.addEventListener('click', () => void selectDensityCalibrationSource(id));
        densityCalibrationSourceList.appendChild(button);
    });
}

function densityCalibrationContainGeometry() {
    const previewRect = densityCalibrationPreview.getBoundingClientRect();
    const sourceWidth = densityCalibrationImage.naturalWidth;
    const sourceHeight = densityCalibrationImage.naturalHeight;
    if (!previewRect.width || !previewRect.height || !sourceWidth || !sourceHeight) return null;

    const scale = Math.min(previewRect.width / sourceWidth, previewRect.height / sourceHeight);
    const renderedWidth = sourceWidth * scale;
    const renderedHeight = sourceHeight * scale;
    return {
        previewRect,
        renderedWidth,
        renderedHeight,
        offsetX: (previewRect.width - renderedWidth) / 2,
        offsetY: (previewRect.height - renderedHeight) / 2,
    };
}

function densityCalibrationSourcePoint(clientX, clientY) {
    const geometry = densityCalibrationContainGeometry();
    if (!geometry) return null;
    const localX = clientX - geometry.previewRect.left - geometry.offsetX;
    const localY = clientY - geometry.previewRect.top - geometry.offsetY;
    if (localX < 0 || localY < 0
        || localX > geometry.renderedWidth || localY > geometry.renderedHeight) {
        return null;
    }
    return {
        x: localX / geometry.renderedWidth,
        y: localY / geometry.renderedHeight,
    };
}

function setDensitySampleMarker(kind, normalizedX, normalizedY) {
    const marker = kind === 'base' ? densityBaseMarker : densityFullMarker;
    const geometry = densityCalibrationContainGeometry();
    if (!geometry) return;
    marker.style.left = `${geometry.offsetX + normalizedX * geometry.renderedWidth}px`;
    marker.style.top = `${geometry.offsetY + normalizedY * geometry.renderedHeight}px`;
    marker.classList.remove('hidden');
}

async function selectDensityCalibrationSource(itemId) {
    if (!densityCalibrationDraft || densityCalibrationDraft.itemId === itemId) return;
    const item = findKnownItem(itemId);
    if (!item || !densityCalibrationDraft.itemIds.includes(itemId)) return;
    densityCalibrationDraft.itemId = itemId;
    densityCalibrationDraft.previewLoading = false;
    activeDensitySampleKind = null;
    densityBaseMarker.classList.add('hidden');
    densityFullMarker.classList.add('hidden');
    // Calibrating is about placing two points, not about waiting for a decode.
    // Show the import-stage preview of the whole frame, which is already in
    // memory and shares the frame's geometry, and let the sampling command
    // decode in the background only where it actually needs pixels. Swapping
    // the picture under the user's cursor while a RAW decode finishes is what
    // made the click land on a different image than the one that was on screen.
    const source = item.embedded_thumbnail_base64 || item.thumbnail_base64 || '';
    densityCalibrationImage.src = source.startsWith('data:')
        ? source
        : `data:image/jpeg;base64,${source}`;
    renderDensityCalibrationSources();
    renderDensityCalibrationState();
}

function openDensityCalibration(items) {
    const item = items[0];
    if (!item) return;
    const roll = allRolls.find(candidate => candidate.roll_id === item.roll_id);
    const anchors = roll?.density_anchors || {};
    const selectedRollItems = items.filter(candidate => candidate.roll_id === item.roll_id);
    densityCalibrationDraft = {
        itemIds: selectedRollItems.map(candidate => candidate.id),
        itemId: null,
        rollId: item.roll_id,
        base: anchors.d_min_base || null,
        full: anchors.d_max_full_exposure || null,
        samples: {
            // Existing anchors are the current result, not raw observations.
            // Keep them visible, but do not feed an old aggregate back into a
            // new median when the user starts another sampling session.
            base: [],
            full: [],
        },
        previewLoading: false,
    };
    activeDensitySampleKind = null;
    densityBaseMarker.classList.add('hidden');
    densityFullMarker.classList.add('hidden');
    densityCalibrationModal.classList.add('is-open');
    densityCalibrationModal.setAttribute('aria-hidden', 'false');
    void selectDensityCalibrationSource(item.id);
    requestAnimationFrame(() => densityCalibrationContent.focus());
}

function closeDensityCalibration() {
    densityCalibrationModal.classList.remove('is-open');
    densityCalibrationModal.setAttribute('aria-hidden', 'true');
    activeDensitySampleKind = null;
    densityCalibrationDraft = null;
    densityCalibrationSourceList.replaceChildren();
}

btnCalibrateDensity.addEventListener('click', () => {
    if (currentView !== 'library') switchView('library');
    if (!isDensityReferenceSelectionMode) {
        setDensityReferenceSelectionMode(true);
        return;
    }
    const items = allLibraryItems.filter(item =>
        selectedLibraryIds.has(item.id) && item.status !== 'importing' && !item.file_missing
    );
    if (items.length === 0) {
        // Stay in selection mode: the user only has to pick the film base and
        // leader frames, then press Confirm again.
        showToast(i18nText('calibration.selectFramesFirst'), 'info');
        return;
    }
    openDensityCalibration(items);
    setDensityReferenceSelectionMode(false);
});

[btnSampleDensityBase, btnSampleDensityFull].forEach(button => {
    button.addEventListener('click', () => {
        activeDensitySampleKind = activeDensitySampleKind === button.dataset.kind ? null : button.dataset.kind;
        renderDensityCalibrationState();
    });
});

densityCalibrationImage.addEventListener('click', async event => {
    if (!activeDensitySampleKind || !densityCalibrationDraft) return;
    const kind = activeDensitySampleKind;
    const sourcePoint = densityCalibrationSourcePoint(event.clientX, event.clientY);
    if (!sourcePoint) return;
    const { x, y } = sourcePoint;
    const button = kind === 'base' ? btnSampleDensityBase : btnSampleDensityFull;
    const status = kind === 'base' ? densityBaseStatus : densityFullStatus;
    // Record the position first: the sample runs in the background, and the
    // user keeps the marker and the rest of the calibration view while the
    // frame's pixels are decoded behind them.
    setDensitySampleMarker(kind, x, y);
    activeDensitySampleKind = null;
    densityCalibrationDraft.previewLoading = true;
    renderDensityCalibrationState();
    button.disabled = true;
    status.textContent = i18nText('calibration.sampling');
    try {
        const anchor = await invoke('sample_roll_density_reference', {
            id: densityCalibrationDraft.itemId, kind, x, y
        });
        const samples = densityCalibrationDraft.samples[kind] || [];
        const nextSamples = samples.filter(sample => sample.reference_id !== anchor.reference_id);
        // Keep the frame id beside the observation so saving the aggregated
        // endpoint can isolate one virtual subframe from its siblings that
        // share the same source file path.
        anchor.sampledFrameId = densityCalibrationDraft.itemId;
        nextSamples.push(anchor);
        const merged = await invoke('aggregate_roll_density_references', {
            rollId: densityCalibrationDraft.rollId,
            kind,
            samples: nextSamples,
        });
        densityCalibrationDraft.samples[kind] = nextSamples;
        densityCalibrationDraft[kind] = merged;
    } catch (error) {
        showToast(i18nText('calibration.sampleFailed', { error }), 'error');
    } finally {
        button.disabled = false;
        if (densityCalibrationDraft) densityCalibrationDraft.previewLoading = false;
        renderDensityCalibrationState();
    }
});

btnConfirmDensityCalibration.addEventListener('click', async () => {
    if (!densityCalibrationDraft) return;
    const calibratedRollId = densityCalibrationDraft.rollId;
    btnConfirmDensityCalibration.disabled = true;
    try {
        const sampledFrameIds = Array.from(new Set([
            ...(densityCalibrationDraft.samples?.base || []),
            ...(densityCalibrationDraft.samples?.full || []),
        ].map(sample => sample.sampledFrameId).filter(Boolean)));
        const updateArgs = {
            rollId: calibratedRollId,
            base: densityCalibrationDraft.base,
            fullExposure: densityCalibrationDraft.full,
        };
        if (sampledFrameIds.length > 0) {
            updateArgs.sampledFrameIds = sampledFrameIds;
        }
        const anchors = await invoke('update_roll_density_anchors', updateArgs);
        const roll = allRolls.find(candidate => candidate.roll_id === calibratedRollId);
        if (roll) roll.density_anchors = anchors;
        for (const [id, cached] of imageStates.entries()) {
            if (findKnownItem(id)?.roll_id !== calibratedRollId) continue;
            // The backend resolver owns the effective contract. Clear stale
            // state instead of inferring a ProPhoto/Capture contract locally.
            cached.pipeline_state = null;
        }
        allRolls = await invoke('get_rolls');
        for (const item of allLibraryItems) {
            if (item.roll_id === calibratedRollId) {
                item.rendered_thumbnail_base64 = null;
                item.thumbnail_base64 = item.embedded_thumbnail_base64;
                item.thumbnail_kind = 'embedded';
                liveThumbnailById.delete(item.id);
                const cached = itemIndex.get(item.id);
                if (cached) {
                    cached.rendered_thumbnail_base64 = null;
                    cached.thumbnail_base64 = cached.embedded_thumbnail_base64;
                    cached.thumbnail_kind = 'embedded';
                }
                proxyCache.delete(item.id);
                readyProxyIds.delete(item.id);
            }
        }
        closeDensityCalibration();
        if (activeId && findKnownItem(activeId)?.roll_id === calibratedRollId) {
            await selectImage(activeId, { force: true });
        }
        await renderDevelopCalibrationProfile();
        showToast(i18nText('calibration.saved'), 'success');
    } catch (error) {
        showToast(i18nText('calibration.saveFailed', { error }), 'error');
        renderDensityCalibrationState();
    }
});

btnCancelDensityCalibration.addEventListener('click', closeDensityCalibration);
btnCloseDensityCalibration.addEventListener('click', closeDensityCalibration);
densityCalibrationModal.addEventListener('click', event => {
    if (event.target === densityCalibrationModal) closeDensityCalibration();
});
densityCalibrationModal.addEventListener('keydown', event => {
    if (event.key === 'Escape') closeDensityCalibration();
});

function clearNativeSelection(event) {
    if (event) event.preventDefault();
    window.getSelection()?.removeAllRanges();
}

function createLooseImportRoll(paths) {
    const now = new Date();
    const localDate = new Date(now.getTime() - now.getTimezoneOffset() * 60_000)
        .toISOString()
        .slice(0, 10);
    return {
        roll_id: `loose_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
        date: localDate,
        format: 'Loose',
        film_stock: 'Loose Import',
        camera: '',
        image_paths: paths,
        frame_ids: [],
        film_polarity: 'negative',
        density_anchors: {},
    };
}

async function flushActiveImageState() {
    if (activeId) {
        await flushPendingBackendSync();
        const outgoingId = activeId;
        const outgoingParams = saveCurrentState();
        await updateBackendParams(outgoingId, outgoingParams);
        scheduleInstantThumbnailUpdate();
        await flushPendingThumbnail();
    }
}

async function beginWorkingImport(rollId, paths) {
    await flushActiveImageState();
    resetWorkingLibrary();
    currentRollViewId = rollId;
    isRollEditing = true;
    currentImportSessionPaths = paths.map(normalizePath);
    activeImportViewPaths = currentImportSessionPaths.slice();
}

function getDevelopRollId() {
    return findKnownItem(activeId)?.roll_id || currentRollViewId || null;
}

function setImportManagementBusy(busy) {
    document.getElementById('btn-delete-rolls').disabled = busy;
    document.getElementById('btn-promote-roll').disabled = busy;
    btnEditRoll.disabled = busy;
    btnRelocateRollFolder.disabled = busy;
    btnDeleteRollImages.disabled = busy || getImageDeletionTargets(selectedLibraryIds).length === 0;
    btnDeleteDevelopImage.disabled = busy || getImageDeletionTargets([activeId]).length === 0;
    btnDeleteLibraryImages.disabled = busy || getImageDeletionTargets(selectedLibraryIds).length === 0;
    btnCalibrateDensity.disabled = busy || allLibraryItems.length === 0;
}

function resetWorkingLibrary() {
    clearPreviewSamplingRefreshTimer();
    cancelDustThumbnailRefresh();
    currentImageRequestToken++;
    pendingSelectId = null;
    developOperationRevision++;
    calibrationRevision++;
    clearDevelopSamplingTools();
    isCalibrationMode = false;
    calibrationDragState = null;
    resetDevelopViewport();
    document.getElementById('calibration-overlay').classList.add('hidden');
    setDevelopInspectorCalibrationLocked(false);
    activeId = null;
    activeProxyIsFull = false;
    hasProcessedActiveImage = false;
    autoInvertAppliedActiveImage = false;
    currentFilmPolarity = 'negative';
    currentInversionEnabled = false;
    activeFrameKeepsRollAnchorNegative = false;
    proxyPixels = null;
    currentNegativeUnmix = IDENTITY_MAT3;
    currentHasNegativeUnmix = false;
    currentUnmixMidtoneGamma = IDENTITY_VEC3;
    proxyWidth = 0;
    proxyHeight = 0;
    currentRollViewId = null;
    isRollEditing = false;
    currentImportSessionPaths = null;
    activeImportViewPaths = null;
    selectedLibraryIds.clear();
    lastSelectedLibraryId = null;
    lastSelectionScope = null;
    allLibraryItems = [];
    imageStates.clear();
    filmstripContainer.innerHTML = '';
    hideThumbnailPlaceholder();
    previewCanvas.style.display = 'none';
    disableUI();
    updateLibrarySelectionUI();
}

function switchView(viewName) {
    if (viewName !== 'develop' && isDustMode) {
        setDustMode(false);
    }
    if (currentView !== viewName) {
        clearImageSelection();
    }
    currentView = viewName;
    updateLibrarySelectionUI();
    if (viewName === 'library') {
        libraryViewNeedsRefresh = false;
        void renderLibraryAndFilmstrip(false);
    } else if (viewName === 'history' && libraryViewNeedsRefresh) {
        libraryViewNeedsRefresh = false;
        void renderLibraryAndFilmstrip(false);
    }
    if (viewName !== 'history') {
        isDeleteMode = false;
        selectedRollIds.clear();
    }
    // Leaving the Library ends the film-base/leader selection: the button must
    // never come back as a disabled "Confirm" that waits for a new selection.
    if (isDensityReferenceSelectionMode && viewName !== 'library') {
        setDensityReferenceSelectionMode(false);
    }
    updateRollDeletionUI();
    const views = [
        { name: 'history', nav: navHistory, el: viewHistory },
        { name: 'library', nav: navLibrary, el: viewLibrary },
        { name: 'develop', nav: navDevelop, el: viewDevelop },
        { name: 'calibration', nav: navCalibration, el: viewCalibration }
    ];

    views.forEach(v => {
        const isActive = v.name === viewName;
        const hideTimer = v.el.__nexfilmHideTimer;
        if (hideTimer) window.clearTimeout(hideTimer);

        // Keep the old view mounted for the short exit transition. This makes
        // navigation feel continuous without changing any view-specific state.
        if (isActive) {
            v.el.style.display = v.name === 'develop' ? 'grid' : 'flex';
            v.el.classList.remove('is-leaving', 'opacity-0', 'pointer-events-none');
            v.el.classList.add('is-active');
            v.el.setAttribute('aria-hidden', 'false');
            v.nav.classList.add('text-zinc-100', 'border-zinc-100');
            v.nav.classList.remove('text-zinc-500', 'border-transparent');
        } else {
            const wasVisible = v.el.style.display !== 'none';
            v.el.classList.remove('is-active', 'opacity-0', 'pointer-events-none');
            v.el.classList.toggle('is-leaving', wasVisible);
            v.el.setAttribute('aria-hidden', 'true');
            v.nav.classList.remove('text-zinc-100', 'border-zinc-100');
            v.nav.classList.add('text-zinc-500', 'border-transparent');
            if (wasVisible) {
                v.el.__nexfilmHideTimer = window.setTimeout(() => {
                    if (currentView !== v.name && !v.el.classList.contains('is-active')) {
                        v.el.style.display = 'none';
                        v.el.classList.remove('is-leaving');
                    }
                }, 190);
            } else {
                v.el.style.display = 'none';
            }
        }
    });

    document.getElementById('btn-export-roll').classList.remove('hidden');
    btnDeleteDevelopImage.classList.add('hidden');
    btnDeleteDevelopImage.disabled = true;

    if (viewName === 'develop') {
        // Re-enable UI if there's an active image (e.g., user switched away and came back)
        if (activeId) {
            enableUI();
        }
        if (activeId && hasProcessedActiveImage && activeProxyIsFull) {
            revealPreviewCanvasIfReady(activeId, currentImageRequestToken);
        }
        requestDevelopLayoutSync();
        void renderDevelopCalibrationProfile();
    } else if (viewName === 'calibration') {
        renderCalibrationWorkspace();
        disableUI();
    } else {
        // When leaving develop view, disable all tuning UI to prevent
        // orphaned slider event handlers from firing on stale state.
        disableUI();
    }
}

if (navHistory) navHistory.addEventListener('click', () => switchView('history'));
navLibrary.addEventListener('click', () => {
    activeImportViewPaths = null;
    switchView('library');
});
navDevelop.addEventListener('click', () => switchView('develop'));
navCalibration?.addEventListener('click', () => switchView('calibration'));

const moduleNavButtons = developModuleNav
    ? Array.from(developModuleNav.querySelectorAll('.module-nav-btn'))
    : [];
let moduleNavFrame = 0;

function syncDevelopModuleNav() {
    moduleNavFrame = 0;
    if (!developInspector || !inspectorControls || moduleNavButtons.length === 0) return;
    const controlsPanel = inspectorControls;
    if (controlsPanel && developModuleNav) {
        developModuleNav.style.setProperty('--module-nav-offset', `${Math.round(controlsPanel.offsetTop)}px`);
    }
    const maxScroll = Math.max(0, controlsPanel.scrollHeight - controlsPanel.clientHeight);
    const progress = maxScroll > 0 ? controlsPanel.scrollTop / maxScroll : 0;
    if (developModuleSlider && developModuleNav) {
        const travel = Math.max(0, developModuleNav.clientHeight - developModuleSlider.offsetHeight - 12);
        developModuleSlider.style.setProperty('--module-slider-y', `${Math.round(progress * travel)}px`);
        developModuleSlider.setAttribute('aria-valuenow', String(Math.round(progress * 100)));
    }
    const controlsTop = controlsPanel.getBoundingClientRect().top;
    const activationLine = controlsTop + Math.min(64, controlsPanel.clientHeight * 0.14);
    let activeButton = moduleNavButtons[0];
    for (const button of moduleNavButtons) {
        const target = document.getElementById(button.dataset.target);
        if (!target) continue;
        if (target.getBoundingClientRect().top <= activationLine) activeButton = button;
    }
    for (const button of moduleNavButtons) {
        const isActive = button === activeButton;
        button.classList.toggle('is-active', isActive);
        if (isActive) button.setAttribute('aria-current', 'location');
        else button.removeAttribute('aria-current');
    }
}

function requestModuleNavSync() {
    if (moduleNavFrame) return;
    moduleNavFrame = requestAnimationFrame(syncDevelopModuleNav);
}

moduleNavButtons.forEach(button => {
    button.addEventListener('click', () => {
        if (!inspectorControls) return;
        const target = document.getElementById(button.dataset.target);
        if (!target) return;
        const targetTop = target.id === 'inspector-scopes'
            ? 0
            : target.getBoundingClientRect().top - inspectorControls.getBoundingClientRect().top + inspectorControls.scrollTop;
        const controlOffset = target.id === 'inspector-scopes' ? 0 : 12;
        inspectorControls.scrollTo({
            top: Math.max(0, targetTop - controlOffset),
            behavior: 'smooth'
        });
        button.classList.add('is-active');
        requestModuleNavSync();
    });
});

let moduleSliderPointerId = null;

function scrollDevelopFromSlider(clientY) {
    if (!developModuleNav || !developModuleSlider || !inspectorControls) return;
    const rect = developModuleNav.getBoundingClientRect();
    const thumbHeight = developModuleSlider.offsetHeight;
    const travel = Math.max(1, rect.height - thumbHeight - 12);
    const progress = Math.min(1, Math.max(0, (clientY - rect.top - 6 - thumbHeight / 2) / travel));
    const maxScroll = Math.max(0, inspectorControls.scrollHeight - inspectorControls.clientHeight);
    inspectorControls.scrollTop = progress * maxScroll;
    requestModuleNavSync();
}

developModuleSlider?.addEventListener('pointerdown', event => {
    moduleSliderPointerId = event.pointerId;
    developModuleSlider.setPointerCapture(event.pointerId);
    developModuleSlider.classList.add('is-dragging');
    scrollDevelopFromSlider(event.clientY);
    event.preventDefault();
});
developModuleSlider?.addEventListener('pointermove', event => {
    if (event.pointerId === moduleSliderPointerId) scrollDevelopFromSlider(event.clientY);
});
developModuleSlider?.addEventListener('pointerup', event => {
    if (event.pointerId !== moduleSliderPointerId) return;
    moduleSliderPointerId = null;
    developModuleSlider.classList.remove('is-dragging');
    developModuleSlider.releasePointerCapture(event.pointerId);
});
developModuleSlider?.addEventListener('pointercancel', event => {
    if (event.pointerId !== moduleSliderPointerId) return;
    moduleSliderPointerId = null;
    developModuleSlider.classList.remove('is-dragging');
});
developModuleSlider?.addEventListener('keydown', event => {
    if (!inspectorControls) return;
    const maxScroll = Math.max(0, inspectorControls.scrollHeight - inspectorControls.clientHeight);
    const steps = { ArrowUp: -48, ArrowDown: 48, PageUp: -inspectorControls.clientHeight * .8, PageDown: inspectorControls.clientHeight * .8 };
    if (event.key in steps) inspectorControls.scrollBy({ top: steps[event.key], behavior: 'smooth' });
    else if (event.key === 'Home') inspectorControls.scrollTo({ top: 0, behavior: 'smooth' });
    else if (event.key === 'End') inspectorControls.scrollTo({ top: maxScroll, behavior: 'smooth' });
    else return;
    event.preventDefault();
});
inspectorControls?.addEventListener('scroll', requestModuleNavSync, { passive: true });
window.addEventListener('resize', requestModuleNavSync);
requestModuleNavSync();

let sponsorLastFocusedElement = null;

function openSponsorModal() {
    sponsorLastFocusedElement = document.activeElement;
    sponsorModal.classList.add('is-open');
    sponsorModal.setAttribute('aria-hidden', 'false');
    requestAnimationFrame(() => btnCloseSponsor.focus());
}

function closeSponsorModal() {
    if (!sponsorModal.classList.contains('is-open')) return;
    sponsorModal.classList.remove('is-open');
    sponsorModal.setAttribute('aria-hidden', 'true');
    if (sponsorLastFocusedElement instanceof HTMLElement) sponsorLastFocusedElement.focus();
}

navSponsor.addEventListener('click', openSponsorModal);
btnCloseSponsor.addEventListener('click', closeSponsorModal);
sponsorModal.addEventListener('click', (event) => {
    if (event.target === sponsorModal) closeSponsorModal();
});
sponsorModalContent.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
        event.preventDefault();
        closeSponsorModal();
    } else if (event.key === 'Tab') {
        event.preventDefault();
        btnCloseSponsor.focus();
    }
});

// History Stack for Undo/Redo
const undoStacks = {};
const redoStacks = {};
let historyRestoreInProgress = false;

function captureEditState() {
    if (!activeId) return null;
    const mode = currentFilmMode;
    return {
        params: {
            film_mode: mode,
            film_polarity: currentFilmPolarity,
            inversion_enabled: currentFilmPolarity === 'positive'
                ? false
                : Boolean(currentInversionEnabled),
            dust_spots: JSON.parse(JSON.stringify(currentDustSpots)),
            d_min: currentDMin.slice(),
            d_max: currentDMax.slice(),
            d_min_offset: currentDMinOffset,
            d_max_offset: currentDMaxOffset,
            positive_preprocess: normalizePositivePreprocess(currentPositivePreprocess),
            exposure: parseFloat(sliders.exposure.el.value),
            gamma: parseFloat(sliders.gamma.el.value),
            contrast: parseFloat(sliders.contrast.el.value),
            saturation: parseFloat(sliders.saturation.el.value),
            temperature: parseFloat(sliders.temperature.el.value),
            tint: parseFloat(sliders.tint.el.value),
            exp_r: parseFloat(sliders.expr.el.value),
            exp_g: parseFloat(sliders.expg.el.value),
            exp_b: parseFloat(sliders.expb.el.value),
            highlights: parseFloat(sliders.highlights.el.value),
            shadows: parseFloat(sliders.shadows.el.value),
            curve_rgb: NexFilmToneCurve.clonePoints(curvePoints.rgb),
            curve_red: NexFilmToneCurve.clonePoints(curvePoints.red),
            curve_green: NexFilmToneCurve.clonePoints(curvePoints.green),
            curve_blue: NexFilmToneCurve.clonePoints(curvePoints.blue),
            sharpening_amount: parseFloat(sliders.sharpeningAmount.el.value),
            sharpening_radius: parseFloat(sliders.sharpeningRadius.el.value),
            sharpening_detail: parseFloat(sliders.sharpeningDetail.el.value),
            sharpening_masking: parseFloat(sliders.sharpeningMasking.el.value),
            texture: parseFloat(sliders.texture.el.value),
            clarity: parseFloat(sliders.clarity.el.value),
            dehaze: parseFloat(sliders.dehaze.el.value),
            lut_path: currentLutPath,
            lut_id: currentLutId,
            lut_opacity: parseFloat(sliders.lutOpacity.el.value),
            lut_domain: currentLutDomain,
            print_paper_tint: parseFloat(sliders.paperBaseTint.el.value),
            print_contrast: parseFloat(sliders.printContrast.el.value),
            working_colorspace: currentWorkingColorspace,
            sprocket_uv: Array.from(currentSprocketUV),
            sprocket_tolerance: currentSprocketTolerance,
            sprocket_feather: currentSprocketFeather,
            sprocket_target_color: currentSprocketTargetColor ? Array.from(currentSprocketTargetColor) : null,
            sprocket_target_color_version: currentSprocketTargetColor ? currentSprocketTargetColorVersion : null
        },
        geom: JSON.parse(JSON.stringify(current_geom)),
        pipeline_state: JSON.parse(JSON.stringify(currentPipelineState)),
        base_density: currentBaseDensity.slice(),
        base_color: currentBaseColor ? { ...currentBaseColor } : null,
        auto_invert_applied: Boolean(autoInvertAppliedActiveImage),
        proxy_has_analyzed_base: Boolean(proxyHasAnalyzedBase),
        keeps_roll_anchor_negative: Boolean(activeFrameKeepsRollAnchorNegative),
        proxy_domain: currentProxyDomain,
    };
}

function historyStatesEqual(a, b) {
    return Boolean(a && b)
        && JSON.stringify(a.params) === JSON.stringify(b.params)
        && JSON.stringify(a.geom) === JSON.stringify(b.geom)
        && JSON.stringify(a.pipeline_state) === JSON.stringify(b.pipeline_state)
        && JSON.stringify(a.base_density) === JSON.stringify(b.base_density)
        && JSON.stringify(a.base_color) === JSON.stringify(b.base_color)
        && a.auto_invert_applied === b.auto_invert_applied
        && a.proxy_has_analyzed_base === b.proxy_has_analyzed_base
        && a.keeps_roll_anchor_negative === b.keeps_roll_anchor_negative
        && a.proxy_domain === b.proxy_domain;
}

function pushHistoryState(stack, state) {
    if (!state || historyStatesEqual(stack[stack.length - 1], state)) return;
    stack.push(state);
    if (stack.length > 50) stack.shift();
}

function pushUndoState() {
    if (!activeId) return;
    if (!undoStacks[activeId]) undoStacks[activeId] = [];
    pushHistoryState(undoStacks[activeId], captureEditState());
    if (!historyRestoreInProgress) redoStacks[activeId] = [];
}

async function restoreEditHistory(direction) {
    if (!activeId || historyRestoreInProgress) return;
    const imageId = activeId;
    const requestToken = currentImageRequestToken;
    const sourceStacks = direction === 'redo' ? redoStacks : undoStacks;
    const targetStacks = direction === 'redo' ? undoStacks : redoStacks;
    const source = sourceStacks[imageId];
    if (!source?.length) return;

    historyRestoreInProgress = true;
    try {
        await flushPendingBackendSync();
        await flushDustCommitQueue();
        if (activeId !== imageId || requestToken !== currentImageRequestToken) return;
        const currentState = captureEditState();
        const previousDustSnapshot = JSON.stringify(currentDustSpots);
        const nextState = source.pop();
        if (!targetStacks[imageId]) targetStacks[imageId] = [];
        pushHistoryState(targetStacks[imageId], currentState);
        const polarityOrInversionChanged =
            currentState?.params?.film_polarity !== nextState.params?.film_polarity
            || currentState?.params?.inversion_enabled !== nextState.params?.inversion_enabled;
        const positivePreprocessChanged =
            JSON.stringify(currentState?.params?.positive_preprocess)
            !== JSON.stringify(nextState.params?.positive_preprocess);
        const requiresPipelineRestore = polarityOrInversionChanged
            || positivePreprocessChanged
            || (Boolean(nextState.pipeline_state)
                && (JSON.stringify(currentState?.pipeline_state) !== JSON.stringify(nextState.pipeline_state)
                || JSON.stringify(currentState?.base_density) !== JSON.stringify(nextState.base_density)
                || JSON.stringify(currentState?.base_color) !== JSON.stringify(nextState.base_color)
                || currentState?.auto_invert_applied !== nextState.auto_invert_applied
                || currentState?.proxy_has_analyzed_base !== nextState.proxy_has_analyzed_base
                || currentState?.keeps_roll_anchor_negative !== nextState.keeps_roll_anchor_negative
                || currentState?.proxy_domain !== nextState.proxy_domain));
        const nextDustSpots = Array.isArray(nextState.params?.dust_spots)
            ? nextState.params.dust_spots
            : [];
        if (previousDustSnapshot !== JSON.stringify(nextDustSpots)) {
            await commitDustSpots(nextDustSpots);
            if (activeId !== imageId || requestToken !== currentImageRequestToken) return;
        }

        updateUIFromParams(nextState.params, nextState.geom);
        current_geom = NexFilmGeometry.normalizeGeometryState(nextState.geom);
        const cachedState = imageStates.get(imageId) || {};
        currentPipelineState = nextState.pipeline_state
            ? JSON.parse(JSON.stringify(nextState.pipeline_state))
            : currentPipelineState;
        currentPipelineContract = currentPipelineState?.contract || currentPipelineContract;
        currentBaseDensity = Array.isArray(nextState.base_density)
            ? nextState.base_density.slice(0, 3).map(value => Number(value) || 0)
            : currentBaseDensity;
        currentBaseColor = nextState.base_color ? { ...nextState.base_color } : null;
        autoInvertAppliedActiveImage = Boolean(nextState.auto_invert_applied);
        currentInversionEnabled = currentFilmPolarity === 'positive'
            ? false
            : Boolean(currentInversionEnabled);
        proxyHasAnalyzedBase = currentFilmPolarity !== 'positive'
            && Boolean(nextState.proxy_has_analyzed_base);
        activeFrameKeepsRollAnchorNegative = Boolean(nextState.keeps_roll_anchor_negative);
        if (currentFilmPolarity === 'positive') {
            activeFrameKeepsRollAnchorNegative = false;
        }
        currentProxyDomain = nextState.proxy_domain ?? currentProxyDomain;
        liveThumbnailById.delete(imageId);
        applyCachedFrameState(imageId, null, {
            filmPolarity: currentFilmPolarity,
            inversionEnabled: currentInversionEnabled,
            baseAnalyzed: proxyHasAnalyzedBase,
            fallbackToEmbedded: true,
        });
        imageStates.set(imageId, {
            ...cachedState,
            params: JSON.parse(JSON.stringify(nextState.params)),
            geom: JSON.parse(JSON.stringify(current_geom)),
            pipeline_state: JSON.parse(JSON.stringify(currentPipelineState)),
            base_density: currentBaseDensity.slice(),
            base_color: currentBaseColor ? { ...currentBaseColor } : null,
        });
        updatePipelineStatus();
        updateAutoInvertAvailability();
        updatePolarityUI();
        updateDustModeAvailability();
        const keepsRollAnchorNegative = activeFrameKeepsRollAnchorNegative;
        let needsProxyReload = false;
        if (keepsRollAnchorNegative) {
            previewCanvas.style.display = 'none';
            const item = findKnownItem(imageId);
            const embedded = item?.embedded_thumbnail_base64 || item?.thumbnail_base64 || '';
            if (embedded) {
                const source = embedded.startsWith('data:')
                    ? embedded
                    : `data:image/jpeg;base64,${embedded}`;
                showThumbnailPlaceholder(
                    await uprightThumbnailSrc(source, item),
                    { rendered: false }
                );
                if (activeId !== imageId || requestToken !== currentImageRequestToken) return;
                updateThumbnailPlaceholderLayout(document.getElementById('thumbnail-placeholder'));
            } else {
                hideThumbnailPlaceholder();
            }
        } else if (!activeProxyIsFull || !proxyPixels) {
            needsProxyReload = true;
        } else {
            revealPreviewCanvasIfReady(imageId, requestToken);
        }
        histogramReadbackReady = false;
        updateCanvasTransform();
        requestRender();
        if (isCropMode) updateCropOverlay();
        await restoreLutForImage(nextState.params, {
            targetId: imageId,
            token: requestToken,
        });
        if (activeId !== imageId || requestToken !== currentImageRequestToken) return;
        const generation = developOperationRevision;
        await persistGeometryQueued(imageId, current_geom, generation);
        if (activeId !== imageId || requestToken !== currentImageRequestToken) return;
        if (requiresPipelineRestore) {
            await invoke('restore_image_edit_state', {
                id: imageId,
                params: nextState.params,
                pipelineState: nextState.pipeline_state,
                baseDensity: nextState.base_density ?? null,
                baseColor: nextState.base_color ?? null,
                generation,
            });
        } else {
            await updateBackendParams(imageId, nextState.params);
        }
        if (activeId !== imageId || requestToken !== currentImageRequestToken) return;
        if (needsProxyReload) {
            await reloadDevelopProxy(current_geom, {
                showLoading: false,
                persistThumbnail: false,
                expectedId: imageId,
                expectedToken: requestToken,
            });
            if (activeId !== imageId || requestToken !== currentImageRequestToken) return;
        } else if (!activeFrameKeepsRollAnchorNegative) {
            if (revealPreviewCanvasIfReady(imageId, requestToken)) {
                histogramReadbackReady = false;
                renderWebGL();
            }
        }
        updatePolarityUI();
        updateDustModeAvailability();
        histogramReadbackReady = false;
        requestRender();
        const restoredPositiveProcessed = currentFilmPolarity === 'positive'
            && positiveFrameHasRenderedAdjustments(nextState.params);
        const shouldSyncThumbnail = (currentFilmPolarity === 'negative' && currentInversionEnabled)
            || restoredPositiveProcessed;
        if (shouldSyncThumbnail) {
            requestThumbnailSync();
        } else {
            const item = findKnownItem(imageId);
            if (item) {
                publishThumbnailUpdate(imageId, item.embedded_thumbnail_base64, { rendered: false });
            }
        }
    } catch (error) {
        console.error(`Failed to persist ${direction} state`, error);
        showToast(`Could not save the ${direction} state: ${error}`, 'error');
    } finally {
        historyRestoreInProgress = false;
    }
}

window.addEventListener('keydown', async (e) => {
    if (e.key === 'Enter') {
        if (isCropMode) {
            e.preventDefault();
            btnCropMode.click();
        }
    } else if ((e.ctrlKey || e.metaKey) && !e.altKey && ['z', 'y'].includes(e.key.toLowerCase())) {
        if (currentView !== 'develop' || hasActiveModalOverlay()) return;
        const target = e.target;
        const isTextEditing = isTextEditingElement(target);
        if (isTextEditing) return;
        e.preventDefault();
        const isRedo = e.key.toLowerCase() === 'y' || e.shiftKey;
        await restoreEditHistory(isRedo ? 'redo' : 'undo');
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        if (hasActiveModalOverlay()
            || e.target?.isContentEditable
            || e.target?.tagName === 'INPUT'
            || e.target?.tagName === 'TEXTAREA'
            || e.target?.tagName === 'SELECT') return;
        
        const container = document.getElementById('filmstrip-container');
        if (!container || container.offsetParent === null) return; // Only if filmstrip is visible
        
        const items = Array.from(container.querySelectorAll('.film-item'));
        if (items.length === 0) return;
        
        let currentIndex = items.findIndex(item => item.classList.contains('active'));
        if (currentIndex === -1) currentIndex = 0;
        
        let newIndex = currentIndex;
        if (e.key === 'ArrowLeft' && currentIndex > 0) newIndex--;
        else if (e.key === 'ArrowRight' && currentIndex < items.length - 1) newIndex++;
        
        if (newIndex !== currentIndex) {
            e.preventDefault();
            items[newIndex].click();
            items[newIndex].scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
        }
    }
});

document.getElementById('btn-delete-rolls').addEventListener('click', () => {
    if (currentView !== 'history' || historyRollViewId) return;
    isDeleteMode = !isDeleteMode;
    if (!isDeleteMode) selectedRollIds.clear();
    updateRollDeletionUI();
    void renderLibraryAndFilmstrip();
});

document.getElementById('btn-confirm-delete').addEventListener('click', async () => {
    if (selectedRollIds.size === 0) return;
    await requestRollDeletion(Array.from(selectedRollIds));
});

document.getElementById('btn-cancel-delete').addEventListener('click', () => {
    isDeleteMode = false;
    selectedRollIds.clear();
    updateRollDeletionUI();
    void renderLibraryAndFilmstrip();
});

async function requestRollDeletion(rollIds) {
    if (importInProgress) {
        showToast('Wait for the current import to finish before removing a roll.', 'error');
        return;
    }
    const uniqueRollIds = [...new Set((rollIds || []).filter(Boolean))];
    if (uniqueRollIds.length === 0) return;
    const choice = await showDeleteRollDialog(uniqueRollIds.length);
    if (!choice) return;

    try {
        const currentWorkingRollId = getDevelopRollId();
        const result = await invoke('delete_rolls', {
            rollIds: uniqueRollIds,
            deleteSourceFiles: choice === 'files'
        });
        forgetRollItems(uniqueRollIds);
        for (const rollId of uniqueRollIds) {
            for (const key of rollPreviewCache.keys()) {
                if (key.startsWith(`${rollId}:`)) rollPreviewCache.delete(key);
            }
        }
        selectedRollIds.clear();
        isDeleteMode = false;
        updateRollDeletionUI();
        const deletedHistoryRoll = uniqueRollIds.includes(historyRollViewId);
        if (uniqueRollIds.includes(currentWorkingRollId)) {
            resetWorkingLibrary();
        }
        if (deletedHistoryRoll) setHistoryRollDetail(null);
        allRolls = await invoke('get_rolls');
        await updateFilterSidebar();
        await renderLibraryAndFilmstrip();

        let message = `${uniqueRollIds.length} roll(s) removed from NexFilm`;
        if (choice === 'files') {
            message += `; ${i18nText('delete.sourceFilesMoved', { count: result.deleted_source_files || 0 })}`;
            if (result.protected_source_files) message += `, ${result.protected_source_files} shared file(s) kept`;
            if (result.failed_source_files?.length) {
                showToast(`${message}. ${result.failed_source_files.length} source file(s) could not be moved to the Recycle Bin.`, 'error');
                return;
            }
        }
        showToast(message, 'success');
    } catch (error) {
        showToast(`Could not remove the roll: ${error}`, 'error');
    }
}

async function requestImageDeletion(ids) {
    if (importInProgress) {
        showToast('Wait for the current import to finish before deleting photos.', 'error');
        return;
    }
    const targets = getImageDeletionTargets(ids);
    if (targets.length === 0) return;
    const choice = await showDeleteImagesDialog(targets.length);
    if (!choice) return;

    const removedIdentities = new Set(targets.map(target => target.id));
    const activeItem = activeId ? findKnownItem(activeId) : null;
    const activeTargeted = !!activeItem && removedIdentities.has(activeItem.id);
    const filmstripIds = Array.from(filmstripContainer.querySelectorAll('.film-item[data-id]'))
        .map(element => element.dataset.id);
    const activeIndex = filmstripIds.indexOf(activeId);
    const remainingFilmstripIds = filmstripIds.filter(id => {
        const item = findKnownItem(id);
        return item && !removedIdentities.has(item.id);
    });
    const nextId = activeTargeted
        ? remainingFilmstripIds[Math.min(Math.max(activeIndex, 0), remainingFilmstripIds.length - 1)] || null
        : null;

    try {
        if (activeTargeted) {
            await flushPendingBackendSync();
            await flushPendingThumbnail();
            currentImageRequestToken++;
            pendingSelectId = null;
            if (thumbnailSyncTimeout) {
                clearTimeout(thumbnailSyncTimeout);
                thumbnailSyncTimeout = null;
            }
            if (thumbnailCaptureRAF) {
                cancelAnimationFrame(thumbnailCaptureRAF);
                thumbnailCaptureRAF = null;
            }
        }

        const result = await invoke('delete_images', {
            images: targets.map(({ id, roll_id, file_path }) => ({ frame_id: id, roll_id, file_path })),
            deleteSourceFiles: choice === 'files'
        });
        const removedIds = forgetImageItems(targets);
        for (const target of targets) {
            for (const key of rollPreviewCache.keys()) {
                if (key.startsWith(`${target.roll_id}:`)) rollPreviewCache.delete(key);
            }
        }

        if (activeTargeted) {
            activeId = null;
            pendingSelectId = null; // force re-select
            activeProxyIsFull = false;
            hasProcessedActiveImage = false;
            proxyPixels = null;
            currentNegativeUnmix = IDENTITY_MAT3;
            currentHasNegativeUnmix = false;
            currentUnmixMidtoneGamma = IDENTITY_VEC3;
            proxyWidth = 0;
            proxyHeight = 0;
            if (removedIds.has(missingFileId)) missingFileId = null;
            document.getElementById('missing-file-ui').classList.add('hidden');
            document.getElementById('missing-file-ui').classList.remove('flex');
            hideThumbnailPlaceholder();
            previewCanvas.style.display = 'none';
            disableUI();
        }

        allRolls = await invoke('get_rolls');
        if (historyRollViewId && !allRolls.some(roll => roll.roll_id === historyRollViewId)) {
            setHistoryRollDetail(null);
        }
        if (currentRollViewId && !allRolls.some(roll => roll.roll_id === currentRollViewId)) {
            currentRollViewId = null;
            isRollEditing = false;
            currentImportSessionPaths = null;
        }
        updateRollDeletionUI();
        await updateFilterSidebar();
        await renderLibraryAndFilmstrip();
        if (activeTargeted && nextId && findKnownItem(nextId)) {
            selectedLibraryIds.clear();
            selectedLibraryIds.add(nextId);
            await selectImage(nextId);
        }
        updateLibrarySelectionUI();
        btnDeleteDevelopImage.disabled = importInProgress || getImageDeletionTargets([activeId]).length === 0;

        let message = `${result.removed_images || targets.length} photo(s) removed from NexFilm`;
        if (choice === 'files') {
            message += `; ${i18nText('delete.sourceFilesMoved', { count: result.deleted_source_files || 0 })}`;
            if (result.protected_source_files) message += `, ${result.protected_source_files} shared file(s) kept`;
            if (result.failed_source_files?.length) {
                showToast(`${message}. ${result.failed_source_files.length} source file(s) could not be moved to the Recycle Bin.`, 'error');
                return;
            }
        }
        showToast(message, 'success');
    } catch (error) {
        btnDeleteDevelopImage.disabled = importInProgress || getImageDeletionTargets([activeId]).length === 0;
        showToast(`Could not delete the selected photo(s): ${error}`, 'error');
    }
}

btnDeleteLibraryImages.addEventListener('click', () => requestImageDeletion(selectedLibraryIds));
btnDeleteDevelopImage.addEventListener('click', () => requestImageDeletion([activeId]));
btnDeleteRollImages.addEventListener('click', () => requestImageDeletion(selectedLibraryIds));

const NEXFILM_DIAGNOSTIC_VERSION = 'NexFilm v1.2.1';
const DIAGNOSTIC_STAGES = new Set([
    'import', 'prepare_proxy', 'load_proxy', 'auto_invert', 'auto_area',
    'export', 'pipeline_warning',
]);

function diagnosticErrorText(error) {
    if (error instanceof Error) {
        return error.message || String(error);
    }
    if (typeof error === 'string') return error;
    if (error?.message) return String(error.message);
    try {
        return JSON.stringify(error);
    } catch {
        return String(error ?? '');
    }
}

function diagnosticFileName(path) {
    const normalized = String(path || '').replace(/\\/g, '/');
    return normalized.split('/').filter(Boolean).pop() || normalized || 'unknown';
}

function diagnosticFileNames(paths) {
    const list = Array.isArray(paths) ? paths : (paths ? [paths] : []);
    const names = list.map(diagnosticFileName).filter(Boolean);
    return names.length ? names.join(', ') : 'unknown';
}

function importDiagnostic(paths, error) {
    return {
        stage: 'import',
        file: diagnosticFileNames(paths),
        contract: 'import',
        domain: {},
        fallbacks: [],
        error: diagnosticErrorText(error),
    };
}

function diagnosticDomainText(domain = {}) {
    const field = value => String(value || 'unknown');
    return `${field(domain.primaries)}/${field(domain.transfer)}/${field(domain.source)}/${field(domain.confidence)} (${String(domain.detail || '')})`;
}

function buildDiagnosticText(diagnostic = {}) {
    const stage = DIAGNOSTIC_STAGES.has(diagnostic.stage) ? diagnostic.stage : 'pipeline_warning';
    const contract = diagnostic.contract || currentPipelineState?.contract || 'unknown';
    const domain = diagnostic.domain || currentPipelineState?.processing_report?.input_domain || {};
    const fallbacks = (Array.isArray(diagnostic.fallbacks) ? diagnostic.fallbacks : [])
        .map(reason => String(reason))
        .filter(Boolean);
    return [
        `${NEXFILM_DIAGNOSTIC_VERSION} | stage=${stage}`,
        `file=${diagnosticFileName(diagnostic.file)}`,
        `contract=${contract} | domain=${diagnosticDomainText(domain)}`,
        `fallbacks=${fallbacks.join(', ')}`,
        `error=${String(diagnostic.error ?? '')}`,
    ].join('\n');
}

function pipelineDiagnostic(stage, error, targetId = activeId, state = currentPipelineState) {
    const report = state?.processing_report || {};
    const item = targetId ? findKnownItem(targetId) : null;
    return {
        stage,
        file: item?.file_path || '',
        contract: state?.contract || currentPipelineState?.contract || 'unknown',
        domain: report.input_domain || {},
        fallbacks: Array.isArray(report.fallback_reasons) ? report.fallback_reasons : [],
        error: diagnosticErrorText(error),
    };
}

function isNonReportablePipelineError(error) {
    const text = diagnosticErrorText(error);
    return text.includes('STALE_DEVELOPMENT_OPERATION') || text.includes('FILE_MISSING');
}

function showPipelineFailure(messageKey, error, targetId, stage) {
    const detail = diagnosticErrorText(error);
    showToast(i18nText(messageKey, { error: detail }), 'error', {
        diagnostic: pipelineDiagnostic(stage, detail, targetId),
    });
}

async function writeClipboardText(text) {
    if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return;
    }
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const copied = document.execCommand('copy');
    textarea.remove();
    if (!copied) throw new Error('Clipboard is unavailable.');
}

function showToast(message, type = "error", options = {}) {
    message = i18n?.translateLegacy(message) ?? message;
    const diagnostic = options?.diagnostic || null;
    const diagnosticText = (diagnostic || type === 'error')
        ? buildDiagnosticText(diagnostic || {
            stage: 'pipeline_warning',
            error: diagnosticErrorText(message),
        })
        : null;
    const dismissDelay = diagnosticText ? 12000 : 5000;
    const toast = document.createElement('div');
    toast.className = 'diagnostic-toast flex max-w-md gap-3 rounded px-4 py-3 shadow-lg transform transition-all duration-300 translate-x-full';
    toast.dataset.tone = type;
    const icon = document.createElement('span');
    icon.className = 'h-5 w-5 shrink-0';
    icon.innerHTML = type === 'error'
        ? '<svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>'
        : '<svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>';
    const body = document.createElement('div');
    body.className = 'diagnostic-toast-body min-w-0 flex-1';
    const text = document.createElement('div');
    text.className = 'diagnostic-toast-message font-medium tracking-wide';
    text.textContent = String(message ?? '');
    body.appendChild(text);
    if (diagnosticText) {
        const actions = document.createElement('div');
        actions.className = 'diagnostic-toast-actions';
        const copyButton = document.createElement('button');
        copyButton.type = 'button';
        copyButton.className = 'diagnostic-toast-action';
        copyButton.textContent = i18nText('diagnostics.copy');
        copyButton.addEventListener('click', async event => {
            event.stopPropagation();
            try {
                await writeClipboardText(diagnosticText);
                copyButton.textContent = i18nText('diagnostics.copied');
                setTimeout(() => {
                    if (copyButton.isConnected) copyButton.textContent = i18nText('diagnostics.copy');
                }, 1500);
            } catch (error) {
                console.error('Could not copy diagnostic details', error);
                copyButton.textContent = i18nText('diagnostics.copyFailed');
            }
        });
        actions.appendChild(copyButton);
        body.appendChild(actions);
    }
    const closeButton = document.createElement('button');
    closeButton.type = 'button';
    closeButton.className = 'diagnostic-toast-close shrink-0 text-xs leading-none';
    closeButton.setAttribute('aria-label', i18nText('diagnostics.close'));
    closeButton.textContent = '×';
    toast.append(icon, body, closeButton);
    toastContainer.appendChild(toast);
    requestAnimationFrame(() => toast.classList.remove('translate-x-full'));
    let autoDismissTimer = null;
    let removalTimer = null;
    const dismiss = () => {
        if (autoDismissTimer !== null) clearTimeout(autoDismissTimer);
        if (removalTimer !== null) clearTimeout(removalTimer);
        removalTimer = setTimeout(() => {
            if (toast.parentNode) toast.parentNode.removeChild(toast);
        }, 300);
        toast.classList.add('translate-x-full', 'opacity-0');
    };
    closeButton.addEventListener('click', dismiss);
    autoDismissTimer = setTimeout(dismiss, dismissDelay);
}

function updateSliderTrack(el) {
    const min = parseFloat(el.min);
    const max = parseFloat(el.max);
    const val = parseFloat(el.value);
    const percent = ((val - min) / (max - min)) * 100;
    el.style.setProperty('--val', `${percent}%`);
}

let thumbnailSyncTimeout = null;
let thumbnailCaptureRAF = null;
let thumbnailCaptureTimeout = null;
let lastThumbnailCaptureAt = 0;
let thumbnailPersistTimeout = null;
let pendingThumbnailPersist = null;
let dustThumbnailRefreshTimer = null;

function captureActiveCanvasThumbnail() {
    if (!webGLContextAvailable()
        || !activeId
        || !previewCanvas
        || !activeProxyIsFull
        || (!proxyHasAnalyzedBase && currentFilmPolarity !== 'positive')) {
        return false;
    }
    const persistId = activeId;
    const generation = developOperationRevision;
    try {
        const maxEdge = 640;
        // The stored render always carries the finished framing. Crop and
        // film-area editing deliberately draw a wider frame, and capturing that
        // one would leave the library, the placeholder layout, and the export
        // disagreeing about which pixels the crop selects.
        const oriented = NexFilmGeometry.getOrientedDimensions(proxyWidth, proxyHeight, current_geom);
        const crop = current_geom.crop_rect;
        const framedWidth = Math.max(1, Math.round(oriented.width * crop.width));
        const framedHeight = Math.max(1, Math.round(oriented.height * crop.height));
        const scale = Math.min(1, maxEdge / Math.max(framedWidth, framedHeight));
        const width = Math.max(1, Math.round(framedWidth * scale));
        const height = Math.max(1, Math.round(framedHeight * scale));
        if (!ensureThumbnailCaptureTarget(width, height)) return false;

        const previousFramebuffer = gl.getParameter(gl.FRAMEBUFFER_BINDING);
        const previousViewport = gl.getParameter(gl.VIEWPORT);
        let captureError;
        try {
            gl.getError();
            // The stored thumbnail is the finished frame, so it runs the same
            // pass chain as the canvas minus the clipping preview.
            renderDevelopFrame(
                'thumbnail',
                thumbnailFbo,
                width,
                height,
                crop,
                0,
                0,
                framedWidth,
                framedHeight
            );
            gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, thumbnailReadback);
            captureError = gl.getError();
        } finally {
            if (gl && !gl.isContextLost() && previousViewport) {
                gl.bindFramebuffer(gl.FRAMEBUFFER, previousFramebuffer);
                gl.viewport(
                    previousViewport[0],
                    previousViewport[1],
                    previousViewport[2],
                    previousViewport[3]
                );
            }
        }
        if (captureError !== gl.NO_ERROR || !thumbnailPixelsAreUsable(thumbnailReadback)) {
            console.debug('Discarded an invalid thumbnail framebuffer readback', captureError);
            return false;
        }
        if (persistId !== activeId || generation !== developOperationRevision) return false;

        const rowBytes = width * 4;
        for (let y = 0; y < height; y++) {
            const sourceStart = y * rowBytes;
            const targetStart = (height - 1 - y) * rowBytes;
            thumbnailDisplayPixels.set(
                thumbnailReadback.subarray(sourceStart, sourceStart + rowBytes),
                targetStart
            );
        }

        const thumbCanvas = document.createElement('canvas');
        thumbCanvas.width = width;
        thumbCanvas.height = height;
        const ctx = thumbCanvas.getContext('2d', { alpha: false });
        ctx.putImageData(new ImageData(thumbnailDisplayPixels, width, height), 0, 0);
        const dataUrl = thumbCanvas.toDataURL('image/jpeg', 0.72);
        publishThumbnailUpdate(persistId, dataUrl, { rendered: true });
        pendingThumbnailPersist = {
            id: persistId,
            thumbnail: dataUrl.startsWith('data:') ? dataUrl.split(',')[1] : dataUrl,
            generation,
        };
        if (thumbnailPersistTimeout) clearTimeout(thumbnailPersistTimeout);
        thumbnailPersistTimeout = setTimeout(() => {
            thumbnailPersistTimeout = null;
            void flushPendingThumbnail().catch(error => {
                if (!String(error).includes('STALE_DEVELOPMENT_OPERATION')) {
                    console.error('Background thumbnail save failed', error);
                }
            });
        }, 1000);
        return true;
    } catch (e) {
        console.error('thumbnail canvas capture failed', e);
        return false;
    }
}

async function flushPendingThumbnail() {
    if (thumbnailPersistTimeout) {
        clearTimeout(thumbnailPersistTimeout);
        thumbnailPersistTimeout = null;
    }
    const pending = pendingThumbnailPersist;
    pendingThumbnailPersist = null;
    if (pending) {
        try {
            await invoke('set_thumbnail_data', pending);
        } catch (error) {
            if (!String(error).includes('STALE_DEVELOPMENT_OPERATION') && !pendingThumbnailPersist) {
                pendingThumbnailPersist = pending;
            }
            throw error;
        }
    }
}

function scheduleInstantThumbnailUpdate({ immediate = false } = {}) {
    if (!activeId || !activeProxyIsFull) return;
    const now = performance.now();
    const remaining = 250 - (now - lastThumbnailCaptureAt);
    if (remaining > 0) {
        if (thumbnailCaptureTimeout !== null) clearTimeout(thumbnailCaptureTimeout);
        const targetId = activeId;
        const generation = developOperationRevision;
        thumbnailCaptureTimeout = setTimeout(() => {
            thumbnailCaptureTimeout = null;
            if (targetId === activeId && generation === developOperationRevision) {
                scheduleInstantThumbnailUpdate({ immediate: true });
            }
        }, Math.ceil(remaining));
        return;
    }
    if (thumbnailCaptureRAF) return;
    if (immediate) {
        if (captureActiveCanvasThumbnail()) lastThumbnailCaptureAt = performance.now();
        return;
    }
    thumbnailCaptureRAF = requestAnimationFrame(() => {
        thumbnailCaptureRAF = null;
        if (captureActiveCanvasThumbnail()) lastThumbnailCaptureAt = performance.now();
    });
}

function flushActiveThumbnailCapture() {
    if (thumbnailCaptureTimeout !== null) {
        clearTimeout(thumbnailCaptureTimeout);
        thumbnailCaptureTimeout = null;
    }
    if (thumbnailCaptureRAF !== null) {
        cancelAnimationFrame(thumbnailCaptureRAF);
        thumbnailCaptureRAF = null;
    }
    if (captureActiveCanvasThumbnail()) lastThumbnailCaptureAt = performance.now();
}

function requestThumbnailSync() {
    scheduleInstantThumbnailUpdate();
    if (activeProxyIsFull) return;
    if (thumbnailSyncTimeout) clearTimeout(thumbnailSyncTimeout);
    const targetId = activeId;
    const generation = developOperationRevision;
    thumbnailSyncTimeout = setTimeout(async () => {
        thumbnailSyncTimeout = null;
        if (!targetId || targetId !== activeId || generation !== developOperationRevision) return;
        try {
            await invoke('sync_thumbnail_buffer', { id: targetId, generation });
            if (targetId !== activeId || generation !== developOperationRevision) return;
            if (importInProgress) {
                const refreshed = await invoke('get_filmstrip');
                if (targetId !== activeId || generation !== developOperationRevision) return;
                const refreshedItem = refreshed.find(item => item.id === targetId);
                if (refreshedItem) upsertLibraryItem(refreshedItem);
                const item = findKnownItem(targetId);
                if (item && item.thumbnail_base64 !== "FILE_MISSING") {
                    document.querySelectorAll(`img[data-img-id="${targetId}"]`).forEach(img => {
                        setImageElementThumbnail(img, item.thumbnail_base64, item);
                    });
                }
                return;
            }
            allLibraryItems = await invoke('get_filmstrip');
            rememberItems(allLibraryItems);
            const item = findKnownItem(targetId);
            if (item && item.thumbnail_base64 !== "FILE_MISSING") {
                document.querySelectorAll(`img[data-img-id="${targetId}"]`).forEach(img => {
                    setImageElementThumbnail(img, item.thumbnail_base64, item);
                });
            }
        } catch(e) {
            if (!String(e).includes('STALE_DEVELOPMENT_OPERATION')) console.error(e);
        }
    }, 300);
}

function saveCurrentState() {
    if (!activeId) return null;
    const mode = currentFilmMode;
    const params = {
        film_mode: mode,
        film_polarity: currentFilmPolarity,
        inversion_enabled: currentFilmPolarity === 'positive'
            ? false
            : Boolean(currentInversionEnabled),
        dust_spots: JSON.parse(JSON.stringify(currentDustSpots)),
        d_min: currentDMin.slice(),
        d_max: currentDMax.slice(),
        d_min_offset: currentDMinOffset,
        d_max_offset: currentDMaxOffset,
        positive_preprocess: normalizePositivePreprocess(currentPositivePreprocess),
        exposure: parseFloat(sliders.exposure.el.value),
        gamma: parseFloat(sliders.gamma.el.value),
        contrast: parseFloat(sliders.contrast.el.value),
        saturation: parseFloat(sliders.saturation.el.value),
        temperature: parseFloat(sliders.temperature.el.value),
        tint: parseFloat(sliders.tint.el.value),
        exp_r: parseFloat(sliders.expr.el.value),
        exp_g: parseFloat(sliders.expg.el.value),
        exp_b: parseFloat(sliders.expb.el.value),
        highlights: parseFloat(sliders.highlights.el.value),
        shadows: parseFloat(sliders.shadows.el.value),
        curve_rgb: NexFilmToneCurve.clonePoints(curvePoints.rgb),
        curve_red: NexFilmToneCurve.clonePoints(curvePoints.red),
        curve_green: NexFilmToneCurve.clonePoints(curvePoints.green),
        curve_blue: NexFilmToneCurve.clonePoints(curvePoints.blue),
        sharpening_amount: parseFloat(sliders.sharpeningAmount.el.value),
        sharpening_radius: parseFloat(sliders.sharpeningRadius.el.value),
        sharpening_detail: parseFloat(sliders.sharpeningDetail.el.value),
        sharpening_masking: parseFloat(sliders.sharpeningMasking.el.value),
        texture: parseFloat(sliders.texture.el.value),
        clarity: parseFloat(sliders.clarity.el.value),
        dehaze: parseFloat(sliders.dehaze.el.value),
        lut_path: currentLutPath,
        lut_id: currentLutId,
        lut_opacity: parseFloat(sliders.lutOpacity.el.value),
        lut_domain: currentLutDomain,
        print_paper_tint: parseFloat(sliders.paperBaseTint.el.value),
        print_contrast: parseFloat(sliders.printContrast.el.value),
        working_colorspace: currentWorkingColorspace,
        sprocket_uv: Array.from(currentSprocketUV),
        sprocket_tolerance: currentSprocketTolerance,
        sprocket_feather: currentSprocketFeather,
        sprocket_target_color: currentSprocketTargetColor ? Array.from(currentSprocketTargetColor) : null,
        sprocket_target_color_version: currentSprocketTargetColor ? currentSprocketTargetColorVersion : null
    };
    imageStates.set(activeId, {
        params,
        geom: JSON.parse(JSON.stringify(current_geom)),
        pipeline_state: JSON.parse(JSON.stringify(currentPipelineState)),
    });
    return params;
}

async function updateBackendParams(
    targetId = activeId,
    paramsSnapshot = null,
    generation = developOperationRevision,
) {
    // DOM event listeners pass an Event as their first argument. Keep the IPC
    // contract strict even if this helper is accidentally used as a callback.
    if (typeof targetId !== 'string') targetId = activeId;
    const params = paramsSnapshot || saveCurrentState();
    if (params && targetId) {
        const item = findKnownItem(targetId);
        const rollId = item?.roll_id || 'LOOSE_DEFAULT';
        try {
            await invoke('update_tuning_parameters', {
                id: targetId,
                params,
                rollId,
                generation,
            });
        } catch (error) {
            imageStates.delete(targetId);
            throw error;
        }
        // Note: caller (scheduleBackendSync) handles requestThumbnailSync after this completes
    }
}

// ==========================================
// DUST & SCRATCH
// ==========================================
let dustCommitInFlight = null;
let pendingDustCommit = null;
let dustCommitDrainPromise = null;
let dustCommitRevision = 0;
let dustActiveGesture = null;
let settleDustActiveGesture = null;
const dustActiveGestureCompletions = new Map();
let dustGestureRevision = 0;
let dustGestureOrderTail = Promise.resolve();
const pendingDustGestureOrders = new Set();

function refreshDustActiveGesture() {
    const pending = Array.from(dustActiveGestureCompletions.keys());
    dustActiveGesture = pending.length
        ? Promise.all(pending).then(() => null)
        : null;
}

function settleAllDustActiveGestures() {
    for (const settle of Array.from(dustActiveGestureCompletions.values())) settle();
    settleDustActiveGesture = null;
    for (const order of Array.from(pendingDustGestureOrders)) order.release();
}

function beginDustGestureCompletion() {
    let resolve;
    const promise = new Promise(done => { resolve = done; });
    const settle = () => {
        if (!dustActiveGestureCompletions.has(promise)) return;
        dustActiveGestureCompletions.delete(promise);
        if (settleDustActiveGesture === settle) settleDustActiveGesture = null;
        refreshDustActiveGesture();
        resolve();
    };
    dustActiveGestureCompletions.set(promise, settle);
    settleDustActiveGesture = settle;
    refreshDustActiveGesture();
    return settle;
}

function reserveDustGestureOrder() {
    const previous = dustGestureOrderTail;
    let release;
    const completion = new Promise(resolve => { release = resolve; });
    dustGestureOrderTail = completion;
    const order = {
        previous,
        release: () => {
            pendingDustGestureOrders.delete(order);
            if (release) {
                const done = release;
                release = null;
                done();
            }
        },
    };
    pendingDustGestureOrders.add(order);
    return order;
}

function cloneDustSpots(spots = currentDustSpots) {
    return JSON.parse(JSON.stringify(Array.isArray(spots) ? spots : []));
}

function dustSpotId() {
    if (globalThis.crypto?.randomUUID) return `dust-${crypto.randomUUID()}`;
    return `dust-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function dustRadiusNormalized() {
    // A fixed logical reference keeps the same size at 100%, 400% and 1000%
    // even when zooming replaces the 2560 px proxy with a larger decode.
    return (Math.max(1, dustSizePx) * 0.5) / DUST_REFERENCE_SHORT_EDGE;
}

function refreshDustAccentColor() {
    const accent = getComputedStyle(document.documentElement)
        .getPropertyValue('--accent')
        .trim();
    dustAccentColor = accent || '#4893dd';
}

function refreshDustViewportMapping() {
    const viewportRect = previewViewport?.getBoundingClientRect();
    const wrapperRect = canvasWrapper?.getBoundingClientRect();
    dustViewportMapping = viewportRect
        && wrapperRect
        && viewportRect.width > 0
        && viewportRect.height > 0
        && wrapperRect.width > 0
        && wrapperRect.height > 0
        ? {
            left: wrapperRect.left,
            top: wrapperRect.top,
            width: wrapperRect.width,
            height: wrapperRect.height,
            originX: wrapperRect.left - viewportRect.left,
            originY: wrapperRect.top - viewportRect.top,
            // Cache the display frame with the rects: currentDisplayFrame()
            // reads computed padding, and calling it once per stroke vertex made
            // a 100-point scratch do 100 layout reads per animation frame.
            frame: currentDisplayFrame(),
        }
        : null;
    return dustViewportMapping;
}

function dustViewportMetrics() {
    return dustViewportMapping || refreshDustViewportMapping();
}

function scheduleDustOverlayDraw() {
    if (dustOverlayDrawFrame) return;
    dustOverlayDrawFrame = requestAnimationFrame(() => {
        dustOverlayDrawFrame = 0;
        drawDustOverlay();
    });
}

function dustGeometryHasNoWarp() {
    const geometry = current_geom || {};
    return Math.abs(Number(geometry.lens_distortion) || 0) < 1e-9
        && Math.abs(Number(geometry.perspective_vertical) || 0) < 1e-9
        && Math.abs(Number(geometry.perspective_horizontal) || 0) < 1e-9
        && Math.abs(Number(geometry.perspective_aspect) || 0) < 1e-9
        && Math.abs((Number(geometry.perspective_scale) || 1) - 1) < 1e-9;
}

function distanceToSegment(point, start, end) {
    const dx = end[0] - start[0];
    const dy = end[1] - start[1];
    const lengthSquared = dx * dx + dy * dy;
    const t = lengthSquared <= 1e-9
        ? 0
        : Math.max(0, Math.min(1,
            ((point[0] - start[0]) * dx + (point[1] - start[1]) * dy) / lengthSquared
        ));
    return Math.hypot(
        point[0] - (start[0] + dx * t),
        point[1] - (start[1] + dy * t)
    );
}

function simplifyDustPolyline(points, tolerancePixels) {
    if (!Array.isArray(points) || points.length <= 2) return (points || []).slice();
    const tolerance = Math.max(0.35, Number(tolerancePixels) || 0);
    const scaled = points.map(point => [
        point[0] * Math.max(1, proxyWidth),
        point[1] * Math.max(1, proxyHeight),
    ]);
    const keep = new Uint8Array(points.length);
    keep[0] = 1;
    keep[points.length - 1] = 1;
    const stack = [[0, points.length - 1]];
    while (stack.length) {
        const [start, end] = stack.pop();
        let maximum = 0;
        let split = -1;
        for (let index = start + 1; index < end; index++) {
            const distance = distanceToSegment(scaled[index], scaled[start], scaled[end]);
            if (distance > maximum) {
                maximum = distance;
                split = index;
            }
        }
        if (split > start && maximum > tolerance) {
            keep[split] = 1;
            stack.push([start, split], [split, end]);
        }
    }
    return points.filter((_, index) => keep[index]);
}

function dustSourceUvToCanvasPoint(sourceUv) {
    if (!Array.isArray(sourceUv) || sourceUv.length < 2 || proxyWidth < 1 || proxyHeight < 1) {
        return null;
    }
    const mapping = dustViewportMetrics();
    if (!mapping) return null;
    const oriented = NexFilmGeometry.mapSourcePointToOriented(
        sourceUv,
        proxyWidth,
        proxyHeight,
        current_geom
    );
    const noWarp = dustGeometryHasNoWarp();
    const lensInput = noWarp
        ? oriented
        : NexFilmGeometry.inverseLensDistortionPoint(oriented, current_geom);
    if (!lensInput) return null;
    const perspectiveInput = noWarp
        ? lensInput
        : NexFilmGeometry.inversePerspectivePoint(lensInput, current_geom);
    if (!perspectiveInput) return null;
    const displayUv = NexFilmGeometry.orientedPointToDisplay(
        perspectiveInput,
        mapping.frame
    );
    return [
        mapping.originX + displayUv[0] * mapping.width,
        mapping.originY + displayUv[1] * mapping.height,
    ];
}

function dustDisplayUvToSourceUv(displayUv) {
    if (proxyWidth < 1 || proxyHeight < 1) return null;
    const mapping = dustViewportMapping || refreshDustViewportMapping();
    if (!mapping) return null;
    const orientedUv = NexFilmGeometry.displayPointToOriented(displayUv, mapping.frame);
    const noWarp = dustGeometryHasNoWarp();
    const perspectiveUv = noWarp
        ? orientedUv
        : NexFilmGeometry.mapPerspectivePoint(orientedUv, current_geom);
    const lensUv = noWarp
        ? perspectiveUv
        : (perspectiveUv
            ? NexFilmGeometry.mapLensDistortionPoint(perspectiveUv, current_geom)
            : null);
    return lensUv
        ? NexFilmGeometry.mapOrientedPointToSource(
            lensUv,
            proxyWidth,
            proxyHeight,
            current_geom
        )
        : null;
}

function dustEventDisplayUv(event) {
    const mapping = refreshDustViewportMapping();
    if (!mapping) return null;
    const u = (event.clientX - mapping.left) / mapping.width;
    const v = (event.clientY - mapping.top) / mapping.height;
    return u >= 0 && u <= 1 && v >= 0 && v <= 1 ? [u, v] : null;
}

function dustEventSourceUv(event) {
    const displayUv = dustEventDisplayUv(event);
    if (!displayUv) return null;
    const sourceUv = dustDisplayUvToSourceUv(displayUv);
    return sourceUv
        && sourceUv.every(value => Number.isFinite(value) && value >= 0 && value <= 1)
        ? sourceUv
        : null;
}

function dustSpotRadiusCanvas(spot) {
    const center = spot.points?.[0];
    if (!center) return null;
    const shortEdge = Math.max(1, Math.min(proxyWidth, proxyHeight));
    const scale = Math.max(0.0005, Number(spot.radius) || 0) * shortEdge;
    const horizontal = dustSourceUvToCanvasPoint([
        center[0] + scale / Math.max(1, proxyWidth),
        center[1],
    ]);
    const vertical = dustSourceUvToCanvasPoint([
        center[0],
        center[1] + scale / Math.max(1, proxyHeight),
    ]);
    return { center, horizontal, vertical };
}

function dustSpotCanvasRadius(spot) {
    const ring = dustSpotRadiusCanvas(spot);
    if (!ring?.horizontal || !ring?.vertical) return 0;
    const center = dustSourceUvToCanvasPoint(ring.center);
    if (!center) return 0;
    const horizontal = Math.hypot(
        ring.horizontal[0] - center[0],
        ring.horizontal[1] - center[1]
    );
    const vertical = Math.hypot(
        ring.vertical[0] - center[0],
        ring.vertical[1] - center[1]
    );
    return Math.max(1, (horizontal + vertical) * 0.5);
}

function drawDustSourceCrosshair(sourceUv, alpha = 0.72) {
    const point = dustSourceUvToCanvasPoint(sourceUv);
    if (!point || !dustOverlayCtx) return;
    const ctx = dustOverlayCtx;
    ctx.strokeStyle = `rgba(255,255,255,${alpha})`;
    ctx.lineWidth = 1;
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(point[0] - 5, point[1]);
    ctx.lineTo(point[0] + 5, point[1]);
    ctx.moveTo(point[0], point[1] - 5);
    ctx.lineTo(point[0], point[1] + 5);
    ctx.stroke();
}

function drawDustEllipse(center, horizontal, vertical, feather = 0) {
    if (!center || !horizontal || !vertical || !dustOverlayCtx) return;
    const mapped = dustSourceUvToCanvasPoint(center);
    if (!mapped) return;
    const radiusScale = 1 + feather;
    const axisX = (horizontal[0] - mapped[0]) * radiusScale;
    const axisY = (horizontal[1] - mapped[1]) * radiusScale;
    const axisX2 = (vertical[0] - mapped[0]) * radiusScale;
    const axisY2 = (vertical[1] - mapped[1]) * radiusScale;
    // Build the ellipse in screen space so a 1000% preview does not scale the
    // stroke itself into a 12 px block. Canvas transforms also scale lineWidth;
    // sampling the outline keeps every marker at 1-1.5 CSS px.
    dustOverlayCtx.beginPath();
    const segments = 72;
    for (let index = 0; index <= segments; index++) {
        const angle = index / segments * Math.PI * 2;
        const cosine = Math.cos(angle);
        const sine = Math.sin(angle);
        const x = mapped[0] + axisX * cosine + axisX2 * sine;
        const y = mapped[1] + axisY * cosine + axisY2 * sine;
        if (index === 0) dustOverlayCtx.moveTo(x, y);
        else dustOverlayCtx.lineTo(x, y);
    }
}

function drawDustPaintingBrush() {
    if (!dustOverlayCtx || !isDustMode || !dustPainting?.points?.length) return;
    const points = dustPainting.points;
    const radius = Math.max(0.5, dustSpotCanvasRadius({
        points: [points[points.length - 1]],
        radius: dustRadiusNormalized(),
        feather: 0,
    }));
    const feather = Math.max(0, Math.min(1, dustFeatherPercent / 100));
    const ctx = dustOverlayCtx;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.setLineDash([]);
    const ring = points.length === 1
        ? dustSpotRadiusCanvas({
            points: [points[0]],
            radius: dustRadiusNormalized(),
            feather: 0,
        })
        : null;
    const strokeBand = (lineWidth, color) => {
        ctx.beginPath();
        let started = false;
        for (const point of points) {
            const mapped = dustSourceUvToCanvasPoint(point);
            if (!mapped) continue;
            if (!started) {
                ctx.moveTo(mapped[0], mapped[1]);
                started = true;
            } else {
                ctx.lineTo(mapped[0], mapped[1]);
            }
        }
        if (!started) return;
        ctx.strokeStyle = color;
        ctx.lineWidth = lineWidth;
        ctx.stroke();
    };
    // Layered translucent bands replace the old hard two-ring edge. The widest
    // band is faintest and each narrower pass adds opacity, approximating a
    // soft Photoshop brush while keeping the physical brush diameter intact.
    for (let layer = 0; layer < DUST_PAINT_BRUSH_LAYERS; layer++) {
        const t = layer / Math.max(1, DUST_PAINT_BRUSH_LAYERS - 1);
        const spread = feather * (1 - t);
        const color = `rgba(${DUST_PAINT_BRUSH_RGB}, ${DUST_PAINT_BRUSH_LAYER_ALPHA})`;
        if (ring) {
            ctx.fillStyle = color;
            drawDustEllipse(ring.center, ring.horizontal, ring.vertical, spread);
            ctx.fill();
        } else {
            strokeBand(radius * 2 * (1 + spread), color);
        }
    }
    ctx.restore();
}

function drawDustOverlay() {
    if (!dustOverlayCtx || !dustOverlay) return;
    refreshDustViewportMapping();
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const width = Math.max(1, dustOverlay.clientWidth);
    const height = Math.max(1, dustOverlay.clientHeight);
    const pixelWidth = Math.max(1, Math.round(width * dpr));
    const pixelHeight = Math.max(1, Math.round(height * dpr));
    if (dustOverlay.width !== pixelWidth) dustOverlay.width = pixelWidth;
    if (dustOverlay.height !== pixelHeight) dustOverlay.height = pixelHeight;
    const ctx = dustOverlayCtx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    if (!isDustMode || !activeId) return;

    const accent = dustAccentColor || '#4893dd';
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    drawDustPaintingBrush();

    const pointer = dustPointer
        || (dustPainting?.points?.length
            ? dustPainting.points[dustPainting.points.length - 1]
            : null);
    if (pointer && proxyWidth > 0 && proxyHeight > 0) {
        const temporary = {
            points: [pointer],
            radius: dustRadiusNormalized(),
            feather: dustFeatherPercent / 100,
        };
        const ring = dustSpotRadiusCanvas(temporary);
        if (ring) {
            ctx.strokeStyle = 'rgba(255,255,255,.95)';
            ctx.lineWidth = 1.2;
            ctx.setLineDash([]);
            drawDustEllipse(ring.center, ring.horizontal, ring.vertical, 0);
            ctx.stroke();
            ctx.strokeStyle = accent;
            ctx.lineWidth = 1;
            ctx.setLineDash([3, 4]);
            drawDustEllipse(
                ring.center,
                ring.horizontal,
                ring.vertical,
                dustFeatherPercent / 100
            );
            ctx.stroke();
            ctx.setLineDash([]);
        }
    }
    if (dustPendingSourceOffset && !dustPainting) {
        drawDustSourceCrosshair(dustPendingSourceOffset);
    }
    if (dustMode === 'clone'
        && !dustPendingSourceOffset
        && Array.isArray(dustStickyCloneOffset)
        && dustPointer) {
        const sourceUv = [
            dustPointer[0] + dustStickyCloneOffset[0],
            dustPointer[1] + dustStickyCloneOffset[1],
        ];
        if (sourceUv.every(value => Number.isFinite(value) && value >= 0 && value <= 1)) {
            drawDustSourceCrosshair(sourceUv, 0.48);
        }
    }
}

function updateDustPanelState() {
    const disabled = !activeId;
    if (dustCount) dustCount.textContent = String(currentDustSpots.length);
    if (btnDustHeal) {
        btnDustHeal.disabled = disabled;
        btnDustHeal.classList.toggle('is-active', dustMode === 'heal');
        btnDustHeal.setAttribute('aria-pressed', String(dustMode === 'heal'));
    }
    if (btnDustClone) {
        btnDustClone.disabled = disabled;
        btnDustClone.classList.toggle('is-active', dustMode === 'clone');
        btnDustClone.setAttribute('aria-pressed', String(dustMode === 'clone'));
    }
    if (dustSizeInput) {
        dustSizeInput.disabled = disabled;
        dustSizeInput.value = String(dustSizePx);
        if (dustSizeValue) dustSizeValue.textContent = String(Math.round(dustSizePx));
        updateSliderTrack(dustSizeInput);
    }
    if (dustFeatherInput) {
        dustFeatherInput.disabled = disabled;
        dustFeatherInput.value = String(dustFeatherPercent);
        if (dustFeatherValue) dustFeatherValue.textContent = `${Math.round(dustFeatherPercent)}%`;
        updateSliderTrack(dustFeatherInput);
    }
    if (dustOpacityInput) {
        dustOpacityInput.disabled = disabled;
        dustOpacityInput.value = String(dustOpacityPercent);
        if (dustOpacityValue) dustOpacityValue.textContent = `${Math.round(dustOpacityPercent)}%`;
        updateSliderTrack(dustOpacityInput);
    }
    if (dustVisualizeInput) {
        dustVisualizeInput.checked = dustVisualizeSpots;
        dustVisualizeInput.disabled = disabled;
    }
    if (dustThresholdInput) {
        dustThresholdInput.disabled = disabled || !dustVisualizeSpots;
        dustThresholdInput.value = String(dustVisualizeThreshold);
        if (dustThresholdValue) dustThresholdValue.textContent = `${Math.round(dustVisualizeThreshold)}%`;
        updateSliderTrack(dustThresholdInput);
    }
    dustThresholdControl?.classList.toggle('is-disabled', !dustVisualizeSpots);
    if (btnClearDust) btnClearDust.disabled = disabled || currentDustSpots.length === 0;
    drawDustOverlay();
}

function dustInteractionReady() {
    return Boolean(
        activeId
        && activeProxyIsFull
        && !activeFrameKeepsRollAnchorNegative
        && proxyWidth > 0
        && proxyHeight > 0
    );
}

function updateDustModeAvailability() {
    const ready = dustInteractionReady();
    if (btnDust) {
        btnDust.disabled = !ready;
        const label = ready
            ? i18nText('develop.dust')
            : i18nText('develop.dustProxyNotReady');
        btnDust.title = label;
        btnDust.setAttribute('aria-label', label);
    }
    if (!ready && isDustMode) setDustMode(false);
    return ready;
}

function setDustMode(enabled) {
    const next = Boolean(enabled);
    if (next && (!activeId || !dustInteractionReady())) {
        updateDustModeAvailability();
        if (activeId) showToast(i18nText('develop.dustProxyNotReady'), 'info');
        return;
    }
    if (isDustMode === next) {
        if (!next) {
            dustStickyCloneOffset = null;
            syncDustOverlayCursorClasses({ space: false, alt: false });
        }
        updateDustPanelState();
        return;
    }
    isDustMode = next;
    if (isDustMode) {
        if (isCropMode) setCropMode(false);
        if (isPerspectiveMode) setPerspectiveMode(false);
        if (isCalibrationMode) exitCalibrationMode();
        clearDevelopSamplingTools();
        refreshDustAccentColor();
    } else {
        dustGestureRevision++;
        settleAllDustActiveGestures();
        dustPainting = null;
        dustPendingSourceOffset = null;
        dustStickyCloneOffset = null;
        dustPointer = null;
        histogramReadbackReady = false;
    }
    btnDust?.classList.toggle('active', isDustMode);
    btnDust?.setAttribute('aria-pressed', String(isDustMode));
    dustPanel?.classList.toggle('hidden', !isDustMode);
    dustPanel?.setAttribute('aria-hidden', String(!isDustMode));
    dustOverlay?.classList.toggle('is-active', isDustMode);
    syncDustOverlayCursorClasses();
    updateDustPanelState();
    updateCanvasTransform();
    requestRender();
}

function syncDustOverlayCursorClasses({ space = isSpacePressed, alt = false } = {}) {
    if (!dustOverlay) return;
    const panning = Boolean(isDustMode && (isPanning || space));
    dustOverlay.classList.toggle('is-panning', panning);
    dustOverlay.classList.toggle(
        'is-source-picker',
        Boolean(isDustMode && !isPanning && !space && alt)
    );
}

function decodeBase64Bytes(value) {
    if (!value) return new Uint8Array(0);
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) {
        bytes[index] = binary.charCodeAt(index);
    }
    return bytes;
}

function patchUint16FromBase64(value) {
    const bytes = decodeBase64Bytes(value);
    if (bytes.byteLength % 2 !== 0) return null;
    return new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2);
}

function updateDustPixelCopy(target, rect, patch) {
    if (!target || !patch || !rect) return;
    const targetWidth = proxyWidth;
    for (let y = 0; y < rect.height; y++) {
        for (let x = 0; x < rect.width; x++) {
            const sourceIndex = (y * rect.width + x) * 4;
            const targetIndex = ((rect.y + y) * targetWidth + rect.x + x) * 4;
            for (let channel = 0; channel < 4; channel++) {
                target[targetIndex + channel] = patch[sourceIndex + channel];
            }
        }
    }
}

function previewTextureScaleFor(renderWidth, renderHeight) {
    const previewTextureScale = Math.max(proxyWidth, proxyHeight, 1)
        / Math.max(renderWidth, renderHeight, 1);
    return previewTextureScale;
}

function previewTextureScale() {
    if (!gl) return 1.0;
    let renderWidth = Math.max(1, gl.drawingBufferWidth || gl.canvas?.width || 1);
    let renderHeight = Math.max(1, gl.drawingBufferHeight || gl.canvas?.height || 1);
    if (activeProxyIsFull && proxyWidth > 0 && proxyHeight > 0) {
        // The CSS zoom wraps the canvas before the next WebGL resize. Ask the
        // same render-target helper renderWebGL() uses so a zoom-out inside the
        // 300 ms debounce window switches to level 0 before that draw.
        const sourcePass = currentPreviewSourcePass();
        const target = previewRenderTarget(
            sourcePass.sourcePassWidth,
            sourcePass.sourcePassHeight
        );
        if (target?.width > 0 && target?.height > 0) {
            renderWidth = target.width;
            renderHeight = target.height;
        }
    }
    if (zoomLevel > 1 && proxyWidth > 0 && proxyHeight > 0) {
        const canvasRect = previewCanvas.getBoundingClientRect?.();
        const layoutWidth = Math.max(
            1,
            previewCanvas.clientWidth || canvasWrapper?.clientWidth || 1
        );
        const layoutHeight = Math.max(
            1,
            previewCanvas.clientHeight || canvasWrapper?.clientHeight || 1
        );
        const pixelRatio = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
        const displayedWidth = Math.max(
            Number(canvasRect?.width) || 0,
            layoutWidth * zoomLevel
        ) * pixelRatio;
        const displayedHeight = Math.max(
            Number(canvasRect?.height) || 0,
            layoutHeight * zoomLevel
        ) * pixelRatio;
        // getBoundingClientRect() already includes the CSS zoom. Combine it
        // with DPR and round up so a 472% inspection view sitting at 1:1
        // display pixels is not misclassified as minified by subpixel rounding.
        renderWidth = Math.max(renderWidth, Math.ceil(displayedWidth));
        renderHeight = Math.max(renderHeight, Math.ceil(displayedHeight));
    }
    return previewTextureScaleFor(renderWidth, renderHeight);
}

function isPreviewTextureMinified() {
    return previewTextureScale() > 1.0;
}

function previewLevelZeroFilter() {
    return previewTextureLinear ? gl.LINEAR : gl.NEAREST;
}

function rebuildPreviewMipmapNow() {
    if (previewMipmapTimer !== null) {
        clearTimeout(previewMipmapTimer);
        previewMipmapTimer = null;
    }
    if (!gl || !tex || !previewTextureLinear || !previewTextureMipmap) {
        previewMipmapDirty = false;
        previewMipmapFilterLowered = false;
        return false;
    }
    if (!webGLContextAvailable()) return false;
    const wasLowered = previewMipmapFilterLowered;
    clearPreviewGlErrors();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.generateMipmap(gl.TEXTURE_2D);
    const mipmapError = gl.getError();
    if (mipmapError !== gl.NO_ERROR) {
        previewTextureMipmap = false;
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        clearPreviewGlErrors();
        previewMipmapDirty = false;
        previewMipmapFilterLowered = false;
        return false;
    }
    if (previewTextureLinear && previewTextureMipmap) {
        gl.texParameteri(
            gl.TEXTURE_2D,
            gl.TEXTURE_MIN_FILTER,
            gl.LINEAR_MIPMAP_LINEAR
        );
    }
    previewMipmapFilterLowered = false;
    previewMipmapDirty = false;
    if (wasLowered || isPreviewTextureMinified()) requestRender();
    return true;
}

function schedulePreviewMipmapRebuild() {
    if (!previewTextureLinear || !previewTextureMipmap) return;
    if (previewMipmapTimer !== null) clearTimeout(previewMipmapTimer);
    previewMipmapTimer = setTimeout(() => {
        previewMipmapTimer = null;
        if (previewMipmapDirty) rebuildPreviewMipmapNow();
    }, 300);
}

function ensurePreviewMipmapForRender() {
    if (!previewMipmapDirty || !isPreviewTextureMinified()) return;
    if (gl && tex) {
        clearPreviewGlErrors();
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        const levelZeroFilter = previewLevelZeroFilter();
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, levelZeroFilter);
        if (levelZeroFilter === gl.LINEAR) previewMipmapFilterLowered = true;
    }
    if (previewMipmapTimer === null) schedulePreviewMipmapRebuild();
}

function uploadDustPatch(rect, patch) {
    if (!gl || !tex || !patch || !rect) return false;
    if (Math.max(proxyWidth, proxyHeight) < 1) return false;
    const halfTable = previewTextureHalfFloat ? ensurePreviewHalfTable() : null;
    let upload;
    if (previewTextureHalfFloat) {
        upload = new Uint16Array(rect.width * rect.height * 4);
        for (let index = 0; index < patch.length; index++) {
            const value = patch[index];
            upload[index] = value === 65535 ? HALF_FLOAT_ONE : halfTable[value];
        }
    } else {
        upload = new Uint8Array(rect.width * rect.height * 4);
        for (let index = 0; index < patch.length; index++) {
            upload[index] = patch[index] >>> 8;
        }
    }
    clearPreviewGlErrors();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texSubImage2D(
        gl.TEXTURE_2D,
        0,
        rect.x,
        rect.y,
        rect.width,
        rect.height,
        gl.RGBA,
        previewTextureHalfFloat ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE,
        upload
    );
    const uploadError = gl.getError();
    if (uploadError !== gl.NO_ERROR) {
        console.warn('Dust patch upload failed', uploadError, rect);
        return false;
    }
    previewMipmapDirty = true;
    if (isPreviewTextureMinified()) {
        const levelZeroFilter = previewLevelZeroFilter();
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, levelZeroFilter);
        if (levelZeroFilter === gl.LINEAR) previewMipmapFilterLowered = true;
    }
    schedulePreviewMipmapRebuild();
    proxyTextureRevision += 1;
    return true;
}

function dustPatchTiles(result) {
    if (Array.isArray(result?.patches) && result.patches.length) {
        return result.patches;
    }
    const rect = result?.rect;
    const pixels = result?.pixelsBase64 ?? result?.pixels_base64;
    return rect && pixels ? [{ rect, pixelsBase64: pixels }] : [];
}

function applyDustPatchResult(result) {
    const patches = dustPatchTiles(result);
    if (!patches.length) return;
    const resultProxyWidth = Number(result.proxyWidth ?? result.proxy_width);
    const resultProxyHeight = Number(result.proxyHeight ?? result.proxy_height);
    const rectInTexture = rect => Number.isFinite(rect?.x)
        && Number.isFinite(rect?.y)
        && Number.isFinite(rect?.width)
        && Number.isFinite(rect?.height)
        && rect.x >= 0
        && rect.y >= 0
        && rect.width >= 1
        && rect.height >= 1
        && rect.x + rect.width <= proxyWidth
        && rect.y + rect.height <= proxyHeight;
    if (resultProxyWidth !== proxyWidth
        || resultProxyHeight !== proxyHeight
        || patches.some(tile => !rectInTexture(tile?.rect))) {
        // A zoom-driven proxy upgrade can land between the Rust commit and
        // this upload. Reusing the old dimensions makes texSubImage2D fail with
        // GL_INVALID_VALUE, or worse, writes into the wrong domain. Reload the
        // latest committed texture instead of dropping the repair.
        void reloadDevelopProxy(current_geom, { showLoading: false });
        return;
    }
    let uploaded = false;
    for (const tile of patches) {
        const rect = tile.rect;
        const working = patchUint16FromBase64(tile.pixelsBase64 ?? tile.pixels_base64);
        if (!working || working.length < rect.width * rect.height * 4) {
            void reloadDevelopProxy(current_geom, { showLoading: false });
            return;
        }
        updateDustPixelCopy(proxyPixels, rect, working);
        if (!uploadDustPatch(rect, working)) {
            void reloadDevelopProxy(current_geom, { showLoading: false });
            return;
        }
        uploaded = true;
    }
    if (uploaded) proxyCache.delete(activeId);
    // The base-pass key contains proxyTextureRevision and the Detail stage
    // signature contains the base-pass key. Dropping the preview entry is a
    // cheap belt-and-braces guarantee that an expanded Detail cache cannot
    // keep showing the pre-repair texture after this upload.
    detailStageCache.delete('preview');
    renderWebGL({ skipInstantThumbnail: true, skipHistogram: true });
}

async function suggestDustSource(spot) {
    if (!activeId) return null;
    try {
        const offset = await invoke('suggest_dust_source', {
            id: activeId,
            spot: cloneDustSpots([spot])[0],
        });
        return Array.isArray(offset) && offset.length >= 2
            && offset.every(Number.isFinite)
            ? [Number(offset[0]), Number(offset[1])]
            : null;
    } catch (error) {
        if (!String(error).includes('DUST_PROXY_NOT_READY')) {
            console.debug('Dust source search skipped', error);
        }
        return null;
    }
}

function cancelDustThumbnailRefresh() {
    if (dustThumbnailRefreshTimer !== null) {
        clearTimeout(dustThumbnailRefreshTimer);
        dustThumbnailRefreshTimer = null;
    }
}

function requestDustThumbnailRefresh() {
    cancelDustThumbnailRefresh();
    const targetId = activeId;
    const token = currentImageRequestToken;
    dustThumbnailRefreshTimer = setTimeout(() => {
        dustThumbnailRefreshTimer = null;
        if (!targetId || targetId !== activeId || token !== currentImageRequestToken) return;
        requestThumbnailSync();
    }, 1200);
}

async function performDustCommit(commit) {
    const {
        targetId,
        token,
        generation,
        snapshot,
        commitRevision,
        retry,
    } = commit;
    if (!targetId) return null;
    try {
        const result = await invoke('set_dust_spots', {
            id: targetId,
            spots: snapshot,
            generation,
        });
        if (targetId !== activeId || token !== currentImageRequestToken) return result;
        applyDustPatchResult(result);
        if (commitRevision === dustCommitRevision) {
            currentDustSpots = cloneDustSpots(result.spots);
            updateDustPanelState();
        }
        requestDustThumbnailRefresh();
        return result;
    } catch (error) {
        if (String(error).includes('STALE_DEVELOPMENT_OPERATION')) return null;
        if (retry && String(error).includes('DUST_PROXY_NOT_READY')) {
            showToast(i18nText('develop.dustProxyReload'), 'info');
            try {
                await ensureProxyPrepared(targetId);
                if (targetId === activeId
                    && commitRevision === dustCommitRevision
                    && !pendingDustCommit) {
                    pendingDustCommit = {
                        ...commit,
                        snapshot: cloneDustSpots(snapshot),
                        retry: false,
                    };
                }
                return null;
            } catch (reloadError) {
                console.error('Dust proxy reload failed', reloadError);
            }
        }
        showToast(i18nText('develop.dustSaveFailed', {
            error: diagnosticErrorText(error),
        }), 'error');
        return null;
    }
}

function scheduleDustCommitDrain() {
    if (dustCommitDrainPromise) return dustCommitDrainPromise;
    dustCommitDrainPromise = (async () => {
        let lastResult = null;
        while (pendingDustCommit) {
            if (dustCommitInFlight) {
                await dustCommitInFlight.catch(() => null);
                continue;
            }
            const commit = pendingDustCommit;
            pendingDustCommit = null;
            if (!commit?.targetId || commit.targetId !== activeId) continue;
            const inFlight = performDustCommit(commit);
            dustCommitInFlight = inFlight;
            try {
                lastResult = await inFlight;
            } finally {
                if (dustCommitInFlight === inFlight) dustCommitInFlight = null;
            }
        }
        return lastResult;
    })().finally(() => {
        dustCommitDrainPromise = null;
        if (pendingDustCommit) void scheduleDustCommitDrain();
    });
    return dustCommitDrainPromise;
}

function enqueueDustCommit(spots, { retry = true } = {}) {
    const commitRevision = ++dustCommitRevision;
    const targetId = activeId;
    const token = currentImageRequestToken;
    const generation = developOperationRevision;
    const snapshot = cloneDustSpots(spots);
    if (!targetId) return Promise.resolve(null);
    pendingDustCommit = {
        targetId,
        token,
        generation,
        snapshot,
        commitRevision,
        retry,
    };
    return scheduleDustCommitDrain();
}

async function flushDustCommitQueue() {
    if (dustActiveGesture) {
        await dustActiveGesture.catch(() => {});
    }
    while (dustCommitInFlight || pendingDustCommit || dustCommitDrainPromise) {
        if (!dustCommitDrainPromise && pendingDustCommit) scheduleDustCommitDrain();
        const waiter = dustCommitDrainPromise || dustCommitInFlight;
        if (!waiter) break;
        await waiter.catch(() => {});
    }
}

async function commitDustSpots(spots = currentDustSpots) {
    currentDustSpots = cloneDustSpots(spots);
    updateDustPanelState();
    drawDustOverlay();
    return enqueueDustCommit(currentDustSpots);
}

function cancelDustGesture() {
    dustGestureRevision++;
    settleAllDustActiveGestures();
    dustPainting = null;
    dustPendingSourceOffset = null;
    dustStickyCloneOffset = null;
    dustPointer = null;
    drawDustOverlay();
}

function handleDustMouseDown(event) {
    if (!isDustMode || !activeId || event.button === 2) return;
    if (!dustInteractionReady()) {
        updateDustModeAvailability();
        return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (isSpacePressed || event.button === 1) {
        isPanning = true;
        startPanX = event.clientX - panX;
        startPanY = event.clientY - panY;
        syncDustOverlayCursorClasses({ alt: Boolean(event.altKey) });
        return;
    }
    const sourceUv = dustEventSourceUv(event);
    if (!sourceUv) return;
    if (event.altKey) {
        dustPendingSourceOffset = sourceUv;
        if (dustMode === 'clone') dustStickyCloneOffset = null;
        syncDustOverlayCursorClasses({ alt: true });
        scheduleDustOverlayDraw();
        return;
    }
    syncDustOverlayCursorClasses({ alt: false });
    const settleGesture = beginDustGestureCompletion();
    const gestureOrder = reserveDustGestureOrder();
    const pendingSourceOffset = dustPendingSourceOffset;
    dustPendingSourceOffset = null;
    const stickyOffset = dustMode === 'clone'
        && !pendingSourceOffset
        && Array.isArray(dustStickyCloneOffset)
        ? dustStickyCloneOffset
        : null;
    const id = dustSpotId();
    dustPainting = {
        id,
        points: [sourceUv],
        startSourceUv: sourceUv,
        sourceOffset: pendingSourceOffset,
        stickyOffset,
        gestureRevision: dustGestureRevision,
        settleGesture,
        gestureOrder,
    };
    updateDustPanelState();
}

function handleDustMouseMove(event) {
    if (!isDustMode) return;
    syncDustOverlayCursorClasses({
        alt: Boolean(event.altKey),
        space: isSpacePressed,
    });
    if (!isPanning) {
        const sourceUv = dustEventSourceUv(event);
        if (sourceUv) dustPointer = sourceUv;
        else if (dustPointer) dustPointer = null;
        scheduleDustOverlayDraw();
    }
    if (isPanning) return;
    if (dustPainting) {
        const sourceUv = dustEventSourceUv(event);
        if (!sourceUv) return;
        event.preventDefault();
        const last = dustPainting.points[dustPainting.points.length - 1];
        const brushRadiusPixels = dustRadiusNormalized()
            * Math.max(1, Math.min(proxyWidth, proxyHeight));
        const minimumStepPixels = Math.max(0.75, brushRadiusPixels * 0.25);
        const movedPixels = Math.hypot(
            (sourceUv[0] - last[0]) * Math.max(1, proxyWidth),
            (sourceUv[1] - last[1]) * Math.max(1, proxyHeight)
        );
        if (movedPixels >= minimumStepPixels) {
            dustPainting.points.push(sourceUv);
        }
        scheduleDustOverlayDraw();
    }
}

async function finishDustGesture() {
    if (!dustPainting) return;
    const targetId = activeId;
    const token = currentImageRequestToken;
    const painting = dustPainting;
    dustPainting = null;
    const settleGesture = painting.settleGesture;
    let suggested = null;
    try {
        const brushRadiusPixels = dustRadiusNormalized()
            * Math.max(1, Math.min(proxyWidth, proxyHeight));
        const simplified = painting.points.length > 2
            ? simplifyDustPolyline(painting.points, brushRadiusPixels * 0.12)
            : painting.points;
        const points = simplified.length > 1 ? simplified : [simplified[0]];
        const kind = points.length > 1 ? 'stroke' : 'spot';
        const hasPendingSourceOffset = Array.isArray(painting.sourceOffset);
        const hasStickyOffset = Array.isArray(painting.stickyOffset);
        const sourceOffset = hasPendingSourceOffset
            ? [
                painting.sourceOffset[0] - points[0][0],
                painting.sourceOffset[1] - points[0][1],
            ]
            : hasStickyOffset
                ? [painting.stickyOffset[0], painting.stickyOffset[1]]
                : [0, 0];
        const spot = {
            id: painting.id,
            kind,
            mode: dustMode,
            source: 'manual',
            points,
            radius: dustRadiusNormalized(),
            feather: dustFeatherPercent / 100,
            opacity: dustOpacityPercent / 100,
            source_offset: sourceOffset,
            enabled: true,
        };
        if (dustMode === 'clone'
            && !hasPendingSourceOffset
            && !hasStickyOffset) {
            suggested = await suggestDustSource(spot);
            if (targetId !== activeId || token !== currentImageRequestToken
                || painting.gestureRevision !== dustGestureRevision) {
                return;
            }
        }
        // Preserve stroke order even when an earlier Clone source search is
        // still in flight. Each stroke records its undo snapshot only after
        // all preceding gestures have committed their spots.
        await painting.gestureOrder.previous.catch(() => {});
        if (targetId !== activeId
            || token !== currentImageRequestToken
            || painting.gestureRevision !== dustGestureRevision) {
            return;
        }
        if (suggested) spot.source_offset = suggested;
        if (dustMode === 'clone' && hasPendingSourceOffset) {
            dustStickyCloneOffset = [spot.source_offset[0], spot.source_offset[1]];
        }
        pushUndoState();
        currentDustSpots = [...currentDustSpots, spot];
        updateDustPanelState();
        await commitDustSpots();
    } finally {
        settleGesture?.();
        painting.gestureOrder.release();
    }
}

function handleDustMouseUp(event) {
    if (!isDustMode) return;
    dustOverlay?.classList.remove('is-panning');
    if (isSpacePressed || event.button === 1 || isPanning) {
        window.setTimeout(() => {
            if (!isSpacePressed) dustOverlay?.classList.remove('is-panning');
        });
    }
    if (dustPainting) {
        event.preventDefault();
        void finishDustGesture();
    }
}

dustOverlay?.addEventListener('mousedown', handleDustMouseDown);
window.addEventListener('mousemove', event => {
    if (isDustMode) handleDustMouseMove(event);
});
window.addEventListener('mouseup', handleDustMouseUp);
dustOverlay?.addEventListener('mouseleave', () => {
    if (!dustPainting) {
        dustPointer = null;
        drawDustOverlay();
    }
});
dustOverlay?.addEventListener('contextmenu', event => event.preventDefault());

btnDust?.addEventListener('click', () => setDustMode(!isDustMode));
btnCloseDust?.addEventListener('click', () => setDustMode(false));
btnDustHeal?.addEventListener('click', () => {
    dustMode = 'heal';
    dustStickyCloneOffset = null;
    updateDustPanelState();
});
btnDustClone?.addEventListener('click', () => {
    dustMode = 'clone';
    updateDustPanelState();
});
dustSizeInput?.addEventListener('input', () => {
    dustSizePx = Math.max(1, Number(dustSizeInput.value) || 1);
    updateDustPanelState();
});
dustFeatherInput?.addEventListener('input', () => {
    dustFeatherPercent = Math.max(0, Math.min(100, Number(dustFeatherInput.value) || 0));
    updateDustPanelState();
});
dustOpacityInput?.addEventListener('input', () => {
    dustOpacityPercent = Math.max(0, Math.min(100, Number(dustOpacityInput.value) || 0));
    updateDustPanelState();
});
dustVisualizeInput?.addEventListener('change', () => {
    dustVisualizeSpots = Boolean(dustVisualizeInput.checked);
    updateDustPanelState();
    requestRender();
});
dustThresholdInput?.addEventListener('input', () => {
    dustVisualizeThreshold = Math.max(1, Math.min(100, Number(dustThresholdInput.value) || 1));
    updateDustPanelState();
    requestRender();
});
btnClearDust?.addEventListener('click', () => {
    if (!currentDustSpots.length) return;
    pushUndoState();
    currentDustSpots = [];
    void commitDustSpots();
});
updateDustPanelState();

window.addEventListener('keydown', event => {
    if (currentView !== 'develop' || hasActiveModalOverlay()) return;
    const target = event.target;
    const typing = isTextEditingElement(target);
    if (typing) return;
    const key = String(event.key || '').toLowerCase();
    if (event.ctrlKey || event.metaKey) return;
    if (key === 'q' || key === 'j') {
        event.preventDefault();
        setDustMode(!isDustMode);
        return;
    }
    if (!isDustMode) return;
    if (event.key === 'Alt') {
        syncDustOverlayCursorClasses({ alt: true });
        return;
    }
    const bracketLeft = event.code === 'BracketLeft'
        || event.key === '['
        || event.key === '{';
    const bracketRight = event.code === 'BracketRight'
        || event.key === ']'
        || event.key === '}';
    if (bracketLeft || bracketRight) {
        event.preventDefault();
        const increase = bracketRight;
        if (event.shiftKey) {
            dustFeatherPercent = Math.max(0, Math.min(100,
                dustFeatherPercent + (increase ? 5 : -5)
            ));
        } else {
            dustSizePx = nextDustBrushSize(dustSizePx, increase);
        }
        updateDustPanelState();
        return;
    }
    if (key === 'a') {
        event.preventDefault();
        dustVisualizeSpots = !dustVisualizeSpots;
        updateDustPanelState();
        requestRender();
        return;
    }
    if (event.key === 'Escape') {
        if (dustPainting) {
            event.preventDefault();
            cancelDustGesture();
        } else {
            event.preventDefault();
            setDustMode(false);
        }
    }
});
window.addEventListener('keyup', event => {
    if (event.key !== 'Alt' || !isDustMode) return;
    syncDustOverlayCursorClasses({ alt: false });
});

// ==========================================
// WebGL Render Pipeline & Visualization
// ==========================================

let gl;
let shaderProgram;
let tex;
let previewTextureHalfFloat = true;
let previewTextureLinear = true;
let previewTextureMipmap = true;
let previewMipmapDirty = false;
let previewMipmapFilterLowered = false;
let previewMipmapTimer = null;
let previewSamplingQuietAt = 0;
let previewSamplingRefreshTimer = null;
const PREVIEW_TEXTURE_CHUNK_BYTES = 4 * 1024 * 1024;
const HALF_FLOAT_ONE = 0x3c00;
const floatToHalfInput = new Float32Array(1);
const floatToHalfBitsView = new Uint32Array(floatToHalfInput.buffer);
let uint16TransportToHalfTable = null;
// Counts every proxy texture swap: the Detail chain caches its pixels behind a
// key that cannot see the texture's contents.
let proxyTextureRevision = 0;
let vao;
let posBuffer;
let texBuffer;
let fbo;
let fboTex;
let thumbnailFbo;
let thumbnailFboTex;
let thumbnailFboWidth = 0;
let thumbnailFboHeight = 0;
let thumbnailReadback = null;
let thumbnailDisplayPixels = null;

let u_base_density_loc;
let u_dmin_loc;
let u_dmax_loc;
let u_dmin_trim_loc;
let u_dmax_trim_loc;
let u_master_exposure_loc;
let u_exposure_loc;
let u_gamma_loc;
let u_contrast_loc;
let u_saturation_loc;
let u_temperature_loc;
let u_tint_loc;
let u_mode_loc;
let u_invert_enabled_loc;
let u_film_polarity_loc;
let u_positive_preprocess_enabled_loc;
let u_positive_black_floor_loc;
let u_positive_wb_gain_loc;
let u_positive_exposure_ev_loc;
let u_positive_shadow_lift_loc;
let u_positive_highlight_rolloff_loc;
let u_legacy_pipeline_loc;
let u_capture_corrected_pipeline_loc;
let u_high_quality_sampling_loc;
let u_preview_texture_scale_loc;
let u_preview_texture_linear_loc;
let u_visualize_spots_loc;
let u_visualize_spots_threshold_loc;
let u_geometry_uv_loc;
let u_highlights_loc;
let u_shadows_loc;
let u_lut3d_loc;
let u_lut_opacity_loc;
let u_has_lut_loc;
let u_lut1d_loc;
let u_lut_stage_loc;
let u_lut_domain_min_loc;
let u_lut_domain_max_loc;
let u_print_paper_tint_loc;
let u_print_contrast_loc;
let u_image_loc;
let u_crop_loc;
let u_perspective_loc;
let u_lens_distortion_loc;
let u_sprocket_uv_loc;
let u_sprocket_tolerance_loc;
let u_sprocket_feather_loc;
let u_sprocket_target_color_loc;
let u_has_sprocket_target_color_loc;
let u_scope_warning_loc;
let u_shadow_threshold_loc;
let u_highlight_threshold_loc;
let u_calib_pts_loc;
let u_border_exposure_loc;
let u_baseline_pass_loc;
let u_curve_lut_loc;
let u_has_curve_loc;
let u_alpha_guard_loc;
let u_positive_to_display_loc;
let u_camera_native_display_loc;
let u_negative_unmix_loc;
let u_has_negative_unmix_loc;
let u_unmix_midtone_gamma_loc;
// 1x1 textures that keep every sampler of the base program bound to a texture
// of the right type. WebGL raises INVALID_OPERATION on a draw when a sampler3D
// finds a 2D texture on its unit (or the reverse), even if the branch that
// samples it is not taken.
let emptyTexture2d = null;
let emptyTexture3d = null;

let currentBaseDensity = [0, 0, 0];
let currentBaseColor = null;
function baseColorFromDensity(density) {
    const channel = value => Math.round(Math.min(1, Math.max(0, Math.pow(10, -Number(value)))) * 65535);
    return {
        base_r: channel(density?.[0] || 0),
        base_g: channel(density?.[1] || 0),
        base_b: channel(density?.[2] || 0),
    };
}
const IDENTITY_VEC3 = new Float32Array([1, 1, 1]);
const IDENTITY_MAT3 = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
// Standard ROMM RGB (D50) to linear sRGB (D65), including Bradford chromatic
// adaptation, column-major as uniformMatrix3fv expects. It is the display
// matrix of every ProPhoto-estimate proxy.
const PROPHOTO_TO_LINEAR_SRGB = new Float32Array([
    2.034367530, -0.228826765, -0.008558454,
    -0.727634698, 1.231753528, -0.153268253,
    -0.306732842, -0.002926716, 1.161826647
]);
// The loaded proxy's positive -> linear sRGB matrix (column-major).
let currentPositiveToDisplay = PROPHOTO_TO_LINEAR_SRGB;
let currentCameraNativeDisplay = false;
let currentNegativeUnmix = IDENTITY_MAT3;
let currentHasNegativeUnmix = false;
let currentUnmixMidtoneGamma = IDENTITY_VEC3;
let proxyHasAnalyzedBase = false;
let currentPipelineState = { contract: 'legacy_v1', density_anchors: {} };
let currentPipelineContract = 'legacy_v1';
const shownPipelineWarnings = new Set();
// Null until a proxy parse commits it together with the texture it describes.
// Assuming a domain here would let a render run before the first parse and
// interpret whatever texture is bound with the wrong decoder.
let currentProxyDomain = null;
const PROPHOTO_TRANSPORT_TARGET_COLOR_VERSION = 2;

function pipelineHasCompleteRollAnchors(state = currentPipelineState) {
    const anchors = state?.density_anchors || {};
    const mapping = state?.render_mapping || {};
    const high = mapping.density_high;
    return (state?.contract === 'roll_anchored_pro_photo_v11'
        || state?.contract === 'capture_corrected_v11')
        && anchors.d_min_base?.scope === 'roll'
        && anchors.d_max_full_exposure?.scope === 'roll'
        && mapping.mode === 'roll_anchored'
        && Array.isArray(high)
        && high.length === 3
        && high.every(value => Number.isFinite(value) && value > 1e-4)
        && state?.processing_report?.render_route === 'RollAnchoredDirectInvert';
}

function pipelineRequiresFilmArea(state = currentPipelineState) {
    return !pipelineHasCompleteRollAnchors(state);
}

function updateAutoColorActionLabel() {
    if (!btnAutoColor) return;
    const positive = currentFilmPolarity === 'positive';
    const actionKey = positive
        ? 'develop.autoOptimize'
        : 'develop.autoInvert';
    btnAutoColor.dataset.i18n = actionKey;
    btnAutoColor.textContent = i18nText(actionKey);
    btnAutoColor.title = i18nText(actionKey);
    btnAutoColor.setAttribute('aria-label', btnAutoColor.title);
    if (btnAutoColorRoll) {
        const rollActionKey = positive
            ? 'develop.autoPreprocessRoll'
            : 'develop.autoInvertRoll';
        btnAutoColorRoll.dataset.i18n = rollActionKey;
        btnAutoColorRoll.textContent = i18nText(rollActionKey);
        btnAutoColorRoll.title = i18nText(rollActionKey);
        btnAutoColorRoll.setAttribute('aria-label', btnAutoColorRoll.title);
    }
}

function updatePipelineStatus() {
    // A complete Roll keeps its sampled density anchors as the baseline, but
    // the Master D-Min/D-Max sliders still trim this frame on top of them.
    // Both the WebGL preview and the Rust render apply that trim, so the
    // controls stay enabled on the Roll Anchored route.
    updateAutoColorActionLabel();
    updateInvertActionLayout();
}

// Resolver fallback reasons are technical identifiers. Surface the ones that
// change what the user must do, once per frame, in the UI language.
const PIPELINE_WARNING_REASONS = new Set([
    'embedded_icc_parse_failed',
    'camera_matrix_unresolved',
    'dng_sample_layout_unresolved',
    'linear_raw_dng_color_metadata_missing',
    'scanner_fff_container_unreadable',
    'scanner_profile_missing_or_stale',
    'capture_profile_unavailable',
    'capture_profile_runtime_fallback',
    'smart_auto_no_trusted_film_base',
]);

function pipelineWarningReason(reason) {
    const value = String(reason || '');
    if (value.includes('anchor_working_basis_mismatch')) return 'anchor_working_basis_mismatch';
    if (value.startsWith('embedded_icc_parse_failed')) return 'embedded_icc_parse_failed';
    if (PIPELINE_WARNING_REASONS.has(value)) return value;
    if (value.startsWith('capture_runtime_failure|') || value.startsWith('profile_capture_fallback|')) {
        return 'capture_profile_runtime_fallback';
    }
    if (value === 'profile_missing'
        || value === 'profile_unavailable'
        || value.startsWith('capture_payload_invalid|')
        || value.startsWith('capture_fit_invalid|')
        || value === 'dark_reference_missing'
        || value === 'open_gate_reference_missing') {
        return 'capture_profile_unavailable';
    }
    // An unprofiled scanner TIFF is common and remains report-only.
    return null;
}

function showPipelineWarnings(state = currentPipelineState, targetId = activeId) {
    const reasons = state?.processing_report?.fallback_reasons || [];
    for (const reason of reasons) {
        const warningReason = pipelineWarningReason(reason);
        if (!warningReason) continue;
        const key = `${targetId || 'roll'}:${warningReason}`;
        if (shownPipelineWarnings.has(key)) continue;
        shownPipelineWarnings.add(key);
        const message = warningReason === 'anchor_working_basis_mismatch'
            ? i18nText('calibrationConfig.warning.roll_anchor_working_basis_mismatch')
            : i18nText(`pipelineWarning.${warningReason}`);
        showToast(message, 'warning', {
            diagnostic: pipelineDiagnostic('pipeline_warning', reason, targetId, state),
        });
    }
}

// Invert Whole Roll is a Roll-only shortcut: it measures the brightest frame of
// the roll as the white point, which only exists once the roll carries sampled
// film base and leader anchors. Roll imports without anchors and Loose Import
// keep the v1.0.2 single Auto Invert + Reset pair. The decision belongs to the
// roll's import + calibration state, not to the transient render mapping of the
// selected frame, so a Reset keeps the three-button group intact.
function rollHasCompleteAnchors(rollId) {
    if (!rollId) return false;
    const roll = allRolls.find(candidate => candidate.roll_id === rollId);
    if (!roll || isLooseImportRoll(roll)) return false;
    const anchors = roll.density_anchors || {};
    return anchors.d_min_base?.scope === 'roll'
        && anchors.d_max_full_exposure?.scope === 'roll';
}

function positiveRollSupportsPreprocess(rollId) {
    if (!rollId) return false;
    const roll = allRolls.find(candidate => candidate.roll_id === rollId);
    return Boolean(roll && !isLooseImportRoll(roll));
}

// The frames a Roll's film base and leader were sampled from are calibration
// objects rather than photographs. The leader frame carries the film's maximum
// density, so letting it develop would invent a picture the user never took,
// and letting it into the Roll's white point would put that white point back
// onto the leader and darken every other frame of the Roll. Sampled frame ids
// isolate sibling virtual subframes that share one source path.
function isRollCalibrationFrame(rollId, item) {
    if (!rollId || !item) return false;
    const roll = allRolls.find(candidate => candidate.roll_id === rollId);
    const anchors = roll?.density_anchors;
    const sampledIds = Array.isArray(anchors?.sampled_frame_ids)
        ? anchors.sampled_frame_ids.filter(Boolean)
        : [];
    if (sampledIds.length > 0) {
        return sampledIds.includes(item.id);
    }
    const sampledPaths = new Set(
        (anchors?.sampled_frame_paths || []).map(normalizePath)
    );
    return sampledPaths.has(normalizePath(item.file_path));
}

function updateInvertActionLayout() {
    if (!btnAutoColorRoll) return;
    const positive = currentFilmPolarity === 'positive';
    const rollId = getDevelopRollId();
    const showRollBatch = positive
        ? positiveRollSupportsPreprocess(rollId)
        : rollHasCompleteAnchors(rollId);
    btnAutoColorRoll.hidden = !showRollBatch;
    btnAutoColorRoll.title = i18nText(
        positive ? 'develop.autoPreprocessRoll' : 'develop.autoInvertRoll'
    );
    btnAutoColorRoll.setAttribute('aria-label', btnAutoColorRoll.title);
    const segment = btnAutoColorRoll.closest('.inspector-action-segment');
    if (segment) segment.classList.toggle('is-single-invert', !showRollBatch);
}

function updateAutoInvertAvailability() {
    const positive = currentFilmPolarity === 'positive';
    const rollId = getDevelopRollId();
    const needsFilmArea = !positive
        && pipelineRequiresFilmArea()
        && !current_geom?.calibration_points;
    btnAutoColor.disabled = !activeId
        || isCalibrationMode
        || needsFilmArea
        || Boolean(autoInvertRollProgress);
    const rollReady = positive
        ? positiveRollSupportsPreprocess(rollId)
        : rollHasCompleteAnchors(rollId);
    btnAutoColorRoll.disabled = isCalibrationMode || !rollReady
        || Boolean(autoInvertRollProgress);
    updateInvertActionLayout();
}

function updateFilmModeButtons() {
    const activeButtonId = currentFilmMode === 'BW'
        ? 'btn-mode-bw'
        : currentFilmPolarity === 'positive'
            ? 'btn-mode-positive'
            : 'btn-mode-negative';
    for (const button of [btnModeNegative, btnModePositive, btnModeBw]) {
        if (!button) continue;
        const active = button.id === activeButtonId;
        button.classList.toggle('is-active', active);
        button.setAttribute('aria-pressed', String(active));
    }
    if (btnModeNegative) btnModeNegative.disabled = !activeId;
    if (btnModePositive) btnModePositive.disabled = !activeId;
    if (btnModeBw) btnModeBw.disabled = !activeId;
}

function updatePolarityUI() {
    updateFilmModeButtons();
    updateAutoColorActionLabel();
    const needsPrimaryAction = currentFilmPolarity === 'positive'
        ? !currentPositivePreprocess.enabled && !positiveFrameHasProcessedState()
        : !currentInversionEnabled;
    btnAutoColor.classList.toggle(
        'is-primary-invert',
        needsPrimaryAction,
    );
    updateAutoInvertAvailability();
    updateWbEyedropperAvailability();
}

function updateWbEyedropperAvailability() {
    if (typeof btnWbEyedropper === 'undefined' || !btnWbEyedropper) return;
    const unavailable = !activeId
        || currentFilmMode === 'BW'
        || (currentFilmPolarity !== 'positive'
            && !(currentInversionEnabled && proxyHasAnalyzedBase));
    btnWbEyedropper.disabled = unavailable;
    if (unavailable && isEyedropperActive) {
        setEyedropperActive(false);
    }
}
// Base analysis belongs to an image, not to the currently displayed buffer.
// Keep it while a proxy is reloaded after Auto Invert.
const proxyAnalyzedBaseIds = new Set();
let webGLInitialized = false;
let renderRequested = false;
let webGLContextLost = false;
let webGLRestoreWatchdog = null;
let webGLRebuildAttempts = 0;
let webGLRestoreAttempts = 0;
let webGLRecoveryInFlight = false;
let webGLContextEpoch = 0;

function initWebGL({ quiet = false } = {}) {
    bindPreviewCanvasWebGLEvents();
    bindPreviewCanvasInteractions();
    gl = previewCanvas.getContext('webgl2', {
        antialias: false,
        alpha: false,
        preserveDrawingBuffer: false,
        powerPreference: 'high-performance'
    });
    if (!gl) {
        previewCanvas.dataset.webglState = 'failed';
        if (!quiet) showToast("WebGL2 is not supported by your browser.", "error");
        return false;
    }
    if (gl.isContextLost()) {
        previewCanvas.dataset.webglState = 'lost';
        return false;
    }
    // Keep a near-black backing surface behind the opaque drawing buffer. That
    // removes any possibility of a transparent frame exposing the page while
    // the compositor is replacing a lost GPU surface.
    previewCanvas.style.backgroundColor = '#050506';

    const vsSource = `#version 300 es
    in vec4 a_position;
    in vec2 a_texcoord;
    out vec2 v_texcoord;
    uniform vec4 u_crop;
    void main() {
        gl_Position = a_position;
        vec2 base_uv = vec2(a_texcoord.x, 1.0 - a_texcoord.y);
        v_texcoord = vec2(
            u_crop.x + base_uv.x * u_crop.z,
            u_crop.y + base_uv.y * u_crop.w
        );
    }`;

    const fsSource = `#version 300 es
    precision highp float;
    in vec2 v_texcoord;
    out vec4 outColor;

    uniform mediump sampler2D u_image;
    uniform vec3 u_base_density;
    uniform vec3 u_dmin;
    uniform vec3 u_dmax;
    // Master D-Min/D-Max trim, scaled per channel so the sliders stay a
    // neutral exposure/contrast move instead of tinting the print.
    uniform float u_dmin_trim;
    uniform float u_dmax_trim;
    // New pipelines apply the master EV after channel normalization so it is neutral.
    uniform float u_master_exposure;
    // RGB printer-light controls remain density-domain channel offsets.
    uniform vec3 u_exposure;
    uniform float u_gamma;
    uniform float u_contrast;
    uniform float u_saturation;
    uniform float u_temperature;
    uniform float u_tint;
    uniform int u_mode;
    uniform int u_invert_enabled;
    uniform int u_film_polarity;
    uniform int u_positive_preprocess_enabled;
    uniform vec3 u_positive_black_floor;
    uniform vec3 u_positive_wb_gain;
    uniform float u_positive_exposure_ev;
    uniform float u_positive_shadow_lift;
    uniform float u_positive_highlight_rolloff;
    uniform int u_legacy_pipeline;
    uniform int u_capture_corrected_pipeline;
    uniform int u_high_quality_sampling;
    uniform float u_preview_texture_scale;
    uniform int u_preview_texture_linear;
    uniform int u_visualize_spots;
    uniform float u_visualize_spots_threshold;
    
    uniform float u_highlights;
    uniform float u_shadows;
    
    uniform mediump sampler3D u_lut3d;
    uniform mediump sampler2D u_lut1d;
    uniform float u_lut_opacity;
    uniform int u_has_lut;
    uniform int u_lut_is_1d;
    uniform int u_lut_stage;
    uniform vec3 u_lut_domain_min;
    uniform vec3 u_lut_domain_max;
    uniform float u_print_paper_tint;
    uniform float u_print_contrast;
    
    uniform vec4 u_perspective;
    uniform float u_lens_distortion;
    uniform mat3 u_geometry_uv;
    uniform vec2 u_sprocket_uv;
    uniform float u_sprocket_tolerance;
    uniform float u_sprocket_feather;
    uniform vec3 u_sprocket_target_color;
    uniform int u_has_sprocket_target_color;
    uniform vec2 u_calib_pts[4];
    uniform int u_scope_warning;
    uniform float u_shadow_threshold;
    uniform float u_highlight_threshold;
    // Tone curve lookup, built from the inspector's four control-point curves.
    uniform mediump sampler2D u_curve_lut;
    uniform int u_has_curve;
    // The Detail chain reads the sprocket/clipping guard from alpha; every
    // other pass has to stay opaque or the canvas would show the page through.
    uniform int u_alpha_guard;
    // Normalized positive -> linear sRGB. ProPhoto -> sRGB for every ProPhoto
    // estimate; a camera RAW whose density ran in camera-native RGB sends its
    // own camera -> sRGB matrix with the proxy instead.
    uniform mat3 u_positive_to_display;
    // Flag 8 in the proxy header: the positive carries a camera-native
    // display matrix and uses the hue-preserving highlight shoulder.
    uniform int u_camera_native_display;
    // Flag 32 in the proxy header: optical-density dye unmixing.
    uniform mat3 u_negative_unmix;
    uniform int u_has_negative_unmix;
    // Flag 64 in the proxy header: bounded per-channel midtone H-D power alignment.
    uniform vec3 u_unmix_midtone_gamma;

    const mat3 STATUS_M = mat3(
        1.0197, -0.0052, 0.0131,
        0.0317, 0.8933, -0.0011,
        0.0091, 0.0521, 0.9712
    );

    const float PROPHOTO_TRANSPORT_MIN = -1.0;
    const float PROPHOTO_TRANSPORT_MAX = 3.0;
    const float PROPHOTO_TRANSPORT_ZERO_SPLIT = 0.125;
    const float PROPHOTO_TRANSPORT_LOG_MU = 4096.0;

    float decodeProPhotoTransportSample(float encoded) {
        if (encoded < PROPHOTO_TRANSPORT_ZERO_SPLIT) {
            return encoded / PROPHOTO_TRANSPORT_ZERO_SPLIT - 1.0;
        }
        float u = (encoded - PROPHOTO_TRANSPORT_ZERO_SPLIT)
            / (1.0 - PROPHOTO_TRANSPORT_ZERO_SPLIT);
        float log_range = log(1.0 + PROPHOTO_TRANSPORT_MAX * PROPHOTO_TRANSPORT_LOG_MU);
        return (exp(u * log_range) - 1.0) / PROPHOTO_TRANSPORT_LOG_MU;
    }

    vec3 decodeProPhotoTransport(vec3 encoded) {
        return vec3(
            decodeProPhotoTransportSample(encoded.r),
            decodeProPhotoTransportSample(encoded.g),
            decodeProPhotoTransportSample(encoded.b)
        );
    }

    vec4 catmullRomWeights(float t) {
        float t2 = t * t;
        float t3 = t2 * t;
        return 0.5 * vec4(
            -t + 2.0 * t2 - t3,
            2.0 - 5.0 * t2 + 3.0 * t3,
            t + 4.0 * t2 - 3.0 * t3,
            -t2 + t3
        );
    }

    vec4 samplePreviewCatmullRom(vec2 uv, out float minAlpha) {
        ivec2 size = textureSize(u_image, 0);
        vec2 pixel = uv * vec2(size) - 0.5;
        vec4 wx = catmullRomWeights(fract(pixel.x));
        vec4 wy = catmullRomWeights(fract(pixel.y));
        ivec2 origin = ivec2(floor(pixel));
        ivec2 last = size - ivec2(1);
        ivec2 x0 = ivec2(clamp(origin.x - 1, 0, last.x), 0);
        ivec2 x1 = ivec2(clamp(origin.x, 0, last.x), 0);
        ivec2 x2 = ivec2(clamp(origin.x + 1, 0, last.x), 0);
        ivec2 x3 = ivec2(clamp(origin.x + 2, 0, last.x), 0);
        ivec2 y0 = ivec2(0, clamp(origin.y - 1, 0, last.y));
        ivec2 y1 = ivec2(0, clamp(origin.y, 0, last.y));
        ivec2 y2 = ivec2(0, clamp(origin.y + 1, 0, last.y));
        ivec2 y3 = ivec2(0, clamp(origin.y + 2, 0, last.y));

        vec4 t0 = texelFetch(u_image, x0 + y0, 0);
        vec4 t1 = texelFetch(u_image, x1 + y0, 0);
        vec4 t2 = texelFetch(u_image, x2 + y0, 0);
        vec4 t3 = texelFetch(u_image, x3 + y0, 0);
        vec4 t4 = texelFetch(u_image, x0 + y1, 0);
        vec4 t5 = texelFetch(u_image, x1 + y1, 0);
        vec4 t6 = texelFetch(u_image, x2 + y1, 0);
        vec4 t7 = texelFetch(u_image, x3 + y1, 0);
        vec4 t8 = texelFetch(u_image, x0 + y2, 0);
        vec4 t9 = texelFetch(u_image, x1 + y2, 0);
        vec4 t10 = texelFetch(u_image, x2 + y2, 0);
        vec4 t11 = texelFetch(u_image, x3 + y2, 0);
        vec4 t12 = texelFetch(u_image, x0 + y3, 0);
        vec4 t13 = texelFetch(u_image, x1 + y3, 0);
        vec4 t14 = texelFetch(u_image, x2 + y3, 0);
        vec4 t15 = texelFetch(u_image, x3 + y3, 0);
        minAlpha = min(
            min(min(t0.a, t1.a), min(t2.a, t3.a)),
            min(
                min(min(t4.a, t5.a), min(t6.a, t7.a)),
                min(
                    min(min(t8.a, t9.a), min(t10.a, t11.a)),
                    min(min(t12.a, t13.a), min(t14.a, t15.a))
                )
            )
        );

        vec4 row0 = wx.x * t0 + wx.y * t1 + wx.z * t2 + wx.w * t3;
        vec4 row1 = wx.x * t4 + wx.y * t5 + wx.z * t6 + wx.w * t7;
        vec4 row2 = wx.x * t8 + wx.y * t9 + wx.z * t10 + wx.w * t11;
        vec4 row3 = wx.x * t12 + wx.y * t13 + wx.z * t14 + wx.w * t15;
        vec4 filtered = wy.x * row0 + wy.y * row1 + wy.z * row2 + wy.w * row3;
        return vec4(clamp(filtered.rgb, vec3(0.0), vec3(1.0)), minAlpha);
    }

    vec4 samplePreviewTexel(vec2 uv) {
        bool useStaticBicubic = u_high_quality_sampling != 0
            && (u_preview_texture_scale <= 1.5 || u_preview_texture_linear == 0);
        if (useStaticBicubic) {
            float minAlpha;
            vec4 filtered = samplePreviewCatmullRom(uv, minAlpha);
            if (u_capture_corrected_pipeline != 0 && minAlpha < 0.5) {
                return texture(u_image, uv);
            }
            return filtered;
        }
        return texture(u_image, uv);
    }

    float getLuma(vec3 c) {
        return dot(c, vec3(0.2126, 0.7152, 0.0722));
    }

    vec3 applyPositivePreprocess(vec3 rgb) {
        if (u_positive_preprocess_enabled == 0) return rgb;
        vec3 floorValue = clamp(u_positive_black_floor, vec3(0.0), vec3(0.035));
        vec3 clean = max(rgb - floorValue, vec3(0.0)) / max(vec3(1.0) - floorValue, vec3(0.5));
        vec3 gain = clamp(u_positive_wb_gain, vec3(0.82), vec3(1.22));
        float exposure = clamp(u_positive_exposure_ev, -0.5, 1.0);
        float shadowLift = clamp(u_positive_shadow_lift, 0.0, 1.0);
        float rolloff = clamp(u_positive_highlight_rolloff, 0.0, 1.0);
        vec3 color = max(clean * gain, vec3(0.0)) * exp2(exposure);
        float y = getLuma(color);
        if (shadowLift > 0.0 && y > 0.0) {
            float black_anchor = smoothstep(0.002, 0.010, y);
            float shadow_gain = 1.0 + shadowLift * 0.55 * exp(-y / 0.075) * black_anchor;
            float y_lifted = y * shadow_gain;
            float chroma = smoothstep(0.002, 0.012, y);
            color = mix(vec3(y_lifted), color * shadow_gain, chroma);
        }
        y = getLuma(color);
        float knee = mix(0.96, 0.72, rolloff);
        if (y > knee) {
            float span = max(1.0 - knee, 1e-6);
            float excess = y - knee;
            float yOut = knee + span * (excess / (excess + span));
            color *= yOut / y;
        }
        return color;
    }

    float rawSourceLumaAt(vec2 uv) {
        vec4 texel = samplePreviewTexel(uv);
        if (u_capture_corrected_pipeline != 0 && texel.a < 0.5) return 0.0;
        vec3 rgb = texel.rgb;
        if (u_capture_corrected_pipeline != 0) {
            rgb /= max(texel.a, 1e-5);
        }
        if (u_legacy_pipeline == 0 && u_capture_corrected_pipeline == 0) {
            rgb = decodeProPhotoTransport(rgb);
        }
        return getLuma(rgb);
    }

    const float HIGHLIGHT_PIVOT = 0.62;
    const float HIGHLIGHT_SLIDER_MAX = 0.75;
    const float HIGHLIGHT_RECOVERY_GAIN = 1.45;
    const float HIGHLIGHT_BOOST_GAIN = 1.25;

    float recoverHighlightChannel(float value, float gain) {
        if (value <= HIGHLIGHT_PIVOT) return value;
        float distance = log(value / HIGHLIGHT_PIVOT);
        float adjustedDistance = distance / (1.0 + gain * distance);
        return HIGHLIGHT_PIVOT * exp(adjustedDistance);
    }

    vec3 applyLinearHighlights(vec3 rgb, float highlights) {
        rgb = max(rgb, vec3(0.0));
        if (abs(highlights) <= 1e-6) return rgb;
        if (highlights < 0.0) {
            float amount = min(-highlights / HIGHLIGHT_SLIDER_MAX, 1.0);
            float gain = HIGHLIGHT_RECOVERY_GAIN * amount;
            return vec3(
                recoverHighlightChannel(rgb.r, gain),
                recoverHighlightChannel(rgb.g, gain),
                recoverHighlightChannel(rgb.b, gain)
            );
        }

        float maximum = max(rgb.r, max(rgb.g, rgb.b));
        if (maximum <= HIGHLIGHT_PIVOT) return rgb;
        float amount = min(highlights / HIGHLIGHT_SLIDER_MAX, 1.0);
        float gain = HIGHLIGHT_BOOST_GAIN * amount;
        float logDistance = log(maximum / HIGHLIGHT_PIVOT);
        float adjustedDistance = logDistance
            * (1.0 + gain * logDistance / (1.0 + logDistance));
        float adjustedMaximum = HIGHLIGHT_PIVOT * exp(adjustedDistance);
        return rgb * (adjustedMaximum / maximum);
    }

    float finiteSoftClipChannel(float value, float knee, float clipPoint) {
        if (value <= knee) return value;
        if (value >= clipPoint) return 1.0;
        float remaining = clipPoint - value;
        return 1.0 - (remaining * remaining) / (4.0 * (1.0 - knee));
    }

    vec3 finiteSoftClipHighlights(vec3 rgb, float knee) {
        rgb = max(rgb, vec3(0.0));
        float clipPoint = 2.0 - knee;
        return vec3(
            finiteSoftClipChannel(rgb.r, knee, clipPoint),
            finiteSoftClipChannel(rgb.g, knee, clipPoint),
            finiteSoftClipChannel(rgb.b, knee, clipPoint)
        );
    }

    vec3 rolloffHighlights(vec3 rgb, float knee, float ceiling) {
        rgb = max(rgb, vec3(0.0));
        float maximum = max(rgb.r, max(rgb.g, rgb.b));
        if (maximum <= knee) return rgb;
        if (ceiling <= knee) return min(rgb, vec3(ceiling));
        float span = ceiling - knee;
        float excess = maximum - knee;
        float compressed = knee + (span * excess) / (span + excess);
        return rgb * (compressed / maximum);
    }

    vec3 rolloffProPhotoDisplay(vec3 rgb) {
        float min_c = min(rgb.r, min(rgb.g, rgb.b));
        if (min_c < 0.0) {
            float y = max(getLuma(rgb), 0.0);
            float denom = y - min_c;
            if (denom > 1e-6) {
                float t = clamp(y / denom, 0.0, 1.0);
                rgb = vec3(y) + (rgb - vec3(y)) * t;
            } else {
                rgb = vec3(y);
            }
        }
        rgb = max(rgb, vec3(0.0));
        return rolloffHighlights(rgb, 0.88, 1.0);
    }

    float applyCameraDisplayGammaChannel(float value, float inv_gamma) {
        float x = clamp(value, 0.0, 1.0);
        const float toe = 0.018;
        if (x >= toe) return pow(x, inv_gamma);
        if (x <= 0.0) return 0.0;
        float t = x / toe;
        float y0 = pow(toe, inv_gamma);
        return y0 * t * (
            0.25 * (1.0 - t) * (1.0 - t)
            + t * (3.0 - 2.0 * t)
            + inv_gamma * t * (t - 1.0)
        );
    }

    vec3 applyCameraDisplayGamma(vec3 rgb, float inv_gamma) {
        return vec3(
            applyCameraDisplayGammaChannel(rgb.r, inv_gamma),
            applyCameraDisplayGammaChannel(rgb.g, inv_gamma),
            applyCameraDisplayGammaChannel(rgb.b, inv_gamma)
        );
    }

    float applyCameraDisplayGammaChannelUnclamped(float value, float inv_gamma) {
        if (value >= 0.018) return pow(max(value, 0.0), inv_gamma);
        if (value <= 0.0) return 0.0;
        float t = value / 0.018;
        float y0 = pow(0.018, inv_gamma);
        return y0 * t * (
            0.25 * (1.0 - t) * (1.0 - t)
            + t * (3.0 - 2.0 * t)
            + inv_gamma * t * (t - 1.0)
        );
    }

    vec3 applyCameraDisplayGammaUnclamped(vec3 rgb, float inv_gamma) {
        return vec3(
            applyCameraDisplayGammaChannelUnclamped(rgb.r, inv_gamma),
            applyCameraDisplayGammaChannelUnclamped(rgb.g, inv_gamma),
            applyCameraDisplayGammaChannelUnclamped(rgb.b, inv_gamma)
        );
    }

    float curveLutCoord(float value, float size) {
        return (clamp(value, 0.0, 1.0) * (size - 1.0) + 0.5) / size;
    }

    // R carries the red curve, G the green curve, B the blue curve and A the
    // composite RGB curve, which is read after the per-channel curves.
    vec3 applyToneCurves(vec3 color) {
        if (u_has_curve == 0) return color;
        float size = float(textureSize(u_curve_lut, 0).x);
        vec3 per_channel = vec3(
            texture(u_curve_lut, vec2(curveLutCoord(color.r, size), 0.5)).r,
            texture(u_curve_lut, vec2(curveLutCoord(color.g, size), 0.5)).g,
            texture(u_curve_lut, vec2(curveLutCoord(color.b, size), 0.5)).b
        );
        return vec3(
            texture(u_curve_lut, vec2(curveLutCoord(per_channel.r, size), 0.5)).a,
            texture(u_curve_lut, vec2(curveLutCoord(per_channel.g, size), 0.5)).a,
            texture(u_curve_lut, vec2(curveLutCoord(per_channel.b, size), 0.5)).a
        );
    }

    float encodeSrgb(float value) {
        float linear = max(value, 0.0);
        return linear <= 0.0031308
            ? linear * 12.92
            : 1.055 * pow(linear, 1.0 / 2.4) - 0.055;
    }

    vec3 linearSrgbToDisplay(vec3 linearSrgb) {
        linearSrgb = max(linearSrgb, vec3(0.0));
        return clamp(vec3(
            encodeSrgb(linearSrgb.r),
            encodeSrgb(linearSrgb.g),
            encodeSrgb(linearSrgb.b)
        ), 0.0, 1.0);
    }

    float tonePostGamma(float value) {
        float clamped = clamp(value, 0.0, 1.0);
        float highlights = (u_legacy_pipeline != 0 || u_capture_corrected_pipeline != 0)
            ? u_highlights
            : 0.0;
        return clamp(value
            + u_shadows * pow(1.0 - clamped, 2.0) * value
            + highlights * pow(clamped, 2.0) * (1.0 - value), 0.0, 1.0);
    }

    // Display-referred contrast around mid grey. The usable range stops at a
    // 0.5/1.5 gain so the weakest setting keeps half of the separation from the
    // pivot instead of flattening the frame onto it.
    float toneContrast(float value) {
        float factor = 1.0 + clamp(u_contrast, -0.5, 0.5);
        return clamp((value - 0.5) * factor + 0.5, 0.0, 1.0);
    }

    vec3 applyPostGammaAdjustments(vec3 color) {
        color = vec3(tonePostGamma(color.r), tonePostGamma(color.g), tonePostGamma(color.b));
        color = vec3(toneContrast(color.r), toneContrast(color.g), toneContrast(color.b));
        if (u_mode != 0) return color;

        float temperature = clamp(u_temperature, -1.0, 1.0);
        color.r *= 1.0 + temperature * 0.20;
        color.b *= 1.0 - temperature * 0.20;

        float tint = clamp(u_tint, -1.0, 1.0);
        color.r *= 1.0 + tint * 0.10;
        color.g *= 1.0 - tint * 0.20;
        color.b *= 1.0 + tint * 0.10;

        float luma = getLuma(color);
        float saturation = 1.0 + clamp(u_saturation, -1.0, 1.0);
        return clamp(vec3(
            luma + (color.r - luma) * saturation,
            luma + (color.g - luma) * saturation,
            luma + (color.b - luma) * saturation
        ), 0.0, 1.0);
    }

    vec2 applyPerspective(vec2 uv) {
        float safeScale = clamp(u_perspective.w, 0.5, 3.0);
        float aspectScale = exp(clamp(u_perspective.z, -100.0, 100.0) * 0.0035);
        vec2 centered = vec2(
            (uv.x * 2.0 - 1.0) / (safeScale * aspectScale),
            (uv.y * 2.0 - 1.0) / safeScale
        );
        float divisor = 1.0
            + clamp(u_perspective.y, -100.0, 100.0) * 0.003 * centered.x
            + clamp(u_perspective.x, -100.0, 100.0) * 0.003 * centered.y;
        return (centered / divisor + 1.0) * 0.5;
    }

    vec2 applyLensDistortion(vec2 uv) {
        vec2 centered = uv * 2.0 - 1.0;
        float radiusSquared = dot(centered, centered);
        float factor = 1.0 + clamp(u_lens_distortion, -100.0, 100.0) * 0.004 * radiusSquared;
        return (centered * factor + 1.0) * 0.5;
    }

    bool insideFilmArea(vec2 point) {
        float crosses[4];
        for (int index = 0; index < 4; index++) {
            vec2 start = u_calib_pts[index];
            vec2 end = u_calib_pts[(index + 1) % 4];
            vec2 edge = end - start;
            vec2 offset = point - start;
            crosses[index] = edge.x * offset.y - edge.y * offset.x;
        }
        bool positive = true;
        bool negative = true;
        for (int index = 0; index < 4; index++) {
            positive = positive && crosses[index] >= -0.00001;
            negative = negative && crosses[index] <= 0.00001;
        }
        return positive || negative;
    }

    vec2 mapOrientedToSource(vec2 uv) {
        vec3 p = u_geometry_uv * vec3(uv, 1.0);
        return p.xy / p.z;
    }

    float lutTextureCoord(float value, float size) {
        return (clamp(value, 0.0, 1.0) * (size - 1.0) + 0.5) / size;
    }

    float srgbToLinearChannelUnclamped(float value) {
        return value <= 0.04045 ? value / 12.92 : pow((value + 0.055) / 1.055, 2.4);
    }

    // Print papers read Cineon Log. The upper clamp is 1.0 rather than 685/1023
    // so linear light above nominal white rolls off in the physical shoulder.
    vec3 encodePrintCineonHeadroom(vec3 printLinear) {
        float offset = pow(10.0, (95.0 - 685.0) / 300.0);
        vec3 scaled = max(printLinear, vec3(0.0)) * (1.0 - offset) + vec3(offset);
        vec3 code = (vec3(685.0) + 300.0 * log(scaled) / log(10.0)) / 1023.0;
        return clamp(code, vec3(95.0 / 1023.0), vec3(1.0));
    }

    vec3 normalizeLutDomain(vec3 value) {
        vec3 range = max(u_lut_domain_max - u_lut_domain_min, vec3(1.0e-8));
        return clamp((value - u_lut_domain_min) / range, 0.0, 1.0);
    }

    vec3 sampleTetrahedralLut3D(vec3 value) {
        vec3 inputValue = normalizeLutDomain(value);
        ivec3 maximum = textureSize(u_lut3d, 0) - ivec3(1);
        vec3 position = inputValue * vec3(maximum);
        ivec3 low = ivec3(floor(position));
        ivec3 high = min(low + ivec3(1), maximum);
        vec3 fraction = position - vec3(low);
        vec3 c000 = texelFetch(u_lut3d, low, 0).rgb;
        vec3 c111 = texelFetch(u_lut3d, high, 0).rgb;
        vec3 c100 = texelFetch(u_lut3d, ivec3(high.x, low.y, low.z), 0).rgb;
        vec3 c010 = texelFetch(u_lut3d, ivec3(low.x, high.y, low.z), 0).rgb;
        vec3 c001 = texelFetch(u_lut3d, ivec3(low.x, low.y, high.z), 0).rgb;
        vec3 c110 = texelFetch(u_lut3d, ivec3(high.x, high.y, low.z), 0).rgb;
        vec3 c101 = texelFetch(u_lut3d, ivec3(high.x, low.y, high.z), 0).rgb;
        vec3 c011 = texelFetch(u_lut3d, ivec3(low.x, high.y, high.z), 0).rgb;
        if (fraction.x > fraction.y) {
            if (fraction.y > fraction.z) {
                return (1.0 - fraction.x) * c000
                    + (fraction.x - fraction.y) * c100
                    + (fraction.y - fraction.z) * c110
                    + fraction.z * c111;
            } else if (fraction.x > fraction.z) {
                return (1.0 - fraction.x) * c000
                    + (fraction.x - fraction.z) * c100
                    + (fraction.z - fraction.y) * c101
                    + fraction.y * c111;
            }
            return (1.0 - fraction.z) * c000
                + (fraction.z - fraction.x) * c001
                + (fraction.x - fraction.y) * c101
                + fraction.y * c111;
        }
        if (fraction.z > fraction.y) {
            return (1.0 - fraction.z) * c000
                + (fraction.z - fraction.y) * c001
                + (fraction.y - fraction.x) * c011
                + fraction.x * c111;
        }
        if (fraction.z > fraction.x) {
            return (1.0 - fraction.y) * c000
                + (fraction.y - fraction.z) * c010
                + (fraction.z - fraction.x) * c011
                + fraction.x * c111;
        }
        return (1.0 - fraction.y) * c000
            + (fraction.y - fraction.x) * c010
            + (fraction.x - fraction.z) * c110
            + fraction.z * c111;
    }

    vec3 applyPrintFinish(vec3 color) {
        float contrast = clamp(u_print_contrast, -1.0, 1.0);
        vec3 contrasted = contrast >= 0.0
            ? mix(color, smoothstep(vec3(0.0), vec3(1.0), color), contrast)
            : mix(color, vec3(0.5) + (color - vec3(0.5)) * 0.65, -contrast);
        float tint = clamp(u_print_paper_tint, -1.0, 1.0);
        return contrasted * vec3(1.0 + 0.04 * tint, 1.0, 1.0 - 0.04 * tint);
    }

    void main() {
        vec2 oriented_uv = applyLensDistortion(applyPerspective(v_texcoord));
        vec2 warped_uv = mapOrientedToSource(oriented_uv);
        if (warped_uv.x < 0.0 || warped_uv.x > 1.0 || warped_uv.y < 0.0 || warped_uv.y > 1.0) {
            outColor = vec4(0.0, 0.0, 0.0, 1.0);
            return;
        }

        vec4 warped_texel = samplePreviewTexel(warped_uv);
        float mask = 0.0;
        if (u_sprocket_uv.x >= 0.0 || u_has_sprocket_target_color != 0) {
            vec2 sprocket_source_uv = u_sprocket_uv.x >= 0.0 ? mapOrientedToSource(u_sprocket_uv) : vec2(0.5, 0.05);
            vec3 raw_color = warped_texel.rgb;
            vec3 raw_target;
            if (u_has_sprocket_target_color != 0) {
                raw_target = u_sprocket_target_color;
            } else {
                raw_target = samplePreviewTexel(sprocket_source_uv).rgb;
                if (u_legacy_pipeline == 0 && u_capture_corrected_pipeline == 0) {
                    raw_target = decodeProPhotoTransport(raw_target);
                }
            }
            if (u_legacy_pipeline == 0 && u_capture_corrected_pipeline == 0) {
                raw_color = decodeProPhotoTransport(raw_color);
            }
            float luma_diff = abs(getLuma(raw_color) - getLuma(raw_target));
            mask = pow(1.0 - smoothstep(u_sprocket_tolerance, u_sprocket_tolerance + u_sprocket_feather + 0.0001, luma_diff), 3.0);
        }

        vec4 texel = warped_texel;
        if (u_capture_corrected_pipeline != 0 && texel.a < 0.5) {
            outColor = vec4(0.0, 0.0, 0.0, 1.0);
            return;
        }
        vec3 raw_rgb = texel.rgb;
        if (u_capture_corrected_pipeline != 0) {
            // Invalid quality samples are zeroed in transport. Un-premultiply
            // after filtering so a valid edge does not darken against them.
            raw_rgb /= max(texel.a, 1e-5);
        }
        if (u_legacy_pipeline == 0 && u_capture_corrected_pipeline == 0) {
            raw_rgb = decodeProPhotoTransport(raw_rgb);
        }

        if (u_visualize_spots != 0) {
            vec2 texel = 1.0 / vec2(textureSize(u_image, 0));
            float center = log2(max(getLuma(raw_rgb), 1e-5));
            float small = 0.0;
            float medium = 0.0;
            float large = 0.0;
            for (int index = 0; index < 8; index++) {
                float angle = float(index) * 0.7853981634;
                vec2 direction = vec2(cos(angle), sin(angle));
                small += log2(max(rawSourceLumaAt(warped_uv + direction * texel), 1e-5));
                medium += log2(max(rawSourceLumaAt(warped_uv + direction * texel * 3.0), 1e-5));
                large += log2(max(rawSourceLumaAt(warped_uv + direction * texel * 6.0), 1e-5));
            }
            float response = max(
                abs(center - small / 8.0),
                max(
                    abs(center - medium / 8.0) * 1.15,
                    abs(center - large / 8.0) * 1.35
                )
            );
            // Rightward slider movement increases sensitivity by lowering the
            // detection floor; smooth gradients stay near zero at every radius.
            float sensitivity = clamp(u_visualize_spots_threshold, 0.0, 1.0);
            float threshold = mix(0.70, 0.03, sensitivity);
            float spots = smoothstep(threshold, threshold * 1.8 + 0.002, response);
            outColor = vec4(vec3(spots), 1.0);
            return;
        }

        // Develop staging view: keep the linear sensor output visibly
        // negative until the user explicitly confirms the film area and runs
        // Auto Invert. This prevents a loaded proxy from silently becoming a
        // positive image because the density shader ran with a zero base.
        if (u_invert_enabled == 0) {
            vec3 staged = clamp(raw_rgb * exp2(vec3(u_master_exposure) + u_exposure), 0.0, 1.0);
            if (u_mode != 0) {
                staged = vec3(getLuma(staged));
            } else if (u_legacy_pipeline == 0 && u_capture_corrected_pipeline == 0) {
                staged = u_positive_to_display * staged;
            }
            float safe_gamma = max(u_gamma, 1e-6);
            // This frame is composited straight onto the page when the Detail
            // stage is idle: alpha 0 would make the whole canvas transparent
            // and the frame would visually disappear behind the page
            // background. An opaque staging frame also zeroes the Detail
            // combine guard, which is right — the staging negative is a
            // transient view, not something to sharpen.
            outColor = vec4(linearSrgbToDisplay(pow(staged, vec3(1.0 / safe_gamma))), 1.0);
            return;
        }
        
        if (u_capture_corrected_pipeline != 0
            && (raw_rgb.r <= 0.0 || raw_rgb.g <= 0.0 || raw_rgb.b <= 0.0)) {
            outColor = vec4(0.0, 0.0, 0.0, 1.0);
            return;
        }
        vec3 effective_dmin = u_dmin;
        vec3 effective_dmax = u_dmax;
        if (u_mode != 0) {
            float bw_dmin = getLuma(u_dmin);
            float bw_dmax = getLuma(u_dmax);
            effective_dmin = vec3(bw_dmin);
            effective_dmax = vec3(bw_dmax);
        }
        vec3 endpoint_span = effective_dmax - effective_dmin;
        float endpoint_span_luma = getLuma(endpoint_span);
        vec3 trim_scale = endpoint_span_luma > 1e-4 ? endpoint_span / endpoint_span_luma : vec3(1.0);
        effective_dmin += u_dmin_trim * trim_scale;
        effective_dmax += u_dmax_trim * trim_scale;

        vec3 norm;
        float epsilon = 1e-6;
        if (u_film_polarity != 0) {
            // Positive transparency: read the source in transmission density,
            // map D-min (clear highlight) to a bright output and D-max (dense
            // shadow) to a dark one, then return the mapped density to linear
            // light before the display matrix. The logarithm never reaches the
            // linear matrix directly.
            const float POSITIVE_DENSITY_RANGE = 3.0;
            vec3 input_density = -log(max(raw_rgb, vec3(epsilon))) / log(10.0);
            vec3 span = max(effective_dmax - effective_dmin, vec3(1e-4));
            vec3 highlight = max((effective_dmax - input_density) / span, vec3(0.0));
            vec3 output_density = clamp(
                (vec3(1.0) - highlight) * POSITIVE_DENSITY_RANGE - u_exposure,
                vec3(-1.2),
                vec3(4.5)
            );
            vec3 transmission = pow(vec3(10.0), -output_density);
            norm = clamp(transmission, 0.0, 16.0);
            norm = mix(vec3(0.0), norm, step(vec3(1e-7), raw_rgb));
        } else {
            float t_r = u_capture_corrected_pipeline != 0 ? raw_rgb.r : max(raw_rgb.r, epsilon);
            float t_g = u_capture_corrected_pipeline != 0 ? raw_rgb.g : max(raw_rgb.g, epsilon);
            float t_b = u_capture_corrected_pipeline != 0 ? raw_rgb.b : max(raw_rgb.b, epsilon);

            vec3 density = vec3(-log(t_r) / log(10.0), -log(t_g) / log(10.0), -log(t_b) / log(10.0));

            if (u_mode == 0) {
                vec3 delta = density - u_base_density;
                if (u_legacy_pipeline != 0) {
                    density = STATUS_M * delta;
                } else if (u_has_negative_unmix != 0 && u_capture_corrected_pipeline == 0 && u_camera_native_display == 0) {
                    density = u_negative_unmix * delta;
                } else {
                    density = delta;
                }
            } else {
                density = density - u_base_density;
                float gray = getLuma(density);
                density = vec3(gray);
            }

            if (u_mode == 0) {
                density += u_exposure;
                if (u_legacy_pipeline != 0) density += vec3(u_master_exposure);
            } else {
                density += u_exposure;
                if (u_legacy_pipeline != 0) density += vec3(u_master_exposure);
            }

            vec3 density_range = effective_dmax - effective_dmin;
            bvec3 valid_range = greaterThan(abs(density_range), vec3(1e-6));
            vec3 safe_range = mix(vec3(1.0), density_range, valid_range);
            // A colour negative gains density where the scene is bright, so the
            // positive ramps upward from D-min (clear film base) to D-max (fully
            // exposed leader). Roll anchors only choose the endpoints.
            norm = mix(vec3(0.0), (density - effective_dmin) / safe_range, valid_range);
            if (u_has_negative_unmix != 0 && u_legacy_pipeline == 0 && u_capture_corrected_pipeline == 0 && u_camera_native_display == 0 && u_mode == 0) {
                vec3 safe_gamma = clamp(u_unmix_midtone_gamma, vec3(0.50), vec3(1.75));
                norm = mix(vec3(0.0), pow(max(norm, vec3(1e-7)), safe_gamma), greaterThan(norm, vec3(0.0)));
            }
        }
        
        bool modernPipeline = u_legacy_pipeline == 0 && u_capture_corrected_pipeline == 0;
        bool cameraNativeDisplay = modernPipeline && u_mode == 0 && u_camera_native_display != 0;
        bool proPhotoNegativeDisplay = modernPipeline && u_film_polarity == 0 && u_mode == 0 && !cameraNativeDisplay;
        vec3 work = modernPipeline ? max(norm, 0.0) : clamp(norm, 0.0, 1.0);
        if (u_film_polarity != 0) {
            if (modernPipeline && u_mode == 0) {
                work = u_positive_to_display * work;
            }
            if (u_positive_preprocess_enabled != 0) {
                work = applyPositivePreprocess(work);
            }
            if (u_legacy_pipeline == 0) {
                work *= exp2(u_master_exposure);
            }
            if (modernPipeline) {
                work = applyLinearHighlights(work, u_highlights);
            }
        } else {
            if (u_legacy_pipeline == 0) {
                work *= exp2(u_master_exposure);
            }
            if (modernPipeline) {
                work = applyLinearHighlights(work, u_highlights);
                work = finiteSoftClipHighlights(work, 0.88);
                if (u_mode == 0) {
                    work = u_positive_to_display * work;
                }
            }
        }
        float safe_gamma = max(u_gamma, 1e-6);
        vec3 display_linear = cameraNativeDisplay
            ? rolloffHighlights(work, 0.85, 0.990)
            : proPhotoNegativeDisplay
                ? rolloffProPhotoDisplay(work)
                : clamp(work, 0.0, 1.0);
        bool hasPrintLut = u_has_lut == 1 && u_lut_stage == 1;
        vec3 base_display = u_film_polarity != 0
            ? linearSrgbToDisplay(pow(display_linear, vec3(1.0 / safe_gamma)))
            : cameraNativeDisplay
                ? applyCameraDisplayGamma(display_linear, 1.0 / safe_gamma)
                : pow(display_linear, vec3(1.0 / safe_gamma));
        // B&W joins the print fork as a neutral grey base. Without a print LUT
        // the post-gamma neutralization below keeps the no-LUT render bit for
        // bit; with a print LUT the paper base tint must survive.
        if (u_mode != 0) {
            base_display = vec3(getLuma(base_display));
        }
        vec3 final_rgb = base_display;
        if (hasPrintLut) {
            vec3 print_linear;
            if (u_film_polarity != 0) {
                print_linear = pow(max(work, vec3(0.0)), vec3(1.0 / safe_gamma));
                if (u_mode != 0) {
                    print_linear = vec3(getLuma(print_linear));
                }
            } else {
                vec3 unrolled = cameraNativeDisplay
                    ? applyCameraDisplayGammaUnclamped(max(work, vec3(0.0)), 1.0 / safe_gamma)
                    : pow(max(work, vec3(0.0)), vec3(1.0 / safe_gamma));
                if (u_mode != 0) {
                    unrolled = vec3(getLuma(unrolled));
                }
                print_linear = vec3(
                    srgbToLinearChannelUnclamped(unrolled.r),
                    srgbToLinearChannelUnclamped(unrolled.g),
                    srgbToLinearChannelUnclamped(unrolled.b)
                );
            }
            vec3 lut_in = encodePrintCineonHeadroom(print_linear);
            vec3 print_display;
            if (u_lut_is_1d == 1) {
                vec3 domain_value = normalizeLutDomain(lut_in);
                float lut_size = float(textureSize(u_lut1d, 0).x);
                print_display.r = texture(u_lut1d, vec2(lutTextureCoord(domain_value.r, lut_size), 0.5)).r;
                print_display.g = texture(u_lut1d, vec2(lutTextureCoord(domain_value.g, lut_size), 0.5)).g;
                print_display.b = texture(u_lut1d, vec2(lutTextureCoord(domain_value.b, lut_size), 0.5)).b;
            } else {
                print_display = sampleTetrahedralLut3D(lut_in);
            }
            final_rgb = applyPrintFinish(mix(base_display, print_display, u_lut_opacity));
        }
        // The Tone Curve sits between the Printer Lights and the Aesthetics
        // stage, exactly where the panel puts it.
        final_rgb = applyToneCurves(final_rgb);
        final_rgb = applyPostGammaAdjustments(final_rgb);
        // Without a print LUT, B&W stays strictly R == G == B after every
        // channel-wise adjustment. An active print LUT keeps its paper tint.
        if (u_mode != 0 && !hasPrintLut) {
            final_rgb = vec3(getLuma(final_rgb));
        }
        if (u_has_lut == 1 && u_lut_stage == 0) {
            vec3 lut_in = clamp(final_rgb, 0.0, 1.0);
            vec3 look_color;
            if (u_lut_is_1d == 1) {
                vec3 domain_value = normalizeLutDomain(lut_in);
                float lut_size = float(textureSize(u_lut1d, 0).x);
                look_color.r = texture(u_lut1d, vec2(lutTextureCoord(domain_value.r, lut_size), 0.5)).r;
                look_color.g = texture(u_lut1d, vec2(lutTextureCoord(domain_value.g, lut_size), 0.5)).g;
                look_color.b = texture(u_lut1d, vec2(lutTextureCoord(domain_value.b, lut_size), 0.5)).b;
            } else {
                look_color = sampleTetrahedralLut3D(lut_in);
            }
            final_rgb = mix(final_rgb, look_color, u_lut_opacity);
        }

        // The Film Area selection changes analysis only: pixels inside and
        // outside it render identically. Whitening the rebate is the sprocket
        // tool's job and always follows its colour-similarity mask.
        bool sprocket_configured = u_sprocket_uv.x >= 0.0 || u_has_sprocket_target_color != 0;
        if (sprocket_configured) {
            bool has_visible_border = distance(u_calib_pts[0], vec2(0.0, 0.0)) > 0.001
                || distance(u_calib_pts[1], vec2(1.0, 0.0)) > 0.001
                || distance(u_calib_pts[2], vec2(1.0, 1.0)) > 0.001
                || distance(u_calib_pts[3], vec2(0.0, 1.0)) > 0.001;
            bool apply_sprocket_mask = false;
            if (has_visible_border) {
                apply_sprocket_mask = !insideFilmArea(oriented_uv);
            } else {
                vec2 effective_sprocket_uv = u_sprocket_uv.x >= 0.0 ? u_sprocket_uv : vec2(0.5, 0.05);
                float horizontal_edge = min(effective_sprocket_uv.x, 1.0 - effective_sprocket_uv.x);
                float vertical_edge = min(effective_sprocket_uv.y, 1.0 - effective_sprocket_uv.y);
                bool sampled_horizontal_edge = vertical_edge <= horizontal_edge;
                float sampled_edge = sampled_horizontal_edge ? vertical_edge : horizontal_edge;
                float edge_band = clamp(sampled_edge * 1.75, 0.16, 0.24);
                float pixel_edge = sampled_horizontal_edge
                    ? min(oriented_uv.y, 1.0 - oriented_uv.y)
                    : min(oriented_uv.x, 1.0 - oriented_uv.x);
                apply_sprocket_mask = pixel_edge <= edge_band;
            }
            if (apply_sprocket_mask) {
                final_rgb = mix(final_rgb, vec3(1.0), mask);
                mask = 1.0;
            }
        }

        if (u_scope_warning != 0) {
            float preview_luma = getLuma(final_rgb);
            if ((u_scope_warning & 1) != 0 && preview_luma <= u_shadow_threshold) {
                final_rgb = mix(final_rgb, vec3(0.05, 0.34, 1.0), 0.78);
                mask = 1.0;
            } else if ((u_scope_warning & 2) != 0 && preview_luma >= u_highlight_threshold) {
                final_rgb = mix(final_rgb, vec3(1.0, 0.12, 0.06), 0.78);
                mask = 1.0;
            }
        }
        
        // Density normalization, user gamma, post-gamma controls, and LUTs
        // already form a display-referred sRGB signal. Do not apply an OETF a
        // second time here.
        // Alpha carries the sprocket/clipping guard the Detail stage reads: it
        // has to leave the frame border and the clipping preview alone.
        outColor = vec4(clamp(final_rgb, 0.0, 1.0), mix(1.0, mask, float(u_alpha_guard)));
    }`;

    function createShader(gl, type, source) {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
            if (gl.isContextLost()) {
                gl.deleteShader(shader);
                return null;
            }
            const info = gl.getShaderInfoLog(shader) || "Unknown GLSL compilation error";
            if (!quiet) {
                console.error("Shader compilation error:", info);
                showToast("Shader error: " + info.substring(0, 160), "error");
            }
            gl.deleteShader(shader);
            return null;
        }
        return shader;
    }

    const vs = createShader(gl, gl.VERTEX_SHADER, vsSource);
    const fs = createShader(gl, gl.FRAGMENT_SHADER, fsSource);
    if (!vs || !fs) return false;

    shaderProgram = gl.createProgram();
    if (!shaderProgram) {
        if (!quiet) showToast("WebGL shader program could not be created.", "error");
        return false;
    }
    gl.attachShader(shaderProgram, vs);
    gl.attachShader(shaderProgram, fs);
    gl.linkProgram(shaderProgram);
    if (!gl.getProgramParameter(shaderProgram, gl.LINK_STATUS)) {
        const info = gl.getProgramInfoLog(shaderProgram) || "Unknown WebGL link error";
        if (!quiet) {
            console.error("Shader link error:", info);
            showToast("Shader link error: " + info.substring(0, 160), "error");
        }
        gl.deleteProgram(shaderProgram);
        shaderProgram = null;
        return false;
    }

    const posLoc = gl.getAttribLocation(shaderProgram, "a_position");
    const texLoc = gl.getAttribLocation(shaderProgram, "a_texcoord");

    u_base_density_loc = gl.getUniformLocation(shaderProgram, "u_base_density");
    u_dmin_loc = gl.getUniformLocation(shaderProgram, "u_dmin");
    u_dmax_loc = gl.getUniformLocation(shaderProgram, "u_dmax");
    u_dmin_trim_loc = gl.getUniformLocation(shaderProgram, "u_dmin_trim");
    u_dmax_trim_loc = gl.getUniformLocation(shaderProgram, "u_dmax_trim");
    u_master_exposure_loc = gl.getUniformLocation(shaderProgram, "u_master_exposure");
    u_exposure_loc = gl.getUniformLocation(shaderProgram, "u_exposure");
    u_gamma_loc = gl.getUniformLocation(shaderProgram, "u_gamma");
    u_contrast_loc = gl.getUniformLocation(shaderProgram, "u_contrast");
    u_saturation_loc = gl.getUniformLocation(shaderProgram, "u_saturation");
    u_temperature_loc = gl.getUniformLocation(shaderProgram, "u_temperature");
    u_tint_loc = gl.getUniformLocation(shaderProgram, "u_tint");
    u_mode_loc = gl.getUniformLocation(shaderProgram, "u_mode");
    u_invert_enabled_loc = gl.getUniformLocation(shaderProgram, "u_invert_enabled");
    u_film_polarity_loc = gl.getUniformLocation(shaderProgram, "u_film_polarity");
    u_positive_preprocess_enabled_loc = gl.getUniformLocation(shaderProgram, "u_positive_preprocess_enabled");
    u_positive_black_floor_loc = gl.getUniformLocation(shaderProgram, "u_positive_black_floor");
    u_positive_wb_gain_loc = gl.getUniformLocation(shaderProgram, "u_positive_wb_gain");
    u_positive_exposure_ev_loc = gl.getUniformLocation(shaderProgram, "u_positive_exposure_ev");
    u_positive_shadow_lift_loc = gl.getUniformLocation(shaderProgram, "u_positive_shadow_lift");
    u_positive_highlight_rolloff_loc = gl.getUniformLocation(shaderProgram, "u_positive_highlight_rolloff");
    u_legacy_pipeline_loc = gl.getUniformLocation(shaderProgram, "u_legacy_pipeline");
    u_capture_corrected_pipeline_loc = gl.getUniformLocation(shaderProgram, "u_capture_corrected_pipeline");
    u_high_quality_sampling_loc = gl.getUniformLocation(shaderProgram, "u_high_quality_sampling");
    u_preview_texture_scale_loc = gl.getUniformLocation(shaderProgram, "u_preview_texture_scale");
    u_preview_texture_linear_loc = gl.getUniformLocation(shaderProgram, "u_preview_texture_linear");
    u_visualize_spots_loc = gl.getUniformLocation(shaderProgram, "u_visualize_spots");
    u_visualize_spots_threshold_loc = gl.getUniformLocation(shaderProgram, "u_visualize_spots_threshold");
    u_geometry_uv_loc = gl.getUniformLocation(shaderProgram, "u_geometry_uv");
    u_highlights_loc = gl.getUniformLocation(shaderProgram, "u_highlights");
    u_shadows_loc = gl.getUniformLocation(shaderProgram, "u_shadows");
    u_lut3d_loc = gl.getUniformLocation(shaderProgram, "u_lut3d");
    u_lut1d_loc = gl.getUniformLocation(shaderProgram, "u_lut1d");
    u_lut_opacity_loc = gl.getUniformLocation(shaderProgram, "u_lut_opacity");
    u_has_lut_loc = gl.getUniformLocation(shaderProgram, "u_has_lut");
    u_lut_is_1d_loc = gl.getUniformLocation(shaderProgram, "u_lut_is_1d");
    u_lut_stage_loc = gl.getUniformLocation(shaderProgram, "u_lut_stage");
    u_lut_domain_min_loc = gl.getUniformLocation(shaderProgram, "u_lut_domain_min");
    u_lut_domain_max_loc = gl.getUniformLocation(shaderProgram, "u_lut_domain_max");
    u_print_paper_tint_loc = gl.getUniformLocation(shaderProgram, "u_print_paper_tint");
    u_print_contrast_loc = gl.getUniformLocation(shaderProgram, "u_print_contrast");
    u_image_loc = gl.getUniformLocation(shaderProgram, "u_image");
    u_crop_loc = gl.getUniformLocation(shaderProgram, "u_crop");
    u_perspective_loc = gl.getUniformLocation(shaderProgram, "u_perspective");
    u_lens_distortion_loc = gl.getUniformLocation(shaderProgram, "u_lens_distortion");
    u_sprocket_uv_loc = gl.getUniformLocation(shaderProgram, "u_sprocket_uv");
    u_sprocket_tolerance_loc = gl.getUniformLocation(shaderProgram, "u_sprocket_tolerance");
    u_sprocket_feather_loc = gl.getUniformLocation(shaderProgram, "u_sprocket_feather");
    u_sprocket_target_color_loc = gl.getUniformLocation(shaderProgram, "u_sprocket_target_color");
    u_has_sprocket_target_color_loc = gl.getUniformLocation(shaderProgram, "u_has_sprocket_target_color");
    u_calib_pts_loc = gl.getUniformLocation(shaderProgram, "u_calib_pts[0]");
    u_scope_warning_loc = gl.getUniformLocation(shaderProgram, "u_scope_warning");
    u_shadow_threshold_loc = gl.getUniformLocation(shaderProgram, "u_shadow_threshold");
    u_highlight_threshold_loc = gl.getUniformLocation(shaderProgram, "u_highlight_threshold");
    u_curve_lut_loc = gl.getUniformLocation(shaderProgram, "u_curve_lut");
    u_has_curve_loc = gl.getUniformLocation(shaderProgram, "u_has_curve");
    u_alpha_guard_loc = gl.getUniformLocation(shaderProgram, "u_alpha_guard");
    u_positive_to_display_loc = gl.getUniformLocation(shaderProgram, "u_positive_to_display");
    u_camera_native_display_loc = gl.getUniformLocation(shaderProgram, "u_camera_native_display");
    u_negative_unmix_loc = gl.getUniformLocation(shaderProgram, "u_negative_unmix");
    u_has_negative_unmix_loc = gl.getUniformLocation(shaderProgram, "u_has_negative_unmix");
    u_unmix_midtone_gamma_loc = gl.getUniformLocation(shaderProgram, "u_unmix_midtone_gamma");
    
    gl.getExtension("OES_texture_float_linear");
    probePreviewTextureSupport();

    vao = gl.createVertexArray();
    gl.bindVertexArray(vao);

    posBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, posBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

    texBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, texBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(texLoc);
    gl.vertexAttribPointer(texLoc, 2, gl.FLOAT, false, 0, 0);

    tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

    // Setup FBO for Histogram
    fboTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, fboTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, HIST_W, HIST_H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, fboTex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    // Sampler placeholders. They live on a texture unit the render paths never
    // use, so binding them cannot disturb the picture or the LUTs.
    const placeholder = new Uint8Array([0, 0, 0, 255]);
    gl.activeTexture(gl.TEXTURE7);
    emptyTexture2d = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, emptyTexture2d);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, placeholder);
    emptyTexture3d = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_3D, emptyTexture3d);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage3D(
        gl.TEXTURE_3D, 0, gl.RGBA8, 1, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, placeholder
    );
    gl.activeTexture(gl.TEXTURE0);

    initDetailStagePrograms(createShader);

    webGLInitialized = true;
    webGLContextLost = false;
    previewCanvas.dataset.webglState = 'ready';
    return true;
}

const WEBGL_RECOVERY_WATCHDOG_MS = 3000;
// One replacement plus two backoff retries.
const WEBGL_MAX_REBUILD_ATTEMPTS = 3;
const WEBGL_MAX_RESTORE_RETRIES = 2;

function bindPreviewCanvasWebGLEvents() {
    if (!previewCanvas || previewCanvas.dataset.webglEventsBound === 'true') return;
    previewCanvas.dataset.webglEventsBound = 'true';
    previewCanvas.addEventListener('webglcontextlost', onWebGLContextLost, false);
    previewCanvas.addEventListener('webglcontextrestored', onWebGLContextRestored, false);
}

function webGLContextAvailable() {
    return Boolean(gl) && webGLInitialized && !webGLContextLost && !gl.isContextLost();
}

function activeWebGLFrameUsesPlaceholder() {
    return !activeId
        || missingFileId === activeId
        || activeFrameKeepsRollAnchorNegative;
}

function revealPreviewCanvasIfReady(
    targetId = activeId,
    token = currentImageRequestToken
) {
    if (!targetId || targetId !== activeId) return false;
    if (token !== currentImageRequestToken) return false;
    if (!webGLContextAvailable() || activeWebGLFrameUsesPlaceholder()) return false;
    previewCanvas.style.display = 'block';
    hideThumbnailPlaceholder();
    hideWebGLRecoveryNotice();
    if (previewCanvas.dataset.webglState !== 'ready') {
        previewCanvas.dataset.webglState = 'ready';
        webGLRebuildAttempts = 0;
        webGLRestoreAttempts = 0;
    }
    clearWebGLRestoreWatchdog();
    return true;
}

function hideWebGLRecoveryNotice() {
    const notice = document.getElementById('webgl-recovery-ui');
    if (!notice) return;
    notice.classList.remove('is-visible');
    notice.setAttribute('aria-hidden', 'true');
    notice.dataset.state = 'hidden';
}

function showWebGLRecoveryNotice(state) {
    const notice = document.getElementById('webgl-recovery-ui');
    if (!notice) return;
    const failed = state === 'failed';
    const title = document.getElementById('webgl-recovery-title');
    const message = document.getElementById('webgl-recovery-message');
    const titleKey = failed ? 'develop.webglUnavailableTitle' : 'develop.webglRecoveringTitle';
    const messageKey = failed ? 'develop.webglUnavailableMessage' : 'develop.webglRecoveringMessage';
    if (title) {
        title.dataset.i18n = titleKey;
        title.textContent = i18nText(titleKey);
    }
    if (message) {
        message.dataset.i18n = messageKey;
        message.textContent = i18nText(messageKey);
    }
    notice.dataset.state = state;
    notice.classList.add('is-visible');
    notice.setAttribute('aria-hidden', 'false');
}

function clearWebGLRestoreWatchdog() {
    if (webGLRestoreWatchdog !== null) {
        window.clearTimeout(webGLRestoreWatchdog);
        webGLRestoreWatchdog = null;
    }
}

function failWebGLRecovery(reason) {
    clearWebGLRestoreWatchdog();
    webGLContextLost = true;
    webGLInitialized = false;
    if (previewCanvas) {
        previewCanvas.dataset.webglState = 'failed';
        previewCanvas.style.display = 'none';
    }
    showWebGLRecoveryNotice('failed');
    console.error('WebGL preview recovery failed', reason);
}

function onWebGLContextLost(event) {
    if (event.target !== previewCanvas) return;
    event.preventDefault();
    clearWebGLRestoreWatchdog();
    webGLContextEpoch += 1;
    webGLContextLost = true;
    webGLInitialized = false;
    renderRequested = false;
    webGLRestoreAttempts = 0;
    previewResolutionAttempts.clear();
    previewCanvas.dataset.webglState = 'lost';
    // Hiding the canvas is what removes Chromium's white "Sad Canvas" surface
    // from the viewport. The thumbnail keeps the current frame visible until
    // the replacement context can draw again.
    previewCanvas.style.display = 'none';
    const fallback = activeId ? getThumbnailSrc(activeId) : null;
    if (!activeWebGLFrameUsesPlaceholder() && fallback) {
        showThumbnailPlaceholder(fallback, {
            rendered: autoInvertAppliedActiveImage
                && (proxyHasAnalyzedBase || currentFilmPolarity === 'positive'),
        });
    }
    showWebGLRecoveryNotice('recovering');
    console.warn('WebGL context lost; preview recovery started', {
        stage: 'webgl_context_lost',
        imageId: activeId,
        proxyLongEdge: Math.max(proxyWidth, proxyHeight),
    });
    webGLRestoreWatchdog = window.setTimeout(() => {
        webGLRestoreWatchdog = null;
        void rebuildPreviewCanvasAfterContextLoss('restore_timeout');
    }, WEBGL_RECOVERY_WATCHDOG_MS);
}

function onWebGLContextRestored(event) {
    if (event.target !== previewCanvas) return;
    clearWebGLRestoreWatchdog();
    webGLContextEpoch += 1;
    webGLContextLost = false;
    webGLInitialized = false;
    discardWebGLResourcesForRestore();
    // initWebGL re-probes RGBA16F/mipmap support for this replacement context.
    const initialized = initWebGL({ quiet: true });
    if (!initialized) {
        webGLContextLost = true;
        if (webGLRebuildAttempts < WEBGL_MAX_REBUILD_ATTEMPTS) {
            scheduleWebGLRebuild(700 * (webGLRebuildAttempts + 1), 'restore_init_failed');
        } else {
            failWebGLRecovery('context restored but WebGL could not be initialized');
        }
        return;
    }
    previewCanvas.dataset.webglState = 'restored';
    console.info('WebGL context restored; rebuilding preview resources', {
        stage: 'webgl_context_restored',
        imageId: activeId,
    });
    void restorePreviewAfterWebGLRestore();
}

function scheduleWebGLRebuild(delayMs, reason) {
    clearWebGLRestoreWatchdog();
    webGLRestoreWatchdog = window.setTimeout(() => {
        webGLRestoreWatchdog = null;
        void rebuildPreviewCanvasAfterContextLoss(reason);
    }, delayMs);
}

function scheduleWebGLRestoreRetry(delayMs) {
    clearWebGLRestoreWatchdog();
    webGLRestoreWatchdog = window.setTimeout(() => {
        webGLRestoreWatchdog = null;
        void restorePreviewAfterWebGLRestore();
    }, delayMs);
}

async function rebuildPreviewCanvasAfterContextLoss(reason) {
    if (!webGLContextLost || webGLRecoveryInFlight) return;
    if (webGLRebuildAttempts >= WEBGL_MAX_REBUILD_ATTEMPTS) {
        failWebGLRecovery(reason);
        return;
    }
    webGLRebuildAttempts += 1;
    webGLRecoveryInFlight = true;
    try {
        const previousCanvas = previewCanvas;
        const replacement = previousCanvas.cloneNode(false);
        replacement.removeAttribute('data-webgl-events-bound');
        replacement.removeAttribute('data-webgl-interactions-bound');
        replacement.dataset.webglRebuildAttempt = String(webGLRebuildAttempts);
        previousCanvas.replaceWith(replacement);
        previewCanvas = replacement;
        discardWebGLResourcesForRestore();
        previewCanvas.style.display = 'none';
        previewCanvas.style.backgroundColor = '#050506';
        bindPreviewCanvasWebGLEvents();
        bindPreviewCanvasInteractions();
        webGLContextLost = false;
        const initialized = initWebGL({ quiet: true });
        if (!initialized) {
            webGLContextLost = true;
            if (webGLRebuildAttempts < WEBGL_MAX_REBUILD_ATTEMPTS) {
                scheduleWebGLRebuild(800 * webGLRebuildAttempts, `${reason}_retry`);
            } else {
                failWebGLRecovery(reason);
            }
            return;
        }
        console.info('WebGL canvas rebuilt after context loss', {
            stage: 'webgl_canvas_rebuilt',
            attempt: webGLRebuildAttempts,
            reason,
        });
        previewCanvas.dataset.webglState = 'rebuilt';
        await restorePreviewAfterWebGLRestore();
    } finally {
        webGLRecoveryInFlight = false;
    }
}

async function restorePreviewAfterWebGLRestore() {
    if (!webGLContextAvailable()) return;
    const targetId = activeId;
    const token = currentImageRequestToken;
    const contextEpoch = webGLContextEpoch;
    const finishPlaceholderRecovery = () => {
        hideWebGLRecoveryNotice();
        previewCanvas.dataset.webglState = 'ready';
        webGLRebuildAttempts = 0;
        webGLRestoreAttempts = 0;
        return true;
    };
    const exitForChangedFrame = () => {
        if (!webGLContextAvailable()) return false;
        return activeWebGLFrameUsesPlaceholder() ? finishPlaceholderRecovery() : false;
    };
    if (!targetId || missingFileId === targetId || activeFrameKeepsRollAnchorNegative) {
        return finishPlaceholderRecovery();
    }

    let restored = false;
    if (activeProxyIsFull && proxyPixels && proxyWidth > 0 && proxyHeight > 0) {
        try {
            if (tex) {
                gl.deleteTexture(tex);
                tex = null;
            }
            tex = createPreviewTextureFromPixels(proxyPixels, proxyWidth, proxyHeight);
            proxyTextureRevision += 1;
            updateCanvasTransform(proxyWidth, proxyHeight);
            restored = true;
        } catch (error) {
            console.warn('Could not re-upload the retained proxy after context restore', error);
        }
    }

    if (!restored) {
        const pendingPrepare = proxyPreparePromises.get(targetId)?.promise;
        if (pendingPrepare) {
            try {
                await pendingPrepare;
            } catch (error) {
                console.debug('Proxy preparation waiting for WebGL recovery failed', error);
            }
            if (contextEpoch !== webGLContextEpoch) return false;
            if (token !== currentImageRequestToken || targetId !== activeId) {
                return exitForChangedFrame();
            }
            if (activeWebGLFrameUsesPlaceholder()) return finishPlaceholderRecovery();
        }
        const pendingDisplay = proxyDisplayPromises.get(targetId)?.promise;
        if (pendingDisplay) {
            try {
                restored = Boolean(await pendingDisplay);
            } catch (error) {
                console.debug('Proxy display waiting for WebGL recovery failed', error);
            }
            if (contextEpoch !== webGLContextEpoch) return false;
            if (token !== currentImageRequestToken || targetId !== activeId) {
                return exitForChangedFrame();
            }
            if (activeWebGLFrameUsesPlaceholder()) return finishPlaceholderRecovery();
        }
    }

    if (!restored && webGLContextAvailable()) {
        try {
            await ensureProxyPrepared(targetId);
        } catch (error) {
            console.debug('Proxy preparation during WebGL recovery failed', error);
        }
        if (contextEpoch !== webGLContextEpoch) return false;
        if (token !== currentImageRequestToken || targetId !== activeId) {
            return exitForChangedFrame();
        }
        if (!webGLContextAvailable()) return false;
        if (activeWebGLFrameUsesPlaceholder()) return finishPlaceholderRecovery();
        try {
            restored = await loadProxyImage(token, current_geom);
        } catch (error) {
            console.warn('Could not reload the proxy after context restore', error);
        }
        if (contextEpoch !== webGLContextEpoch) return false;
    }
    if (!webGLContextAvailable()) return;
    if (token !== currentImageRequestToken || targetId !== activeId) {
        return exitForChangedFrame();
    }
    if (activeWebGLFrameUsesPlaceholder()) return finishPlaceholderRecovery();
    if (!restored) {
        if (webGLRestoreAttempts < WEBGL_MAX_RESTORE_RETRIES) {
            webGLRestoreAttempts += 1;
            scheduleWebGLRestoreRetry(700 * webGLRestoreAttempts);
        } else {
            failWebGLRecovery('preview proxy could not be restored');
        }
        return false;
    }

    const params = saveCurrentState();
    if (params?.lut_id || params?.lut_path) {
        try {
            await restoreLutForImage(params, { targetId, token });
        } catch (error) {
            console.warn('Could not restore the LUT after WebGL recovery', error);
        }
        if (contextEpoch !== webGLContextEpoch) return false;
    }
    if (!webGLContextAvailable()) return false;
    if (token !== currentImageRequestToken || targetId !== activeId) {
        return exitForChangedFrame();
    }
    if (activeWebGLFrameUsesPlaceholder()) return finishPlaceholderRecovery();
    if (proxyWidth > 0 && proxyHeight > 0) updateCanvasTransform(proxyWidth, proxyHeight);
    renderWebGL();
    if (!revealPreviewCanvasIfReady(targetId, token)) {
        return activeWebGLFrameUsesPlaceholder() ? finishPlaceholderRecovery() : false;
    }
    if (activeProxyIsFull) hasProcessedActiveImage = true;
    hideWebGLRecoveryNotice();
    previewCanvas.dataset.webglState = 'ready';
    webGLRebuildAttempts = 0;
    webGLRestoreAttempts = 0;
    schedulePreviewResolutionRefresh();
    return true;
}

// ==========================================
// Develop Detail stage (WebGL mirror of the Rust detail pipeline)
// ==========================================
//
// Sharpening, Texture, Clarity and Dehaze are spatial operations, so the
// preview runs them as a pass chain on top of the base Develop render:
//
//   base (curve included) -> Gaussian scales -> downscaled clarity/haze -> combine
//
// Every expression mirrors src/core_math.rs. The radii are quoted at
// DETAIL_REFERENCE_LONG_EDGE and converted into the pixels this render really
// produces, which is what keeps the preview proxy and a full-resolution export
// showing the same amount of detail work.

const DETAIL_REFERENCE_LONG_EDGE = 2560;
const DETAIL_MAX_TARGET_LONG_EDGE = 4096;
const DETAIL_MIN_SIGMA = 0.4;
const DETAIL_FINE_SIGMA = 0.6;
const DETAIL_TEXTURE_SIGMA = 1.6;
const DETAIL_CLARITY_EDGE_RATIO = 0.012;
const DETAIL_LOCAL_DOWNSCALE = 4;
const DETAIL_DEHAZE_EDGE_RATIO = 1 / 16;

let detailPrograms = null;
let detailVaos = null;
let detailFloatSupported = false;
// Two fixed sets of render targets: the preview and the stored thumbnail. Each
// one is reallocated only when its own size changes, so a crop drag cannot make
// the preview's textures churn.
// The full-size chain and the quarter-size one keep separate target sets: they
// are different sizes, and sharing a set would reallocate the texture the
// current pass is reading from.
const DETAIL_TARGET_SCOPES = ['preview', 'preview-reduced', 'thumbnail', 'thumbnail-reduced'];
const detailTargets = {};
const detailTargetSizes = {};
const detailIdleFrameCounts = {};
for (const scope of DETAIL_TARGET_SCOPES) {
    detailTargets[scope] = new Map();
    detailTargetSizes[scope] = '';
    detailIdleFrameCounts[scope] = 0;
}

function detailShaders() {
    const detailVertexSource = `#version 300 es
    in vec4 a_position;
    in vec2 a_texcoord;
    out vec2 v_texcoord;
    void main() {
        gl_Position = a_position;
        v_texcoord = a_texcoord;
    }`;

    const blurFragmentSource = `#version 300 es
    precision highp float;
    in vec2 v_texcoord;
    out vec4 outColor;
    uniform mediump sampler2D u_source;
    uniform vec2 u_step;
    uniform float u_sigma;
    uniform int u_radius;
    // 0: Gaussian over RGB, 1: minimum of the red channel, 2: box average of
    // the red channel. The blur, the dark channel and the transmission
    // smoothing all share the kernel radius rule of the CPU renderer.
    uniform int u_mode;
    void main() {
        vec4 center = texture(u_source, v_texcoord);
        if (u_mode == 1) {
            float minimum = 1.0;
            for (int index = -u_radius; index <= u_radius; index++) {
                minimum = min(minimum, texture(u_source, v_texcoord + u_step * float(index)).r);
            }
            outColor = vec4(minimum, 0.0, 0.0, center.a);
            return;
        }
        if (u_mode == 2) {
            float total = 0.0;
            for (int index = -u_radius; index <= u_radius; index++) {
                total += texture(u_source, v_texcoord + u_step * float(index)).r;
            }
            outColor = vec4(total / float(2 * u_radius + 1), 0.0, 0.0, center.a);
            return;
        }
        vec3 total = vec3(0.0);
        float normalization = sqrt(6.283185307179586) * u_sigma;
        for (int index = -u_radius; index <= u_radius; index++) {
            float distance = float(index);
            float weight = exp(-(distance * distance) / (2.0 * u_sigma * u_sigma)) / normalization;
            total += texture(u_source, v_texcoord + u_step * distance).rgb * weight;
        }
        outColor = vec4(total, center.a);
    }`;

    const downscaleFragmentSource = `#version 300 es
    precision highp float;
    in vec2 v_texcoord;
    out vec4 outColor;
    uniform mediump sampler2D u_source;
    uniform vec2 u_source_texel;
    uniform float u_offset;
    // 0: box average of the four quadrant taps, 1: their minimum per channel.
    uniform int u_mode;
    void main() {
        vec2 offset = u_source_texel * u_offset;
        vec4 top_left = texture(u_source, v_texcoord + vec2(-offset.x, -offset.y));
        vec4 top_right = texture(u_source, v_texcoord + vec2(offset.x, -offset.y));
        vec4 bottom_left = texture(u_source, v_texcoord + vec2(-offset.x, offset.y));
        vec4 bottom_right = texture(u_source, v_texcoord + vec2(offset.x, offset.y));
        if (u_mode == 1) {
            float minimum = min(min(min(top_left.r, top_left.g), top_left.b),
                                min(min(top_right.r, top_right.g), top_right.b));
            minimum = min(minimum, min(min(bottom_left.r, bottom_left.g), bottom_left.b));
            minimum = min(minimum, min(min(bottom_right.r, bottom_right.g), bottom_right.b));
            outColor = vec4(minimum, 0.0, 0.0, top_left.a);
            return;
        }
        outColor = vec4((top_left.rgb + top_right.rgb + bottom_left.rgb + bottom_right.rgb) * 0.25, top_left.a);
    }`;

    const combineFragmentSource = `#version 300 es
    precision highp float;
    in vec2 v_texcoord;
    out vec4 outColor;
    uniform mediump sampler2D u_base;
    uniform mediump sampler2D u_fine;
    uniform mediump sampler2D u_texture_blur;
    uniform mediump sampler2D u_coarse;
    uniform mediump sampler2D u_clarity;
    uniform mediump sampler2D u_transmission;
    uniform vec2 u_base_texel;
    // amount, radius, detail, masking
    uniform vec4 u_sharpen;
    // texture, clarity
    uniform vec2 u_presence;
    uniform float u_dehaze;
    uniform int u_has_fine;
    uniform int u_has_texture;
    uniform int u_has_coarse;
    uniform int u_has_clarity;
    uniform int u_has_transmission;
    // 0: the finished frame, 1: the sharpening mask, 2: the sharpening signal.
    uniform int u_preview_mode;

    float getLuma(vec3 color) {
        return dot(color, vec3(0.2126, 0.7152, 0.0722));
    }

    float smoothstepRange(float edge0, float edge1, float value) {
        float t = clamp((value - edge0) / max(edge1 - edge0, 1e-6), 0.0, 1.0);
        return t * t * (3.0 - 2.0 * t);
    }

    void main() {
        vec4 base_sample = texture(u_base, v_texcoord);
        vec3 base = base_sample.rgb;
        // Alpha carries the sprocket white-out and the clipping preview: those
        // are overlays, and the Detail stage has to leave them alone.
        float guard = 1.0 - clamp(base_sample.a, 0.0, 1.0);
        vec3 color = base;
        if (abs(u_dehaze) > 1e-4 && u_has_transmission == 1) {
            float dark = texture(u_transmission, v_texcoord).r;
            float omega = 0.95 * clamp(u_dehaze / 100.0, -1.0, 1.0);
            float transmission = clamp(1.0 - omega * clamp(dark, 0.0, 1.0), 0.2, 5.0);
            color = (base - 1.0) / max(transmission, 1e-3) + 1.0;
        }
        if (abs(u_presence.y) > 1e-4 && u_has_clarity == 1) {
            vec3 clarity = texture(u_clarity, v_texcoord).rgb;
            float midtone = clamp(1.0 - pow(2.0 * getLuma(clarity) - 1.0, 2.0), 0.0, 1.0);
            color += (base - clarity) * (u_presence.y / 100.0) * 0.8 * midtone * guard;
        }
        if (abs(u_presence.x) > 1e-4 && u_has_texture == 1) {
            vec3 texture_blur = texture(u_texture_blur, v_texcoord).rgb;
            color += (base - texture_blur) * (u_presence.x / 100.0) * 0.8 * guard;
        }
        // The mask is derived from the base render alone, so the mask view can
        // still show it before any Amount is dialled in.
        float maskWeight = 1.0;
        if (u_has_coarse == 1 || u_preview_mode == 1) {
            float left = getLuma(texture(u_base, v_texcoord - vec2(u_base_texel.x, 0.0)).rgb);
            float right = getLuma(texture(u_base, v_texcoord + vec2(u_base_texel.x, 0.0)).rgb);
            float up = getLuma(texture(u_base, v_texcoord - vec2(0.0, u_base_texel.y)).rgb);
            float down = getLuma(texture(u_base, v_texcoord + vec2(0.0, u_base_texel.y)).rgb);
            float gradient = abs(right - left) + abs(down - up);
            float masking = clamp(u_sharpen.w / 100.0, 0.0, 1.0);
            if (masking > 1e-4) {
                float threshold = 0.02 + masking * 0.30;
                maskWeight = smoothstepRange(threshold, threshold + 0.06, gradient);
            }
        }
        float sharpenLuma = 0.0;
        if (u_has_coarse == 1) {
            vec3 coarse = base - texture(u_coarse, v_texcoord).rgb;
            vec3 fine = u_has_fine == 1 ? base - texture(u_fine, v_texcoord).rgb : vec3(0.0);
            float detail_blend = clamp(u_sharpen.z / 100.0, 0.0, 1.0) * 0.75;
            vec3 sharpened = coarse + fine * detail_blend;
            color += sharpened * ((u_sharpen.x / 100.0) * 0.8 * maskWeight * guard);
            sharpenLuma = getLuma(sharpened);
        }
        if (u_preview_mode == 1) {
            // White where the sharpening reaches, black where it does not.
            outColor = vec4(vec3(maskWeight), 1.0);
            return;
        }
        if (u_preview_mode == 2) {
            // Amount, Radius and Detail: the sharpening signal itself, on the
            // mid grey field the same view uses in Lightroom. The Amount scales
            // it the way the real effect is scaled; the floor keeps the Radius
            // and Detail views readable while the Amount is still low.
            float view = max(u_sharpen.x / 100.0, 0.35) * 0.8 * maskWeight;
            outColor = vec4(vec3(clamp(0.5 + sharpenLuma * view * 4.0, 0.0, 1.0)), 1.0);
            return;
        }
        outColor = vec4(clamp(color, 0.0, 1.0), 1.0);
    }`;

    return {
        detailVertexSource,
        blurFragmentSource,
        downscaleFragmentSource,
        combineFragmentSource,
    };
}

function initDetailStagePrograms(compileShader) {
    const shaders = detailShaders();
    const build = (fragmentSource) => {
        const vertexShader = compileShader(gl, gl.VERTEX_SHADER, shaders.detailVertexSource);
        const fragmentShader = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSource);
        if (!vertexShader || !fragmentShader) return null;
        const program = gl.createProgram();
        gl.attachShader(program, vertexShader);
        gl.attachShader(program, fragmentShader);
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
            console.error('Detail shader link error:', gl.getProgramInfoLog(program));
            return null;
        }
        return program;
    };
    detailPrograms = {
        blur: build(shaders.blurFragmentSource),
        downscale: build(shaders.downscaleFragmentSource),
        combine: build(shaders.combineFragmentSource),
    };
    detailFloatSupported = Boolean(
        gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float')
    );
    detailVaos = {
        blur: createQuadVao(detailPrograms.blur),
        downscale: createQuadVao(detailPrograms.downscale),
        combine: createQuadVao(detailPrograms.combine),
    };
}

// Each program needs its own attribute bindings: attribute locations are
// per-program, and a VAO records them.
function createQuadVao(program) {
    if (!program) return null;
    const quadVao = gl.createVertexArray();
    gl.bindVertexArray(quadVao);
    const positionLocation = gl.getAttribLocation(program, 'a_position');
    const texcoordLocation = gl.getAttribLocation(program, 'a_texcoord');
    gl.bindBuffer(gl.ARRAY_BUFFER, posBuffer);
    gl.enableVertexAttribArray(positionLocation);
    gl.vertexAttribPointer(positionLocation, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, texBuffer);
    gl.enableVertexAttribArray(texcoordLocation);
    gl.vertexAttribPointer(texcoordLocation, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    return quadVao;
}

function releaseDetailTargets(scope) {
    const targets = detailTargets[scope];
    if (targets) {
        if (gl && !gl.isContextLost()) {
            for (const target of targets.values()) {
                gl.deleteTexture(target.texture);
                gl.deleteFramebuffer(target.framebuffer);
            }
        }
        targets.clear();
    }
    detailTargets[scope] = new Map();
    detailTargetSizes[scope] = '';
    detailIdleFrameCounts[scope] = 0;
    // The cached passes of that scope just lost their textures.
    detailStageCache.delete(scope);
}

function releasePreviewDetailTargets() {
    releaseDetailTargets('preview');
    releaseDetailTargets('preview-reduced');
}

function detailTargetSet(scope, width, height) {
    const key = `${width}x${height}`;
    if (detailTargetSizes[scope] !== key) releaseDetailTargets(scope);
    detailTargetSizes[scope] = key;
    return detailTargets[scope];
}

function ensureDetailTarget(scope, name, width, height) {
    if (!webGLContextAvailable()) return null;
    if (Math.max(width, height) > DETAIL_MAX_TARGET_LONG_EDGE) {
        console.warn('Detail target exceeds the preview memory ceiling', {
            scope,
            name,
            width,
            height,
            maxLongEdge: DETAIL_MAX_TARGET_LONG_EDGE,
        });
        return null;
    }
    const set = detailTargetSet(scope, width, height);
    let target = set.get(name);
    if (!target) {
        // Half floats where they can be rendered to: the Detail chain multiplies
        // its own intermediate values, and an 8-bit buffer would band.
        const internalFormat = detailFloatSupported ? gl.RGBA16F : gl.RGBA8;
        const pixelType = detailFloatSupported ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;
        const texture = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texImage2D(
            gl.TEXTURE_2D, 0, internalFormat, width, height, 0, gl.RGBA, pixelType, null
        );
        const framebuffer = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
        gl.framebufferTexture2D(
            gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0
        );
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        target = { texture, framebuffer, width, height };
        set.set(name, target);
    }
    return target;
}

function detailSliderValue(key) {
    const slider = sliders[key];
    if (!slider) return 0;
    return Number.parseFloat(slider.el.value) || 0;
}

function detailControlsAreActive() {
    return detailSliderValue('sharpeningAmount') > 0
        || detailSliderValue('texture') !== 0
        || detailSliderValue('clarity') !== 0
        || detailSliderValue('dehaze') !== 0;
}

function currentDetailSettings(renderedWidth, renderedHeight) {
    const longEdge = Math.max(renderedWidth, renderedHeight, 1);
    const scale = Math.min(8, Math.max(0.1, longEdge / DETAIL_REFERENCE_LONG_EDGE));
    const settings = {
        amount: detailSliderValue('sharpeningAmount'),
        radius: detailSliderValue('sharpeningRadius') || 1,
        detail: detailSliderValue('sharpeningDetail'),
        masking: detailSliderValue('sharpeningMasking'),
        texture: detailSliderValue('texture'),
        clarity: detailSliderValue('clarity'),
        dehaze: detailSliderValue('dehaze'),
        scale,
        longEdge,
    };
    settings.active = settings.amount > 0
        || settings.texture !== 0
        || settings.clarity !== 0
        || settings.dehaze !== 0;
    settings.fineSigma = Math.max(DETAIL_MIN_SIGMA, DETAIL_FINE_SIGMA * scale);
    settings.textureSigma = Math.max(DETAIL_MIN_SIGMA, DETAIL_TEXTURE_SIGMA * scale);
    settings.coarseSigma = Math.max(DETAIL_MIN_SIGMA, settings.radius * scale);
    const claritySigma = Math.max(
        DETAIL_MIN_SIGMA,
        (DETAIL_CLARITY_EDGE_RATIO * longEdge) / DETAIL_LOCAL_DOWNSCALE
    );
    settings.claritySigma = claritySigma;
    const dehazeWindow = Math.round(
        (DETAIL_DEHAZE_EDGE_RATIO * longEdge) / DETAIL_LOCAL_DOWNSCALE
    );
    settings.dehazeRadius = Math.min(64, Math.max(1, dehazeWindow));
    // Integer division, matching the CPU renderer's `(radius / 4).max(1)`.
    settings.dehazeSoften = Math.max(1, Math.floor(settings.dehazeRadius / 4));
    return settings;
}

function gaussianKernelRadius(sigma) {
    return Math.max(1, Math.ceil(2 * sigma));
}

function runDetailProgram(entry, framebuffer, width, height, uniforms) {
    if (!webGLContextAvailable() || !entry || !entry.program || !entry.vao) return false;
    gl.useProgram(entry.program);
    gl.bindVertexArray(entry.vao);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.viewport(0, 0, width, height);
    uniforms(entry.program);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    return true;
}

function blurDetailSource({
    scope,
    source,
    width,
    height,
    sigma,
    targetName,
    mode = 0,
    radius = null,
}) {
    const taps = radius === null ? gaussianKernelRadius(sigma) : radius;
    const passRadius = Math.min(taps, 64);
    let current = source;
    for (const [suffix, step] of [['h', [1 / width, 0]], ['v', [0, 1 / height]]]) {
        const target = ensureDetailTarget(scope, `${targetName}-${suffix}`, width, height);
        if (!target) return null;
        const ok = runDetailProgram(detailStageEntry('blur'), target.framebuffer, width, height, (program) => {
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, current.texture);
            gl.uniform1i(gl.getUniformLocation(program, 'u_source'), 0);
            gl.uniform2f(gl.getUniformLocation(program, 'u_step'), step[0], step[1]);
            gl.uniform1f(gl.getUniformLocation(program, 'u_sigma'), sigma);
            gl.uniform1i(gl.getUniformLocation(program, 'u_radius'), passRadius);
            gl.uniform1i(gl.getUniformLocation(program, 'u_mode'), mode);
        });
        if (!ok) return null;
        current = target;
    }
    return current;
}

function detailStageEntry(name) {
    if (!detailPrograms) return null;
    return { program: detailPrograms[name], vao: detailVaos?.[name] };
}

// Which blurs the chain needs. Amount drives the sharpening scales, and the Alt
// signal view asks for them even before an Amount is dialled in, so that its
// Radius and Detail views show the edge structure those sliders control.
function detailBlurWanted(settings, previewMode) {
    const forceEdges = previewMode === 2;
    return {
        fine: forceEdges || (settings.amount > 0 && settings.detail > 0),
        coarse: forceEdges || settings.amount > 0,
    };
}

// The blur passes of the chain. Their inputs are the base render and their own
// sigmas, never the Detail sliders, so a frame that only moves one of those
// sliders can reuse what is already in these targets.
function renderDetailBlurs(scopes, baseTarget, width, height, settings, previewMode = 0) {
    const scale = DETAIL_LOCAL_DOWNSCALE;
    const reducedWidth = Math.max(1, Math.ceil(width / scale));
    const reducedHeight = Math.max(1, Math.ceil(height / scale));
    const wanted = detailBlurWanted(settings, previewMode);

    let fineTarget = null;
    if (wanted.fine) {
        fineTarget = blurDetailSource({
            scope: scopes.full,
            source: baseTarget,
            width,
            height,
            sigma: settings.fineSigma,
            targetName: 'fine',
        });
    }
    let textureTarget = null;
    if (settings.texture !== 0) {
        textureTarget = blurDetailSource({
            scope: scopes.full,
            source: baseTarget,
            width,
            height,
            sigma: settings.textureSigma,
            targetName: 'texture',
        });
    }
    let coarseTarget = null;
    if (wanted.coarse) {
        coarseTarget = blurDetailSource({
            scope: scopes.full,
            source: baseTarget,
            width,
            height,
            sigma: settings.coarseSigma,
            targetName: 'coarse',
        });
    }

    let clarityTarget = null;
    let transmissionTarget = null;
    if (settings.clarity !== 0 || settings.dehaze !== 0) {
        const reduced = ensureDetailTarget(scopes.reduced, 'reduced', reducedWidth, reducedHeight);
        if (reduced) {
            runDetailProgram(detailStageEntry('downscale'), reduced.framebuffer, reducedWidth, reducedHeight, (program) => {
                gl.activeTexture(gl.TEXTURE0);
                gl.bindTexture(gl.TEXTURE_2D, baseTarget.texture);
                gl.uniform1i(gl.getUniformLocation(program, 'u_source'), 0);
                gl.uniform2f(
                    gl.getUniformLocation(program, 'u_source_texel'), 1 / width, 1 / height
                );
                gl.uniform1f(gl.getUniformLocation(program, 'u_offset'), 1 / scale);
                gl.uniform1i(gl.getUniformLocation(program, 'u_mode'), 0);
            });
            if (settings.clarity !== 0) {
                clarityTarget = blurDetailSource({
                    scope: scopes.reduced,
                    source: reduced,
                    width: reducedWidth,
                    height: reducedHeight,
                    sigma: settings.claritySigma,
                    targetName: 'clarity',
                });
            }
        }
        if (reduced && settings.dehaze !== 0) {
            const darkTarget = ensureDetailTarget(scopes.reduced, 'dark', reducedWidth, reducedHeight);
            if (darkTarget) {
                runDetailProgram(detailStageEntry('downscale'), darkTarget.framebuffer, reducedWidth, reducedHeight, (program) => {
                    gl.activeTexture(gl.TEXTURE0);
                    gl.bindTexture(gl.TEXTURE_2D, baseTarget.texture);
                    gl.uniform1i(gl.getUniformLocation(program, 'u_source'), 0);
                    gl.uniform2f(
                        gl.getUniformLocation(program, 'u_source_texel'), 1 / width, 1 / height
                    );
                    gl.uniform1f(gl.getUniformLocation(program, 'u_offset'), 1 / scale);
                    gl.uniform1i(gl.getUniformLocation(program, 'u_mode'), 1);
                });
                const windowed = blurDetailSource({
                    scope: scopes.reduced,
                    source: darkTarget,
                    width: reducedWidth,
                    height: reducedHeight,
                    sigma: 1,
                    radius: settings.dehazeRadius,
                    mode: 1,
                    targetName: 'dark-window',
                });
                transmissionTarget = blurDetailSource({
                    scope: scopes.reduced,
                    source: windowed || darkTarget,
                    width: reducedWidth,
                    height: reducedHeight,
                    sigma: 1,
                    radius: settings.dehazeSoften,
                    mode: 2,
                    targetName: 'transmission',
                });
            }
        }
    }

    return {
        fine: fineTarget,
        texture: textureTarget,
        coarse: coarseTarget,
        clarity: clarityTarget,
        transmission: transmissionTarget,
    };
}

// The combine pass reads the base render, the blur targets and the slider
// values, and writes the finished frame. `previewMode` swaps the finished frame
// for the grayscale views the Sharpening controls show while Alt is held:
// 1 draws the mask, 2 draws the sharpening signal, 0 draws the picture.
function renderDetailCombine(
    baseTarget, targetFramebuffer, width, height, settings, blurs, previewMode = 0
) {
    const { fine: fineTarget, texture: textureTarget, coarse: coarseTarget,
        clarity: clarityTarget, transmission: transmissionTarget } = blurs;

    const combined = runDetailProgram(
        detailStageEntry('combine'),
        targetFramebuffer,
        width,
        height,
        (program) => {
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, baseTarget.texture);
            gl.uniform1i(gl.getUniformLocation(program, 'u_base'), 0);
            gl.activeTexture(gl.TEXTURE1);
            gl.bindTexture(gl.TEXTURE_2D, (fineTarget || baseTarget).texture);
            gl.uniform1i(gl.getUniformLocation(program, 'u_fine'), 1);
            gl.activeTexture(gl.TEXTURE2);
            gl.bindTexture(gl.TEXTURE_2D, (textureTarget || baseTarget).texture);
            gl.uniform1i(gl.getUniformLocation(program, 'u_texture_blur'), 2);
            gl.activeTexture(gl.TEXTURE3);
            gl.bindTexture(gl.TEXTURE_2D, (coarseTarget || baseTarget).texture);
            gl.uniform1i(gl.getUniformLocation(program, 'u_coarse'), 3);
            gl.activeTexture(gl.TEXTURE4);
            gl.bindTexture(gl.TEXTURE_2D, (clarityTarget || baseTarget).texture);
            gl.uniform1i(gl.getUniformLocation(program, 'u_clarity'), 4);
            gl.activeTexture(gl.TEXTURE5);
            gl.bindTexture(gl.TEXTURE_2D, (transmissionTarget || baseTarget).texture);
            gl.uniform1i(gl.getUniformLocation(program, 'u_transmission'), 5);
            gl.uniform2f(gl.getUniformLocation(program, 'u_base_texel'), 1 / width, 1 / height);
            gl.uniform4f(
                gl.getUniformLocation(program, 'u_sharpen'),
                settings.amount, settings.radius, settings.detail, settings.masking
            );
            gl.uniform2f(
                gl.getUniformLocation(program, 'u_presence'), settings.texture, settings.clarity
            );
            gl.uniform1f(gl.getUniformLocation(program, 'u_dehaze'), settings.dehaze);
            gl.uniform1i(gl.getUniformLocation(program, 'u_has_fine'), fineTarget ? 1 : 0);
            gl.uniform1i(gl.getUniformLocation(program, 'u_has_texture'), textureTarget ? 1 : 0);
            gl.uniform1i(gl.getUniformLocation(program, 'u_has_coarse'), coarseTarget ? 1 : 0);
            gl.uniform1i(gl.getUniformLocation(program, 'u_has_clarity'), clarityTarget ? 1 : 0);
            gl.uniform1i(
                gl.getUniformLocation(program, 'u_has_transmission'), transmissionTarget ? 1 : 0
            );
            gl.uniform1i(gl.getUniformLocation(program, 'u_preview_mode'), previewMode);
        }
    );
    return combined;
}

function renderDetailStage(scopes, baseTarget, targetFramebuffer, width, height, settings) {
    const blurs = renderDetailBlurs(scopes, baseTarget, width, height, settings);
    return renderDetailCombine(
        baseTarget, targetFramebuffer, width, height, settings, blurs
    );
}

// The programs and their render targets have to exist before the first draw.
initWebGL();

let hasLUT = false;
let is1DLUT = false;
let lutTex = null;
let loadedLutReference = null;
let currentLutPath = null;
let currentLutId = null;
let currentLutDomain = 'display_srgb';
// Single-slot routing: built-in entries take the catalog's stage, external
// files take the stage implied by their selected input domain.
let currentLutStage = 'look';
let currentLutDomainMin = [0, 0, 0];
let currentLutDomainMax = [1, 1, 1];
let builtinLutCatalog = [];
let lutRequestSeq = 0;
let currentWorkingColorspace = 'linear-srgb';

function releaseLutTexture() {
    if (gl && !gl.isContextLost() && lutTex) gl.deleteTexture(lutTex);
    lutTex = null;
    loadedLutReference = null;
    hasLUT = false;
    is1DLUT = false;
    currentLutDomainMin = [0, 0, 0];
    currentLutDomainMax = [1, 1, 1];
    currentLutStage = 'look';
}

const WORKING_COLORSPACE_ALIASES = {
    srgb: 'linear-srgb',
    aces: 'linear-aces',
    acescg: 'linear-acescg',
    'linear-prophoto': 'linear-prophoto-rgb',
    prophoto: 'linear-prophoto-rgb',
    'adobe-rgb': 'linear-adobe-rgb',
    rec2020: 'linear-rec2020',
};

function normalizeWorkingColorspace(value) {
    const normalized = WORKING_COLORSPACE_ALIASES[String(value || '').toLowerCase()] || value;
    return selectColorspace?.querySelector(`option[value="${normalized}"]`) ? normalized : 'linear-srgb';
}

const selectColorspace = document.getElementById('select-colorspace');
const btnLoadLUT = document.getElementById('btn-load-lut');

selectColorspace.addEventListener('change', async (e) => {
    const previousColorspace = currentWorkingColorspace;
    try {
        pushUndoState();
        currentWorkingColorspace = e.target.value;
        // Density is always measured in the fixed linear-sRGB capture domain.
        // Working-space changes do not invalidate the proxy or base estimate.
        await updateBackendParams();
        renderWebGL();
    } catch(e) {
        currentWorkingColorspace = previousColorspace;
        e.target.value = previousColorspace;
        try {
            await updateBackendParams();
            renderWebGL();
        } catch (rollbackError) {
            console.error("Failed to restore working-space preference", rollbackError);
        }
        showToast("Failed to update working-space preference: " + e, "error");
        console.error(e);
    }
});

const selectBuiltinLut = document.getElementById('select-builtin-lut');
const selectLutDomain = document.getElementById('select-lut-domain');
const lutDomainField = document.getElementById('lut-domain-field');
const paperTintField = document.getElementById('paper-tint-field');
const printContrastField = document.getElementById('print-contrast-field');

function localizedBuiltinName(entry, languageKey) {
    const locale = i18n?.getLocale?.() || 'en';
    const localizedKey = locale === 'zh-CN' ? `${languageKey}_zh` : `${languageKey}_en`;
    const fallbackKey = locale === 'zh-CN' ? `${languageKey}_en` : `${languageKey}_zh`;
    return entry?.[localizedKey] || entry?.[fallbackKey] || '';
}

function renderBuiltinLutOptions() {
    const selected = currentLutId || selectBuiltinLut.value || '';
    selectBuiltinLut.replaceChildren();
    const empty = document.createElement('option');
    empty.value = '';
    empty.textContent = i18nText('develop.noBuiltinLut');
    selectBuiltinLut.appendChild(empty);
    const groups = new Map();
    const entries = Array.isArray(builtinLutCatalog) ? builtinLutCatalog : [];
    entries.forEach(entry => {
        if (!entry || typeof entry !== 'object' || !entry.id) return;
        let group = groups.get(entry.category);
        if (!group) {
            group = document.createElement('optgroup');
            group.label = localizedBuiltinName(entry, 'category_name')
                || entry.category
                || 'LUT';
            groups.set(entry.category, group);
            selectBuiltinLut.appendChild(group);
        }
        const option = document.createElement('option');
        option.value = entry.id;
        option.textContent = localizedBuiltinName(entry, 'name') || entry.id;
        option.dataset.stage = entry.stage === 'print' ? 'print' : 'look';
        option.dataset.defaultDomain = entry.default_domain || 'display_srgb';
        option.dataset.path = entry.path || '';
        option.dataset.license = entry.license || '';
        group.appendChild(option);
    });
    selectBuiltinLut.value = selected
        && Array.from(selectBuiltinLut.options).some(option => option.value === selected)
        ? selected
        : '';
}

async function initBuiltins() {
    try {
        const luts = await invoke('get_builtin_luts');
        builtinLutCatalog = Array.isArray(luts) ? luts : [];
        renderBuiltinLutOptions();
        if (hasLUT && currentLutPath) {
            const matched = builtinLutEntryForReference(currentLutPath);
            if (matched && normalizedLutPath(loadedLutReference) === normalizedLutPath(currentLutPath)) {
                currentLutId = matched.id;
                currentLutPath = null;
                loadedLutReference = matched.id;
                syncBuiltinLutSelection(matched.id);
            }
        }
    } catch (e) {
        console.error("Failed to load builtins", e);
    }
}
initBuiltins();
i18n?.onChange?.(() => renderBuiltinLutOptions());

function lutRequestIsCurrent(options = {}) {
    if (options.lutSeq != null && options.lutSeq !== lutRequestSeq) return false;
    return options.token == null
        || (options.token === currentImageRequestToken && options.targetId === activeId);
}

function beginLutRequest(options = {}) {
    return { ...options, lutSeq: ++lutRequestSeq };
}

function currentLutReference() {
    return currentLutId || currentLutPath || '';
}

function normalizedLutPath(value) {
    return String(value || '')
        .replace(/\\/g, '/')
        .replace(/\/+/g, '/')
        .toLowerCase();
}

function normalizedLutFilename(value) {
    return normalizedLutPath(value).replace(/\.gz$/, '');
}

function builtinLutEntryForReference(reference) {
    const value = String(reference || '').trim();
    if (!value || !Array.isArray(builtinLutCatalog) || builtinLutCatalog.length === 0) {
        return null;
    }
    if (value.startsWith('builtin:')) {
        return builtinLutCatalog.find(entry => entry.id === value) || null;
    }
    const normalized = normalizedLutFilename(value);
    const exact = builtinLutCatalog.find(
        entry => normalizedLutFilename(entry.path) === normalized
    );
    if (exact) return exact;
    if (!normalized.startsWith('assets/luts/') && !normalized.includes('/assets/luts/')) {
        return null;
    }
    const fileName = normalized.split('/').pop();
    if (!fileName) return null;
    const matches = builtinLutCatalog.filter(
        entry => normalizedLutFilename(entry.path).split('/').pop() === fileName
    );
    return matches.length === 1 ? matches[0] : null;
}

function syncBuiltinLutSelection(reference) {
    selectBuiltinLut.value = reference && Array.from(selectBuiltinLut.options)
        .some(option => option.value === reference)
        ? reference
        : "";
}

function lutStageForDomain(domain) {
    return domain === 'cineon_log' ? 'print' : 'look';
}

function lutStageForReference(reference, domain) {
    const value = String(reference || '');
    if (value.startsWith('builtin:')) {
        const entry = Array.isArray(builtinLutCatalog)
            && builtinLutCatalog.find(candidate => candidate.id === value);
        if (entry) return entry.stage === 'print' ? 'print' : 'look';
    }
    return lutStageForDomain(domain);
}

function updateLutControlAvailability() {
    // The input domain is a technical escape hatch for external custom cubes.
    // Built-in print papers already declare their Cineon routing in the
    // manifest, so the selector stays hidden for them.
    const showDomain = Boolean(activeId) && hasLUT && Boolean(currentLutPath);
    if (lutDomainField) lutDomainField.hidden = !showDomain;
    selectLutDomain.disabled = !hasLUT || !currentLutPath;
    sliders.lutOpacity.el.disabled = !hasLUT;
    const printStageActive = hasLUT && currentLutStage === 'print';
    if (paperTintField) paperTintField.hidden = !printStageActive;
    if (printContrastField) printContrastField.hidden = !printStageActive;
    sliders.paperBaseTint.el.disabled = !printStageActive;
    sliders.printContrast.el.disabled = !printStageActive;
}

async function applyLUT(lutData, sourcePath = null, quiet = false, options = {}) {
    if (!lutRequestIsCurrent(options)) return false;
    if (!webGLContextAvailable()) return false;
    const size = lutData.size;
    const nextIs1D = lutData.is_1d;
    const data = new Float32Array(new Uint8Array(lutData.data).buffer);
    const nextDomainMin = Array.isArray(lutData.domain_min)
        ? lutData.domain_min.slice(0, 3).map(Number)
        : [0, 0, 0];
    const nextDomainMax = Array.isArray(lutData.domain_max)
        ? lutData.domain_max.slice(0, 3).map(Number)
        : [1, 1, 1];
    const nextDomain = options.lutDomain === 'cineon_log'
        ? 'cineon_log'
        : options.lutDomain === 'display_srgb'
            ? 'display_srgb'
            : currentLutDomain;
    const nextStage = options.lutStage === 'print' || options.lutStage === 'look'
        ? options.lutStage
        : lutStageForReference(sourcePath, nextDomain);

    // A WebGL texture object cannot change its binding target after first use.
    // Recreate it so switching between 1D (2D texture) and 3D LUTs is valid,
    // and so replaced LUT allocations are returned to the driver immediately.
    const nextLutTex = gl.createTexture();
    if (!nextLutTex) throw new Error('WebGL could not allocate the LUT texture.');
    
    if (nextIs1D) {
        gl.bindTexture(gl.TEXTURE_2D, nextLutTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, size, 1, 0, gl.RGBA, gl.FLOAT, data);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    } else {
        gl.bindTexture(gl.TEXTURE_3D, nextLutTex);
        gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA32F, size, size, size, 0, gl.RGBA, gl.FLOAT, data);
        gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
    }
    
    if (lutTex) gl.deleteTexture(lutTex);
    lutTex = nextLutTex;
    is1DLUT = nextIs1D;
    currentLutDomainMin = nextDomainMin;
    currentLutDomainMax = nextDomainMax;
    hasLUT = true;
    loadedLutReference = sourcePath;
    currentLutDomain = nextDomain;
    currentLutStage = nextStage;
    selectLutDomain.value = currentLutDomain;
    const builtinId = sourcePath && sourcePath.startsWith('builtin:') ? sourcePath : null;
    currentLutId = builtinId;
    currentLutPath = builtinId ? null : sourcePath;
    syncBuiltinLutSelection(currentLutId);
    updateLutControlAvailability();
    if (!quiet) showToast(is1DLUT ? "1D LUT loaded." : "3D LUT loaded.", "success");
    requestRender();
    requestThumbnailSync();
    if (activeId && !quiet) {
        const targetId = options.targetId ?? activeId;
        const params = saveCurrentState();
        await updateBackendParams(targetId, params);
    }
    return true;
}

async function restoreLutForImage(params, options = {}) {
    const request = beginLutRequest(options);
    if (!lutRequestIsCurrent(request)) return false;
    const requested = params?.lut_id || params?.lut_path || null;
    const catalogEntry = requested ? builtinLutEntryForReference(requested) : null;
    const reference = params?.lut_id || catalogEntry?.id || requested;
    // Old archives may predate manifest routing. A built-in id always takes
    // the catalog's declared stage and domain again; an external path keeps
    // routing from its persisted input domain.
    const builtinReference = Boolean(reference && reference.startsWith('builtin:'));
    const nextDomain = builtinReference
        ? (catalogEntry?.default_domain === 'cineon_log' ? 'cineon_log' : 'display_srgb')
        : (params?.lut_domain === 'cineon_log' ? 'cineon_log' : 'display_srgb');
    const nextStage = builtinReference
        ? (catalogEntry?.stage === 'print' ? 'print' : 'look')
        : lutStageForDomain(nextDomain);
    sliders.lutOpacity.el.value = params?.lut_opacity ?? 1.0;
    sliders.paperBaseTint.el.value = params?.print_paper_tint ?? 0.0;
    sliders.printContrast.el.value = params?.print_contrast ?? 0.0;
    for (const key of ['lutOpacity', 'paperBaseTint', 'printContrast']) {
        sliders[key].val.textContent = formatSliderValue(key, sliders[key].el.value);
        updateSliderTrack(sliders[key].el);
    }
    if (!reference) {
        releaseLutTexture();
        currentLutPath = null;
        currentLutId = null;
        currentLutDomain = nextDomain;
        selectLutDomain.value = currentLutDomain;
        syncBuiltinLutSelection(null);
        updateLutControlAvailability();
        return true;
    }
    const alreadyLoaded = hasLUT && loadedLutReference === reference;
    if (alreadyLoaded) {
        const builtinId = reference.startsWith('builtin:') ? reference : null;
        currentLutId = builtinId;
        currentLutPath = builtinId ? null : reference;
        currentLutDomain = nextDomain;
        currentLutStage = nextStage;
        selectLutDomain.value = currentLutDomain;
        syncBuiltinLutSelection(currentLutId);
        updateLutControlAvailability();
        return true;
    }
    try {
        const lutData = await invoke('load_3d_lut', { path: reference });
        if (!lutRequestIsCurrent(request)) return false;
        return await applyLUT(lutData, reference, true, {
            ...request,
            lutDomain: nextDomain,
            lutStage: nextStage,
        });
    } catch (error) {
        if (!lutRequestIsCurrent(request)) return false;
        releaseLutTexture();
        currentLutPath = null;
        currentLutId = null;
        syncBuiltinLutSelection(null);
        updateLutControlAvailability();
        showToast(`Failed to restore LUT: ${error}`, "error");
        return false;
    }
}

selectBuiltinLut.addEventListener('change', async (e) => {
    const targetId = activeId;
    const token = currentImageRequestToken;
    const request = beginLutRequest({ targetId, token });
    if (!e.target.value) {
        if (activeId) pushUndoState();
        releaseLutTexture();
        currentLutPath = null;
        currentLutId = null;
        syncBuiltinLutSelection(null);
        updateLutControlAvailability();
        updateBackendParams();
        requestRender();
        requestThumbnailSync();
        return;
    }
    try {
        const entry = builtinLutCatalog.find(candidate => candidate.id === e.target.value);
        const nextDomain = entry?.default_domain === 'cineon_log' ? 'cineon_log' : 'display_srgb';
        const nextStage = entry?.stage === 'print' ? 'print' : 'look';
        const lutData = await invoke('load_3d_lut', { path: e.target.value });
        if (!lutRequestIsCurrent(request)) return;
        if (activeId) pushUndoState();
        await applyLUT(lutData, e.target.value, false, {
            ...request,
            lutDomain: nextDomain,
            lutStage: nextStage,
        });
    } catch(err) {
        if (!lutRequestIsCurrent(request)) return;
        syncBuiltinLutSelection(currentLutId);
        selectLutDomain.value = currentLutDomain;
        showToast("Failed to load built-in LUT", "error");
    }
});

btnLoadLUT.addEventListener('click', async () => {
    let request = null;
    try {
        const path = await invoke('open_lut_dialog');
        if (path) {
            const targetId = activeId;
            const token = currentImageRequestToken;
            request = beginLutRequest({ targetId, token });
            const lutData = await invoke('load_3d_lut', { path });
            if (!lutRequestIsCurrent(request)) return;
            if (activeId) pushUndoState();
            await applyLUT(lutData, path, false, {
                ...request,
                lutDomain: 'display_srgb',
                lutStage: 'look',
            });
        }
    } catch(e) {
        if (request && !lutRequestIsCurrent(request)) return;
        console.error(e);
        syncBuiltinLutSelection(currentLutId);
        selectLutDomain.value = currentLutDomain;
        showToast("Failed to load LUT", "error");
    }
});

selectLutDomain.addEventListener('change', async event => {
    if (!hasLUT) return;
    // Built-in entries route from the manifest; the domain switch belongs to
    // external custom cubes only.
    if (!currentLutPath) {
        event.target.value = currentLutDomain;
        return;
    }
    if (activeId) pushUndoState();
    currentLutDomain = event.target.value === 'cineon_log' ? 'cineon_log' : 'display_srgb';
    currentLutStage = lutStageForDomain(currentLutDomain);
    event.target.value = currentLutDomain;
    updateLutControlAvailability();
    requestRender();
    requestThumbnailSync();
    try {
        await updateBackendParams();
    } catch (error) {
        showToast(`Failed to update LUT input domain: ${error}`, "error");
    }
});

function setVisualizationMode(mode, { focus = false } = {}) {
    isWaveform = mode === 'waveform';
    const selectedButton = isWaveform ? btnVizWaveform : btnVizHistogram;
    const unselectedButton = isWaveform ? btnVizHistogram : btnVizWaveform;
    selectedButton.classList.add('active');
    selectedButton.setAttribute('aria-selected', 'true');
    selectedButton.tabIndex = 0;
    unselectedButton.classList.remove('active');
    unselectedButton.setAttribute('aria-selected', 'false');
    unselectedButton.tabIndex = -1;
    histCanvas.classList.toggle('hidden', isWaveform);
    waveCanvas.classList.toggle('hidden', !isWaveform);
    scopeChannelTabs.classList.toggle('waveform-mode', isWaveform);
    scopeShadowHandle.classList.toggle('hidden', isWaveform);
    scopeHighlightHandle.classList.toggle('hidden', isWaveform);
    if (lastPixels) updateDataViz(lastPixels);
    if (focus) selectedButton.focus();
}

btnVizHistogram.addEventListener('click', () => setVisualizationMode('histogram'));
btnVizWaveform.addEventListener('click', () => setVisualizationMode('waveform'));
vizModeTabs.addEventListener('keydown', event => {
    let mode = null;
    if (event.key === 'ArrowLeft' || event.key === 'Home') mode = 'histogram';
    if (event.key === 'ArrowRight' || event.key === 'End') mode = 'waveform';
    if (!mode) return;
    event.preventDefault();
    setVisualizationMode(mode, { focus: true });
});

function updateScopeControls() {
    scopeShadowHandle.style.left = `${scopeShadowLimit * 100}%`;
    scopeHighlightHandle.style.left = `${scopeHighlightLimit * 100}%`;
    scopeShadowHandle.classList.toggle('active', scopeClippingPreviewEnabled);
    scopeHighlightHandle.classList.toggle('active', scopeClippingPreviewEnabled);
    scopeClippingToggle.classList.toggle('active', scopeClippingPreviewEnabled);
    scopeClippingToggle.setAttribute('aria-pressed', String(scopeClippingPreviewEnabled));
}

function drawToneBands(context, width, height, vertical) {
    const zones = getToneZones();
    context.save();
    zones.forEach((zone, index) => {
        context.fillStyle = index % 2 === 0
            ? 'rgba(255, 255, 255, 0.025)'
            : 'rgba(0, 0, 0, 0.025)';
        if (vertical) {
            context.fillRect(zone.start * width, 0, (zone.end - zone.start) * width, height);
        } else {
            const top = (1 - zone.end) * height;
            context.fillRect(0, top, width, (zone.end - zone.start) * height);
        }
    });
    context.strokeStyle = 'rgba(255, 255, 255, 0.09)';
    context.lineWidth = 1;
    for (let index = 1; index < zones.length; index++) {
        const position = zones[index].start;
        context.beginPath();
        if (vertical) {
            const x = Math.round(position * width) + 0.5;
            context.moveTo(x, 0);
            context.lineTo(x, height);
        } else {
            const y = Math.round((1 - position) * height) + 0.5;
            context.moveTo(0, y);
            context.lineTo(width, y);
        }
        context.stroke();
    }
    context.restore();
}

function drawHistogramClipGuides(width, height) {
    const shadowX = scopeShadowLimit * width;
    const highlightX = scopeHighlightLimit * width;
    histCtx.save();
    if (scopeClippingPreviewEnabled) {
        histCtx.fillStyle = 'rgba(42, 105, 255, 0.16)';
        histCtx.fillRect(0, 0, shadowX, height);
        histCtx.fillStyle = 'rgba(255, 58, 48, 0.16)';
        histCtx.fillRect(highlightX, 0, width - highlightX, height);
    }
    histCtx.lineWidth = 1;
    histCtx.strokeStyle = 'rgba(83, 136, 255, 0.7)';
    histCtx.beginPath();
    histCtx.moveTo(Math.round(shadowX) + 0.5, 0);
    histCtx.lineTo(Math.round(shadowX) + 0.5, height);
    histCtx.stroke();
    histCtx.strokeStyle = 'rgba(255, 82, 72, 0.7)';
    histCtx.beginPath();
    histCtx.moveTo(Math.round(highlightX) + 0.5, 0);
    histCtx.lineTo(Math.round(highlightX) + 0.5, height);
    histCtx.stroke();
    histCtx.restore();
}

function drawHistogram(pixels) {
    const rHist = new Uint32Array(256);
    const gHist = new Uint32Array(256);
    const bHist = new Uint32Array(256);
    const lHist = new Uint32Array(256);

    const len = pixels.length;
    for (let i = 0; i < len; i += 4) {
        const r = pixels[i], g = pixels[i+1], b = pixels[i+2];
        const l = Math.round(0.299*r + 0.587*g + 0.114*b);
        rHist[r]++; gHist[g]++; bHist[b]++; lHist[l]++;
    }

    const histogramsByChannel = {
        red: rHist,
        green: gHist,
        blue: bHist,
        luma: lHist,
    };
    const scaleHistograms = scopeChannel === 'rgb'
        ? [rHist, gHist, bHist]
        : [histogramsByChannel[scopeChannel]];
    const maxVal = getHistogramScale(scaleHistograms);

    const histWidth = histCanvas.offsetWidth;
    const histHeight = histCanvas.offsetHeight;
    if (histCanvas.width !== histWidth) histCanvas.width = histWidth;
    if (histCanvas.height !== histHeight) histCanvas.height = histHeight;
    const w = histCanvas.width, h = histCanvas.height;
    
    histCtx.clearRect(0, 0, w, h);
    drawHistogramClipGuides(w, h);
    histCtx.globalCompositeOperation = 'screen';

    function drawChannel(hist, color) {
        histCtx.fillStyle = color;
        histCtx.beginPath();
        histCtx.moveTo(0, h);
        for (let i = 0; i < 256; i++) {
            const x = (i / 255) * w;
            const y = getHistogramY(hist[i], maxVal, h);
            histCtx.lineTo(x, y);
        }
        histCtx.lineTo(w, h);
        histCtx.fill();
    }

    if (scopeChannel === 'rgb' || scopeChannel === 'red') {
        drawChannel(rHist, scopeChannel === 'red' ? 'rgba(255, 72, 64, 0.82)' : 'rgba(255, 60, 60, 0.58)');
    }
    if (scopeChannel === 'rgb' || scopeChannel === 'green') {
        drawChannel(gHist, scopeChannel === 'green' ? 'rgba(55, 235, 95, 0.82)' : 'rgba(60, 255, 60, 0.58)');
    }
    if (scopeChannel === 'rgb' || scopeChannel === 'blue') {
        drawChannel(bHist, scopeChannel === 'blue' ? 'rgba(67, 126, 255, 0.85)' : 'rgba(60, 92, 255, 0.62)');
    }
    if (scopeChannel === 'luma') {
        drawChannel(lHist, 'rgba(232, 235, 239, 0.72)');
    }
    
    histCtx.globalCompositeOperation = 'source-over';

    const overflow = countOverflow(pixels, scopeShadowLimit, scopeHighlightLimit);
    const total = Math.max(1, overflow.total);
    scopeShadowHandle.title = `${i18nText('scopes.shadowThreshold')}: ${Math.round(scopeShadowLimit * 100)}% · ${(overflow.shadows / total * 100).toFixed(1)}%`;
    scopeHighlightHandle.title = `${i18nText('scopes.highlightThreshold')}: ${Math.round(scopeHighlightLimit * 100)}% · ${(overflow.highlights / total * 100).toFixed(1)}%`;
    updateScopeControls();
}

function drawWaveform(pixels) {
    const waveWidth = waveCanvas.offsetWidth * 2;
    const waveHeight = waveCanvas.offsetHeight * 2;
    if (waveCanvas.width !== waveWidth) waveCanvas.width = waveWidth;
    if (waveCanvas.height !== waveHeight) waveCanvas.height = waveHeight;
    const w = waveCanvas.width, h = waveCanvas.height;
    const colW = w / 3;
    waveCtx.clearRect(0, 0, w, h);
    waveCtx.globalCompositeOperation = 'screen';

    const channels = [
        { component: 0, offset: 0, color: 'rgba(255, 60, 60, 0.15)' },
        { component: 1, offset: colW, color: 'rgba(60, 255, 60, 0.15)' },
        { component: 2, offset: colW * 2, color: 'rgba(60, 150, 255, 0.15)' },
    ];
    channels.forEach(({ component, offset, color }) => {
        waveCtx.fillStyle = color;
        for (let y = 0; y < HIST_H; y++) {
            for (let x = 0; x < HIST_W; x++) {
                const source = (y * HIST_W + x) * 4;
                const plotX = offset + (x / HIST_W) * colW;
                const plotY = h - (pixels[source + component] / 255) * h;
                waveCtx.fillRect(plotX, plotY, 1.5, 1.5);
            }
        }
    });
    waveCtx.globalCompositeOperation = 'source-over';

    const shadowY = (1 - scopeShadowLimit) * h;
    const highlightY = (1 - scopeHighlightLimit) * h;
    if (scopeClippingPreviewEnabled) {
        waveCtx.fillStyle = 'rgba(42, 105, 255, 0.13)';
        waveCtx.fillRect(0, shadowY, w, h - shadowY);
        waveCtx.fillStyle = 'rgba(255, 58, 48, 0.13)';
        waveCtx.fillRect(0, 0, w, highlightY);
    }
}

scopeClippingToggle.addEventListener('click', () => {
    scopeClippingPreviewEnabled = !scopeClippingPreviewEnabled;
    updateScopeControls();
    if (lastPixels) {
        if (isWaveform) drawWaveform(lastPixels);
        else drawHistogram(lastPixels);
    }
    requestRender();
});

scopeChannelTabs.addEventListener('click', event => {
    const button = event.target.closest('[data-scope-channel]');
    if (!button || isWaveform) return;
    scopeChannel = normalizeScopeChannel(button.dataset.scopeChannel);
    scopeChannelTabs.querySelectorAll('[data-scope-channel]').forEach(candidate => {
        const selected = candidate === button;
        candidate.classList.toggle('active', selected);
        candidate.setAttribute('aria-pressed', String(selected));
    });
    if (lastPixels) {
        if (isWaveform) drawWaveform(lastPixels);
        else drawHistogram(lastPixels);
    }
});

function updateScopeThresholdFromPointer(event) {
    if (!scopeThresholdDrag || event.pointerId !== scopeThresholdDrag.pointerId) return;
    const rect = scopeCanvasFrame.getBoundingClientRect();
    const normalized = Math.max(0, Math.min(1, (event.clientX - rect.left) / Math.max(1, rect.width)));
    if (scopeThresholdDrag.kind === 'shadow') {
        scopeShadowLimit = Math.min(0.25, normalized);
    } else {
        scopeHighlightLimit = Math.max(0.75, normalized);
    }
    updateScopeControls();
    if (lastPixels) drawHistogram(lastPixels);
}

function beginScopeThresholdDrag(kind, event) {
    event.preventDefault();
    scopeThresholdDrag = {
        kind,
        pointerId: event.pointerId,
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
    updateScopeControls();
}

function finishScopeThresholdDrag(event) {
    if (!scopeThresholdDrag || event.pointerId !== scopeThresholdDrag.pointerId) return;
    scopeThresholdDrag = null;
    updateScopeControls();
    if (scopeClippingPreviewEnabled) requestRender();
    if (lastPixels) {
        if (isWaveform) drawWaveform(lastPixels);
        else drawHistogram(lastPixels);
    }
}

scopeShadowHandle.addEventListener('pointerdown', event => beginScopeThresholdDrag('shadow', event));
scopeHighlightHandle.addEventListener('pointerdown', event => beginScopeThresholdDrag('highlight', event));
window.addEventListener('pointermove', updateScopeThresholdFromPointer);
window.addEventListener('pointerup', finishScopeThresholdDrag);
window.addEventListener('pointercancel', finishScopeThresholdDrag);
updateScopeControls();

let vizTimeout = null;
let lastVizTime = 0;
let histogramVersion = 0;
function updateDataViz(pixels) {
    lastPixels = pixels;
    histogramVersion += 1;
    drawToneCurve();
    const now = performance.now();
    if (now - lastVizTime < 33) {
        if (!vizTimeout) {
            vizTimeout = setTimeout(() => {
                vizTimeout = null;
                lastVizTime = performance.now();
                if (isWaveform) drawWaveform(lastPixels);
                else drawHistogram(lastPixels);
            }, 33 - (now - lastVizTime));
        }
        return;
    }
    lastVizTime = now;
    if (vizTimeout) { clearTimeout(vizTimeout); vizTimeout = null; }
    if (isWaveform) drawWaveform(pixels);
    else drawHistogram(pixels);
}

let currentSprocketUV = new Float32Array([-1.0, -1.0]);
let currentSprocketTolerance = 0.10;
let currentSprocketFeather = 0.05;
let currentSprocketTargetColor = null;
let currentSprocketTargetColorVersion = null;

function sampleSprocketTargetColorFromProxy(sourceUv) {
    if (!proxyPixels || proxyWidth <= 0 || proxyHeight <= 0
        || (!Array.isArray(sourceUv) && !ArrayBuffer.isView(sourceUv))
        || sourceUv.length < 2
        || !Number.isFinite(Number(sourceUv[0]))
        || !Number.isFinite(Number(sourceUv[1]))
        || sourceUv[0] < 0 || sourceUv[0] > 1
        || sourceUv[1] < 0 || sourceUv[1] > 1) {
        return null;
    }
    const px = Math.min(proxyWidth - 1, Math.floor(sourceUv[0] * proxyWidth));
    const py = Math.min(proxyHeight - 1, Math.floor(sourceUv[1] * proxyHeight));
    const isLegacy = currentPipelineContract === 'legacy_v1'
        || currentProxyDomain === 'legacy_linear_srgb';
    const isCaptureCorrected = currentProxyDomain === 'relative_transmission_rgb';
    const decodeTransport = !isLegacy && !isCaptureCorrected;
    const toSprocketTargetSample = decodeTransport
        ? sample => NexFilmColorScience.decodeProPhotoTransportSample(sample / 65535.0)
        : sample => sample / 65535.0;
    let sumR = 0, sumG = 0, sumB = 0;
    let count = 0;
    const radius = 2;
    for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
            const nx = px + dx;
            const ny = py + dy;
            if (nx >= 0 && nx < proxyWidth && ny >= 0 && ny < proxyHeight) {
                const idx = (ny * proxyWidth + nx) * 4;
                sumR += toSprocketTargetSample(proxyPixels[idx]);
                sumG += toSprocketTargetSample(proxyPixels[idx + 1]);
                sumB += toSprocketTargetSample(proxyPixels[idx + 2]);
                count++;
            }
        }
    }
    if (count === 0) return null;
    return new Float32Array([sumR / count, sumG / count, sumB / count]);
}

function completeLegacySprocketTargetColorFromProxy() {
    if (currentSprocketUV[0] < 0
        || currentSprocketTargetColor
        || !activeProxyIsFull
        || !proxyPixels) {
        return false;
    }
    const sourceUv = NexFilmGeometry.mapOrientedPointToSource(
        currentSprocketUV,
        proxyWidth,
        proxyHeight,
        current_geom
    );
    const sampled = sampleSprocketTargetColorFromProxy(sourceUv);
    if (!sampled) return false;
    currentSprocketTargetColor = sampled;
    currentSprocketTargetColorVersion = PROPHOTO_TRANSPORT_TARGET_COLOR_VERSION;
    return true;
}

function migrateRetiredSprocketTargetColor() {
    if (currentProxyDomain !== 'prophoto_estimate'
        || !currentSprocketTargetColor
        || currentSprocketTargetColorVersion >= PROPHOTO_TRANSPORT_TARGET_COLOR_VERSION) {
        return;
    }
    currentSprocketTargetColor = new Float32Array(
        Array.from(currentSprocketTargetColor, value =>
            NexFilmColorScience.decodeProPhotoTransportSample((value + 1.0) * 0.25)
        )
    );
    currentSprocketTargetColorVersion = PROPHOTO_TRANSPORT_TARGET_COLOR_VERSION;
}

function requestRender() {
    if (!webGLContextAvailable() || renderRequested) return;
    renderRequested = true;
    requestAnimationFrame(renderWebGL);
}

// The Detail chain is built on top of the base render, and none of that work —
// neither the base pass nor a single blur — depends on the Detail sliders. Every
// uniform the base program receives is folded into `basePassKey`, and the chain
// reuses the pixels it already produced while that key stays the same: a frame
// that only moves a Detail slider then runs the combine pass and nothing else,
// which is what keeps a Texture or Clarity drag at frame rate.
//
// The key is built from the uploads themselves, so a uniform added later is
// covered without a second list to keep in sync.
let basePassKey = 0;

function mixBasePassKey(value) {
    const number = typeof value === 'number' ? value : Number(value);
    const quantized = Number.isFinite(number) ? Math.round(number * 1e5) : 0;
    basePassKey = (Math.imul(basePassKey, 16777619) ^ quantized) | 0;
}

function mixBasePassKeyText(text) {
    const value = String(text ?? '');
    for (let index = 0; index < value.length; index += 1) {
        basePassKey = (Math.imul(basePassKey, 16777619) ^ value.charCodeAt(index)) | 0;
    }
}

function baseUniform1f(location, value) {
    mixBasePassKey(value);
    gl.uniform1f(location, value);
}

function baseUniform1i(location, value) {
    mixBasePassKey(value);
    gl.uniform1i(location, value);
}

function baseUniform3f(location, x, y, z) {
    mixBasePassKey(x);
    mixBasePassKey(y);
    mixBasePassKey(z);
    gl.uniform3f(location, x, y, z);
}

function baseUniform4f(location, x, y, z, w) {
    mixBasePassKey(x);
    mixBasePassKey(y);
    mixBasePassKey(z);
    mixBasePassKey(w);
    gl.uniform4f(location, x, y, z, w);
}

function baseUniform2fv(location, values) {
    for (const value of values) mixBasePassKey(value);
    gl.uniform2fv(location, values);
}

function baseUniform3fv(location, values) {
    for (const value of values) mixBasePassKey(value);
    gl.uniform3fv(location, values);
}

function baseUniformMatrix3fv(location, transpose, values) {
    for (const value of values) mixBasePassKey(value);
    gl.uniformMatrix3fv(location, transpose, values);
}

// Every Develop pass shares this uniform block: the base pass, the histogram
// readback and the thumbnail capture all render the same frame at a different
// size, and the Detail chain re-runs the base pass into its own target.
function applyDevelopUniforms({
    cropRect,
    scopeWarning,
    alphaGuard,
    renderWidth = gl.canvas.width,
    renderHeight = gl.canvas.height,
    sourceWidth = renderWidth,
    sourceHeight = renderHeight,
    visualizeSpots = true,
}) {
    basePassKey = 0;
    gl.useProgram(shaderProgram);
    gl.bindVertexArray(vao);
    const mode = currentFilmMode === 'BW' ? 1 : 0;
    // dmin/dmax are tracked globally
    const expVal = parseFloat(sliders.exposure.el.value);
    const exprVal = parseFloat(sliders.expr.el.value);
    const expgVal = parseFloat(sliders.expg.el.value);
    const expbVal = parseFloat(sliders.expb.el.value);
    const gammaVal = parseFloat(sliders.gamma.el.value);

        baseUniform3f(
            u_base_density_loc,
            proxyHasAnalyzedBase ? currentBaseDensity[0] : 0.0,
            proxyHasAnalyzedBase ? currentBaseDensity[1] : 0.0,
            proxyHasAnalyzedBase ? currentBaseDensity[2] : 0.0,
        );
    baseUniform3f(
        u_dmin_loc,
        currentDMin[0], currentDMin[1], currentDMin[2]
    );
    baseUniform3f(
        u_dmax_loc,
        currentDMax[0], currentDMax[1], currentDMax[2]
    );
    baseUniform1f(u_dmin_trim_loc, currentDMinOffset);
    baseUniform1f(u_dmax_trim_loc, currentDMaxOffset);
    baseUniform1f(u_master_exposure_loc, expVal);
    baseUniform3f(
        u_exposure_loc,
        mode === 0 ? exprVal * CHANNEL_CONTROL_SCALE : 0.0,
        mode === 0 ? expgVal * CHANNEL_CONTROL_SCALE : 0.0,
        mode === 0 ? expbVal * CHANNEL_CONTROL_SCALE : 0.0
    );
    baseUniform1f(u_gamma_loc, gammaVal);
    baseUniform1f(u_contrast_loc, parseFloat(sliders.contrast.el.value));
    baseUniform1f(u_saturation_loc, parseFloat(sliders.saturation.el.value));
    baseUniform1f(u_temperature_loc, parseFloat(sliders.temperature.el.value));
    baseUniform1f(u_tint_loc, parseFloat(sliders.tint.el.value));
    baseUniform1i(u_mode_loc, mode);
    const positiveFilm = currentFilmPolarity === 'positive';
    const shouldInvert = positiveFilm || (currentInversionEnabled && proxyHasAnalyzedBase);
    baseUniform1i(u_invert_enabled_loc, shouldInvert ? 1 : 0);
    baseUniform1i(u_film_polarity_loc, positiveFilm ? 1 : 0);
    const positivePreprocess = normalizePositivePreprocess(currentPositivePreprocess);
    baseUniform1i(
        u_positive_preprocess_enabled_loc,
        positiveFilm && positivePreprocess.enabled ? 1 : 0
    );
    baseUniform3fv(u_positive_wb_gain_loc, positivePreprocess.wb_gain);
    baseUniform3fv(u_positive_black_floor_loc, positivePreprocess.black_floor);
    baseUniform1f(u_positive_exposure_ev_loc, positivePreprocess.exposure_ev);
    baseUniform1f(u_positive_shadow_lift_loc, positivePreprocess.shadow_lift);
    baseUniform1f(u_positive_highlight_rolloff_loc, positivePreprocess.highlight_rolloff);
    baseUniform1i(u_high_quality_sampling_loc, previewStaticSamplingActive() ? 1 : 0);
    baseUniform1i(
        u_visualize_spots_loc,
        visualizeSpots && dustVisualizeSpots && isDustMode ? 1 : 0
    );
    baseUniform1f(u_visualize_spots_threshold_loc, dustVisualizeThreshold / 100);
    baseUniform1f(
        u_preview_texture_scale_loc,
        Math.max(sourceWidth, sourceHeight, 1) / Math.max(renderWidth, renderHeight, 1)
    );
    baseUniform1i(u_preview_texture_linear_loc, previewTextureLinear ? 1 : 0);
    // Loose Smart Auto intentionally uses the v1.0.2 linear-sRGB transport
    // and Status-M compatibility math. The contract remains Smart Auto for
    // reporting, but the shader must not decode this texture as ProPhoto.
    baseUniform1i(
        u_legacy_pipeline_loc,
        currentPipelineContract === 'legacy_v1' || currentProxyDomain === 'legacy_linear_srgb' ? 1 : 0
    );
    baseUniform1i(
        u_capture_corrected_pipeline_loc,
        currentProxyDomain === 'relative_transmission_rgb' ? 1 : 0
    );
    baseUniform1f(u_highlights_loc, parseFloat(sliders.highlights.el.value));
    baseUniform1f(u_shadows_loc, parseFloat(sliders.shadows.el.value));
    baseUniform1f(u_lut_opacity_loc, parseFloat(sliders.lutOpacity.el.value));
    baseUniform1i(u_has_lut_loc, hasLUT ? 1 : 0);
    baseUniform1i(u_lut_is_1d_loc, is1DLUT ? 1 : 0);
    baseUniform1i(u_lut_stage_loc, currentLutStage === 'print' ? 1 : 0);
    baseUniform3fv(u_lut_domain_min_loc, currentLutDomainMin);
    baseUniform3fv(u_lut_domain_max_loc, currentLutDomainMax);
    baseUniform1f(u_print_paper_tint_loc, parseFloat(sliders.paperBaseTint.el.value));
    baseUniform1f(u_print_contrast_loc, parseFloat(sliders.printContrast.el.value));
    // Film-area points define analysis/masking bounds only. Perspective is an
    // explicit Develop adjustment and is never inferred from these points.
    let pts = current_geom.calibration_points
        || [[0, 0], [1, 0], [1, 1], [0, 1]];
    baseUniform4f(
        u_perspective_loc,
        current_geom.perspective_vertical,
        current_geom.perspective_horizontal,
        current_geom.perspective_aspect,
        current_geom.perspective_scale
    );
    baseUniform1f(u_lens_distortion_loc, current_geom.lens_distortion);
    baseUniform2fv(u_sprocket_uv_loc, currentSprocketUV);
    baseUniform1f(u_sprocket_tolerance_loc, currentSprocketTolerance);
    baseUniform1f(u_sprocket_feather_loc, currentSprocketFeather);
    if (currentSprocketTargetColor) {
        baseUniform1i(u_has_sprocket_target_color_loc, 1);
        baseUniform3fv(u_sprocket_target_color_loc, currentSprocketTargetColor);
    } else {
        baseUniform1i(u_has_sprocket_target_color_loc, 0);
        baseUniform3f(u_sprocket_target_color_loc, 0.0, 0.0, 0.0);
    }
    baseUniform2fv(u_calib_pts_loc, new Float32Array(pts.flat()));
    baseUniform1i(u_scope_warning_loc, scopeWarning);
    baseUniform1f(u_shadow_threshold_loc, scopeShadowLimit);
    baseUniform1f(u_highlight_threshold_loc, scopeHighlightLimit);
    baseUniform1i(u_alpha_guard_loc, alphaGuard ? 1 : 0);
    baseUniformMatrix3fv(u_positive_to_display_loc, false, currentPositiveToDisplay);
    baseUniform1i(
        u_camera_native_display_loc,
        currentCameraNativeDisplay && mode === 0 ? 1 : 0
    );
    baseUniformMatrix3fv(u_negative_unmix_loc, false, currentNegativeUnmix);
    baseUniform1i(
        u_has_negative_unmix_loc,
        currentHasNegativeUnmix && !currentCameraNativeDisplay && currentFilmPolarity !== 'positive' && mode === 0 ? 1 : 0
    );
    baseUniform3fv(u_unmix_midtone_gamma_loc, currentUnmixMidtoneGamma);
    baseUniform4f(u_crop_loc, cropRect.x, cropRect.y, cropRect.width, cropRect.height);
    
    const geometryUv = NexFilmGeometry.createInverseGeometryMatrix(
        proxyWidth,
        proxyHeight,
        current_geom
    );
    baseUniformMatrix3fv(u_geometry_uv_loc, false, geometryUv);

    // The curve table is rebuilt only when the curve changed, and it always
    // works on its own unit so it can never displace the picture texture.
    ensureCurveLutTexture();
    baseUniform1i(u_has_curve_loc, hasCurveLut ? 1 : 0);
    // Every sampler the program declares is bound to a texture of its own type
    // on every draw, with a 1x1 placeholder standing in when a LUT is off.
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    baseUniform1i(u_image_loc, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_3D, hasLUT && !is1DLUT ? lutTex : emptyTexture3d);
    baseUniform1i(u_lut3d_loc, 1);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, hasLUT && is1DLUT ? lutTex : emptyTexture2d);
    baseUniform1i(u_lut1d_loc, 2);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, hasCurveLut && curveLutTexture ? curveLutTexture : emptyTexture2d);
    baseUniform1i(u_curve_lut_loc, 3);

    // The sampler units above are constants; the *contents* they point at are
    // not uniforms, so the proxy texture, the curve table and the loaded LUT
    // are folded in through their own revisions.
    mixBasePassKey(proxyTextureRevision);
    mixBasePassKey(curveLutRevision);
    mixBasePassKey(developOperationRevision);
    mixBasePassKey(proxyWidth);
    mixBasePassKey(proxyHeight);
    mixBasePassKeyText(activeId);
    mixBasePassKeyText(currentLutReference());
    mixBasePassKeyText(currentLutDomain);
    currentLutDomainMin.forEach(value => mixBasePassKey(Math.round(value * 100000)));
    currentLutDomainMax.forEach(value => mixBasePassKey(Math.round(value * 100000)));
    mixBasePassKeyText(currentWorkingColorspace);
}

function drawDevelopBase(framebuffer, width, height) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
}

// The Detail passes that the last frame of each scope produced. The signature
// below repeats everything that decides which blurs exist and at what scale;
// everything else the chain reads is already inside `basePassKey`.
const detailStageCache = new Map();

function detailStageSignature(width, height, settings, previewMode) {
    const wanted = detailBlurWanted(settings, previewMode);
    return [
        basePassKey,
        width,
        height,
        wanted.coarse ? 1 : 0,
        wanted.fine ? 1 : 0,
        settings.texture !== 0 ? 1 : 0,
        settings.clarity !== 0 ? 1 : 0,
        settings.dehaze !== 0 ? 1 : 0,
        settings.fineSigma,
        settings.textureSigma,
        settings.coarseSigma,
        settings.claritySigma,
        settings.dehazeRadius,
        settings.dehazeSoften,
    ].join('|');
}

// Renders the finished frame — base render plus the Detail stage when any of
// its controls is off centre — into a framebuffer or, with `null`, the canvas.
// `previewMode` is passed on to the combine pass and is used by the Sharpening
// Alt views; the stored thumbnail always renders the finished frame.
function renderDevelopFrame(
    scope, framebuffer, width, height, cropRect, scopeWarning, previewMode = 0,
    sourceWidth = width, sourceHeight = height
) {
    if (!webGLContextAvailable()) return;
    const settings = currentDetailSettings(width, height);
    const visualizePreview = scope === 'preview' && dustVisualizeSpots && isDustMode;
    if (visualizePreview || (!settings.active && previewMode === 0) || !detailPrograms?.combine) {
        detailStageCache.delete(scope);
        detailIdleFrameCounts[scope] = (detailIdleFrameCounts[scope] || 0) + 1;
        if (scope === 'preview' && detailIdleFrameCounts[scope] >= 8) {
            releasePreviewDetailTargets();
        }
        applyDevelopUniforms({
            cropRect,
            scopeWarning,
            alphaGuard: false,
            renderWidth: width,
            renderHeight: height,
            sourceWidth,
            sourceHeight,
            visualizeSpots: scope === 'preview',
        });
        drawDevelopBase(framebuffer, width, height);
        return;
    }
    detailIdleFrameCounts[scope] = 0;
    const baseTarget = ensureDetailTarget(scope, 'base', width, height);
    if (!baseTarget) {
        applyDevelopUniforms({
            cropRect,
            scopeWarning,
            alphaGuard: false,
            renderWidth: width,
            renderHeight: height,
            sourceWidth,
            sourceHeight,
            visualizeSpots: scope === 'preview',
        });
        drawDevelopBase(framebuffer, width, height);
        return;
    }
    applyDevelopUniforms({
        cropRect,
        scopeWarning,
        alphaGuard: true,
        renderWidth: width,
        renderHeight: height,
        sourceWidth,
        sourceHeight,
        visualizeSpots: scope === 'preview',
    });
    const signature = detailStageSignature(width, height, settings, previewMode);
    const cached = detailStageCache.get(scope);
    if (cached && cached.signature === signature) {
        // Nothing but a Detail slider moved: the base render and every blur are
        // still the ones this frame needs, so only the combine pass runs.
        renderDetailCombine(
            baseTarget, framebuffer, width, height, settings, cached.blurs, previewMode
        );
        return;
    }
    drawDevelopBase(baseTarget.framebuffer, width, height);
    const blurs = renderDetailBlurs(
        { full: scope, reduced: `${scope}-reduced` },
        baseTarget,
        width,
        height,
        settings,
        previewMode
    );
    renderDetailCombine(
        baseTarget, framebuffer, width, height, settings, blurs, previewMode
    );
    detailStageCache.set(scope, { signature, blurs });
}

function currentPreviewSourcePass() {
    const orientedSize = NexFilmGeometry.getOrientedDimensions(
        proxyWidth,
        proxyHeight,
        current_geom
    );
    const cropRect = current_geom.crop_rect;
    if (!fullFrameEditView()) {
        return {
            passCrop: cropRect,
            sourcePassWidth: Math.max(1, orientedSize.width * cropRect.width),
            sourcePassHeight: Math.max(1, orientedSize.height * cropRect.height),
        };
    }
    if (isCropMode) {
        const viewport = getPreviewViewportSize();
        const stage = NexFilmGeometry.getCropStageFrame(
            proxyWidth,
            proxyHeight,
            viewport.width,
            viewport.height,
            current_geom,
            CROP_STAGE_FIT_SCALE
        );
        return {
            passCrop: stage.frame,
            sourcePassWidth: Math.max(1, orientedSize.width * stage.frame.width),
            sourcePassHeight: Math.max(1, orientedSize.height * stage.frame.height),
        };
    }
    return {
        passCrop: { x: 0, y: 0, width: 1, height: 1 },
        sourcePassWidth: Math.max(1, orientedSize.width),
        sourcePassHeight: Math.max(1, orientedSize.height),
    };
}

function previewRenderTarget(sourceWidth, sourceHeight) {
    const canvasRect = previewCanvas.getBoundingClientRect();
    const wrapperRect = canvasWrapper.getBoundingClientRect();
    const useCanvasRect = canvasRect.width > 0 && canvasRect.height > 0;
    let maxLongEdge = maximumPreviewProxyLongEdge();
    if (detailControlsAreActive() || sharpeningPreviewMode() !== 0) {
        maxLongEdge = Math.min(maxLongEdge, DETAIL_MAX_TARGET_LONG_EDGE);
    }
    return NexFilmInteractions.getPreviewRenderTargetSize({
        sourceWidth,
        sourceHeight,
        cssWidth: useCanvasRect
            ? canvasRect.width
            : wrapperRect.width || previewCanvas.clientWidth || sourceWidth,
        cssHeight: useCanvasRect
            ? canvasRect.height
            : wrapperRect.height || previewCanvas.clientHeight || sourceHeight,
        pixelRatio: window.devicePixelRatio || 1,
        maxLongEdge,
    });
}

function renderWebGL(options = {}) {
    const {
        skipInstantThumbnail = false,
        skipHistogram = false,
    } = options && typeof options === 'object' ? options : {};
    renderRequested = false;
    if (!webGLContextAvailable() || !activeId) return;
    if (activeWebGLFrameUsesPlaceholder()) return;
    if (!activeProxyIsFull || !proxyPixels || proxyWidth <= 0 || proxyHeight <= 0) return;
    ensurePreviewMipmapForRender();
    // A bound texture without a committed domain cannot be interpreted: show
    // nothing rather than guessing a decoder for pixels the parse has not
    // claimed yet.
    if (!currentProxyDomain) return;

    const cropRect = current_geom.crop_rect;
    const orientedSize = NexFilmGeometry.getOrientedDimensions(
        proxyWidth,
        proxyHeight,
        current_geom
    );
    const histogramSourceWidth = Math.max(1, orientedSize.width * cropRect.width);
    const histogramSourceHeight = Math.max(1, orientedSize.height * cropRect.height);

    // Histogram readback stalls the GPU. During slider drags keep the main
    // canvas fully GPU-driven and only sample the small scope buffer at a
    // lower cadence; the final pointer-up render refreshes it immediately.
    const now = performance.now();
    // gl.readPixels synchronizes the GPU with the CPU. It is useful for the
    // scopes, but doing it during a range drag makes the preview feel sticky.
    // Keep the preview GPU-only until the pointer is released, then force one
    // readback in the next frame.
    const shouldRefreshViz = !skipHistogram && !sliderDragActive && !scopeThresholdDrag
        && (!histogramReadbackReady || now - lastHistogramReadAt >= 33);
    if (shouldRefreshViz) {
        // Scope readback always measures the clean image without the clipping
        // preview, and it stays on the base pass: the Detail stage is a spatial
        // effect and the distribution is what the scopes are for.
        applyDevelopUniforms({
            cropRect,
            scopeWarning: 0,
            alphaGuard: false,
            renderWidth: HIST_W,
            renderHeight: HIST_H,
            sourceWidth: histogramSourceWidth,
            sourceHeight: histogramSourceHeight,
            visualizeSpots: false,
        });
        drawDevelopBase(fbo, HIST_W, HIST_H);
        gl.readPixels(0, 0, HIST_W, HIST_H, gl.RGBA, gl.UNSIGNED_BYTE, histogramPixels);
        histogramReadbackReady = true;
        lastHistogramReadAt = now;
        requestAnimationFrame(() => updateDataViz(histogramPixels));
    }

    // Render to Main Canvas
    const sourcePass = currentPreviewSourcePass();
    const renderTarget = previewRenderTarget(
        sourcePass.sourcePassWidth,
        sourcePass.sourcePassHeight
    );
    if (gl.canvas.width !== renderTarget.width) gl.canvas.width = renderTarget.width;
    if (gl.canvas.height !== renderTarget.height) gl.canvas.height = renderTarget.height;
    const renderWidth = Math.max(1, gl.drawingBufferWidth || gl.canvas.width);
    const renderHeight = Math.max(1, gl.drawingBufferHeight || gl.canvas.height);
    renderDevelopFrame(
        'preview',
        null,
        renderWidth,
        renderHeight,
        sourcePass.passCrop,
        getScopeWarningMask(),
        sharpeningPreviewMode(),
        sourcePass.sourcePassWidth,
        sourcePass.sourcePassHeight
    );

    // With preserveDrawingBuffer disabled, capture in the same task as the
    // draw call, before the compositor is allowed to discard the back buffer.
    // Keep every visible representation of the active frame live while the
    // user drags. The capture scheduler coalesces this to at most 4 updates/s.
    if (!skipInstantThumbnail) scheduleInstantThumbnailUpdate({ immediate: true });
}

// WebGL already owns the active texture and Rust owns the decoded proxy cache.
// Keep only a small JS-side navigation cache to avoid a third large copy.
const PROXY_CACHE_LIMIT = 3;
const PREVIEW_PROXY_BASE_LONG_EDGE = 2560;
const PREVIEW_PROXY_MAX_LONG_EDGE = 8192;
const proxyCache = new Map(); // key: id, value: { arrayBuffer, geomKey, lastUsed: Date.now() }
const readyProxyIds = new Set();

function getProxyGeomKey() {
    // The backend proxy is canonical RAW pixels. Crop/rotate/flip are applied
    // by WebGL, so they must not invalidate or re-label the pixel cache.
    return currentWorkingColorspace;
}

function getFromCache(id) {
    if (proxyCache.has(id)) {
        const item = proxyCache.get(id);
        if (item.geomKey !== getProxyGeomKey()) {
            proxyCache.delete(id);
            return null;
        }
        item.lastUsed = Date.now();
        return item.arrayBuffer;
    }
    return null;
}

function addToCache(id, arrayBuffer, geom = current_geom) {
    if (proxyCache.has(id)) {
        const item = proxyCache.get(id);
        item.geomKey = getProxyGeomKey(geom);
        item.lastUsed = Date.now();
        item.arrayBuffer = arrayBuffer;
        return;
    }
    if (proxyCache.size >= PROXY_CACHE_LIMIT) {
        let oldestId = null;
        let oldestTime = Infinity;
        for (const [key, val] of proxyCache.entries()) {
            if (val.lastUsed < oldestTime) {
                oldestTime = val.lastUsed;
                oldestId = key;
            }
        }
        if (oldestId) {
            proxyCache.delete(oldestId);
        }
    }
    proxyCache.set(id, { arrayBuffer, geomKey: getProxyGeomKey(geom), lastUsed: Date.now() });
}

function floatToHalfBits(value) {
    floatToHalfInput[0] = value;
    const bits = floatToHalfBitsView[0];
    const sign = (bits >>> 16) & 0x8000;
    const exponent = (bits >>> 23) & 0xff;
    const mantissa = bits & 0x007fffff;
    if (exponent === 0xff) return sign | (mantissa ? 0x7e00 : 0x7c00);

    let halfExponent = exponent - 127 + 15;
    if (halfExponent <= 0) {
        if (halfExponent < -10) return sign;
        const shifted = mantissa | 0x00800000;
        const shift = 14 - halfExponent;
        let result = shifted >>> shift;
        const remainder = shifted & ((1 << shift) - 1);
        const halfway = 1 << (shift - 1);
        if (remainder > halfway || (remainder === halfway && (result & 1))) result += 1;
        return sign | result;
    }
    if (halfExponent >= 31) return sign | 0x7c00;

    let rounded = mantissa + 0x0fff + ((mantissa >>> 13) & 1);
    if (rounded & 0x00800000) {
        rounded = 0;
        halfExponent += 1;
        if (halfExponent >= 31) return sign | 0x7c00;
    }
    return sign | (halfExponent << 10) | (rounded >>> 13);
}

function ensurePreviewHalfTable() {
    if (!uint16TransportToHalfTable) {
        uint16TransportToHalfTable = new Uint16Array(65536);
        for (let index = 0; index < uint16TransportToHalfTable.length; index++) {
            uint16TransportToHalfTable[index] = floatToHalfBits(index / 65535);
        }
    }
    return uint16TransportToHalfTable;
}

function clearPreviewGlErrors() {
    for (let index = 0; index < 16 && gl && gl.getError() !== gl.NO_ERROR; index++) {
        // Clear stale driver errors before probing or replacing the proxy.
    }
}

function probePreviewTextureSupport() {
    previewTextureHalfFloat = true;
    previewTextureLinear = true;
    previewTextureMipmap = true;
    if (!gl || gl.isContextLost()) return;
    gl.getExtension('EXT_color_buffer_float');
    gl.getExtension('EXT_color_buffer_half_float');
    gl.getExtension('OES_texture_float_linear');
    clearPreviewGlErrors();

    const probe = gl.createTexture();
    try {
        gl.activeTexture(gl.TEXTURE7);
        gl.bindTexture(gl.TEXTURE_2D, probe);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texImage2D(
            gl.TEXTURE_2D,
            0,
            gl.RGBA16F,
            4,
            4,
            0,
            gl.RGBA,
            gl.HALF_FLOAT,
            new Uint16Array(64).fill(HALF_FLOAT_ONE)
        );
        previewTextureHalfFloat = gl.getError() === gl.NO_ERROR;
        if (previewTextureHalfFloat) {
            gl.generateMipmap(gl.TEXTURE_2D);
            previewTextureMipmap = gl.getError() === gl.NO_ERROR;
        } else {
            // RGBA8 mipmaps are part of core WebGL2; only the half-float
            // allocation above is optional on the current driver.
            previewTextureMipmap = true;
            console.warn('RGBA16F preview textures are unavailable; using RGBA8', {
                stage: 'preview_texture_rgba8_capability',
            });
        }
    } finally {
        if (probe) gl.deleteTexture(probe);
        gl.activeTexture(gl.TEXTURE0);
        clearPreviewGlErrors();
    }
}

function previewTextureError(message, glError = 0) {
    const error = new Error(message);
    error.previewGlError = glError;
    return error;
}

function uploadPreviewTextureRows(texture, pixels, width, height, useHalfFloat) {
    const halfTable = useHalfFloat ? ensurePreviewHalfTable() : null;
    const bytesPerRow = width * 4 * (useHalfFloat ? 2 : 1);
    const rowsPerChunk = Math.max(
        1,
        Math.min(height, Math.floor(PREVIEW_TEXTURE_CHUNK_BYTES / Math.max(1, bytesPerRow)))
    );
    const upload = useHalfFloat
        ? new Uint16Array(width * rowsPerChunk * 4)
        : new Uint8Array(width * rowsPerChunk * 4);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    for (let firstRow = 0; firstRow < height; firstRow += rowsPerChunk) {
        const rows = Math.min(rowsPerChunk, height - firstRow);
        const sourceStart = firstRow * width * 4;
        const sourceEnd = sourceStart + rows * width * 4;
        if (useHalfFloat) {
            for (let source = sourceStart, target = 0; source < sourceEnd; source += 4, target += 4) {
                upload[target] = halfTable[pixels[source]];
                upload[target + 1] = halfTable[pixels[source + 1]];
                upload[target + 2] = halfTable[pixels[source + 2]];
                upload[target + 3] = pixels[source + 3] === 0 ? 0 : HALF_FLOAT_ONE;
            }
        } else {
            for (let source = sourceStart, target = 0; source < sourceEnd; source += 4, target += 4) {
                upload[target] = pixels[source] >>> 8;
                upload[target + 1] = pixels[source + 1] >>> 8;
                upload[target + 2] = pixels[source + 2] >>> 8;
                upload[target + 3] = pixels[source + 3] === 0 ? 0 : 255;
            }
        }
        gl.texSubImage2D(
            gl.TEXTURE_2D,
            0,
            0,
            firstRow,
            width,
            rows,
            gl.RGBA,
            useHalfFloat ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE,
            upload.subarray(0, rows * width * 4)
        );
        const uploadError = gl.getError();
        if (uploadError !== gl.NO_ERROR) {
            throw previewTextureError(
                `Preview texture upload failed (WebGL ${uploadError}).`,
                uploadError
            );
        }
    }
}

function createPreviewTextureFromPixels(pixels, width, height, useHalfFloat = previewTextureHalfFloat) {
    if (!webGLContextAvailable()) throw new Error('WEBGL_CONTEXT_LOST');
    const texture = gl.createTexture();
    if (!texture) {
        throw previewTextureError('Could not allocate the preview texture.', 0x0505);
    }
    try {
        clearPreviewGlErrors();
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        const useLinear = useHalfFloat ? previewTextureLinear : true;
        gl.texParameteri(
            gl.TEXTURE_2D,
            gl.TEXTURE_MIN_FILTER,
            useLinear ? gl.LINEAR : gl.NEAREST
        );
        gl.texParameteri(
            gl.TEXTURE_2D,
            gl.TEXTURE_MAG_FILTER,
            useLinear ? gl.LINEAR : gl.NEAREST
        );
        gl.texImage2D(
            gl.TEXTURE_2D,
            0,
            useHalfFloat ? gl.RGBA16F : gl.RGBA8,
            width,
            height,
            0,
            gl.RGBA,
            useHalfFloat ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE,
            null
        );
        const allocationError = gl.getError();
        if (allocationError !== gl.NO_ERROR) {
            throw previewTextureError(
                `Preview texture allocation failed (WebGL ${allocationError}).`,
                allocationError
            );
        }
        uploadPreviewTextureRows(texture, pixels, width, height, useHalfFloat);

        if (useLinear && previewTextureMipmap) {
            gl.generateMipmap(gl.TEXTURE_2D);
            const mipmapError = gl.getError();
            if (mipmapError === gl.NO_ERROR) {
                gl.texParameteri(
                    gl.TEXTURE_2D,
                    gl.TEXTURE_MIN_FILTER,
                    gl.LINEAR_MIPMAP_LINEAR
                );
            } else {
                if (mipmapError === 0x0505
                    && Math.max(width, height) > PREVIEW_PROXY_BASE_LONG_EDGE) {
                    throw previewTextureError(
                        `Preview mipmap allocation failed (WebGL ${mipmapError}).`,
                        mipmapError
                    );
                }
                previewTextureMipmap = false;
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
            }
        }
        return texture;
    } catch (error) {
        if (gl) gl.deleteTexture(texture);
        const glError = Number(error?.previewGlError) || 0;
        const contextLost = !webGLContextAvailable();
        const outOfMemory = glError === 0x0505;
        if (contextLost
            || (outOfMemory && Math.max(width, height) > PREVIEW_PROXY_BASE_LONG_EDGE)) {
            throw error;
        }
        if (useHalfFloat) {
            console.warn('Preview texture upload failed; retrying with RGBA8 for this frame', {
                stage: 'preview_texture_rgba8_fallback',
                width,
                height,
                glError,
            });
            return createPreviewTextureFromPixels(pixels, width, height, false);
        }
        throw error;
    }
}

function notePreviewSamplingInteraction(delayMs = 120) {
    previewSamplingQuietAt = performance.now() + delayMs;
    if (previewSamplingRefreshTimer !== null) {
        window.clearTimeout(previewSamplingRefreshTimer);
    }
    previewSamplingRefreshTimer = window.setTimeout(() => {
        previewSamplingRefreshTimer = null;
        previewSamplingQuietAt = 0;
        if (activeId) requestRender();
    }, delayMs);
}

function clearPreviewSamplingRefreshTimer() {
    if (previewSamplingRefreshTimer !== null) {
        window.clearTimeout(previewSamplingRefreshTimer);
        previewSamplingRefreshTimer = null;
    }
    previewSamplingQuietAt = 0;
}

function previewStaticSamplingActive() {
    return !previewTextureLinear
        || (performance.now() >= previewSamplingQuietAt
            && !sliderDragActive
            && !scopeThresholdDrag);
}

async function loadProxyImage(token = null, loadedGeom = current_geom, options = {}) {
    if (!activeId || !webGLContextAvailable()) return false;
    
    const requestedId = activeId;
    const requestedGeom = JSON.parse(JSON.stringify(loadedGeom));
    const requestedGeomKey = getProxyGeomKey(requestedGeom);
    let arrayBuffer = getFromCache(activeId);
    let byteOffset = 0;
    
    const loadingMask = document.getElementById('loading-proxy-ui');
    
    if (!arrayBuffer) {
        try {
            // The URI protocol is served from a worker while LibRaw proxy
            // preparation runs in another worker. On slower CPUs the request
            // can briefly arrive between those operations. Treat that state
            // as transient instead of failing Auto Invert immediately.
            const maxAttempts = 5;
            let result = null;
            for (let attempt = 0; attempt < maxAttempts; attempt++) {
                const response = await fetch(convertFileSrc(activeId, 'nexfilm-proxy'), {
                    cache: 'no-store'
                });
                if (response.ok) {
                    result = await response.arrayBuffer();
                    break;
                }
                const message = (await response.text()).trim();
                const notReady = response.status === 409 || message === 'PROXY_NOT_READY';
                if (!notReady || attempt === maxAttempts - 1) {
                    throw new Error(message || 'Proxy request failed (' + response.status + ')');
                }
                await new Promise(resolve => setTimeout(resolve, 40 * (2 ** attempt)));
                if (token !== null && token !== currentImageRequestToken) return false;
            }
            if (!result) return false;
            if (token !== null && token !== currentImageRequestToken) {
                return false;
            }
            if (requestedGeomKey !== getProxyGeomKey(current_geom)) return false;
            
            if (result instanceof ArrayBuffer) {
                arrayBuffer = result;
            } else if (result.buffer instanceof ArrayBuffer) {
                const resultOffset = result.byteOffset || 0;
                const resultLength = result.byteLength || result.length || result.buffer.byteLength;
                arrayBuffer = result.buffer.slice(resultOffset, resultOffset + resultLength);
                byteOffset = 0;
            } else if (Array.isArray(result)) {
                arrayBuffer = new Uint8Array(result).buffer;
            }
        } catch(e) {
            const errorText = diagnosticErrorText(e);
            if (errorText === "PROXY_NOT_READY") {
                activeProxyIsFull = false;
                updateDustModeAvailability();
                readyProxyIds.delete(requestedId);
                if (loadingMask) loadingMask.classList.add('hidden');
                return false;
            }
            if (loadingMask) loadingMask.classList.add('hidden');
            console.error("Failed to load proxy", e);
            throw e instanceof Error ? e : new Error(errorText);
        }
        if (loadingMask) loadingMask.classList.add('hidden');
    }

    if (!arrayBuffer) return false;
    if (!webGLContextAvailable()) return false;

    try {
        const dataView = new DataView(arrayBuffer, byteOffset);
        const width = dataView.getUint32(0, true);
        const height = dataView.getUint32(4, true);
        const isFullProxy = dataView.byteLength >= 24 ? dataView.getUint32(20, true) === 1 : true;

        if (!isFullProxy) {
            activeProxyIsFull = false;
            updateDustModeAvailability();
            readyProxyIds.delete(requestedId);
            previewResolutionAttempts.delete(requestedId);
            const loadingMask = document.getElementById('loading-proxy-ui');
            if (loadingMask) loadingMask.classList.add('hidden');
            return false;
        }

        // Parse into locals first: nothing global may change until the load is
        // known current. A discarded load (fast frame switch, background
        // prewarm) must not leave its domain, base or flags behind for the
        // next frame's texture to be rendered with.
        const headerBaseDensity = [
            dataView.getFloat32(8, true),
            dataView.getFloat32(12, true),
            dataView.getFloat32(16, true),
        ];
        const flags = dataView.byteLength >= 28 ? dataView.getUint32(24, true) : 0;
        const headerDomain = (flags & 4) !== 0
            ? 'relative_transmission_rgb'
            : (flags & 2) !== 0
                ? 'prophoto_estimate'
                : 'legacy_linear_srgb';
        const baseAnalyzed = dataView.byteLength >= 28
            ? (flags & 1) !== 0
            : proxyAnalyzedBaseIds.has(requestedId);
        // Flag 8: a camera-native working buffer, followed by its row-major
        // camera -> sRGB matrix. Transposed here into the column-major order
        // of the shader's mat3.
        let headerLength = dataView.byteLength >= 28 ? 28 : 24;
        let positiveToDisplay = PROPHOTO_TO_LINEAR_SRGB;
        let cameraNativeDisplay = false;
        let negativeUnmix = IDENTITY_MAT3;
        let hasNegativeUnmix = false;
        let unmixMidtoneGamma = IDENTITY_VEC3;
        if ((flags & 8) !== 0 && dataView.byteLength >= headerLength + 36) {
            const rowMajor = Array.from(
                { length: 9 },
                (_, index) => dataView.getFloat32(28 + index * 4, true)
            );
            if (rowMajor.every(Number.isFinite)) {
                positiveToDisplay = new Float32Array([
                    rowMajor[0], rowMajor[3], rowMajor[6],
                    rowMajor[1], rowMajor[4], rowMajor[7],
                    rowMajor[2], rowMajor[5], rowMajor[8]
                ]);
                cameraNativeDisplay = true;
            }
            headerLength += 36;
        } else if ((flags & 16) !== 0 && dataView.byteLength >= headerLength + 36) {
            // Flag 16: SourceNative display matrix (including Identity).
            const rowMajor = Array.from(
                { length: 9 },
                (_, index) => dataView.getFloat32(28 + index * 4, true)
            );
            if (rowMajor.every(Number.isFinite)) {
                positiveToDisplay = new Float32Array([
                    rowMajor[0], rowMajor[3], rowMajor[6],
                    rowMajor[1], rowMajor[4], rowMajor[7],
                    rowMajor[2], rowMajor[5], rowMajor[8]
                ]);
            }
            cameraNativeDisplay = false;
            headerLength += 36;
        }
        if ((flags & 32) !== 0 && dataView.byteLength >= headerLength + 36) {
            // Flag 32: optical-density dye unmixing matrix.
            const rowMajor = Array.from(
                { length: 9 },
                (_, index) => dataView.getFloat32(headerLength + index * 4, true)
            );
            if (rowMajor.every(Number.isFinite)) {
                negativeUnmix = new Float32Array([
                    rowMajor[0], rowMajor[3], rowMajor[6],
                    rowMajor[1], rowMajor[4], rowMajor[7],
                    rowMajor[2], rowMajor[5], rowMajor[8]
                ]);
                hasNegativeUnmix = true;
            }
            headerLength += 36;
        }
        if ((flags & 64) !== 0 && dataView.byteLength >= headerLength + 12) {
            // Flag 64: bounded per-channel midtone H-D gamma for unmixed abnormal negatives.
            const gammaValues = [0, 1, 2].map(index =>
                dataView.getFloat32(headerLength + index * 4, true)
            );
            if (hasNegativeUnmix
                && gammaValues.every(value => Number.isFinite(value) && value >= 0.50 && value <= 1.75)) {
                unmixMidtoneGamma = new Float32Array(gammaValues);
            }
            headerLength += 12;
        }
        const pixels = new Uint16Array(arrayBuffer, byteOffset + headerLength, width * height * 4);
        const wasShowingAnalyzedPositive = currentFilmPolarity === 'positive'
            || (autoInvertAppliedActiveImage && proxyHasAnalyzedBase);
        if (options.isResolutionUpgrade === true
            && wasShowingAnalyzedPositive
            && !baseAnalyzed
            && currentFilmPolarity !== 'positive') {
            console.warn('Resolution upgrade rejected: backend downgraded analysed base state', {
                stage: 'preview_resolution_upgrade_rejected',
                imageId: requestedId,
                width,
                height,
                previousProxyLongEdge: Math.max(proxyWidth, proxyHeight),
            });
            readyProxyIds.add(requestedId);
            if (loadingMask) loadingMask.classList.add('hidden');
            return false;
        }
        if (!webGLContextAvailable()) return false;
        const nextTexture = createPreviewTextureFromPixels(pixels, width, height);
        if ((token !== null && token !== currentImageRequestToken) || requestedId !== activeId) {
            gl.deleteTexture(nextTexture);
            return false;
        }

        const previousTexture = tex;
        tex = nextTexture;
        currentPositiveToDisplay = positiveToDisplay;
        currentCameraNativeDisplay = cameraNativeDisplay;
        currentNegativeUnmix = negativeUnmix;
        currentHasNegativeUnmix = hasNegativeUnmix;
        currentUnmixMidtoneGamma = unmixMidtoneGamma;
        proxyTextureRevision += 1;
        previewMipmapDirty = false;
        previewMipmapFilterLowered = false;
        if (previewMipmapTimer !== null) {
            clearTimeout(previewMipmapTimer);
            previewMipmapTimer = null;
        }
        proxyPixels = new Uint16Array(pixels);
        proxyWidth = width;
        proxyHeight = height;
        activeProxyIsFull = true;
        updateDustModeAvailability();
        if (Math.max(width, height) <= PREVIEW_PROXY_BASE_LONG_EDGE) {
            previewResolutionAttempts.delete(requestedId);
        }
        // The load is current: commit the frame's render metadata together with
        // its texture so the renderer never pairs one frame's pixels with
        // another frame's domain, base or flags.
        currentBaseDensity[0] = headerBaseDensity[0];
        currentBaseDensity[1] = headerBaseDensity[1];
        currentBaseDensity[2] = headerBaseDensity[2];
        if (!currentBaseColor) currentBaseColor = baseColorFromDensity(currentBaseDensity);
        currentProxyDomain = headerDomain;
        migrateRetiredSprocketTargetColor();
        // A proxy is a clear, linear negative until Auto Invert explicitly
        // computes and persists the film-base estimate. Do not clear the
        // per-image state when the same proxy is reloaded after analysis.
        proxyHasAnalyzedBase = currentFilmPolarity !== 'positive'
            && baseAnalyzed
            && autoInvertAppliedActiveImage;
        updatePolarityUI();
        readyProxyIds.add(requestedId);
        if (Math.max(width, height) <= PREVIEW_PROXY_BASE_LONG_EDGE) {
            addToCache(requestedId, arrayBuffer, requestedGeom);
        } else {
            // Keep an upgraded buffer only for the active WebGL texture. Holding
            // several 16-bit 4K RGBA copies in JS would make zooming consume
            // hundreds of megabytes in addition to the Rust and GPU buffers.
            proxyCache.delete(requestedId);
        }
        
        updateCanvasTransform(width, height);
        imageSizeIsProvisional = false;
        // Draw in this task. The placeholder is hidden only after this returns,
        // so the compositor never observes an empty, resized canvas.
        renderWebGL();
        if (previousTexture && previousTexture !== nextTexture) gl.deleteTexture(previousTexture);

        return true;
    } catch(e) {
        if (webGLContextLost || !gl || gl.isContextLost()) return false;
        console.error("Error parsing proxy buffer:", e);
        throw new Error(`Proxy buffer parse failed: ${diagnosticErrorText(e)}`, { cause: e });
    }
}

function setMode(mode) {
    const isBw = mode === 'BW' || mode === 'B&W';
    currentFilmMode = isBw ? 'BW' : 'Color';
    if (!isBw) {
        sliders.expr.el.disabled = false;
        sliders.expg.el.disabled = false;
        sliders.expb.el.disabled = false;
        sliders.saturation.el.disabled = false;
        sliders.temperature.el.disabled = false;
        sliders.tint.el.disabled = false;
    } else {
        sliders.expr.el.disabled = true;
        sliders.expg.el.disabled = true;
        sliders.expb.el.disabled = true;
        sliders.saturation.el.disabled = true;
        sliders.temperature.el.disabled = true;
        sliders.tint.el.disabled = true;
    }
    updateFilmModeButtons();
    updateWbEyedropperAvailability();
}

function updateDMinMaxDisplay() {
    const { dMin, dMax } = effectiveDensityEndpoints();
    document.getElementById('val-dmin').innerHTML = `<span class="text-red-400">${dMin[0].toFixed(3)}</span><span class="text-emerald-400">${dMin[1].toFixed(3)}</span><span class="text-blue-400">${dMin[2].toFixed(3)}</span>`;
    document.getElementById('val-dmax').innerHTML = `<span class="text-red-400">${dMax[0].toFixed(3)}</span><span class="text-emerald-400">${dMax[1].toFixed(3)}</span><span class="text-blue-400">${dMax[2].toFixed(3)}</span>`;
}

function applyMasterDensityOffsetSliders() {
    sliders.masterDmin.el.value = currentDMinOffset;
    sliders.masterDmin.val.textContent = formatSliderValue('masterDmin', currentDMinOffset);
    lastMasterDmin = currentDMinOffset;
    sliders.masterDmax.el.value = currentDMaxOffset;
    sliders.masterDmax.val.textContent = formatSliderValue('masterDmax', currentDMaxOffset);
    lastMasterDmax = currentDMaxOffset;
}

function updateUIFromParams(params, geom) {
    current_geom = NexFilmGeometry.normalizeGeometryState(geom || current_geom);
    currentDustSpots = Array.isArray(params?.dust_spots)
        ? JSON.parse(JSON.stringify(params.dust_spots))
        : [];
    updateDustPanelState();
    currentDMin = params.d_min.slice();
    currentDMax = params.d_max.slice();
    currentDMinOffset = Number(params.d_min_offset) || 0;
    currentDMaxOffset = Number(params.d_max_offset) || 0;
    currentPositivePreprocess = normalizePositivePreprocess(params.positive_preprocess);
    histogramReadbackReady = false;
    updateDMinMaxDisplay();
    applyMasterDensityOffsetSliders();
    
    sliders.exposure.el.value = params.exposure;
    sliders.gamma.el.value = params.gamma;
    sliders.contrast.el.value = params.contrast ?? 0;
    sliders.saturation.el.value = params.saturation ?? 0;
    sliders.temperature.el.value = params.temperature ?? 0;
    sliders.tint.el.value = params.tint ?? params.hue ?? 0;
    sliders.expr.el.value = params.exp_r;
    sliders.expg.el.value = params.exp_g;
    sliders.expb.el.value = params.exp_b;
    if (params.highlights !== undefined) sliders.highlights.el.value = params.highlights;
    if (params.shadows !== undefined) sliders.shadows.el.value = params.shadows;
    const restoredCurves = NexFilmToneCurve.curvesFromParams(params);
    if (JSON.stringify(restoredCurves) !== JSON.stringify(curvePoints)) {
        curvePoints = restoredCurves;
        invalidateCurveLut();
        drawToneCurve();
    }
    if (params.sharpening_amount !== undefined) sliders.sharpeningAmount.el.value = params.sharpening_amount;
    if (params.sharpening_radius !== undefined) sliders.sharpeningRadius.el.value = params.sharpening_radius;
    if (params.sharpening_detail !== undefined) sliders.sharpeningDetail.el.value = params.sharpening_detail;
    if (params.sharpening_masking !== undefined) sliders.sharpeningMasking.el.value = params.sharpening_masking;
    if (params.texture !== undefined) sliders.texture.el.value = params.texture;
    if (params.clarity !== undefined) sliders.clarity.el.value = params.clarity;
    if (params.dehaze !== undefined) sliders.dehaze.el.value = params.dehaze;
    sliders.lutOpacity.el.value = params.lut_opacity ?? 1.0;
    sliders.paperBaseTint.el.value = params.print_paper_tint ?? 0.0;
    sliders.printContrast.el.value = params.print_contrast ?? 0.0;
    currentWorkingColorspace = normalizeWorkingColorspace(params.working_colorspace || 'linear-srgb');
    selectColorspace.value = currentWorkingColorspace;
    
    currentSprocketUV = params.sprocket_uv ? new Float32Array(params.sprocket_uv) : new Float32Array([-1.0, -1.0]);
    currentSprocketTolerance = (params.sprocket_tolerance !== undefined && params.sprocket_tolerance !== null) ? params.sprocket_tolerance : 0.10;
    currentSprocketFeather = (params.sprocket_feather !== undefined && params.sprocket_feather !== null) ? params.sprocket_feather : 0.05;
    currentSprocketTargetColor = params.sprocket_target_color ? new Float32Array(params.sprocket_target_color) : null;
    currentSprocketTargetColorVersion = currentSprocketTargetColor
        ? (params.sprocket_target_color_version != null
            && Number.isFinite(Number(params.sprocket_target_color_version))
            ? Number(params.sprocket_target_color_version)
            : 1)
        : null;
    
    sliders.sprocketTolerance.el.value = currentSprocketTolerance;
    sliders.sprocketFeather.el.value = currentSprocketFeather;
    
    for (const key in sliders) {
        const s = sliders[key];
        s.val.textContent = formatSliderValue(key, s.el.value);
        updateSliderTrack(s.el);
    }
    updatePerspectiveUI();
    setMode(params.film_mode === 'BW' ? 'BW' : 'Color');
    currentFilmPolarity = params.film_polarity === 'positive' ? 'positive' : 'negative';
    currentInversionEnabled = currentFilmPolarity === 'positive'
        ? false
        : Boolean(params.inversion_enabled);
    autoInvertAppliedActiveImage = currentFilmPolarity === 'positive' || currentInversionEnabled;
    updatePolarityUI();
    if (activeProxyIsFull && proxyPixels) migrateRetiredSprocketTargetColor();
}

let backendSyncTimeout = null;
let pendingBackendSync = null;

function discardPendingImageWrites() {
    if (backendSyncTimeout) {
        clearTimeout(backendSyncTimeout);
        backendSyncTimeout = null;
    }
    if (thumbnailPersistTimeout) {
        clearTimeout(thumbnailPersistTimeout);
        thumbnailPersistTimeout = null;
    }
    pendingBackendSync = null;
    pendingThumbnailPersist = null;
}

async function flushPendingBackendSync() {
    if (backendSyncTimeout) {
        clearTimeout(backendSyncTimeout);
        backendSyncTimeout = null;
    }
    const pending = pendingBackendSync;
    pendingBackendSync = null;
    if (!pending) return;
    try {
        if (pending.key === 'angle') {
            await persistGeometryQueued(pending.id, pending.geom, pending.generation);
        }
        await updateBackendParams(pending.id, pending.params, pending.generation);
    } catch (error) {
        if (!String(error).includes('STALE_DEVELOPMENT_OPERATION') && !pendingBackendSync) {
            pendingBackendSync = pending;
        }
        throw error;
    }
}

function scheduleBackendSync(key) {
    if (backendSyncTimeout) clearTimeout(backendSyncTimeout);
    const id = activeId;
    const params = saveCurrentState();
    if (!id || !params) return;
    pendingBackendSync = {
        id,
        key,
        params,
        geom: JSON.parse(JSON.stringify(current_geom)),
        generation: developOperationRevision,
    };
    backendSyncTimeout = setTimeout(async () => {
        const targetId = pendingBackendSync?.id;
        const generation = pendingBackendSync?.generation;
        const shouldReprocessGeometry = pendingBackendSync?.key === 'angle'
            && targetId === activeId
            && hasProcessedActiveImage;
        try {
            await flushPendingBackendSync();
            if (targetId !== activeId || generation !== developOperationRevision) return;
            if (shouldReprocessGeometry) {
                await reloadDevelopProxy(current_geom, { showLoading: false });
            }
            requestThumbnailSync();
        } catch (error) {
            if (String(error).includes('STALE_DEVELOPMENT_OPERATION')) return;
            console.error("Failed to persist edit state", error);
            showToast("Could not save the latest edit: " + error, "error");
        }
    }, 250);
}

// Lightroom shows the sharpening work itself while Alt is held over one of the
// Sharpening sliders: Amount, Radius and Detail draw the sharpening signal on a
// mid grey field, Masking draws the mask. The mode is only ever on for the
// canvas — the scopes keep measuring the base render and the stored thumbnail
// always keeps the finished frame.
const SHARPENING_PREVIEW_MODES = {
    sharpeningAmount: 2,
    sharpeningRadius: 2,
    sharpeningDetail: 2,
    sharpeningMasking: 1,
};
let sharpeningDragKey = null;
let sharpeningPreviewAlt = false;

function sharpeningPreviewMode() {
    if (!sharpeningDragKey || !sharpeningPreviewAlt) return 0;
    return SHARPENING_PREVIEW_MODES[sharpeningDragKey] || 0;
}

function setSharpeningPreviewAlt(next) {
    if (next === sharpeningPreviewAlt) return;
    sharpeningPreviewAlt = next;
    if (sharpeningDragKey) requestRender();
}

window.addEventListener('keydown', (event) => {
    if (event.key === 'Alt') setSharpeningPreviewAlt(true);
});
window.addEventListener('keyup', (event) => {
    if (event.key === 'Alt') setSharpeningPreviewAlt(false);
});
// A window that loses focus never delivers the matching keyup.
window.addEventListener('blur', () => setSharpeningPreviewAlt(false));

for (const key in sliders) {
    const s = sliders[key];
    const endSliderInteraction = () => {
        if (activeSliderEnd !== endSliderInteraction) return;
        activeSliderEnd = null;
        if (sharpeningDragKey === key) {
            sharpeningDragKey = null;
            sharpeningPreviewAlt = false;
        }
        sliderDragActive = false;
        histogramReadbackReady = false;
        requestRender();
        scheduleInstantThumbnailUpdate();
    };
    s.el.addEventListener('pointerdown', event => {
        activeSliderEnd = endSliderInteraction;
        sliderDragActive = true;
        if (SHARPENING_PREVIEW_MODES[key]) {
            sharpeningDragKey = key;
            sharpeningPreviewAlt = event.altKey;
        }
        if (event.detail <= 1) pushUndoState();
    });
    s.el.addEventListener('pointerup', endSliderInteraction);
    s.el.addEventListener('pointercancel', endSliderInteraction);
    s.el.addEventListener('input', (e) => {
        s.val.textContent = formatSliderValue(key, e.target.value);
        if (key === 'angle') {
            current_geom.angle = parseFloat(e.target.value);
        } else if (key === 'sprocketTolerance') {
            currentSprocketTolerance = parseFloat(e.target.value);
        } else if (key === 'sprocketFeather') {
            currentSprocketFeather = parseFloat(e.target.value);
        }
        updateSliderTrack(e.target);
        requestRender();
    });
    s.el.addEventListener('change', () => {
        scheduleBackendSync(key);
    });
}

// Native range inputs keep their own drag handling. Finish the interaction even
// when the pointer is released outside the input or the window loses capture.
window.addEventListener('pointerup', () => activeSliderEnd?.());
window.addEventListener('pointercancel', () => activeSliderEnd?.());

function finishRangeWheelInteraction() {
    if (rangeWheelCommitTimer !== null) {
        window.clearTimeout(rangeWheelCommitTimer);
        rangeWheelCommitTimer = null;
    }
    const el = rangeWheelActiveElement;
    rangeWheelActiveElement = null;
    if (!el) return;
    sliderDragActive = false;
    histogramReadbackReady = false;
    el.dispatchEvent(new Event('change', { bubbles: true }));
    requestRender();
    scheduleInstantThumbnailUpdate();
}

function setupRangeWheelInput() {
    document.querySelectorAll('#view-develop input[type="range"]').forEach(el => {
        if (el.dataset.rangeWheelReady === 'true') return;
        el.dataset.rangeWheelReady = 'true';
        el.addEventListener('wheel', event => {
            if (el.disabled || rangeWheelArmedElement !== el) return;
            const delta = normalizeWheelDelta(event, el.clientWidth || 100);
            const next = getWheelRangeValue({
                value: el.value,
                min: el.min,
                max: el.max,
                step: el.step,
                deltaX: delta.x,
                deltaY: delta.y,
                shiftKey: event.shiftKey,
                altKey: event.altKey,
            });
            if (Number(el.value) === next) return;
            event.preventDefault();
            if (rangeWheelActiveElement && rangeWheelActiveElement !== el) {
                finishRangeWheelInteraction();
            }
            if (!rangeWheelActiveElement) {
                rangeWheelActiveElement = el;
                sliderDragActive = true;
                if (activeId) pushUndoState();
            }
            el.value = String(next);
            el.dispatchEvent(new Event('input', { bubbles: true }));
            if (rangeWheelCommitTimer !== null) window.clearTimeout(rangeWheelCommitTimer);
            rangeWheelCommitTimer = window.setTimeout(finishRangeWheelInteraction, 180);
        }, { passive: false });
    });
}

function setupEditableRangeValue(el, val, { format = value => String(value), recordUndo = false } = {}) {
    if (!el || !val || val.dataset.rangeEditingReady === 'true') return;
    val.dataset.rangeEditingReady = 'true';
    val.classList.add('slider-value');
    val.contentEditable = 'plaintext-only';
    val.spellcheck = false;
    val.title = 'Click to enter a value';

    const restoreValue = () => {
        val.textContent = format(el.value);
    };
    const commitValue = () => {
        if (el.disabled) {
            restoreValue();
            return;
        }
        const parsed = finiteNumber(val.textContent, Number.NaN);
        if (!Number.isFinite(parsed)) {
            restoreValue();
            return;
        }
        const next = clampRangeValue(parsed, el.min, el.max, el.step);
        if (Number(el.value) === next) {
            restoreValue();
            return;
        }
        if (recordUndo && activeId) pushUndoState();
        el.value = String(next);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        restoreValue();
    };

    val.addEventListener('focus', () => {
        if (el.disabled) {
            val.blur();
            return;
        }
        const range = document.createRange();
        range.selectNodeContents(val);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
    });
    val.addEventListener('blur', commitValue);
    val.addEventListener('keydown', event => {
        if (event.key === 'Enter') {
            event.preventDefault();
            val.blur();
        } else if (event.key === 'Escape') {
            event.preventDefault();
            restoreValue();
            val.blur();
        }
    });
}

function setupEditableSliderValues() {
    Object.entries(sliders).forEach(([key, { el, val }]) => {
        setupEditableRangeValue(el, val, {
            format: value => formatSliderValue(key, value),
            recordUndo: true,
        });
    });

    document.querySelectorAll('output[for]').forEach(output => {
        const el = document.getElementById(output.getAttribute('for'));
        if (!el || el.type !== 'range') return;
        const format = value => {
            if (el.id === 'perspective-rotate') return finiteNumber(value).toFixed(2) + '°';
            if (el.id === 'perspective-scale') return Math.round(finiteNumber(value)) + '%';
            return String(Math.round(finiteNumber(value)));
        };
        setupEditableRangeValue(el, output, {
            format,
            recordUndo: Boolean(el.closest('#view-develop')),
        });
    });
}

function setupRangeDoubleClickReset() {
    document.querySelectorAll('input[type="range"]').forEach(el => {
        el.addEventListener('dblclick', event => {
            event.preventDefault();
            if (el.disabled) return;
            const next = resetRangeValue({
                min: el.min,
                max: el.max,
                step: el.step,
                defaultValue: el.dataset.resetValue ?? el.defaultValue ?? el.getAttribute('value') ?? 0,
            });
            if (Number(el.value) === next) return;
            el.value = String(next);
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
        });
    });
}

setupEditableSliderValues();
setupRangeDoubleClickReset();
setupRangeWheelInput();

// ==========================================
// Collapsible inspector sections
// ==========================================

function readCollapsedModules() {
    try {
        const stored = JSON.parse(localStorage.getItem(COLLAPSED_MODULES_KEY) || '[]');
        return new Set(
            Array.isArray(stored) ? stored.filter(name => COLLAPSED_MODULE_NAMES.includes(name)) : []
        );
    } catch (error) {
        console.debug('Could not read the collapsed sections', error);
        return new Set();
    }
}

const collapsedModules = readCollapsedModules();

function persistCollapsedModules() {
    try {
        localStorage.setItem(COLLAPSED_MODULES_KEY, JSON.stringify(Array.from(collapsedModules)));
    } catch (error) {
        console.debug('Could not remember the collapsed sections', error);
    }
}

// The triangle in the section header collapses the module the way Lightroom
// does: the title stays, the controls go. The state is global rather than per
// frame, and it survives a restart.
function setModuleCollapsed(name, collapsed, { persist = true } = {}) {
    const group = collapsibleModules.find(element => element.dataset.collapsibleModule === name);
    if (!group) return;
    const toggle = group.querySelector('[data-collapse-toggle]');
    group.classList.toggle('is-collapsed', collapsed);
    if (toggle) toggle.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
    if (collapsed) collapsedModules.add(name);
    else collapsedModules.delete(name);
    if (persist) persistCollapsedModules();
}

function applyCollapsedModules() {
    for (const name of COLLAPSED_MODULE_NAMES) {
        setModuleCollapsed(name, collapsedModules.has(name), { persist: false });
    }
}

for (const group of collapsibleModules) {
    const toggle = group.querySelector('[data-collapse-toggle]');
    if (!toggle) continue;
    toggle.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        const name = group.dataset.collapsibleModule;
        setModuleCollapsed(name, !group.classList.contains('is-collapsed'));
        requestModuleNavSync();
    });
}

applyCollapsedModules();

// ==========================================
// Tone Curve editor
// ==========================================

function invalidateCurveLut() {
    curveLutDirty = true;
    curveLutRevision += 1;
}

// The preview applies the curve through a 1024-entry RGBA table — red, green,
// blue and the composite in the alpha channel — which is the table the CPU
// renderer samples as well.
function buildCurveLutPixels() {
    const size = NexFilmToneCurve.LUT_SIZE;
    const red = NexFilmToneCurve.buildLut(curvePoints.red);
    const green = NexFilmToneCurve.buildLut(curvePoints.green);
    const blue = NexFilmToneCurve.buildLut(curvePoints.blue);
    const rgb = NexFilmToneCurve.buildLut(curvePoints.rgb);
    const pixels = new Float32Array(size * 4);
    for (let index = 0; index < size; index += 1) {
        pixels[index * 4] = red[index];
        pixels[index * 4 + 1] = green[index];
        pixels[index * 4 + 2] = blue[index];
        pixels[index * 4 + 3] = rgb[index];
    }
    return pixels;
}

function ensureCurveLutTexture() {
    if (!webGLContextAvailable()) return;
    if (NexFilmToneCurve.curvesAreIdentity(curvePoints)) {
        hasCurveLut = false;
        return;
    }
    // Unit 3 is the curve table's own unit: uploading here can never rebind the
    // picture texture the base pass samples from unit 0.
    gl.activeTexture(gl.TEXTURE3);
    if (!curveLutTexture) {
        curveLutTexture = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, curveLutTexture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texImage2D(
            gl.TEXTURE_2D,
            0,
            gl.RGBA16F,
            NexFilmToneCurve.LUT_SIZE,
            1,
            0,
            gl.RGBA,
            gl.FLOAT,
            buildCurveLutPixels()
        );
    } else if (curveLutDirty) {
        gl.bindTexture(gl.TEXTURE_2D, curveLutTexture);
        // Updating the contents keeps the allocation and the driver's pending
        // draws intact; re-specifying the storage every frame is what made the
        // preview flicker while the curve was being dragged.
        gl.texSubImage2D(
            gl.TEXTURE_2D,
            0,
            0,
            0,
            NexFilmToneCurve.LUT_SIZE,
            1,
            gl.RGBA,
            gl.FLOAT,
            buildCurveLutPixels()
        );
    } else {
        gl.bindTexture(gl.TEXTURE_2D, curveLutTexture);
    }
    curveLutDirty = false;
    hasCurveLut = true;
}

function activeCurvePoints() {
    return curvePoints[curveChannel] || NexFilmToneCurve.identityPoints();
}

// The plot is inset from the canvas edge. Both endpoints sit on the plot's
// corners, and a canvas that reaches into the element's rounded corner loses
// those few pixels twice over: the dot is clipped and, before any of that, the
// pointerdown that starts the drag is delivered to the element behind it.
const CURVE_PLOT_PADDING = 9;

function curveCanvasProjection() {
    const displayWidth = Math.max(1, Math.round(toneCurveCanvas.clientWidth || 1));
    const displayHeight = Math.max(1, Math.round(toneCurveCanvas.clientHeight || displayWidth));
    const scale = Math.min(window.devicePixelRatio || 1, 2);
    const pixelWidth = Math.max(1, Math.round(displayWidth * scale));
    const pixelHeight = Math.max(1, Math.round(displayHeight * scale));
    if (toneCurveCanvas.width !== pixelWidth) toneCurveCanvas.width = pixelWidth;
    if (toneCurveCanvas.height !== pixelHeight) toneCurveCanvas.height = pixelHeight;
    const padding = Math.round(CURVE_PLOT_PADDING * scale);
    const size = Math.max(16, Math.min(pixelWidth, pixelHeight) - padding * 2);
    return {
        pixelWidth,
        pixelHeight,
        size,
        originX: (pixelWidth - size) / 2,
        originY: (pixelHeight - size) / 2,
    };
}

function curveToPixel(projection, x, y) {
    return [
        projection.originX + x * projection.size,
        projection.originY + (1 - y) * projection.size,
    ];
}

function pixelToCurve(projection, clientX, clientY) {
    const rect = toneCurveCanvas.getBoundingClientRect();
    const scaleX = projection.pixelWidth / Math.max(1, rect.width);
    const scaleY = projection.pixelHeight / Math.max(1, rect.height);
    const x = ((clientX - rect.left) * scaleX - projection.originX) / projection.size;
    const y = 1 - ((clientY - rect.top) * scaleY - projection.originY) / projection.size;
    return [Math.min(1, Math.max(0, x)), Math.min(1, Math.max(0, y))];
}

// The canvas paints its own grid, so it has to follow the theme like the rest
// of the inspector instead of assuming the dark workspace.
function curvePalette() {
    const dark = document.body.dataset.theme !== 'light';
    return dark
        ? {
            backdrop: 'rgba(0, 0, 0, 0.22)',
            grid: 'rgba(255, 255, 255, 0.12)',
            diagonal: 'rgba(255, 255, 255, 0.18)',
            histogram: 'rgba(255, 255, 255, 0.14)',
            channel: { rgb: '#e6e6e6', red: '#e0574f', green: '#4fbe7d', blue: '#5a8fe0' },
            pointRing: 'rgba(0, 0, 0, 0.65)',
        }
        : {
            backdrop: 'rgba(255, 255, 255, 0.45)',
            grid: 'rgba(0, 0, 0, 0.10)',
            diagonal: 'rgba(0, 0, 0, 0.18)',
            histogram: 'rgba(0, 0, 0, 0.10)',
            channel: { rgb: '#3b3b3b', red: '#b8443c', green: '#2f855a', blue: '#3767ab' },
            pointRing: 'rgba(255, 255, 255, 0.75)',
        };
}

function drawCurveHistogram(context, projection) {
    if (!lastPixels || !lastPixels.length) return;
    // The scope readback only changes between renders, so the bins are cached
    // per channel and histogram revision: dragging a point redraws the curve,
    // not the distribution.
    const cacheKey = `${curveChannel}:${histogramVersion}`;
    if (curveHistogramCache.key !== cacheKey) {
        const bins = new Uint32Array(64);
        for (let index = 0; index < lastPixels.length; index += 4) {
            const red = lastPixels[index];
            const green = lastPixels[index + 1];
            const blue = lastPixels[index + 2];
            let value;
            if (curveChannel === 'red') value = red;
            else if (curveChannel === 'green') value = green;
            else if (curveChannel === 'blue') value = blue;
            else value = 0.299 * red + 0.587 * green + 0.114 * blue;
            bins[Math.min(63, Math.max(0, Math.round(value / 4)))] += 1;
        }
        curveHistogramCache = { key: cacheKey, bins };
    }
    const bins = curveHistogramCache.bins;
    let peak = 0;
    for (const count of bins) peak = Math.max(peak, count);
    if (peak <= 0) return;
    context.save();
    context.beginPath();
    context.moveTo(projection.originX, projection.originY + projection.size);
    for (let index = 0; index < bins.length; index += 1) {
        const x = projection.originX + (index / (bins.length - 1)) * projection.size;
        const height = Math.pow(bins[index] / peak, 0.5) * projection.size * 0.92;
        context.lineTo(x, projection.originY + projection.size - height);
    }
    context.lineTo(projection.originX + projection.size, projection.originY + projection.size);
    context.closePath();
    context.fillStyle = curvePalette().histogram;
    context.fill();
    context.restore();
}

function drawCurveLine(context, projection, points, color, lineWidth, dashed) {
    const normalized = NexFilmToneCurve.normalizePoints(points);
    const tangents = null;
    if (normalized.length < 2) return;
    context.save();
    context.strokeStyle = color;
    context.lineWidth = lineWidth;
    context.lineCap = 'round';
    context.lineJoin = 'round';
    if (dashed) context.setLineDash([4, 4]);
    context.beginPath();
    // The input range outside the first and last control points is a flat
    // extension. Drawing those runs explicitly keeps the endpoint shoulders
    // crisp even when the control points move away from the canvas corners.
    const [leftX, leftY] = curveToPixel(projection, 0, normalized[0][1]);
    context.moveTo(leftX, leftY);
    const [firstX, firstY] = curveToPixel(
        projection,
        normalized[0][0],
        normalized[0][1]
    );
    context.lineTo(firstX, firstY);
    const steps = Math.max(32, Math.round(projection.size / 4));
    const firstInput = normalized[0][0];
    const last = normalized[normalized.length - 1];
    const inputSpan = last[0] - firstInput;
    for (let step = 0; step <= steps; step += 1) {
        const x = firstInput + inputSpan * (step / steps);
        const y = NexFilmToneCurve.evaluate(normalized, x, tangents);
        const [pixelX, pixelY] = curveToPixel(projection, x, y);
        context.lineTo(pixelX, pixelY);
    }
    const [rightX, rightY] = curveToPixel(projection, 1, last[1]);
    context.lineTo(rightX, rightY);
    context.stroke();
    context.restore();
}

function drawToneCurve() {
    if (!curveCtx || !toneCurveCanvas) return;
    const projection = curveCanvasProjection();
    const context = curveCtx;
    const palette = curvePalette();
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, projection.pixelWidth, projection.pixelHeight);

    context.save();
    context.fillStyle = palette.backdrop;
    context.fillRect(projection.originX, projection.originY, projection.size, projection.size);
    drawCurveHistogram(context, projection);

    context.strokeStyle = palette.grid;
    context.lineWidth = 1;
    for (let step = 1; step < 4; step += 1) {
        const [lineX] = curveToPixel(projection, step / 4, 0);
        const [, lineY] = curveToPixel(projection, 0, step / 4);
        context.beginPath();
        context.moveTo(lineX, projection.originY);
        context.lineTo(lineX, projection.originY + projection.size);
        context.stroke();
        context.beginPath();
        context.moveTo(projection.originX, lineY);
        context.lineTo(projection.originX + projection.size, lineY);
        context.stroke();
    }
    context.strokeStyle = palette.diagonal;
    context.setLineDash([3, 3]);
    context.beginPath();
    const [startX, startY] = curveToPixel(projection, 0, 0);
    const [endX, endY] = curveToPixel(projection, 1, 1);
    context.moveTo(startX, startY);
    context.lineTo(endX, endY);
    context.stroke();
    context.setLineDash([]);

    // The other channels stay visible as thin guides, like the channel tabs in
    // Lightroom imply: you always see the shape you built on the others.
    for (const channel of NexFilmToneCurve.CHANNELS) {
        if (channel === curveChannel) continue;
        const points = curvePoints[channel];
        if (NexFilmToneCurve.isIdentity(points)) continue;
        drawCurveLine(context, projection, points, `${palette.channel[channel]}66`, 1.2, false);
    }
    drawCurveLine(
        context,
        projection,
        activeCurvePoints(),
        palette.channel[curveChannel],
        2,
        false
    );

    const points = NexFilmToneCurve.normalizePoints(activeCurvePoints());
    context.fillStyle = palette.channel[curveChannel];
    context.strokeStyle = palette.pointRing;
    context.lineWidth = 1;
    points.forEach((point, index) => {
        const [pixelX, pixelY] = curveToPixel(projection, point[0], point[1]);
        const highlighted = index === curveDragIndex || (curveHoverPoint === index);
        context.beginPath();
        context.arc(pixelX, pixelY, highlighted ? 6 : 4.5, 0, Math.PI * 2);
        context.fill();
        context.stroke();
    });
    context.restore();
}

function updateCurveReadout(point = null) {
    if (!toneCurveReadout) return;
    if (!point) {
        toneCurveReadout.hidden = true;
        toneCurveReadout.textContent = '';
        return;
    }
    const input = Math.round(point[0] * 255);
    const output = Math.round(point[1] * 255);
    toneCurveReadout.hidden = false;
    toneCurveReadout.textContent = `${i18nText('curve.in')}: ${input} · ${i18nText('curve.out')}: ${output}`;
}

function updateCurveHover(points, x, y) {
    curveHoverPoint = NexFilmToneCurve.findPointIndex(points, x, y);
    toneCurveCanvas.style.cursor = curveHoverPoint >= 0 ? 'grab' : 'crosshair';
    updateCurveReadout(curveHoverPoint >= 0 ? points[curveHoverPoint] : null);
    return curveHoverPoint;
}

function setCurveChannel(channel) {
    if (!NexFilmToneCurve.CHANNELS.includes(channel)) return;
    curveChannel = channel;
    curveHoverPoint = null;
    updateCurveReadout();
    curveChannelButtons.forEach(button => {
        const isActive = button.dataset.curveChannel === channel;
        button.classList.toggle('is-active', isActive);
        button.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    });
    drawToneCurve();
}

// A curve edit invalidates the preview LUT, redraws the editor and persists the
// new control points through the usual backend sync.
function commitCurveEdit({ persist = true } = {}) {
    invalidateCurveLut();
    drawToneCurve();
    requestRender();
    if (!persist) return;
    scheduleBackendSync('curve');
    scheduleInstantThumbnailUpdate();
}

curveChannelButtons.forEach(button => {
    button.addEventListener('click', () => setCurveChannel(button.dataset.curveChannel));
});

btnResetCurve?.addEventListener('click', () => {
    if (!NexFilmToneCurve.isIdentity(activeCurvePoints())) pushUndoState();
    curvePoints[curveChannel] = NexFilmToneCurve.identityPoints();
    curveHoverPoint = null;
    updateCurveReadout();
    commitCurveEdit();
});

toneCurveCanvas?.addEventListener('pointerdown', (event) => {
    if (!activeId) return;
    if (event.button !== 0) return;
    const projection = curveCanvasProjection();
    const [x, y] = pixelToCurve(projection, event.clientX, event.clientY);
    const points = NexFilmToneCurve.normalizePoints(activeCurvePoints());
    const hit = NexFilmToneCurve.findPointIndex(points, x, y);
    let insertedNewPoint = false;
    if (hit >= 0) {
        curveDragIndex = hit;
        curveDragUndoCaptured = false;
        curveDragChanged = false;
        curveHoverPoint = hit;
        updateCurveReadout(points[hit]);
        drawToneCurve();
    } else {
        const inserted = NexFilmToneCurve.insertPoint(points, x, y);
        if (!inserted) return;
        const insertedIndex = NexFilmToneCurve.findPointIndex(inserted, x, y);
        if (insertedIndex < 0) return;
        pushUndoState();
        curvePoints[curveChannel] = inserted;
        curveDragIndex = insertedIndex;
        curveDragUndoCaptured = true;
        curveDragChanged = true;
        curveHoverPoint = insertedIndex;
        updateCurveReadout(inserted[insertedIndex]);
        insertedNewPoint = true;
    }
    // A curve drag is a slider drag as far as the rest of the workspace is
    // concerned: the scope readback and the filmstrip capture stay out of the
    // way, so the preview keeps its frame rate and the histogram stops jumping.
    sliderDragActive = true;
    toneCurveCanvas.style.cursor = 'grabbing';
    try {
        toneCurveCanvas.setPointerCapture(event.pointerId);
    } catch (error) {
        // A synthetic pointer has nothing to capture. The drag still works
        // through the canvas listeners, and the window release handlers below
        // end it whether or not capture was granted.
        console.debug('Curve drag capture skipped', error);
    }
    event.preventDefault();
    if (insertedNewPoint) commitCurveEdit({ persist: false });
});

toneCurveCanvas?.addEventListener('pointermove', (event) => {
    if (!activeId) return;
    const projection = curveCanvasProjection();
    const [x, y] = pixelToCurve(projection, event.clientX, event.clientY);
    if (curveDragIndex === null) {
        const points = NexFilmToneCurve.normalizePoints(activeCurvePoints());
        const previousHover = curveHoverPoint;
        const hover = updateCurveHover(points, x, y);
        if (hover !== previousHover) drawToneCurve();
        return;
    }
    const points = NexFilmToneCurve.normalizePoints(activeCurvePoints());
    const current = points[curveDragIndex];
    if (!current) {
        finishCurveDrag();
        return;
    }
    const moved = NexFilmToneCurve.movePoint(points, curveDragIndex, x, y);
    const nextPoint = moved[curveDragIndex];
    const changed = Math.abs(nextPoint[0] - current[0]) > 1e-9
        || Math.abs(nextPoint[1] - current[1]) > 1e-9;
    if (!changed) {
        updateCurveReadout(nextPoint);
        return;
    }
    if (!curveDragUndoCaptured) {
        pushUndoState();
        curveDragUndoCaptured = true;
    }
    curveDragChanged = true;
    curvePoints[curveChannel] = moved;
    curveHoverPoint = curveDragIndex;
    updateCurveReadout(nextPoint);
    commitCurveEdit({ persist: false });
}, { passive: true });

function finishCurveDrag(event) {
    if (curveDragIndex === null) return;
    const changed = curveDragChanged;
    curveDragIndex = null;
    curveDragUndoCaptured = false;
    curveDragChanged = false;
    sliderDragActive = false;
    if (Number.isFinite(event?.clientX) && Number.isFinite(event?.clientY)) {
        const projection = curveCanvasProjection();
        const [x, y] = pixelToCurve(projection, event.clientX, event.clientY);
        updateCurveHover(NexFilmToneCurve.normalizePoints(activeCurvePoints()), x, y);
    } else {
        curveHoverPoint = null;
        updateCurveReadout();
        toneCurveCanvas.style.cursor = 'crosshair';
    }
    if (!changed) {
        drawToneCurve();
        return;
    }
    histogramReadbackReady = false;
    requestRender();
    commitCurveEdit();
}

toneCurveCanvas?.addEventListener('pointerup', finishCurveDrag);
toneCurveCanvas?.addEventListener('pointercancel', finishCurveDrag);
window.addEventListener('pointerup', finishCurveDrag);
window.addEventListener('pointercancel', finishCurveDrag);
toneCurveCanvas?.addEventListener('pointerleave', () => {
    if (curveDragIndex !== null) return;
    curveHoverPoint = null;
    updateCurveReadout();
    toneCurveCanvas.style.cursor = 'crosshair';
    drawToneCurve();
});

toneCurveCanvas?.addEventListener('dblclick', (event) => {
    if (!activeId) return;
    const projection = curveCanvasProjection();
    const [x, y] = pixelToCurve(projection, event.clientX, event.clientY);
    const points = NexFilmToneCurve.normalizePoints(activeCurvePoints());
    const hit = NexFilmToneCurve.findPointIndex(points, x, y);
    if (hit < 0) return;
    let updated;
    if (hit === 0) {
        updated = NexFilmToneCurve.movePoint(points, hit, 0, 0);
    } else if (hit === points.length - 1) {
        updated = NexFilmToneCurve.movePoint(points, hit, 1, 1);
    } else {
        updated = NexFilmToneCurve.removePoint(points, hit);
    }
    if (JSON.stringify(updated) === JSON.stringify(points)) return;
    event.preventDefault();
    pushUndoState();
    curvePoints[curveChannel] = updated;
    curveHoverPoint = null;
    updateCurveReadout();
    toneCurveCanvas.style.cursor = 'crosshair';
    commitCurveEdit();
});

toneCurveCanvas?.addEventListener('contextmenu', (event) => {
    if (!activeId) return;
    const projection = curveCanvasProjection();
    const [x, y] = pixelToCurve(projection, event.clientX, event.clientY);
    const points = NexFilmToneCurve.normalizePoints(activeCurvePoints());
    const hit = NexFilmToneCurve.findPointIndex(points, x, y);
    if (hit <= 0 || hit >= points.length - 1) return;
    event.preventDefault();
    pushUndoState();
    curvePoints[curveChannel] = NexFilmToneCurve.removePoint(points, hit);
    curveHoverPoint = null;
    updateCurveReadout();
    toneCurveCanvas.style.cursor = 'crosshair';
    commitCurveEdit();
});

if (typeof ResizeObserver !== 'undefined' && toneCurveCanvas) {
    const curveResizeObserver = new ResizeObserver(() => drawToneCurve());
    curveResizeObserver.observe(toneCurveCanvas);
}

function enableUI() {
    for (const key in sliders) {
        sliders[key].el.disabled = false;
        updateSliderTrack(sliders[key].el);
    }
    updateLutControlAvailability();
    btnCropMode.disabled = false;
    btnPerspectiveMode.disabled = false;
    btnResetPerspective.disabled = false;
    perspectiveConstrain.disabled = false;
    Object.values(perspectiveControls).forEach(control => { control.el.disabled = false; });
    Object.values(lensDistortionControls).forEach(control => { control.el.disabled = false; });
    cropAspectPreset.disabled = false;
    cropRotationInput.disabled = false;
    cropRotationRange.disabled = false;
    btnRecalibrate.disabled = false;
    btnAutoArea.disabled = false;
    setBatchApplyDisabled(false);
    btnResetCrop.disabled = false;
    btnSprocketPicker.disabled = false;
    btnResetColor.disabled = false;
    btnRotateLeft.disabled = false;
    btnRotateRight.disabled = false;
    btnFlipH.disabled = false;
    btnFlipV.disabled = false;
    updateDustModeAvailability();

    document.getElementById('btn-copy-settings').disabled = false;
    if (copiedSettings) document.getElementById('btn-paste-settings').disabled = false;
    updateWbEyedropperAvailability();
    void renderDevelopCalibrationProfile();
    // `enableUI` runs after the active pipeline is loaded and re-enables all
    // sliders in its generic setup. Re-apply the route-specific lock here.
    updatePipelineStatus();
    updateAutoInvertAvailability();

    canvasWrapper.style.display = 'block';
    // CSS containment: prevent layout reflow when WebGL canvas dimensions change
    canvasWrapper.style.contain = 'layout style paint';
    previewCanvas.style.willChange = 'contents';
}

function disableUI() {
    for (const key in sliders) {
        sliders[key].el.disabled = true;
    }
    selectLutDomain.disabled = true;
    btnCropMode.disabled = true;
    btnPerspectiveMode.disabled = true;
    btnResetPerspective.disabled = true;
    perspectiveConstrain.disabled = true;
    Object.values(perspectiveControls).forEach(control => { control.el.disabled = true; });
    Object.values(lensDistortionControls).forEach(control => { control.el.disabled = true; });
    cropAspectPreset.disabled = true;
    cropRotationInput.disabled = true;
    cropRotationRange.disabled = true;
    btnRecalibrate.disabled = true;
    btnAutoArea.disabled = true;
    setBatchApplyDisabled(true);
    btnResetCrop.disabled = true;
    btnAutoColor.disabled = true;
    btnAutoColorRoll.disabled = true;
    btnSprocketPicker.disabled = true;
    btnResetColor.disabled = true;
    btnRotateLeft.disabled = true;
    btnRotateRight.disabled = true;
    btnFlipH.disabled = true;
    btnFlipV.disabled = true;
    btnDust.disabled = true;
    if (isDustMode) setDustMode(false);
    currentDustSpots = [];
    updateDustPanelState();

    document.getElementById('btn-copy-settings').disabled = true;
    document.getElementById('btn-paste-settings').disabled = true;
    updateWbEyedropperAvailability();
    if (isEyedropperActive) setEyedropperActive(false);
    btnWbEyedropper.disabled = true;
    developCalibrationProfileSelect.disabled = true;
    updateLutControlAvailability();
    updateFilmModeButtons();
}

let allRolls = [];
let calibrationProfiles = [];
let scannerProfiles = [];
let selectedCalibrationProfileId = null;
let editingCalibrationProfileId = null;
let calibrationProfileDraftReferences = [];
let currentRollViewId = null;
let historyRollViewId = null;
let isRollEditing = false; // true only when Continue Editing (explicitly imported for editing), false for History preview
let editingRollId = null;
let currentImportSessionPaths = null;
let activeImportViewPaths = null;

function setHistoryRollDetail(rollId) {
    historyRollViewId = rollId || null;
    currentHistoryRollItemIds = new Set();
    clearImageSelection();
}

const rollPreviewCache = new Map();
const ROLL_PREVIEW_CACHE_MS = 15_000;
let relocateRollPreview = null;

function isLooseImportRoll(roll) {
    if (!roll) return false;
    return roll.format === 'Loose'
        || roll.film_stock === 'Loose Import'
        || roll.roll_id === 'LOOSE_DEFAULT'
        || /^loose_/i.test(roll.roll_id || '');
}

const calibrationReferenceKinds = [
    'dark_frame',
    'open_gate',
    'flat_field',
    'transmission_target',
    'spectral_capture',
];

const calibrationReferenceLabelKeys = {
    dark_frame: 'calibrationConfig.reference.dark_frame',
    open_gate: 'calibrationConfig.reference.open_gate',
    flat_field: 'calibrationConfig.reference.flat_field',
    transmission_target: 'calibrationConfig.reference.transmission_target',
    spectral_capture: 'calibrationConfig.reference.spectral_capture',
};

function calibrationLevelLabel(level) {
    const key = {
        smart_auto: 'calibrationConfig.levelSmartAuto',
        capture_corrected_experimental: 'calibrationConfig.levelCaptureExperimental',
        capture_characterized: 'calibrationConfig.levelCaptureCharacterized',
        density_calibrated: 'calibrationConfig.levelDensityCalibrated',
        scanner_input_estimate: 'calibrationConfig.levelScannerEstimate',
        scanner_input_characterized: 'calibrationConfig.levelScannerCharacterized',
        calibrated: 'calibrationConfig.levelCalibrated',
        spectral: 'calibrationConfig.levelSpectral',
    }[level] || 'calibrationConfig.levelSmartAuto';
    return i18nText(key);
}

function calibrationAvailabilityLabel(availability) {
    const key = {
        available: 'calibrationConfig.available',
        needs_attention: 'calibrationConfig.needsAttention',
        unsupported: 'calibrationConfig.unsupported',
    }[availability] || 'calibrationConfig.needsAttention';
    return i18nText(key);
}

function calibrationReferenceKindLabel(kind) {
    return i18nText(calibrationReferenceLabelKeys[kind] || 'calibrationConfig.notSelected');
}

function calibrationWarningText(warning) {
    const parts = String(warning || '').split('|', 2);
    const key = 'calibrationConfig.warning.' + parts[0];
    const translated = i18nText(key, { file: parts[1] || '' });
    return translated === key ? warning : translated;
}

function formatCalibrationDate(timestamp) {
    if (!Number.isFinite(Number(timestamp)) || Number(timestamp) <= 0) return i18nText('common.unknown');
    return new Intl.DateTimeFormat(i18n?.getLocale?.() || 'en', {
        year: 'numeric', month: 'short', day: '2-digit'
    }).format(new Date(Number(timestamp) * 1000));
}

function selectedCalibrationProfileView() {
    return calibrationProfiles.find(view => view.profile.profile_id === selectedCalibrationProfileId) || null;
}

let resolveCalibrationDeleteConfirmation = null;

function closeCalibrationDeleteConfirmation(confirmed = false) {
    calibrationDeleteModal?.classList.remove('is-open');
    calibrationDeleteModal?.setAttribute('aria-hidden', 'true');
    const resolve = resolveCalibrationDeleteConfirmation;
    resolveCalibrationDeleteConfirmation = null;
    resolve?.(confirmed);
}

function confirmCalibrationProfileDeletion(profileName) {
    if (!calibrationDeleteModal || !calibrationDeleteMessage) return Promise.resolve(false);
    calibrationDeleteMessage.textContent = i18nText('calibrationConfig.deleteConfirm', { name: profileName });
    calibrationDeleteModal.classList.add('is-open');
    calibrationDeleteModal.setAttribute('aria-hidden', 'false');
    requestAnimationFrame(() => btnConfirmCalibrationDelete?.focus());
    return new Promise(resolve => {
        resolveCalibrationDeleteConfirmation = resolve;
    });
}

btnCloseCalibrationDelete?.addEventListener('click', () => closeCalibrationDeleteConfirmation(false));
btnCancelCalibrationDelete?.addEventListener('click', () => closeCalibrationDeleteConfirmation(false));
btnConfirmCalibrationDelete?.addEventListener('click', () => closeCalibrationDeleteConfirmation(true));
calibrationDeleteModal?.addEventListener('click', event => {
    if (event.target === calibrationDeleteModal) closeCalibrationDeleteConfirmation(false);
});

async function loadCalibrationProfiles({ preserveSelection = true } = {}) {
    const previous = preserveSelection ? selectedCalibrationProfileId : null;
    calibrationProfiles = await invoke('get_calibration_profiles');
    selectedCalibrationProfileId = calibrationProfiles.some(view => view.profile.profile_id === previous)
        ? previous
        : (calibrationProfiles[0]?.profile.profile_id || null);
    renderCalibrationWorkspace();
    if (currentView === 'develop') await renderDevelopCalibrationProfile();
    return calibrationProfiles;
}

function createCalibrationStage(stage) {
    const row = document.createElement('div');
    row.className = 'calibration-stage';
    const dot = document.createElement('span');
    dot.className = 'calibration-stage-dot' + (stage.configured ? ' is-configured' : '');
    const copy = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = i18nText(stage.title);
    const description = document.createElement('small');
    description.textContent = i18nText(stage.description);
    copy.append(title, description);
    const status = document.createElement('span');
    status.className = 'calibration-stage-status' + (stage.configured ? ' is-configured' : '');
    status.textContent = i18nText(stage.configured
        ? 'calibrationConfig.referenceReady'
        : 'calibrationConfig.usingDefault');
    row.append(dot, copy, status);
    return row;
}

function renderCalibrationProfileDetail(view) {
    const profile = view.profile;
    calibrationEmptyState.classList.add('hidden');
    calibrationProfileDetail.classList.remove('hidden');
    calibrationDetailName.textContent = profile.name;
    calibrationDetailCreated.textContent = i18nText('calibrationConfig.created', {
        date: formatCalibrationDate(profile.created_at)
    });
    calibrationDetailLevel.textContent = calibrationLevelLabel(profile.calibration_level);
    calibrationDetailAvailability.textContent = calibrationAvailabilityLabel(view.availability);
    calibrationDetailAvailability.className = view.availability === 'available' ? 'is-available' : 'is-warning';
    calibrationDetailCamera.textContent = profile.camera || i18nText('common.unknown');
    calibrationDetailLight.textContent = profile.light_source || i18nText('common.unknown');
    calibrationDetailLens.textContent = profile.lens || i18nText('common.unknown');
    calibrationDetailReferenceCount.textContent = String(profile.references.length);
    const referenceKinds = new Set(profile.references.map(reference => reference.kind));
    if (btnRunCalibrationSession) {
        btnRunCalibrationSession.disabled = !(
            referenceKinds.has('dark_frame')
            && referenceKinds.has('open_gate')
            && profile.camera
            && profile.light_source
        );
    }

    calibrationDetailWarnings.replaceChildren();
    calibrationDetailWarnings.classList.toggle('hidden', view.warnings.length === 0);
    view.warnings.forEach(warning => {
        const paragraph = document.createElement('p');
        paragraph.textContent = calibrationWarningText(warning);
        calibrationDetailWarnings.appendChild(paragraph);
    });

    const kinds = referenceKinds;
    const stages = [
        { title: 'calibrationConfig.stage.dark', description: 'calibrationConfig.stage.darkDescription', configured: kinds.has('dark_frame') },
        { title: 'calibrationConfig.stage.openGate', description: 'calibrationConfig.stage.openGateDescription', configured: kinds.has('open_gate') },
        { title: 'calibrationConfig.stage.flatField', description: 'calibrationConfig.stage.flatFieldDescription', configured: kinds.has('flat_field') },
        { title: 'calibrationConfig.stage.captureSeparation', description: 'calibrationConfig.stage.captureSeparationDescription', configured: Boolean(profile.payload?.fit_model) || kinds.has('spectral_capture') },
        { title: 'calibrationConfig.stage.densityReference', description: 'calibrationConfig.stage.densityReferenceDescription', configured: kinds.has('transmission_target') },
        { title: 'calibrationConfig.stage.filmReconstruction', description: 'calibrationConfig.stage.filmReconstructionDescription', configured: false },
    ];
    calibrationPipeline.replaceChildren(...stages.map(createCalibrationStage));

    calibrationDetailReferences.replaceChildren();
    if (profile.references.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'calibration-reference-empty';
        empty.textContent = i18nText('calibrationConfig.noReferences');
        calibrationDetailReferences.appendChild(empty);
    } else {
        profile.references.forEach(reference => {
            const row = document.createElement('div');
            row.className = 'calibration-reference-item';
            const kind = document.createElement('strong');
            kind.textContent = calibrationReferenceKindLabel(reference.kind);
            const name = document.createElement('span');
            name.textContent = reference.file_name;
            name.title = reference.file_path;
            row.append(kind, name);
            calibrationDetailReferences.appendChild(row);
        });
    }
}

function renderCalibrationWorkspace() {
    if (!calibrationProfileList) return;
    calibrationProfileCount.textContent = String(calibrationProfiles.length);
    calibrationProfileList.replaceChildren();
    if (calibrationProfiles.length === 0) {
        const message = document.createElement('div');
        message.className = 'calibration-profile-list-empty';
        message.textContent = i18nText('calibrationConfig.noProfiles');
        calibrationProfileList.appendChild(message);
        calibrationEmptyState.classList.remove('hidden');
        calibrationProfileDetail.classList.add('hidden');
        return;
    }
    calibrationProfiles.forEach(view => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'calibration-profile-item' + (view.profile.profile_id === selectedCalibrationProfileId ? ' is-active' : '');
        const dot = document.createElement('span');
        dot.className = 'calibration-profile-item-dot ' + (view.availability === 'available' ? 'is-available' : 'is-warning');
        const copy = document.createElement('span');
        const name = document.createElement('strong');
        name.textContent = view.profile.name;
        const detail = document.createElement('small');
        detail.textContent = calibrationLevelLabel(view.profile.calibration_level) + ' · ' + calibrationAvailabilityLabel(view.availability);
        copy.append(name, detail);
        button.append(dot, copy);
        button.addEventListener('click', () => {
            selectedCalibrationProfileId = view.profile.profile_id;
            renderCalibrationWorkspace();
        });
        calibrationProfileList.appendChild(button);
    });
    const selected = selectedCalibrationProfileView() || calibrationProfiles[0];
    selectedCalibrationProfileId = selected.profile.profile_id;
    renderCalibrationProfileDetail(selected);
}

function renderCalibrationReferenceEditor() {
    calibrationReferenceEditor.replaceChildren();
    calibrationReferenceKinds.forEach(kind => {
        const reference = calibrationProfileDraftReferences.find(item => item.kind === kind);
        const row = document.createElement('div');
        row.className = 'calibration-reference-editor-row';
        const copy = document.createElement('div');
        const title = document.createElement('strong');
        title.textContent = calibrationReferenceKindLabel(kind);
        const file = document.createElement('small');
        file.textContent = reference?.file_name || i18nText('calibrationConfig.notSelected');
        file.title = reference?.file_path || '';
        copy.append(title, file);
        const actions = document.createElement('div');
        actions.className = 'calibration-reference-actions';
        const choose = document.createElement('button');
        choose.type = 'button';
        choose.textContent = i18nText(reference ? 'calibrationConfig.replace' : 'calibrationConfig.choose');
        choose.addEventListener('click', async () => {
            try {
                const selected = await invoke('choose_calibration_reference', { kind });
                if (!selected) return;
                calibrationProfileDraftReferences = calibrationProfileDraftReferences.filter(item => item.kind !== kind);
                calibrationProfileDraftReferences.push(selected);
                renderCalibrationReferenceEditor();
            } catch (error) {
                showToast(i18nText('calibrationConfig.referenceFailed', { error }), 'error');
            }
        });
        actions.appendChild(choose);
        if (reference) {
            const remove = document.createElement('button');
            remove.type = 'button';
            remove.className = 'is-remove';
            remove.textContent = '×';
            remove.title = i18nText('actions.delete');
            remove.addEventListener('click', () => {
                calibrationProfileDraftReferences = calibrationProfileDraftReferences.filter(item => item.reference_id !== reference.reference_id);
                renderCalibrationReferenceEditor();
            });
            actions.appendChild(remove);
        }
        row.append(copy, actions);
        calibrationReferenceEditor.appendChild(row);
    });
}

function openCalibrationProfileEditor(view = null) {
    const profile = view?.profile || null;
    editingCalibrationProfileId = profile?.profile_id || null;
    calibrationProfileName.value = profile?.name || '';
    calibrationProfileCamera.value = profile?.camera || '';
    calibrationProfileLight.value = profile?.light_source || '';
    calibrationProfileLens.value = profile?.lens || '';
    calibrationProfileNotes.value = profile?.notes || '';
    calibrationFitDomain.value = 'transmission_rgb';
    calibrationFitPatches.value = '';
    if (profile?.payload?.fit_measurements?.patches) {
        const measurements = profile.payload.fit_measurements;
        calibrationFitDomain.value = measurements.patches[0]?.reference_domain || 'transmission_rgb';
        calibrationFitPatches.value = measurements.patches.map(patch => [
            patch.patch_id,
            patch.position?.[0] ?? '',
            patch.position?.[1] ?? '',
            patch.reference_value?.[0] ?? '',
            patch.reference_value?.[1] ?? '',
            patch.reference_value?.[2] ?? '',
            patch.validation ? 'validate' : 'train',
        ].join(',')).join('\n');
    }
    calibrationProfileDraftReferences = (profile?.references || []).map(reference => ({ ...reference }));
    calibrationProfileModalTitle.textContent = i18nText(profile
        ? 'calibrationConfig.editProfile'
        : 'calibrationConfig.newProfile');
    renderCalibrationReferenceEditor();
    calibrationProfileModal.classList.add('is-open');
    calibrationProfileModal.setAttribute('aria-hidden', 'false');
    requestAnimationFrame(() => calibrationProfileName.focus());
}

function closeCalibrationProfileEditor() {
    calibrationProfileModal.classList.remove('is-open');
    calibrationProfileModal.setAttribute('aria-hidden', 'true');
    editingCalibrationProfileId = null;
    calibrationProfileDraftReferences = [];
}

async function renderDevelopCalibrationProfile() {
    if (!developCalibrationProfileSelect) return;
    const rollId = getDevelopRollId();
    const roll = allRolls.find(candidate => candidate.roll_id === rollId) || null;
    const smartAuto = document.createElement('option');
    smartAuto.value = '';
    smartAuto.textContent = i18nText('calibrationConfig.smartAuto');
    const options = [smartAuto];
    calibrationProfiles.forEach(view => {
        const option = document.createElement('option');
        option.value = view.profile.profile_id;
        option.textContent = view.profile.name + (view.availability === 'available'
            ? ''
            : ' (' + calibrationAvailabilityLabel(view.availability) + ')');
        options.push(option);
    });
    if (roll?.calibration_profile_id
        && !calibrationProfiles.some(view => view.profile.profile_id === roll.calibration_profile_id)) {
        const missing = document.createElement('option');
        missing.value = roll.calibration_profile_id;
        missing.textContent = i18nText('calibrationConfig.missingProfile');
        options.push(missing);
    }
    developCalibrationProfileSelect.replaceChildren(...options);
    developCalibrationProfileSelect.value = roll?.calibration_profile_id || '';
    if (!rollId || !roll) {
        developCalibrationProfileSelect.disabled = true;
        return;
    }
    const loose = isLooseImportRoll(roll);
    developCalibrationProfileSelect.disabled = loose || !activeId;

    const scannerNone = document.createElement('option');
    scannerNone.value = '';
    scannerNone.textContent = i18nText('scannerConfig.none');
    const scannerOptions = [scannerNone];
    scannerProfiles.forEach(record => {
        const option = document.createElement('option');
        option.value = record.profile.profile_id;
        option.textContent = `${record.profile.manufacturer} ${record.profile.model} · ${record.profile.verified ? i18nText('scannerConfig.characterized') : i18nText('scannerConfig.estimate')}`;
        scannerOptions.push(option);
    });
    if (roll?.scanner_profile_id && !scannerProfiles.some(record => record.profile.profile_id === roll.scanner_profile_id)) {
        const missing = document.createElement('option');
        missing.value = roll.scanner_profile_id;
        missing.textContent = i18nText('scannerConfig.missing');
        scannerOptions.push(missing);
    }
    developScannerProfileSelect.replaceChildren(...scannerOptions);
    developScannerProfileSelect.value = roll?.scanner_profile_id || '';
    developScannerProfileSelect.disabled = loose || !activeId;
}

btnNewCalibrationProfile?.addEventListener('click', () => openCalibrationProfileEditor());
btnImportScannerProfile?.addEventListener('click', async () => {
    try {
        const path = await invoke('choose_scanner_profile_file');
        if (!path) return;
        await invoke('import_scanner_profile', { path });
        scannerProfiles = await invoke('get_scanner_profiles');
        await renderDevelopCalibrationProfile();
        showToast(i18nText('scannerConfig.saved'), 'success');
    } catch (error) {
        showToast(i18nText('scannerConfig.saveFailed', { error }), 'error');
    }
});
btnEmptyNewCalibrationProfile?.addEventListener('click', () => openCalibrationProfileEditor());
btnEditCalibrationProfile?.addEventListener('click', () => openCalibrationProfileEditor(selectedCalibrationProfileView()));
btnRunCalibrationSession?.addEventListener('click', async () => {
    const selected = selectedCalibrationProfileView();
    if (!selected) return;
    btnRunCalibrationSession.disabled = true;
    try {
        await invoke('run_capture_calibration_session', {
            profileId: selected.profile.profile_id,
        });
        await loadCalibrationProfiles();
        showToast(i18nText('calibrationConfig.sessionPassed'), 'success');
    } catch (error) {
        showToast(i18nText('calibrationConfig.sessionFailed', { error }), 'error');
    } finally {
        renderCalibrationWorkspace();
    }
});
btnCloseCalibrationProfile?.addEventListener('click', closeCalibrationProfileEditor);
btnCancelCalibrationProfile?.addEventListener('click', closeCalibrationProfileEditor);
calibrationProfileModal?.addEventListener('click', event => {
    if (event.target === calibrationProfileModal) closeCalibrationProfileEditor();
});
calibrationProfileModal?.addEventListener('keydown', event => {
    if (event.key === 'Escape') closeCalibrationProfileEditor();
});
calibrationProfileForm?.addEventListener('submit', async event => {
    event.preventDefault();
    btnSaveCalibrationProfile.disabled = true;
    try {
        const target = calibrationProfileDraftReferences.find(reference => reference.kind === 'transmission_target');
        const dark = calibrationProfileDraftReferences.find(reference => reference.kind === 'dark_frame');
        const open = calibrationProfileDraftReferences.find(reference => reference.kind === 'open_gate');
        const patchLines = String(calibrationFitPatches?.value || '')
            .split(/\r?\n/)
            .map(line => line.trim())
            .filter(Boolean);
        let fitSpec = null;
        if (patchLines.length > 0) {
            if (!target || !dark || !open) {
                throw new Error(i18nText('calibrationConfig.fitReferencesRequired'));
            }
            const patches = patchLines.map((line, index) => {
                const fields = line.split(',').map(value => value.trim());
                if (fields.length < 6) throw new Error(i18nText('calibrationConfig.fitLineInvalid', { line: index + 1 }));
                const numbers = fields.slice(1, 6).map(Number);
                if (numbers.some(value => !Number.isFinite(value))) throw new Error(i18nText('calibrationConfig.fitLineInvalid', { line: index + 1 }));
                const [x, y, r, g, b] = numbers;
                if (x < 0 || x > 1 || y < 0 || y > 1 || [r, g, b].some(value => value < 0)) {
                    throw new Error(i18nText('calibrationConfig.fitLineInvalid', { line: index + 1 }));
                }
                return {
                    patchId: fields[0],
                    position: [x, y],
                    referenceValue: [r, g, b],
                    referenceDomain: calibrationFitDomain.value,
                    validation: (fields[6] || '').toLowerCase() === 'validate',
                };
            });
            fitSpec = {
                darkFrame: dark.file_path,
                openFrame: open.file_path,
                flatFrame: calibrationProfileDraftReferences.find(reference => reference.kind === 'flat_field')?.file_path || null,
                targetFrame: target.file_path,
                patches,
            };
        }
        const saved = await invoke('save_calibration_profile', {
            input: {
                profileId: editingCalibrationProfileId,
                name: calibrationProfileName.value,
                camera: calibrationProfileCamera.value,
                lightSource: calibrationProfileLight.value,
                lens: calibrationProfileLens.value,
                notes: calibrationProfileNotes.value,
                references: calibrationProfileDraftReferences,
                fitSpec,
                clearFit: patchLines.length === 0,
            },
        });
        selectedCalibrationProfileId = saved.profile.profile_id;
        closeCalibrationProfileEditor();
        const savedIndex = calibrationProfiles.findIndex(view => view.profile.profile_id === saved.profile.profile_id);
        if (savedIndex >= 0) calibrationProfiles.splice(savedIndex, 1, saved);
        else calibrationProfiles.unshift(saved);
        renderCalibrationWorkspace();
        await loadCalibrationProfiles();
        showToast(i18nText('calibrationConfig.saved'), 'success');
    } catch (error) {
        showToast(i18nText('calibrationConfig.saveFailed', { error }), 'error');
    } finally {
        btnSaveCalibrationProfile.disabled = false;
    }
});
btnDeleteCalibrationProfile?.addEventListener('click', async () => {
    const selected = selectedCalibrationProfileView();
    if (!selected || !(await confirmCalibrationProfileDeletion(selected.profile.name))) return;
    btnDeleteCalibrationProfile.disabled = true;
    try {
        await invoke('delete_calibration_profile', { profileId: selected.profile.profile_id });
        selectedCalibrationProfileId = null;
        await loadCalibrationProfiles({ preserveSelection: false });
        showToast(i18nText('calibrationConfig.deleted'), 'success');
    } catch (error) {
        showToast(i18nText('calibrationConfig.deleteFailed', { error }), 'error');
    } finally {
        btnDeleteCalibrationProfile.disabled = false;
    }
});
developCalibrationProfileSelect?.addEventListener('change', async () => {
    const rollId = getDevelopRollId();
    const roll = allRolls.find(candidate => candidate.roll_id === rollId);
    if (!rollId || !roll) return;
    const previous = roll.calibration_profile_id || '';
    const profileId = developCalibrationProfileSelect.value || null;
    developCalibrationProfileSelect.disabled = true;
    try {
        await invoke('update_roll_calibration_profile', { rollId, profileId });
        roll.calibration_profile_id = profileId;
        for (const item of allLibraryItems) {
            if (item.roll_id === rollId) {
                proxyCache.delete(item.id);
                readyProxyIds.delete(item.id);
            }
        }
        if (activeId) {
            proxyCache.delete(activeId);
            readyProxyIds.delete(activeId);
            await selectImage(activeId, { force: true });
        }
        showToast(i18nText('calibrationConfig.rollSelectionSaved'), 'success');
    } catch (error) {
        developCalibrationProfileSelect.value = previous;
        showToast(i18nText('calibrationConfig.rollSelectionFailed', { error }), 'error');
    } finally {
        developCalibrationProfileSelect.disabled = isLooseImportRoll(roll) || !activeId;
    }
});

developScannerProfileSelect?.addEventListener('change', async () => {
    const rollId = getDevelopRollId();
    const roll = allRolls.find(candidate => candidate.roll_id === rollId);
    if (!rollId || !roll) return;
    const previous = roll.scanner_profile_id || '';
    const profileId = developScannerProfileSelect.value || null;
    developScannerProfileSelect.disabled = true;
    try {
        allRolls = await invoke('update_roll_scanner_profile', { rollId, profileId });
        for (const item of allLibraryItems) {
            if (item.roll_id === rollId) {
                proxyCache.delete(item.id);
                readyProxyIds.delete(item.id);
            }
        }
        if (activeId) await selectImage(activeId, { force: true });
        showToast(i18nText('scannerConfig.saved'), 'success');
    } catch (error) {
        developScannerProfileSelect.value = previous;
        showToast(i18nText('scannerConfig.saveFailed', { error }), 'error');
    } finally {
        developScannerProfileSelect.disabled = isLooseImportRoll(roll) || !activeId;
    }
});

function getVisibleArchiveRolls() {
    return allRolls.filter(roll => !isLooseImportRoll(roll));
}

function getRollPreviewCacheKey(roll) {
    const paths = roll.image_paths || [];
    return `${roll.roll_id}:${paths.length}:${paths[0] || ''}`;
}

function closeRelocateRollModal(force = false) {
    if (relocateInProgress && !force) return;
    relocateRollPreview = null;
    relocateRollModal?.classList.remove('is-open');
    relocateRollModal?.setAttribute('aria-hidden', 'true');
}

function appendRelocateStat(labelKey, value) {
    const cell = document.createElement('div');
    cell.className = 'relocate-roll-stat';
    const label = document.createElement('div');
    label.className = 'relocate-roll-stat-label';
    label.textContent = i18nText(labelKey);
    const count = document.createElement('div');
    count.className = 'relocate-roll-stat-value';
    count.textContent = String(value);
    cell.append(label, count);
    relocateRollStats.appendChild(cell);
}

function renderRelocateRollPreview(preview) {
    relocateRollFolder.textContent = i18nText('history.relocateFolderPath', {
        path: preview.folder || '',
    });
    relocateRollStats.replaceChildren();
    const matched = Array.isArray(preview.matched) ? preview.matched : [];
    const unmatched = Array.isArray(preview.unmatched) ? preview.unmatched : [];
    const ambiguous = Array.isArray(preview.ambiguous) ? preview.ambiguous : [];
    const conflicts = Array.isArray(preview.conflicts) ? preview.conflicts : [];
    appendRelocateStat('history.relocateTotal', preview.total_frames || 0);
    appendRelocateStat('history.relocateMatched', matched.length);
    appendRelocateStat(
        'history.relocateViaSubdir',
        matched.filter(entry => entry.via_subdirectory).length
    );
    appendRelocateStat('history.relocateUnchanged', preview.unchanged_count || 0);

    relocateRollDetails.replaceChildren();
    if (unmatched.length > 0) {
        const section = document.createElement('div');
        section.className = 'relocate-roll-detail-section';
        const heading = document.createElement('div');
        heading.className = 'relocate-roll-detail-heading';
        heading.textContent = i18nText('history.relocateUnmatched', { count: unmatched.length });
        const names = document.createElement('div');
        names.className = 'relocate-roll-detail-row';
        names.textContent = unmatched.join(', ');
        section.append(heading, names);
        relocateRollDetails.appendChild(section);
    }
    if (ambiguous.length > 0) {
        const section = document.createElement('div');
        section.className = 'relocate-roll-detail-section';
        const heading = document.createElement('div');
        heading.className = 'relocate-roll-detail-heading is-warning';
        heading.textContent = i18nText('history.relocateAmbiguous', { count: ambiguous.length });
        section.appendChild(heading);
        ambiguous.forEach(entry => {
            const row = document.createElement('div');
            row.className = 'relocate-roll-detail-row';
            row.textContent = `${entry.old_path} -> ${(entry.candidates || []).join(', ')}`;
            section.appendChild(row);
        });
        relocateRollDetails.appendChild(section);
    }
    if (conflicts.length > 0) {
        const section = document.createElement('div');
        section.className = 'relocate-roll-detail-section';
        const heading = document.createElement('div');
        heading.className = 'relocate-roll-detail-heading is-danger';
        heading.textContent = i18nText('history.relocateConflicts', { count: conflicts.length });
        section.appendChild(heading);
        conflicts.forEach(entry => {
            const row = document.createElement('div');
            row.className = 'relocate-roll-detail-row';
            const reasonKey = entry.reason === 'duplicate_target'
                ? 'history.relocateConflictDuplicate'
                : 'history.relocateConflictInUse';
            row.textContent = `${entry.old_path} -> ${entry.new_path} (${i18nText(reasonKey)})`;
            section.appendChild(row);
        });
        relocateRollDetails.appendChild(section);
    }
    if (matched.length > 0) {
        const section = document.createElement('div');
        section.className = 'relocate-roll-detail-section';
        const heading = document.createElement('div');
        heading.className = 'relocate-roll-detail-heading';
        heading.textContent = i18nText('history.relocateMatchedFiles');
        section.appendChild(heading);
        matched.forEach(entry => {
            const row = document.createElement('div');
            row.className = 'relocate-roll-detail-row';
            const suffix = entry.via_subdirectory
                ? ` (${i18nText('history.relocateSubdirLabel')})`
                : '';
            row.textContent = `${entry.old_path} -> ${entry.new_path}${suffix}`;
            section.appendChild(row);
        });
        relocateRollDetails.appendChild(section);
    }

    const hasMatches = matched.length > 0;
    relocateRollEmpty.classList.toggle('hidden', hasMatches);
    relocateRollEmpty.textContent = hasMatches ? '' : i18nText('history.relocateNoMatches');
    btnConfirmRelocateRoll.disabled = !hasMatches;
}

function applyRelocationToLocalState(rollId, mappings) {
    const mapping = new Map(
        (mappings || []).map(entry => [normalizePath(entry.old_path), entry.new_path])
    );
    if (mapping.size === 0) return new Set();
    const relocatedIds = new Set();
    const applyPath = path => mapping.get(normalizePath(path)) || path;
    allLibraryItems = allLibraryItems.map(item => {
        if (item.roll_id !== rollId) return item;
        const nextPath = mapping.get(normalizePath(item.file_path));
        if (!nextPath) return item;
        relocatedIds.add(item.id);
        return { ...item, file_path: nextPath, file_missing: false };
    });
    rememberItems(allLibraryItems);
    for (const [id, item] of itemIndex.entries()) {
        if (item.roll_id !== rollId) continue;
        const nextPath = mapping.get(normalizePath(item.file_path));
        if (!nextPath) continue;
        item.file_path = nextPath;
        item.file_missing = false;
        relocatedIds.add(id);
    }
    if (currentImportSessionPaths) {
        currentImportSessionPaths = uniqueImportPaths(
            currentImportSessionPaths.map(path => normalizePath(applyPath(path)))
        );
    }
    if (activeImportViewPaths) {
        activeImportViewPaths = uniqueImportPaths(
            activeImportViewPaths.map(path => normalizePath(applyPath(path)))
        );
    }
    relocatedIds.forEach(id => {
        proxyCache.delete(id);
        readyProxyIds.delete(id);
        proxyAnalyzedBaseIds.delete(id);
        proxyPreparePromises.delete(id);
        proxyDisplayPromises.delete(id);
    });
    for (const key of [...rollPreviewCache.keys()]) {
        if (key.startsWith(`${rollId}:`)) rollPreviewCache.delete(key);
    }
    return relocatedIds;
}

function relocationIsBusy() {
    return importInProgress
        || importDialogOpen
        || relocateDialogOpen
        || relocateInProgress
        || Boolean(relocateRollPreview);
}

function clearMissingFileState(id) {
    if (!id || missingFileId !== id) return;
    missingFileId = null;
    const missingUi = document.getElementById('missing-file-ui');
    missingUi?.classList.add('hidden');
    missingUi?.classList.remove('flex');
}

async function previewRelocateRoll(rollId) {
    if (!rollId) return;
    if (importInProgress || importDialogOpen) {
        showToast(i18nText('errors.waitImport'), 'error');
        return;
    }
    if (relocationIsBusy()) {
        showToast(i18nText('history.relocateBusy'), 'error');
        return;
    }
    relocateDialogOpen = true;
    try {
        const preview = await invoke('preview_relocate_roll_folder', { rollId });
        if (!preview || preview.cancelled) return;
        relocateRollPreview = { rollId, preview };
        renderRelocateRollPreview(preview);
        relocateRollModal.classList.add('is-open');
        relocateRollModal.setAttribute('aria-hidden', 'false');
        requestAnimationFrame(() => {
            (btnConfirmRelocateRoll.disabled ? btnCancelRelocateRoll : btnConfirmRelocateRoll)?.focus();
        });
    } catch (error) {
        showToast(i18nText('history.relocateFailed', { error }), 'error');
    } finally {
        relocateDialogOpen = false;
    }
}

async function confirmRelocateRoll() {
    if (!relocateRollPreview || relocateInProgress) return;
    const { rollId, preview } = relocateRollPreview;
    const matched = Array.isArray(preview.matched) ? preview.matched : [];
    if (matched.length === 0) return;
    const mappings = matched.map(entry => ({
        old_path: entry.old_path,
        new_path: entry.new_path,
    }));
    relocateInProgress = true;
    btnConfirmRelocateRoll.disabled = true;
    btnConfirmRelocateRoll.textContent = i18nText('history.relocating');
    btnCancelRelocateRoll.disabled = true;
    btnCloseRelocateRoll.disabled = true;
    try {
        const result = await invoke('apply_relocate_roll_folder', { rollId, mappings });
        const relocatedIds = applyRelocationToLocalState(rollId, mappings);
        const activeRelocated = Boolean(activeId && relocatedIds.has(activeId));
        const activeWasMissing = Boolean(activeRelocated && missingFileId === activeId);
        if (activeWasMissing) clearMissingFileState(activeId);
        closeRelocateRollModal(true);
        await renderLibraryAndFilmstrip(false);
        if (activeRelocated && activeId) {
            await selectImage(activeId, { force: true, skipSave: activeWasMissing });
        }
        showToast(
            i18nText('history.relocateComplete', {
                count: result?.relocated_count ?? mappings.length,
            }),
            'success'
        );
    } catch (error) {
        showToast(i18nText('history.relocateFailed', { error }), 'error');
    } finally {
        relocateInProgress = false;
        btnConfirmRelocateRoll.textContent = i18nText('history.relocateConfirm');
        btnCancelRelocateRoll.disabled = false;
        btnCloseRelocateRoll.disabled = false;
        if (relocateRollPreview) {
            btnConfirmRelocateRoll.disabled = relocateRollPreview.preview.matched.length === 0;
        }
    }
}

async function relocateHistoryFrame(item) {
    const rollId = item?.roll_id || historyRollViewId;
    if (!rollId || !item?.file_path) return;
    if (importInProgress || importDialogOpen) {
        showToast(i18nText('errors.waitImport'), 'error');
        return;
    }
    if (relocationIsBusy()) {
        showToast(i18nText('history.relocateBusy'), 'error');
        return;
    }
    relocateInProgress = true;
    relocateDialogOpen = true;
    try {
        const newPath = await invoke('relocate_roll_file', {
            rollId,
            oldPath: item.file_path,
        });
        if (!newPath) return;
        const samePath = newPath === item.file_path;
        if (samePath && !item.file_missing) return;
        const relocatedIds = applyRelocationToLocalState(rollId, [{
            old_path: item.file_path,
            new_path: newPath,
        }]);
        const activeWasMissing = Boolean(activeId === item.id && missingFileId === activeId);
        if (activeWasMissing) clearMissingFileState(activeId);
        const activeRelocated = Boolean(activeId && relocatedIds.has(activeId));
        await renderLibraryAndFilmstrip(false);
        if (activeRelocated || activeWasMissing) {
            await selectImage(activeId, { force: true, skipSave: activeWasMissing });
        }
        showToast(i18nText('history.relocateComplete', { count: 1 }), 'success');
    } catch (error) {
        showToast(i18nText('history.relocateFailed', { error }), 'error');
    } finally {
        relocateDialogOpen = false;
        relocateInProgress = false;
    }
}

btnRelocateRollFolder?.addEventListener('click', () => {
    if (historyRollViewId) void previewRelocateRoll(historyRollViewId);
});
btnCloseRelocateRoll?.addEventListener('click', () => closeRelocateRollModal());
btnCancelRelocateRoll?.addEventListener('click', () => closeRelocateRollModal());
btnConfirmRelocateRoll?.addEventListener('click', () => {
    void confirmRelocateRoll();
});
relocateRollModal?.addEventListener('click', event => {
    if (event.target === relocateRollModal) closeRelocateRollModal();
});
relocateRollModal?.addEventListener('keydown', event => {
    if (event.key === 'Escape') closeRelocateRollModal();
});

async function fetchRolls() {
    try {
        allRolls = await invoke('get_rolls');
        await updateFilterSidebar();
        if (currentView === 'develop') void renderDevelopCalibrationProfile();
    } catch(e) {
        console.error("Fetch rolls error", e);
    }
}

async function updateFilterSidebar() {
    const activeCameras = new Set(Array.from(document.querySelectorAll('.filter-camera:checked')).map(i => i.value));
    const activeDates = new Set(Array.from(document.querySelectorAll('.filter-date:checked')).map(i => i.value));

    const cameraList = document.getElementById('filter-camera-list');
    const dateList = document.getElementById('filter-date-list');
    
    let cameras = new Set();
    let dates = new Set();
    let films = new Set();
    
    const archiveRolls = getVisibleArchiveRolls();
    archiveRolls.forEach(r => {
        if(r.camera) cameras.add(r.camera);
        if(r.date) dates.add(r.date);
        if(r.film_stock) films.add(r.film_stock);
    });
    
    // Update Filter Sidebar
    if (cameraList) {
        cameraList.replaceChildren();
        Array.from(cameras).forEach(camera => {
            const label = document.createElement('label');
            label.className = 'flex items-center gap-2 cursor-pointer text-zinc-300 text-[12px]';
            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.value = camera;
            checkbox.className = 'filter-checkbox filter-camera rounded bg-zinc-800 border-zinc-700 text-zinc-300 focus:ring-0';
            checkbox.checked = activeCameras.has(camera);
            const text = document.createElement('span');
            text.textContent = camera;
            label.append(checkbox, text);
            cameraList.appendChild(label);
        });
    }
    
    if (dateList) {
        const expandedYears = new Set(
            Array.from(dateList.querySelectorAll('.roll-date-year[open]')).map(group => group.dataset.year)
        );
        const datesByYear = new Map();
        Array.from(dates).sort((a, b) => b.localeCompare(a)).forEach(date => {
            const year = /^\d{4}/.test(date) ? date.slice(0, 4) : i18nText('common.unknown');
            if (!datesByYear.has(year)) datesByYear.set(year, []);
            datesByYear.get(year).push(date);
        });

        dateList.replaceChildren();
        Array.from(datesByYear.entries())
            .sort(([yearA], [yearB]) => yearB.localeCompare(yearA))
            .forEach(([year, yearDates], index) => {
                const group = document.createElement('details');
                group.className = 'roll-date-year';
                group.dataset.year = year;
                group.open = expandedYears.has(year) || yearDates.some(date => activeDates.has(date)) || index === 0;

                const summary = document.createElement('summary');
                const yearCheckbox = document.createElement('input');
                yearCheckbox.type = 'checkbox';
                yearCheckbox.className = 'filter-year-checkbox';
                yearCheckbox.checked = yearDates.every(date => activeDates.has(date));
                yearCheckbox.indeterminate = !yearCheckbox.checked && yearDates.some(date => activeDates.has(date));
                yearCheckbox.setAttribute('aria-label', `${year} dates`);
                yearCheckbox.addEventListener('click', event => event.stopPropagation());
                yearCheckbox.addEventListener('change', () => {
                    group.querySelectorAll('.filter-date').forEach(input => { input.checked = yearCheckbox.checked; });
                    renderLibraryAndFilmstrip();
                });
                const yearLabel = document.createElement('span');
                yearLabel.textContent = year;
                summary.append(yearCheckbox, yearLabel);

                const children = document.createElement('div');
                children.className = 'roll-date-children';
                yearDates.forEach(date => {
                    const label = document.createElement('label');
                    const checkbox = document.createElement('input');
                    checkbox.type = 'checkbox';
                    checkbox.value = date;
                    checkbox.className = 'filter-checkbox filter-date';
                    checkbox.checked = activeDates.has(date);
                    const text = document.createElement('span');
                    text.textContent = date;
                    label.append(checkbox, text);
                    children.appendChild(label);
                });

                group.append(summary, children);
                dateList.appendChild(group);
            });
    }
    
    // Populate Selects for Metadata Modal
    const selCamera = document.getElementById('roll-camera-select');
    if (selCamera) {
        let userCameras = [];
        try { userCameras = await invoke('get_user_cameras'); } catch(e) {}
        const allCams = new Set([...cameras, ...userCameras]);
        const selectedCamera = selCamera.value;
        selCamera.replaceChildren();
        const placeholder = document.createElement('option');
        placeholder.value = '';
        placeholder.textContent = i18nText('common.selectCamera');
        selCamera.appendChild(placeholder);
        Array.from(allCams).forEach(camera => {
            const option = document.createElement('option');
            option.value = camera;
            option.textContent = camera;
            selCamera.appendChild(option);
        });
        const addNew = document.createElement('option');
        addNew.value = '__new__';
        addNew.textContent = i18nText('common.addNew');
        selCamera.appendChild(addNew);
        if (Array.from(selCamera.options).some(option => option.value === selectedCamera)) {
            selCamera.value = selectedCamera;
        }
        i18n?.apply(selCamera);
    }

    const selFilm = document.getElementById('roll-film-select');
    if (selFilm) {
        if (!originalFilmOptions) {
            originalFilmOptions = Array.from(selFilm.children).map(child => child.cloneNode(true));
        }
        let userFilms = [];
        try { userFilms = await invoke('get_user_films'); } catch(e) {}

        const selectedFilm = selFilm.value;
        selFilm.replaceChildren();
        originalFilmOptions.forEach(child => {
            const clone = child.cloneNode(true);
            if (clone.tagName === 'OPTION' && clone.value === '__new__') return;
            selFilm.appendChild(clone);
        });
        if (userFilms.length > 0) {
            const group = document.createElement('optgroup');
            group.label = i18nText('formats.userDefined');
            userFilms.forEach(film => {
                const option = document.createElement('option');
                option.value = film;
                option.textContent = film;
                group.appendChild(option);
            });
            selFilm.appendChild(group);
        }
        const addNew = document.createElement('option');
        addNew.value = '__new__';
        addNew.textContent = i18nText('common.addNew');
        selFilm.appendChild(addNew);
        if (Array.from(selFilm.options).some(option => option.value === selectedFilm)) {
            selFilm.value = selectedFilm;
        }
        i18n?.apply(selFilm);
    }

    
    
    document.querySelectorAll('.filter-checkbox').forEach(cb => {
        cb.onchange = () => renderLibraryAndFilmstrip();
    });

    const filters = getActiveFilters();
    const visibleRolls = archiveRolls.filter(roll => {
        if (filters.formats.length && !filters.formats.includes(roll.format)) return false;
        if (filters.cameras.length && !filters.cameras.includes(roll.camera)) return false;
        if (filters.dates.length && !filters.dates.includes(roll.date)) return false;
        return true;
    });
    const rollCount = document.getElementById('roll-filter-roll-count');
    const frameCount = document.getElementById('roll-filter-frame-count');
    if (rollCount) rollCount.textContent = visibleRolls.length;
    if (frameCount) frameCount.textContent = visibleRolls.reduce((total, roll) => total + (roll.image_paths?.length || 0), 0);

    const clearFilters = document.getElementById('btn-clear-roll-filters');
    if (clearFilters) {
        clearFilters.onclick = () => {
            document.querySelectorAll('#history-filter-sidebar input[type="checkbox"]').forEach(input => {
                input.checked = false;
                input.indeterminate = false;
            });
            renderLibraryAndFilmstrip();
        };
    }
}

function ensureThumbnailCaptureTarget(width, height) {
    if (!webGLContextAvailable()) return false;
    const previousActiveTexture = gl.getParameter(gl.ACTIVE_TEXTURE);
    if (!thumbnailFbo) thumbnailFbo = gl.createFramebuffer();
    if (!thumbnailFboTex) {
        thumbnailFboTex = gl.createTexture();
        gl.activeTexture(gl.TEXTURE3);
        gl.bindTexture(gl.TEXTURE_2D, thumbnailFboTex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    }
    if (!thumbnailFbo || !thumbnailFboTex) return false;
    if (thumbnailFboWidth === width && thumbnailFboHeight === height) return true;

    const previousFramebuffer = gl.getParameter(gl.FRAMEBUFFER_BINDING);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, thumbnailFboTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, thumbnailFbo);
    gl.framebufferTexture2D(
        gl.FRAMEBUFFER,
        gl.COLOR_ATTACHMENT0,
        gl.TEXTURE_2D,
        thumbnailFboTex,
        0
    );
    gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
    const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, previousFramebuffer);
    gl.activeTexture(previousActiveTexture);
    if (!complete) return false;

    thumbnailFboWidth = width;
    thumbnailFboHeight = height;
    thumbnailReadback = new Uint8Array(width * height * 4);
    thumbnailDisplayPixels = new Uint8ClampedArray(width * height * 4);
    return true;
}

function getActiveFilters() {
    const formats = Array.from(document.querySelectorAll('#filter-format-list input:checked')).map(i => i.value);
    const cameras = Array.from(document.querySelectorAll('.filter-camera:checked')).map(i => i.value);
    const dates = Array.from(document.querySelectorAll('.filter-date:checked')).map(i => i.value);
    return { formats, cameras, dates };
}

let cleanupLibraryVirtualizer = null;

function createLibraryItemElement(item, orderedIds) {
    const libDiv = document.createElement('div');
    libDiv.className = `library-item overflow-hidden relative ${selectedLibraryIds.has(item.id) ? 'selected' : ''}`;
    libDiv.dataset.id = item.id;
    libDiv.onmousedown = event => {
        if (event.detail > 1) clearNativeSelection(event);
    };
    libDiv.ondblclick = event => {
        clearNativeSelection(event);
        if (isDensityReferenceSelectionMode) return;
        if (item.status === 'importing') return;
        currentImportSessionPaths = null;
        if (item.roll_id) {
            currentRollViewId = item.roll_id;
            isRollEditing = true;
        } else {
            currentRollViewId = null;
            isRollEditing = false;
        }
        switchView('develop');
        setSingleImageSelection(item.id, 'library');
        selectImage(item.id);
    };
    libDiv.onclick = (event) => {
        updateImageSelection(item.id, event, orderedIds, 'library');
    };

    if (item.status === 'importing') {
        const skeleton = document.createElement('div');
        skeleton.className = 'w-full h-full bg-[#2C2C2E] flex items-center justify-center animate-pulse';
        skeleton.innerHTML = `<svg class="animate-spin h-6 w-6 text-[#8E8E93]" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle><path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg>`;
        libDiv.appendChild(skeleton);
        return libDiv;
    }

    const libImg = document.createElement('img');
    libImg.dataset.imgId = item.id;
    libImg.loading = 'lazy';
    libImg.decoding = 'async';
    if (item.thumbnail_base64 === 'FILE_MISSING') {
        libImg.src = 'data:image/svg+xml;base64,' + btoa(`<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" fill="none" stroke="#ff0000" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"></path></svg>`);
        libImg.className = 'w-full h-full object-contain opacity-50 bg-[#1C1C1E] p-4 pointer-events-none';
    } else if (!item.thumbnail_base64 || item.thumbnail_base64 === 'CALCULATING') {
        libImg.src = 'data:image/svg+xml;base64,' + btoa(`<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100"><rect width="100" height="100" fill="#2C2C2E"/><circle cx="50" cy="50" r="15" fill="none" stroke="#8E8E93" stroke-width="3" stroke-dasharray="23.5 23.5"><animateTransform attributeName="transform" type="rotate" repeatCount="indefinite" dur="1s" values="0 50 50;360 50 50"/></circle></svg>`);
        libImg.className = 'w-full h-full object-cover pointer-events-none opacity-80';
    } else {
        libImg.src = getThumbnailSrc(item.id) || '';
        libImg.className = 'w-full h-full object-cover pointer-events-none';
    }
    libDiv.appendChild(libImg);
    guardBlackThumbnail(libImg, findKnownItem(item.id) || item);
    appendMissingSourceBadge(libDiv, item);
    appendPolarityBadge(libDiv, item);
    return libDiv;
}

function mountVirtualLibraryGrid(items) {
    if (cleanupLibraryVirtualizer) cleanupLibraryVirtualizer();

    const scrollRoot = libraryGrid.parentElement;
    const rendered = new Map();
    const orderedIds = items.map(item => item.id);
    const gap = 12;
    const minItemWidth = 190;
    const overscanRows = 2;
    let frame = null;
    let disposed = false;

    libraryGrid.style.display = 'block';
    libraryGrid.style.position = 'relative';

    const renderVisible = () => {
        frame = null;
        if (disposed) return;
        const width = libraryGrid.clientWidth || scrollRoot.clientWidth;
        if (width <= 0) return;
        const columns = Math.max(1, Math.floor((width + gap) / (minItemWidth + gap)));
        const itemWidth = (width - gap * (columns - 1)) / columns;
        const itemHeight = itemWidth * .75;
        const rowStride = itemHeight + gap;
        const rowCount = Math.ceil(items.length / columns);
        libraryGrid.style.height = `${Math.max(0, rowCount * rowStride - gap)}px`;

        const gridTop = libraryGrid.getBoundingClientRect().top
            - scrollRoot.getBoundingClientRect().top
            + scrollRoot.scrollTop;
        const viewportTop = Math.max(0, scrollRoot.scrollTop - gridTop);
        const viewportBottom = viewportTop + scrollRoot.clientHeight;
        const firstRow = Math.max(0, Math.floor(viewportTop / rowStride) - overscanRows);
        const lastRow = Math.min(rowCount - 1, Math.ceil(viewportBottom / rowStride) + overscanRows);
        const firstIndex = firstRow * columns;
        const lastIndex = Math.min(items.length - 1, (lastRow + 1) * columns - 1);

        rendered.forEach((element, index) => {
            if (index < firstIndex || index > lastIndex) {
                element.remove();
                rendered.delete(index);
            }
        });

        for (let index = firstIndex; index <= lastIndex; index++) {
            const row = Math.floor(index / columns);
            const column = index % columns;
            let element = rendered.get(index);
            if (!element) {
                element = createLibraryItemElement(items[index], orderedIds);
                rendered.set(index, element);
                libraryGrid.appendChild(element);
            }
            element.style.position = 'absolute';
            element.style.left = `${column * (itemWidth + gap)}px`;
            element.style.top = `${row * rowStride}px`;
            element.style.width = `${itemWidth}px`;
            element.style.height = `${itemHeight}px`;
            element.style.transform = 'none';
        }
    };

    const queueRender = () => {
        if (frame === null) frame = requestAnimationFrame(renderVisible);
    };
    const resizeObserver = new ResizeObserver(queueRender);
    resizeObserver.observe(scrollRoot);
    scrollRoot.addEventListener('scroll', queueRender, { passive: true });
    renderVisible();

    cleanupLibraryVirtualizer = () => {
        disposed = true;
        if (frame !== null) cancelAnimationFrame(frame);
        resizeObserver.disconnect();
        scrollRoot.removeEventListener('scroll', queueRender);
        rendered.clear();
        cleanupLibraryVirtualizer = null;
    };
}

let libraryContextSelection = [];

function closeLibraryContextMenu() {
    if (!libraryContextMenu) return;
    libraryContextMenu.hidden = true;
    libraryContextMenu.setAttribute('aria-hidden', 'true');
    libraryContextSelection = [];
}

function openLibraryContextMenu(event, itemId) {
    if (!libraryContextMenu || !itemId) return;
    if (!selectedLibraryIds.has(itemId)) {
        setSingleImageSelection(itemId, 'library');
    }
    libraryContextSelection = [...selectedLibraryIds]
        .filter(id => findKnownItem(id) && findKnownItem(id).status !== 'importing')
        .slice();
    if (libraryContextSelection.length === 0) return;
    const heading = document.getElementById('library-context-menu-heading');
    if (heading) {
        heading.textContent = i18nText(
            libraryContextSelection.length === 1
                ? 'context.frameCount'
                : 'context.frameCountPlural',
            { count: libraryContextSelection.length }
        );
    }
    libraryContextMenu.hidden = false;
    libraryContextMenu.setAttribute('aria-hidden', 'false');
    const margin = 8;
    const rect = libraryContextMenu.getBoundingClientRect();
    const left = Math.min(event.clientX, window.innerWidth - rect.width - margin);
    const top = Math.min(event.clientY, window.innerHeight - rect.height - margin);
    libraryContextMenu.style.left = `${Math.max(margin, left)}px`;
    libraryContextMenu.style.top = `${Math.max(margin, top)}px`;
}

async function applyLibraryPolarity(polarity) {
    const requestToken = currentImageRequestToken;
    const ids = libraryContextSelection.slice();
    closeLibraryContextMenu();
    if (ids.length === 0) return;
    try {
        const updated = await invoke('set_frames_film_polarity', {
            frameIds: ids,
            polarity,
        });
        for (const item of updated || []) {
            if (item?.id === activeId) continue;
            liveThumbnailById.delete(item.id);
            upsertLibraryItem(item);
            rememberItem(item);
        }
        if (activeId && ids.includes(activeId)) {
            const targetId = activeId;
            const activeItem = (updated || []).find(item => item.id === activeId);
            const polarityChanged = currentFilmPolarity !== polarity;
            currentFilmPolarity = polarity;
            currentInversionEnabled = polarity === 'positive'
                ? false
                : Boolean(activeItem?.inversion_enabled);
            if (polarityChanged) {
                resetLocalDensityDefaults(polarity);
                activeFrameKeepsRollAnchorNegative = false;
                proxyHasAnalyzedBase = false;
            }
            autoInvertAppliedActiveImage = polarity === 'positive' || currentInversionEnabled;
            if (polarity === 'negative' && currentInversionEnabled) {
                proxyHasAnalyzedBase = proxyAnalyzedBaseIds.has(targetId);
            }
            applyCachedFrameState(targetId, activeItem, {
                filmPolarity: polarity,
                inversionEnabled: currentInversionEnabled,
                baseAnalyzed: proxyHasAnalyzedBase,
                fallbackToEmbedded: polarityChanged,
            });
            const syncedParams = saveCurrentState();
            await updateBackendParams(targetId, syncedParams, developOperationRevision);
            if (activeId !== targetId || requestToken !== currentImageRequestToken) return;
            imageStates.set(targetId, {
                ...(imageStates.get(targetId) || {}),
                params: JSON.parse(JSON.stringify(syncedParams)),
                geom: JSON.parse(JSON.stringify(current_geom)),
                pipeline_state: JSON.parse(JSON.stringify(currentPipelineState)),
            });
            updatePolarityUI();
            updateDustModeAvailability();
            histogramReadbackReady = false;
            if (polarityChanged && (!activeProxyIsFull || !proxyPixels)) {
                void ensureProxyDisplayed(targetId, { persistThumbnail: false }).catch(() => {});
            } else {
                revealPreviewCanvasIfReady(targetId);
                requestRender();
            }
            if ((polarity === 'negative' && currentInversionEnabled)
                || (polarity === 'positive' && positiveFrameHasProcessedState())) {
                requestThumbnailSync();
            }
        }
        await renderLibraryAndFilmstrip(true);
        showToast(i18nText(polarity === 'positive'
            ? 'context.setPositive'
            : 'context.setNegative'), 'success');
    } catch (error) {
        showToast(`Could not change film polarity: ${error}`, 'error');
    }
}

libraryGrid?.addEventListener('contextmenu', event => {
    const tile = event.target.closest?.('.library-item[data-id]');
    if (!tile) return;
    event.preventDefault();
    event.stopPropagation();
    openLibraryContextMenu(event, tile.dataset.id);
});

libraryContextMenu?.addEventListener('click', event => {
    const action = event.target.closest?.('[data-library-context-action]')?.dataset.libraryContextAction;
    if (action === 'negative' || action === 'positive') {
        void applyLibraryPolarity(action);
    } else if (action === 'strip-crop') {
        void openStripWorkbenchForSelection();
    } else if (action === 'calibrate') {
        const selected = libraryContextSelection
            .map(findKnownItem)
            .filter(item => item && item.status !== 'importing' && !item.file_missing);
        closeLibraryContextMenu();
        if (selected.length > 0) {
            openDensityCalibration(selected);
            if (isDensityReferenceSelectionMode) setDensityReferenceSelectionMode(false);
        }
    }
});

window.addEventListener('pointerdown', event => {
    if (!libraryContextMenu || libraryContextMenu.hidden) return;
    if (!libraryContextMenu.contains(event.target)) closeLibraryContextMenu();
});
window.addEventListener('keydown', event => {
    if (event.key === 'Escape') closeLibraryContextMenu();
});
window.addEventListener('blur', closeLibraryContextMenu);

function stripWorkbenchSelectionItems() {
    const ids = currentView === 'develop' && activeId
        ? [activeId]
        : (selectedLibraryIds.size > 0
            ? [...selectedLibraryIds]
            : (activeId ? [activeId] : []));
    return ids
        .map(findKnownItem)
        .filter(item => item && item.status !== 'importing' && !item.file_missing);
}

async function openStripWorkbenchForSelection() {
    closeLibraryContextMenu();
    // Explicit selection is an opt-in. RAW/FFF files may not expose dimensions
    // through image::image_dimensions, so the automatic aspect threshold must
    // not reject a frame the user deliberately asked to split.
    const items = stripWorkbenchSelectionItems();
    if (items.length === 0) {
        showToast(i18nText('strip.selectStrip'), 'error');
        return;
    }
    await window.NexFilmStripWorkbench?.open(items);
}

async function openStripWorkbenchForRoll(rollId) {
    if (!rollId) return;
    try {
        const candidateIds = new Set(await invoke('get_strip_candidate_ids', { rollId }));
        const allItems = await invoke('get_roll_filmstrip', { rollId });
        let items = allItems.filter(item => candidateIds.has(item.id) || item.source_region);
        if (items.length === 0) {
            // A 120 strip with only 2-3 frames may not cross the aspect
            // threshold. When the user explicitly asked to open the strip
            // workbench for this roll, load all imported frames instead.
            items = allItems.filter(item =>
                item
                && !item.file_missing
                && !String(item.id || '').startsWith('archive_missing_')
            );
        }
        if (items.length > 0) {
            await window.NexFilmStripWorkbench?.open(items);
        }
    } catch (error) {
        showToast(`${i18nText('strip.detectFailed')}: ${error}`, 'error');
    }
}

let stripSuggestionTimer = null;
let stripSuggestionSignature = '';
const dismissedStripSuggestionSignatures = new Set();

function scheduleStripSuggestionRefresh() {
    if (stripSuggestionTimer !== null) clearTimeout(stripSuggestionTimer);
    stripSuggestionTimer = setTimeout(() => {
        stripSuggestionTimer = null;
        void refreshStripSuggestionBanner();
    }, 350);
}

async function refreshStripSuggestionBanner() {
    if (!stripSuggestionBanner) return;
    const visible = getLibraryVisibleItems();
    const visibleIds = new Set(visible.map(item => item.id));
    const rollIds = [...new Set(visible.map(item => item.roll_id).filter(Boolean))];
    const candidateIds = [];
    for (const rollId of rollIds) {
        try {
            const ids = await invoke('get_strip_candidate_ids', { rollId });
            (ids || []).forEach(id => {
                if (visibleIds.has(id)) candidateIds.push(id);
            });
        } catch (error) {
            console.debug('strip suggestion scan skipped', error);
        }
    }
    const uniqueIds = [...new Set(candidateIds)].sort();
    const signature = uniqueIds.join('|');
    stripSuggestionSignature = signature;
    const shouldShow = uniqueIds.length > 0 && !dismissedStripSuggestionSignatures.has(signature);
    stripSuggestionBanner.hidden = !shouldShow;
    stripSuggestionBanner.dataset.frameIds = JSON.stringify(uniqueIds);
}

btnStripSuggestionOpen?.addEventListener('click', async () => {
    let ids = [];
    try {
        ids = JSON.parse(stripSuggestionBanner?.dataset.frameIds || '[]');
    } catch (error) {
        ids = [];
    }
    const items = ids.map(findKnownItem).filter(Boolean);
    if (items.length > 0) {
        await window.NexFilmStripWorkbench?.open(items);
    } else {
        await openStripWorkbenchForSelection();
    }
});

btnStripSuggestionDismiss?.addEventListener('click', () => {
    if (stripSuggestionSignature) dismissedStripSuggestionSignatures.add(stripSuggestionSignature);
    if (stripSuggestionBanner) stripSuggestionBanner.hidden = true;
});

const stripSourceRegionFields = [
    'x', 'y', 'width', 'height', 'angle_degrees', 'parent_frame_id', 'frame_index',
];

function sameStripSourceRegion(left, right) {
    if (!left || !right) return !left && !right;
    return stripSourceRegionFields.every(field => left[field] === right[field]);
}

function reconcileStripWorkbenchRefresh(previousItems, previousActiveId, previousSelection) {
    const previousList = previousItems || [];
    const currentIds = new Set(allLibraryItems.map(item => item.id));
    const previousById = new Map(previousList.map(item => [item.id, item]));
    const removed = previousList.filter(item => !currentIds.has(item.id));
    const modifiedIds = new Set();
    const proxyCachePreservedIds = new Set();
    for (const item of allLibraryItems) {
        const previous = previousById.get(item.id);
        if (!previous) continue;
        const regionChanged = !sameStripSourceRegion(
            previous.source_region,
            item.source_region
        );
        const embeddedChanged =
            (previous.embedded_thumbnail_base64 || '') !== (item.embedded_thumbnail_base64 || '');
        const renderedCleared =
            Boolean(previous.rendered_thumbnail_base64) && !item.rendered_thumbnail_base64;
        if (regionChanged || embeddedChanged || renderedCleared) {
            modifiedIds.add(item.id);
        }
        const rotationChanged = ((previous.rotate_90_count || 0) % 4 + 4) % 4
            !== ((item.rotate_90_count || 0) % 4 + 4) % 4;
        if (rotationChanged) {
            modifiedIds.add(item.id);
            if (!regionChanged && !embeddedChanged && !renderedCleared) {
                proxyCachePreservedIds.add(item.id);
            }
        }
    }
    const groupFor = item => item?.source_region?.parent_frame_id || item?.id || '';
    const replacementFor = groupId => allLibraryItems.find(item =>
        item.id === groupId || item.source_region?.parent_frame_id === groupId
    ) || null;
    const replacementByGroup = new Map();
    for (const item of removed) {
        const groupId = groupFor(item);
        if (!replacementByGroup.has(groupId)) {
            replacementByGroup.set(groupId, replacementFor(groupId));
        }
    }
    const removedIds = new Set(removed.map(item => item.id));
    for (const id of removedIds) {
        itemIndex.delete(id);
        liveThumbnailById.delete(id);
        proxyCache.delete(id);
        imageStates.delete(id);
        readyProxyIds.delete(id);
        proxyAnalyzedBaseIds.delete(id);
        proxyPreparePromises.delete(id);
        proxyDisplayPromises.delete(id);
        delete undoStacks[id];
        delete redoStacks[id];
    }
    for (const id of modifiedIds) {
        liveThumbnailById.delete(id);
        if (!proxyCachePreservedIds.has(id)) proxyCache.delete(id);
        imageStates.delete(id);
        readyProxyIds.delete(id);
        proxyAnalyzedBaseIds.delete(id);
        proxyPreparePromises.delete(id);
        proxyDisplayPromises.delete(id);
    }

    let selectionChanged = false;
    if (previousSelection?.size) {
        const nextSelection = new Set();
        for (const id of previousSelection) {
            if (currentIds.has(id)) {
                nextSelection.add(id);
                continue;
            }
            const previous = previousById.get(id);
            const replacement = replacementByGroup.get(groupFor(previous));
            if (replacement) nextSelection.add(replacement.id);
            selectionChanged = true;
        }
        selectedLibraryIds = nextSelection;
        if (!selectedLibraryIds.has(lastSelectedLibraryId)) {
            lastSelectedLibraryId = selectedLibraryIds.values().next().value || null;
            lastSelectionScope = lastSelectedLibraryId ? lastSelectionScope : null;
        }
    }

    let activeReplacement = null;
    if (previousActiveId && !currentIds.has(previousActiveId)) {
        activeReplacement = replacementByGroup.get(groupFor(previousById.get(previousActiveId)));
        activeId = null;
        pendingSelectId = null;
    }
    return {
        selectionChanged,
        activeReplacement,
        activeRegionChanged: Boolean(previousActiveId && modifiedIds.has(previousActiveId)),
        activeGeometryChanged: Boolean(previousActiveId && modifiedIds.has(previousActiveId)),
        modifiedCount: modifiedIds.size,
    };
}

async function handleStripWorkbenchChanged() {
    const previousItems = allLibraryItems.map(item => ({
        ...item,
        source_region: item.source_region ? { ...item.source_region } : item.source_region,
    }));
    const previousActiveId = activeId;
    const previousSelection = new Set(selectedLibraryIds);
    await renderLibraryAndFilmstrip(false);
    const change = reconcileStripWorkbenchRefresh(
        previousItems,
        previousActiveId,
        previousSelection
    );
    if (currentView === 'develop'
        && (change.activeReplacement || change.activeRegionChanged || change.activeGeometryChanged)) {
        resetDevelopViewport();
        if (change.activeReplacement) {
            await selectImage(change.activeReplacement.id, { force: true });
        } else if (previousActiveId) {
            await selectImage(previousActiveId, { force: true });
        }
    } else if (change.activeReplacement || change.selectionChanged || change.modifiedCount > 0) {
        await renderLibraryAndFilmstrip(true);
    }
}

window.NexFilmStripWorkbench?.init({
    i18nText,
    showToast,
    getRollCandidateIds: (rollId) => invoke('get_strip_candidate_ids', { rollId }),
    onChanged: handleStripWorkbenchChanged,
});

let renderVersion = 0;
async function renderLibraryAndFilmstrip(skipFetch = false) {
    renderVersion++;
    const currentVersion = renderVersion;
    const shouldFetch = !skipFetch || (libraryViewNeedsRefresh && currentView === 'library');
    try {
        let items = [...allLibraryItems];
        if (shouldFetch) {
            await fetchRolls();
            if (renderVersion !== currentVersion) return;
            const transientItems = allLibraryItems.filter(item => item.transient_edit || item.status === 'importing' || item.in_working_set);
            items = await invoke('get_filmstrip');
            if (renderVersion !== currentVersion) return;
            if (currentView === 'library') libraryViewNeedsRefresh = false;
            const fetchedIds = new Set(items.map(item => item.id));
            const fetchedIdentities = new Set(items.map(itemPathIdentity));
            const stillTransient = transientItems.filter(item =>
                !fetchedIds.has(item.id) && !fetchedIdentities.has(itemPathIdentity(item))
            );
            allLibraryItems = uniqueItemsByPath([...items, ...stillTransient]);
            items = [...allLibraryItems];
        }
        rememberItems(items);
        
        const libraryRollsGrid = document.getElementById('library-rolls-grid');
        const historyInternalGrid = document.getElementById('history-internal-grid');
        const btnHistoryBack = document.getElementById('btn-history-back');
        const historyTitle = document.getElementById('history-view-title');
        const btnExportContactSheet = document.getElementById('btn-export-contact-sheet');
        const historyEmpty = document.getElementById('history-empty');
        const historyRollOverview = document.getElementById('history-roll-overview');
        const historyView = document.getElementById('view-history');
        historyView.classList.toggle('history-detail', Boolean(historyRollViewId));
        historyRollOverview.classList.toggle('hidden', !historyRollViewId);
        const archiveRolls = getVisibleArchiveRolls();
        
        if (cleanupLibraryVirtualizer) cleanupLibraryVirtualizer();
        libraryGrid.innerHTML = '';
        libraryGrid.removeAttribute('style');
        libraryRollsGrid.innerHTML = '';
        historyInternalGrid.innerHTML = '';
        filmstripContainer.innerHTML = '';
        
        // --- Populate LIBRARY View (All Images) ---
        const libraryItems = getLibraryVisibleItems();
        if (libraryItems.length === 0) {
            libraryEmpty.classList.remove('hidden');
            libraryGrid.classList.add('hidden');
            btnSelectAll.classList.add('hidden');
        } else {
            libraryEmpty.classList.add('hidden');
            libraryGrid.classList.remove('hidden');
            btnSelectAll.classList.remove('hidden');
            mountVirtualLibraryGrid(libraryItems);
        }
        
        // --- Populate HISTORY FILMS View ---
        if (archiveRolls.length === 0) {
            historyEmpty.classList.remove('hidden');
            libraryRollsGrid.classList.add('hidden');
            historyInternalGrid.classList.add('hidden');
            btnHistoryBack.classList.add('hidden');
            btnExportContactSheet.classList.add('hidden');
            document.getElementById('btn-promote-roll').classList.add('hidden');
            document.getElementById('btn-delete-rolls').classList.remove('hidden');
            btnEditRoll.classList.add('hidden');
            btnRelocateRollFolder.classList.add('hidden');
            btnDeleteRollImages.classList.add('hidden');
        } else {
            historyEmpty.classList.add('hidden');
            const filters = getActiveFilters();
            
            if (historyRollViewId) {
                const currentRoll = allRolls.find(r => r.roll_id === historyRollViewId);
                if (!currentRoll) {
                    setHistoryRollDetail(null);
                    await renderLibraryAndFilmstrip(true);
                    return;
                }
                // Inner Roll View
                libraryRollsGrid.classList.add('hidden');
                historyInternalGrid.classList.remove('hidden');
                btnHistoryBack.classList.remove('hidden');
                btnExportContactSheet.classList.remove('hidden');
                document.getElementById('btn-promote-roll').classList.remove('hidden');
                document.getElementById('btn-delete-rolls').classList.add('hidden');
                btnEditRoll.classList.remove('hidden');
                btnRelocateRollFolder.classList.remove('hidden');
                btnDeleteRollImages.classList.remove('hidden');
                historyTitle.textContent = i18nText('history.rollContents');
                
                if (currentRoll) {
                    document.getElementById('history-roll-name').textContent = currentRoll.film_stock || i18nText('status.unknownFilm');
                    document.getElementById('history-roll-format').textContent = currentRoll.format || i18nText('common.unknown');
                    document.getElementById('history-roll-camera').textContent = currentRoll.camera || i18nText('common.unknown');
                    document.getElementById('history-roll-date').textContent = currentRoll.date || i18nText('common.unknown');
                    document.getElementById('history-roll-frames').textContent = i18nText('history.frameCount', { count: currentRoll.image_paths?.length || 0 });
                    const notesText = (currentRoll.notes || '').trim();
                    document.getElementById('history-roll-notes').textContent = notesText;
                    document.getElementById('history-roll-note').classList.toggle('hidden', !notesText);
                    try {
                        let rollStrip = await invoke('get_roll_filmstrip', { rollId: historyRollViewId });
                        if (renderVersion !== currentVersion) return;

                        // History Films is preview-only — never trigger import.
                        // If items are missing from state, the grid simply shows what's available.
                        // The user must use "Continue Editing Roll" to explicitly import.

                        // Merge into local items list for the history grid rendering only
                        rollStrip.forEach(newItem => {
                            rememberItem(newItem);
                            if (!items.some(i => i.id === newItem.id || itemIdentity(i) === itemIdentity(newItem))) {
                                items.push(newItem);
                            }
                        });
                        items = uniqueItemsByPath(items);
                        allLibraryItems = uniqueItemsByPath(allLibraryItems);
                    } catch (e) {
                        if (renderVersion !== currentVersion) return;
                        console.error("Failed to load or import roll filmstrip", e);
                    }
                    
                    document.getElementById('history-view-title').textContent = i18nText('history.rollContents');

                    const historyItems = rollFrameItems(currentRoll, items);
                    const historyItemIds = historyItems.map(item => item.id);
                    currentHistoryRollItemIds = new Set(historyItemIds);
                    historyItems.forEach(existingItem => {

                        const libDiv = document.createElement('div');
                        libDiv.className = `library-item group rounded overflow-hidden relative`;
                        
                        if (selectedLibraryIds.has(existingItem.id)) libDiv.classList.add('selected');
                        libDiv.dataset.id = existingItem.id;
                        libDiv.onmousedown = event => {
                            if (event.detail > 1) clearNativeSelection(event);
                        };
                        libDiv.ondblclick = event => {
                            clearNativeSelection(event);
                            if (existingItem.status === 'importing') return;
                            // State 3 (Continue Editing / Import by Roll): allow switching to develop
                            // State 4 (History preview): selection only, no develop switching
                            if (isRollEditing && historyRollViewId === currentRollViewId && existingItem.state_available !== false) {
                                switchView('develop');
                                setSingleImageSelection(existingItem.id, `history:${historyRollViewId}`);
                                selectImage(existingItem.id);
                            } else if (isRollEditing && historyRollViewId === currentRollViewId) {
                                setSingleImageSelection(existingItem.id, `history:${historyRollViewId}`);
                                showToast("This frame has no persisted edit state.", "error");
                            } else {
                                setSingleImageSelection(existingItem.id, `history:${historyRollViewId}`);
                            }
                        };
                        libDiv.onclick = (e) => {
                            updateImageSelection(existingItem.id, e, historyItemIds, `history:${historyRollViewId}`);
                        };
                        if (existingItem.status === 'importing') {
                            const skeleton = document.createElement('div');
                            skeleton.className = 'w-full h-full bg-[#2C2C2E] flex items-center justify-center animate-pulse';
                            skeleton.innerHTML = `<svg class="animate-spin h-6 w-6 text-[#8E8E93]" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle><path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg>`;
                            libDiv.appendChild(skeleton);
                        } else {
                            const libImg = document.createElement('img');
                            libImg.dataset.imgId = existingItem.id;
                            if (existingItem.thumbnail_base64 === "FILE_MISSING") {
                                libImg.src = "data:image/svg+xml;base64," + btoa(`<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" fill="none" stroke="#ff0000" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"></path></svg>`);
                                libImg.className = 'w-full h-full object-contain opacity-50 bg-[#1C1C1E] p-4 pointer-events-none';
                            } else if (!existingItem.thumbnail_base64 || existingItem.thumbnail_base64 === "CALCULATING") {
                                libImg.src = "data:image/svg+xml;base64," + btoa(`<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100"><rect width="100" height="100" fill="#2C2C2E"/><circle cx="50" cy="50" r="15" fill="none" stroke="#8E8E93" stroke-width="3" stroke-dasharray="23.5 23.5"><animateTransform attributeName="transform" type="rotate" repeatCount="indefinite" dur="1s" values="0 50 50;360 50 50"/></circle></svg>`);
                                libImg.className = 'w-full h-full object-cover pointer-events-none opacity-80';
                            } else {
                                libImg.src = getThumbnailSrc(existingItem.id) || '';
                                libImg.className = 'w-full h-full object-cover pointer-events-none';
                            }
                            libDiv.appendChild(libImg);
                            guardBlackThumbnail(libImg, findKnownItem(existingItem.id) || existingItem);
                            appendMissingSourceBadge(libDiv, existingItem, () => {
                                void relocateHistoryFrame(existingItem);
                            });
                            if (!existingItem.rendered_thumbnail_base64) {
                                const undeveloped = document.createElement('div');
                                undeveloped.className = 'absolute inset-x-0 bottom-0 bg-black/75 px-2 py-1 text-center text-[9px] font-bold tracking-widest text-zinc-400';
                                undeveloped.textContent = existingItem.state_available === false ? i18nText('status.noSavedState') : i18nText('status.undeveloped');
                                libDiv.appendChild(undeveloped);
                            }
                            const relocateButton = document.createElement('button');
                            relocateButton.type = 'button';
                            relocateButton.className = 'history-frame-relocate-btn';
                            relocateButton.textContent = i18nText('history.relocateFile');
                            relocateButton.addEventListener('click', event => {
                                event.stopPropagation();
                                void relocateHistoryFrame(existingItem);
                            });
                            libDiv.appendChild(relocateButton);
                        }
                        historyInternalGrid.appendChild(libDiv);
                    });
                }
            } else {
                // Rolls Archive View
                currentHistoryRollItemIds = new Set();
                libraryRollsGrid.classList.remove('hidden');
                historyInternalGrid.classList.add('hidden');
                btnHistoryBack.classList.add('hidden');
                btnExportContactSheet.classList.add('hidden');
                document.getElementById('btn-promote-roll').classList.add('hidden');
                document.getElementById('btn-delete-rolls').classList.remove('hidden');
                btnEditRoll.classList.add('hidden');
                btnRelocateRollFolder.classList.add('hidden');
                btnDeleteRollImages.classList.add('hidden');
                historyTitle.textContent = i18nText('history.archive');
                
                let filteredRolls = archiveRolls.filter(r => {
                    if (filters.formats.length > 0 && !filters.formats.includes(r.format)) return false;
                    if (filters.cameras.length > 0 && !filters.cameras.includes(r.camera)) return false;
                    if (filters.dates.length > 0 && !filters.dates.includes(r.date)) return false;
                    return true;
                });
                updateRollDeletionUI();
                
                for (const roll of filteredRolls) {
                    if (renderVersion !== currentVersion) return;
                    const previewCacheKey = getRollPreviewCacheKey(roll);
                    const cachedPreview = rollPreviewCache.get(previewCacheKey);
                    const hasFreshPreview = cachedPreview && Date.now() - cachedPreview.cachedAt < ROLL_PREVIEW_CACHE_MS;
                    let previewSources = hasFreshPreview ? (cachedPreview.sources || []) : [];
                    if (!hasFreshPreview) {
                        try {
                            const previews = await invoke('get_roll_previews', { rollId: roll.roll_id });
                            if (renderVersion !== currentVersion) return;
                            previewSources = (previews || []).slice(0, 8).map(preview =>
                                preview.startsWith('data:') ? preview : `data:image/jpeg;base64,${preview}`
                            );
                            rollPreviewCache.set(previewCacheKey, { sources: previewSources, cachedAt: Date.now() });
                        } catch (e) {
                            if (renderVersion !== currentVersion) return;
                            console.error(e);
                        }
                    }
                    
                    const card = document.createElement('div');
                    card.className = "roll-card group cursor-pointer";
                    if (isDeleteMode && selectedRollIds.has(roll.roll_id)) {
                        card.classList.add('delete-selected');
                    }

                    card.onclick = async () => {
                        if (isDeleteMode) {
                            if (selectedRollIds.has(roll.roll_id)) selectedRollIds.delete(roll.roll_id);
                            else selectedRollIds.add(roll.roll_id);
                            updateRollDeletionUI();
                            void renderLibraryAndFilmstrip();
                        } else {
                            setHistoryRollDetail(roll.roll_id);
                            renderLibraryAndFilmstrip();
                        }
                    };
                    card.innerHTML = `
                        <div class="roll-preview-grid" aria-hidden="true">
                            ${Array.from({ length: 8 }, (_, index) => previewSources[index]
                                ? `<img src="${previewSources[index]}" alt="" loading="lazy">`
                                : '<span class="roll-preview-empty"></span>'
                            ).join('')}
                        </div>
                        <div class="roll-summary">
                            <div class="roll-title-row">
                                <div class="roll-title"></div>
                                <span class="roll-frame-count"></span>
                            </div>
                            <div class="roll-format"></div>
                            <div class="roll-meta">
                                <span><small>${i18nText('fields.camera')}</small><span data-roll-camera></span></span>
                                <span><small>${i18nText('history.captured')}</small><span data-roll-date></span></span>
                            </div>
                            <div class="roll-notes hidden" data-roll-notes>
                                <small>${i18nText('import.rollNotes')}</small>
                                <span data-roll-note-value></span>
                            </div>
                            <div class="roll-card-actions">
                                <span class="roll-view-action">View archive →</span>
                                <div class="roll-card-secondary-actions">
                                    <button type="button" class="roll-relocate-action">${i18nText('history.relocateFolder')}</button>
                                    <button type="button" class="roll-edit-action">${i18nText('actions.editInfoShort')}</button>
                                </div>
                            </div>
                        </div>
                    `;
                    const knownRollItems = rollFrameItems(roll, itemIndex.values())
                        .filter(item => item?.thumbnail_base64 && item.thumbnail_base64 !== 'FILE_MISSING')
                        .slice(0, 8);
                    card.querySelectorAll('.roll-preview-grid img').forEach((img, index) => {
                        const previewItem = knownRollItems[index];
                        if (!previewItem) return;
                        img.dataset.imgId = previewItem.id;
                        setImageElementThumbnail(
                            img,
                            getThumbnailSrc(previewItem.id) || previewSources[index],
                            previewItem
                        );
                    });
                    card.querySelector('.roll-title').textContent = roll.film_stock || i18nText('status.unknownFilm');
                    card.querySelector('.roll-frame-count').textContent = `${roll.image_paths?.length || 0} frames`;
                    card.querySelector('.roll-format').textContent = `${roll.format || '135'} ${i18nText('common.formatSuffix')}`;
                    card.querySelector('[data-roll-camera]').textContent = roll.camera || i18nText('common.unknown');
                    card.querySelector('[data-roll-date]').textContent = roll.date || i18nText('common.unknown');
                    const cardNotesText = (roll.notes || '').trim();
                    const cardNotes = card.querySelector('[data-roll-notes]');
                    card.querySelector('[data-roll-note-value]').textContent = cardNotesText;
                    cardNotes.classList.toggle('hidden', !cardNotesText);
                    // The card clamps long notes; the full text stays reachable.
                    cardNotes.title = cardNotesText;
                    card.querySelector('.roll-edit-action').addEventListener('click', event => {
                        event.stopPropagation();
                        openRollMetadataEditor(roll);
                    });
                    card.querySelector('.roll-relocate-action').addEventListener('click', event => {
                        event.stopPropagation();
                        void previewRelocateRoll(roll.roll_id);
                    });
                    libraryRollsGrid.appendChild(card);
                }
            }
        }
        
        // --- Populate DEVELOP Filmstrip ---
        const filmstripItems = getDevelopFilmstripItems(items);
        const filmstripItemIds = filmstripItems.map(item => item.id);
        currentDevelopFilmstripItemIds = new Set(filmstripItemIds);
        const filmstripSelectionScope = `filmstrip:${currentRollViewId || 'loose'}`;
        filmstripItems.forEach(item => {
            const stripDiv = document.createElement('div');
            stripDiv.className = `film-item shrink-0 ${item.id === activeId ? 'active' : ''}`;
            stripDiv.onclick = event => {
                if (item.status === 'importing') return;
                selectImage(item.id);
                updateImageSelection(item.id, event, filmstripItemIds, filmstripSelectionScope);
            };
            stripDiv.oncontextmenu = event => {
                event.preventDefault();
                setSingleImageSelection(item.id, filmstripSelectionScope);
                void requestImageDeletion([item.id]);
            };
            stripDiv.dataset.id = item.id;
            
            if (item.status === 'importing') {
                const skeleton = document.createElement('div');
                skeleton.className = 'w-full h-full bg-[#2C2C2E] flex items-center justify-center animate-pulse rounded-[2px]';
                skeleton.innerHTML = `<svg class="animate-spin h-4 w-4 text-[#8E8E93]" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle><path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg>`;
                stripDiv.appendChild(skeleton);
            } else {
                const stripImg = document.createElement('img');
                stripImg.dataset.imgId = item.id;
                if (item.thumbnail_base64 === "FILE_MISSING") {
                    stripImg.src = "data:image/svg+xml;base64," + btoa(`<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" fill="none" stroke="#ff0000" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"></path></svg>`);
                    stripImg.className = 'w-full h-full object-contain rounded-[2px] pointer-events-none opacity-50 bg-[#1C1C1E] p-2';
                } else if (!item.thumbnail_base64 || item.thumbnail_base64 === "CALCULATING") {
                    stripImg.src = "data:image/svg+xml;base64," + btoa(`<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100"><rect width="100" height="100" fill="#2C2C2E"/><circle cx="50" cy="50" r="15" fill="none" stroke="#8E8E93" stroke-width="3" stroke-dasharray="23.5 23.5"><animateTransform attributeName="transform" type="rotate" repeatCount="indefinite" dur="1s" values="0 50 50;360 50 50"/></circle></svg>`);
                    stripImg.className = 'w-full h-full object-cover rounded-[2px] pointer-events-none opacity-80';
                } else {
                    stripImg.src = getThumbnailSrc(item.id) || '';
                    stripImg.className = 'w-full h-full object-cover rounded-[2px] pointer-events-none';
                }
                stripDiv.appendChild(stripImg);
                guardBlackThumbnail(stripImg, findKnownItem(item.id) || item);
                appendMissingSourceBadge(stripDiv, item);
                appendPolarityBadge(stripDiv, item);
                appendCalibrationFrameBadge(stripDiv, item);
            }
            filmstripContainer.appendChild(stripDiv);
        });
        updateLibrarySelectionUI();
        btnDeleteDevelopImage.disabled = importInProgress || getImageDeletionTargets([activeId]).length === 0;
        scheduleStripSuggestionRefresh();
        
    } catch (e) { console.error("Filmstrip error:", e); }
}

document.getElementById('btn-promote-roll').addEventListener('click', async () => {
    if (historyRollViewId) {
        if (importInProgress) {
            showToast('Wait for the current import to finish before promoting a roll.', 'error');
            return;
        }
        try {
            const promotedRollId = historyRollViewId;
            await flushActiveImageState();
            await invoke('promote_roll', { rollId: promotedRollId });
            const promotedItems = await invoke('get_filmstrip');
            resetWorkingLibrary();
            allLibraryItems = uniqueItemsByPath(promotedItems);
            rememberItems(allLibraryItems);
            currentRollViewId = promotedRollId;
            isRollEditing = true;
            currentImportSessionPaths = null;
            activeImportViewPaths = null;
            selectedLibraryIds.clear();
            showToast("Roll promoted to Library successfully", "success");
            switchView('library');
        } catch (e) {
            showToast("Failed to promote roll", "error");
            console.error(e);
        }
    }
});

document.getElementById('btn-history-back').addEventListener('click', () => {
    setHistoryRollDetail(null);
    renderLibraryAndFilmstrip();
});

let currentImageRequestToken = 0;
let pendingSelectId = null;

// ═══════════════════════════════════════════════════════════════════
//  Optimistic UI: show a thumbnail placeholder while the source is decoded.
//  Shows instantly (<16ms) while the 16-bit proxy loads in background.
// ═══════════════════════════════════════════════════════════════════

function applyThumbnailPlaceholderGeometry(placeholder, wrapperWidth, wrapperHeight) {
    if (!placeholder || placeholder.dataset.rendered === 'true') return;
    if (placeholder.style.display === 'none') return;
    const explicitDimension = (value) => {
        if (typeof value !== 'string' || !value.trim().endsWith('px')) return 0;
        const parsed = parseFloat(value);
        return Number.isFinite(parsed) ? parsed : 0;
    };
    const width = Number(wrapperWidth) > 0
        ? Number(wrapperWidth)
        : explicitDimension(canvasWrapper.style.width);
    const height = Number(wrapperHeight) > 0
        ? Number(wrapperHeight)
        : explicitDimension(canvasWrapper.style.height);
    if (!(width > 0) || !(height > 0)) return;
    const layout = NexFilmInteractions.getThumbnailPlaceholderLayout({
        wrapperWidth: width,
        wrapperHeight: height,
        rotate_90_count: current_geom?.rotate_90_count || 0,
        flip_h: Boolean(current_geom?.flip_h),
        flip_v: Boolean(current_geom?.flip_v),
    });
    placeholder.style.position = layout.position;
    placeholder.style.left = layout.left;
    placeholder.style.top = layout.top;
    placeholder.style.right = 'auto';
    placeholder.style.bottom = 'auto';
    placeholder.style.width = `${layout.width}px`;
    placeholder.style.height = `${layout.height}px`;
    placeholder.style.objectFit = 'contain';
    placeholder.style.transform = layout.transform;
}

function resetThumbnailPlaceholderGeometry(placeholder) {
    if (!placeholder) return;
    placeholder.style.position = '';
    placeholder.style.left = '';
    placeholder.style.top = '';
    placeholder.style.right = '';
    placeholder.style.bottom = '';
    placeholder.style.width = '';
    placeholder.style.height = '';
    placeholder.style.transform = '';
}

function syncVisibleThumbnailPlaceholderGeometry(wrapperWidth, wrapperHeight) {
    const placeholder = document.getElementById('thumbnail-placeholder');
    if (!placeholder || placeholder.style.display === 'none') return;
    applyThumbnailPlaceholderGeometry(placeholder, wrapperWidth, wrapperHeight);
}

function updateThumbnailPlaceholderLayout(placeholder) {
    if (!placeholder) return;
    if (activeProxyIsFull || !placeholder.naturalWidth || !placeholder.naturalHeight) {
        applyThumbnailPlaceholderGeometry(placeholder);
        return;
    }
    const isRendered = placeholder.dataset.rendered === 'true';
    const crop = current_geom?.crop_rect || { width: 1, height: 1 };
    if (imageSizeIsProvisional) {
        // Before the proxy reports the picture's real size, the cached negative
        // or a finished render scaled back out of its crop is the only size
        // information available.
        const width = isRendered
            ? placeholder.naturalWidth / Math.max(crop.width, 0.001)
            : placeholder.naturalWidth;
        const height = isRendered
            ? placeholder.naturalHeight / Math.max(crop.height, 0.001)
            : placeholder.naturalHeight;
        updateCanvasTransform(width, height);
    } else {
        // The proxy already reported the real size. A cached thumbnail rendered
        // from an older crop must not resize the canvas, or a restored crop
        // would keep the previous crop's aspect ratio.
        updateCanvasTransform();
    }
    applyThumbnailPlaceholderGeometry(placeholder);
    if (isCalibrationMode) requestAnimationFrame(updateCalibrationPolygon);
}

// An embedded RAW preview lies the way the sensor did, while the decoded proxy
// is turned upright by the EXIF orientation. Without the same turn here, the
// picture jumps by 90 degrees when the proxy replaces its placeholder.
const UPRIGHT_ORIENTATION_TIMEOUT_MS = 800;
const sourceOrientationCache = new Map();
const uprightThumbnailSrcCache = new Map();
function uprightThumbnailCacheKey(item) {
    return item?.id || item?.file_path || '';
}
function peekUprightThumbnailSrc(src, item) {
    if (!src || !item) return null;
    const cached = uprightThumbnailSrcCache.get(uprightThumbnailCacheKey(item));
    return cached && cached.src === src ? cached.value : null;
}
async function uprightThumbnailSrc(src, item) {
    if (!src || !item?.file_path) return src;
    const cacheKey = uprightThumbnailCacheKey(item);
    const cached = uprightThumbnailSrcCache.get(cacheKey);
    if (cached && cached.src === src) return cached.value;
    try {
        let orientation = sourceOrientationCache.get(item.file_path);
        if (orientation === undefined) {
            const request = invoke('get_source_orientation', { file_path: item.file_path }).then(value => {
                sourceOrientationCache.set(item.file_path, value);
                return { value, resolved: true };
            });
            const result = await Promise.race([
                request,
                new Promise(resolve => setTimeout(
                    () => resolve({ value: 1, resolved: false }),
                    UPRIGHT_ORIENTATION_TIMEOUT_MS
                )),
            ]);
            if (!result.resolved) return src;
            orientation = result.value;
        }
        if (![3, 6, 8].includes(orientation)) {
            uprightThumbnailSrcCache.set(cacheKey, { src, value: src });
            return src;
        }
        const image = new Image();
        image.src = src;
        await image.decode();
        const swap = orientation !== 3;
        const canvas = document.createElement('canvas');
        canvas.width = swap ? image.naturalHeight : image.naturalWidth;
        canvas.height = swap ? image.naturalWidth : image.naturalHeight;
        const context = canvas.getContext('2d');
        if (orientation === 3) {
            context.translate(canvas.width, canvas.height);
            context.rotate(Math.PI);
        } else if (orientation === 6) {
            context.translate(canvas.width, 0);
            context.rotate(Math.PI / 2);
        } else {
            context.translate(0, canvas.height);
            context.rotate(-Math.PI / 2);
        }
        context.drawImage(image, 0, 0);
        const upright = canvas.toDataURL('image/jpeg', 0.9);
        uprightThumbnailSrcCache.set(cacheKey, { src, value: upright });
        return upright;
    } catch (error) {
        console.warn('Could not turn the placeholder upright', error);
        return src;
    }
}

function embeddedThumbnailDataUrl(item) {
    const embedded = item?.embedded_thumbnail_base64 || '';
    if (!embedded || embedded === 'FILE_MISSING') return '';
    return embedded.startsWith('data:') ? embedded : `data:image/jpeg;base64,${embedded}`;
}

function keepPlaceholderResponsiveToGeometry() {
    if (!activeId) return;
    if (activeProxyIsFull && !activeWebGLFrameUsesPlaceholder()) return;
    const placeholder = document.getElementById('thumbnail-placeholder');
    if (!placeholder) return;
    if (placeholder.dataset.rendered === 'true') {
        const item = findKnownItem(activeId);
        const raw = embeddedThumbnailDataUrl(item);
        if (!raw) return;
        const cached = peekUprightThumbnailSrc(raw, item);
        placeholder.dataset.rendered = 'false';
        if (!cached) {
            placeholder.src = raw;
            const targetId = activeId;
            const requestToken = currentImageRequestToken;
            void uprightThumbnailSrc(raw, item).then(upright => {
                if (requestToken !== currentImageRequestToken || targetId !== activeId) return;
                const current = document.getElementById('thumbnail-placeholder');
                if (!current || current.dataset.rendered === 'true') return;
                if (current.src !== upright) {
                    current.src = upright;
                    current.onload = () => updateThumbnailPlaceholderLayout(current);
                }
                applyThumbnailPlaceholderGeometry(current);
            }).catch(error => console.warn('Could not normalize placeholder source', error));
        } else if (placeholder.src !== cached) {
            placeholder.src = cached;
        }
        placeholder.onload = () => updateThumbnailPlaceholderLayout(placeholder);
    }
    applyThumbnailPlaceholderGeometry(placeholder);
}

function showThumbnailPlaceholder(thumbBase64, options = {}) {
    if (!thumbBase64) {
        hideThumbnailPlaceholder();
        return;
    }
    let placeholder = document.getElementById('thumbnail-placeholder');
    if (!placeholder) {
        placeholder = document.createElement('img');
        placeholder.id = 'thumbnail-placeholder';
        placeholder.className = 'absolute inset-0 w-full h-full object-contain z-10';
        placeholder.style.filter = 'saturate(0.96) brightness(0.92)';
        placeholder.style.transition = 'opacity 0.15s ease';
        placeholder.style.willChange = 'opacity';
        placeholder.style.contain = 'layout style paint';
        placeholder.style.background = '#050506';
        const canvasWrapper = document.getElementById('canvas-wrapper');
        if (canvasWrapper) {
            canvasWrapper.style.position = 'relative';
            canvasWrapper.appendChild(placeholder);
        }
    }
    placeholder.dataset.rendered = options.rendered ? 'true' : 'false';
    if (options.rendered) resetThumbnailPlaceholderGeometry(placeholder);
    placeholder.src = thumbBase64;
    placeholder.onload = () => {
        updateThumbnailPlaceholderLayout(placeholder);
    };
    placeholder.style.opacity = '1';
    placeholder.style.display = 'block';
    if (!options.rendered) applyThumbnailPlaceholderGeometry(placeholder);
}

function hideThumbnailPlaceholder() {
    const placeholder = document.getElementById('thumbnail-placeholder');
    if (placeholder) {
        // Instant hide — no setTimeout. The WebGL canvas is already rendered
        // by the time this is called, so there's no flicker.
        placeholder.style.opacity = '0';
        placeholder.style.display = 'none';
    }
}

function getThumbnailSrc(id) {
    const item = findKnownItem(id);
    if (item && item.thumbnail_base64 && item.thumbnail_base64 !== 'FILE_MISSING') {
        if (item.thumbnail_base64.startsWith('data:')) {
            return item.thumbnail_base64;
        }
        return 'data:image/jpeg;base64,' + item.thumbnail_base64;
    }
    const img = document.querySelector(`img[data-img-id="${id}"]`);
    if (img && img.src && img.src.startsWith('data:')) {
        return img.src;
    }
    return null;
}

function guardBlackThumbnail(img, item) {
    if (!img || !item?.rendered_thumbnail_base64 || !item?.embedded_thumbnail_base64) return;
    const inspect = () => {
        if (img.dataset.blackChecked === 'true') return;
        img.dataset.blackChecked = 'true';
        try {
            const sample = document.createElement('canvas');
            sample.width = 8;
            sample.height = 8;
            const ctx = sample.getContext('2d', { willReadFrequently: true });
            ctx.drawImage(img, 0, 0, sample.width, sample.height);
            const pixels = ctx.getImageData(0, 0, sample.width, sample.height).data;
            if (thumbnailPixelsAreUsable(pixels)) return;
            const invalidThumbnail = item.rendered_thumbnail_base64;
            publishThumbnailUpdate(item.id, item.embedded_thumbnail_base64, { rendered: false });
            img.dataset.blackFallback = 'true';
            void invoke('clear_invalid_rendered_thumbnail', {
                id: item.id,
                expectedThumbnail: invalidThumbnail,
            }).catch(error => console.debug('invalid thumbnail cleanup skipped', error));
        } catch (error) {
            console.debug('thumbnail black-pixel guard skipped', error);
        }
    };
    img.addEventListener('load', inspect, { once: true });
    if (img.complete && img.naturalWidth > 0) queueMicrotask(inspect);
}

async function showEmbeddedDevelopPreview(id, token) {
    const fallback = getThumbnailSrc(id);
    showThumbnailPlaceholder(fallback);

    try {
        const preview = await invoke('get_embedded_preview', { id });
        if (token !== currentImageRequestToken || id !== activeId || activeProxyIsFull) return;
        showThumbnailPlaceholder(preview.startsWith('data:') ? preview : `data:image/jpeg;base64,${preview}`);
    } catch (e) {
        if (e === "FILE_MISSING") throw e;
        console.error('Failed to load embedded preview', e);
    }
}

function setImageElementThumbnail(img, thumbnail, item = null) {
    if (!img || !thumbnail || thumbnail === 'FILE_MISSING') return;
    delete img.dataset.blackChecked;
    delete img.dataset.blackFallback;
    img.src = thumbnail.startsWith('data:') ? thumbnail : `data:image/jpeg;base64,${thumbnail}`;
    img.style.transform = '';
    img.style.objectFit = 'cover';
    img.classList.remove('opacity-50', 'object-contain', 'p-4', 'p-2', 'bg-[#1C1C1E]');
    img.classList.add('object-cover');
    guardBlackThumbnail(img, item || findKnownItem(img.dataset.imgId));
}

function publishThumbnailUpdate(id, thumbnail, { rendered = true } = {}) {
    if (!id || !thumbnail || thumbnail === 'FILE_MISSING') return null;
    const live = {
        thumbnail_base64: thumbnail,
        rendered_thumbnail_base64: rendered ? thumbnail : null,
        thumbnail_kind: rendered ? 'rendered' : 'embedded',
    };
    liveThumbnailById.set(id, live);

    const known = findKnownItem(id);
    if (known) Object.assign(known, live);
    for (const item of allLibraryItems) {
        if (item.id === id) Object.assign(item, live);
    }
    const updated = rememberItem({ ...(known || { id }), ...live });
    updateMatchingThumbnails(document.querySelectorAll('img[data-img-id]'), id, img => {
        setImageElementThumbnail(img, thumbnail, updated);
    });

    if (updated?.roll_id) {
        for (const key of rollPreviewCache.keys()) {
            if (key.startsWith(`${updated.roll_id}:`)) rollPreviewCache.delete(key);
        }
    }
    return updated;
}

function showSwitchSaveWarning(error) {
    if (!error) return;
    showToast(i18nText('errors.switchSaveFailed', {
        error: diagnosticErrorText(error),
    }), 'warning');
}

async function selectImage(id, { force = false, skipSave = false } = {}) {
    if ((pendingSelectId ?? activeId) === id && !force) return;
    const myToken = ++currentImageRequestToken;
    pendingSelectId = id;
    cancelDustGesture();
    cancelDustThumbnailRefresh();
    const activeFrameMissing = skipSave
        || (Boolean(activeId) && missingFileId === activeId);
    activeFrameKeepsRollAnchorNegative = false;
    calibrationRevision++;
    calibrationDragState = null;
    clearDevelopSamplingTools();
    // Detail render targets are sized to the outgoing frame. Keeping several
    // full-resolution HDR sets alive across a frame switch creates avoidable
    // VRAM pressure on the same GPU that just replaced the preview texture.
    releasePreviewDetailTargets();
    let outgoingSaveError = null;
    if (activeId && !activeFrameMissing) {
        try {
            await flushPendingBackendSync();
            if (myToken !== currentImageRequestToken) return;
            await flushDustCommitQueue();
            if (myToken !== currentImageRequestToken) return;
            await geometrySyncChain.catch(() => {});
            if (myToken !== currentImageRequestToken) return;
            const outgoingId = activeId;
            const outgoingParams = saveCurrentState();
            await updateBackendParams(outgoingId, outgoingParams);
            if (myToken !== currentImageRequestToken) return;
            flushActiveThumbnailCapture();
            await flushPendingThumbnail();
            if (myToken !== currentImageRequestToken) return;
        } catch (error) {
            if (myToken !== currentImageRequestToken) return;
            if (String(error).includes('STALE_DEVELOPMENT_OPERATION')) {
                discardPendingImageWrites();
            } else {
                console.error("Failed to save the current image before switching", error);
                outgoingSaveError = error;
                discardPendingImageWrites();
            }
        }
    }
    const generation = ++developOperationRevision;
    if (previewResolutionTimer !== null) {
        clearTimeout(previewResolutionTimer);
        previewResolutionTimer = null;
    }
    previewResolutionTarget = 0;
    previewResolutionAttempts.delete(id);
    const selectedItem = findKnownItem(id);
    const hasRenderedPreview = !!selectedItem?.rendered_thumbnail_base64;
    if (hasRenderedPreview && selectedItem) {
        const embeddedRaw = embeddedThumbnailDataUrl(selectedItem);
        if (embeddedRaw) {
            void uprightThumbnailSrc(embeddedRaw, selectedItem).catch(error => {
                console.debug('Could not pre-normalize placeholder source', error);
            });
        }
    }

    // Phase 1: show the best cached preview immediately.
    const thumbSrc = getThumbnailSrc(id);
    const placeholderSrc = hasRenderedPreview ? thumbSrc : await uprightThumbnailSrc(thumbSrc, selectedItem);
    if (myToken !== currentImageRequestToken) return;
    showThumbnailPlaceholder(placeholderSrc, { rendered: hasRenderedPreview });
    const loadingUI = document.getElementById('loading-proxy-ui');
    if (loadingUI) {
        loadingUI.classList.add('hidden');
        loadingUI.classList.remove('flex');
    }
    // Keep the previous image's calibration UI from leaking into the new
    // selection. The authoritative persisted state below decides whether the
    // area overlay is shown once the lightweight state switch completes.
    isCalibrationMode = false;
    calibrationDragState = null;
    resetDevelopViewport();
    document.getElementById('calibration-overlay').classList.add('hidden');
    setDevelopInspectorCalibrationLocked(false);
    btnAutoColor.disabled = true;

    try {
        if (!activeFrameMissing) {
            try {
                saveCurrentState();
            } catch (error) {
                console.error('Failed to capture the outgoing edit state', error);
                outgoingSaveError = outgoingSaveError || error;
            }
        }

        let state;
        try {
            const rollId = currentRollViewId || 'LOOSE_DEFAULT';
            // Backend state is authoritative even when the UI has a cached copy.
            // This lightweight call also validates roll identity and source availability.
            state = await invoke('switch_active_image', { id, rollId, generation });
            if (myToken !== currentImageRequestToken) {
                return;
            }
            if (missingFileId === id) missingFileId = null;
            imageStates.set(id, {
                params: state.params,
                geom: state.geom || { crop_rect: { x: 0, y: 0, width: 1, height: 1 }, angle: 0.0, flip_h: false, flip_v: false, rotate_90_count: 0, calibration_points: null, calibration_confirmed: false },
                pipeline_state: state.pipeline_state || { contract: 'legacy_v1', density_anchors: {} },
                base_color: state.base_color || null,
            });
            currentPipelineState = state.pipeline_state || { contract: 'legacy_v1', density_anchors: {} };
            currentPipelineContract = currentPipelineState.contract || 'legacy_v1';
            currentBaseColor = state.base_color || null;
            updatePipelineStatus();
            showPipelineWarnings(currentPipelineState, id);
            if (state.base_analyzed) {
                proxyAnalyzedBaseIds.add(id);
            } else {
                proxyAnalyzedBaseIds.delete(id);
            }
        } catch (err) {
            if (myToken !== currentImageRequestToken) return;
            if (err === "FILE_MISSING") {
                hideThumbnailPlaceholder();
                if (loadingUI) { loadingUI.classList.add('hidden'); loadingUI.classList.remove('flex'); }
                missingFileId = id;
                disableUI(); // No image to edit — lock all tuning controls
                document.getElementById('missing-file-ui').classList.remove('hidden');
                document.getElementById('missing-file-ui').classList.add('flex');
                document.getElementById('preview-canvas').style.display = 'none';
                canvasWrapper.style.display = 'block';
                canvasWrapper.style.width = '100%';
                canvasWrapper.style.height = '100%';
                activeId = id;
                pendingSelectId = null;
                activeFrameKeepsRollAnchorNegative = false;
                showSwitchSaveWarning(outgoingSaveError);
                btnDeleteDevelopImage.disabled = importInProgress || getImageDeletionTargets([activeId]).length === 0;
                renderLibraryAndFilmstrip();
                return;
            }
            hideThumbnailPlaceholder();
            if (loadingUI) { loadingUI.classList.add('hidden'); loadingUI.classList.remove('flex'); }
            throw err;
        }

        document.getElementById('missing-file-ui').classList.add('hidden');
        document.getElementById('missing-file-ui').classList.remove('flex');

        activeId = id;
        pendingSelectId = null;
        showSwitchSaveWarning(outgoingSaveError);
        btnDeleteDevelopImage.disabled = importInProgress || getImageDeletionTargets([activeId]).length === 0;
        activeProxyIsFull = false;
        updateDustModeAvailability();
        hasProcessedActiveImage = false;
        // Only an explicit Auto Invert (or pasting inversion settings) turns a
        // frame into a positive. A frame that merely carries a film base — Batch
        // Apply installs one — has no display endpoints yet, so it keeps showing
        // the negative, and a rendered thumbnail alone never decides this.
        const developedFrame = Boolean(state.developed);
        const showsRenderedPreview = hasRenderedPreview && developedFrame;
        currentFilmPolarity = state.film_polarity === 'positive' || state.params?.film_polarity === 'positive'
            ? 'positive'
            : 'negative';
        const explicitInversion = state.inversion_enabled ?? state.params?.inversion_enabled;
        currentInversionEnabled = currentFilmPolarity === 'positive'
            ? false
            : explicitInversion === undefined
                ? developedFrame
                : Boolean(explicitInversion);
        autoInvertAppliedActiveImage = developedFrame
            && (currentFilmPolarity === 'positive' || currentInversionEnabled);
        updatePolarityUI();
        if (hasRenderedPreview && !developedFrame) {
            // The stored render was produced from a bare film base by an earlier
            // build: drop it so the filmstrip agrees with the canvas.
            const staleItem = findKnownItem(id);
            const staleThumbnail = staleItem?.rendered_thumbnail_base64;
            if (staleThumbnail) {
                publishThumbnailUpdate(id, staleItem.embedded_thumbnail_base64, { rendered: false });
                void invoke('clear_invalid_rendered_thumbnail', {
                    id,
                    expectedThumbnail: staleThumbnail,
                }).catch(error => console.debug('undeveloped thumbnail cleanup skipped', error));
            }
        }
        proxyPixels = null;
        currentNegativeUnmix = IDENTITY_MAT3;
        currentHasNegativeUnmix = false;
        currentUnmixMidtoneGamma = IDENTITY_VEC3;
        proxyWidth = 0;
        proxyHeight = 0;
        readyProxyIds.delete(id);
        // Frame-scoped render state must not leak across frames: the proxy
        // commit recomputes both from the incoming header, and until then the
        // staging branch (not a stale invert flag) owns the canvas.
        proxyHasAnalyzedBase = false;
        currentBaseDensity = [0, 0, 0];
        currentBaseColor = state.base_color ? { ...state.base_color } : null;
        current_geom = NexFilmGeometry.normalizeGeometryState(state.geom);
        cropAspectPreset.value = 'free';
        const needsFilmAreaConfirmation = NexFilmGeometry.needsFilmAreaConfirmation(current_geom);
        if (needsFilmAreaConfirmation) {
            current_geom.calibration_points = null;
        }
        enableUI();
        calibrationRevision++;
        setBatchApplyDisabled(false);
        updateUIFromParams(state.params, current_geom);
        const mapping = currentPipelineState?.render_mapping;
        if (mapping?.mode === 'roll_anchored'
            && Array.isArray(mapping.density_low)
            && Array.isArray(mapping.density_high)
            && mapping.density_low.length >= 3
            && mapping.density_high.length >= 3
            && mapping.density_low.every(Number.isFinite)
            && mapping.density_high.every(Number.isFinite)) {
            currentDMin = mapping.density_low.slice(0, 3);
            currentDMax = mapping.density_high.slice(0, 3);
            updateDMinMaxDisplay();
        }
        updateThumbnailPlaceholderLayout(document.getElementById('thumbnail-placeholder'));
        await restoreLutForImage(state.params, { targetId: id, token: myToken });
        if (myToken !== currentImageRequestToken) return;

        if (previewCanvas) {
            previewCanvas.style.display = 'none';
            previewCanvas.width = 1;
            previewCanvas.height = 1;
        }

        const filmItems = document.querySelectorAll('#filmstrip-container .film-item');
        filmItems.forEach(item => {
            if (item.dataset.id === activeId) {
                item.classList.add('active');
                item.classList.remove('settings-updated');
                item.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
            } else {
                item.classList.remove('active');
            }
        });

        updateSliderTrack(sliders.exposure.el);
        updateSliderTrack(sliders.gamma.el);

        if (myToken !== currentImageRequestToken) {
            return;
        }

        // A developed frame must keep its positive thumbnail on screen until
        // the matching proxy is ready. A complete roll-anchored frame must
        // keep its embedded negative visible until Auto Invert is confirmed;
        // sending its ProPhoto transport through the staging display path
        // produces a pale, incorrect preview.
        // The import-stage 1024px embedded preview is already in memory. Do not
        // ask LibRaw for a second large JPEG while the linear proxy decodes.
        // Every Develop entry requests the same coalesced half-size linear
        // proxy. The embedded/rendered thumbnail remains visible while it is
        // decoding, so RAW work never blocks navigation or slider input.
        const keepRollAnchorNegative = currentFilmPolarity !== 'positive'
            && pipelineHasCompleteRollAnchors(currentPipelineState)
            && !showsRenderedPreview
            && !autoInvertAppliedActiveImage;
        activeFrameKeepsRollAnchorNegative = keepRollAnchorNegative;
        updateDustModeAvailability();
        const proxyPromise = keepRollAnchorNegative
            ? ensureProxyPrepared(id)
            : ensureProxyDisplayed(id, { persistThumbnail: showsRenderedPreview });
        void proxyPromise
            .then(loaded => {
                if (!keepRollAnchorNegative && loaded
                    && myToken === currentImageRequestToken && id === activeId) {
                    queueAdjacentProxyPrewarm(id);
                }
            })
            .catch(error => {
                if (myToken !== currentImageRequestToken || id !== activeId) return;
                if (isNonReportablePipelineError(error)) return;
                console.error('Background proxy preparation failed', error);
                showPipelineFailure('develop.proxyPrepareFailed', error, id, 'prepare_proxy');
            });

        canvasWrapper.style.display = 'block';
        updateCanvasTransform();
        if (currentFilmPolarity !== 'positive'
            && needsFilmAreaConfirmation
            && pipelineRequiresFilmArea()) {
            // First-time setup starts at the full frame. Border detection is
            // only requested by the explicit Auto Area action.
            enterCalibrationMode();
            btnAutoColor.disabled = true;
        } else {
            updateAutoInvertAvailability();
        }


    } catch(e) {
        if (myToken !== currentImageRequestToken) return;
        pendingSelectId = null;
        hideThumbnailPlaceholder();
        const lu = document.getElementById('loading-proxy-ui');
        if (lu) { lu.classList.add('hidden'); lu.classList.remove('flex'); }
        if (isNonReportablePipelineError(e)) return;
        console.error(e);
        showPipelineFailure('develop.imageLoadFailed', e, id, 'load_proxy');
    }
}

async function selectFilmMode(target) {
    if (!activeId || !['negative', 'positive', 'bw'].includes(target)) return;
    const targetId = activeId;
    const requestToken = currentImageRequestToken;

    if (target === 'bw') {
        if (currentFilmMode === 'BW') return;
        pushUndoState();
        setMode('BW');
        await updateBackendParams();
        if (activeId !== targetId || requestToken !== currentImageRequestToken) return;
        updatePolarityUI();
        if (activeProxyIsFull || hasProcessedActiveImage) {
            histogramReadbackReady = false;
            renderWebGL();
            requestRender();
        }
        if (currentFilmPolarity === 'positive' || currentInversionEnabled) {
            requestThumbnailSync();
        }
        return;
    }

    if (target === 'positive') {
        if (currentFilmPolarity === 'positive' && currentFilmMode === 'Color') return;
        if (currentFilmPolarity === 'positive' && currentFilmMode === 'BW') {
            pushUndoState();
            setMode('Color');
            await updateBackendParams();
            if (activeId !== targetId || requestToken !== currentImageRequestToken) return;
            updatePolarityUI();
            histogramReadbackReady = false;
            renderWebGL();
            requestRender();
            requestThumbnailSync();
            return;
        }

        if (isCalibrationMode) exitCalibrationMode();
        pushUndoState();
        try {
            await flushPendingBackendSync();
            await flushDustCommitQueue();
            if (activeId !== targetId || requestToken !== currentImageRequestToken) return;
            const updated = await invoke('set_frames_film_polarity', {
                frameIds: [targetId],
                polarity: 'positive',
            });
            if (activeId !== targetId || requestToken !== currentImageRequestToken) return;
            const updatedItem = Array.isArray(updated)
                ? updated.find(item => item?.id === targetId) || null
                : null;
            currentFilmPolarity = 'positive';
            currentInversionEnabled = false;
            autoInvertAppliedActiveImage = true;
            activeFrameKeepsRollAnchorNegative = false;
            proxyHasAnalyzedBase = false;
            setMode('Color');
            resetLocalDensityDefaults('positive');
            liveThumbnailById.delete(targetId);
            applyCachedFrameState(targetId, updatedItem, {
                filmPolarity: 'positive',
                inversionEnabled: false,
                baseAnalyzed: false,
                fallbackToEmbedded: true,
            });
            const syncedParams = saveCurrentState();
            await updateBackendParams(targetId, syncedParams, developOperationRevision);
            if (activeId !== targetId || requestToken !== currentImageRequestToken) return;
            imageStates.set(targetId, {
                ...(imageStates.get(targetId) || {}),
                params: JSON.parse(JSON.stringify(syncedParams)),
                geom: JSON.parse(JSON.stringify(current_geom)),
                pipeline_state: JSON.parse(JSON.stringify(currentPipelineState)),
            });
            updatePolarityUI();
            updateDustModeAvailability();
            histogramReadbackReady = false;
            if (!activeProxyIsFull || !proxyPixels) {
                await ensureProxyDisplayed(targetId, { persistThumbnail: false });
            } else {
                revealPreviewCanvasIfReady(targetId, requestToken);
                requestRender();
            }
            if (activeId !== targetId || requestToken !== currentImageRequestToken) return;
            await renderLibraryAndFilmstrip(true);
        } catch (error) {
            if (activeId === targetId && requestToken === currentImageRequestToken) {
                showToast(`Could not change film polarity: ${error}`, 'error');
            }
        }
        return;
    }

    if (currentFilmPolarity === 'negative' && currentFilmMode === 'Color') return;
    if (currentFilmPolarity === 'negative' && currentFilmMode === 'BW') {
        pushUndoState();
        setMode('Color');
        await updateBackendParams();
        if (activeId !== targetId || requestToken !== currentImageRequestToken) return;
        updatePolarityUI();
        histogramReadbackReady = false;
        renderWebGL();
        requestRender();
        if (currentInversionEnabled) requestThumbnailSync();
        return;
    }

    pushUndoState();
    try {
        await flushPendingBackendSync();
        await flushDustCommitQueue();
        if (activeId !== targetId || requestToken !== currentImageRequestToken) return;
        const updated = await invoke('set_frames_film_polarity', {
            frameIds: [targetId],
            polarity: 'negative',
        });
        if (activeId !== targetId || requestToken !== currentImageRequestToken) return;
        const updatedItem = Array.isArray(updated)
            ? updated.find(item => item?.id === targetId) || null
            : null;
        currentFilmPolarity = 'negative';
        currentInversionEnabled = false;
        autoInvertAppliedActiveImage = false;
        activeFrameKeepsRollAnchorNegative = false;
        proxyHasAnalyzedBase = false;
        setMode('Color');
        resetLocalDensityDefaults('negative');
        liveThumbnailById.delete(targetId);
        applyCachedFrameState(targetId, updatedItem, {
            filmPolarity: 'negative',
            inversionEnabled: false,
            baseAnalyzed: false,
            fallbackToEmbedded: true,
        });
        const syncedParams = saveCurrentState();
        await updateBackendParams(targetId, syncedParams, developOperationRevision);
        if (activeId !== targetId || requestToken !== currentImageRequestToken) return;
        imageStates.set(targetId, {
            ...(imageStates.get(targetId) || {}),
            params: JSON.parse(JSON.stringify(syncedParams)),
            geom: JSON.parse(JSON.stringify(current_geom)),
            pipeline_state: JSON.parse(JSON.stringify(currentPipelineState)),
        });
        updatePolarityUI();
        updateDustModeAvailability();
        histogramReadbackReady = false;
        if (!activeProxyIsFull || !proxyPixels) {
            await ensureProxyDisplayed(targetId, { persistThumbnail: false });
        } else {
            revealPreviewCanvasIfReady(targetId, requestToken);
            requestRender();
        }
        if (activeId !== targetId || requestToken !== currentImageRequestToken) return;
        await renderLibraryAndFilmstrip(true);
    } catch (error) {
        if (activeId === targetId && requestToken === currentImageRequestToken) {
            showToast(`Could not change film polarity: ${error}`, 'error');
        }
    }
}

async function setActiveFrameInversion(nextInversion, { recordHistory = true } = {}) {
    if (!activeId || currentFilmPolarity === 'positive') return false;
    const next = Boolean(nextInversion);
    if (currentInversionEnabled === next) return true;
    const targetId = activeId;
    if (recordHistory) pushUndoState();
    try {
        const updated = await invoke('set_frame_inversion', {
            id: targetId,
            inversionEnabled: next,
        });
        if (targetId !== activeId) return false;
        if (updated) {
            upsertLibraryItem(updated);
            rememberItem(updated);
        }
        currentInversionEnabled = next;
        autoInvertAppliedActiveImage = next;
        activeFrameKeepsRollAnchorNegative = false;
        updatePolarityUI();
        updateDustModeAvailability();
        if (!activeProxyIsFull) {
            void ensureProxyDisplayed(targetId, {
                persistThumbnail: next,
            }).catch(() => {});
        } else {
            requestRender();
        }
        if (next) {
            requestThumbnailSync();
        } else {
            const item = findKnownItem(targetId);
            if (item) {
                publishThumbnailUpdate(targetId, item.embedded_thumbnail_base64, { rendered: false });
            }
        }
        return true;
    } catch (error) {
        showToast(`Could not change display polarity: ${error}`, 'error');
        return false;
    }
}

btnModeNegative?.addEventListener('click', () => {
    void selectFilmMode('negative');
});
btnModePositive?.addEventListener('click', () => {
    void selectFilmMode('positive');
});
btnModeBw?.addEventListener('click', () => {
    void selectFilmMode('bw');
});

const doImportSingle = async () => {
    if (importInProgress || importDialogOpen) {
        showToast('Wait for the current import to finish before starting another.', 'error');
        return;
    }
    document.getElementById('import-choice-modal').classList.add('opacity-0', 'pointer-events-none');
    let importStarted = false;
    let buttonsDisabledByThisCall = false;
    let transientIds = [];
    let importPaths = [];
    try {
        importDialogOpen = true;
        btnImport.textContent = i18nText('develop.importing');
        btnImport.disabled = true;
        btnImportTriggers.forEach(btn => { 
            btn.dataset.originalText = btn.dataset.originalText || btn.textContent;
            btn.textContent = i18nText('develop.importing');
            btn.disabled = true; 
        });
        buttonsDisabledByThisCall = true;
        
        const selectedPaths = uniqueImportPaths(await invoke('open_file_dialog'));
        if (selectedPaths.length > 0) {
            if (importInProgress) {
                showToast('Wait for the current import to finish before starting another.', 'error');
                return;
            }
            const paths = selectedPaths;
            importPaths = paths;
            const roll = createLooseImportRoll(paths);
            await beginWorkingImport(roll.roll_id, paths);
            
            initImportToast(paths.length);
            
            const tempItems = createImportTempItems(paths, roll.roll_id);
            transientIds = tempItems.map(item => item.id);
            rememberItems(tempItems);
            allLibraryItems = tempItems;
            await renderLibraryAndFilmstrip(true);
            
            await invoke('import_roll', { roll, paths, autoDetectPolarity: true });
            importStarted = true;
        }
    } catch (e) {
        removeTransientItems(transientIds);
        resetWorkingLibrary();
        if (!importStarted && buttonsDisabledByThisCall) {
            restoreImportButtons({ clearToast: true });
            buttonsDisabledByThisCall = false;
        }
        await renderLibraryAndFilmstrip(true);
        showToast("Import failed: " + e, "error", {
            diagnostic: importDiagnostic(importPaths, e),
        });
    }
    finally {
        importDialogOpen = false;
        if (!importStarted && buttonsDisabledByThisCall && !importInProgress) {
            restoreImportButtons({ clearToast: true });
        }
    }
};

const doImportRoll = async () => {
    if (importInProgress || importDialogOpen) {
        showToast('Wait for the current import to finish before starting another.', 'error');
        return;
    }
    let importStarted = false;
    let buttonsDisabledByThisCall = false;
    let transientIds = [];
    let importPaths = [];
    try {
        const format = document.getElementById('roll-format').value;
        const date = document.getElementById('roll-date').value;
        
        let camera = document.getElementById('roll-camera-select').value;
        if (camera === "__new__") camera = document.getElementById('roll-camera-input').value;
        
        let film = document.getElementById('roll-film-select').value;
        if (film === "__new__") film = document.getElementById('roll-film-input').value;
        const filmPolarity = document.getElementById('roll-film-polarity').value === 'positive'
            ? 'positive'
            : 'negative';
        const rollPolarityExplicit = rollPolarityTouchedByUser || filmStockPolarity(film) !== null;
        const autoDetectPolarity = !rollPolarityExplicit;
        const notes = document.getElementById('roll-notes').value.trim();
        const openStripAfterImport = Boolean(document.getElementById('roll-strip-scan')?.checked);
        
        if(!film) {
            showToast("Film stock is required", "error");
            return;
        }

        document.getElementById('roll-metadata-modal').classList.add('opacity-0', 'pointer-events-none');
        importDialogOpen = true;
        btnImport.textContent = i18nText('develop.importing');
        btnImport.disabled = true;
        btnImportTriggers.forEach(btn => { 
            btn.dataset.originalText = btn.dataset.originalText || btn.textContent;
            btn.textContent = i18nText('develop.importing');
            btn.disabled = true; 
        });
        buttonsDisabledByThisCall = true;
        
        const paths = uniqueImportPaths(await invoke('open_file_dialog'));
        if (paths.length > 0) {
            if (importInProgress) {
                showToast('Wait for the current import to finish before starting another.', 'error');
                return;
            }
            importPaths = paths;
            initImportToast(paths.length);
            const roll_id = `roll_${Date.now()}_${Math.floor(Math.random()*1000)}`;
            const roll = {
                roll_id,
                date,
                format,
                film_stock: film,
                camera,
                notes,
                image_paths: paths,
                frame_ids: [],
                film_polarity: filmPolarity,
                density_anchors: {},
            };
            await beginWorkingImport(roll_id, paths);
            const tempItems = createImportTempItems(paths, roll_id);
            transientIds = tempItems.map(item => item.id);
            rememberItems(tempItems);
            allLibraryItems = tempItems;
            await renderLibraryAndFilmstrip(true);
            
            await invoke('import_roll', { roll, paths, autoDetectPolarity });
            importStarted = true;
            if (openStripAfterImport) pendingStripWorkbenchRollId = roll_id;
            
            // Persist Camera and Film
            if (camera) {
                try { await invoke('add_user_camera', { camera }); } catch(e) {}
            }
            if (film) {
                try { await invoke('add_user_film', { film }); } catch(e) {}
            }
            
        }
    } catch (e) {
        removeTransientItems(transientIds);
        resetWorkingLibrary();
        if (!importStarted && buttonsDisabledByThisCall) {
            restoreImportButtons({ clearToast: true });
            buttonsDisabledByThisCall = false;
        }
        await renderLibraryAndFilmstrip(true);
        showToast("Import failed: " + e, "error", {
            diagnostic: importDiagnostic(importPaths, e),
        });
    }
    finally {
        importDialogOpen = false;
        if (!importStarted && buttonsDisabledByThisCall && !importInProgress) {
            restoreImportButtons({ clearToast: true });
        }
        document.getElementById('roll-metadata-modal').classList.add('opacity-0', 'pointer-events-none');
    }
};

document.getElementById('btn-continue-roll').addEventListener('click', async () => {
    const select = document.getElementById('continue-roll-select');
    select.innerHTML = '';
    
    const editableRolls = getVisibleArchiveRolls();
    if (editableRolls.length === 0) {
        showToast("No rolls in archive to continue.", "error");
        return;
    }

    document.getElementById('import-choice-modal').classList.add('opacity-0', 'pointer-events-none');
    
    editableRolls.forEach(r => {
        const opt = document.createElement('option');
        opt.value = r.roll_id;
        opt.textContent = `${r.film_stock} (${r.date || i18nText('common.unknown')}) - ${r.camera || i18nText('common.unknown')}`;
        select.appendChild(opt);
    });
    window.NexFilmImportControls?.sync(true);
    
    document.getElementById('continue-roll-modal').classList.remove('opacity-0', 'pointer-events-none');
});

document.getElementById('btn-close-continue-roll').addEventListener('click', () => {
    document.getElementById('continue-roll-modal').classList.add('opacity-0', 'pointer-events-none');
});

document.getElementById('btn-back-continue-roll').addEventListener('click', () => {
    document.getElementById('continue-roll-modal').classList.add('opacity-0', 'pointer-events-none');
    showImportChoice();
});

document.getElementById('btn-confirm-continue').addEventListener('click', async () => {
    if (importInProgress) {
        showToast('Wait for the current import to finish before opening another roll.', 'error');
        return;
    }
    const rollId = document.getElementById('continue-roll-select').value;
    if (!rollId) return;
    
    document.getElementById('continue-roll-modal').classList.add('opacity-0', 'pointer-events-none');
    
    const roll = allRolls.find(r => r.roll_id === rollId);
    if (!roll) {
        showToast("The selected roll no longer exists.", "error");
        return;
    }

    try {
        await flushActiveImageState();
        await invoke('promote_roll', { rollId });
        const persistedItems = await invoke('get_filmstrip');
        resetWorkingLibrary();
        allLibraryItems = uniqueItemsByPath(persistedItems);
        rememberItems(allLibraryItems);
        currentRollViewId = rollId;
        setHistoryRollDetail(rollId);
        isRollEditing = true;
        currentImportSessionPaths = null;
        const persistedPaths = new Set(
            persistedItems
                .filter(item => item.state_available !== false)
                .map(item => normalizePath(item.file_path))
        );
        const missingStateCount = roll.image_paths.filter(path => !persistedPaths.has(normalizePath(path))).length;
        if (missingStateCount > 0) {
            showToast(i18nText('errors.archiveStateMissing', { count: missingStateCount }), "error");
        }
        await renderLibraryAndFilmstrip();
        switchView('history');
    } catch (e) {
        console.error("Failed to continue editing roll", e);
        showToast("Could not load the roll for editing: " + e, "error");
    }
});

function loadPersistedMetadata() {
    try {
        const cameras = JSON.parse(localStorage.getItem('user_cameras') || '[]');
        const films = JSON.parse(localStorage.getItem('user_films') || '[]');
        
        const selCamera = document.getElementById('roll-camera-select');
        cameras.forEach(c => {
            if (!Array.from(selCamera.options).some(o => o.value === c)) {
                const opt = document.createElement('option');
                opt.value = c; opt.textContent = c;
                selCamera.insertBefore(opt, selCamera.querySelector('option[value="__new__"]'));
            }
        });
        
        const selFilm = document.getElementById('roll-film-select');
        films.forEach(f => {
            if (!Array.from(selFilm.options).some(o => o.value === f)) {
                const opt = document.createElement('option');
                opt.value = f; opt.textContent = f;
                selFilm.insertBefore(opt, selFilm.querySelector('option[value="__new__"]'));
            }
        });
    } catch(e) {}
}
loadPersistedMetadata();

let rollPolarityTouchedByUser = false;

const handleInputEnter = (inputId, selectId) => {
    document.getElementById(inputId).addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            const val = e.target.value.trim();
            if (val) {
                const select = document.getElementById(selectId);
                const option = document.createElement('option');
                option.value = val;
                option.textContent = val;
                select.insertBefore(option, select.querySelector('option[value="__new__"]'));
                select.value = val;
                if (selectId === 'roll-film-select' && !rollPolarityTouchedByUser) {
                    const polarity = document.getElementById('roll-film-polarity');
                    if (polarity) {
                        polarity.value = filmStockImpliesPositive(val) ? 'positive' : 'negative';
                    }
                }
                e.target.classList.add('hidden');
                e.target.value = '';
            }
        }
    });
};

document.getElementById('roll-camera-select').addEventListener('change', (e) => {
    const input = document.getElementById('roll-camera-input');
    if (e.target.value === '__new__') {
        input.classList.remove('hidden');
        input.focus();
    } else input.classList.add('hidden');
});
handleInputEnter('roll-camera-input', 'roll-camera-select');

const POSITIVE_FILM_KEYWORDS = [
    'e100', 'e100vs', 'e100g', 'e100gx', 'ektachrome', 'velvia', 'provia',
    'astia', 'sensia', 'fortia', 'agfachrome', 'ct precisa', 'fomapan r',
    'scala', '5294', 'e-6', 'slide', 'reversal', 'chrome', 'positive',
    '\u6b63\u7247', '\u53cd\u8f6c\u7247',
];
const NEGATIVE_FILM_KEYWORDS = [
    'portra', 'gold', 'ultramax', 'ektar', 'colorplus', 'proimage', 'cinestill',
    '5219', '5207', '5203', '5213', '5206', 'hp5', 'fp4', 'tri-x', 'tmax',
    'delta', 'acros', 'fomapan 100', 'fomapan 200', 'fomapan 400', 'kentmere',
    'c200', 'c400', 'phoenix', 'negative', '\u8d1f\u7247',
];

function filmStockKeywordPolarity(value) {
    const text = String(value || '').trim().toLowerCase();
    if (!text) return null;
    if (NEGATIVE_FILM_KEYWORDS.some(keyword => text.includes(keyword))) return 'negative';
    if (text.split(/[^a-z0-9]+/).includes('e6')) return 'positive';
    if (POSITIVE_FILM_KEYWORDS.some(keyword => text.includes(keyword))) return 'positive';
    return null;
}

function filmStockPolarity(selectOrName) {
    if (selectOrName && typeof selectOrName === 'object') {
        const option = selectOrName.selectedOptions?.[0];
        if (!option || option.value === '__new__' || option.value === '') return null;
        const group = option.parentElement;
        if (group?.tagName === 'OPTGROUP') {
            const label = group.label || '';
            if (/slide|reversal/i.test(label)) return 'positive';
            if (/negative|cinema/i.test(label)) return 'negative';
        }
        return filmStockKeywordPolarity(option.value || option.textContent);
    }
    return filmStockKeywordPolarity(selectOrName);
}

function filmStockImpliesPositive(selectOrName) {
    return filmStockPolarity(selectOrName) === 'positive';
}

function syncRollPolarityFromFilmInput() {
    if (rollPolarityTouchedByUser) return;
    const input = document.getElementById('roll-film-input');
    const polarity = document.getElementById('roll-film-polarity');
    if (!input || !polarity) return;
    polarity.value = filmStockImpliesPositive(input.value) ? 'positive' : 'negative';
}

document.getElementById('roll-film-select').addEventListener('change', (e) => {
    const input = document.getElementById('roll-film-input');
    const polarity = document.getElementById('roll-film-polarity');
    if (e.target.value !== '__new__' && polarity) {
        polarity.value = filmStockImpliesPositive(e.target) ? 'positive' : 'negative';
        rollPolarityTouchedByUser = false;
    }
    if (e.target.value === '__new__') {
        input.classList.remove('hidden');
        input.focus();
    } else input.classList.add('hidden');
});
document.getElementById('roll-film-polarity').addEventListener('change', () => {
    rollPolarityTouchedByUser = true;
});
document.getElementById('roll-film-input').addEventListener('input', syncRollPolarityFromFilmInput);
document.getElementById('roll-film-input').addEventListener('change', syncRollPolarityFromFilmInput);
handleInputEnter('roll-film-input', 'roll-film-select');

const showImportChoice = () => {
    if (importInProgress || importDialogOpen) {
        showToast('Wait for the current import to finish before starting another.', 'error');
        return;
    }
    editingRollId = null;
    document.getElementById('import-choice-modal').classList.remove('opacity-0', 'pointer-events-none');
    setTimeout(() => document.getElementById('import-choice-content').classList.remove('scale-95'), 10);
};

btnImport.addEventListener('click', showImportChoice);
btnImportTriggers.forEach(btn => btn.addEventListener('click', showImportChoice));

document.getElementById('btn-close-import-choice').addEventListener('click', () => {
    document.getElementById('import-choice-modal').classList.add('opacity-0', 'pointer-events-none');
});

document.getElementById('btn-import-single').addEventListener('click', doImportSingle);

document.getElementById('btn-import-by-roll').addEventListener('click', () => {
    document.getElementById('import-choice-modal').classList.add('opacity-0', 'pointer-events-none');
    editingRollId = null;
    document.getElementById('roll-metadata-title').textContent = i18nText('history.rollMetadata');
    document.getElementById('btn-confirm-roll-meta').textContent = i18nText('actions.selectImages');
    document.getElementById('roll-format').value = '135';
    document.getElementById('roll-notes').value = '';
    document.getElementById('roll-film-polarity').value = 'negative';
    rollPolarityTouchedByUser = false;
    const stripScan = document.getElementById('roll-strip-scan');
    if (stripScan) stripScan.checked = false;
    document.getElementById('roll-strip-scan-row')?.classList.remove('hidden');
    if (!document.getElementById('roll-date').value) {
        const now = new Date();
        document.getElementById('roll-date').value = new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
    }
    window.NexFilmImportControls?.sync(true);
    document.getElementById('roll-metadata-modal').classList.remove('opacity-0', 'pointer-events-none');
    setTimeout(() => document.getElementById('roll-metadata-content').classList.remove('scale-95'), 10);
});

document.getElementById('btn-close-roll-meta').addEventListener('click', () => {
    document.getElementById('roll-metadata-modal').classList.add('opacity-0', 'pointer-events-none');
});
document.getElementById('btn-back-roll-meta').addEventListener('click', () => {
    document.getElementById('roll-metadata-modal').classList.add('opacity-0', 'pointer-events-none');
    if (!editingRollId) showImportChoice();
});
document.getElementById('btn-cancel-roll-meta').addEventListener('click', () => {
    document.getElementById('roll-metadata-modal').classList.add('opacity-0', 'pointer-events-none');
});
document.getElementById('btn-confirm-roll-meta').addEventListener('click', async () => {
    if (editingRollId) await updateCurrentRollMetadata();
    else await doImportRoll();
});

function setRollMetadataSelect(selectId, inputId, value) {
    const select = document.getElementById(selectId);
    const input = document.getElementById(inputId);
    const normalized = value || '';
    if (normalized && !Array.from(select.options).some(option => option.value === normalized)) {
        const option = document.createElement('option');
        option.value = normalized;
        option.textContent = normalized;
        select.insertBefore(option, select.querySelector('option[value="__new__"]'));
    }
    select.value = normalized;
    input.value = '';
    input.classList.add('hidden');
}

function openRollMetadataEditor(roll) {
    if (!roll) return;
    editingRollId = roll.roll_id;
    document.getElementById('roll-metadata-title').textContent = i18nText('common.editRollInfo');
    document.getElementById('btn-confirm-roll-meta').textContent = i18nText('common.saveChanges');
    document.getElementById('roll-format').value = roll.format || '135';
    document.getElementById('roll-date').value = roll.date || '';
    document.getElementById('roll-notes').value = roll.notes || '';
    setRollMetadataSelect('roll-camera-select', 'roll-camera-input', roll.camera);
    setRollMetadataSelect('roll-film-select', 'roll-film-input', roll.film_stock);
    document.getElementById('roll-film-polarity').value = roll.film_polarity === 'positive'
        ? 'positive'
        : 'negative';
    rollPolarityTouchedByUser = false;
    document.getElementById('roll-strip-scan-row')?.classList.add('hidden');
    window.NexFilmImportControls?.sync(true);
    document.getElementById('roll-metadata-modal').classList.remove('opacity-0', 'pointer-events-none');
    requestAnimationFrame(() => document.getElementById('roll-metadata-content').classList.remove('scale-95'));
}

async function updateCurrentRollMetadata() {
    const rollId = editingRollId;
    if (!rollId) return;
    if (importInProgress) {
        showToast('Wait for the current import to finish before editing roll information.', 'error');
        return;
    }
    let camera = document.getElementById('roll-camera-select').value;
    if (camera === '__new__') camera = document.getElementById('roll-camera-input').value.trim();
    let filmStock = document.getElementById('roll-film-select').value;
    if (filmStock === '__new__') filmStock = document.getElementById('roll-film-input').value.trim();
    if (!filmStock) {
        showToast('Film stock is required', 'error');
        return;
    }
    const previousRoll = allRolls.find(roll => roll.roll_id === rollId);
    const selectedPolarity = document.getElementById('roll-film-polarity').value === 'positive'
        ? 'positive'
        : 'negative';
    const polarityChanged = previousRoll?.film_polarity !== selectedPolarity;

    try {
        let updated = await invoke('update_roll_metadata', {
            rollId,
            date: document.getElementById('roll-date').value,
            format: document.getElementById('roll-format').value,
            filmStock,
            camera,
            notes: document.getElementById('roll-notes').value
        });
        if (polarityChanged) {
            updated = await invoke('set_roll_film_polarity', {
                rollId,
                polarity: selectedPolarity,
            });
            const refreshedFrames = await invoke('get_roll_filmstrip', { rollId });
            for (const frame of refreshedFrames || []) {
                upsertLibraryItem(frame);
                rememberItem(frame);
                if (frame.id === activeId) {
                    currentFilmPolarity = selectedPolarity;
                    currentInversionEnabled = Boolean(frame.inversion_enabled);
                    resetLocalDensityDefaults(selectedPolarity);
                    autoInvertAppliedActiveImage = selectedPolarity === 'positive'
                        || currentInversionEnabled;
                    activeFrameKeepsRollAnchorNegative = false;
                    updatePolarityUI();
                    updateDustModeAvailability();
                    if (!activeProxyIsFull) {
                        void ensureProxyDisplayed(frame.id, {
                            persistThumbnail: selectedPolarity === 'positive'
                                || currentInversionEnabled,
                        }).catch(() => {});
                    } else {
                        requestRender();
                    }
                }
            }
        }
        const index = allRolls.findIndex(roll => roll.roll_id === rollId);
        if (index >= 0) allRolls[index] = updated;
        rollPreviewCache.clear();
        if (camera) await invoke('add_user_camera', { camera }).catch(() => {});
        if (filmStock) await invoke('add_user_film', { film: filmStock }).catch(() => {});
        editingRollId = null;
        document.getElementById('roll-metadata-modal').classList.add('opacity-0', 'pointer-events-none');
        await updateFilterSidebar();
        await renderLibraryAndFilmstrip(true);
        showToast('Roll information updated', 'success');
    } catch (error) {
        showToast(`Could not update roll information: ${error}`, 'error');
    }
}

btnEditRoll.addEventListener('click', () => {
    openRollMetadataEditor(allRolls.find(roll => roll.roll_id === historyRollViewId));
});



// Export Modal Logic
let exportInProgress = false;
let exportProgressToast = null;
let exportOutputDirectory = '';
const EXPORT_SETTINGS_KEY = 'nexfilm-export-settings';
const EXPORT_FORMAT_LABELS = {
    jpeg: 'JPEG 8-bit',
    png: 'PNG 16-bit',
    tiff8: 'TIFF 8-bit',
    tiff16: 'TIFF 16-bit',
    tiff16_linear: 'TIFF 16-bit linear',
    dng_linear: 'DNG linear',
    dng: 'DNG camera RAW',
};

function readExportPreferences() {
    const defaults = {
        format: 'jpeg',
        colorSpace: 'srgb',
        quality: 92,
        resizeMode: 'original',
        longEdge: 2048,
        allowUpscale: false,
        sharpening: 'standard',
        namingPreset: 'roll_seq',
        customNamingTemplate: '{Roll}_{Seq}',
        namingTemplate: '{Roll}_{Seq}',
        conflictPolicy: 'unique',
        writeExif: false,
        outputDir: '',
        contactSheet: {
            format: 'jpeg',
            resolution: 4500,
            quality: 95,
            includeBorders: true,
        },
    };
    try {
        const saved = JSON.parse(localStorage.getItem(EXPORT_SETTINGS_KEY) || '{}');
        const naming = normalizeNamingPreferences(saved);
        return {
            ...defaults,
            ...(saved && typeof saved === 'object' ? saved : {}),
            ...naming,
        };
    } catch (_) {
        return defaults;
    }
}

function persistExportPreferences(settings) {
    try {
        localStorage.setItem(EXPORT_SETTINGS_KEY, JSON.stringify(settings));
    } catch (_) {
        // Export remains usable when storage is unavailable.
    }
}

function applyExportPreferences() {
    const saved = readExportPreferences();
    exportOutputDirectory = typeof saved.outputDir === 'string' ? saved.outputDir : '';
    if (saved.format === 'jpeg100') saved.format = 'jpeg';
    if (saved.format === 'tiff16_uncompressed') saved.format = 'tiff16';
    if (exportFormat.querySelector('option[value="' + saved.format + '"]')) exportFormat.value = saved.format;
    if (exportColorSpace.querySelector('option[value="' + saved.colorSpace + '"]')) exportColorSpace.value = saved.colorSpace;
    if (['none', 'low', 'standard', 'high'].includes(saved.sharpening)) exportSharpening.value = saved.sharpening;
    if (['original', 'long_edge'].includes(saved.resizeMode)) exportResizeMode.value = saved.resizeMode;
    if (Number.isInteger(Number(saved.longEdge))) exportLongEdge.value = String(saved.longEdge);
    exportQuality.value = String(Math.min(100, Math.max(40, Number(saved.quality) || 92)));
    exportUpscale.checked = Boolean(saved.allowUpscale);
    if (exportNamingPreset.querySelector('option[value="' + saved.namingPreset + '"]')) {
        exportNamingPreset.value = saved.namingPreset;
    }
    exportNaming.value = typeof saved.customNamingTemplate === 'string'
        ? saved.customNamingTemplate
        : '{Roll}_{Seq}';
    if (['unique', 'overwrite', 'skip'].includes(saved.conflictPolicy)) exportConflictPolicy.value = saved.conflictPolicy;
    exportWriteExif.checked = Boolean(saved.writeExif);
}

function currentExportIds() {
    if (exportModalOverrideIds !== null) {
        const seen = new Set();
        return exportModalOverrideIds.filter(id => {
            if (typeof id !== 'string' || !id || seen.has(id)) return false;
            seen.add(id);
            return true;
        });
    }
    const selectable = getSelectableIdsForCurrentView();
    const selected = new Set([...selectedLibraryIds].filter(id => selectable.has(id)));
    const ordered = allLibraryItems.filter(item => selected.has(item.id)).map(item => item.id);
    selected.forEach(id => {
        if (!ordered.includes(id)) ordered.push(id);
    });
    return ordered;
}

function pathStem(path) {
    const name = String(path || '').replace(/\\/g, '/').split('/').pop() || 'Image';
    return name.replace(/\.[^.]*$/, '') || 'Image';
}

function currentExportPreviewMetadata(ids) {
    const item = findKnownItem(ids[0]);
    const roll = item && typeof allRolls !== 'undefined'
        ? allRolls.find(value => value.roll_id === item.roll_id)
        : null;
    return {
        roll: roll && roll.roll_id,
        camera: roll && roll.camera,
        film: roll && roll.film_stock,
        date: roll && roll.date,
        original: item && pathStem(item.file_path),
        seq: '001',
    };
}

function exportFileExtension(format) {
    if (format === 'jpeg') return 'jpg';
    if (format === 'png') return 'png';
    if (format === 'dng' || format === 'dng_linear') return 'dng';
    return 'tiff';
}

function collectExportSettings() {
    const saved = readExportPreferences();
    const parseNumberInput = element => {
        const raw = String(element.value ?? '').trim();
        return raw ? Number(raw) : null;
    };
    const namingPreset = exportNamingPreset.value;
    const customNamingTemplate = exportNaming.value;
    return {
        format: exportFormat.value,
        colorSpace: exportColorSpace.value,
        quality: parseNumberInput(exportQuality),
        resizeMode: exportResizeMode.value,
        longEdge: parseNumberInput(exportLongEdge),
        allowUpscale: exportUpscale.checked,
        sharpening: exportSharpening.value,
        namingPreset,
        customNamingTemplate,
        namingTemplate: resolveNamingTemplate(namingPreset, customNamingTemplate),
        conflictPolicy: exportConflictPolicy.value,
        writeExif: exportWriteExif.checked,
        outputDir: exportOutputDirectory,
        contactSheet: saved.contactSheet,
    };
}

function updateExportDialogState() {
    const ids = currentExportIds();
    const settings = collectExportSettings();
    const isCustomNaming = settings.namingPreset === 'custom';
    const isJpeg = settings.format === 'jpeg';
    // A raw DNG is the untouched camera mosaic: the encoder, the display colour
    // space and the output sharpening cannot participate in it.
    const isRawDng = settings.format === 'dng';
    const isLinear = settings.format === 'tiff16_linear' || settings.format === 'dng_linear';
    const isOriginal = settings.resizeMode === 'original';
    // The raw DNG keeps the capture's own dimensions, so a saved long-edge
    // policy must not block an export it cannot affect.
    const validationError = validateExportSettings(
        isRawDng ? { ...settings, resizeMode: 'original' } : settings
    );
    exportSelectionCount.textContent = i18nText(ids.length === 1 ? 'export.frameCount.one' : 'export.frameCount.other', { count: ids.length });
    exportModalSubtitle.textContent = ids.length
        ? i18nText('export.reviewSettings')
        : i18nText('export.selectFrames');
    exportQuality.disabled = !isJpeg;
    exportQualityGroup.classList.toggle('is-disabled', !isJpeg);
    exportLongEdge.disabled = isOriginal || isRawDng;
    exportLongEdgeGroup.classList.toggle('is-disabled', isOriginal || isRawDng);
    exportResizeMode.disabled = isRawDng;
    exportResizeMode.closest('.export-field')?.classList.toggle('is-disabled', isRawDng);
    exportUpscale.disabled = isRawDng;
    exportUpscale.closest('.export-check-row')?.classList.toggle('is-disabled', isRawDng);
    exportSharpening.disabled = isRawDng;
    exportSharpening.closest('.export-field')?.classList.toggle('is-disabled', isRawDng);
    exportColorSpace.disabled = isRawDng;
    exportColorSpace.closest('.export-field')?.classList.toggle('is-disabled', isRawDng);
    exportCustomNaming.hidden = !isCustomNaming;
    exportNaming.disabled = !isCustomNaming;
    exportFormatNote.textContent = isRawDng
        ? i18nText('export.formatRawDngHint')
        : isLinear
            ? i18nText('export.formatLinearHint')
            : i18nText('export.formatEncodedHint');
    exportFormatNote.classList.toggle('is-accent', isRawDng || isLinear);
    exportQualityValue.textContent = settings.quality == null ? '' : String(settings.quality);
    const metadata = currentExportPreviewMetadata(ids);
    exportNamePreview.textContent = formatExportTemplate(settings.namingTemplate, metadata) + '.' + exportFileExtension(settings.format);
    exportOutputDir.value = exportOutputDirectory;
    const resizeDescription = isRawDng
        ? i18nText('export.rawDimensions')
        : settings.resizeMode === 'long_edge'
            ? `${settings.longEdge} px ${i18nText('export.longEdgeSuffix')}${settings.allowUpscale ? `, ${i18nText('export.enlargementAllowed')}` : ''}`
            : i18nText('export.originalShort');
    exportOutputSummary.textContent = (exportOutputDirectory || i18nText('export.chooseDestination'))
        + ' · ' + (EXPORT_FORMAT_LABELS[settings.format] || settings.format)
        + ' · ' + resizeDescription;
    btnConfirmExport.disabled = exportInProgress || ids.length === 0 || !exportOutputDirectory || Boolean(validationError);
    btnConfirmExport.title = validationError || (!exportOutputDirectory ? i18nText('export.chooseDestination') : '');
    return validationError;
}

function saveCurrentExportPreferences() {
    persistExportPreferences(collectExportSettings());
    updateExportDialogState();
}

applyExportPreferences();
[
    exportFormat, exportColorSpace, exportResizeMode, exportLongEdge,
    exportUpscale, exportSharpening, exportNamingPreset, exportConflictPolicy,
    exportWriteExif,
].forEach(element => element.addEventListener('change', saveCurrentExportPreferences));
exportNamingPreset.addEventListener('change', () => {
    if (exportNamingPreset.value === 'custom') exportNaming.focus();
});
exportNaming.addEventListener('input', saveCurrentExportPreferences);
exportQuality.addEventListener('input', () => {
    exportQualityValue.textContent = exportQuality.value;
    saveCurrentExportPreferences();
});

// Both the Roll batch and the export report progress in the same corner. They
// share one column so a running batch can never sit exactly on top of the
// export card and look like it is the export that stopped moving.
function progressCardStack() {
    let stack = document.getElementById('progress-card-stack');
    if (!stack) {
        stack = document.createElement('div');
        stack.id = 'progress-card-stack';
        stack.className = 'fixed bottom-6 right-6 z-[100] flex w-72 flex-col items-end gap-3';
        document.body.appendChild(stack);
    }
    return stack;
}

function pruneProgressCardStack() {
    const stack = document.getElementById('progress-card-stack');
    if (stack && stack.children.length === 0) stack.remove();
}

function showExportProgress(processed, total, file) {
    if (!exportProgressToast) {
        exportProgressToast = document.createElement('div');
        exportProgressToast.className = 'w-full border border-[#3A3A3C] bg-[#1C1C1E] p-4 shadow-2xl';
        exportProgressToast.innerHTML = `
            <div class="mb-3 flex items-center justify-between text-[11px] font-bold tracking-widest text-zinc-200">
        <span>${i18nText('export.exporting')}</span><span id="export-progress-text">0 / 0</span>
            </div>
            <div class="h-1.5 overflow-hidden bg-zinc-800"><div id="export-progress-bar" class="h-full bg-zinc-200" style="width:0%"></div></div>
            <div id="export-progress-file" class="mt-3 truncate text-[11px] text-zinc-400"></div>`;
        progressCardStack().appendChild(exportProgressToast);
    }
    const safeTotal = Math.max(1, total || 0);
    const percent = Math.min(100, Math.max(0, (processed / safeTotal) * 100));
    exportProgressToast.querySelector('#export-progress-text').textContent = `${processed} / ${total}`;
    exportProgressToast.querySelector('#export-progress-bar').style.width = `${percent}%`;
    // A frame takes seconds: name it, so the card shows work in progress even
    // while the counter has not moved yet.
    if (typeof file === 'string' && file) {
        exportProgressToast.querySelector('#export-progress-file').textContent = file;
    }
}

function clearExportProgress() {
    if (exportProgressToast) exportProgressToast.remove();
    exportProgressToast = null;
    pruneProgressCardStack();
}

listen('export_progress', (event) => {
    const { processed = 0, total = 0, file = '' } = event.payload || {};
    showExportProgress(processed, total, file);
});

let exportModalOverrideIds = null;

function openExportModal(explicitIds = null) {
    if (exportInProgress) {
        showToast('An export is already running. You can continue editing while it finishes.', 'error');
        return;
    }
    exportModalOverrideIds = Array.isArray(explicitIds) ? [...explicitIds] : null;
    updateExportDialogState();
    exportModal.classList.remove('opacity-0', 'pointer-events-none');
    exportModal.setAttribute('aria-hidden', 'false');
    setTimeout(() => exportModalContent.classList.remove('scale-95'), 10);
}

btnExportDialog.addEventListener('click', () => {
    openExportModal();
});

const closeExportModal = () => {
    exportModalOverrideIds = null;
    exportModalContent.classList.add('scale-95');
    exportModal.classList.add('opacity-0', 'pointer-events-none');
    exportModal.setAttribute('aria-hidden', 'true');
};
btnCloseExport.addEventListener('click', closeExportModal);
btnCancelExport.addEventListener('click', closeExportModal);
btnChooseExportDir.addEventListener('click', async () => {
    const selected = await invoke('select_export_dir').catch(error => {
        showToast('Could not choose an output folder: ' + error, 'error');
        return null;
    });
    if (selected) {
        exportOutputDirectory = selected;
        persistExportPreferences(collectExportSettings());
        updateExportDialogState();
    }
});

function summarizeExportFailure(error, limit = 260) {
    const text = diagnosticErrorText(error).replace(/\s+/g, ' ').trim();
    return text.length > limit ? `${text.slice(0, limit - 3)}...` : text;
}

function exportFailureDiagnostic(exportIds, errors, warnings, error = '') {
    const sections = [];
    if (errors.length) sections.push('Export errors:', ...errors.map(item => `- ${item}`));
    if (warnings.length) sections.push('Export warnings:', ...warnings.map(item => `- ${item}`));
    if (!sections.length && error) sections.push(diagnosticErrorText(error));
    const targetId = exportIds.length === 1 ? exportIds[0] : activeId;
    return {
        ...pipelineDiagnostic('export', sections.join('\n'), targetId),
        file: exportIds.length === 1
            ? diagnosticFileName(findKnownItem(exportIds[0])?.file_path)
            : `${exportIds.length} files`,
        fallbacks: warnings,
    };
}

btnConfirmExport.addEventListener('click', async () => {
    const validationError = updateExportDialogState();
    const exportIds = currentExportIds();
    if (validationError || exportIds.length === 0 || !exportOutputDirectory) {
        showToast(validationError || 'Choose an output folder and at least one frame.', 'error');
        return;
    }
    const settings = collectExportSettings();
    const outputDirectory = exportOutputDirectory;
    const invokeArgs = createExportInvokeArgs(exportIds, outputDirectory, settings);
    persistExportPreferences(settings);
    exportInProgress = true;
    btnConfirmExport.textContent = i18nText('export.exporting');
    btnConfirmExport.disabled = true;
    try {
        await flushPendingBackendSync();
        await flushDustCommitQueue();
        await geometrySyncChain.catch(() => {});
        if (activeProxyIsFull) captureActiveCanvasThumbnail();
        await flushPendingThumbnail();
        closeExportModal();
        showExportProgress(0, exportIds.length);
        const result = await invoke('batch_export_images', invokeArgs);
        const exported = Number(result && result.exported) || 0;
        const skipped = Number(result && result.skipped) || 0;
        const failed = Number(result && result.failed) || 0;
        const errors = Array.isArray(result && result.errors) ? result.errors : [];
        const warnings = Array.isArray(result && result.warnings) ? result.warnings : [];
        let message = i18nText('errors.exportSummary', {
            count: exported,
            path: result && result.outputDir ? result.outputDir : outputDirectory,
        });
        if (skipped) message += '\n' + i18nText('export.skippedSummary', { count: skipped });
        if (failed) {
            message += '\n' + i18nText('export.failedSummary', { count: failed });
            if (errors[0]) {
                message += '\n' + i18nText('export.failedFirstError', {
                    error: summarizeExportFailure(errors[0]),
                });
            }
        }
        if (warnings.length) {
            message += '\n' + i18nText('export.pipelineFallbackWarning', { count: warnings.length });
            console.warn('Export pipeline fallback:', ...warnings);
        }
        const diagnostic = (failed || warnings.length)
            ? exportFailureDiagnostic(exportIds, errors, warnings)
            : undefined;
        showToast(message, failed ? 'error' : (warnings.length ? 'warning' : 'success'), { diagnostic });
        if (failed && errors[0]) console.error('Export failure:', errors[0]);
    } catch (error) {
        const detail = diagnosticErrorText(error);
        showToast(i18nText('errors.exportBatch', { error: detail }), 'error', {
            diagnostic: exportFailureDiagnostic(exportIds, [], [], detail),
        });
    } finally {
        exportInProgress = false;
        clearExportProgress();
        btnConfirmExport.textContent = i18nText('actions.exportFrames');
        updateExportDialogState();
        if (exportModal.getAttribute('aria-hidden') === 'false') btnConfirmExport.disabled = false;
    }
});

document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && exportModal.getAttribute('aria-hidden') === 'false' && !exportInProgress) {
        closeExportModal();
    }
});

// MASTER SLIDERS SETUP
let lastMasterDmin = 0;
let lastMasterDmax = 0;

sliders.masterDmin.el.addEventListener('input', (e) => {
    const current = parseFloat(e.target.value);
    currentDMinOffset = current;
    lastMasterDmin = current;
    sliders.masterDmin.val.textContent = formatSliderValue('masterDmin', current);
    updateDMinMaxDisplay(); requestRender();
});
sliders.masterDmax.el.addEventListener('input', (e) => {
    const current = parseFloat(e.target.value);
    currentDMaxOffset = current;
    lastMasterDmax = current;
    sliders.masterDmax.val.textContent = formatSliderValue('masterDmax', current);
    updateDMinMaxDisplay(); requestRender();
});

for (const key in sliders) updateSliderTrack(sliders[key].el);

// ==========================================
// CROP MODE INTERACTION
// ==========================================
// Crop and film-area editing both lay the *whole* oriented frame on the canvas.
// Their overlays are stored in that same oriented space, so a crop box or a
// film-area quad can be drawn at the coordinates it is stored with. Only the
// finished view narrows the canvas down to the crop itself.
const CROP_STAGE_FIT_SCALE = 0.84;

function fullFrameEditView() {
    return isCropMode || isCalibrationMode;
}

function getPreviewViewportSize() {
    const parent = previewViewport || canvasWrapper.parentElement;
    if (!parent) return { width: 1, height: 1 };
    const parentStyle = getComputedStyle(parent);
    const horizontalPadding = (parseFloat(parentStyle.paddingLeft) || 0)
        + (parseFloat(parentStyle.paddingRight) || 0);
    const verticalPadding = (parseFloat(parentStyle.paddingTop) || 0)
        + (parseFloat(parentStyle.paddingBottom) || 0);
    return {
        width: Math.max(1, parent.clientWidth - horizontalPadding),
        height: Math.max(1, parent.clientHeight - verticalPadding),
    };
}

function currentDisplayFrame(
    width = currentImageWidth,
    height = currentImageHeight,
    viewport = getPreviewViewportSize()
) {
    if (isCropMode) {
        return NexFilmGeometry.getCropStageFrame(
            width,
            height,
            viewport.width,
            viewport.height,
            current_geom,
            CROP_STAGE_FIT_SCALE
        ).frame;
    }
    return NexFilmGeometry.getDisplayFrame(current_geom, fullFrameEditView());
}

function updateCanvasTransform(w, h) {
    if (w) currentImageWidth = w;
    if (h) currentImageHeight = h;
    const cw = currentImageWidth;
    const ch = currentImageHeight;
    const orientedSize = NexFilmGeometry.getOrientedDimensions(cw, ch, current_geom);
    const viewport = getPreviewViewportSize();
    const displayFrame = currentDisplayFrame(cw, ch, viewport);

    canvasWrapper.style.overflow = 'hidden';
    previewCanvas.style.position = 'absolute';
    previewCanvas.style.objectFit = 'fill'; 

    const availableW = viewport.width;
    const availableH = viewport.height;
    let targetW, targetH;
    if (isCropMode) {
        // Keep the crop stage locked to the viewport so rotating only turns
        // the picture behind a steady crop box without reshaping outer margins.
        targetW = availableW;
        targetH = availableH;
    } else {
        let aspect = (orientedSize.width * displayFrame.width)
            / (orientedSize.height * displayFrame.height);
        if (isNaN(aspect) || aspect === 0) aspect = 1;

        if (availableW / availableH > aspect) {
            targetH = availableH;
            targetW = targetH * aspect;
        } else {
            targetW = availableW;
            targetH = targetW / aspect;
        }
    }
    
    const nextCssW = `${targetW}px`;
    const nextCssH = `${targetH}px`;
    if (canvasWrapper.style.width !== nextCssW) canvasWrapper.style.width = nextCssW;
    if (canvasWrapper.style.height !== nextCssH) canvasWrapper.style.height = nextCssH;
    canvasWrapper.style.transformOrigin = '50% 50%';
    dummyPusher.style.display = 'none';
    canvasWrapper.style.transform = getCanvasCompositeTransform({ zoom: zoomLevel, panX, panY });
    syncVisibleThumbnailPlaceholderGeometry(targetW, targetH);

    previewCanvas.style.width = '100%';
    previewCanvas.style.height = '100%';
    previewCanvas.style.left = '0';
    previewCanvas.style.top = '0';
    if (dustOverlay) {
        dustOverlay.style.width = '100%';
        dustOverlay.style.height = '100%';
        drawDustOverlay();
    }

    if (isCropMode) {
        cropOverlay.classList.remove('hidden');
        updateCropOverlay();
    } else {
        cropOverlay.classList.add('hidden');
    }
    // The film-area quad is stored in the oriented frame, so it has to be laid
    // out again whenever that frame's size changes.
    if (isCalibrationMode) updateCalibrationPolygon();
    notePreviewSamplingInteraction();
}

function updateZoomHud({ transient = false } = {}) {
    if (!zoomHud || !zoomHudValue) return;

    if (zoomHudHideTimer !== null) {
        window.clearTimeout(zoomHudHideTimer);
        zoomHudHideTimer = null;
    }

    if (!activeId) {
        zoomHud.classList.add('hidden');
        zoomHud.classList.remove('is-visible');
        return;
    }

    zoomHudValue.textContent = formatZoomPercent(zoomLevel);
    zoomHud.classList.remove('hidden');
    zoomHud.classList.add('is-visible');

    if (transient && Math.abs(zoomLevel - 1) < 0.005) {
        zoomHudHideTimer = window.setTimeout(() => {
            zoomHud.classList.remove('is-visible');
            zoomHudHideTimer = null;
        }, 1400);
    }
}

function setCropMode(enabled) {
    isCropMode = !!enabled;
    if (isCropMode) {
        setDustMode(false);
        // The crop box and the film-area quad are both drawn in the oriented
        // frame, so only one editing overlay is active at a time.
        if (isCalibrationMode) exitCalibrationMode();
        setPerspectiveMode(false);
        updateCropRotationUI();
        btnCropMode.classList.add('active');
        cropPanel.classList.remove('hidden');
        cropPanel.setAttribute('aria-hidden', 'false');
        cropOverlay.classList.remove('hidden');
        cropBox.classList.remove('hidden');
        cropMask.classList.remove('hidden');
        cropEdges.classList.remove('hidden');
        cropHandles.classList.remove('hidden');
        updateCropOverlay();
    } else {
        btnCropMode.classList.remove('active');
        cropPanel.classList.add('hidden');
        cropPanel.setAttribute('aria-hidden', 'true');
        cropOverlay.classList.add('hidden');
    }
    updateCanvasTransform();
    requestRender();
}

btnCropMode.addEventListener('click', () => setCropMode(!isCropMode));
btnCloseCrop.addEventListener('click', () => setCropMode(false));

const FINE_ROTATION_PRECISION = 0.01;
const FINE_ROTATION_KEY_STEP = 0.1;
const FINE_ROTATION_SHIFT_MULTIPLIER = 0.1;
let activeFineRotationDrag = null;
let cropRotationInputUndoPushed = false;

function currentFineRotationAngle() {
    return roundRotationDegrees(NexFilmGeometry.getVisualRotationAngle(current_geom));
}

function updateCropRotationUI() {
    const degrees = currentFineRotationAngle();
    if (document.activeElement !== cropRotationInput) {
        cropRotationInput.value = String(degrees);
    }
    cropRotationRange.value = String(degrees);
    updateSliderTrack(cropRotationRange);
}

// The oriented frame is normalised by the rotated bounding box, which grows with
// the fine angle. Leaving the crop, the film area, or a sprocket sample untouched
// across an angle change would slide and rescale them over the picture, which is
// what makes a crop box and the image look detached. Re-place them through the
// picture's own frame so only the angle changes.
function applyGeometryAngle(nextVisualAngle) {
    const width = Math.max(1, currentImageWidth);
    const height = Math.max(1, currentImageHeight);
    const visualAngle = Math.max(
        -45,
        Math.min(45, roundRotationDegrees(Number(nextVisualAngle) || 0))
    );
    const angle = NexFilmGeometry.getStoredRotationAngle(visualAngle, current_geom);
    const from = { ...current_geom };
    const to = { ...current_geom, angle };
    if (Math.abs((Number(from.angle) || 0) - angle) > 1e-9) {
        current_geom.crop_rect = clampCropRect(
            NexFilmGeometry.anchorRectForAngleChange(current_geom.crop_rect, width, height, from, to)
        );
        if (current_geom.calibration_points) {
            current_geom.calibration_points = NexFilmGeometry.anchorQuadForAngleChange(
                current_geom.calibration_points,
                width,
                height,
                from,
                to
            );
        }
        if (isCalibrationMode) {
            calibrationPoints = NexFilmGeometry.anchorQuadForAngleChange(
                calibrationPoints,
                width,
                height,
                from,
                to
            );
        }
        if (currentSprocketUV[0] >= 0 && currentSprocketUV[1] >= 0) {
            currentSprocketUV = new Float32Array(
                NexFilmGeometry.anchorPointForAngleChange(currentSprocketUV, width, height, from, to)
            );
        }
    }
    current_geom.angle = angle;
}

function applyFineRotationAngle(nextAngle) {
    if (!activeId) return;
    const min = Number(cropRotationRange.min ?? -45);
    const max = Number(cropRotationRange.max ?? 45);
    const angle = clampRangeValue(nextAngle, min, max, FINE_ROTATION_PRECISION);
    applyGeometryAngle(angle);
    refitCropToActiveAspect();
    constrainPerspectiveScale();
    updatePerspectiveUI();
    updateCanvasTransform();
    requestRender();
}

function finishFineRotationDrag(syncGeometry = false) {
    const drag = activeFineRotationDrag;
    if (!drag) return;
    activeFineRotationDrag = null;
    sliderDragActive = false;
    histogramReadbackReady = false;
    requestRender();
    if (syncGeometry && drag.changed) {
        sendGeometrySync();
    }
}

function attachFineRotationRangeDrag(rangeEl, onAngleChange) {
    if (!rangeEl) return;
    rangeEl.addEventListener('pointerdown', event => {
        if (event.button !== 0 || rangeEl.disabled) return;
        // Suppress WebView2 native 1:1 thumb tracking on every drag so holding
        // or releasing Shift at any point scales slider thumb travel cleanly.
        event.preventDefault();
        rangeEl.focus({ preventScroll: true });
        sliderDragActive = true;
        if (event.detail <= 1) pushUndoState();

        const rect = rangeEl.getBoundingClientRect();
        const seek = seekPrecisionRangeValue({
            clientX: event.clientX,
            rectLeft: rect.left,
            rectWidth: rect.width || 200,
            min: Number(rangeEl.min),
            max: Number(rangeEl.max),
            step: FINE_ROTATION_PRECISION,
            currentValue: currentFineRotationAngle(),
            shiftKey: event.shiftKey,
        });

        activeFineRotationDrag = {
            rangeEl,
            pointerId: event.pointerId,
            lastX: event.clientX,
            rawValue: seek.value,
            lastAppliedValue: seek.value,
            changed: seek.jumped,
            onAngleChange,
        };

        if (seek.jumped) {
            rangeEl.value = String(seek.value);
            updateSliderTrack(rangeEl);
            onAngleChange(seek.value);
        }
    });

    rangeEl.addEventListener('keydown', event => {
        if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
        event.preventDefault();
        if (rangeEl.disabled) return;
        if (!event.repeat) pushUndoState();
        const direction = (event.key === 'ArrowLeft' || event.key === 'ArrowDown') ? -1 : 1;
        const step = event.shiftKey ? FINE_ROTATION_PRECISION : FINE_ROTATION_KEY_STEP;
        const next = clampRangeValue(
            currentFineRotationAngle() + direction * step,
            rangeEl.min,
            rangeEl.max,
            FINE_ROTATION_PRECISION
        );
        rangeEl.value = String(next);
        updateSliderTrack(rangeEl);
        onAngleChange(next);
        sendGeometrySync();
    });
}

window.addEventListener('pointermove', event => {
    const drag = activeFineRotationDrag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const deltaX = event.clientX - drag.lastX;
    drag.lastX = event.clientX;
    if (deltaX === 0) return;

    const rect = drag.rangeEl.getBoundingClientRect();
    const stepped = advancePrecisionRangeDrag({
        rawValue: drag.rawValue,
        deltaX,
        rangeWidth: rect.width || 200,
        min: Number(drag.rangeEl.min),
        max: Number(drag.rangeEl.max),
        shiftKey: event.shiftKey,
        fineMultiplier: FINE_ROTATION_SHIFT_MULTIPLIER,
        step: FINE_ROTATION_PRECISION,
    });
    drag.rawValue = stepped.rawValue;
    event.preventDefault();
    if (stepped.value !== drag.lastAppliedValue) {
        drag.lastAppliedValue = stepped.value;
        drag.changed = true;
        drag.rangeEl.value = String(stepped.value);
        updateSliderTrack(drag.rangeEl);
        drag.onAngleChange(stepped.value);
    }
});
window.addEventListener('pointerup', event => {
    if (!activeFineRotationDrag || activeFineRotationDrag.pointerId !== event.pointerId) return;
    finishFineRotationDrag(true);
});
window.addEventListener('pointercancel', event => {
    if (!activeFineRotationDrag || activeFineRotationDrag.pointerId !== event.pointerId) return;
    finishFineRotationDrag(true);
});
window.addEventListener('blur', () => {
    finishFineRotationDrag(true);
});

attachFineRotationRangeDrag(cropRotationRange, applyFineRotationAngle);
cropRotationRange.addEventListener('input', event => {
    applyFineRotationAngle(event.target.value);
});
cropRotationRange.addEventListener('change', sendGeometrySync);

cropRotationInput.addEventListener('focus', () => {
    cropRotationInputUndoPushed = false;
});
cropRotationInput.addEventListener('input', event => {
    if (event.target.value === '') return;
    const parsed = Number(event.target.value);
    if (!Number.isFinite(parsed)) return;
    if (!cropRotationInputUndoPushed) {
        pushUndoState();
        cropRotationInputUndoPushed = true;
    }
    applyFineRotationAngle(parsed);
});
cropRotationInput.addEventListener('change', event => {
    if (event.target.value === '' || !Number.isFinite(Number(event.target.value))) {
        updateCropRotationUI();
        return;
    }
    if (!cropRotationInputUndoPushed) {
        pushUndoState();
        cropRotationInputUndoPushed = true;
    }
    const next = clampRangeValue(
        event.target.value,
        cropRotationInput.min,
        cropRotationInput.max,
        cropRotationInput.step
    );
    event.target.value = String(next);
    applyFineRotationAngle(next);
    sendGeometrySync();
});
cropRotationInput.addEventListener('blur', () => {
    cropRotationInputUndoPushed = false;
    updateCropRotationUI();
});
cropRotationInput.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
        event.preventDefault();
        cropRotationInput.blur();
    } else if (event.key === 'Escape') {
        event.preventDefault();
        cropRotationInput.value = String(currentFineRotationAngle());
        cropRotationInput.blur();
    }
});

function activeNormalizedCropAspect() {
    const orientedSize = NexFilmGeometry.getOrientedDimensions(
        currentImageWidth,
        currentImageHeight,
        current_geom
    );
    const naturalSize = NexFilmGeometry.getOrientedDimensions(
        currentImageWidth,
        currentImageHeight,
        { ...current_geom, angle: 0 }
    );
    return getNormalizedCropAspect(
        cropAspectPreset.value,
        orientedSize.width,
        orientedSize.height,
        naturalSize.width,
        naturalSize.height
    );
}

function refitCropToActiveAspect() {
    const aspect = activeNormalizedCropAspect();
    if (!(aspect > 0)) return;
    current_geom.crop_rect = clampCropRect(
        fitCropRectToAspect(current_geom.crop_rect, aspect, MIN_CROP_SIZE)
    );
}

cropAspectPreset.addEventListener('change', () => {
    if (!activeId) return;
    pushUndoState();
    refitCropToActiveAspect();
    updateCropOverlay();
    sendGeometrySync();
});

function formatPerspectiveValue(key, value) {
    if (key === 'angle') return `${value.toFixed(2)}°`;
    if (key === 'perspective_scale') return `${Math.round(value * 100)}%`;
    return `${Math.round(value)}`;
}

function updateLensDistortionUI() {
    const value = Math.max(-100, Math.min(100, Number(current_geom.lens_distortion) || 0));
    Object.values(lensDistortionControls).forEach(control => {
        const amount = control.sign < 0 ? Math.max(0, -value) : Math.max(0, value);
        control.el.value = String(amount);
        control.val.textContent = String(Math.round(amount));
        updateSliderTrack(control.el);
    });
}

function updatePerspectiveUI() {
    current_geom = NexFilmGeometry.normalizeGeometryState(current_geom);
    Object.entries(perspectiveControls).forEach(([key, control]) => {
        const value = key === 'angle'
            ? NexFilmGeometry.getVisualRotationAngle(current_geom)
            : current_geom[key];
        control.el.value = key === 'perspective_scale' ? String(value * 100) : String(value);
        control.val.textContent = formatPerspectiveValue(key, value);
        updateSliderTrack(control.el);
    });
    perspectiveConstrain.checked = current_geom.constrain_crop;
    updateLensDistortionUI();
    updateCropRotationUI();
}

function setPerspectiveMode(enabled) {
    isPerspectiveMode = !!enabled;
    if (isPerspectiveMode) setDustMode(false);
    btnPerspectiveMode.classList.toggle('active', isPerspectiveMode);
    perspectivePanel.classList.toggle('hidden', !isPerspectiveMode);
    perspectivePanel.setAttribute('aria-hidden', String(!isPerspectiveMode));
    perspectiveOverlay.classList.toggle('hidden', !isPerspectiveMode);
    if (isPerspectiveMode) {
        if (isCalibrationMode) exitCalibrationMode();
        isCropMode = false;
        btnCropMode.classList.remove('active');
        cropPanel.classList.add('hidden');
        cropPanel.setAttribute('aria-hidden', 'true');
        cropOverlay.classList.add('hidden');
        updatePerspectiveUI();
    }
    updateCanvasTransform();
    requestRender();
}

btnPerspectiveMode.addEventListener('click', () => setPerspectiveMode(!isPerspectiveMode));
btnClosePerspective.addEventListener('click', () => setPerspectiveMode(false));

function constrainPerspectiveScale() {
    if (!current_geom.constrain_crop) return;
    const minimumScale = NexFilmGeometry.getConstrainedPerspectiveScale({
        ...current_geom,
        perspective_scale: 1,
    });
    current_geom.perspective_scale = Math.max(current_geom.perspective_scale, minimumScale);
}

Object.entries(perspectiveControls).forEach(([key, control]) => {
    if (key === 'angle') {
        attachFineRotationRangeDrag(control.el, applyFineRotationAngle);
    } else {
        control.el.addEventListener('pointerdown', event => {
            if (event.detail <= 1) pushUndoState();
        });
    }
    control.el.addEventListener('input', event => {
        const rawValue = Number.parseFloat(event.target.value);
        if (key === 'angle') {
            // Straighten uses the same fine angle as the crop panel's rotation
            // slider, so it keeps the crop, aspect lock, and film area anchored too.
            applyFineRotationAngle(rawValue);
            return;
        }
        current_geom[key] = key === 'perspective_scale' ? rawValue / 100 : rawValue;
        constrainPerspectiveScale();
        updatePerspectiveUI();
        updateCanvasTransform();
        requestRender();
    });
    control.el.addEventListener('change', sendGeometrySync);
});

Object.values(lensDistortionControls).forEach(control => {
    control.el.addEventListener('pointerdown', event => {
        if (event.detail <= 1) pushUndoState();
    });
    control.el.addEventListener('input', event => {
        current_geom.lens_distortion = control.sign * Number.parseFloat(event.target.value);
        constrainPerspectiveScale();
        updatePerspectiveUI();
        updateCanvasTransform();
        requestRender();
    });
    control.el.addEventListener('change', sendGeometrySync);
});

perspectiveConstrain.addEventListener('change', () => {
    pushUndoState();
    current_geom.constrain_crop = perspectiveConstrain.checked;
    constrainPerspectiveScale();
    updatePerspectiveUI();
    sendGeometrySync();
});

btnResetPerspective.addEventListener('click', () => {
    if (!activeId) return;
    pushUndoState();
    if (Math.abs(Number(current_geom.angle) || 0) > 1e-9) {
        applyGeometryAngle(0);
    }
    Object.assign(current_geom, {
        angle: 0,
        perspective_vertical: 0,
        perspective_horizontal: 0,
        perspective_aspect: 0,
        lens_distortion: 0,
        perspective_scale: 1,
        constrain_crop: false,
    });
    updatePerspectiveUI();
    updateCanvasTransform();
    requestRender();
    sendGeometrySync();
});


function updateSpatialSamples(transform, draftTransform = null) {
    if (current_geom.calibration_points && transform.calibrationPoints) {
        current_geom.calibration_points = cloneCalibrationPoints(transform.calibrationPoints);
    }
    if (isCalibrationMode && draftTransform?.calibrationPoints) {
        calibrationPoints = cloneCalibrationPoints(draftTransform.calibrationPoints);
    }
    if (currentSprocketUV[0] >= 0 && currentSprocketUV[1] >= 0) {
        currentSprocketUV = new Float32Array(transform.transformPoint(currentSprocketUV));
    }
}

let geomSyncId = 0;
let geometrySyncChain = Promise.resolve();
let geometrySyncPending = 0;

function persistGeometryQueued(id, geom, generation = developOperationRevision) {
    const snapshot = JSON.parse(JSON.stringify(geom));
    geometrySyncPending += 1;
    const write = geometrySyncChain
        .catch(() => {})
        .then(() => invoke('update_geometry', { id, geom: snapshot, generation }))
        .finally(() => {
            geometrySyncPending = Math.max(0, geometrySyncPending - 1);
        });
    geometrySyncChain = write;
    return write;
}

function sendGeometrySync() {
    if (!activeId) return;
    const targetId = activeId;
    const generation = developOperationRevision;
    const geomSnapshot = JSON.parse(JSON.stringify(current_geom));
    const paramsSnapshot = saveCurrentState();
    geomSyncId++;
    const currentSyncId = geomSyncId;
    
    updateCanvasTransform();
    requestRender();
    
    // Geometry writes must be serialized. Parallel IPC calls can commit out
    // of order in SQLite, which makes a flip visibly snap back when an older
    // request finishes after the newer one.
    void persistGeometryQueued(targetId, geomSnapshot, generation)
        .then(() => updateBackendParams(targetId, paramsSnapshot, generation))
        .then(() => {
            if (geomSyncId !== currentSyncId || targetId !== activeId) return;
            // Geometry is a GPU display transform; the canonical proxy does
            // not need to be decoded or uploaded again for a flip/rotation.
            requestRender();
            requestThumbnailSync();
        })
        .catch(error => {
            if (String(error).includes('STALE_DEVELOPMENT_OPERATION')) return;
            console.error("Failed to save geometry", error);
            showToast("Could not save geometry: " + error, "error");
        });
}

function applyQuarterTurn(action) {
    if (!activeId) return;
    const turn = getQuarterTurnAction(action);
    if (!turn) return;
    pushUndoState();
    const transformed = NexFilmGeometry.transformGeometryForQuarterTurn(
        current_geom,
        turn.clockwise
    );
    const draftTransformed = isCalibrationMode
        ? NexFilmGeometry.transformGeometryForQuarterTurn({
            crop_rect: current_geom.crop_rect,
            calibration_points: cloneCalibrationPoints(),
        }, turn.clockwise)
        : null;
    current_geom.rotate_90_count += turn.turnDelta * NexFilmGeometry.getMirrorParity(current_geom);
    current_geom.crop_rect = transformed.cropRect;
    updateSpatialSamples(transformed, draftTransformed);
    refitCropToActiveAspect();
    updatePerspectiveUI();
    keepPlaceholderResponsiveToGeometry();
    sendGeometrySync();
}

btnRotateLeft.addEventListener('click', () => applyQuarterTurn('left'));
btnRotateRight.addEventListener('click', () => applyQuarterTurn('right'));

btnFlipH.addEventListener('click', () => {
    if (!activeId) return; pushUndoState();
    const transformed = NexFilmGeometry.transformGeometryForFlip(current_geom, true, false);
    const draftTransformed = isCalibrationMode
        ? NexFilmGeometry.transformGeometryForFlip({
            crop_rect: current_geom.crop_rect,
            calibration_points: cloneCalibrationPoints(),
        }, true, false)
        : null;
    current_geom.flip_h = !current_geom.flip_h;
    current_geom.crop_rect = transformed.cropRect;
    updateSpatialSamples(transformed, draftTransformed);
    updatePerspectiveUI();
    keepPlaceholderResponsiveToGeometry();
    sendGeometrySync();
});

btnFlipV.addEventListener('click', () => {
    if (!activeId) return; pushUndoState();
    const transformed = NexFilmGeometry.transformGeometryForFlip(current_geom, false, true);
    const draftTransformed = isCalibrationMode
        ? NexFilmGeometry.transformGeometryForFlip({
            crop_rect: current_geom.crop_rect,
            calibration_points: cloneCalibrationPoints(),
        }, false, true)
        : null;
    current_geom.flip_v = !current_geom.flip_v;
    current_geom.crop_rect = transformed.cropRect;
    updateSpatialSamples(transformed, draftTransformed);
    updatePerspectiveUI();
    keepPlaceholderResponsiveToGeometry();
    sendGeometrySync();
});

function syncNegativeUnmixFromReport(reportOrState) {
    const report = reportOrState?.processing_report ?? reportOrState;
    const matrix = report?.negative_unmix_matrix;
    const validMatrix = matrix != null
        && typeof matrix.length === 'number'
        && matrix.length === 9
        && [0, 1, 2, 3, 4, 5, 6, 7, 8].every(index => Number.isFinite(matrix[index]))
        && Math.abs(matrix[0] - 1) <= 1e-3
        && Math.abs(matrix[4] - 1) <= 1e-3
        && Math.abs(matrix[8] - 1) <= 1e-3
        && Math.abs(matrix[1]) <= 1e-4
        && Math.abs(matrix[2]) <= 1e-4
        && Math.abs(matrix[5]) <= 1e-4
        && matrix[3] >= 0 && matrix[3] <= 0.35
        && matrix[6] >= 0 && matrix[6] <= 0.40
        && matrix[7] >= 0 && matrix[7] <= 0.20;
    if (validMatrix) {
        currentNegativeUnmix = new Float32Array([
            matrix[0], matrix[3], matrix[6],
            matrix[1], matrix[4], matrix[7],
            matrix[2], matrix[5], matrix[8],
        ]);
        currentHasNegativeUnmix = true;
        const gamma = report?.negative_unmix_gamma;
        if (gamma != null
            && typeof gamma.length === 'number'
            && gamma.length === 3
            && [0, 1, 2].every(index =>
                Number.isFinite(gamma[index])
                && gamma[index] >= 0.50
                && gamma[index] <= 1.75
            )) {
            currentUnmixMidtoneGamma = new Float32Array([
                gamma[0], gamma[1], gamma[2],
            ]);
        } else {
            currentUnmixMidtoneGamma = IDENTITY_VEC3;
        }
        return;
    }
    currentNegativeUnmix = IDENTITY_MAT3;
    currentHasNegativeUnmix = false;
    currentUnmixMidtoneGamma = IDENTITY_VEC3;
}

async function doAutoColor(targetId = activeId, generation = developOperationRevision) {
    if (!targetId || targetId !== activeId || !gl) return false;
    // The backend selects the capture representation from the versioned
    // contract: legacy u16, Smart Auto ProPhoto Estimate, or masked Measured input.
    const limits = await invoke('analyze_proxy_density_limits', {
        id: targetId,
        positiveOptimize: false,
    });
    if (targetId !== activeId || generation !== developOperationRevision) return false;
    if (limits.pipeline_state) {
        syncNegativeUnmixFromReport(limits.pipeline_state.processing_report);
        currentPipelineState = limits.pipeline_state;
        currentPipelineContract = currentPipelineState.contract || 'legacy_v1';
        const cached = imageStates.get(targetId);
        if (cached) cached.pipeline_state = JSON.parse(JSON.stringify(currentPipelineState));
        updatePipelineStatus();
        showPipelineWarnings(currentPipelineState, targetId);
    }
    const batchState = {
        dmin: limits.d_min,
        dmax: limits.d_max,
    };

    currentDMin = batchState.dmin;
    currentDMax = batchState.dmax;
    // The analysis response carries the base it actually persisted. Commit it
    // here instead of waiting for the proxy reload: otherwise the canvas keeps
    // the previous header's base while the stored state moves on, and the
    // post-invert look silently differs from any later reopen.
    if (Array.isArray(limits.base_density) && limits.base_density.length >= 3) {
        currentBaseDensity = limits.base_density.slice(0, 3).map(value => Number(value) || 0);
        currentBaseColor = baseColorFromDensity(currentBaseDensity);
    }
    updateDMinMaxDisplay();

    const hasCustomPrinterLights =
        Math.abs(parseFloat(sliders.expr.el.value) || 0) > 0.0001 ||
        Math.abs(parseFloat(sliders.expg.el.value) || 0) > 0.0001 ||
        Math.abs(parseFloat(sliders.expb.el.value) || 0) > 0.0001;

    if (!hasCustomPrinterLights) {
        sliders.expr.el.value = 0; sliders.expr.val.textContent = "0.000";
        sliders.expg.el.value = 0; sliders.expg.val.textContent = "0.000";
        sliders.expb.el.value = 0; sliders.expb.val.textContent = "0.000";
        updateSliderTrack(sliders.expr.el);
        updateSliderTrack(sliders.expg.el);
        updateSliderTrack(sliders.expb.el);
    }

    await updateBackendParams(targetId, saveCurrentState(), generation);
    if (targetId !== activeId || generation !== developOperationRevision) return false;
    histogramReadbackReady = false;
    renderWebGL();
    return true;
}

const proxyPreparePromises = new Map();
const proxyDisplayPromises = new Map();
const proxyPrewarmQueue = [];
const proxyPrewarmQueued = new Set();
let proxyPrewarmRunning = false;
let previewResolutionTimer = null;
let previewResolutionInFlight = null;
let previewResolutionTarget = 0;
const previewResolutionAttempts = new Map();

function preparedProxyLongEdge(result) {
    return Number(result?.long_edge ?? result) || 0;
}

function applyPreparedProxyResult(id, result) {
    const pipelineState = result?.pipeline_state;
    if (!pipelineState) return;
    const cached = imageStates.get(id);
    if (cached) cached.pipeline_state = pipelineState;
    // Background prewarm must refresh its cache entry without replacing the
    // state of the frame the user is actually looking at.
    if (id !== activeId) return;
    currentPipelineState = pipelineState;
    currentPipelineContract = pipelineState.contract || currentPipelineContract || 'legacy_v1';
    updatePipelineStatus();
    showPipelineWarnings(currentPipelineState, id);
}

function ensureProxyPrepared(id, targetLongEdge = null) {
    const existing = proxyPreparePromises.get(id);
    const requestedTarget = Number.isFinite(Number(targetLongEdge))
        ? Math.round(Number(targetLongEdge))
        : PREVIEW_PROXY_BASE_LONG_EDGE;
    if (existing) {
        if (requestedTarget <= existing.targetLongEdge) return existing.promise;
        return existing.promise.then(() => ensureProxyPrepared(id, requestedTarget));
    }
    const entry = { targetLongEdge: requestedTarget, promise: null };
    const promise = invoke('prepare_proxy', { id, targetLongEdge: requestedTarget })
        .then(result => {
            applyPreparedProxyResult(id, result);
            return preparedProxyLongEdge(result);
        })
        .finally(() => {
            if (proxyPreparePromises.get(id) === entry) {
                proxyPreparePromises.delete(id);
            }
        });
    entry.promise = promise;
    proxyPreparePromises.set(id, entry);
    return promise;
}

function activePreviewProxyTarget() {
    if (!activeId || !activeProxyIsFull || proxyWidth <= 0 || proxyHeight <= 0) return null;
    const canvasRect = previewCanvas.getBoundingClientRect();
    const wrapperRect = canvasWrapper.getBoundingClientRect();
    const display = canvasRect.width > 0 && canvasRect.height > 0 ? canvasRect : wrapperRect;
    const sourcePass = currentPreviewSourcePass();
    return getPreviewProxyTarget({
        displayWidth: display.width,
        displayHeight: display.height,
        renderedWidth: sourcePass.sourcePassWidth,
        renderedHeight: sourcePass.sourcePassHeight,
        sourceLongEdge: Math.max(proxyWidth, proxyHeight),
        currentLongEdge: Math.max(proxyWidth, proxyHeight),
        attemptedLongEdge: previewResolutionAttempts.get(activeId) || 0,
        pixelRatio: Math.min(2, window.devicePixelRatio || 1),
        baseLongEdge: Math.min(PREVIEW_PROXY_BASE_LONG_EDGE, maximumPreviewProxyLongEdge()),
        maxLongEdge: maximumPreviewProxyLongEdge(),
        tiers: [4096, 6144, 8192],
    });
}

function maximumPreviewProxyLongEdge() {
    const gpuLimit = Number(gl?.getParameter(gl.MAX_TEXTURE_SIZE)) || PREVIEW_PROXY_MAX_LONG_EDGE;
    return Math.max(1, Math.min(PREVIEW_PROXY_MAX_LONG_EDGE, gpuLimit));
}

function schedulePreviewResolutionRefresh(delay = 350) {
    const target = activePreviewProxyTarget();
    if (target) previewResolutionTarget = Math.max(previewResolutionTarget, target);
    if (previewResolutionTarget <= 0) return;
    if (previewResolutionTimer !== null) clearTimeout(previewResolutionTimer);
    previewResolutionTimer = setTimeout(() => {
        previewResolutionTimer = null;
        if (dustPainting || dustCommitInFlight || pendingDustCommit) {
            schedulePreviewResolutionRefresh(600);
            return;
        }
        void refreshActivePreviewResolution();
    }, delay);
}

async function refreshActivePreviewResolution() {
    if (previewResolutionInFlight || !activeId) return;
    const targetId = activeId;
    const token = currentImageRequestToken;
    const targetLongEdge = previewResolutionTarget || activePreviewProxyTarget();
    previewResolutionTarget = 0;
    if (!targetLongEdge) return;
    if (dustPainting || dustCommitInFlight || pendingDustCommit) {
        previewResolutionTarget = targetLongEdge;
        schedulePreviewResolutionRefresh(600);
        return;
    }

    let upgraded = false;
    let interrupted = false;
    previewResolutionInFlight = (async () => {
        try {
            const preparedLongEdge = Number(await ensureProxyPrepared(targetId, targetLongEdge)) || 0;
            if (token !== currentImageRequestToken || targetId !== activeId) {
                interrupted = true;
                previewResolutionAttempts.delete(targetId);
                return;
            }
            if (preparedLongEdge <= Math.max(proxyWidth, proxyHeight)) {
                if (preparedLongEdge > 0) {
                    const recordedLongEdge = preparedLongEdge < targetLongEdge
                        ? maximumPreviewProxyLongEdge()
                        : targetLongEdge;
                    previewResolutionAttempts.set(targetId, Math.max(
                        previewResolutionAttempts.get(targetId) || 0,
                        recordedLongEdge
                    ));
                } else {
                    previewResolutionAttempts.delete(targetId);
                }
                return;
            }

            if (dustPainting
                || dustActiveGesture
                || dustCommitInFlight
                || pendingDustCommit
                || dustCommitDrainPromise) {
                await flushDustCommitQueue();
                if (token !== currentImageRequestToken || targetId !== activeId) {
                    interrupted = true;
                    return;
                }
            }

            proxyCache.delete(targetId);
            readyProxyIds.delete(targetId);
            const loaded = await loadProxyImage(token, current_geom, {
                isResolutionUpgrade: true,
            });
            if (loaded && token === currentImageRequestToken && targetId === activeId) {
                previewResolutionAttempts.set(targetId, Math.max(
                    previewResolutionAttempts.get(targetId) || 0,
                    targetLongEdge
                ));
                upgraded = true;
                requestRender();
            } else {
                interrupted = token !== currentImageRequestToken || targetId !== activeId;
                previewResolutionAttempts.delete(targetId);
            }
        } catch (error) {
            // Adaptive resolution is an enhancement. Keep the already rendered
            // proxy usable when a full-resolution decode cannot be produced.
            interrupted = token !== currentImageRequestToken || targetId !== activeId;
            previewResolutionAttempts.delete(targetId);
            console.debug('High-resolution preview refresh skipped', error);
        }
    })().finally(() => {
        previewResolutionInFlight = null;
        const queuedNewTarget = previewResolutionTarget > 0;
        if ((upgraded || interrupted || queuedNewTarget) && activePreviewProxyTarget()) {
            schedulePreviewResolutionRefresh();
        }
    });
    await previewResolutionInFlight;
}

function queueProxyPrewarm(id) {
    if (!id || proxyPrewarmQueued.has(id)) return;
    proxyPrewarmQueued.add(id);
    proxyPrewarmQueue.push(id);
    void drainProxyPrewarmQueue();
}

function getProxyPrewarmOrder() {
    const visibleFilmstripIds = Array.from(
        document.querySelectorAll?.('#filmstrip-container .film-item[data-id]') || []
    )
        .map(element => element.dataset?.id)
        .filter(Boolean);
    const importPaths = activeImportViewPaths || currentImportSessionPaths;
    if (importPaths?.length) {
        // Import views can hold many virtual subframes that share one path.
        // Walk the visible ordered frame list by id instead of resolving each
        // path to "the first matching item".
        if (visibleFilmstripIds.length > 0) return visibleFilmstripIds;
        const pathSet = new Set(importPaths.map(normalizePath));
        return allLibraryItems
            .filter(item => pathSet.has(normalizePath(item.file_path)))
            .map(item => item.id)
            .filter(Boolean);
    }

    if (currentRollViewId && isRollEditing) {
        const roll = allRolls.find(candidate => candidate.roll_id === currentRollViewId);
        if (Array.isArray(roll?.frame_ids) && roll.frame_ids.length > 0) {
            return roll.frame_ids
                .map(frameId => allLibraryItems.find(item =>
                    item.id === frameId && item.roll_id === currentRollViewId
                )?.id)
                .filter(Boolean);
        }
        if (roll?.image_paths?.length) {
            const rollItems = rollFrameItems(roll, allLibraryItems);
            if (rollItems.length > 0) return rollItems.map(item => item.id);
            return roll.image_paths
                .map(path => allLibraryItems.find(item =>
                    item.roll_id === currentRollViewId
                    && normalizePath(item.file_path) === normalizePath(path)
                )?.id)
                .filter(Boolean);
        }
    }

    // The rendered filmstrip is already scoped by the existing state machine.
    // Using it as the final fallback covers loose edits without pulling frames
    // from History Films' preview-only mode into the RAW decode queue.
    return visibleFilmstripIds;
}

function queueAdjacentProxyPrewarm(id) {
    const orderedIds = getProxyPrewarmOrder();
    const index = orderedIds.indexOf(id);
    if (index < 0) return;
    for (let offset = 1; offset <= 4; offset++) {
        queueProxyPrewarm(orderedIds[index + offset]);
    }
}

async function drainProxyPrewarmQueue() {
    if (proxyPrewarmRunning) return;
    proxyPrewarmRunning = true;
    try {
        while (proxyPrewarmQueue.length) {
            const id = proxyPrewarmQueue.shift();
            proxyPrewarmQueued.delete(id);
            if (!id || id === activeId) continue;
            try {
                // Decode ahead of time, but keep this deliberately single-file
                // so background prewarming never competes with the active edit.
                await ensureProxyPrepared(id);
            } catch (error) {
                console.debug('Proxy prewarm skipped', id, error);
            }
        }
    } finally {
        proxyPrewarmRunning = false;
    }
}

function ensureProxyDisplayed(id, options = {}) {
    const token = currentImageRequestToken;
    const existing = proxyDisplayPromises.get(id);
    if (existing?.token === token) return existing.promise;
    const entry = { token, promise: null };
    const promise = (async () => {
        // Reveal a lightweight proxy immediately. After zooming stops, the
        // adaptive path replaces it only when the sharper texture is ready.
        await ensureProxyPrepared(id, PREVIEW_PROXY_BASE_LONG_EDGE);
        if (id !== activeId || token !== currentImageRequestToken) return false;
        return reloadDevelopProxy(current_geom, {
            showLoading: false,
            persistThumbnail: options.persistThumbnail !== false,
            expectedId: id,
            expectedToken: token,
        });
    })().finally(() => {
        if (proxyDisplayPromises.get(id) === entry) {
            proxyDisplayPromises.delete(id);
        }
    });
    entry.promise = promise;
    proxyDisplayPromises.set(id, entry);
    return promise;
}

async function reloadDevelopProxy(geomSnapshot = current_geom, options = {}) {
    if (!activeId || !webGLContextAvailable()) return false;
    const targetId = activeId;
    if ((options.expectedId && targetId !== options.expectedId)
        || (options.expectedToken != null && options.expectedToken !== currentImageRequestToken)) {
        return false;
    }
    const snapshot = JSON.parse(JSON.stringify(geomSnapshot));
    const token = currentImageRequestToken;
    const contextEpoch = webGLContextEpoch;
    const loadingUI = document.getElementById('loading-proxy-ui');
    const showLoading = options.showLoading !== false;
    if (loadingUI && showLoading) {
        loadingUI.classList.remove('hidden');
        loadingUI.classList.add('flex');
    }

    try {
        proxyCache.delete(targetId);
        readyProxyIds.delete(targetId);
        if (options.prepare) await ensureProxyPrepared(targetId);
        if (token !== currentImageRequestToken) return;
        const loadedFullProxy = await loadProxyImage(token, snapshot);
        if (token !== currentImageRequestToken || targetId !== activeId) return false;
        if (webGLContextEpoch !== contextEpoch || !webGLContextAvailable()) return false;
        if (!loadedFullProxy) {
            if (!webGLContextAvailable() || webGLContextLost) return false;
            throw new Error("RAW processing is not ready yet.");
        }

        if (options.reveal !== false) {
            const revealed = revealPreviewCanvasIfReady(targetId, token);
            if (revealed) {
                histogramReadbackReady = false;
                renderWebGL();
            }
        }
        hasProcessedActiveImage = true;
        if (options.persistThumbnail !== false) requestThumbnailSync();
        return true;
    } catch (e) {
        if (webGLContextEpoch !== contextEpoch
            || webGLContextLost
            || !webGLContextAvailable()) {
            return false;
        }
        if (token !== currentImageRequestToken || targetId !== activeId) return false;
        console.error(e);
        const detail = diagnosticErrorText(e);
        showToast((options.errorPrefix || "Proxy refresh failed: ") + detail, "error", {
            diagnostic: pipelineDiagnostic('load_proxy', detail, targetId),
        });
        return false;
    } finally {
        if (loadingUI && showLoading && token === currentImageRequestToken) {
            loadingUI.classList.add('hidden');
            loadingUI.classList.remove('flex');
        }
    }
}

let autoInvertRollProgress = null;
let autoInvertRollCancelRequested = false;
// The batch owns this token instead of the Develop operation revision: looking
// at another frame while the Roll is running must not stop the work, and only
// cancelling or starting another batch may.
let autoInvertRollRevision = 0;

function renderAutoInvertRollProgress(progress) {
    const total = Math.max(0, Number(progress?.total) || 0);
    const processed = Math.max(0, Number(progress?.processed) || 0);
    const succeeded = Math.max(0, Number(progress?.succeeded) || 0);
    const failed = Math.max(0, Number(progress?.failed) || 0);
    const percent = total > 0 ? Math.round(processed / total * 100) : 0;
    if (!autoInvertRollProgress) {
        autoInvertRollProgress = document.createElement('div');
        autoInvertRollProgress.className = 'w-full border border-[#3A3A3C] bg-[#1C1C1E] p-4 shadow-2xl';
        progressCardStack().appendChild(autoInvertRollProgress);
        autoInvertRollProgress.addEventListener('click', event => {
            if (!event.target.closest('[data-cancel-roll-invert]')) return;
            autoInvertRollCancelRequested = true;
            if (currentRollViewId) void invoke('cancel_auto_invert_roll', { rollId: currentRollViewId });
        });
    }
    const title = progress?.phase === 'highlight'
        ? i18nText('develop.calibratingRollWhitePoint')
        : progress?.operation === 'positive_preprocess'
            ? i18nText('develop.processingPositiveRoll')
            : i18nText('develop.processingRoll');
    // The white-point pass walks the whole Roll before the first frame is
    // rendered. Say what it is doing and drop the success counters, which are
    // still zero and make the card look stuck.
    const resultSummary = progress?.phase === 'highlight'
        ? i18nText('develop.rollWhitePointProgress', { count: total })
        : i18nText('develop.rollProgress', { succeeded, failed });
    const cancelLabel = i18nText('actions.cancel');
    autoInvertRollProgress.innerHTML = `
        <div class="mb-3 flex items-center justify-between text-[11px] font-bold tracking-widest text-zinc-200">
            <span>${title}</span><span>${processed} / ${total}</span>
        </div>
        <div class="h-1.5 overflow-hidden bg-zinc-800"><div class="h-full bg-zinc-200" style="width:${percent}%"></div></div>
        <div class="mt-3 flex items-center justify-between gap-3 text-[11px] text-zinc-400">
            <span>${resultSummary}</span>
            ${progress?.done ? '' : `<button type="button" data-cancel-roll-invert class="text-zinc-200 underline">${cancelLabel}</button>`}
        </div>`;
    if (progress?.done) {
        setTimeout(() => {
            if (autoInvertRollProgress?.parentNode) autoInvertRollProgress.parentNode.removeChild(autoInvertRollProgress);
            autoInvertRollProgress = null;
            pruneProgressCardStack();
            updateAutoInvertAvailability();
        }, 1200);
    }
}

let rollThumbnailRefreshPromise = null;
let rollThumbnailRefreshQueued = false;

async function refreshRollFilmstripThumbnails(rollId) {
    if (!rollId) return;
    if (rollThumbnailRefreshPromise) {
        rollThumbnailRefreshQueued = true;
        return rollThumbnailRefreshPromise;
    }
    rollThumbnailRefreshPromise = (async () => {
        try {
            const refreshed = await invoke('get_roll_filmstrip', { rollId });
            for (const item of refreshed || []) {
                const known = findKnownItem(item.id);
                if (known) Object.assign(known, item);
                else allLibraryItems.push(item);
                const libraryItem = allLibraryItems.find(candidate => candidate.id === item.id);
                if (libraryItem) Object.assign(libraryItem, item);
                rememberItem(item);
                document.querySelectorAll(`img[data-img-id="${item.id}"]`).forEach(img => {
                    setImageElementThumbnail(img, item.thumbnail_base64, item);
                });
                // Thumbnail refresh owns only thumbnail elements and metadata.
                // Develop canvas visibility is controlled exclusively by the
                // proxy render/reveal path.
                if (item.id === activeId && item.rendered_thumbnail_base64) {
                    autoInvertAppliedActiveImage = true;
                    currentInversionEnabled = currentFilmPolarity === 'positive'
                        ? false
                        : Boolean(item.inversion_enabled);
                    proxyHasAnalyzedBase = currentFilmPolarity !== 'positive';
                    activeFrameKeepsRollAnchorNegative = false;
                }
            }
        } catch (error) {
            console.debug('Live roll thumbnail refresh skipped', error);
        } finally {
            rollThumbnailRefreshPromise = null;
            if (rollThumbnailRefreshQueued) {
                rollThumbnailRefreshQueued = false;
                void refreshRollFilmstripThumbnails(rollId);
            }
        }
    })();
    return rollThumbnailRefreshPromise;
}

listen('auto_invert_roll_progress', event => {
    const progress = event.payload || event;
    renderAutoInvertRollProgress(progress);
    if (progress?.processed > 0 && progress?.roll_id && progress.phase !== 'highlight') {
        void refreshRollFilmstripThumbnails(progress.roll_id);
    }
});

// Bring the Develop view back in sync with a frame the Roll batch just
// rendered. A frame the user selects while the batch runs must not stay on the
// staging negative, and the batch may have installed a new Roll mapping.
async function syncActiveFrameAfterRollInvert(rollId) {
    if (!activeId) return;
    const targetId = activeId;
    const token = currentImageRequestToken;
    const activeState = await invoke('switch_active_image', {
        id: targetId,
        rollId,
        generation: developOperationRevision,
    });
    if (targetId !== activeId || token !== currentImageRequestToken) return;
    imageStates.set(targetId, {
        params: activeState.params,
        geom: activeState.geom,
        pipeline_state: activeState.pipeline_state,
    });
    currentPipelineState = activeState.pipeline_state || currentPipelineState;
    currentPipelineContract = currentPipelineState.contract || currentPipelineContract;
    currentBaseColor = activeState.base_color || currentBaseColor;
    currentDMin = currentPipelineState.render_mapping?.density_low?.slice() || currentDMin;
    currentDMax = currentPipelineState.render_mapping?.density_high?.slice() || currentDMax;
    current_geom = NexFilmGeometry.normalizeGeometryState(activeState.geom || current_geom);
    activeProxyIsFull = false;
    updateDMinMaxDisplay();
    updatePipelineStatus();
    showPipelineWarnings(currentPipelineState, targetId);
    updateUIFromParams(activeState.params, current_geom);
    await restoreLutForImage(activeState.params, { targetId, token });
    if (targetId !== activeId || token !== currentImageRequestToken) return;
    const developed = Boolean(activeState.developed);
    autoInvertAppliedActiveImage = developed;
    currentFilmPolarity = activeState.film_polarity === 'positive' ? 'positive' : 'negative';
    currentInversionEnabled = currentFilmPolarity === 'positive'
        ? false
        : Boolean(activeState.inversion_enabled);
    proxyHasAnalyzedBase = currentFilmPolarity !== 'positive' && developed;
    const keepRollAnchorNegative =
        currentFilmPolarity !== 'positive'
        && pipelineHasCompleteRollAnchors(currentPipelineState)
        && !developed;
    activeFrameKeepsRollAnchorNegative = keepRollAnchorNegative;
    updateDustModeAvailability();
    if (keepRollAnchorNegative) return;
    const loaded = await reloadDevelopProxy(current_geom, { showLoading: false });
    if (loaded && targetId === activeId) {
        revealPreviewCanvasIfReady(targetId, currentImageRequestToken);
    }
}

function autoInvertRollDiagnostic(rollId, error, frameCount) {
    const roll = allRolls.find(candidate => candidate.roll_id === rollId);
    const diagnostic = pipelineDiagnostic('auto_invert', error, activeId);
    diagnostic.file = `${roll?.film_stock || roll?.roll_id || rollId} (${frameCount} frames)`;
    return diagnostic;
}

async function runAutoInvertRoll(rollId) {
    if (!rollId || !rollHasCompleteAnchors(rollId)) return false;
    // A batch is not bound to the Develop view: selecting another frame while
    // it runs must leave the work alone.
    const batchToken = ++autoInvertRollRevision;
    const fetchedFrameItems = await invoke('get_roll_filmstrip', { rollId });
    if (!Array.isArray(fetchedFrameItems) || fetchedFrameItems.length === 0) {
        showToast(i18nText('develop.rollNoFrames'), 'error');
        return false;
    }
    // Prioritize the frame currently in view, then keep the roll's persisted
    // order for every remaining frame.
    const priorityId = activeId;
    // Calibration frames stay out of Develop: they are the film base and the
    // leader, not photographs, and the backend skips them as well.
    const developmentFrames = fetchedFrameItems.filter(
        frame => !isRollCalibrationFrame(rollId, frame)
    );
    const skippedFrames = fetchedFrameItems.length - developmentFrames.length;
    if (developmentFrames.length === 0) {
        // Every frame of this Roll is a calibration reference; there is no
        // photograph here to develop.
        showToast(i18nText('develop.rollNoFrames'), 'info');
        return false;
    }
    const frameItems = [...developmentFrames].sort((a, b) => {
        const aPriority = a.id === priorityId ? 0 : 1;
        const bPriority = b.id === priorityId ? 0 : 1;
        return aPriority - bPriority;
    });
    rememberItems(frameItems);
    autoInvertRollCancelRequested = false;
    btnAutoColor.disabled = true;
    btnAutoColorRoll.disabled = true;
    try {
        // The Roll shares one white point, so it has to be measured on every
        // frame before the first frame is rendered: a sample of a few frames
        // can only under-estimate where the brightest frame sits, and a white
        // point below it clips that frame's highlights.
        renderAutoInvertRollProgress({
            total: frameItems.length,
            processed: 0,
            succeeded: 0,
            failed: 0,
            phase: 'highlight',
        });
        const fraction = await invoke('calibrate_roll_highlight_fraction', {
            rollId,
            emitProgress: true,
        });
        if (typeof fraction === 'number' && Number.isFinite(fraction)) {
            const roll = allRolls.find(candidate => candidate.roll_id === rollId);
            if (roll?.density_anchors) roll.density_anchors.highlight_fraction = fraction;
        }
        if (autoInvertRollCancelRequested || batchToken !== autoInvertRollRevision) {
            renderAutoInvertRollProgress({ total: frameItems.length, processed: 0, succeeded: 0, failed: 0, done: true, cancelled: true });
            return false;
        }
        // Process exactly one frame at a time. Preparation is part of that
        // frame's work, so the first result and progress event are visible
        // immediately instead of waiting for the entire roll to prewarm.
        const result = {
            roll_id: rollId,
            total: frameItems.length,
            processed: 0,
            succeeded: 0,
            failed: 0,
            skipped: skippedFrames,
            failed_ids: [],
        };
        for (const frame of frameItems) {
            if (autoInvertRollCancelRequested || batchToken !== autoInvertRollRevision) break;
            try {
                const prepared = await invoke('prepare_proxy', {
                    id: frame.id,
                    targetLongEdge: PREVIEW_PROXY_BASE_LONG_EDGE,
                });
                applyPreparedProxyResult(frame.id, prepared);
                const frameResult = await invoke('auto_invert_roll', {
                    rollId,
                    frameId: frame.id,
                    emitProgress: false,
                });
                result.processed += 1;
                result.succeeded += Number(frameResult?.succeeded) || 0;
                result.failed += Number(frameResult?.failed) || 0;
                if (Array.isArray(frameResult?.failed_ids)) result.failed_ids.push(...frameResult.failed_ids);
            } catch (error) {
                result.processed += 1;
                result.failed += 1;
                result.failed_ids.push(`${frame.id}:${error}`);
            }
            renderAutoInvertRollProgress({ ...result, done: false });
            await refreshRollFilmstripThumbnails(rollId);
            // Keep looking at the frame the user selected while the Roll keeps
            // running: it must not stay on the staging negative.
            if (frame.id === activeId && !autoInvertRollCancelRequested) {
                try {
                    await syncActiveFrameAfterRollInvert(rollId);
                } catch (error) {
                    console.debug('Active frame refresh after roll invert skipped', error);
                }
            }
        }
        renderAutoInvertRollProgress({ ...result, done: true, cancelled: autoInvertRollCancelRequested });
        await refreshRollFilmstripThumbnails(rollId);
        await renderLibraryAndFilmstrip(true);
        if (activeId && frameItems.some(frame => frame.id === activeId)) {
            await syncActiveFrameAfterRollInvert(rollId);
        }
        showToast(i18nText('develop.rollAutoInvertComplete', {
            succeeded: result.succeeded,
            failed: result.failed,
            skipped: result.skipped,
        }), result.failed ? 'error' : 'info');
        return true;
    } catch (error) {
        renderAutoInvertRollProgress({ total: frameItems.length, processed: 0, succeeded: 0, failed: 1, done: true });
        showToast(i18nText('develop.rollAutoInvertFailed', { error }), 'error', {
            diagnostic: autoInvertRollDiagnostic(rollId, error, frameItems.length),
        });
        return false;
    } finally {
        if (batchToken === autoInvertRollRevision) updateAutoInvertAvailability();
    }
}

async function runAutoPreprocessRoll(rollId) {
    if (!rollId || !positiveRollSupportsPreprocess(rollId)) return false;
    const batchToken = ++autoInvertRollRevision;
    const fetchedFrameItems = await invoke('get_roll_filmstrip', { rollId });
    if (!Array.isArray(fetchedFrameItems) || fetchedFrameItems.length === 0) {
        showToast(i18nText('develop.rollNoFrames'), 'error');
        return false;
    }
    const positiveFrames = fetchedFrameItems.filter(
        frame => frame.film_polarity === 'positive'
            && !isRollCalibrationFrame(rollId, frame)
    );
    if (positiveFrames.length === 0) {
        showToast(i18nText('develop.rollNoFrames'), 'info');
        return false;
    }
    const priorityId = activeId;
    const frameItems = [...positiveFrames].sort((a, b) => {
        const aPriority = a.id === priorityId ? 0 : 1;
        const bPriority = b.id === priorityId ? 0 : 1;
        return aPriority - bPriority;
    });
    rememberItems(frameItems);
    autoInvertRollCancelRequested = false;
    btnAutoColor.disabled = true;
    btnAutoColorRoll.disabled = true;
    try {
        const result = {
            roll_id: rollId,
            total: frameItems.length,
            processed: 0,
            succeeded: 0,
            failed: 0,
            skipped: 0,
            failed_ids: [],
        };
        renderAutoInvertRollProgress({ ...result, operation: 'positive_preprocess', done: false });
        for (const frame of frameItems) {
            if (autoInvertRollCancelRequested || batchToken !== autoInvertRollRevision) break;
            try {
                const prepared = await invoke('prepare_proxy', {
                    id: frame.id,
                    targetLongEdge: PREVIEW_PROXY_BASE_LONG_EDGE,
                });
                applyPreparedProxyResult(frame.id, prepared);
                const frameResult = await invoke('auto_preprocess_positive_roll', {
                    rollId,
                    frameId: frame.id,
                    emitProgress: false,
                });
                result.processed += 1;
                result.succeeded += Number(frameResult?.succeeded) || 0;
                result.failed += Number(frameResult?.failed) || 0;
                if (Array.isArray(frameResult?.failed_ids)) result.failed_ids.push(...frameResult.failed_ids);
            } catch (error) {
                result.processed += 1;
                result.failed += 1;
                result.failed_ids.push(`${frame.id}:${error}`);
            }
            renderAutoInvertRollProgress({ ...result, operation: 'positive_preprocess', done: false });
            await refreshRollFilmstripThumbnails(rollId);
            if (frame.id === activeId && !autoInvertRollCancelRequested) {
                try {
                    await syncActiveFrameAfterRollInvert(rollId);
                } catch (error) {
                    console.debug('Active frame refresh after roll preprocess skipped', error);
                }
            }
        }
        renderAutoInvertRollProgress({
            ...result,
            operation: 'positive_preprocess',
            done: true,
            cancelled: autoInvertRollCancelRequested
        });
        await refreshRollFilmstripThumbnails(rollId);
        await renderLibraryAndFilmstrip(true);
        if (activeId && frameItems.some(frame => frame.id === activeId)) {
            await syncActiveFrameAfterRollInvert(rollId);
        }
        showToast(i18nText('develop.rollPositivePreprocessComplete', {
            succeeded: result.succeeded,
            failed: result.failed,
        }), result.failed ? 'error' : 'info');
        return true;
    } catch (error) {
        renderAutoInvertRollProgress({
            total: frameItems.length,
            processed: 0,
            succeeded: 0,
            failed: 1,
            operation: 'positive_preprocess',
            done: true
        });
        showToast(i18nText('develop.rollPositivePreprocessFailed', { error }), 'error', {
            diagnostic: autoInvertRollDiagnostic(rollId, error, frameItems.length),
        });
        return false;
    } finally {
        if (batchToken === autoInvertRollRevision) updateAutoInvertAvailability();
    }
}

async function runAutoInvert() {
    if (!activeId) return;
    if (isCalibrationMode) {
        showToast("Confirm the film area before Auto Invert.", "info");
        return;
    }
    try {
        await flushPendingBackendSync();
    } catch (error) {
        showToast("Auto invert failed: " + error, "error", {
            diagnostic: pipelineDiagnostic('auto_invert', error, activeId),
        });
        return;
    }
    const targetId = activeId;
    const token = currentImageRequestToken;
    const generation = ++developOperationRevision;
    const geomSnapshot = JSON.parse(JSON.stringify(current_geom));
    btnAutoColor.disabled = true;
    btnAutoColorRoll.disabled = true;
    try {
        await persistGeometryQueued(targetId, geomSnapshot, generation);
    } catch (error) {
        showToast("Auto invert failed: " + error, "error", {
            diagnostic: pipelineDiagnostic('auto_invert', error, targetId),
        });
        if (targetId === activeId && generation === developOperationRevision) {
            updateAutoInvertAvailability();
        }
        return;
    }
    try {
        await ensureProxyPrepared(targetId);
        if (generation !== developOperationRevision || targetId !== activeId) return;
        await invoke('analyze_proxy_base_color', { id: targetId, generation });
        if (generation !== developOperationRevision || targetId !== activeId) return;
        proxyAnalyzedBaseIds.add(targetId);
        autoInvertAppliedActiveImage = true;
        currentInversionEnabled = true;
        proxyHasAnalyzedBase = true;
        updatePolarityUI();
        const pendingDisplay = proxyDisplayPromises.get(targetId)?.promise;
        if (pendingDisplay) await pendingDisplay;
        if (token !== currentImageRequestToken || targetId !== activeId) return;
        // Base-density metadata is part of the response header. Reload once
        // after analysis so an already displayed proxy cannot retain the
        // default half-white base used during the pre-invert staging view.
        const loaded = await reloadDevelopProxy(geomSnapshot, {
            showLoading: true,
            persistThumbnail: false,
            reveal: false,
            errorPrefix: "Auto invert failed: ",
        });
        if (!loaded) return;
        await new Promise(resolve => requestAnimationFrame(resolve));
        const colored = await doAutoColor(targetId, generation);
        if (!colored) return;
        activeFrameKeepsRollAnchorNegative = false;
        revealPreviewCanvasIfReady(targetId, token);
        requestThumbnailSync();
    } catch (error) {
        if (!String(error).includes('STALE_DEVELOPMENT_OPERATION')) {
            showToast("Auto invert failed: " + error, "error", {
                diagnostic: pipelineDiagnostic('auto_invert', error, targetId),
            });
        }
    } finally {
        if (targetId === activeId && generation === developOperationRevision) {
            updatePolarityUI();
        }
    }
}

async function runAutoOptimize() {
    if (!activeId || currentFilmPolarity !== 'positive') return false;
    if (isCalibrationMode) {
        showToast(i18nText('errors.confirmFilmArea'), 'info');
        return false;
    }
    try {
        await flushPendingBackendSync();
    } catch (error) {
        showToast(i18nText('errors.autoOptimize', { error }), 'error');
        return false;
    }
    const targetId = activeId;
    const generation = ++developOperationRevision;
    const geomSnapshot = JSON.parse(JSON.stringify(current_geom));
    const token = currentImageRequestToken;
    const loadingUI = typeof document !== 'undefined'
        ? document.getElementById('loading-proxy-ui')
        : null;
    btnAutoColor.disabled = true;
    btnAutoColorRoll.disabled = true;
    btnAutoColor?.toggleAttribute?.('aria-busy', true);
    if (loadingUI) {
        loadingUI.classList.remove('hidden');
        loadingUI.classList.add('flex');
    }
    try {
        if (current_geom?.calibration_points || geometrySyncPending > 0) {
            await persistGeometryQueued(targetId, geomSnapshot, generation);
        }
        if (targetId !== activeId || generation !== developOperationRevision) return false;
        if (!activeProxyIsFull) {
            await ensureProxyPrepared(targetId);
            if (targetId !== activeId || generation !== developOperationRevision) return false;
        }
        const analyzeLimits = () => invoke('analyze_proxy_density_limits', {
            id: targetId,
            positiveOptimize: true,
        });
        let limits;
        try {
            limits = await analyzeLimits();
        } catch (error) {
            if (!String(error).includes('PROXY_NOT_READY')) throw error;
            await ensureProxyPrepared(targetId);
            if (targetId !== activeId || generation !== developOperationRevision) return false;
            limits = await analyzeLimits();
        }
        if (targetId !== activeId || generation !== developOperationRevision) return false;
        const dMin = Array.isArray(limits?.d_min) ? limits.d_min.slice(0, 3) : [];
        const dMax = Array.isArray(limits?.d_max) ? limits.d_max.slice(0, 3) : [];
        if (dMin.length !== 3 || dMax.length !== 3
            || !dMin.every(Number.isFinite) || !dMax.every(Number.isFinite)) {
            throw new Error('The positive optimizer returned invalid density endpoints.');
        }
        currentDMin = dMin.map(Number);
        currentDMax = dMax.map(Number);
        currentDMinOffset = 0;
        currentDMaxOffset = 0;
        currentPositivePreprocess = normalizePositivePreprocess({
            ...(limits?.positive_preprocess || {}),
            enabled: true
        });
        histogramReadbackReady = false;
        updatePolarityUI();
        updateDMinMaxDisplay();
        applyMasterDensityOffsetSliders();
        if (activeProxyIsFull) {
            renderWebGL();
            requestRender();
            if (token === currentImageRequestToken && loadingUI) {
                loadingUI.classList.add('hidden');
                loadingUI.classList.remove('flex');
            }
        }
        const syncedParams = saveCurrentState();
        await updateBackendParams(targetId, syncedParams, generation);
        if (targetId !== activeId || generation !== developOperationRevision) return false;
        imageStates.set(targetId, {
            ...(imageStates.get(targetId) || {}),
            params: JSON.parse(JSON.stringify(syncedParams)),
            geom: JSON.parse(JSON.stringify(current_geom)),
            pipeline_state: JSON.parse(JSON.stringify(currentPipelineState)),
        });
        if (!activeProxyIsFull) {
            await reloadDevelopProxy(geomSnapshot, { showLoading: false });
        }
        requestThumbnailSync();
        showToast(i18nText('develop.positiveOptimizeApplied'), 'success');
        return true;
    } catch (error) {
        if (!String(error).includes('STALE_DEVELOPMENT_OPERATION')) {
            showToast(i18nText('errors.autoOptimize', { error }), 'error');
        }
        return false;
    } finally {
        if (token === currentImageRequestToken && loadingUI) {
            loadingUI.classList.add('hidden');
            loadingUI.classList.remove('flex');
        }
        if (targetId === activeId && generation === developOperationRevision) {
            btnAutoColor?.toggleAttribute?.('aria-busy', false);
            updatePolarityUI();
        }
    }
}

document.getElementById('btn-reset-crop').addEventListener('click', async () => {
    if (!activeId) return; pushUndoState();
    calibrationRevision++;
    current_geom.crop_rect = { x: 0, y: 0, width: 1, height: 1 };
    current_geom.angle = 0.0;
    current_geom.perspective_vertical = 0.0;
    current_geom.perspective_horizontal = 0.0;
    current_geom.perspective_aspect = 0.0;
    current_geom.lens_distortion = 0.0;
    current_geom.perspective_scale = 1.0;
    current_geom.constrain_crop = false;
    current_geom.flip_h = false;
    current_geom.flip_v = false;
    current_geom.rotate_90_count = 0;
    current_geom.calibration_points = null;
    current_geom.calibration_confirmed = false;
    setBatchApplyDisabled(false);
    currentSprocketUV = new Float32Array([-1.0, -1.0]);
    currentSprocketTargetColor = null;
    currentSprocketTargetColorVersion = null;
    // Reset must also refresh the lightweight, pre-invert view. Previously
    // rendering was gated by hasProcessedActiveImage, leaving the old
    // rotated/scaled canvas visible until the first full development pass.
    resetDevelopViewTransform();
    updateCropRotationUI();
    updateCanvasTransform();
    if (isCropMode) updateCropOverlay();
    updatePerspectiveUI();
    await persistGeometryQueued(activeId, current_geom);
    await updateBackendParams();
    requestRender();
    requestThumbnailSync();
});



function enterCalibrationMode() {
    calibrationRevision++;
    isCalibrationMode = true;
    setDustMode(false);
    if (isPerspectiveMode) setPerspectiveMode(false);
    // Film-area editing needs the whole oriented frame on the canvas; the crop
    // box would narrow it to the finished view and shift the quad.
    if (isCropMode) setCropMode(false);
    document.getElementById('calibration-overlay').classList.remove('hidden');
    setDevelopInspectorCalibrationLocked(true);
    setBatchApplyDisabled(false);
    calibrationPoints = NexFilmGeometry.getFilmAreaCalibrationDraft(current_geom);
    setFilmAreaAspectLock('free', false);
    updateCanvasTransform();
    requestAnimationFrame(updateCalibrationPolygon);
    if (activeProxyIsFull) requestRender();
}

function exitCalibrationMode() {
    if (!isCalibrationMode) return;
    calibrationRevision++;
    isCalibrationMode = false;
    calibrationDragState = null;
    document.getElementById('calibration-overlay').classList.add('hidden');
    setDevelopInspectorCalibrationLocked(false);
    // Leaving the film-area view returns the canvas to the finished framing.
    updateCanvasTransform();
    requestRender();
}

btnRecalibrate.addEventListener('click', enterCalibrationMode);

function validateFilmAreaDetection(result) {
    if (!Array.isArray(result?.points) || result.points.length !== 4) {
        throw new Error('The detector returned an invalid quadrilateral.');
    }
    const points = result.points.map(point => [Number(point[0]), Number(point[1])]);
    if (!NexFilmGeometry.isValidCalibrationQuad(points)) {
        throw new Error('The detector returned an invalid point order.');
    }
    const sideLengths = points.map((point, index) => {
        const next = points[(index + 1) % points.length];
        return Math.hypot(next[0] - point[0], next[1] - point[1]);
    });
    const shortestSide = Math.min(...sideLengths);
    const longestSide = Math.max(...sideLengths);
    const diagonalLengths = [
        Math.hypot(points[2][0] - points[0][0], points[2][1] - points[0][1]),
        Math.hypot(points[3][0] - points[1][0], points[3][1] - points[1][1]),
    ];
    const diagonalRatio = Math.max(...diagonalLengths) / Math.max(1e-6, Math.min(...diagonalLengths));
    if (shortestSide < 0.04 || longestSide / Math.max(1e-6, shortestSide) > 6 || diagonalRatio > 3) {
        throw new Error('The detected film area is too distorted. Set the area manually.');
    }
    return points;
}

function requestFilmAreaDetection(id) {
    const existing = filmAreaDetectionPromises.get(id);
    if (existing) return existing;
    const source = findKnownItem(id);
    if (!source?.file_path) {
        return Promise.reject(new Error('Cached image identity is unavailable.'));
    }
    const request = invoke('auto_detect_film_border', {
        frame_id: source.id,
        roll_id: source.roll_id || 'LOOSE_DEFAULT',
        file_path: source.file_path
    }).finally(() => {
        if (filmAreaDetectionPromises.get(id) === request) {
            filmAreaDetectionPromises.delete(id);
        }
    });
    filmAreaDetectionPromises.set(id, request);
    return request;
}

function setAutoAreaBusy(id, busy) {
    if (id !== activeId) return;
    btnAutoArea.disabled = busy || !activeId;
    btnAutoArea.toggleAttribute('aria-busy', busy);
    btnAutoArea.textContent = busy ? i18nText('develop.detecting') : i18nText('develop.autoArea');
}

function applyFilmAreaDetection(result) {
    calibrationPoints = validateFilmAreaDetection(result);
    setBatchApplyDisabled(false);
    updateCalibrationPolygon();
}

btnAutoArea.addEventListener('click', async () => {
    if (!activeId || btnAutoArea.getAttribute('aria-busy') === 'true') return;

    const detectionId = activeId;
    if (!isCalibrationMode) enterCalibrationMode();
    const revision = ++calibrationRevision;
    setAutoAreaBusy(detectionId, true);
    try {
        const result = await requestFilmAreaDetection(detectionId);
        if (detectionId !== activeId || revision !== calibrationRevision) return;
        pushUndoState();
        applyFilmAreaDetection(result);
        if (result.confidence === 'low') {
            showToast(i18nText('errors.autoAreaLowConfidence'), "info");
        } else {
            showToast("Film area detected. Review the corners before saving.", "success");
        }
    } catch (error) {
        console.error('Auto Area failed', error);
        showToast("Auto Area failed: " + error, "error", {
            diagnostic: pipelineDiagnostic('auto_area', error, detectionId || activeId),
        });
    } finally {
        setAutoAreaBusy(detectionId, false);
    }
});

btnAutoColor.addEventListener('click', async () => {
    pushUndoState();
    if (currentFilmPolarity === 'positive') {
        await runAutoOptimize();
    } else {
        await runAutoInvert();
    }
});

btnAutoColorRoll.addEventListener('click', async () => {
    const rollId = getDevelopRollId();
    if (!rollId) return;
    if (currentFilmPolarity === 'positive') {
        if (!positiveRollSupportsPreprocess(rollId)) return;
        pushUndoState();
        await runAutoPreprocessRoll(rollId);
    } else {
        if (!rollHasCompleteAnchors(rollId)) return;
        pushUndoState();
        await runAutoInvertRoll(rollId);
    }
});

function updateDevelopSamplingCursor() {
    const cursor = isSprocketPickerActive || isEyedropperActive ? 'crosshair' : '';
    (previewViewport || canvasWrapper.parentElement).style.cursor = cursor;
    canvasWrapper.style.cursor = cursor;
    previewCanvas.style.cursor = cursor;
}

function setSprocketPickerActive(active) {
    isSprocketPickerActive = Boolean(active);
    btnSprocketPicker.classList.toggle('bg-zinc-600', isSprocketPickerActive);
    if (isSprocketPickerActive && isEyedropperActive) setEyedropperActive(false);
    updateDevelopSamplingCursor();
}

function setEyedropperActive(active) {
    isEyedropperActive = Boolean(active);
    btnWbEyedropper.classList.toggle('is-active', isEyedropperActive);
    btnWbEyedropper.setAttribute('aria-pressed', String(isEyedropperActive));
    if (isEyedropperActive) {
        if (isSprocketPickerActive) setSprocketPickerActive(false);
        if (isCropMode) setCropMode(false);
        if (isDustMode) setDustMode(false);
        if (isPerspectiveMode) setPerspectiveMode(false);
        if (isCalibrationMode) exitCalibrationMode();
    }
    updateDevelopSamplingCursor();
}

function clearDevelopSamplingTools() {
    isSprocketPickerActive = false;
    isEyedropperActive = false;
    btnSprocketPicker.classList.remove('bg-zinc-600');
    btnWbEyedropper.classList.toggle('is-active', isEyedropperActive);
    btnWbEyedropper.setAttribute('aria-pressed', String(isEyedropperActive));
    updateDevelopSamplingCursor();
}

btnSprocketPicker.addEventListener('click', () => {
    setSprocketPickerActive(!isSprocketPickerActive);
});

async function showConfirm(message) {
    return new Promise(resolve => {
        const overlay = document.createElement('div');
        overlay.className = 'fixed inset-0 bg-black/80 flex items-center justify-center z-50 backdrop-blur-sm';
        overlay.innerHTML = `
            <div class="bg-[#1a1a1e] border border-[#28282c] rounded-lg p-6 max-w-sm w-full mx-4 shadow-2xl">
                <h3 class="text-zinc-100 font-bold mb-2">${i18nText('confirm.actionTitle')}</h3>
                <p class="text-zinc-400 text-sm mb-6">${i18n?.translateLegacy(message) ?? message}</p>
                <div class="flex justify-end gap-3">
                    <button id="btn-confirm-cancel" class="px-4 py-2 text-xs font-bold tracking-wider uppercase bg-zinc-800 hover:bg-zinc-700 text-zinc-300 rounded transition-colors">${i18nText('actions.cancel')}</button>
                    <button id="btn-confirm-ok" class="px-4 py-2 text-xs font-bold tracking-wider uppercase bg-red-900/50 hover:bg-red-800/60 border border-red-700/50 text-white rounded transition-colors">${i18nText('actions.reset')}</button>
                </div>
            </div>
        `;
        document.body.appendChild(overlay);
        
        document.getElementById('btn-confirm-cancel').onclick = () => {
            document.body.removeChild(overlay);
            resolve(false);
        };
        document.getElementById('btn-confirm-ok').onclick = () => {
            document.body.removeChild(overlay);
            resolve(true);
        };
    });
}

async function showDeleteRollDialog(rollCount) {
    return new Promise(resolve => {
        const overlay = document.createElement('div');
        overlay.className = 'fixed inset-0 bg-black/80 flex items-center justify-center z-[110] backdrop-blur-sm';
        overlay.innerHTML = `
            <div class="bg-[#1a1a1e] border border-[#28282c] rounded-lg p-6 max-w-md w-full mx-4 shadow-2xl">
                <h3 class="text-zinc-100 font-bold mb-2">${i18nText('delete.rollTitle', { count: rollCount, suffix: rollCount === 1 ? '' : 's' })}</h3>
                <p class="text-zinc-400 text-sm mb-2">${i18nText('delete.rollChoice')}</p>
                <p class="text-red-300 text-xs mb-6">${i18nText('delete.permanent')}</p>
                <div class="flex flex-wrap justify-end gap-3">
                    <button data-delete-choice="cancel" class="px-4 py-2 text-xs font-bold bg-zinc-800 hover:bg-zinc-700 text-zinc-300 rounded transition-colors">${i18nText('actions.cancel')}</button>
                    <button data-delete-choice="catalog" class="px-4 py-2 text-xs font-bold bg-zinc-700 hover:bg-zinc-600 text-white rounded transition-colors">${i18nText('delete.removeRecords')}</button>
                    <button data-delete-choice="files" class="px-4 py-2 text-xs font-bold bg-red-900/70 hover:bg-red-800 border border-red-700/60 text-white rounded transition-colors">${i18nText('delete.sourceFiles')}</button>
                </div>
            </div>
        `;
        document.body.appendChild(overlay);
        overlay.querySelectorAll('[data-delete-choice]').forEach(button => {
            button.addEventListener('click', () => {
                overlay.remove();
                resolve(button.dataset.deleteChoice === 'cancel' ? null : button.dataset.deleteChoice);
            });
        });
    });
}

async function showDeleteImagesDialog(imageCount) {
    return new Promise(resolve => {
        const overlay = document.createElement('div');
        overlay.className = 'fixed inset-0 bg-black/80 flex items-center justify-center z-[110] backdrop-blur-sm';
        overlay.innerHTML = `
            <div class="bg-[#1a1a1e] border border-[#28282c] rounded-lg p-6 max-w-md w-full mx-4 shadow-2xl">
                <h3 class="text-zinc-100 font-bold mb-2">${i18nText('delete.photoTitle', { count: imageCount, suffix: imageCount === 1 ? '' : 's' })}</h3>
                <p class="text-zinc-400 text-sm mb-2">${i18nText('delete.photoChoice')}</p>
                <p class="text-red-300 text-xs mb-6">${i18nText('delete.permanent')}</p>
                <div class="flex flex-wrap justify-end gap-3">
                    <button data-delete-image-choice="cancel" class="px-4 py-2 text-xs font-bold bg-zinc-800 hover:bg-zinc-700 text-zinc-300 rounded transition-colors">${i18nText('actions.cancel')}</button>
                    <button data-delete-image-choice="catalog" class="px-4 py-2 text-xs font-bold bg-zinc-700 hover:bg-zinc-600 text-white rounded transition-colors">${i18nText('delete.removeFromNexfilm')}</button>
                    <button data-delete-image-choice="files" class="px-4 py-2 text-xs font-bold bg-red-900/70 hover:bg-red-800 border border-red-700/60 text-white rounded transition-colors">${i18nText('delete.sourceFiles')}</button>
                </div>
            </div>
        `;
        document.body.appendChild(overlay);
        overlay.querySelectorAll('[data-delete-image-choice]').forEach(button => {
            button.addEventListener('click', () => {
                overlay.remove();
                resolve(button.dataset.deleteImageChoice === 'cancel' ? null : button.dataset.deleteImageChoice);
            });
        });
    });
}

btnResetColor.addEventListener('click', async () => {
    if (!activeId) return;
    const targetId = activeId;
    const isConfirmed = await showConfirm("Are you sure you want to reset all color adjustments?");
    if (!isConfirmed || targetId !== activeId) return;
    const resetPositiveFilm = currentFilmPolarity === 'positive';

    pushUndoState();
    const generation = ++developOperationRevision;
    if (backendSyncTimeout) {
        clearTimeout(backendSyncTimeout);
        backendSyncTimeout = null;
    }
    if (pendingBackendSync?.id === targetId) pendingBackendSync = null;
    if (thumbnailSyncTimeout) {
        clearTimeout(thumbnailSyncTimeout);
        thumbnailSyncTimeout = null;
    }
    if (thumbnailCaptureRAF) {
        cancelAnimationFrame(thumbnailCaptureRAF);
        thumbnailCaptureRAF = null;
    }
    if (thumbnailCaptureTimeout !== null) {
        clearTimeout(thumbnailCaptureTimeout);
        thumbnailCaptureTimeout = null;
    }
    if (thumbnailPersistTimeout) {
        clearTimeout(thumbnailPersistTimeout);
        thumbnailPersistTimeout = null;
    }
    if (pendingThumbnailPersist?.id === targetId) pendingThumbnailPersist = null;

    const resetDensityDefaults = densityDefaultsForPolarity(currentFilmPolarity);
    currentDMin = resetDensityDefaults.dMin;
    currentDMax = resetDensityDefaults.dMax;
    currentDMinOffset = 0;
    currentDMaxOffset = 0;
    currentPositivePreprocess = defaultPositivePreprocess();
    currentInversionEnabled = false;
    autoInvertAppliedActiveImage = resetPositiveFilm;
    activeFrameKeepsRollAnchorNegative = false;
    lutRequestSeq += 1;
    releaseLutTexture();
    currentLutPath = null;
    currentLutId = null;
    currentLutDomain = 'display_srgb';
    selectLutDomain.value = currentLutDomain;
    syncBuiltinLutSelection(null);
    updateLutControlAvailability();
    setMode('Color');
    updateDMinMaxDisplay();
    applyMasterDensityOffsetSliders();
    
    sliders.exposure.el.value = 0;
    sliders.gamma.el.value = 1;
    sliders.contrast.el.value = 0;
    sliders.saturation.el.value = 0;
    sliders.temperature.el.value = 0;
    sliders.tint.el.value = 0;
    sliders.expr.el.value = 0;
    sliders.expg.el.value = 0;
    sliders.expb.el.value = 0;
    sliders.highlights.el.value = 0;
    sliders.shadows.el.value = 0;
    sliders.lutOpacity.el.value = 1;
    sliders.paperBaseTint.el.value = 0;
    sliders.printContrast.el.value = 0;
    // Reset clears the whole colour grade, so the curve and the Detail module
    // go back to their neutral state with it.
    curvePoints = NexFilmToneCurve.defaultCurveState();
    invalidateCurveLut();
    drawToneCurve();
    sliders.sharpeningAmount.el.value = 0;
    sliders.sharpeningRadius.el.value = 1;
    sliders.sharpeningDetail.el.value = 25;
    sliders.sharpeningMasking.el.value = 0;
    sliders.texture.el.value = 0;
    sliders.clarity.el.value = 0;
    sliders.dehaze.el.value = 0;
    
    for (const key in sliders) {
        const s = sliders[key];
        s.val.textContent = formatSliderValue(key, s.el.value);
        updateSliderTrack(s.el);
    }
    const params = saveCurrentState();
    btnResetColor.disabled = true;
    btnAutoColor.disabled = true;
    try {
        const resetPipeline = await invoke('reset_image_development', { id: targetId, params, generation });
        if (targetId !== activeId || generation !== developOperationRevision) return;
        currentPipelineState = resetPipeline || { contract: 'legacy_v1', density_anchors: {} };
        currentPipelineContract = currentPipelineState.contract || 'legacy_v1';
        currentBaseColor = { base_r: 32768, base_g: 32768, base_b: 32768 };
        const retainedBase = currentPipelineState.density_anchors?.d_min_base?.density;
        autoInvertAppliedActiveImage = resetPositiveFilm;
        currentInversionEnabled = false;
        activeFrameKeepsRollAnchorNegative = false;
        if (retainedBase) {
            proxyAnalyzedBaseIds.add(targetId);
            // Reset keeps calibration metadata, but the image must remain a
            // negative until the user explicitly runs Auto Invert again.
            proxyHasAnalyzedBase = false;
            currentBaseDensity = retainedBase.slice();
        } else {
            proxyAnalyzedBaseIds.delete(targetId);
            proxyHasAnalyzedBase = false;
            currentBaseDensity = [0, 0, 0];
        }
        updatePipelineStatus();
        updatePolarityUI();
        const item = findKnownItem(targetId);
        if (item) {
            item.base_analyzed = Boolean(retainedBase);
            publishThumbnailUpdate(targetId, item.embedded_thumbnail_base64, { rendered: false });
        }
        imageStates.set(targetId, {
            params,
            geom: JSON.parse(JSON.stringify(current_geom)),
            pipeline_state: JSON.parse(JSON.stringify(currentPipelineState)),
        });
        histogramReadbackReady = false;
        requestRender();
        // The reset may retire backend proxy state; re-display eagerly so the
        // canvas lands on the staging negative instead of an empty frame.
        void ensureProxyDisplayed(targetId, { prepare: true, persistThumbnail: false }).catch(() => {});
        showToast("Color adjustments and inversion reset.", "success");
    } catch (error) {
        if (!String(error).includes('STALE_DEVELOPMENT_OPERATION')) {
            showToast("Reset failed: " + error, "error");
        }
    } finally {
        if (targetId === activeId && generation === developOperationRevision) {
            btnResetColor.disabled = false;
            updatePolarityUI();
        }
    }
});

function getRenderRect() { return canvasWrapper.getBoundingClientRect(); }

function updateCropOverlay() {
    if (!isCropMode) return;
    // SVG attributes live in the overlay's local coordinate system. The
    // bounding rect includes the wrapper's zoom transform, which would make
    // the crop box drift and scale twice when the image is zoomed or panned.
    const overlayWidth = cropOverlay.clientWidth;
    const overlayHeight = cropOverlay.clientHeight;
    if (!overlayWidth || !overlayHeight) return;
    // The crop is stored in the oriented frame the picture is drawn in, so it
    // is converted into this overlay's frame instead of being stretched into
    // whatever region the canvas currently happens to show.
    const displayRect = NexFilmGeometry.orientedRectToDisplay(
        current_geom.crop_rect,
        currentDisplayFrame()
    );
    const x = displayRect.x * overlayWidth;
    const y = displayRect.y * overlayHeight;
    const w = displayRect.width * overlayWidth;
    const h = displayRect.height * overlayHeight;

    cropBox.setAttribute('x', x); cropBox.setAttribute('y', y);
    cropBox.setAttribute('width', w); cropBox.setAttribute('height', h);

    const maskPath = `M0,0 H${overlayWidth} V${overlayHeight} H0 Z M${x},${y} V${y + h} H${x + w} V${y} Z`;
    cropMask.setAttribute('d', maskPath);

    const gridCommands = [];
    for (let index = 1; index < 6; index++) {
        const gridX = x + w * index / 6;
        const gridY = y + h * index / 6;
        gridCommands.push(`M${gridX},${y} V${y + h}`);
        gridCommands.push(`M${x},${gridY} H${x + w}`);
    }
    document.getElementById('crop-grid-lines').setAttribute('d', gridCommands.join(' '));

    const setHandle = (pos, hx, hy) => {
        const handle = cropHandles.querySelector(`[data-pos="${pos}"]`);
        if (handle) {
            handle.removeAttribute('transform');
            handle.setAttribute('x', hx - 5);
            handle.setAttribute('y', hy - 5);
            handle.setAttribute('width', 10);
            handle.setAttribute('height', 10);
        }
    };
    setHandle('nw', x, y); setHandle('n', x + w/2, y); setHandle('ne', x + w, y);
    setHandle('w', x, y + h/2); setHandle('e', x + w, y + h/2);
    setHandle('sw', x, y + h); setHandle('s', x + w/2, y + h); setHandle('se', x + w, y + h);

    const setEdge = (pos, x1, y1, x2, y2) => {
        const edge = cropEdges.querySelector(`[data-pos="${pos}"]`);
        if (!edge) return;
        edge.setAttribute('x1', x1);
        edge.setAttribute('y1', y1);
        edge.setAttribute('x2', x2);
        edge.setAttribute('y2', y2);
    };
    setEdge('n', x, y, x + w, y);
    setEdge('e', x + w, y, x + w, y + h);
    setEdge('s', x, y + h, x + w, y + h);
    setEdge('w', x, y, x, y + h);
}

let isDraggingCrop = false;
let dragType = null;
let dragStartPos = { x: 0, y: 0 };
let dragStartRect = { x: 0, y: 0, width: 1, height: 1 };
let dragStartAngle = 0;
let dragStartGeom = null;
let dragStartCalibrationPoints = null;
let dragStartSprocketUV = null;
let dragCenter = { x: 0, y: 0 };
let activeCropPointerId = null;
let cropRotateAnchorRad = 0;
let cropRotateAnchorAngle = 0;
let cropRotateShiftFine = false;
const MIN_CROP_SIZE = 0.01;

function clampCropRect(rect) {
    const width = Math.min(1, Math.max(MIN_CROP_SIZE, rect.width));
    const height = Math.min(1, Math.max(MIN_CROP_SIZE, rect.height));
    return {
        x: Math.min(1 - width, Math.max(0, rect.x)),
        y: Math.min(1 - height, Math.max(0, rect.y)),
        width,
        height,
    };
}

cropOverlay.addEventListener('pointerdown', (e) => {
    // Space-drag and middle-button drag pan the image even when the pointer
    // starts inside the crop box. Leave those gestures for the viewport
    // handler; ordinary left-drag continues to edit the crop geometry.
    if (!isCropMode || e.button !== 0 || isSpacePressed) return;
    const target = e.target;

    if (target.classList.contains('crop-handle') && isCropMode) {
        dragType = target.getAttribute('data-pos');
    } else if (target.classList.contains('crop-edge') && isCropMode) {
        dragType = target.getAttribute('data-pos');
    } else if (target === cropBox && isCropMode) {
        dragType = 'box';
    } else if (target === rotateHandleOuter) {
        dragType = 'rotate';
    } else {
        return;
    }

    pushUndoState();
    isDraggingCrop = true; dragStartPos = { x: e.clientX, y: e.clientY };
    if (dragType === 'rotate') sliderDragActive = true;
    dragStartRect = clampCropRect(current_geom.crop_rect);
    dragStartAngle = currentFineRotationAngle();
    // Rotating re-anchors the crop and the film area, so a cancelled drag has to
    // put back the whole geometry, not just the angle.
    dragStartGeom = JSON.parse(JSON.stringify(current_geom));
    dragStartCalibrationPoints = cloneCalibrationPoints();
    dragStartSprocketUV = new Float32Array(currentSprocketUV);
    activeCropPointerId = e.pointerId;
    cropOverlay.setPointerCapture(e.pointerId);
    const rect = canvasWrapper.getBoundingClientRect();
    dragCenter = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    cropRotateAnchorRad = Math.atan2(
        dragStartPos.y - dragCenter.y,
        dragStartPos.x - dragCenter.x
    );
    cropRotateAnchorAngle = dragStartAngle;
    cropRotateShiftFine = e.shiftKey;
    cropGrid.style.opacity = '1';
    cropOverlay.classList.add('is-dragging');
    e.preventDefault();
});

window.addEventListener('pointermove', (e) => {
    if (!isDraggingCrop || e.pointerId !== activeCropPointerId) return;
    const renderRect = getRenderRect();
    const displayFrame = currentDisplayFrame();
    const dx = ((e.clientX - dragStartPos.x) / Math.max(1, renderRect.width)) * displayFrame.width;
    const dy = ((e.clientY - dragStartPos.y) / Math.max(1, renderRect.height)) * displayFrame.height;
    let newRect = { ...dragStartRect };

    if (dragType === 'box') {
        newRect.x = Math.min(1 - newRect.width, Math.max(0, newRect.x + dx));
        newRect.y = Math.min(1 - newRect.height, Math.max(0, newRect.y + dy));
    } else if (dragType === 'rotate') {
        const currentRad = Math.atan2(e.clientY - dragCenter.y, e.clientX - dragCenter.x);
        if (e.shiftKey !== cropRotateShiftFine) {
            cropRotateAnchorRad = currentRad;
            cropRotateAnchorAngle = currentFineRotationAngle();
            cropRotateShiftFine = e.shiftKey;
        }
        let deltaDeg = (currentRad - cropRotateAnchorRad) * (180 / Math.PI);
        while (deltaDeg > 180) deltaDeg -= 360;
        while (deltaDeg <= -180) deltaDeg += 360;
        if (cropRotateShiftFine) deltaDeg *= FINE_ROTATION_SHIFT_MULTIPLIER;
        applyFineRotationAngle(cropRotateAnchorAngle - deltaDeg);
        return;
    } else {
        const left = dragStartRect.x;
        const top = dragStartRect.y;
        const right = left + dragStartRect.width;
        const bottom = top + dragStartRect.height;
        if (dragType.includes('w')) {
            newRect.x = Math.min(right - MIN_CROP_SIZE, Math.max(0, left + dx));
            newRect.width = right - newRect.x;
        }
        if (dragType.includes('e')) {
            newRect.width = Math.min(1, Math.max(left + MIN_CROP_SIZE, right + dx)) - left;
        }
        if (dragType.includes('n')) {
            newRect.y = Math.min(bottom - MIN_CROP_SIZE, Math.max(0, top + dy));
            newRect.height = bottom - newRect.y;
        }
        if (dragType.includes('s')) {
            newRect.height = Math.min(1, Math.max(top + MIN_CROP_SIZE, bottom + dy)) - top;
        }
    }
    newRect = constrainCropResize(
        dragStartRect,
        newRect,
        dragType,
        activeNormalizedCropAspect(),
        MIN_CROP_SIZE
    );
    current_geom.crop_rect = clampCropRect(newRect); updateCropOverlay();
});

function finishCropDrag(e, persist) {
    if (!isDraggingCrop || e.pointerId !== activeCropPointerId) return;
    if (cropOverlay.hasPointerCapture(e.pointerId)) {
        cropOverlay.releasePointerCapture(e.pointerId);
    }
    const wasRotateDrag = dragType === 'rotate';
    isDraggingCrop = false;
    activeCropPointerId = null;
    if (wasRotateDrag) {
        sliderDragActive = false;
        histogramReadbackReady = false;
    }
    cropGrid.style.opacity = '';
    cropOverlay.classList.remove('is-dragging');
    if (!persist) {
        if (wasRotateDrag) {
            current_geom = NexFilmGeometry.normalizeGeometryState(dragStartGeom);
            calibrationPoints = cloneCalibrationPoints(dragStartCalibrationPoints);
            currentSprocketUV = new Float32Array(dragStartSprocketUV);
            updatePerspectiveUI();
            updateCanvasTransform();
        } else {
            current_geom.crop_rect = { ...dragStartRect };
        }
        updateCropOverlay();
        requestRender();
        return;
    }
    if (persist && activeId) {
        try {
            sendGeometrySync();
        } catch (err) { showToast("Crop failed: " + err, "error"); }
    }
}

window.addEventListener('pointerup', e => finishCropDrag(e, true));
window.addEventListener('pointercancel', e => finishCropDrag(e, false));

function batchTargetItems(mode) {
    const candidates = uniqueItemsByPath(Array.from(itemIndex.values()));
    return selectFilmAreaBatchTargets({
        items: candidates,
        activeId,
        selectedIds: selectedLibraryIds,
        mode,
    });
}

function refreshBatchTargetCounts() {
    const rollTargets = batchTargetItems('roll-unprocessed');
    const selectedTargets = batchTargetItems('selected');
    document.getElementById('batch-roll-count').textContent = String(rollTargets.length);
    document.getElementById('batch-selected-count').textContent = String(selectedTargets.length);
    const selectedRadio = document.querySelector('input[name="batch-target"][value="selected"]');
    selectedRadio.disabled = selectedTargets.length === 0;
    if (selectedRadio.checked && selectedRadio.disabled) {
        document.querySelector('input[name="batch-target"][value="roll-unprocessed"]').checked = true;
    }
}

function closeBatchApplyModal() {
    batchApplyModalContent.classList.add('scale-95');
    batchApplyModal.classList.add('opacity-0', 'pointer-events-none');
}

batchApplyButtons.forEach(button => button.addEventListener('click', () => {
    if (!activeId) return;
    refreshBatchTargetCounts();
    batchApplyModal.classList.remove('opacity-0', 'pointer-events-none');
    setTimeout(() => batchApplyModalContent.classList.remove('scale-95'), 10);
}));

btnCloseBatchApply.addEventListener('click', closeBatchApplyModal);
btnCancelBatchApply.addEventListener('click', closeBatchApplyModal);

btnConfirmBatchApply.addEventListener('click', async () => {
    const source = findKnownItem(activeId);
    const mode = document.querySelector('input[name="batch-target"]:checked')?.value || 'roll-unprocessed';
    const targets = batchTargetItems(mode);
    if (!source?.file_path || targets.length === 0) {
        showToast("No eligible target frames.", "info");
        return;
    }

    const previousLabel = btnConfirmBatchApply.textContent;
    btnConfirmBatchApply.disabled = true;
    btnConfirmBatchApply.textContent = i18nText('common.applying');
    try {
        // Batch Apply is an explicit commit point: persist the current draft
        // before the backend transaction reads its geometry as the source.
        if (isCalibrationMode && Array.isArray(calibrationPoints)) {
            current_geom.calibration_points = calibrationPoints.map(point => [...point]);
            current_geom.calibration_confirmed = true;
        }
        await persistGeometryQueued(activeId, current_geom);
        // Batch Apply always carries the frame's Film Area and film base. The
        // display endpoints stay with Copy Settings, so there is nothing to
        // choose here.
        const modules = ['film_area', 'base_color'];
        const result = await invoke('batch_copy_settings', {
            source: {
                frame_id: source.id,
                roll_id: source.roll_id || 'LOOSE_DEFAULT',
                file_path: source.file_path
            },
            targets: targets.map(item => ({
                frame_id: item.id,
                roll_id: item.roll_id || 'LOOSE_DEFAULT',
                file_path: item.file_path
            })),
            modules
        });
        closeBatchApplyModal();
        const warning = Array.isArray(result.warnings) ? result.warnings[0] : null;
        showToast(
            warning
                ? i18nText('batch.polarityProtected', { count: result.updated })
                : i18nText('batch.appliedWithOwnBase', { count: result.updated }),
            warning ? 'info' : 'success'
        );
    } catch (error) {
        console.error('Batch Apply failed', error);
        showToast("Batch Apply failed: " + error, "error");
    } finally {
        btnConfirmBatchApply.disabled = false;
        btnConfirmBatchApply.textContent = previousLabel;
    }
});

listen('settings_updated', (event) => {
    const targets = event.payload?.targets || [];
    for (const target of targets) {
        const matchedIds = new Set();
        const frameId = target.frame_id == null ? '' : String(target.frame_id);
        const direct = frameId
            ? (itemIndex.get(frameId) || allLibraryItems.find(item => item.id === frameId))
            : null;
        if (direct) {
            matchedIds.add(direct.id);
        } else {
            const rollId = target.roll_id || 'LOOSE_DEFAULT';
            const path = normalizePath(target.file_path);
            for (const candidate of itemIndex.values()) {
                if ((candidate.roll_id || 'LOOSE_DEFAULT') === rollId
                    && normalizePath(candidate.file_path) === path) {
                    matchedIds.add(candidate.id);
                }
            }
            for (const candidate of allLibraryItems) {
                if ((candidate.roll_id || 'LOOSE_DEFAULT') === rollId
                    && normalizePath(candidate.file_path) === path) {
                    matchedIds.add(candidate.id);
                }
            }
        }
        for (const id of matchedIds) {
            imageStates.delete(id);
            document.querySelectorAll(`.film-item[data-id="${CSS.escape(id)}"]`).forEach(element => {
                const elementRect = element.getBoundingClientRect();
                const stripRect = filmstripContainer.getBoundingClientRect();
                const visible = elementRect.right > stripRect.left && elementRect.left < stripRect.right;
                if (visible) element.classList.add('settings-updated');
            });
        }
    }
});

const btnCopySettings = document.getElementById('btn-copy-settings');
const btnPasteSettings = document.getElementById('btn-paste-settings');
const btnWbEyedropper = document.getElementById('btn-wb-eyedropper');

function closeCopySettingsModal() {
    copySettingsContent.classList.add('scale-95');
    copySettingsModal.classList.add('opacity-0', 'pointer-events-none');
    copySettingsModal.setAttribute('aria-hidden', 'true');
    btnCopySettings.focus();
}

function selectedCopySettings() {
    return copySettingOptions.filter(input => input.checked).map(input => input.value);
}

function updateCopySettingsSelectionState() {
    const selectedCount = selectedCopySettings().length;
    copySettingsCount.textContent = i18nText('copy.selectionCount', { count: selectedCount });

    copySettingsGroups.forEach(group => {
        const toggle = group.querySelector('.copy-settings-group-toggle');
        const options = Array.from(group.querySelectorAll('.copy-setting-option'));
        const checkedCount = options.filter(input => input.checked).length;
        toggle.checked = checkedCount === options.length;
        toggle.indeterminate = checkedCount > 0 && checkedCount < options.length;
    });
}

function setCopySettingsSelection(values) {
    const selected = new Set(values);
    copySettingOptions.forEach(input => { input.checked = selected.has(input.value); });
    updateCopySettingsSelectionState();
}

function getCopySettingsSourceLabel() {
    const item = findKnownItem(activeId);
    const frameElements = Array.from(document.querySelectorAll('#filmstrip-container .film-item'));
    const index = frameElements.findIndex(element => element.dataset.id === activeId);
    const frame = index >= 0 ? index + 1 : 1;
    const roll = allRolls.find(candidate => candidate.roll_id === item?.roll_id);
    const film = roll?.film_stock || item?.film_stock || i18nText('status.unknownFilm');
    return i18nText('copy.sourceLabel', { frame, film });
}

function openCopySettingsModal() {
    copySettingsSourceLabel.textContent = getCopySettingsSourceLabel();
    if (selectedCopySettings().length === 0) {
        if (!copySettingsPreset.value || copySettingsPreset.value === 'custom') {
            copySettingsPreset.value = 'tone';
        }
        copySettingsPreset.dispatchEvent(new Event('change'));
    } else {
        updateCopySettingsSelectionState();
    }
    copySettingsModal.classList.remove('opacity-0', 'pointer-events-none');
    copySettingsModal.setAttribute('aria-hidden', 'false');
    setTimeout(() => {
        copySettingsContent.classList.remove('scale-95');
        copySettingsContent.focus();
    }, 10);
}

btnCopySettings.addEventListener('click', () => {
    if (!activeId) return;
    openCopySettingsModal();
});

btnCloseCopySettings.addEventListener('click', closeCopySettingsModal);
btnCancelCopySettings.addEventListener('click', closeCopySettingsModal);
copySettingsModal.addEventListener('click', event => {
    if (event.target === copySettingsModal) closeCopySettingsModal();
});
copySettingsModal.addEventListener('keydown', event => {
    if (event.key === 'Escape') closeCopySettingsModal();
});

copySettingsGroups.forEach(group => {
    const toggle = group.querySelector('.copy-settings-group-toggle');
    toggle.addEventListener('change', () => {
        group.querySelectorAll('.copy-setting-option').forEach(input => {
            input.checked = toggle.checked;
        });
        updateCopySettingsSelectionState();
    });
});

copySettingOptions.forEach(input => input.addEventListener('change', () => {
    if (input.value === 'filmBase' && input.checked) {
        const densityLimitsOption = copySettingOptions.find(opt => opt.value === 'densityLimits');
        if (densityLimitsOption && !densityLimitsOption.checked) {
            densityLimitsOption.checked = true;
        }
    }
    updateCopySettingsSelectionState();
}));

btnCopySelectAll.addEventListener('click', () => {
    setCopySettingsSelection(copySettingOptions.map(input => input.value));
});

btnCopySelectNone.addEventListener('click', () => {
    setCopySettingsSelection([]);
});

copySettingsPreset.addEventListener('change', () => {
    const presets = {
        all: copySettingOptions.map(input => input.value),
        tone: [
            'filmBase', 'filmMode', 'densityLimits', 'printerRed', 'printerGreen', 'printerBlue',
            'temperature', 'tint', 'exposure', 'gamma', 'highlights', 'shadows',
            'contrast', 'saturation', 'curve', 'lut', 'lutOpacity', 'workingSpace'
        ],
        geometry: ['crop', 'rotateFlip', 'perspective']
    };
    setCopySettingsSelection(presets[copySettingsPreset.value] || []);
});

btnConfirmCopySettings.addEventListener('click', () => {
    if (!activeId) return;
    const settings = selectedCopySettings();
    if (settings.length === 0) {
        showToast("Select at least one setting.", "error");
        return;
    }
    if (settings.includes('sprocketPoint')) {
        completeLegacySprocketTargetColorFromProxy();
    }
    const params = saveCurrentState();
    if (!params) return;
    const extra = {
        base_density: currentBaseDensity.slice(),
        film_polarity: currentFilmPolarity,
        invert_active: currentFilmPolarity === 'negative'
            && Boolean(autoInvertAppliedActiveImage || proxyHasAnalyzedBase),
        base_source: currentPipelineState?.processing_report?.base_source || 'detected_film_base',
    };
    copiedSettings = createCopyPayload(params, current_geom, settings, extra);
    btnPasteSettings.disabled = false;
    closeCopySettingsModal();
    showToast(settings.length + " setting(s) copied.", "success");
});

btnPasteSettings.addEventListener('click', async () => {
    if (!activeId || !copiedSettings) return;
    const targetId = activeId;
    const targetToken = currentImageRequestToken;
    const targetIsCurrent = () =>
        targetId === activeId && targetToken === currentImageRequestToken;
    const previousParams = cloneSettingsValue(saveCurrentState());
    const previousGeom = cloneSettingsValue(current_geom);
    const {
        params: nextParams,
        geom: nextGeom,
        warnings: copyWarnings = [],
    } = mergeCopyPayload(
        previousParams,
        previousGeom,
        copiedSettings
    );
    const settings = new Set(copiedSettings.settings || copiedSettings.modules);
    const polarityProtected = copyWarnings.includes('film_polarity_mismatch');
    if (polarityProtected) {
        settings.delete('filmBase');
        settings.delete('densityLimits');
    }

    const geometryChanged = ['crop', 'rotateFlip', 'perspective'].some(setting => settings.has(setting));
    const sourceWasInverted = copiedSettings.extra?.invert_active !== false;
    const wasKeepingRollAnchorNegative = activeFrameKeepsRollAnchorNegative;
    let filmBaseNotice = null;
    pushUndoState();
    try {
        current_geom = nextGeom;
        updateUIFromParams(nextParams, nextGeom);
        if (currentFilmPolarity === 'positive') {
            currentInversionEnabled = false;
            proxyHasAnalyzedBase = false;
        }
        if (settings.has('lut')) {
            await restoreLutForImage(nextParams, { targetId, token: targetToken });
            if (!targetIsCurrent()) return;
        }
        // updateUIFromParams migrates a retired target colour and registers the
        // upgraded value in memory. Persist the same values instead of the
        // pre-migration copy, otherwise the next render would migrate them a
        // second time against a different proxy domain.
        const synchronizedParams = saveCurrentState() || nextParams;
        // Geometry and density limits are persisted before the film base is
        // installed: the backend measures this frame's own film base, and that
        // measurement has to use the Film Area the frame will render with.
        await updateBackendParams(targetId, synchronizedParams);
        if (!targetIsCurrent()) return;
        if (geometryChanged) await persistGeometryQueued(targetId, nextGeom);
        if (!targetIsCurrent()) return;
        if (currentFilmPolarity === 'negative'
            && !polarityProtected
            && settings.has('filmBase')
            && copiedSettings.extra?.base_density
            && sourceWasInverted) {
            // The film base belongs to one frame's own clear film. A base
            // measured on another frame of the Roll can sit a fifth of a
            // density unit away and print the whole frame red or cyan, so the
            // pasted figure is only a fallback for frames that cannot be
            // measured here. Decoding is required first, otherwise the
            // measurement is skipped and the copied value stays in place.
            try {
                await ensureProxyPrepared(targetId);
            } catch (error) {
                console.debug('Film base measurement skipped: the proxy is not ready yet', error);
            }
            if (!targetIsCurrent()) return;
            const generation = developOperationRevision;
            const applied = await invoke('apply_film_base', {
                id: targetId,
                generation,
                baseDensity: copiedSettings.extra.base_density.slice(),
            });
            if (!targetIsCurrent()) return;
            const appliedDensity = Array.isArray(applied?.base_density) && applied.base_density.length >= 3
                ? applied.base_density.slice(0, 3)
                : copiedSettings.extra.base_density.slice();
            currentBaseDensity = appliedDensity.map(value => Number(value) || 0);
            currentBaseColor = baseColorFromDensity(currentBaseDensity);
            autoInvertAppliedActiveImage = true;
            currentInversionEnabled = true;
            proxyHasAnalyzedBase = true;
            activeFrameKeepsRollAnchorNegative = false;
            proxyAnalyzedBaseIds.add(targetId);
            updatePolarityUI();
            if (applied && applied.measured_on_frame === false) {
                filmBaseNotice = i18nText('develop.pasteFilmBaseInherited');
            }
            if (wasKeepingRollAnchorNegative) {
                await reloadDevelopProxy(current_geom, {
                    showLoading: false,
                    expectedId: targetId,
                    expectedToken: targetToken,
                });
                if (!targetIsCurrent()) return;
            }
        }

        if (!targetIsCurrent()) return;
        updateCanvasTransform();
        requestRender();
        setBatchApplyDisabled(false);
        if (isCropMode) updateCropOverlay();
        if (currentFilmPolarity === 'positive' || proxyHasAnalyzedBase || currentInversionEnabled) {
            requestThumbnailSync();
        }
        showToast(
            filmBaseNotice
                || (polarityProtected ? i18nText('develop.pastePolarityProtected') : "Settings pasted."),
            filmBaseNotice || polarityProtected ? "info" : "success"
        );
    } catch (error) {
        if (!targetIsCurrent()) return;
        current_geom = previousGeom;
        updateUIFromParams(previousParams, previousGeom);
        await restoreLutForImage(previousParams, { targetId, token: targetToken });
        if (!targetIsCurrent()) return;
        const rollbackParams = saveCurrentState() || previousParams;
        try {
            await updateBackendParams(targetId, rollbackParams);
            if (!targetIsCurrent()) return;
            if (geometryChanged) await persistGeometryQueued(targetId, previousGeom);
        } catch (rollbackError) {
            console.error("Failed to roll back pasted settings", rollbackError);
        }
        if (!targetIsCurrent()) return;
        updateCanvasTransform();
        requestRender();
        showToast(`Could not paste settings: ${error}`, "error");
    }
});

btnWbEyedropper.addEventListener('click', () => {
    const nextActive = !isEyedropperActive;
    setEyedropperActive(nextActive);
    if (nextActive) {
        showToast("White Balance Eyedropper activated. Click on a neutral gray area.", "success");
    }
});

function bindPreviewCanvasInteractions() {
    if (!previewCanvas || previewCanvas.dataset.webglInteractionsBound === 'true') return;
    previewCanvas.dataset.webglInteractionsBound = 'true';
    previewCanvas.addEventListener('click', handlePreviewCanvasClick);
}

function handlePreviewCanvasClick(e) {
    if (!isEyedropperActive || !proxyPixels || !activeId
        || currentFilmMode === 'BW' || isSpacePressed || isPanning) return;
    if (currentFilmPolarity !== 'positive'
        && !(currentInversionEnabled && proxyHasAnalyzedBase)) return;
    if (proxyWidth <= 0 || proxyHeight <= 0) return;

    const rect = previewCanvas.getBoundingClientRect();
    const displayU = (e.clientX - rect.left) / rect.width;
    const displayV = (e.clientY - rect.top) / rect.height;
    if (displayU < 0 || displayU > 1 || displayV < 0 || displayV > 1) return;

    const orientedUv = NexFilmGeometry.displayPointToOriented(
        [displayU, displayV],
        currentDisplayFrame()
    );
    const perspectiveUv = NexFilmGeometry.mapPerspectivePoint(orientedUv, current_geom);
    const lensUv = perspectiveUv
        ? NexFilmGeometry.mapLensDistortionPoint(perspectiveUv, current_geom)
        : null;
    const sourceUv = lensUv
        ? NexFilmGeometry.mapOrientedPointToSource(
            lensUv,
            proxyWidth,
            proxyHeight,
            current_geom
        )
        : null;
    if (!sourceUv || sourceUv.some(value => !Number.isFinite(value) || value < 0 || value > 1)) return;

    const isLegacy = currentPipelineContract === 'legacy_v1'
        || currentProxyDomain === 'legacy_linear_srgb';
    const isCaptureCorrected = currentProxyDomain === 'relative_transmission_rgb';
    const decodeTransport = !isLegacy && !isCaptureCorrected;
    const toTransmission = decodeTransport
        ? sample => NexFilmColorScience.decodeProPhotoTransportSample(sample / 65535.0)
        : sample => sample / 65535.0;

    const px = Math.min(proxyWidth - 1, Math.floor(sourceUv[0] * proxyWidth));
    const py = Math.min(proxyHeight - 1, Math.floor(sourceUv[1] * proxyHeight));

    let sumR = 0, sumG = 0, sumB = 0;
    let count = 0;
    const radius = 2;
    for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
            const nx = px + dx;
            const ny = py + dy;
            if (nx >= 0 && nx < proxyWidth && ny >= 0 && ny < proxyHeight) {
                const idx = (ny * proxyWidth + nx) * 4;
                if (isCaptureCorrected) {
                    const aNorm = proxyPixels[idx + 3] / 65535.0;
                    if (aNorm < 0.5) continue;
                    const alpha = Math.max(aNorm, 1e-5);
                    sumR += toTransmission(proxyPixels[idx]) / alpha;
                    sumG += toTransmission(proxyPixels[idx + 1]) / alpha;
                    sumB += toTransmission(proxyPixels[idx + 2]) / alpha;
                } else {
                    sumR += toTransmission(proxyPixels[idx]);
                    sumG += toTransmission(proxyPixels[idx + 1]);
                    sumB += toTransmission(proxyPixels[idx + 2]);
                }
                count++;
            }
        }
    }

    if (count === 0) {
        setEyedropperActive(false);
        showToast("Unable to sample white balance from this area.", "error");
        return;
    }
    const avgR = sumR / count;
    const avgG = sumG / count;
    const avgB = sumB / count;
    const { dMin: effectiveDMin, dMax: effectiveDMax } = effectiveDensityEndpoints();
    const offsets = solveWhiteBalanceExposureOffsets({
        transmission: [avgR, avgG, avgB],
        baseDensity: currentBaseDensity,
        dMin: effectiveDMin,
        dMax: effectiveDMax,
        isLegacy,
        isPositive: currentFilmPolarity === 'positive',
        masterExposure: parseFloat(sliders.exposure.el.value) || 0,
        positivePreprocess: currentFilmPolarity === 'positive'
            ? normalizePositivePreprocess(currentPositivePreprocess)
            : null,
        positiveToDisplay: (!isLegacy && !isCaptureCorrected)
            ? currentPositiveToDisplay
            : null,
        negativeUnmix: (!isLegacy && !isCaptureCorrected && !currentCameraNativeDisplay && currentFilmPolarity !== 'positive' && currentHasNegativeUnmix) ? currentNegativeUnmix : null,
        unmixMidtoneGamma: (!isLegacy && !isCaptureCorrected && !currentCameraNativeDisplay && currentFilmPolarity !== 'positive' && currentHasNegativeUnmix) ? currentUnmixMidtoneGamma : null,
        maxOffset: CHANNEL_CONTROL_SCALE,
    });
    if (!offsets) {
        setEyedropperActive(false);
        showToast("Unable to sample white balance from this area.", "error");
        return;
    }

    const sliderValues = offsets.map(
        value => Math.max(-1, Math.min(1, value / CHANNEL_CONTROL_SCALE))
    );
    pushUndoState();
    sliders.expr.el.value = sliderValues[0];
    sliders.expg.el.value = sliderValues[1];
    sliders.expb.el.value = sliderValues[2];
    sliders.expr.val.textContent = sliderValues[0].toFixed(3);
    sliders.expg.val.textContent = sliderValues[1].toFixed(3);
    sliders.expb.val.textContent = sliderValues[2].toFixed(3);
    updateSliderTrack(sliders.expr.el);
    updateSliderTrack(sliders.expg.el);
    updateSliderTrack(sliders.expb.el);

    const sampledId = activeId;
    const generation = developOperationRevision;
    const paramsSnapshot = saveCurrentState();
    histogramReadbackReady = false;
    setEyedropperActive(false);
    requestRender();
    void updateBackendParams(sampledId, paramsSnapshot, generation)
        .then(() => {
            if (sampledId === activeId && generation === developOperationRevision) {
                requestThumbnailSync();
                showToast("White Balance updated.", "success");
            }
        })
        .catch(error => {
            if (String(error).includes('STALE_DEVELOPMENT_OPERATION')) return;
            console.error('Failed to save white balance', error);
            showToast('Could not save white balance: ' + error, 'error');
        });
}

// Contact sheet preview and high-quality export.
const CONTACT_SHEET_PREVIEW_WIDTH = 1800;
const CONTACT_SHEET_MAX_CANVAS_DIMENSION = 32767;
const CONTACT_SHEET_MAX_CANVAS_AREA = 268435456;
let contactSheetSession = null;
let contactSheetPreviewFrame = null;
let contactSheetExportInProgress = false;

function readContactSheetPreferences() {
    const saved = readExportPreferences().contactSheet || {};
    const format = saved.format === 'png' ? 'png' : 'jpeg';
    const resolution = [3000, 4500, 6000].includes(Number(saved.resolution))
        ? Number(saved.resolution)
        : 4500;
    return {
        format,
        resolution,
        quality: Math.min(100, Math.max(60, Number(saved.quality) || 95)),
        includeBorders: saved.includeBorders !== false,
    };
}

function collectContactSheetPreferences() {
    return {
        format: contactSheetFormat.value,
        resolution: Number(contactSheetResolution.value),
        quality: Number(contactSheetQuality.value),
        includeBorders: contactSheetIncludeBorders.checked,
    };
}

function persistContactSheetPreferences() {
    const preferences = readExportPreferences();
    preferences.outputDir = exportOutputDirectory;
    preferences.contactSheet = collectContactSheetPreferences();
    persistExportPreferences(preferences);
}

function contactSheetValidationMessage(validation) {
    const keys = {
        empty: 'contactSheet.filenameEmpty',
        invalidCharacters: 'contactSheet.filenameInvalidCharacters',
        trailingDotOrSpace: 'contactSheet.filenameTrailing',
        tooLong: 'contactSheet.filenameTooLong',
        reservedName: 'contactSheet.filenameReserved',
    };
    return keys[validation.code] ? i18nText(keys[validation.code]) : '';
}

function updateContactSheetControls() {
    const format = contactSheetFormat.value === 'png' ? 'png' : 'jpeg';
    const extension = contactSheetExtension(format);
    const validation = validateContactSheetFilename(contactSheetFilename.value, format);
    const validationMessage = contactSheetValidationMessage(validation);
    contactSheetFilenameExtension.textContent = `.${extension}`;
    contactSheetNamePreview.textContent = validation.filename
        || `.${extension}`;
    contactSheetFilename.setAttribute('aria-invalid', String(!validation.valid));
    contactSheetFilenameError.textContent = validationMessage;
    contactSheetQualityGroup.classList.toggle('is-disabled', format !== 'jpeg');
    contactSheetQuality.disabled = format !== 'jpeg' || contactSheetExportInProgress;
    contactSheetQualityValue.textContent = contactSheetQuality.value;
    contactSheetOutputDir.value = exportOutputDirectory;
    contactSheetOutputDir.title = exportOutputDirectory;
    btnExportContactSheetConfirm.disabled = contactSheetExportInProgress
        || !validation.valid
        || !exportOutputDirectory
        || !contactSheetSession
        || contactSheetSession.items.length === 0;
    btnExportContactSheetConfirm.title = !exportOutputDirectory
        ? i18nText('contactSheet.noOutputDir')
        : validationMessage;
}

function setContactSheetStatus(message, isError = false) {
    contactSheetExportStatus.textContent = message || '';
    contactSheetExportStatus.classList.toggle('is-error', Boolean(isError));
}

function loadContactSheetImage(source, fallbackMime = 'image/jpeg') {
    if (!source) return Promise.resolve(null);
    const value = String(source);
    const dataUrl = value.startsWith('data:')
        ? value
        : `data:${fallbackMime};base64,${value}`;
    return new Promise(resolve => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => resolve(null);
        image.src = dataUrl;
    });
}

function contactSheetPreviewImageSource(item) {
    return item?.rendered_thumbnail_base64
        || item?.embedded_thumbnail_base64
        || item?.embedded_thumb_base64
        || item?.thumbnail_base64
        || '';
}

class ContactSheetExportError extends Error {
    constructor(message) {
        super(message);
        this.name = 'ContactSheetExportError';
    }
}

function contactSheetDrawOptions(session, canvasWidth, images, page) {
    return {
        format: session.roll?.format,
        canvasWidth,
        frameCount: session.items.length,
        borderless: !contactSheetIncludeBorders.checked,
        images,
        roll: session.roll,
        unknownFilm: i18nText('status.unknownFilm'),
        unknownDate: '',
        unknownCamera: i18nText('status.unknownCamera'),
        missingFrameLabel: i18nText('contactSheet.loadingPreview'),
        footerSummary: i18nText('contactSheet.footerSummary', {
            count: session.items.length,
            empty: page?.emptyFrames ?? 0,
        }),
    };
}

function renderContactSheetCanvas(canvas, session, canvasWidth, images) {
    const page = getContactSheetPageLayout({
        format: session.roll?.format,
        canvasWidth,
        frameCount: session.items.length,
        borderless: !contactSheetIncludeBorders.checked,
    });
    canvas.width = page.canvasWidth;
    canvas.height = Math.ceil(page.canvasHeight);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('2D canvas is unavailable');
    drawContactSheet(context, contactSheetDrawOptions(session, canvasWidth, images, page));
    return page;
}

function drawContactSheetPreview() {
    if (!contactSheetSession || contactSheetSession.loading || contactSheetSession.items.length === 0) return;
    const page = renderContactSheetCanvas(
        contactSheetPreviewCanvas,
        contactSheetSession,
        CONTACT_SHEET_PREVIEW_WIDTH,
        contactSheetSession.images
    );
    contactSheetPreviewStatus.textContent = i18nText('contactSheet.previewSummary', {
        count: contactSheetSession.items.length,
        rows: page.rows,
    });
    fitContactSheetPreviewCanvas();
}

function fitContactSheetPreviewCanvas() {
    const intrinsicWidth = contactSheetPreviewCanvas.width;
    const intrinsicHeight = contactSheetPreviewCanvas.height;
    const availableWidth = contactSheetPreviewScroll.clientWidth - 2;
    const availableHeight = contactSheetPreviewScroll.clientHeight - 2;
    const size = getContactSheetPreviewSize({
        intrinsicWidth,
        intrinsicHeight,
        availableWidth,
        availableHeight,
    });
    if (!size) return;
    contactSheetPreviewCanvas.style.width = `${size.width}px`;
    contactSheetPreviewCanvas.style.height = `${size.height}px`;
}

function scheduleContactSheetPreviewDraw() {
    if (contactSheetPreviewFrame !== null) cancelAnimationFrame(contactSheetPreviewFrame);
    contactSheetPreviewFrame = requestAnimationFrame(() => {
        contactSheetPreviewFrame = null;
        drawContactSheetPreview();
    });
}

async function loadContactSheetPreview(session) {
    try {
        const items = await invoke('get_roll_filmstrip', { rollId: session.roll.roll_id });
        if (contactSheetSession !== session) return;
        session.items = Array.isArray(items) ? items : [];
        contactSheetSubtitle.textContent = i18nText('contactSheet.rollSubtitle', {
            roll: session.roll.roll_id,
            count: session.items.length,
        });
        if (session.items.length === 0) {
            session.loading = false;
            contactSheetPreviewStatus.textContent = '';
            contactSheetPreviewEmpty.classList.remove('hidden');
            contactSheetPreviewCanvas.classList.add('hidden');
            updateContactSheetControls();
            return;
        }
        session.images = await Promise.all(session.items.map(async item => {
            const image = await loadContactSheetImage(contactSheetPreviewImageSource(item));
            return image;
        }));
        if (contactSheetSession !== session) return;
        session.loading = false;
        contactSheetPreviewEmpty.classList.add('hidden');
        contactSheetPreviewCanvas.classList.remove('hidden');
        contactSheetPreviewStatus.textContent = i18nText('contactSheet.previewLoaded', {
            count: session.items.filter((_, index) => Boolean(session.images[index])).length,
        });
        drawContactSheetPreview();
        updateContactSheetControls();
    } catch (error) {
        if (contactSheetSession !== session) return;
        session.loading = false;
        console.error('Contact sheet preview failed', error);
        contactSheetPreviewStatus.textContent = i18nText('contactSheet.previewFailed', { error });
        setContactSheetStatus(i18nText('contactSheet.previewFailed', { error }), true);
        updateContactSheetControls();
    }
}

function applyContactSheetPreferences() {
    const preferences = readContactSheetPreferences();
    contactSheetFormat.value = preferences.format;
    contactSheetResolution.value = String(preferences.resolution);
    contactSheetQuality.value = String(preferences.quality);
    contactSheetQualityValue.textContent = String(preferences.quality);
    contactSheetIncludeBorders.checked = preferences.includeBorders;
    contactSheetOutputDir.value = exportOutputDirectory;
}

function openContactSheetModal() {
    if (!historyRollViewId || contactSheetExportInProgress) return;
    const roll = allRolls.find(candidate => candidate.roll_id === historyRollViewId);
    if (!roll) return;
    const session = {
        roll,
        items: [],
        images: [],
        loading: true,
    };
    contactSheetSession = session;
    applyContactSheetPreferences();
    contactSheetFilename.value = createContactSheetFilenameStem(roll);
    setContactSheetStatus('');
    contactSheetPreviewStatus.textContent = i18nText('contactSheet.loadingPreview');
    contactSheetPreviewEmpty.classList.add('hidden');
    contactSheetPreviewCanvas.classList.remove('hidden');
    updateContactSheetControls();
    contactSheetModal.classList.remove('opacity-0', 'pointer-events-none');
    contactSheetModal.setAttribute('aria-hidden', 'false');
    setTimeout(() => {
        contactSheetModalContent.classList.remove('scale-95');
        contactSheetFilename.focus();
        contactSheetFilename.setSelectionRange(0, 0);
        contactSheetFilename.scrollLeft = 0;
    }, 10);
    void loadContactSheetPreview(session);
}

function closeContactSheetModal() {
    if (contactSheetExportInProgress) return;
    contactSheetSession = null;
    if (contactSheetPreviewFrame !== null) {
        cancelAnimationFrame(contactSheetPreviewFrame);
        contactSheetPreviewFrame = null;
    }
    contactSheetModalContent.classList.add('scale-95');
    contactSheetModal.classList.add('opacity-0', 'pointer-events-none');
    contactSheetModal.setAttribute('aria-hidden', 'true');
    const trigger = document.getElementById('btn-export-contact-sheet');
    if (trigger && !trigger.classList.contains('hidden')) trigger.focus();
}

function contactSheetCanvasIsSupported(width, height) {
    return width > 0
        && height > 0
        && width <= CONTACT_SHEET_MAX_CANVAS_DIMENSION
        && height <= CONTACT_SHEET_MAX_CANVAS_DIMENSION
        && width * height <= CONTACT_SHEET_MAX_CANVAS_AREA;
}

async function exportContactSheet() {
    if (contactSheetExportInProgress || !contactSheetSession) return;
    const session = contactSheetSession;
    const validation = validateContactSheetFilename(contactSheetFilename.value, contactSheetFormat.value);
    if (!validation.valid) {
        updateContactSheetControls();
        return;
    }
    if (!exportOutputDirectory) {
        setContactSheetStatus(i18nText('contactSheet.noOutputDir'), true);
        updateContactSheetControls();
        return;
    }

    const canvasWidth = Number(contactSheetResolution.value);
    const page = getContactSheetPageLayout({
        format: session.roll?.format,
        canvasWidth,
        frameCount: session.items.length,
        borderless: !contactSheetIncludeBorders.checked,
    });
    const canvasHeight = Math.ceil(page.canvasHeight);
    if (!contactSheetCanvasIsSupported(canvasWidth, canvasHeight)) {
        const message = i18nText('contactSheet.canvasTooLarge', {
            width: canvasWidth,
            height: canvasHeight,
        });
        setContactSheetStatus(message, true);
        showToast(message, 'error');
        return;
    }

    contactSheetExportInProgress = true;
    const controls = Array.from(contactSheetModalContent.querySelectorAll('input, select, button'));
    controls.forEach(control => { control.disabled = true; });
    btnExportContactSheetConfirm.textContent = i18nText('contactSheet.exporting');
    setContactSheetStatus(i18nText('contactSheet.exporting'));
    updateContactSheetControls();

    try {
        persistContactSheetPreferences();
        await flushPendingBackendSync();
        await flushDustCommitQueue();
        await geometrySyncChain.catch(() => {});
        if (activeProxyIsFull) captureActiveCanvasThumbnail();
        await flushPendingThumbnail();

        const highQualityImages = [];
        for (let index = 0; index < session.items.length; index += 1) {
            const item = session.items[index];
            const slot = page.slots[index];
            const targetLongEdge = Math.ceil(Math.max(slot.width, slot.height) * 1.25);
            setContactSheetStatus(i18nText('contactSheet.renderingFrame', {
                current: index + 1,
                total: session.items.length,
            }));
            let result;
            try {
                result = await invoke('render_contact_sheet_frame', {
                    frameId: item.id,
                    targetLongEdge,
                });
            } catch (error) {
                throw new ContactSheetExportError(i18nText('contactSheet.frameRenderFailed', {
                    current: index + 1,
                    error,
                }));
            }
            const image = await loadContactSheetImage(result?.dataUrl || result?.data_url, 'image/png');
            if (!image) {
                throw new ContactSheetExportError(i18nText('contactSheet.frameRenderFailed', {
                    current: index + 1,
                    error: i18nText('contactSheet.loadingPreview'),
                }));
            }
            highQualityImages.push(image);
        }

        if (contactSheetSession !== session) throw new Error('Contact sheet dialog was closed');
        setContactSheetStatus(i18nText('contactSheet.compositing'));
        await new Promise(resolve => requestAnimationFrame(resolve));
        const outputCanvas = document.createElement('canvas');
        renderContactSheetCanvas(outputCanvas, session, canvasWidth, highQualityImages);
        const format = contactSheetFormat.value === 'png' ? 'png' : 'jpeg';
        const dataUrl = format === 'jpeg'
            ? outputCanvas.toDataURL('image/jpeg', Number(contactSheetQuality.value) / 100)
            : outputCanvas.toDataURL('image/png');
        const savedPath = await invoke('save_contact_sheet', {
            dataUrl,
            outputDir: exportOutputDirectory,
            filename: validation.filename,
            format,
            quality: Number(contactSheetQuality.value),
            conflictPolicy: 'unique',
        });
        const successMessage = i18nText('contactSheet.saved', { path: savedPath });
        setContactSheetStatus(successMessage);
        showToast(successMessage, 'success');
    } catch (error) {
        console.error('Contact sheet export failed', error);
        const message = error instanceof ContactSheetExportError
            ? error.message
            : i18nText('contactSheet.exportFailed', { error });
        setContactSheetStatus(message, true);
        showToast(message, 'error');
    } finally {
        contactSheetExportInProgress = false;
        controls.forEach(control => { control.disabled = false; });
        btnExportContactSheetConfirm.textContent = i18nText('contactSheet.export');
        updateContactSheetControls();
    }
}

document.getElementById('btn-export-contact-sheet').addEventListener('click', openContactSheetModal);
btnCloseContactSheet.addEventListener('click', closeContactSheetModal);
btnCancelContactSheet.addEventListener('click', closeContactSheetModal);
contactSheetModal.addEventListener('click', event => {
    if (event.target === contactSheetModal) closeContactSheetModal();
});
contactSheetModal.addEventListener('keydown', event => {
    if (event.key === 'Escape') closeContactSheetModal();
});
btnChooseContactSheetDir.addEventListener('click', async () => {
    const selected = await invoke('select_export_dir').catch(error => {
        showToast('Could not choose an output folder: ' + error, 'error');
        return null;
    });
    if (!selected) return;
    exportOutputDirectory = selected;
    persistContactSheetPreferences();
    updateContactSheetControls();
});
contactSheetFilename.addEventListener('input', updateContactSheetControls);
contactSheetFormat.addEventListener('change', () => {
    updateContactSheetControls();
    persistContactSheetPreferences();
});
contactSheetResolution.addEventListener('change', persistContactSheetPreferences);
contactSheetQuality.addEventListener('input', () => {
    contactSheetQualityValue.textContent = contactSheetQuality.value;
    persistContactSheetPreferences();
});
contactSheetIncludeBorders.addEventListener('change', () => {
    persistContactSheetPreferences();
    scheduleContactSheetPreviewDraw();
});
btnExportContactSheetConfirm.addEventListener('click', exportContactSheet);
contactSheetPreviewScroll.addEventListener('wheel', event => {
    if (!event.shiftKey || event.deltaY === 0) return;
    event.preventDefault();
    contactSheetPreviewScroll.scrollLeft += event.deltaY;
}, { passive: false });
window.addEventListener('resize', () => {
    if (contactSheetSession && !contactSheetSession.loading) {
        fitContactSheetPreviewCanvas();
    }
});

function updateCalibrationPolygon() {
    if (!isCalibrationMode) return;
    const svg = document.getElementById('calibration-svg');
    const polygon = document.getElementById('calibration-polygon');
    const grid = document.getElementById('calibration-grid');
    const handles = document.querySelectorAll('.calib-handle');
    const dots = document.querySelectorAll('.calib-dot');
    const edgeHandles = document.querySelectorAll('.calib-edge-handle');
    const edgeDots = document.querySelectorAll('.calib-edge-dot');
    const svgRect = svg.getBoundingClientRect();
    // getBoundingClientRect() includes the wrapper's zoom transform. SVG
    // coordinates, however, are laid out in the untransformed CSS viewport.
    // Mixing the two makes a second drag after zoom jump to the wrong corner.
    const svgWidth = svg.clientWidth || Number.parseFloat(getComputedStyle(svg).width) || 0;
    const svgHeight = svg.clientHeight || Number.parseFloat(getComputedStyle(svg).height) || 0;
    if (!svgRect.width || !svgRect.height || !svgWidth || !svgHeight) {
        requestAnimationFrame(updateCalibrationPolygon);
        return;
    }
    // Film-area points are stored in the oriented frame. Drawing them straight
    // into the canvas only happens to be right while the canvas shows that whole
    // frame; after a crop the finished view is narrower, so the points are
    // converted through the frame the canvas is actually showing.
    const displayFrame = currentDisplayFrame();

    let pointsStr = '';
    const pts = [];
    calibrationPoints.forEach((p, i) => {
        const displayPoint = NexFilmGeometry.orientedPointToDisplay(p, displayFrame);
        const cx = displayPoint[0] * svgWidth;
        const cy = displayPoint[1] * svgHeight;
        pts.push({x: cx, y: cy});
        pointsStr += `${cx},${cy} `;
        if (handles[i]) {
            handles[i].setAttribute('cx', cx);
            handles[i].setAttribute('cy', cy);
        }
        if (dots[i]) {
            dots[i].setAttribute('cx', cx);
            dots[i].setAttribute('cy', cy);
        }
    });
    polygon.setAttribute('points', pointsStr.trim());

    if (pts.length === 4) {
        const lerp = (p1, p2, t) => ({x: p1.x + (p2.x - p1.x) * t, y: p1.y + (p2.y - p1.y) * t});

        calibrationEdgeIndices.forEach(([startIndex, endIndex], edgeIndex) => {
            const start = pts[startIndex];
            const end = pts[endIndex];
            const edgeHandle = edgeHandles[edgeIndex];
            const edgeDot = edgeDots[edgeIndex];
            if (edgeHandle) {
                edgeHandle.setAttribute('x1', start.x);
                edgeHandle.setAttribute('y1', start.y);
                edgeHandle.setAttribute('x2', end.x);
                edgeHandle.setAttribute('y2', end.y);
            }
            if (edgeDot) {
                edgeDot.setAttribute('cx', (start.x + end.x) / 2);
                edgeDot.setAttribute('cy', (start.y + end.y) / 2);
            }
        });
        
        const top1 = lerp(pts[0], pts[1], 1/3);
        const top2 = lerp(pts[0], pts[1], 2/3);
        const bot1 = lerp(pts[3], pts[2], 1/3);
        const bot2 = lerp(pts[3], pts[2], 2/3);
        
        const left1 = lerp(pts[0], pts[3], 1/3);
        const left2 = lerp(pts[0], pts[3], 2/3);
        const right1 = lerp(pts[1], pts[2], 1/3);
        const right2 = lerp(pts[1], pts[2], 2/3);
        
        grid.setAttribute('d', `
            M ${top1.x} ${top1.y} L ${bot1.x} ${bot1.y}
            M ${top2.x} ${top2.y} L ${bot2.x} ${bot2.y}
            M ${left1.x} ${left1.y} L ${right1.x} ${right1.y}
            M ${left2.x} ${left2.y} L ${right2.x} ${right2.y}
        `);
    }
}

function cloneCalibrationPoints(points = calibrationPoints) {
    return points.map(point => [Number(point[0]), Number(point[1])]);
}

function filmAreaAspectValue() {
    const [width, height] = filmAreaAspectLock.split(':').map(Number);
    return Number.isFinite(width) && Number.isFinite(height) && height > 0
        ? width / height
        : null;
}

function updateFilmAreaAspectButtons() {
    document.querySelectorAll('[data-film-aspect]').forEach(button => {
        const active = button.dataset.filmAspect === filmAreaAspectLock;
        button.classList.toggle('is-active', active);
        button.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
}

function setFilmAreaAspectLock(value, snap = true) {
    filmAreaAspectLock = ['3:2', '1:1', '6:7'].includes(value) ? value : 'free';
    updateFilmAreaAspectButtons();
    const targetAspect = filmAreaAspectValue();
    if (!snap || !targetAspect || !isCalibrationMode) return;
    const svg = document.getElementById('calibration-svg');
    const locked = NexFilmGeometry.aspectLockedCalibrationQuad(
        calibrationPoints,
        targetAspect,
        [svg.clientWidth, svg.clientHeight]
    );
    if (locked) setCalibrationDraft(locked);
}

document.querySelectorAll('[data-film-aspect]').forEach(button => {
    button.addEventListener('click', () => {
        if (!isCalibrationMode) return;
        calibrationRevision++;
        pushUndoState();
        setFilmAreaAspectLock(button.dataset.filmAspect, true);
    });
});

function setCalibrationDraft(points) {
    if (!NexFilmGeometry.isValidCalibrationQuad(points)) return false;
    calibrationPoints = cloneCalibrationPoints(points);
    setBatchApplyDisabled(false);

    if (!calibrationRAF) {
        calibrationRAF = requestAnimationFrame(() => {
            updateCalibrationPolygon();
            calibrationRAF = null;
        });
    }
    return true;
}

document.getElementById('calibration-svg').addEventListener('pointerdown', (e) => {
    if (!isCalibrationMode) return;
    const target = e.target;
    const isCorner = target.classList.contains('calib-handle');
    const isEdge = target.classList.contains('calib-edge-handle');
    const isBody = target.id === 'calibration-polygon';
    if (!isCorner && !isEdge && !isBody) {
        return;
    }

    calibrationRevision++;
    e.preventDefault();
    e.stopPropagation();
    if (target.setPointerCapture) target.setPointerCapture(e.pointerId);
    calibrationDragState = {
        type: isCorner ? 'corner' : (isEdge ? 'edge' : 'move'),
        index: isCorner
            ? Number(target.dataset.idx)
            : (isEdge ? Number(target.dataset.edge) : -1),
        pointerId: e.pointerId,
        target,
        startClient: [e.clientX, e.clientY],
        startPoints: cloneCalibrationPoints()
    };
});

let calibrationRAF = null;
window.addEventListener('pointermove', (e) => {
    const drag = calibrationDragState;
    if (!isCalibrationMode || !drag || drag.pointerId !== e.pointerId) return;
    e.preventDefault();

    const svgRect = document.getElementById('calibration-svg').getBoundingClientRect();
    if (!svgRect.width || !svgRect.height) return;
    const candidate = cloneCalibrationPoints(drag.startPoints);
    const displayFrame = currentDisplayFrame();
    const toOriented = point => NexFilmGeometry.displayPointToOriented(point, displayFrame);

    if (drag.type === 'move') {
        const displayPoints = drag.startPoints.map(point =>
            NexFilmGeometry.orientedPointToDisplay(point, displayFrame)
        );
        const moved = NexFilmGeometry.translateCalibrationQuad(
            displayPoints,
            [e.clientX - drag.startClient[0], e.clientY - drag.startClient[1]],
            [svgRect.width, svgRect.height]
        );
        if (moved) setCalibrationDraft(moved.map(toOriented));
        return;
    }

    const targetAspect = filmAreaAspectValue();
    if (drag.type === 'corner') {
        const pointer = [
            Math.max(0, Math.min(1, (e.clientX - svgRect.left) / svgRect.width)),
            Math.max(0, Math.min(1, (e.clientY - svgRect.top) / svgRect.height))
        ];
        if (targetAspect) {
            const displayPoints = drag.startPoints.map(point =>
                NexFilmGeometry.orientedPointToDisplay(point, displayFrame)
            );
            const resized = NexFilmGeometry.resizeCalibrationCornerLocked(
                displayPoints,
                drag.index,
                pointer,
                [svgRect.width, svgRect.height],
                targetAspect
            );
            if (resized) setCalibrationDraft(resized.map(toOriented));
            return;
        }
        candidate[drag.index] = toOriented(pointer);
        setCalibrationDraft(candidate);
        return;
    }

    const pointerDeltaX = e.clientX - drag.startClient[0];
    const pointerDeltaY = e.clientY - drag.startClient[1];
    // Edge drags work in the space the overlay is drawn in, then map back into
    // the oriented frame the geometry is stored in.
    const displayPoints = drag.startPoints.map(point =>
        NexFilmGeometry.orientedPointToDisplay(point, displayFrame)
    );
    const translated = targetAspect
        ? NexFilmGeometry.resizeCalibrationEdgeLocked(
            displayPoints,
            drag.index,
            [pointerDeltaX, pointerDeltaY],
            [svgRect.width, svgRect.height],
            targetAspect
        )
        : NexFilmGeometry.translateCalibrationEdge(
            displayPoints,
            drag.index,
            [pointerDeltaX, pointerDeltaY],
            [svgRect.width, svgRect.height]
        );
    if (translated) setCalibrationDraft(translated.map(toOriented));
});

function finishCalibrationDrag(e, cancelled) {
    const drag = calibrationDragState;
    if (!drag || drag.pointerId !== e.pointerId) return;
    if (cancelled) setCalibrationDraft(drag.startPoints);
    if (drag.target.hasPointerCapture?.(e.pointerId)) {
        drag.target.releasePointerCapture(e.pointerId);
    }
    calibrationDragState = null;
}

window.addEventListener('pointerup', e => finishCalibrationDrag(e, false));
window.addEventListener('pointercancel', e => finishCalibrationDrag(e, true));

window.addEventListener('resize', () => {
    if (isCalibrationMode) updateCalibrationPolygon();
});

document.getElementById('btn-confirm-calibration').addEventListener('click', async () => {
    if (!activeId) return;
    if (!NexFilmGeometry.isValidCalibrationQuad(calibrationPoints)) {
        showToast(i18nText('errors.autoAreaFailed'), "error", {
            diagnostic: pipelineDiagnostic('auto_area', i18nText('errors.autoAreaFailed'), activeId),
        });
        return;
    }
    calibrationRevision++;
    pushUndoState();
    const previousGeom = JSON.parse(JSON.stringify(current_geom));
    current_geom.calibration_points = JSON.parse(JSON.stringify(calibrationPoints));
    current_geom.calibration_confirmed = true;
    saveCurrentState();
    try {
        await persistGeometryQueued(activeId, current_geom);
        exitCalibrationMode();
        // The new film area invalidates the cached proxy; re-prepare and
        // re-display without blocking so the canvas keeps showing the frame
        // through the transition instead of waiting for the next interaction.
        void ensureProxyDisplayed(activeId, { prepare: true, persistThumbnail: false }).catch(() => {});
        updateAutoInvertAvailability();
        setBatchApplyDisabled(false);
        showToast("Film area saved. Run Auto Invert when ready.", "success");
    } catch (e) {
        current_geom = previousGeom;
        saveCurrentState();
        console.error("Calibration failed", e);
        showToast("Failed to save film area.", "error", {
            diagnostic: pipelineDiagnostic('auto_area', e, activeId),
        });
    }
});

document.getElementById('btn-locate-file').addEventListener('click', async () => {
    if (!missingFileId) return;
    if (importInProgress || importDialogOpen) {
        showToast(i18nText('errors.waitImport'), 'error');
        return;
    }
    if (relocationIsBusy()) {
        showToast(i18nText('history.relocateBusy'), 'error');
        return;
    }
    const id = missingFileId;
    relocateDialogOpen = true;
    relocateInProgress = true;
    try {
        const newPath = await invoke('locate_missing_file', { id });
        if (newPath) {
            const relocatedItem = findKnownItem(id);
            const oldPath = relocatedItem?.file_path;
            const rollId = relocatedItem?.roll_id || 'LOOSE_DEFAULT';
            if (oldPath) {
                applyRelocationToLocalState(rollId, [{
                    old_path: oldPath,
                    new_path: newPath,
                }]);
            } else if (relocatedItem) {
                relocatedItem.file_path = newPath;
                relocatedItem.file_missing = false;
                upsertLibraryItem(relocatedItem);
            }
            clearMissingFileState(id);
            activeId = null; // force re-select
            pendingSelectId = null;
            await renderLibraryAndFilmstrip(false);
            await selectImage(id);
        }
    } catch(e) {
        if (e !== "Cancelled") showToast("Failed to locate file", "error");
    } finally {
        relocateDialogOpen = false;
        relocateInProgress = false;
    }
});

// Initialize on load
window.addEventListener('DOMContentLoaded', async () => {
    const loadingOverlay = document.createElement('div');
    loadingOverlay.id = 'startup-loading';
    loadingOverlay.className = 'absolute inset-0 bg-[#121214] z-50 flex flex-col items-center justify-center text-zinc-400 gap-4';
    loadingOverlay.innerHTML = `<svg class="animate-spin h-10 w-10 text-orange-500" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle><path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg><div class="tracking-widest text-sm uppercase font-bold text-zinc-300">${i18nText('develop.loadingLibrary')}</div>`;
    document.body.appendChild(loadingOverlay);

    try {
        [allRolls, allLibraryItems, calibrationProfiles, scannerProfiles] = await Promise.all([
            invoke('get_rolls'),
            invoke('get_filmstrip'),
            invoke('get_calibration_profiles'),
            invoke('get_scanner_profiles'),
        ]);
        selectedCalibrationProfileId = calibrationProfiles[0]?.profile.profile_id || null;
        rememberItems(allLibraryItems);
        await updateFilterSidebar();
        renderCalibrationWorkspace();
    } catch(e) { console.error("Init Error", e); }

    await renderLibraryAndFilmstrip();
    if (loadingOverlay) loadingOverlay.remove();
    void initializeUpdaterUi();
});

listen('import_progress', (event) => {
    const payload = event.payload;
    if (!importEventMatchesSession(payload)) return;

    // Handle initial "start" phase event from the backend
    if (payload.phase === 'start') {
        allLibraryItems.forEach(item => {
            if (item.status === 'importing' && !item.import_session_id) {
                item.import_session_id = activeImportSessionId;
            }
        });
        if (payload.total > 0) {
            totalImportCount = payload.total;
            currentImportCount = 0;
            initImportToast(payload.total, payload.session_id);
            const bar = document.getElementById('precache-bar');
            const txt = document.getElementById('precache-text');
            if (bar) bar.style.width = '0%';
            if (txt) txt.textContent = `0 / ${payload.total}`;
        }
        return;
    }

    // Find skeleton by matching file_path, or find real item by id
    const payloadIdentity = itemPathIdentity(payload);
    let item = allLibraryItems.find(i => i.status === 'importing' && itemPathIdentity(i) === payloadIdentity);
    let searchId = payload.id;
    const activeWasTransient = !!item && activeId === item.id;
    let appendedMissingItem = false;
    
    if (item) {
        searchId = item.id; // Keep track of the old skeleton id to update the DOM
        if (searchId !== payload.id) {
            itemIndex.delete(searchId);
        }
        item.id = payload.id;
        item.roll_id = payload.roll_id;
        item.thumbnail_base64 = payload.thumbnail_base64;
        item.embedded_thumbnail_base64 = payload.embedded_thumbnail_base64 || payload.thumbnail_base64;
        item.rendered_thumbnail_base64 = payload.rendered_thumbnail_base64 || null;
        item.thumbnail_kind = payload.thumbnail_kind || (item.rendered_thumbnail_base64 ? 'rendered' : 'embedded');
        item.file_path = payload.file_path;
        if (payload.film_polarity === 'positive' || payload.film_polarity === 'negative') {
            item.film_polarity = payload.film_polarity;
            item.inversion_enabled = Boolean(payload.inversion_enabled);
        }
        item.status = 'done';
        item.import_session_id = activeImportSessionId;
        if (payload.roll_id && payload.roll_id === currentRollViewId && isRollEditing) {
            item.in_working_set = true;
        }
    } else {
        item = allLibraryItems.find(i => i.id === payload.id);
        if (item) {
            item.thumbnail_base64 = payload.thumbnail_base64;
            item.embedded_thumbnail_base64 = payload.embedded_thumbnail_base64 || payload.thumbnail_base64;
            item.rendered_thumbnail_base64 = payload.rendered_thumbnail_base64 || null;
            item.thumbnail_kind = payload.thumbnail_kind || (item.rendered_thumbnail_base64 ? 'rendered' : 'embedded');
            item.roll_id = payload.roll_id;
            item.file_path = payload.file_path;
            if (payload.film_polarity === 'positive' || payload.film_polarity === 'negative') {
                item.film_polarity = payload.film_polarity;
                item.inversion_enabled = Boolean(payload.inversion_enabled);
            }
            item.import_session_id = activeImportSessionId;
            if (payload.roll_id && payload.roll_id === currentRollViewId && isRollEditing) {
                item.in_working_set = true;
            }
        } else {
            if (payload.roll_id && payload.roll_id === currentRollViewId && isRollEditing) {
                payload.in_working_set = true;
            }
            payload.import_session_id = activeImportSessionId;
            allLibraryItems.push(payload);
            item = payload;
            appendedMissingItem = true;
        }
    }
    rememberItem(item);
    allLibraryItems = uniqueItemsByPath(allLibraryItems);

    if (activeWasTransient) {
        // A user may have double-clicked an importing skeleton before the
        // backend assigned its real ID. Invalidate that request and reopen the
        // committed item instead of leaving the stale temporary ID active.
        currentImageRequestToken++;
        activeId = null;
        pendingSelectId = null;
        resetDevelopViewport();
        void selectImage(payload.id);
    }

    // Update DOM matching the skeleton id (or real id)
    document.querySelectorAll(`.film-item[data-id="${searchId}"], .library-item[data-id="${searchId}"]`).forEach(el => {
        el.dataset.id = payload.id; // Correct the DOM id to real UUID
        el.classList.remove('importing');
        
        const skeleton = el.querySelector('.animate-pulse');
        if (skeleton) skeleton.remove();
        
        let img = el.querySelector('img');
        if (!img) {
            img = document.createElement('img');
            el.appendChild(img);
        }
        
        img.dataset.imgId = payload.id; // Correct img data-id
        setImageElementThumbnail(img, payload.thumbnail_base64);
        
        // Ensure onclick uses the real ID now
        if (el.classList.contains('film-item')) {
            el.onclick = event => {
                selectImage(payload.id);
                const orderedIds = Array.from(filmstripContainer.querySelectorAll('.film-item[data-id]'))
                    .map(element => element.dataset.id);
                updateImageSelection(payload.id, event, orderedIds, `filmstrip:${currentRollViewId || 'loose'}`);
            };
        }
    });
    
    if (Number.isFinite(payload.total) && payload.total > 0) {
        totalImportCount = payload.total;
    }
    if (Number.isFinite(payload.processed)) {
        currentImportCount = Math.max(currentImportCount, payload.processed);
        const bar = document.getElementById('precache-bar');
        const txt = document.getElementById('precache-text');
        const pct = totalImportCount > 0 ? (currentImportCount / totalImportCount) * 100 : 0;
        if (bar) bar.style.width = `${pct}%`;
        if (txt) txt.textContent = `${currentImportCount} / ${totalImportCount}`;
    }
    if (appendedMissingItem && currentView === 'library') {
        renderLibraryAndFilmstrip(true);
    }
});

listen('import_error', (event) => {
    const payload = event.payload || {};
    if (!importEventMatchesSession(payload)) return;
    const failedPaths = new Set((payload.file_paths || []).map(normalizePath));
    const failedIds = new Set();
    allLibraryItems = allLibraryItems.filter(item => {
        const sameRoll = !payload.roll_id || item.roll_id === payload.roll_id;
        const failed = item.status === 'importing'
            && sameRoll
            && failedPaths.has(normalizePath(item.file_path));
        if (failed && item.id) failedIds.add(item.id);
        return !failed;
    });
    failedIds.forEach(id => {
        itemIndex.delete(id);
        selectedLibraryIds.delete(id);
        document.querySelectorAll(
            `#filmstrip-container .film-item[data-id="${id}"], .library-item[data-id="${id}"]`
        ).forEach(element => element.remove());
    });

    importFailedCount += failedPaths.size;
    if (Number.isFinite(payload.processed)) {
        currentImportCount = Math.max(currentImportCount, payload.processed);
    }
    if (Number.isFinite(payload.total) && payload.total > 0) {
        totalImportCount = payload.total;
    }
    const bar = document.getElementById('precache-bar');
    const txt = document.getElementById('precache-text');
    const pct = totalImportCount > 0 ? (currentImportCount / totalImportCount) * 100 : 0;
    if (bar) bar.style.width = `${pct}%`;
    if (txt) txt.textContent = `${currentImportCount} / ${totalImportCount} (${i18nText('import.failedSuffix', { count: importFailedCount })})`;
    const importError = payload.message || 'database persistence failed';
    showToast(`Import failed: ${importError}`, 'error', {
        diagnostic: importDiagnostic(payload.file_paths || [], importError),
    });
    if (currentView === 'develop') {
        libraryViewNeedsRefresh = true;
    } else {
        renderLibraryAndFilmstrip(true);
    }
});

listen('import_polarity_updated', (event) => {
    const payload = event.payload || {};
    if (!importEventMatchesSession(payload)) return;
    const polarity = payload.polarity === 'positive' ? 'positive' : 'negative';
    const ids = new Set(Array.isArray(payload.frame_ids) ? payload.frame_ids : []);
    if (payload.roll_id) {
        const roll = allRolls.find(candidate => candidate.roll_id === payload.roll_id);
        if (roll) roll.film_polarity = polarity;
    }
    const applyToItem = (item) => {
        if (!item || !ids.has(item.id)) return;
        item.film_polarity = polarity;
        item.inversion_enabled = false;
        liveThumbnailById.delete(item.id);
        const indexed = itemIndex.get(item.id);
        if (indexed) {
            indexed.film_polarity = polarity;
            indexed.inversion_enabled = false;
        }
    };
    allLibraryItems.forEach(applyToItem);
    ids.forEach(id => applyToItem(itemIndex.get(id)));
    if (activeId && ids.has(activeId)) {
        if (polarity === 'positive' && isCalibrationMode) exitCalibrationMode();
        currentFilmPolarity = polarity;
        currentInversionEnabled = false;
        autoInvertAppliedActiveImage = polarity === 'positive';
        resetLocalDensityDefaults(polarity);
        proxyHasAnalyzedBase = false;
        activeFrameKeepsRollAnchorNegative = false;
        imageStates.delete(activeId);
        histogramReadbackReady = false;
        updatePolarityUI();
        updateDustModeAvailability();
        if (!activeProxyIsFull || !proxyPixels) {
            void ensureProxyDisplayed(activeId, { persistThumbnail: false }).catch(() => {});
        } else {
            revealPreviewCanvasIfReady(activeId);
            renderWebGL();
            requestRender();
        }
    }
});

listen('import_complete', async (event) => {
    const payload = event.payload || {};
    if (!importEventMatchesSession(payload)) return;
    const completedSessionId = payload.session_id === undefined || payload.session_id === null
        ? null
        : String(payload.session_id);
    markImportSessionCompleted(payload.session_id);
    const failedCount = Number(payload.failed) || importFailedCount;
    const importedPaths = Array.isArray(payload.imported_paths)
        ? uniqueImportPaths(payload.imported_paths)
        : [];
    const importRollId = payload.roll_id || currentRollViewId;
    const importSessionId = completedSessionId || activeImportSessionId;
    const activePaths = new Set([
        ...(currentImportSessionPaths || []),
        ...(activeImportViewPaths || []),
    ].map(normalizePath));
    const belongsToCompletedImport = (item) => {
        if (!item || item.status !== 'importing') return false;
        const sameSession = importSessionId !== null
            && item.import_session_id !== undefined
            && item.import_session_id !== null
            && String(item.import_session_id) === importSessionId;
        const sameRoll = !!importRollId && item.roll_id === importRollId;
        const samePath = activePaths.has(normalizePath(item.file_path));
        return sameSession || sameRoll || samePath;
    };
    const residualIds = new Set();
    allLibraryItems = allLibraryItems.filter(item => {
        if (belongsToCompletedImport(item)) {
            if (item.id) residualIds.add(item.id);
            return false;
        }
        return true;
    });
    for (const [id, item] of itemIndex.entries()) {
        if (belongsToCompletedImport(item)) residualIds.add(id);
    }
    allLibraryItems = uniqueItemsByPath(allLibraryItems);
    residualIds.forEach(id => {
        itemIndex.delete(id);
        liveThumbnailById.delete(id);
        selectedLibraryIds.delete(id);
    });
    document.querySelectorAll('#filmstrip-container .film-item.importing, .library-item.importing')
        .forEach(element => {
            if (residualIds.has(element.dataset.id) || !itemIndex.has(element.dataset.id)) {
                element.remove();
            }
        });
    if (activeImportViewPaths) {
        activeImportViewPaths = uniqueImportPaths([...activeImportViewPaths, ...importedPaths])
            .map(normalizePath);
    }
    if (currentImportSessionPaths) {
        currentImportSessionPaths = uniqueImportPaths([...currentImportSessionPaths, ...importedPaths])
            .map(normalizePath);
    }
    try {
        await fetchRolls();
        const completedRollId = payload.roll_id || currentRollViewId;
        const completedRollMissing = !!completedRollId
            && !allRolls.some(roll => roll.roll_id === completedRollId);
        if (currentRollViewId && !allRolls.some(roll => roll.roll_id === currentRollViewId)) {
            currentRollViewId = null;
            isRollEditing = false;
            currentImportSessionPaths = null;
        }
        if (completedRollMissing) {
            currentImportSessionPaths = null;
            activeImportViewPaths = null;
            libraryViewNeedsRefresh = true;
        }
    } catch (e) {
        console.error(e);
    }
    if (precacheToast) {
        const bar = document.getElementById('precache-bar');
        const txt = document.getElementById('precache-text');
        if (bar) bar.style.width = '100%';
        if (txt) {
            txt.textContent = failedCount > 0
                ? `${Math.max(0, totalImportCount - failedCount)} imported, ${failedCount} failed`
                : `${totalImportCount} / ${totalImportCount}`;
        }
        importToastHideTimer = setTimeout(() => {
            importToastHideTimer = null;
            restoreImportButtons({ clearToast: true });
        }, 800);
    } else {
        restoreImportButtons({ clearToast: true });
    }
    const autoDetectedPositiveCount = Number(payload.auto_detected_positive_count) || 0;
    if (autoDetectedPositiveCount > 0) {
        showToast(i18nText('import.autoDetectedPositive', { count: autoDetectedPositiveCount }), 'success');
    }
    if (currentView === 'develop') {
        try {
            const refreshedItems = await invoke('get_filmstrip');
            const fetchedIds = new Set(refreshedItems.map(item => item.id));
            const fetchedIdentities = new Set(refreshedItems.map(itemPathIdentity));
            const transientItems = allLibraryItems.filter(item =>
                item.transient_edit || item.in_working_set
            );
            const stillTransient = transientItems.filter(item =>
                !fetchedIds.has(item.id) && !fetchedIdentities.has(itemPathIdentity(item))
            );
            allLibraryItems = uniqueItemsByPath([...refreshedItems, ...stillTransient]);
            rememberItems(allLibraryItems);
            libraryViewNeedsRefresh = true;
            await renderLibraryAndFilmstrip(true);
        } catch (error) {
            console.error(error);
            libraryViewNeedsRefresh = true;
        }
    } else {
        libraryViewNeedsRefresh = false;
        renderLibraryAndFilmstrip(false);
    }
    if (pendingStripWorkbenchRollId
        && (!payload.roll_id || pendingStripWorkbenchRollId === payload.roll_id || pendingStripWorkbenchRollId === currentRollViewId)) {
        const pendingRollId = pendingStripWorkbenchRollId;
        pendingStripWorkbenchRollId = null;
        await openStripWorkbenchForRoll(pendingRollId);
    }
});

listen('tauri://file-drop-hover', (event) => {
    document.getElementById('drag-overlay').classList.remove('hidden');
});
listen('tauri://drag-enter', (event) => {
    document.getElementById('drag-overlay').classList.remove('hidden');
});

listen('tauri://file-drop-cancelled', (event) => {
    document.getElementById('drag-overlay').classList.add('hidden');
});
listen('tauri://drag-leave', (event) => {
    document.getElementById('drag-overlay').classList.add('hidden');
});

function clearImportToast() {
    if (importToastHideTimer !== null) {
        clearTimeout(importToastHideTimer);
        importToastHideTimer = null;
    }
    if (precacheToast) {
        precacheToast.remove();
        precacheToast = null;
    }
}

function restoreImportButtons({ clearToast = true } = {}) {
    importInProgress = false;
    activeImportSessionId = null;
    setImportManagementBusy(false);
    updateLibrarySelectionUI();
    btnImport.textContent = i18nText('actions.importRoll');
    btnImport.disabled = false;
    btnImportTriggers.forEach(btn => {
        btn.textContent = btn.dataset.i18n ? i18nText(btn.dataset.i18n) : (btn.dataset.originalText || i18nText('actions.importRoll'));
        btn.disabled = false;
    });
    if (clearToast) clearImportToast();
}

function initImportToast(count, sessionId = null) {
    if (importToastHideTimer !== null) {
        clearTimeout(importToastHideTimer);
        importToastHideTimer = null;
    }
    importInProgress = true;
    activeImportSessionId = sessionId === null || sessionId === undefined
        ? null
        : String(sessionId);
    setImportManagementBusy(true);
    totalImportCount = count;
    currentImportCount = 0;
    importFailedCount = 0;
    if (!precacheToast) {
        precacheToast = document.createElement('div');
        precacheToast.className = 'fixed bottom-4 right-4 bg-[#1C1C1E] border border-[#28282c] shadow-lg rounded p-4 z-50 flex flex-col gap-2 w-64';
        precacheToast.innerHTML = `
            <div class="text-[11px] font-bold tracking-wider text-zinc-300">${i18nText('develop.importingFrames')}</div>
            <div class="w-full h-1 bg-zinc-800 rounded overflow-hidden">
                <div class="h-full bg-blue-500 transition-all duration-300" id="precache-bar" style="width: 0%"></div>
            </div>
            <div class="text-[10px] text-zinc-500" id="precache-text">${i18nText('common.scanning')}</div>
        `;
        document.body.appendChild(precacheToast);
    }
}

const handleDrop = async (event) => {
    document.getElementById('drag-overlay').classList.add('hidden');
    if (importInProgress || importDialogOpen) {
        showToast('Wait for the current import to finish before starting another.', 'error');
        return;
    }
    const droppedPaths = uniqueImportPaths(event.payload.paths || event.payload)
        .filter(isSupportedImportPath);
    const paths = droppedPaths;
    if (paths.length > 0) {
        let transientIds = [];
        btnImport.textContent = i18nText('develop.importing');
        btnImport.disabled = true;
        btnImportTriggers.forEach(btn => {
            btn.dataset.originalText = btn.dataset.originalText || btn.textContent;
            btn.textContent = i18nText('develop.importing');
            btn.disabled = true;
        });
        initImportToast(paths.length);
        try {
            const roll = createLooseImportRoll(paths);
            await beginWorkingImport(roll.roll_id, paths);

            const tempItems = createImportTempItems(paths, roll.roll_id);
            transientIds = tempItems.map(item => item.id);
            rememberItems(tempItems);
            allLibraryItems = tempItems;
            await renderLibraryAndFilmstrip(true);

            await invoke('import_roll', { roll, paths, autoDetectPolarity: true });
            showToast(`Queued ${paths.length} file(s) for import`, 'success');
        } catch (error) {
            removeTransientItems(transientIds);
            resetWorkingLibrary();
            restoreImportButtons({ clearToast: true });
            await renderLibraryAndFilmstrip(true);
            showToast("Import failed: " + error, "error", {
                diagnostic: importDiagnostic(paths, error),
            });
        }
    } else if (droppedPaths.length > 0) {
        showToast("The dropped files are already imported.", "error");
    } else {
        showToast("No supported image files were dropped.", "error");
    }
};

listen('tauri://drag-drop', handleDrop);

document.getElementById('btn-export-roll').addEventListener('click', async () => {
    if (!currentRollViewId) { showToast('No active roll.', 'error'); return; }
    const currentRoll = allRolls.find(r => r.roll_id === currentRollViewId);
    if (!currentRoll) { showToast('The active roll no longer exists.', 'error'); return; }
    try {
        const rollItems = await invoke('get_roll_filmstrip', { rollId: currentRollViewId });
        const missingStateCount = rollItems.filter(item => item.state_available === false).length;
        const missingFileCount = rollItems.filter(item => item.file_missing).length;
        if (missingStateCount > 0) {
            showToast(`Cannot export this roll: ${missingStateCount} frame(s) have no persisted state.`, 'error');
            return;
        }
        if (missingFileCount > 0) {
            showToast(`Cannot export this roll: ${missingFileCount} source file(s) are missing.`, 'error');
            return;
        }
        if (rollItems.length === 0) {
            showToast('This roll has no images to export.', 'error');
            return;
        }
        rememberItems(rollItems);
        openExportModal(rollItems.map(item => item.id));
    } catch (error) {
        showToast('Could not load the roll for export: ' + error, 'error');
    }
});

let panX = 0, panY = 0, isPanning = false, startPanX = 0, startPanY = 0, isSpacePressed = false;
function resetDevelopViewTransform() {
    zoomLevel = 1.0;
    panX = 0;
    panY = 0;
    isPanning = false;
    startPanX = 0;
    startPanY = 0;
    updateZoomHud({ transient: true });
}

function resetDevelopViewport() {
    resetDevelopViewTransform();
    currentImageWidth = 1;
    currentImageHeight = 1;
    imageSizeIsProvisional = true;
}

window.addEventListener('keydown', e => {
    if (e.code !== 'Space') return;
    const target = e.target;
    const typing = target instanceof HTMLElement
        && (target.matches('input, textarea, select, [contenteditable="true"]')
            || target.isContentEditable);
    if (activeId && !typing) {
        // Prevent a focused toolbar button (notably Crop) from receiving the
        // browser's implicit Space click while Space-dragging the canvas.
        e.preventDefault();
        isSpacePressed = true;
        syncDustOverlayCursorClasses({ space: true, alt: Boolean(e.altKey) });
    }
});
window.addEventListener('keyup', e => {
    if (e.code === 'Space') {
        isSpacePressed = false;
        syncDustOverlayCursorClasses({ space: false, alt: Boolean(e.altKey) });
    }
});
window.addEventListener('blur', () => {
    isSpacePressed = false;
    isPanning = false;
    syncDustOverlayCursorClasses({ space: false, alt: false });
});

previewViewport.addEventListener('mousedown', e => {
    if (isSprocketPickerActive) {
        if (!gl || !activeId) return;
        const rect = previewCanvas.getBoundingClientRect();
        const displayU = (e.clientX - rect.left) / rect.width;
        const displayV = (e.clientY - rect.top) / rect.height;
        if (displayU >= 0 && displayU <= 1 && displayV >= 0 && displayV <= 1) {
            const orientedUv = NexFilmGeometry.displayPointToOriented(
                [displayU, displayV],
                currentDisplayFrame()
            );
            if (orientedUv.some(value => !Number.isFinite(value) || value < 0 || value > 1)) {
                return;
            }
            const perspectiveUv = NexFilmGeometry.mapPerspectivePoint(orientedUv, current_geom);
            if (!perspectiveUv) return;
            const lensUv = NexFilmGeometry.mapLensDistortionPoint(perspectiveUv, current_geom);
            if (!lensUv) return;
            
            pushUndoState();
            currentSprocketUV = new Float32Array(lensUv);
            currentSprocketTargetColor = null;
            currentSprocketTargetColorVersion = null;

            const sourceUv = NexFilmGeometry.mapOrientedPointToSource(
                lensUv,
                proxyWidth,
                proxyHeight,
                current_geom
            );
            const sampledTargetColor = sampleSprocketTargetColorFromProxy(sourceUv);
            if (sampledTargetColor) {
                currentSprocketTargetColor = sampledTargetColor;
                currentSprocketTargetColorVersion = PROPHOTO_TRANSPORT_TARGET_COLOR_VERSION;
            }

            const sampledId = activeId;
            const generation = developOperationRevision;
            const paramsSnapshot = saveCurrentState();
            setSprocketPickerActive(false);
            histogramReadbackReady = false;
            requestRender();
            void updateBackendParams(sampledId, paramsSnapshot, generation)
                .then(() => {
                    if (sampledId === activeId && generation === developOperationRevision) {
                        requestThumbnailSync();
                    }
                })
                .catch(error => {
                    if (String(error).includes('STALE_DEVELOPMENT_OPERATION')) return;
                    console.error('Failed to save sprocket sample', error);
                    showToast('Could not save sprocket sample: ' + error, 'error');
                });
        }
        return;
    }
    if (!activeId || isPerspectiveMode) return;
    // Crop handles own their drag gesture. Blank viewport space remains
    // available for panning the image and crop mask together.
    if (isCalibrationMode && e.target.closest?.('.calib-handle, .calib-edge-handle')) return;
    if (e.button === 0 || e.button === 1) {
        isPanning = true;
        startPanX = e.clientX - panX;
        startPanY = e.clientY - panY;
        e.preventDefault();
    }
});
window.addEventListener('mousemove', e => {
    if (!isPanning) return;
    panX = e.clientX - startPanX;
    panY = e.clientY - startPanY;
    updateCanvasTransform();
});
window.addEventListener('mouseup', event => {
    const wasPanning = isPanning;
    isPanning = false;
    if (wasPanning) {
        syncDustOverlayCursorClasses({
            space: isSpacePressed,
            alt: Boolean(event.altKey),
        });
    }
});
previewViewport.addEventListener('dblclick', e => {
    if (!activeId || isCropMode || isPerspectiveMode || isDustMode) return;
    if (isCalibrationMode && e.target.closest?.('.calib-handle, .calib-edge-handle')) return;
    e.preventDefault();
    resetDevelopViewTransform();
    updateCanvasTransform();
});

document.getElementById('menu-lang-toggle').addEventListener('click', () => {
    const nextLocale = i18n?.getLocale() === 'zh-CN' ? 'en' : 'zh-CN';
    i18n?.setLocale(nextLocale);
});
if (i18n) {
    i18n.onChange(() => {
        i18n.apply();
        updateDustModeAvailability();
        updateLibrarySelectionUI();
        renderDensityCalibrationState();
        renderCalibrationWorkspace();
        void renderDevelopCalibrationProfile();
        updateExportDialogState();
        if (typeof renderLibraryAndFilmstrip === 'function') renderLibraryAndFilmstrip(true);
    });
}
// The shipped workspace follows the light Figma reference by default.
// Respect an explicit dark preference when the user has already chosen it.
const savedTheme = localStorage.getItem('nexfilm-theme');
let isDarkTheme = savedTheme === 'dark';

function applyTheme(theme) {
    isDarkTheme = theme !== 'light';
    document.body.dataset.theme = isDarkTheme ? 'dark' : 'light';
    const brandMark = document.querySelector('.brand-mark');
    if (brandMark) {
        brandMark.src = isDarkTheme
            ? 'assets/design-reference/nexfilm-logo-dark.svg'
            : 'assets/design-reference/nexfilm-logo.svg';
    }
    const indicator = document.getElementById('theme-indicator');
    if (indicator) {
        indicator.textContent = isDarkTheme ? 'Theme: Dark' : 'Theme: Light';
    }
    const label = document.getElementById('theme-value') || document.getElementById('menu-theme-toggle')?.querySelector('span');
    if (label) label.textContent = i18nText(isDarkTheme ? 'theme.dark' : 'theme.light');
    localStorage.setItem('nexfilm-theme', isDarkTheme ? 'dark' : 'light');
    // The tone curve paints its own grid and has to follow the theme.
    drawToneCurve();
    refreshDustAccentColor();
    if (isDustMode) drawDustOverlay();
}

applyTheme(isDarkTheme ? 'dark' : 'light');
document.getElementById('menu-theme-toggle').addEventListener('click', () => {
    applyTheme(isDarkTheme ? 'light' : 'dark');
});

const menuGroups = Array.from(document.querySelectorAll('#native-menu-bar .menu-group'));

function closeApplicationMenus({ restoreFocus = false } = {}) {
    menuGroups.forEach(group => {
        const wasOpen = group.classList.contains('is-open');
        group.classList.remove('is-open');
        const trigger = group.querySelector('.menu-trigger');
        trigger?.setAttribute('aria-expanded', 'false');
        if (restoreFocus && wasOpen) trigger?.focus();
    });
}

menuGroups.forEach(group => {
    const trigger = group.querySelector('.menu-trigger');
    const items = Array.from(group.querySelectorAll('.menu-item'));
    trigger?.addEventListener('click', event => {
        event.stopPropagation();
        const shouldOpen = !group.classList.contains('is-open');
        closeApplicationMenus();
        group.classList.toggle('is-open', shouldOpen);
        trigger.setAttribute('aria-expanded', String(shouldOpen));
    });
    trigger?.addEventListener('keydown', event => {
        if (event.key !== 'ArrowDown') return;
        event.preventDefault();
        closeApplicationMenus();
        group.classList.add('is-open');
        trigger.setAttribute('aria-expanded', 'true');
        items[0]?.focus();
    });
    items.forEach(item => item.addEventListener('click', () => closeApplicationMenus()));
});

document.addEventListener('click', event => {
    if (!event.target.closest('#native-menu-bar .menu-group')) closeApplicationMenus();
});
document.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
        if (isEyedropperActive) setEyedropperActive(false);
        closeApplicationMenus({ restoreFocus: true });
    }
});

document.getElementById('menu-view-library')?.addEventListener('click', () => {
    activeImportViewPaths = null;
    switchView('library');
});
document.getElementById('menu-view-develop')?.addEventListener('click', () => switchView('develop'));
document.getElementById('menu-view-calibration')?.addEventListener('click', () => switchView('calibration'));
document.getElementById('menu-view-rolls')?.addEventListener('click', () => switchView('history'));
document.getElementById('menu-tools-strip-crop')?.addEventListener('click', () => {
    void openStripWorkbenchForSelection();
});
document.getElementById('menu-tools-export-annotations')?.addEventListener('click', async () => {
    const ids = currentView === 'develop' && activeId
        ? [activeId]
        : (selectedLibraryIds.size > 0 ? [...selectedLibraryIds] : []);
    const outputDir = await invoke('select_export_dir').catch(error => {
        showToast(i18nText('annotations.failed', { error }), 'error');
        return null;
    });
    if (!outputDir) return;
    showToast(i18nText('annotations.exporting'), 'info');
    try {
        await geometrySyncChain.catch(() => {});
        const result = await invoke('export_film_gate_annotations', {
            frame_ids: ids,
            output_dir: outputDir,
        });
        if (!result?.exported) {
            showToast(i18nText('annotations.nothing'), 'info');
            return;
        }
        showToast(i18nText('annotations.exported', {
            count: result.exported,
            path: result.root,
        }), 'success');
    } catch (error) {
        const message = String(error);
        if (/no manually confirmed film areas/i.test(message)) {
            showToast(i18nText('annotations.nothing'), 'info');
        } else {
            showToast(i18nText('annotations.failed', { error: message }), 'error');
        }
    }
});
document.getElementById('menu-view-reset')?.addEventListener('click', () => {
    resetDevelopViewTransform();
    if (currentView === 'develop') updateCanvasTransform();
});
document.getElementById('menu-about')?.addEventListener('click', async () => {
    const version = await getAppVersion();
    showToast(version ? `NexFilm Engine v${version}` : 'NexFilm Engine', 'info');
});

let updaterView = null;
let updaterCurrentVersion = '';
let updaterCheckInFlight = false;
let updaterManualCheckQueued = false;
let updaterBusyPoll = null;

function formatUpdaterDate(value) {
    if (!value) return '';
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return String(value);
    return parsed.toLocaleDateString();
}

function setUpdaterPill(mode, { version = '', percent = 0 } = {}) {
    if (!updatePill) return;
    updatePill.hidden = false;
    updatePill.classList.toggle('is-ready', mode === 'ready');
    updatePill.classList.toggle('is-error', mode === 'error');
    const normalizedPercent = Math.max(0, Math.min(100, Number(percent) || 0));
    if (updatePillTrack) updatePillTrack.hidden = mode !== 'downloading';
    if (updatePillBar) updatePillBar.style.width = `${normalizedPercent}%`;
    const label = mode === 'downloading'
        ? i18nText('updater.downloadPill', { version, percent: normalizedPercent })
        : mode === 'ready'
            ? i18nText('updater.readyPill')
            : mode === 'error'
                ? i18nText('updater.errorPill')
                : i18nText('updater.availablePill', { version });
    updatePillLabel.textContent = label;
    updatePill.setAttribute('aria-label', label);
}

function hideUpdaterPill() {
    if (updatePill) updatePill.hidden = true;
}

function updaterLocalActivityBusy() {
    return importInProgress
        || exportInProgress
        || Boolean(autoInvertRollProgress);
}

function updaterIsBusy(view = updaterView) {
    return Boolean(view?.busy) || updaterLocalActivityBusy();
}

function updaterDiagnosticText(view = updaterView) {
    return [
        'NexFilm updater',
        `current_version=${view?.currentVersion || updaterCurrentVersion || 'unknown'}`,
        `target_version=${view?.version || 'none'}`,
        `stage=${view?.errorStage || view?.mode || 'unknown'}`,
        `platform=${navigator.userAgent || 'unknown'}`,
        `error=${view?.error || 'none'}`,
    ].join('\n');
}

function clearUpdaterBusyPoll() {
    if (updaterBusyPoll !== null) {
        clearInterval(updaterBusyPoll);
        updaterBusyPoll = null;
    }
}

async function refreshUpdaterBusyState() {
    if (!updaterView || !['ready', 'installing'].includes(updaterView.mode)) return;
    try {
        const busy = await invoke('get_updater_busy_state');
        const nextBusy = Boolean(busy?.busy);
        if (nextBusy !== updaterView.busy || busy?.messageCode !== updaterView.busyCode) {
            updaterView.busy = nextBusy;
            updaterView.busyCode = busy?.messageCode || null;
            renderUpdaterModal();
        }
    } catch (error) {
        console.warn('Could not read updater busy state', error);
    }
}

function syncUpdaterBusyPoll() {
    const shouldPoll = updaterModal?.classList.contains('is-open')
        && updaterView?.mode === 'ready';
    if (shouldPoll && updaterBusyPoll === null) {
        updaterBusyPoll = setInterval(() => void refreshUpdaterBusyState(), 1200);
        void refreshUpdaterBusyState();
    } else if (!shouldPoll) {
        clearUpdaterBusyPoll();
    }
}

function updaterStatusText(view) {
    switch (view.mode) {
        case 'checking':
            return i18nText('updater.checking');
        case 'up_to_date':
            return i18nText('updater.upToDate');
        case 'available': {
            const published = formatUpdaterDate(view.date);
            return published
                ? `${i18nText('updater.available')} · ${i18nText('updater.published', { date: published })}`
                : i18nText('updater.available');
        }
        case 'downloading':
            return i18nText('updater.downloadingPercent', {
                percent: Math.max(0, Math.min(100, Number(view.percent) || 0)),
            });
        case 'ready':
            return i18nText('updater.ready');
        case 'installing':
            return i18nText('updater.installing');
        case 'error':
            return i18nText('updater.errorStatus', {
                error: view.error || i18nText('updater.unknownError'),
            });
        default:
            return i18nText('updater.idle');
    }
}

function renderUpdaterModal() {
    if (!updaterModal || !updaterView) return;
    const view = updaterView;
    const current = view.currentVersion || updaterCurrentVersion || '';
    const versions = view.version && view.version !== current
        ? `v${String(current).replace(/^v/i, '')}  →  v${String(view.version).replace(/^v/i, '')}`
        : current
            ? `v${String(current).replace(/^v/i, '')}`
            : '';
    updaterVersions.textContent = versions;
    updaterStatus.textContent = updaterStatusText(view);

    const showNotes = ['available', 'ready'].includes(view.mode);
    updaterNotes.hidden = !showNotes;
    updaterNotes.textContent = showNotes ? (view.notes || i18nText('updater.noNotes')) : '';

    const isError = view.mode === 'error';
    updaterDiagnostic.hidden = !isError;
    updaterDiagnostic.textContent = isError ? updaterDiagnosticText(view) : '';
    if (updaterLinkActions) updaterLinkActions.hidden = !isError;
    btnUpdateCopyDiagnostic.hidden = !isError;
    btnUpdateWebsite.hidden = !isError;
    btnUpdateGitHub.hidden = !isError;
    btnCloseUpdater.disabled = view.mode === 'installing';

    updaterBusyNote.hidden = !(updaterIsBusy(view) && ['ready', 'installing'].includes(view.mode));
    btnUpdateSnooze.hidden = !['available', 'ready'].includes(view.mode);
    btnUpdateSnooze.textContent = view.mode === 'ready'
        ? i18nText('updater.later')
        : i18nText('updater.remindLater');
    btnUpdateSkip.hidden = !['available', 'ready'].includes(view.mode);
    btnUpdateSkip.disabled = updaterIsBusy(view) || updaterCheckInFlight;

    let action = '';
    let label = '';
    let disabled = false;
    if (view.mode === 'available') {
        action = 'download';
        label = i18nText('updater.downloadInBackground');
    } else if (view.mode === 'ready') {
        action = 'install';
        label = i18nText('updater.restartAndInstall');
        disabled = updaterIsBusy(view) || updaterCheckInFlight;
    } else if (view.mode === 'up_to_date') {
        action = 'close';
        label = i18nText('actions.close');
    } else if (view.mode === 'error') {
        action = view.errorStage === 'download'
            ? 'download'
            : (['install', 'backup'].includes(view.errorStage) ? 'install' : 'check');
        label = i18nText('updater.retry');
    }
    btnUpdatePrimary.hidden = !action;
    btnUpdatePrimary.textContent = label;
    btnUpdatePrimary.disabled = disabled;
    btnUpdatePrimary.dataset.action = action;
    syncUpdaterBusyPoll();
}

function openUpdaterModal(view) {
    if (!updaterModal || !updaterModalContent) return;
    updaterView = view;
    updaterModal.classList.add('is-open');
    updaterModal.setAttribute('aria-hidden', 'false');
    renderUpdaterModal();
    requestAnimationFrame(() => {
        if (view.mode === 'ready' && !btnUpdatePrimary.hidden && !btnUpdatePrimary.disabled) {
            btnUpdatePrimary.focus();
        } else {
            updaterModalContent.focus();
        }
    });
}

function closeUpdaterModal() {
    if (!updaterModal) return;
    if (updaterView?.mode === 'installing') return;
    updaterModal.classList.remove('is-open');
    updaterModal.setAttribute('aria-hidden', 'true');
    clearUpdaterBusyPoll();
}

async function openManualUpdaterUrl(url) {
    try {
        await invoke('open_manual_download_url', { url });
    } catch (error) {
        showToast(i18nText('updater.openFailed', { error: diagnosticErrorText(error) }), 'error');
    }
}

async function copyUpdaterDiagnostic() {
    try {
        await writeClipboardText(updaterDiagnosticText());
        btnUpdateCopyDiagnostic.textContent = i18nText('diagnostics.copied');
        setTimeout(() => {
            if (btnUpdateCopyDiagnostic.isConnected) {
                btnUpdateCopyDiagnostic.textContent = i18nText('diagnostics.copy');
            }
        }, 1500);
    } catch (error) {
        btnUpdateCopyDiagnostic.textContent = i18nText('diagnostics.copyFailed');
        console.error('Could not copy updater diagnostics', error);
    }
}

async function runUpdaterCheck(manual = false) {
    const previousView = updaterView ? { ...updaterView } : null;
    const openCheckingOrReady = () => {
        openUpdaterModal(previousView?.mode === 'ready'
            ? previousView
            : {
                mode: 'checking',
                currentVersion: updaterCurrentVersion,
            });
    };
    if (updaterView?.mode === 'downloading' || updaterView?.mode === 'installing') {
        if (manual) openUpdaterModal(updaterView);
        return;
    }
    if (updaterCheckInFlight) {
        if (manual) {
            updaterManualCheckQueued = true;
            openCheckingOrReady();
        }
        return;
    }
    updaterCheckInFlight = true;
    if (manual) {
        openCheckingOrReady();
    }
    try {
        const result = await invoke('check_for_update', { manual });
        if (updaterView?.mode === 'installing') return;
        updaterCurrentVersion = result.currentVersion || updaterCurrentVersion;
        if (appVersionLabel && updaterCurrentVersion) {
            appVersionLabel.textContent = `v${String(updaterCurrentVersion).replace(/^v/i, '')}`;
        }
        if (result.available) {
            const mode = result.status === 'ready_to_install' ? 'ready' : 'available';
            const view = {
                mode,
                currentVersion: result.currentVersion,
                version: result.version,
                date: result.date,
                notes: result.notes,
                percent: 0,
                busy: updaterLocalActivityBusy(),
            };
            setUpdaterPill(mode === 'ready' ? 'ready' : 'available', {
                version: result.version,
            });
            if (manual || mode === 'ready') openUpdaterModal(view);
            else updaterView = view;
            return;
        }
        hideUpdaterPill();
        if (manual) {
            openUpdaterModal({
                mode: 'up_to_date',
                currentVersion: result.currentVersion || updaterCurrentVersion,
            });
        }
    } catch (error) {
        if (updaterView?.mode === 'installing') return;
        const message = diagnosticErrorText(error);
        if (previousView?.mode === 'ready') {
            // A failed refresh must not hide the verified package that is
            // already downloaded and waiting for a restart.
            updaterView = previousView;
            setUpdaterPill('ready', { version: previousView.version });
            if (manual) openUpdaterModal(previousView);
            console.warn('Update check failed; keeping the ready package', message);
        } else if (manual) {
            setUpdaterPill('error', {});
            openUpdaterModal({
                mode: 'error',
                currentVersion: updaterCurrentVersion,
                error: message,
                errorStage: 'check',
            });
        } else {
            console.warn('Automatic update check failed', error);
        }
    } finally {
        updaterCheckInFlight = false;
        if (updaterModal?.classList.contains('is-open') && updaterView) {
            renderUpdaterModal();
        }
        if (updaterManualCheckQueued) {
            updaterManualCheckQueued = false;
            void runUpdaterCheck(true);
        }
    }
}

async function downloadUpdaterUpdate() {
    if (!updaterView?.version || updaterView.mode === 'downloading') return;
    const version = updaterView.version;
    updaterView = {
        ...updaterView,
        mode: 'downloading',
        percent: 0,
        busy: false,
    };
    setUpdaterPill('downloading', { version, percent: 0 });
    closeUpdaterModal();
    try {
        await invoke('download_update');
        if (updaterView?.mode === 'downloading') {
            updaterView.mode = 'ready';
            setUpdaterPill('ready', { version });
            openUpdaterModal(updaterView);
        }
    } catch (error) {
        const message = diagnosticErrorText(error);
        const reportedStage = updaterView?.mode === 'error' && updaterView.error === message
            ? updaterView.errorStage
            : '';
        setUpdaterPill('error', {});
        updaterView = {
            ...updaterView,
            mode: 'error',
            error: message,
            errorStage: reportedStage || 'download',
            busy: false,
        };
        openUpdaterModal(updaterView);
    }
}

async function installUpdaterUpdate() {
    if (updaterCheckInFlight) return;
    const retryableError = updaterView?.mode === 'error'
        && ['install', 'backup'].includes(updaterView.errorStage);
    if (!updaterView || (updaterView.mode !== 'ready' && !retryableError)) return;
    try {
        const busy = await invoke('get_updater_busy_state');
        if (busy?.busy) {
            updaterView.mode = 'ready';
            updaterView.busy = true;
            renderUpdaterModal();
            return;
        }
    } catch (error) {
        console.warn('Could not verify updater busy state', error);
    }
    updaterView.mode = 'installing';
    updaterView.error = null;
    updaterView.errorStage = null;
    renderUpdaterModal();
    try {
        await invoke('install_and_relaunch_update');
    } catch (error) {
        const message = diagnosticErrorText(error);
        if (message.includes('APP_BUSY_EXPORT_OR_IMPORT')) {
            updaterView.mode = 'ready';
            updaterView.busy = true;
            renderUpdaterModal();
            return;
        }
        const reportedStage = updaterView?.mode === 'error' && updaterView.error === message
            ? updaterView.errorStage
            : '';
        updaterView.mode = 'error';
        updaterView.error = message;
        updaterView.errorStage = reportedStage || 'install';
        updaterView.busy = false;
        setUpdaterPill('error', {});
        openUpdaterModal(updaterView);
    }
}

function runUpdaterPrimaryAction() {
    if (!updaterView || btnUpdatePrimary.disabled) return;
    switch (btnUpdatePrimary.dataset.action) {
        case 'download':
            void downloadUpdaterUpdate();
            break;
        case 'install':
            void installUpdaterUpdate();
            break;
        case 'check':
            void runUpdaterCheck(true);
            break;
        default:
            closeUpdaterModal();
    }
}

async function snoozeUpdater() {
    if (!updaterView) return;
    if (updaterView.mode === 'ready') {
        closeUpdaterModal();
        return;
    }
    try {
        await invoke('snooze_update', { version: updaterView.version || '' });
        hideUpdaterPill();
        closeUpdaterModal();
    } catch (error) {
        showToast(i18nText('updater.preferenceFailed', { error: diagnosticErrorText(error) }), 'error');
    }
}

async function skipUpdaterVersion() {
    if (!updaterView?.version) return;
    try {
        await invoke('skip_update_version', { version: updaterView.version });
        hideUpdaterPill();
        closeUpdaterModal();
        updaterView = null;
    } catch (error) {
        showToast(i18nText('updater.preferenceFailed', { error: diagnosticErrorText(error) }), 'error');
    }
}

btnCloseUpdater?.addEventListener('click', closeUpdaterModal);
updaterModal?.addEventListener('click', event => {
    if (event.target === updaterModal) closeUpdaterModal();
});
document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && updaterModal?.classList.contains('is-open')) {
        closeUpdaterModal();
    }
});
updatePill?.addEventListener('click', () => {
    if (updaterView) openUpdaterModal(updaterView);
});
menuCheckUpdate?.addEventListener('click', () => void runUpdaterCheck(true));
btnUpdatePrimary?.addEventListener('click', runUpdaterPrimaryAction);
btnUpdateSnooze?.addEventListener('click', () => void snoozeUpdater());
btnUpdateSkip?.addEventListener('click', () => void skipUpdaterVersion());
btnUpdateCopyDiagnostic?.addEventListener('click', () => void copyUpdaterDiagnostic());
btnUpdateWebsite?.addEventListener('click', () => {
    void openManualUpdaterUrl('https://nexfilm.tech');
});
btnUpdateGitHub?.addEventListener('click', () => {
    void openManualUpdaterUrl('https://github.com/BillyDu-TJ/NexFilm/releases');
});

listen('update_download_progress', event => {
    const payload = event.payload || {};
    const version = payload.version || updaterView?.version || '';
    const percent = Math.max(0, Math.min(100, Number(payload.percent) || 0));
    if (!updaterView) updaterView = { mode: 'downloading', version, percent };
    if (updaterView.mode === 'downloading') {
        updaterView.percent = percent;
        if (updaterModal.classList.contains('is-open')) renderUpdaterModal();
    }
    setUpdaterPill('downloading', { version, percent });
});

listen('update_ready', event => {
    const version = event.payload?.version || updaterView?.version || '';
    updaterView = {
        ...(updaterView || {}),
        mode: 'ready',
        version,
        percent: 100,
        busy: false,
    };
    setUpdaterPill('ready', { version });
    openUpdaterModal(updaterView);
});

listen('update_failed', event => {
    const payload = event.payload || {};
    updaterView = {
        ...(updaterView || {}),
        mode: 'error',
        version: payload.version || updaterView?.version || '',
        error: payload.error || i18nText('updater.unknownError'),
        errorStage: payload.stage || 'check',
        busy: false,
    };
    setUpdaterPill('error', {});
    openUpdaterModal(updaterView);
});

listen('update_install_started', () => {
    if (!updaterView) return;
    updaterView.mode = 'installing';
    renderUpdaterModal();
});

async function initializeUpdaterUi() {
    const version = await getAppVersion();
    if (version) {
        updaterCurrentVersion = version;
        if (appVersionLabel) appVersionLabel.textContent = `v${version}`;
    }
    setTimeout(() => void runUpdaterCheck(false), 3000);
}

function deleteDetailStageProgramsAndVaos() {
    if (gl && !gl.isContextLost()) {
        for (const program of Object.values(detailPrograms || {})) {
            if (program) gl.deleteProgram(program);
        }
        for (const detailVao of Object.values(detailVaos || {})) {
            if (detailVao) gl.deleteVertexArray(detailVao);
        }
    }
    detailPrograms = null;
    detailVaos = null;
}

function resetWebGLObjectReferences({ clearProxyData = false, clearContext = false } = {}) {
    tex = null;
    fboTex = null;
    thumbnailFboTex = null;
    fbo = null;
    thumbnailFbo = null;
    thumbnailFboWidth = 0;
    thumbnailFboHeight = 0;
    thumbnailReadback = null;
    thumbnailDisplayPixels = null;
    posBuffer = null;
    texBuffer = null;
    vao = null;
    shaderProgram = null;
    emptyTexture2d = null;
    emptyTexture3d = null;
    curveLutTexture = null;
    curveLutDirty = true;
    hasCurveLut = false;
    lutTex = null;
    loadedLutReference = null;
    hasLUT = false;
    is1DLUT = false;
    detailPrograms = null;
    detailVaos = null;
    detailStageCache.clear();
    for (const scope of DETAIL_TARGET_SCOPES) {
        detailTargets[scope] = new Map();
        detailTargetSizes[scope] = '';
        detailIdleFrameCounts[scope] = 0;
    }
    if (clearProxyData) {
        proxyPixels = null;
        currentNegativeUnmix = IDENTITY_MAT3;
        currentHasNegativeUnmix = false;
        currentUnmixMidtoneGamma = IDENTITY_VEC3;
        proxyCache.clear();
        readyProxyIds.clear();
    }
    if (clearContext) gl = null;
    webGLInitialized = false;
}

function discardWebGLResourcesForRestore() {
    // The browser already invalidated every object owned by the old context.
    // Drop our references without issuing delete calls against dead handles.
    resetWebGLObjectReferences();
}

function cleanupWebGLResources() {
    clearPreviewSamplingRefreshTimer();
    clearWebGLRestoreWatchdog();
    if (gl && !gl.isContextLost()) {
        releaseLutTexture();
        if (curveLutTexture) gl.deleteTexture(curveLutTexture);
        if (emptyTexture2d) gl.deleteTexture(emptyTexture2d);
        if (emptyTexture3d) gl.deleteTexture(emptyTexture3d);
        for (const scope of DETAIL_TARGET_SCOPES) releaseDetailTargets(scope);
        deleteDetailStageProgramsAndVaos();
        if (tex) gl.deleteTexture(tex);
        if (fboTex) gl.deleteTexture(fboTex);
        if (thumbnailFboTex) gl.deleteTexture(thumbnailFboTex);
        if (fbo) gl.deleteFramebuffer(fbo);
        if (thumbnailFbo) gl.deleteFramebuffer(thumbnailFbo);
        if (posBuffer) gl.deleteBuffer(posBuffer);
        if (texBuffer) gl.deleteBuffer(texBuffer);
        if (vao) gl.deleteVertexArray(vao);
        if (shaderProgram) gl.deleteProgram(shaderProgram);
    }
    resetWebGLObjectReferences({ clearProxyData: true, clearContext: true });
    webGLContextLost = false;
    webGLRecoveryInFlight = false;
    webGLRebuildAttempts = 0;
    webGLRestoreAttempts = 0;
    if (previewCanvas) previewCanvas.dataset.webglState = 'idle';
}

window.addEventListener('pagehide', cleanupWebGLResources, { once: true });
