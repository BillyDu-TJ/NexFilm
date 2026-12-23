const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');

const main = read('ui/main.js');
const html = read('ui/index.html');
const i18n = read('ui/i18n.js');
const commands = read('src/commands.rs');
const positivePreprocess = read('src/positive_preprocess.rs');
const appState = read('src/app_state.rs');
const persistence = read('src/persistence.rs');
const mainRs = read('src/main.rs');
const settingsCopy = read('ui/settings-copy.js');
const batchSettings = read('src/batch_settings.rs');

for (const id of [
    'roll-film-polarity',
    'btn-mode-negative',
    'btn-mode-positive',
    'btn-mode-bw',
    'library-context-menu',
]) {
    assert.match(html, new RegExp(`id=["']${id}["']`), `${id} is missing`);
}

for (const removedId of [
    'inspector-polarity',
    'inspector-inversion',
    'btn-mode-color',
    'btn-inversion-original',
    'btn-inversion-developed',
]) {
    assert.doesNotMatch(
        html,
        new RegExp(`id=["']${removedId}["']`),
        `${removedId} must not split the Develop three-way capsule bar`
    );
}

assert.match(main, /function filmStockImpliesPositive\(/);
assert.match(main, /function selectFilmMode\(/);
assert.match(main, /function updateFilmModeButtons\(/);
assert.match(main, /currentFilmMode/);
assert.match(main, /currentFilmMode === 'BW'/);
assert.match(
    main,
    /const activeButtonId = currentFilmMode === 'BW'[\s\S]{0,180}?'btn-mode-negative';/,
    'the capsule must highlight BW, then physical positive, otherwise physical negative',
);
assert.doesNotMatch(
    main,
    /physicalPositive/,
    'the capsule must not use the removed physicalPositive shortcut',
);
assert.match(
    main,
    /if \(btnModeNegative\) btnModeNegative\.disabled = !activeId;\s*if \(btnModePositive\) btnModePositive\.disabled = !activeId;\s*if \(btnModeBw\) btnModeBw\.disabled = !activeId;/,
    'all three capsule buttons stay clickable whenever a frame is active',
);
const selectFilmModeStart = main.indexOf('async function selectFilmMode(');
const selectFilmModeEnd = main.indexOf('async function setActiveFrameInversion(', selectFilmModeStart);
const selectFilmModeSource = main.slice(selectFilmModeStart, selectFilmModeEnd);
assert.ok(selectFilmModeStart >= 0 && selectFilmModeEnd > selectFilmModeStart);
assert.match(selectFilmModeSource, /invoke\('set_frames_film_polarity'/);
assert.doesNotMatch(
    selectFilmModeSource,
    /setActiveFrameInversion/,
    'the Positive capsule button must switch physical polarity instead of inverting a negative',
);
assert.match(selectFilmModeSource, /flushPendingBackendSync\(\)/);
assert.match(selectFilmModeSource, /ensureProxyDisplayed\(targetId, \{ persistThumbnail: false \}\)/);
assert.match(selectFilmModeSource, /renderLibraryAndFilmstrip\(true\)/);
assert.match(
    selectFilmModeSource,
    /if \(isCalibrationMode\) exitCalibrationMode\(\);/,
    'switching to Positive must leave the negative film-area blocker',
);
assert.match(
    selectFilmModeSource,
    /filmPolarity: 'positive'[\s\S]{0,220}?const syncedParams = saveCurrentState\(\);\s*await updateBackendParams\(targetId, syncedParams, developOperationRevision\);\s*if \(activeId !== targetId \|\| requestToken !== currentImageRequestToken\) return;/,
    'switching from Negative to Positive must persist the synced parameters with stale-request protection',
);
assert.ok(
    (selectFilmModeSource.match(/imageStates\.set\(targetId, \{/g) || []).length >= 2,
    'both polarity switch branches must refresh the imageStates cache after persistence',
);
assert.match(main, /function setActiveFrameInversion\(/);
assert.match(main, /invoke\('set_frame_inversion'/);
assert.match(main, /resetLocalDensityDefaults\(polarity\);/);
assert.match(main, /function densityDefaultsForPolarity\(polarity\)/);
assert.match(main, /\? \{ dMin: \[0\.0, 0\.0, 0\.0\], dMax: \[3\.0, 3\.0, 3\.0\] \}/);
assert.match(main, /function applyLibraryPolarity\(/);
const applyLibraryStart = main.indexOf('async function applyLibraryPolarity(');
const applyLibraryEnd = main.indexOf(
    "libraryGrid?.addEventListener('contextmenu'",
    applyLibraryStart
);
const applyLibrarySource = main.slice(applyLibraryStart, applyLibraryEnd);
assert.ok(applyLibraryStart >= 0 && applyLibraryEnd > applyLibraryStart);
assert.match(applyLibrarySource, /const requestToken = currentImageRequestToken;/);
assert.match(
    applyLibrarySource,
    /await updateBackendParams\(targetId, syncedParams, developOperationRevision\);\s*if \(activeId !== targetId \|\| requestToken !== currentImageRequestToken\) return;\s*imageStates\.set\(targetId, \{/,
    'library polarity changes must persist and refresh imageStates',
);
assert.match(main, /data-library-context-action/);
assert.match(main, /invoke\('set_frames_film_polarity'/);
assert.match(main, /invoke\('set_roll_film_polarity'/);
assert.match(main, /frameId: item\.id/);
assert.match(main, /u_film_polarity/);
assert.match(main, /uniform vec3 u_positive_black_floor;/);
assert.match(main, /exposure_ev: finite\(source\.exposure_ev, -0\.5, 1\.0, 0\.0\)/);
assert.match(main, /black_floor: blackFloor,/);
assert.match(main, /Math\.min\(0\.035, Math\.max\(0\.0, numeric\)\)/);
assert.match(
    main,
    /u_positive_black_floor_loc = gl\.getUniformLocation\(shaderProgram, "u_positive_black_floor"\);/
);
assert.match(
    main,
    /baseUniform3fv\(u_positive_black_floor_loc, positivePreprocess\.black_floor\);/
);
assert.match(main, /float black_anchor = smoothstep\(0\.002, 0\.010, y\);/);
assert.match(
    main,
    /float shadow_gain = 1\.0 \+ shadowLift \* 0\.55 \* exp\(-y \/ 0\.075\) \* black_anchor;/
);
assert.match(main, /float chroma = smoothstep\(0\.002, 0\.012, y\);/);
assert.match(main, /vec3 input_density = -log\(max\(raw_rgb/);
assert.match(main, /POSITIVE_DENSITY_RANGE = 3\.0/);
assert.match(main, /vec3 transmission = pow\(vec3\(10\.0\), -output_density\);/);
assert.match(main, /norm = clamp\(transmission, 0\.0, 16\.0\);/);
assert.doesNotMatch(
    main,
    /transmission - vec3\(black_transmission\)/,
    'unadjusted positive transmission must remain one-to-one instead of subtracting a black floor'
);
assert.match(main, /linearSrgbToDisplay\(pow\(display_linear/);
assert.match(main, /function runAutoOptimize\(/);
const runAutoOptimizeStart = main.indexOf('async function runAutoOptimize(');
const runAutoOptimizeEnd = main.indexOf(
    "document.getElementById('btn-reset-crop')",
    runAutoOptimizeStart
);
const runAutoOptimizeSource = main.slice(runAutoOptimizeStart, runAutoOptimizeEnd);
assert.ok(runAutoOptimizeStart >= 0 && runAutoOptimizeEnd > runAutoOptimizeStart);
assert.match(
    runAutoOptimizeSource,
    /const syncedParams = saveCurrentState\(\);\s*await updateBackendParams\(targetId, syncedParams, generation\);\s*if \(targetId !== activeId \|\| generation !== developOperationRevision\) return false;\s*imageStates\.set\(targetId, \{/,
    'Preprocess must refresh imageStates after its backend write succeeds',
);
assert.match(main, /positiveOptimize: true/);
assert.match(main, /if \(currentFilmPolarity === 'positive'\)[\s\S]{0,80}?await runAutoOptimize\(\);/);
assert.match(main, /'develop\.autoOptimize'/);
assert.match(main, /'develop\.autoPreprocessRoll'/);
assert.match(main, /function positiveFrameHasProcessedState\(/);
const processedStateStart = main.indexOf('function positiveFrameHasProcessedState(');
const processedStateEnd = main.indexOf('// Master D-Min/D-Max', processedStateStart);
const processedStateSource = main.slice(processedStateStart, processedStateEnd);
assert.ok(processedStateStart >= 0 && processedStateEnd > processedStateStart);
assert.match(
    processedStateSource,
    /if \(Boolean\(currentPositivePreprocess\?\.enabled\)\) return true;/,
    'processed positive state must come from the live currentPositivePreprocess',
);
assert.doesNotMatch(
    processedStateSource,
    /imageStates/,
    'processed positive state must not depend on the lagging imageStates cache'
);
assert.match(
    main,
    /const needsPrimaryAction = currentFilmPolarity === 'positive'[\s\S]{0,100}?!positiveFrameHasProcessedState\(\)/,
    'Positive must highlight Preprocess until its preprocess state is present',
);
assert.match(
    main,
    /const shouldInvert = positiveFilm \|\| \(currentInversionEnabled && proxyHasAnalyzedBase\);/,
    'the Develop inversion uniform must follow the explicit inversion state',
);
assert.match(
    main,
    /if \(polarity === 'negative' && currentInversionEnabled\) \{\s*proxyHasAnalyzedBase = proxyAnalyzedBaseIds\.has\(targetId\);/,
    'polarity changes must not invent an analysed base for a positive',
);
assert.match(
    main,
    /proxyHasAnalyzedBase = currentFilmPolarity !== 'positive'[\s\S]{0,120}?autoInvertAppliedActiveImage;/,
    'loading a positive proxy must not attach a negative film base',
);
assert.match(
    main,
    /const keepRollAnchorNegative = currentFilmPolarity !== 'positive'[\s\S]{0,160}?pipelineHasCompleteRollAnchors\(currentPipelineState\)/,
    'a positive frame must never stay on the negative roll-anchor placeholder',
);
assert.match(
    main,
    /if \(currentFilmPolarity !== 'positive'[\s\S]{0,120}?needsFilmAreaConfirmation[\s\S]{0,80}?pipelineRequiresFilmArea\(\)\)/,
    'entering a positive frame must not force the negative film-area dialog',
);
assert.match(
    main,
    /const revealed = revealPreviewCanvasIfReady\(targetId, token\);[\s\S]{0,120}?histogramReadbackReady = false;[\s\S]{0,80}?renderWebGL\(\);/,
    'loading a proxy must render once and refresh the histogram after reveal',
);
assert.match(
    main,
    /currentState\?\.params\?\.film_polarity !== nextState\.params\?\.film_polarity[\s\S]{0,240}?currentState\?\.params\?\.inversion_enabled !== nextState\.params\?\.inversion_enabled/,
    'Undo/Redo must restore cross-polarity state through the pipeline restore path',
);
assert.match(
    main,
    /const positivePreprocessChanged =[\s\S]{0,160}?positive_preprocess[\s\S]{0,240}?requiresPipelineRestore = polarityOrInversionChanged\s*\|\| positivePreprocessChanged/,
    'Undo/Redo must restore positive preprocess state through the pipeline restore path',
);
assert.match(main, /applyCachedFrameState\(imageId, null/);
assert.match(main, /updatePolarityUI\(\);\s*updateDustModeAvailability\(\);/);
const pasteHandlerSource =
    main.match(/btnPasteSettings\.addEventListener\('click', async \(\) => \{[\s\S]*?\n\}\);/)?.[0] || '';
assert.ok(pasteHandlerSource, 'the Paste Settings handler was not found');
assert.match(
    pasteHandlerSource,
    /currentFilmPolarity === 'negative'[\s\S]{0,120}?!polarityProtected[\s\S]{0,120}?settings\.has\('filmBase'\)/,
    'apply_film_base must only run for a negative target outside a polarity-protected paste',
);
assert.match(
    pasteHandlerSource,
    /if \(currentFilmPolarity === 'positive' \|\| proxyHasAnalyzedBase \|\| currentInversionEnabled\) \{\s*requestThumbnailSync\(\);/,
    'pasting onto a positive frame must refresh its thumbnail',
);
const importPolarityStart = main.indexOf("listen('import_polarity_updated'");
const importPolarityEnd = main.indexOf("listen('import_complete'", importPolarityStart);
const importPolaritySource = main.slice(importPolarityStart, importPolarityEnd);
assert.ok(importPolarityStart >= 0 && importPolarityEnd > importPolarityStart);
assert.match(
    importPolaritySource,
    /if \(polarity === 'positive' && isCalibrationMode\) exitCalibrationMode\(\);/,
    'an import polarity update to Positive must leave negative calibration mode',
);
assert.match(
    importPolaritySource,
    /imageStates\.delete\(activeId\);\s*histogramReadbackReady = false;/,
    'an import polarity update must drop stale cache and histogram state',
);
assert.match(
    importPolaritySource,
    /revealPreviewCanvasIfReady\(activeId\);\s*renderWebGL\(\);\s*requestRender\(\);/,
    'an active import polarity update must refresh the ready preview canvas',
);
assert.match(main, /const resetPositiveFilm = currentFilmPolarity === 'positive';/);
assert.match(main, /autoInvertAppliedActiveImage = resetPositiveFilm;/);
const resetStart = main.indexOf("btnResetColor.addEventListener('click'");
const resetEnd = main.indexOf('\n});', resetStart);
const resetSource = main.slice(resetStart, resetEnd > resetStart ? resetEnd : undefined);
assert.ok(resetStart >= 0 && resetEnd > resetStart, 'Reset handler was not found');
assert.match(resetSource, /densityDefaultsForPolarity\(currentFilmPolarity\)/);
assert.match(resetSource, /currentInversionEnabled = false;/);
assert.match(
    resetSource,
    /currentPositivePreprocess = defaultPositivePreprocess\(\);/,
    'Reset must clear the persisted positive preprocess state',
);
assert.match(
    resetSource,
    /publishThumbnailUpdate\(targetId, item\.embedded_thumbnail_base64, \{ rendered: false \}\)/,
    'Reset must fall back to the embedded original thumbnail',
);
assert.match(
    resetSource,
    /ensureProxyDisplayed\(targetId, \{ prepare: true, persistThumbnail: false \}\)/,
    'Reset must immediately re-display the canvas and histogram',
);
assert.match(
    main,
    /generation === developOperationRevision\) \{[\s\S]{0,120}?updatePolarityUI\(\);/,
    'Reset must refresh polarity controls as well as Auto Invert availability',
);

assert.match(
    main,
    /const isBw = mode === 'BW' \|\| mode === 'B&W';/,
    'setMode must accept both the current BW value and the legacy B&W value',
);
const updateUiStart = main.indexOf('function updateUIFromParams');
const updateUiEnd = main.indexOf('\nfunction ', updateUiStart + 10);
const updateUiSource = main.slice(
    updateUiStart,
    updateUiEnd > updateUiStart ? updateUiEnd : undefined,
);
assert.match(
    updateUiSource,
    /setMode\(params\.film_mode === 'BW' \? 'BW' : 'Color'\)/,
    'restoring a BW frame must not fall back to the Color branch',
);
assert.doesNotMatch(
    updateUiSource,
    /setMode\(params\.film_mode === 'BW' \? 'B&W'/,
    'updateUIFromParams must not pass the legacy B&W spelling to setMode',
);

assert.match(i18n, /'develop\.positiveFilm'/);
assert.match(i18n, /'develop\.autoOptimize'/);
assert.match(i18n, /'develop\.autoPreprocessRoll'/);
assert.match(i18n, /'develop\.autoOptimize': 'Preprocess'/);
assert.match(i18n, /'develop\.autoOptimize': '预处理'/);
assert.match(i18n, /'develop\.autoPreprocessRoll': 'Preprocess Roll'/);
assert.match(i18n, /'develop\.autoPreprocessRoll': '预处理整卷'/);
assert.match(i18n, /'develop\.filmLook'/);
assert.match(i18n, /'develop\.originalNegative'/);
assert.match(i18n, /'develop\.dustProxyNotReady'/);
assert.match(i18n, /'context\.setPositive'/);
assert.match(i18n, /'develop\.pastePolarityProtected'/);

assert.match(appState, /pub enum FilmPolarity/);
assert.match(appState, /pub inversion_enabled: bool/);
assert.match(appState, /pub film_polarity: FilmPolarity/);
assert.match(appState, /pub frame_ids: Vec<String>/);
assert.match(appState, /pub black_floor: \[f32; 3\]/);
assert.match(appState, /#\[serde\(default\)\]\s*pub black_floor: \[f32; 3\]/);
assert.match(positivePreprocess, /params\s*\.black_floor/);
assert.match(positivePreprocess, /POSITIVE_WB_MIN_GAIN: f32 = 0\.82/);
assert.match(positivePreprocess, /POSITIVE_WB_MAX_GAIN: f32 = 1\.22/);
assert.match(commands, /fn map_positive_density_to_linear\(/);
assert.match(commands, /map_positive_density_to_linear\(/);
assert.match(commands, /params\.inversion_enabled = true;/);
assert.match(commands, /pub async fn set_frames_film_polarity\(/);
assert.match(commands, /pub async fn set_frame_inversion\(/);
assert.match(commands, /pub async fn set_roll_film_polarity\(/);
assert.match(
    commands,
    /film_polarity = \?5, inversion_enabled = \?6/,
    'restore_image_edit_state must persist the restored polarity and inversion columns',
);
assert.match(
    commands,
    /rendered_thumb_base64 = NULL,\s*thumbnail_base64 = embedded_thumb_base64/,
    'restore_image_edit_state must clear the rendered thumbnail and fall back to the embedded original',
);
assert.match(mainRs, /commands::set_frames_film_polarity/);
assert.match(mainRs, /commands::set_frame_inversion/);
assert.match(mainRs, /commands::set_roll_film_polarity/);
assert.match(commands, /POSITIVE_TRANSMISSION_DENSITY_RANGE: f32 = 3\.0/);
assert.match(
    positivePreprocess,
    /output\[channel\] = 10\.0f32\.powf\(-output_density\)\.clamp\(0\.0, 16\.0\);/
);
assert.doesNotMatch(commands, /black_transmission/);
assert.match(commands, /reset_density_for_polarity\(polarity\)/);
assert.match(appState, /pub fn for_polarity\(polarity: FilmPolarity\)/);
assert.match(commands, /fn compute_positive_auto_density_limits\(/);
assert.match(commands, /positive_optimize: Option<bool>/);
assert.match(commands, /encode_linear_rgb\(gamma_adjusted, ColorSpaceId::SRgb\)/);
assert.match(
    commands,
    /let positive_display = positive_to_display;/,
    'Smart Auto already converts to sRGB and must not receive a second matrix',
);
assert.match(commands, /webgl_srgb_encode\(0\.25\)/);
assert.match(commands, /webgl_srgb_encode\(desired_linear\)/);
assert.match(commands, /SELECT frame_id, file_path,/);
assert.match(commands, /let id = frame_id\.clone\(\);/);
assert.doesNotMatch(commands, /frame_id=excluded\.frame_id/);

assert.match(persistence, /frame_id TEXT NOT NULL PRIMARY KEY/);
assert.match(persistence, /frame_ids TEXT NOT NULL DEFAULT '\[\]'/);
assert.match(persistence, /params\.inversion_enabled = frame_has_display_endpoints\(&params\)/);
assert.match(persistence, /migrate_virtual_frame_uniqueness/);
assert.match(persistence, /image_states_has_legacy_path_unique_index/);
assert.match(persistence, /let transaction = connection\.unchecked_transaction\(\)\?;/);
assert.match(
    persistence,
    /value\.parse::<crate::app_state::FilmPolarity>\(\)\.ok\(\)/,
);

assert.match(settingsCopy, /film_polarity_mismatch/);
assert.match(settingsCopy, /selectedSettings = selectedSettings\.filter/);
assert.match(
    settingsCopy,
    /if \(targetPolarity === 'positive'\) \{\s*nextParams\.inversion_enabled = false;/,
    'a positive paste must never carry inversion_enabled = true',
);
assert.match(batchSettings, /read_frame_polarity/);
assert.match(batchSettings, /film_polarity_mismatch/);

const srgbOetf = value => value <= 0.0031308
    ? value * 12.92
    : 1.055 * Math.pow(value, 1 / 2.4) - 0.055;
assert.ok(Math.abs(srgbOetf(0.18) - 0.46135613) < 1e-5);
assert.ok(Math.abs(srgbOetf(0.25) - 0.5370987) < 1e-5);

console.log('Phase 1 film polarity and frame identity contract verified.');
