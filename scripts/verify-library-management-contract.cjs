const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const main = fs.readFileSync(path.join(root, 'ui', 'main.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'ui', 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'ui', 'style.css'), 'utf8');
const { getViewSelectableIds } = require(path.join(root, 'ui', 'selection.js'));

assert.doesNotMatch(
    html,
    /document\.body\.appendChild\(err\)|JS Error:|Promise Error:/,
    'Production builds must log diagnostics instead of injecting permanent error overlays',
);

for (const id of [
    'btn-delete-library-images',
    'btn-delete-develop-image',
    'btn-delete-roll-images',
    'btn-edit-roll',
]) {
    assert.match(html, new RegExp(`id=["']${id}["']`), `${id} is missing`);
}

assert.match(main, /function createLooseImportRoll\(paths\)[\s\S]*?roll_id:\s*`loose_/);
assert.match(main, /format:\s*'Loose'/);
assert.match(main, /let currentRollViewId = null;\s*let historyRollViewId = null;/);
assert.match(main, /historyRollViewId === currentRollViewId/);
assert.match(main, /function runAutoInvertRoll\(rollId\)/);
assert.match(main, /invoke\('auto_invert_roll', \{\s*rollId,\s*frameId:/);
assert.match(main, /auto_invert_roll_progress/);
assert.match(html, /id="btn-auto-color-roll"/);
assert.match(main, /btnAutoColorRoll\.addEventListener\('click'/);
assert.match(
    main,
    /const priorityId = activeId;[\s\S]*const frameItems = \[\.\.\.developmentFrames\]\.sort/,
    'Roll auto invert must prioritize the active frame before the persisted roll order',
);
// The frames a Roll's references were sampled from are calibration objects, so
// the batch leaves them out instead of developing the leader as a photograph.
assert.match(
    main,
    /const developmentFrames = fetchedFrameItems\.filter\([\s\S]{0,80}?frame => !isRollCalibrationFrame\(rollId, frame\)/,
    'Roll auto invert must skip the frames the Roll was calibrated from',
);
assert.match(
    main,
    /await invoke\('prepare_proxy',[\s\S]*?await invoke\('auto_invert_roll',[\s\S]*?await refreshRollFilmstripThumbnails\(rollId\)/,
    'Roll auto invert must prepare, process, and refresh each frame in sequence',
);
assert.match(
    main,
    /progressCardStack\(\)\.appendChild\(autoInvertRollProgress\)/,
    'Roll progress must share the export-style lower-right panel column',
);
// A batch and an export can run at the same time; sharing one column keeps the
// two cards from covering each other, which made the export look frozen.
assert.match(
    main,
    /function progressCardStack\(\)[\s\S]*?fixed bottom-6 right-6 z-\[100\] flex w-72 flex-col items-end gap-3/,
    'Progress cards must stack in one column',
);
// A full-resolution frame takes seconds: the export card names the frame it is
// working on, and the backend reports the frame before it starts decoding it.
assert.match(
    main,
    /export-progress-file/,
    'Export progress must name the frame being written',
);
const commandSource = fs.readFileSync(path.join(__dirname, '..', 'src', 'commands.rs'), 'utf8');
assert.match(
    commandSource,
    /export_snapshots\.iter\(\)\.for_each\(\|snapshot\| \{[\s\S]{0,900}?"stage": "decoding"/,
    'The export must report each frame before it starts decoding',
);
// Orientation belongs to the renderer: a flipped frame must export the same way
// up as the Develop preview shows it, and the filmstrip thumbnail must match.
assert.match(
    commandSource,
    /fn render_f32_shader_equivalent\([\s\S]{0,900}?render_f32_shader_equivalent_with_camera_rolloff\(/,
    'The export renderer must delegate to the camera-rolloff renderer',
);
assert.match(
    commandSource,
    /fn render_f32_shader_equivalent_with_camera_rolloff\([\s\S]{0,1600}?map_oriented_uv_to_source\(uv, source_width, source_height, geom\)/,
    'The export renderer must apply the frame geometry while sampling',
);
assert.match(
    commandSource,
    /fn render_processed_thumbnail_image\(item: &FilmItem\)[\s\S]{0,5000}?orient_legacy_thumbnail_source\(source, &geom\)[\s\S]{0,4000}?render_f32_shader_equivalent_with_camera_rolloff\(/,
    'The filmstrip thumbnail must run the export renderer with the frame geometry',
);
assert.match(
    main,
    /currentRollViewId = rollId;[\s\S]{0,200}?setHistoryRollDetail\(rollId\)/,
    'Continue Editing must open the selected roll in the history view',
);
assert.doesNotMatch(
    main,
    /invoke\(['"]import_images['"]/,
    'Frontend imports must use import_roll so every batch remains manageable',
);

const beginImport = main.match(/async function beginWorkingImport\([\s\S]*?\n\}/)?.[0] || '';
assert.ok(beginImport.indexOf('resetWorkingLibrary();') >= 0, 'Import does not reset the working Library');
assert.ok(
    beginImport.indexOf('resetWorkingLibrary();') < beginImport.indexOf('currentRollViewId = rollId;'),
    'The previous Library must be reset before the new roll becomes active',
);

const promoteHandler = main.match(
    /document\.getElementById\('btn-promote-roll'\)\.addEventListener[\s\S]*?document\.getElementById\('btn-history-back'\)/,
)?.[0] || '';
for (const contract of [
    "await invoke('promote_roll'",
    "await invoke('get_filmstrip')",
    'resetWorkingLibrary();',
    'const promotedRollId = historyRollViewId;',
    'currentRollViewId = promotedRollId;',
    'isRollEditing = true;',
    "switchView('library');",
]) {
    assert.ok(promoteHandler.includes(contract), `Promote handler is missing: ${contract}`);
}

assert.match(main, /deleteSourceFiles:\s*choice === 'files'/);
assert.match(main, /data-delete-choice="catalog"/);
assert.match(main, /data-delete-choice="files"/);
assert.match(main, /invoke\('delete_images'/);
assert.match(main, /data-delete-image-choice="catalog"/);
assert.match(main, /data-delete-image-choice="files"/);
assert.match(main, /btnDeleteLibraryImages.*requestImageDeletion/);
assert.match(main, /btnDeleteDevelopImage.*requestImageDeletion/);
assert.match(main, /btnDeleteRollImages.*requestImageDeletion/);
assert.match(html, /id="temperature"[^>]*temperature-track/);
assert.match(html, /id="tint"[^>]*tint-track/);
assert.match(css, /\.temperature-track::[\s\S]*?#3976d2[\s\S]*?#d9682f/);
assert.match(css, /\.tint-track::[\s\S]*?#36a565[\s\S]*?#874ca2/);
const inspectorHtml = html.slice(
    html.indexOf('id="develop-inspector"'),
    html.indexOf('<!-- Sponsor Modal -->'),
);
const inspectorOrder = [
    'id="btn-copy-settings"',
    'id="btn-auto-color"',
    'id="btn-mode-negative"',
    'Density Limits',
    'Printer Lights',
    'Aesthetics',
    'Sprocket Settings',
    'Input Color Science',
    'Print Film Emulation',
];
let previousInspectorPosition = -1;
for (const marker of inspectorOrder) {
    const position = inspectorHtml.indexOf(marker);
    assert.ok(position > previousInspectorPosition, `Develop inspector order is incorrect at: ${marker}`);
    previousInspectorPosition = position;
}

// The quick module strip on the inspector's left edge maps one dot per group.
// Moving a control group inside another section must not leave a dot pointing
// at a section that no longer sits where the strip claims, so pin both the
// presence and the order of every mapped target.
const moduleNavHtml = html.slice(
    html.indexOf('id="develop-module-nav"'),
    html.indexOf('id="develop-inspector"'),
);
const moduleNavTargets = Array.from(
    moduleNavHtml.matchAll(/data-target="([^"]+)"/g),
    match => match[1],
);
assert.ok(moduleNavTargets.length > 0, 'The Develop module strip must map at least one group');
assert.equal(
    new Set(moduleNavTargets).size,
    moduleNavTargets.length,
    'Each Develop module dot must map to a distinct inspector group',
);
let previousNavPosition = -1;
for (const target of moduleNavTargets) {
    assert.match(
        moduleNavHtml,
        new RegExp(`data-target="${target}"[^>]*data-i18n-title="[A-Za-z0-9_.-]+"`),
        `The module dot for ${target} must carry a translated label`,
    );
    const position = inspectorHtml.indexOf(`id="${target}"`);
    assert.ok(position >= 0, `Module strip target ${target} is missing from the inspector`);
    assert.ok(
        position > previousNavPosition,
        `Module strip target ${target} is out of order in the inspector`,
    );
    previousNavPosition = position;
}

assert.match(css, /#develop-inspector\.calibration-locked\s*\{[\s\S]*?overflow:\s*hidden\s*!important/);
assert.match(main, /function setDevelopInspectorCalibrationLocked\(locked\)[\s\S]*?scrollTop = 0/);
assert.match(main, /function enterCalibrationMode\(\)[\s\S]*?setDevelopInspectorCalibrationLocked\(true\)/);
assert.match(main, /btn-confirm-calibration[\s\S]*?setDevelopInspectorCalibrationLocked\(false\)/);
assert.match(main, /invoke\('update_roll_metadata'/);
assert.match(main, /if \(importInProgress\)[\s\S]*?Wait for the current import to finish/);
assert.match(
    main,
    /function pipelineRequiresFilmArea\(state = currentPipelineState\) \{\s*return !pipelineHasCompleteRollAnchors\(state\);\s*\}/,
    'Film Area may only be skipped when both roll density anchors are present',
);
const pipelineRequiresFilmArea = main.match(
    /function pipelineRequiresFilmArea\(state = currentPipelineState\) \{[\s\S]*?\n\}/,
)?.[0] || '';
assert.doesNotMatch(
    pipelineRequiresFilmArea,
    /isLooseImportRoll/,
    'Loose imports must not bypass Film Area when a density endpoint is missing',
);

const mountVirtualLibraryGrid = main.match(
    /function mountVirtualLibraryGrid\(items\) \{[\s\S]*?\n\}/
)?.[0] || '';
assert.ok(
    mountVirtualLibraryGrid.length > 500,
    'mountVirtualLibraryGrid body was not found'
);
assert.match(
    mountVirtualLibraryGrid,
    /element\.style\.left = `\$\{column \* \(itemWidth \+ gap\)\}px`;/,
    'Virtual Library cards must be positioned horizontally with left'
);
assert.match(
    mountVirtualLibraryGrid,
    /element\.style\.top = `\$\{row \* rowStride\}px`;/,
    'Virtual Library cards must be positioned vertically with top'
);
assert.doesNotMatch(
    mountVirtualLibraryGrid,
    /element\.style\.transform = `translate3d\(/,
    'Virtual Library cards must not position with a transform'
);

assert.match(main, /libDiv\.onmousedown = event =>[\s\S]*?clearNativeSelection\(event\)/);
assert.match(main, /libDiv\.ondblclick = event =>[\s\S]*?clearNativeSelection\(event\)/);
assert.match(css, /\.library-item, \.film-item, \.roll-row[\s\S]*?user-select:\s*none/);
assert.match(
    main,
    /isDensityReferenceSelectionMode && scope === 'library'[\s\S]*?additive:\s*true/,
    'Density reference selection must toggle multiple Library images without modifier keys',
);
const selectAllHandler = main.match(
    /btnSelectAll\.addEventListener\('click',[\s\S]*?\n\}\);/,
)?.[0] || '';
assert.ok(
    selectAllHandler && !selectAllHandler.includes('if (isDensityReferenceSelectionMode) return;'),
    'Select All must remain usable for density reference multi-selection',
);
assert.match(
    main,
    /isDensityReferenceSelectionMode \? 'calibration\.confirmSelection' : 'calibration\.action'/,
    'The calibration action must become Confirm while selecting references',
);
assert.match(
    main,
    /if \(items\.length === 0\) \{[\s\S]{0,400}?showToast\(i18nText\('calibration\.selectFramesFirst'\)/,
    'Confirming without a selection must explain what to pick instead of doing nothing',
);
// Entering the selection must not throw away the frames the user already
// picked, which is what made the flow ask for the selection twice.
assert.match(
    main,
    /function setDensityReferenceSelectionMode\(enabled\) \{[\s\S]*?if \(enabled\) \{[\s\S]*?lastSelectionScope = 'density-reference';[\s\S]*?\} else \{[\s\S]*?selectedLibraryIds\.clear\(\);/,
    'Entering the density reference selection must keep the existing selection',
);
const librarySelectionUi = main.match(
    /function updateLibrarySelectionUI\(\) \{[\s\S]*?\n\}/,
)?.[0] || '';
assert.ok(
    librarySelectionUi.includes("btnCalibrateDensity.disabled = importInProgress")
        && !librarySelectionUi.includes('calibratableItems.length'),
    'The calibration entry must not depend on a preselected or already loaded image',
);
assert.match(
    main,
    /function openDensityCalibration\(items\)[\s\S]*?selectedRollItems\s*=\s*items\.filter\(candidate => candidate\.roll_id === item\.roll_id\)[\s\S]*?itemIds:\s*selectedRollItems\.map\(candidate => candidate\.id\)/,
    'Density calibration must retain every selected reference image',
);
assert.match(main, /aggregate_roll_density_references/);
assert.match(main, /auto_invert_roll/);
assert.doesNotMatch(
    html,
    /id="btn-calibrate-density"[^>]*\sdisabled(?:\s|=|>)/,
    'The calibration entry must be clickable before any Library image is selected',
);
assert.match(
    main,
    /densityCalibrationModal\.classList\.add\('is-open'\)[\s\S]*?void selectDensityCalibrationSource\(item\.id\)/,
    'Calibration modal must open before the full-resolution preview finishes decoding',
);
assert.match(html, /id="density-calibration-source-list"/);
assert.match(
    css,
    /\.density-calibration-preview img\s*\{[\s\S]*?width:\s*100%[\s\S]*?height:\s*100%[\s\S]*?object-fit:\s*contain/,
    'Density calibration preview must show the complete frame without stretching',
);
assert.match(
    main,
    /function densityCalibrationContainGeometry\(\)[\s\S]*?Math\.min\(previewRect\.width \/ sourceWidth, previewRect\.height \/ sourceHeight\)/,
    'Density calibration sampling must account for contain letterboxing',
);
assert.match(
    main,
    /function densityCalibrationSourcePoint\(clientX, clientY\)[\s\S]*?geometry\.offsetX[\s\S]*?geometry\.renderedWidth/,
    'Density calibration clicks must map back to source coordinates',
);

assert.doesNotMatch(
    main,
    /listen\(\s*['"]tauri:\/\/file-drop['"]\s*,\s*handleDrop\s*\)/,
    'The legacy file-drop event must not duplicate the Tauri v2 drag-drop handler',
);
assert.match(
    main,
    /listen\(\s*['"]tauri:\/\/drag-drop['"]\s*,\s*handleDrop\s*\)/,
    'Tauri v2 drag-drop must remain wired to the import handler',
);
const createImportTempItems = main.match(
    /function createImportTempItems\(paths, rollId\) \{[\s\S]*?\n\}/,
)?.[0] || '';
assert.ok(
    createImportTempItems.includes('in_working_set: true'),
    'Every temporary import skeleton must join the working set',
);
for (const entry of ['showImportChoice', 'doImportSingle', 'doImportRoll', 'handleDrop']) {
    const pattern = entry === 'handleDrop'
        ? /const handleDrop = async \(event\) => \{\s*[\s\S]{0,160}?if \(importInProgress \|\| importDialogOpen\)/
        : entry.startsWith('doImport')
            ? new RegExp(`const ${entry} = async \\(\\) => \\{\\s*if \\(importInProgress \\|\\| importDialogOpen\\)`)
            : /const showImportChoice = \(\) => \{\s*if \(importInProgress \|\| importDialogOpen\)/;
    assert.match(main, pattern, `${entry} must reject concurrent import dialogs`);
}
assert.match(
    main,
    /const doImportSingle = async \(\) => \{[\s\S]*?importDialogOpen = true;[\s\S]*?await invoke\('open_file_dialog'\)/,
    'Single import must own the native dialog before opening it',
);
assert.match(
    main,
    /const doImportRoll = async \(\) => \{[\s\S]*?importDialogOpen = true;[\s\S]*?await invoke\('open_file_dialog'\)/,
    'Roll import must own the native dialog before opening it',
);
assert.match(
    main,
    /finally \{\s*importDialogOpen = false;/,
    'Import dialog ownership must always be released',
);
assert.match(main, /function clearImportToast\(\)/);
assert.match(main, /function restoreImportButtons\(\{ clearToast = true \} = \{\}\)/);
assert.match(main, /function initImportToast\(count, sessionId = null\)/);
assert.match(
    main,
    /initImportToast\(payload\.total, payload\.session_id\)/,
    'Import start must bind the backend session without clearing it',
);
const thumbnailSyncStart = main.indexOf('function requestThumbnailSync()');
const thumbnailSyncEnd = main.indexOf('function saveCurrentState()');
const thumbnailSync = main.slice(thumbnailSyncStart, thumbnailSyncEnd);
const importThumbnailBranch = thumbnailSync.match(
    /if \(importInProgress\) \{([\s\S]*?)\n\s*return;\n\s*\}/,
)?.[1] || '';
assert.ok(
    importThumbnailBranch.includes("invoke('get_filmstrip')")
        && importThumbnailBranch.includes('upsertLibraryItem(refreshedItem)')
        && !importThumbnailBranch.includes("allLibraryItems = await invoke('get_filmstrip')"),
    'Thumbnail sync during import must update only the active frame',
);
assert.match(main, /const completedImportSessionIds = new Set\(\)/);
assert.match(main, /completedImportSessionIds\.has\(normalized\)/);
assert.match(main, /markImportSessionCompleted\(payload\.session_id\)/);
assert.match(
    main,
    /sequence <= lastCompletedImportSessionId/,
    'Events from a session older than the last completed import must be rejected',
);
assert.match(
    main,
    /const belongsToCompletedImport = \(item\) =>[\s\S]*?sameSession[\s\S]*?sameRoll[\s\S]*?samePath/,
    'Import completion must clean every residual skeleton from its session or Roll',
);
assert.match(
    main,
    /#filmstrip-container \.film-item\[data-id="\$\{id\}"\]/,
    'Failed import skeletons must be removed from the Develop filmstrip immediately',
);
assert.match(
    main,
    /function switchView\(viewName\)[\s\S]*?viewName === 'history' && libraryViewNeedsRefresh[\s\S]*?renderLibraryAndFilmstrip\(false\)/,
    'Switching to History must consume a pending post-import refresh',
);
// Calibration is about placing two points. It must show the preview that is
// already in memory and let the sampling command decode in the background,
// instead of blocking the modal on a RAW decode and swapping the picture under
// the user's cursor.
assert.doesNotMatch(
    main,
    /await invoke\('get_density_calibration_preview'/,
    'Opening the calibration view must not wait for a RAW decode',
);
assert.match(
    main,
    /const source = item\.embedded_thumbnail_base64 \|\| item\.thumbnail_base64/,
    'Calibration must show the frame preview that is already loaded',
);
assert.match(
    main,
    /setDensitySampleMarker\(kind, x, y\);[\s\S]*?await invoke\('sample_roll_density_reference'/,
    'A calibration click must record its position before the sample is decoded',
);
assert.doesNotMatch(
    css,
    /\.density-reference-selection \.library-item\s*\{[^}]*cursor:\s*crosshair/,
    'Selecting the calibration source image must not imply pixel sampling',
);
assert.match(
    css,
    /\.density-calibration-preview\.is-sampling img\s*\{[^}]*cursor:\s*crosshair/,
    'The crosshair must be limited to active sampling inside the calibration modal',
);

// Phase 4: source relocation must refresh from the backend, clear a restored
// missing frame, and keep the history controls on compiled/themeable classes.
const confirmRelocateSource = main.slice(
    main.indexOf('async function confirmRelocateRoll()'),
    main.indexOf('async function relocateHistoryFrame('),
);
const historyRelocateSource = main.slice(
    main.indexOf('async function relocateHistoryFrame('),
    main.indexOf("btnRelocateRollFolder?.addEventListener"),
);
assert.ok(
    confirmRelocateSource.includes('await renderLibraryAndFilmstrip(false);'),
    'Roll relocation must force a backend refresh after applying the move',
);
assert.ok(
    historyRelocateSource.includes('await renderLibraryAndFilmstrip(false);'),
    'Single-frame relocation must force a backend refresh after applying the move',
);
assert.match(
    main,
    /if \(missingFileId === id\) missingFileId = null;/,
    'A successful state switch must clear the missing-file sentinel',
);
assert.match(
    main,
    /const activeFrameMissing = skipSave\s*\|\|\s*\(Boolean\(activeId\) && missingFileId === activeId\);/,
    'Selecting a missing frame must be recognized before saving old state',
);
assert.match(
    main,
    /if \(!activeFrameMissing\) \{[\s\S]{0,200}?saveCurrentState\(\);/,
    'A missing frame must not overwrite its saved parameters with disabled controls',
);
assert.match(
    main,
    /function getSelectableIdsForCurrentView\(\)[\s\S]{0,700}?getViewSelectableIds\(/,
    'Image selection must resolve through the shared view-selection module',
);
assert.doesNotMatch(
    main,
    /currentView === 'develop'[\s\S]{0,120}?new Set\(\[activeId\]\)/,
    'Develop selection must not collapse to the active frame',
);
assert.match(
    main,
    /currentHistoryRollItemIds = new Set\(historyItemIds\)/,
    'History selection must use the frames rendered for the current roll detail',
);
assert.match(
    main,
    /currentDevelopFilmstripItemIds = new Set\(filmstripItemIds\)/,
    'Develop selection must include every visible filmstrip frame',
);
assert.match(
    main,
    /function setHistoryRollDetail\(rollId\)[\s\S]{0,180}?clearImageSelection\(\)/,
    'Opening, closing or switching a History roll must clear the previous image selection',
);
assert.match(
    main,
    /function getImageDeletionTargets\(ids\) \{[\s\S]{0,200}?pruneImageSelectionToCurrentView\(\)/,
    'Deletion targets must be filtered through the current view selection',
);
assert.match(
    main,
    /function currentExportIds\(\) \{[\s\S]{0,220}?exportModalOverrideIds !== null[\s\S]{0,600}?getSelectableIdsForCurrentView\(\)/,
    'View-filtered export must remain the fallback when no explicit target list is active',
);
assert.match(
    main,
    /openExportModal\(rollItems\.map\(item => item\.id\)\)/,
    'Export Roll must pass its frame list directly instead of changing the visible selection',
);
assert.doesNotMatch(
    main,
    /rememberItems\(rollItems\);[\s\S]{0,300}?selectedLibraryIds\.add/,
    'Export Roll must not write the roll into the cross-view image selection',
);
assert.match(
    main,
    /cb\.onchange = \(\) => renderLibraryAndFilmstrip\(\)/,
    'Filter checkboxes must not pass their Event object as skipFetch',
);
assert.match(
    main,
    /cameraList\.replaceChildren\(\)[\s\S]{0,500}?checkbox\.value = camera/,
    'Camera filters must be built with DOM nodes and textContent',
);
assert.match(main, /selCamera\.replaceChildren\(\)/, 'Camera select options must be rebuilt safely');
assert.match(main, /selFilm\.replaceChildren\(\)/, 'Film select options must be rebuilt safely');
assert.doesNotMatch(main, /cameraList\.innerHTML/, 'Camera filters must not interpolate HTML');
assert.doesNotMatch(main, /selCamera\.innerHTML/, 'Camera select must not interpolate HTML');
assert.doesNotMatch(main, /selFilm\.innerHTML/, 'Film select must not interpolate HTML');
assert.match(
    main,
    /await invoke\('get_roll_filmstrip', \{ rollId: historyRollViewId \}\);[\s\S]{0,120}?if \(renderVersion !== currentVersion\) return;/,
    'A stale History filmstrip response must stop before it mutates the current detail view',
);
assert.match(
    main,
    /if \(currentView !== viewName\) \{[\s\S]{0,120}?clearImageSelection\(\)/,
    'Switching main views must clear the previous image selection',
);
const unpromotedHistorySelection = getViewSelectableIds({
    currentView: 'history',
    historyRollId: 'roll-history',
    libraryItemIds: ['library-only'],
    historyItemIds: ['history-a', 'history-b'],
});
assert.deepEqual([...unpromotedHistorySelection], ['history-a', 'history-b']);
assert.equal(unpromotedHistorySelection.has('library-only'), false);

const developRollSelection = getViewSelectableIds({
    currentView: 'develop',
    developFilmstripItemIds: ['frame-a', 'frame-b', 'frame-c'],
    activeId: 'frame-b',
});
assert.deepEqual(
    [...developRollSelection],
    ['frame-a', 'frame-b', 'frame-c'],
    'Develop Export Roll, filmstrip multi-select and non-active deletion must retain every frame'
);

const libraryAfterHistorySelection = getViewSelectableIds({
    currentView: 'library',
    libraryItemIds: ['library-a'],
});
assert.equal(
    libraryAfterHistorySelection.has('history-a'),
    false,
    'History selection must not leak into Library deletion or export'
);
assert.match(
    main,
    /outgoingSaveError = error;\s*discardPendingImageWrites\(\);/,
    'A failed outgoing save must warn and continue instead of locking navigation',
);
assert.match(
    main,
    /if \(String\(error\)\.includes\('STALE_DEVELOPMENT_OPERATION'\)\) \{\s*discardPendingImageWrites\(\);/,
    'A stale outgoing save must also discard its queued thumbnail IPC'
);
assert.equal(
    (main.match(/showSwitchSaveWarning\(outgoingSaveError\);/g) || []).length,
    2,
    'Both successful and missing-file switches must surface an outgoing save warning'
);
assert.match(
    main,
    /async function selectImage\(id, \{ force = false, skipSave = false \} = \{\}\)/,
    'Missing-frame recovery must be able to skip saving the outgoing state',
);
assert.match(
    main,
    /skipSave: activeWasMissing/,
    'Relocation recovery must skip saving a missing frame after clearing its sentinel',
);
assert.match(
    historyRelocateSource,
    /activeId === item\.id && missingFileId === activeId/,
    'Single-frame relocation must only recover the active missing frame it moved',
);
const relocateButtonSource = main.match(/relocateButton\.className\s*=\s*([^;]+);/)?.[1] || '';
for (const forbidden of [
    'group-hover:',
    'focus:opacity-100',
    'bottom-6',
    'right-1',
    'px-1.5',
    'py-0.5',
    'text-[8px]',
    'text-[9px]',
    'text-[11px]',
    'text-[16px]',
    'bg-black/80',
    'hover:bg-black',
    'border-white/20',
    'border-[#28282c]',
    'bg-[#121214]',
    'break-all',
    'mt-2',
    'border-amber-800/60',
    'bg-amber-950/30',
    'text-amber-200',
    'text-amber-300',
]) {
    assert.ok(
        !relocateButtonSource.includes(forbidden),
        `History frame relocation button uses uncompiled class: ${forbidden}`,
    );
}
assert.match(
    css,
    /\.library-item:hover \.history-frame-relocate-btn,\s*\.library-item:focus-within \.history-frame-relocate-btn/,
    'History frame relocation must use a semantic hover/focus style',
);
assert.match(css, /\.relocate-roll-stats\s*\{/, 'Relocation modal stats need semantic CSS');
assert.match(css, /\.relocate-roll-detail-row\s*\{/, 'Relocation detail rows need semantic CSS');
assert.match(
    css,
    /\.relocate-roll-stat\s*\{[\s\S]*?var\(--panel-raised\)/,
    'Relocation modal stats must use theme variables',
);
assert.match(
    css,
    /\.relocate-roll-detail-row\s*\{[\s\S]*?overflow-wrap:\s*anywhere/,
    'Relocation detail rows must wrap long paths',
);
assert.match(
    css,
    /\.roll-card-secondary-actions\s*\{/,
    'Roll card relocation and edit actions must share a secondary action container',
);
assert.match(
    css,
    /\.roll-relocate-action:hover\s*\{/,
    'Roll card relocation needs a hover state',
);

console.log('Library and roll management contract verified.');
