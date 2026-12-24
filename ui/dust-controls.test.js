const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const main = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8');
const i18n = fs.readFileSync(path.join(__dirname, 'i18n.js'), 'utf8');

const flipIndex = html.indexOf('id="btn-flip-v"');
const dustIndex = html.indexOf('id="btn-dust"');
assert.ok(flipIndex >= 0 && dustIndex > flipIndex, 'Dust must sit to the right of Flip Vertical');
const transformToolsEnd = html.indexOf('</div>', html.indexOf('<div class="transform-tools">'));
assert.ok(dustIndex < html.indexOf('<!-- Main Preview -->'), 'Dust belongs to the Develop toolbar');
assert.ok(
    html.slice(flipIndex, dustIndex).includes('w-px h-4 bg-zinc-700'),
    'the toolbar needs a separator immediately before Dust'
);
assert.ok(
    html.slice(dustIndex, html.indexOf('</button>', dustIndex)).includes('toolbar-icon'),
    'Dust must use the shared toolbar icon sizing'
);

const panelStart = html.indexOf('id="dust-panel"');
const panelEnd = html.indexOf('</aside>', panelStart);
assert.ok(panelStart > 0 && panelEnd > panelStart, 'Dust panel is missing');
const panel = html.slice(panelStart, panelEnd);
assert.ok(panel.includes('perspective-panel'), 'Dust panel must reuse the exclusive mode panel shell');
for (const id of [
    'btn-dust-heal', 'btn-dust-clone', 'dust-size', 'dust-feather', 'dust-opacity',
    'dust-visualize', 'dust-threshold', 'dust-count', 'btn-clear-dust',
]) {
    assert.ok(panel.includes(`id="${id}"`), `missing dust control #${id}`);
}
assert.ok(!panel.includes('dust-show-pins'), 'the obsolete Show Pins switch must be removed');
assert.ok(!panel.includes('develop.showPins'), 'the removed switch must not leave an i18n key');
assert.ok(panel.includes('data-i18n="develop.dustPanelTitle"'));
assert.ok(panel.includes('data-i18n="develop.visualizeSpots"'));
assert.ok(
    !/auto[- ]?dust|自动除尘|sensitivity|sensitivity|ir channel|onnx/i.test(panel),
    'Phase 4A must not ship any Phase 4B automatic-dust UI'
);

const cropFunction = main.slice(
    main.indexOf('function setCropMode('),
    main.indexOf('function setPerspectiveMode(')
);
assert.ok(cropFunction.includes('setDustMode(false)'), 'Crop must exit Dust mode');
const perspectiveFunction = main.slice(
    main.indexOf('function setPerspectiveMode('),
    main.indexOf('function constrainPerspectiveScale(')
);
assert.ok(perspectiveFunction.includes('setDustMode(false)'), 'Perspective must exit Dust mode');
const calibrationFunction = main.slice(
    main.indexOf('function enterCalibrationMode('),
    main.indexOf('function exitCalibrationMode(')
);
assert.ok(calibrationFunction.includes('setDustMode(false)'), 'Film Area must exit Dust mode');
const switchViewStart = main.indexOf('function switchView(');
const switchViewEnd = main.indexOf('\nfunction ', switchViewStart + 10);
const switchViewSource = main.slice(switchViewStart, switchViewEnd);
assert.ok(
    switchViewStart >= 0
    && switchViewSource.includes("viewName !== 'develop' && isDustMode")
    && switchViewSource.includes('setDustMode(false)'),
    'leaving Develop must exit Dust mode'
);
const doubleClickStart = main.indexOf("previewViewport.addEventListener('dblclick'");
const doubleClickEnd = main.indexOf('\n});', doubleClickStart);
const doubleClickSource = main.slice(doubleClickStart, doubleClickEnd);
assert.ok(
    doubleClickStart >= 0
    && doubleClickEnd > doubleClickStart
    && doubleClickSource.includes(
        'if (!activeId || isCropMode || isPerspectiveMode || isDustMode) return;'
    ),
    'Dust mode must suppress double-click reset of the develop view transform'
);
const availabilityStart = main.indexOf('function dustInteractionReady(');
const availabilityEnd = main.indexOf('function setDustMode(', availabilityStart);
const availabilitySource = main.slice(availabilityStart, availabilityEnd);
assert.ok(
    availabilityStart >= 0
    && availabilitySource.includes('activeProxyIsFull')
    && availabilitySource.includes('activeFrameKeepsRollAnchorNegative')
    && availabilitySource.includes('btnDust.disabled = !ready')
    && availabilitySource.includes('if (!ready && isDustMode) setDustMode(false)'),
    'Dust must stay disabled until the full WebGL proxy is visible'
);

assert.ok(/key === 'q' \|\| key === 'j'/.test(main), 'Q/J mode shortcut is missing');
assert.ok(main.includes("event.code === 'BracketLeft'"), 'bracket size shortcuts are missing');
assert.ok(main.includes("event.code === 'BracketRight'"));
assert.ok(/key === 'a'/.test(main), 'Visualize Spots shortcut is missing');
assert.ok(!/key === 'h'/.test(main), 'the obsolete H shortcut must be removed');
assert.ok(!main.includes('deleteSelectedDustSpot'), 'old hidden selection deletion must be removed');
assert.ok(main.includes("event.key === 'Escape'"));
assert.ok(main.includes('isSpacePressed || event.button === 1'), 'Space+drag pan is missing');
assert.ok(main.includes('event.altKey'), 'Alt source picking is missing');
const finishStart = main.indexOf('async function finishDustGesture(');
const finishEnd = main.indexOf('function handleDustMouseUp(', finishStart);
const finishSource = main.slice(finishStart, finishEnd);
assert.ok(finishStart >= 0 && finishEnd > finishStart, 'dust gesture completion is missing');
assert.ok(
    finishSource.includes("dustMode === 'clone'") && finishSource.includes('await suggestDustSource(spot)'),
    'only Clone may request a fallback source; default Heal must stay source-free'
);
assert.ok(
    finishSource.indexOf('await suggestDustSource(spot)')
        < finishSource.indexOf('targetId !== activeId || token !== currentImageRequestToken'),
    'Clone must discard a suggested source if the image changed while it was in flight'
);
assert.ok(
    finishSource.includes('painting.gestureOrder.previous')
    && finishSource.indexOf('await painting.gestureOrder.previous')
        < finishSource.indexOf('pushUndoState();')
    && finishSource.indexOf('pushUndoState();')
        < finishSource.indexOf('currentDustSpots = [...currentDustSpots, spot];'),
    'fast consecutive Clone strokes must serialize before capturing the next undo snapshot'
);
assert.ok(main.includes('let dustStickyCloneOffset = null;'), 'sticky Clone offset state is missing');
const mouseDownStart = main.indexOf('function handleDustMouseDown(');
const mouseDownEnd = main.indexOf('function handleDustMouseMove(', mouseDownStart);
const mouseDownSource = main.slice(mouseDownStart, mouseDownEnd);
assert.ok(
    mouseDownStart >= 0 && mouseDownEnd > mouseDownStart
    && /dustPendingSourceOffset = sourceUv;\s*if \(dustMode === 'clone'\) dustStickyCloneOffset = null;/
        .test(mouseDownSource),
    'Alt+Click in Clone mode must replace the previous sticky source point'
);
assert.ok(
    /const pendingSourceOffset = dustPendingSourceOffset;\s*dustPendingSourceOffset = null;/
        .test(mouseDownSource),
    'a stroke must consume a pending Alt+Click source exactly once'
);
assert.ok(
    /const stickyOffset = dustMode === 'clone'\s*&& !pendingSourceOffset\s*&& Array\.isArray\(dustStickyCloneOffset\)\s*\? dustStickyCloneOffset\s*: null;/
        .test(mouseDownSource)
    && mouseDownSource.includes('sourceOffset: pendingSourceOffset,')
    && mouseDownSource.includes('stickyOffset,'),
    'Clone strokes must carry either a pending source or the inherited sticky offset'
);
assert.ok(
    finishSource.includes('hasPendingSourceOffset')
    && finishSource.includes('hasStickyOffset')
    && finishSource.includes('painting.sourceOffset[0] - points[0][0]')
    && finishSource.includes('painting.sourceOffset[1] - points[0][1]')
    && finishSource.includes('painting.stickyOffset[0]')
    && finishSource.includes('painting.stickyOffset[1]'),
    'Clone completion must convert an explicit source to an offset and reuse a sticky offset'
);
assert.ok(
    /if \(dustMode === 'clone'\s*&& !hasPendingSourceOffset\s*&& !hasStickyOffset\) \{\s*suggested = await suggestDustSource\(spot\);/
        .test(finishSource),
    'Clone must request an automatic source only when it has neither an explicit nor sticky source'
);
const stickySaveIndex = finishSource.indexOf(
    'dustStickyCloneOffset = [spot.source_offset[0], spot.source_offset[1]];'
);
const finalValidityGuardIndex = finishSource.lastIndexOf(
    'painting.gestureRevision !== dustGestureRevision'
);
assert.ok(
    /if \(dustMode === 'clone' && hasPendingSourceOffset\) \{\s*dustStickyCloneOffset = \[spot\.source_offset\[0\], spot\.source_offset\[1\]\];\s*\}/
        .test(finishSource)
    && stickySaveIndex > finalValidityGuardIndex
    && finalValidityGuardIndex > finishSource.indexOf('await painting.gestureOrder.previous'),
    'only a still-valid explicit Clone source may lock the sticky offset'
);
const cancelStart = main.indexOf('function cancelDustGesture()');
const cancelEnd = main.indexOf('function handleDustMouseDown(', cancelStart);
const cancelSource = main.slice(cancelStart, cancelEnd);
assert.ok(
    cancelStart >= 0 && cancelEnd > cancelStart
    && cancelSource.includes('dustStickyCloneOffset = null;'),
    'cancelDustGesture must clear the sticky Clone offset'
);
const setModeStart = main.indexOf('function setDustMode(enabled)');
const setModeEnd = main.indexOf('function syncDustOverlayCursorClasses(', setModeStart);
const setModeSource = main.slice(setModeStart, setModeEnd);
assert.ok(
    setModeStart >= 0 && setModeEnd > setModeStart
    && setModeSource.includes('dustStickyCloneOffset = null;'),
    'setDustMode(false) must clear the sticky Clone offset'
);
const healStart = main.indexOf("btnDustHeal?.addEventListener('click'");
const healEnd = main.indexOf("btnDustClone?.addEventListener", healStart);
const healSource = main.slice(healStart, healEnd);
assert.ok(
    healStart >= 0 && healEnd > healStart
    && healSource.includes('dustStickyCloneOffset = null;'),
    'switching back to Heal must clear the sticky Clone offset'
);
const syncCursorStart = main.indexOf('function syncDustOverlayCursorClasses(');
const syncCursorEnd = main.indexOf('function decodeBase64Bytes(', syncCursorStart);
const syncCursorSource = main.slice(syncCursorStart, syncCursorEnd);
assert.ok(
    syncCursorStart >= 0 && syncCursorEnd > syncCursorStart
    && syncCursorSource.includes('Boolean(isDustMode && (isPanning || space))')
    && syncCursorSource.includes("dustOverlay.classList.toggle('is-panning', panning)")
    && syncCursorSource.includes('Boolean(isDustMode && !isPanning && !space && alt)')
    && syncCursorSource.includes("dustOverlay.classList.toggle(\n        'is-source-picker'"),
    'dust cursor helper must let panning override Alt source picking'
);
const moveStart = main.indexOf('function handleDustMouseMove(');
const moveEnd = main.indexOf('async function finishDustGesture(', moveStart);
const moveSource = main.slice(moveStart, moveEnd);
assert.ok(
    moveStart >= 0 && moveEnd > moveStart
    && moveSource.includes('syncDustOverlayCursorClasses({')
    && moveSource.includes('alt: Boolean(event.altKey),')
    && moveSource.includes('space: isSpacePressed,'),
    'mouse movement must synchronize the dust cursor with the live Space and Alt states'
);
const spaceIfIndex = main.indexOf("if (e.code !== 'Space') return;");
const spaceListenersStart = main.lastIndexOf("window.addEventListener('keydown'", spaceIfIndex);
const spaceListenersEnd = main.indexOf(
    "previewViewport.addEventListener('mousedown'",
    spaceListenersStart
);
const spaceListenersSource = main.slice(spaceListenersStart, spaceListenersEnd);
assert.ok(
    spaceIfIndex >= 0
    && spaceListenersStart >= 0
    && spaceListenersEnd > spaceListenersStart
    && /isSpacePressed = true;\s*syncDustOverlayCursorClasses\(\{ space: true, alt: Boolean\(e\.altKey\) \}\)/
        .test(spaceListenersSource)
    && /if \(e\.code === 'Space'\) \{\s*isSpacePressed = false;\s*syncDustOverlayCursorClasses\(\{ space: false, alt: Boolean\(e\.altKey\) \}\);\s*\}/
        .test(spaceListenersSource)
    && /window\.addEventListener\('blur', \(\) => \{\s*isSpacePressed = false;\s*isPanning = false;\s*syncDustOverlayCursorClasses\(\{ space: false, alt: false \}\);\s*\}\);/
        .test(spaceListenersSource),
    'Space keydown, keyup and window blur must synchronize both dust cursor classes'
);
const dustKeyIfIndex = main.indexOf(
    "if (currentView !== 'develop' || hasActiveModalOverlay()) return;"
);
const dustKeysStart = main.lastIndexOf("window.addEventListener('keydown'", dustKeyIfIndex);
const dustKeysEnd = main.indexOf(
    '// WebGL Render Pipeline & Visualization',
    dustKeysStart
);
const dustKeysSource = main.slice(dustKeysStart, dustKeysEnd);
const dustKeyupStart = dustKeysSource.indexOf("window.addEventListener('keyup', event => {");
const dustKeydownSource = dustKeysSource.slice(0, dustKeyupStart);
assert.ok(
    dustKeyIfIndex >= 0
    && dustKeysStart >= 0
    && dustKeysEnd > dustKeysStart
    && dustKeyupStart > 0
    && /if \(event\.key === 'Alt'\) \{\s*syncDustOverlayCursorClasses\(\{ alt: true \}\);\s*return;\s*\}/
        .test(dustKeydownSource)
    && /if \(!isDustMode\) return;\s*if \(event\.key === 'Alt'\)/.test(dustKeydownSource)
    && /window\.addEventListener\('keyup', event => \{\s*if \(event\.key !== 'Alt' \|\| !isDustMode\) return;\s*syncDustOverlayCursorClasses\(\{ alt: false \}\);\s*\}\);/
        .test(dustKeysSource.slice(dustKeyupStart)),
    'Alt keydown and keyup must synchronize the source-picker cursor only in Dust mode'
);
const i18nChangeStart = main.indexOf('i18n.onChange(() => {');
const i18nChangeEnd = main.indexOf('\n    });', i18nChangeStart);
const i18nChangeSource = main.slice(i18nChangeStart, i18nChangeEnd);
assert.ok(
    i18nChangeStart >= 0
    && i18nChangeEnd > i18nChangeStart
    && i18nChangeSource.includes('i18n.apply();')
    && i18nChangeSource.includes('updateDustModeAvailability();')
    && i18nChangeSource.indexOf('i18n.apply();')
        < i18nChangeSource.indexOf('updateDustModeAvailability();'),
    'language changes must refresh the Dust button availability label after applying translations'
);

const enqueueStart = main.indexOf('function enqueueDustCommit(');
const enqueueEnd = main.indexOf('async function commitDustSpots(', enqueueStart);
const enqueueSource = main.slice(enqueueStart, enqueueEnd);
assert.ok(enqueueStart >= 0 && enqueueEnd > enqueueStart, 'dust commit queue is missing');
assert.ok(main.includes('let dustCommitRevision = 0;'), 'dust commit revision counter is missing');
assert.ok(
    main.includes('let dustCommitInFlight = null;')
    && main.includes('let pendingDustCommit = null;')
    && main.includes('let dustCommitDrainPromise = null;')
    && !main.includes('dustCommitChain'),
    'dust commits must use a single-flight coalescing queue instead of an unbounded chain'
);
const performStart = main.indexOf('async function performDustCommit(');
const scheduleStart = main.indexOf('function scheduleDustCommitDrain(');
const performSource = main.slice(performStart, scheduleStart);
const scheduleSource = main.slice(scheduleStart, enqueueStart);
assert.ok(
    performSource.includes("invoke('set_dust_spots'")
    && performSource.includes('commitRevision === dustCommitRevision')
    && performSource.indexOf('applyDustPatchResult(result)')
        < performSource.indexOf('commitRevision === dustCommitRevision'),
    'stale dust IPC results must still upload their patch but never overwrite newer spots'
);
assert.ok(
    (main.match(/invoke\('set_dust_spots'/g) || []).length === 1,
    'there must be only one set_dust_spots IPC call site'
);
assert.ok(
    scheduleSource.includes('while (pendingDustCommit)')
    && scheduleSource.includes('if (dustCommitInFlight)')
    && scheduleSource.includes('const commit = pendingDustCommit;')
    && scheduleSource.includes('pendingDustCommit = null;')
    && scheduleSource.includes('const inFlight = performDustCommit(commit);')
    && scheduleSource.includes('dustCommitInFlight = inFlight;'),
    'an in-flight IPC must be followed by at most one coalesced pending snapshot'
);
assert.ok(
    enqueueSource.includes('pendingDustCommit = {')
    && ['targetId', 'token', 'generation', 'snapshot', 'commitRevision']
        .every(key => enqueueSource.includes(key))
    && enqueueSource.includes('return scheduleDustCommitDrain();'),
    'new strokes during an in-flight IPC must overwrite the pending snapshot and target metadata'
);
const flushStart = main.indexOf('async function flushDustCommitQueue(');
const flushEnd = main.indexOf('async function commitDustSpots(', flushStart);
const flushSource = main.slice(flushStart, flushEnd);
assert.ok(
    flushStart >= 0 && flushEnd > flushStart
    && flushSource.includes('dustCommitInFlight')
    && flushSource.includes('pendingDustCommit')
    && flushSource.includes('await waiter'),
    'flushDustCommitQueue must wait for both the in-flight and pending dust commits'
);
assert.ok(
    performSource.includes('requestDustThumbnailRefresh()')
    && !performSource.includes('requestThumbnailSync()'),
    'dust commit completion must use the debounced thumbnail refresh'
);
const dustThumbnailStart = main.indexOf('function requestDustThumbnailRefresh(');
const dustThumbnailEnd = main.indexOf('async function performDustCommit(', dustThumbnailStart);
const dustThumbnailSource = main.slice(dustThumbnailStart, dustThumbnailEnd);
assert.ok(
    dustThumbnailSource.includes('void requestThumbnailSync') === false
    && dustThumbnailSource.includes('requestThumbnailSync();')
    && dustThumbnailSource.includes('}, 1200);')
    && dustThumbnailSource.includes('targetId !== activeId'),
    'thumbnail refresh must debounce continuous dust strokes for 1200 ms'
);

const selectStart = main.indexOf('async function selectImage(');
const selectEnd = main.indexOf('async function selectFilmMode(', selectStart);
const selectSource = main.slice(selectStart, selectEnd);
assert.ok(selectStart >= 0 && selectEnd > selectStart, 'image selection flow is missing');
assert.ok(
    selectSource.includes('cancelDustGesture();')
    && selectSource.includes('await flushDustCommitQueue();'),
    'switching images must clear the dust gesture and await the final dust commit'
);

const exportStart = main.indexOf("btnConfirmExport.addEventListener('click'");
const exportEnd = main.indexOf("document.addEventListener('keydown'", exportStart);
const exportSource = main.slice(exportStart, exportEnd);
assert.ok(exportStart >= 0 && exportEnd > exportStart, 'batch export click handler is missing');
assert.ok(
    exportSource.includes('await flushDustCommitQueue();')
    && exportSource.includes('await geometrySyncChain.catch(() => {});')
    && exportSource.indexOf('await flushPendingBackendSync();')
        < exportSource.indexOf('await flushDustCommitQueue();')
    && exportSource.indexOf('await flushDustCommitQueue();')
        < exportSource.indexOf('await geometrySyncChain.catch(() => {});')
    && exportSource.indexOf('await geometrySyncChain.catch(() => {});')
        < exportSource.indexOf('captureActiveCanvasThumbnail()')
    && exportSource.indexOf('await geometrySyncChain.catch(() => {});')
        < exportSource.indexOf("invoke('batch_export_images'"),
    'batch export must flush dust commits and geometry sync before capturing and exporting'
);

const contactSheetStart = main.indexOf('async function exportContactSheet(');
const contactSheetEnd = main.indexOf('btnExportContactSheetConfirm.addEventListener', contactSheetStart);
const contactSheetSource = main.slice(contactSheetStart, contactSheetEnd);
assert.ok(
    contactSheetStart >= 0 && contactSheetEnd > contactSheetStart,
    'contact sheet export flow is missing'
);
assert.ok(
    contactSheetSource.includes('await flushDustCommitQueue();')
    && contactSheetSource.includes('await geometrySyncChain.catch(() => {});')
    && contactSheetSource.indexOf('await flushPendingBackendSync();')
        < contactSheetSource.indexOf('await flushDustCommitQueue();')
    && contactSheetSource.indexOf('await flushDustCommitQueue();')
        < contactSheetSource.indexOf('await geometrySyncChain.catch(() => {});')
    && contactSheetSource.indexOf('await geometrySyncChain.catch(() => {});')
        < contactSheetSource.indexOf('captureActiveCanvasThumbnail()')
    && contactSheetSource.indexOf('await geometrySyncChain.catch(() => {});')
        < contactSheetSource.indexOf("invoke('render_contact_sheet_frame'"),
    'contact sheet export must flush dust commits and geometry sync before rendering frames'
);

const restoreStart = main.indexOf('async function restoreEditHistory(');
const restoreEnd = main.indexOf('async function ', restoreStart + 1);
const restoreSource = main.slice(restoreStart, restoreEnd);
assert.ok(
    restoreSource.includes('await flushDustCommitQueue();')
    && restoreSource.indexOf('await commitDustSpots(nextDustSpots);')
        < restoreSource.indexOf("invoke('restore_image_edit_state'")
    && restoreSource.indexOf('await commitDustSpots(nextDustSpots);')
        < restoreSource.indexOf('await updateBackendParams(imageId, nextState.params);'),
    'undo/redo must commit the dust snapshot before restoring backend parameters'
);

const patchStart = main.indexOf('function uploadDustPatch(');
const patchEnd = main.indexOf('function applyDustPatchResult(');
const patchFunction = main.slice(patchStart, patchEnd);
assert.ok(patchStart >= 0 && patchEnd > patchStart, 'dirty patch upload helper is missing');
assert.ok(patchFunction.includes('gl.texSubImage2D'), 'dust dirty patch must use texSubImage2D');
assert.ok(
    patchFunction.includes('previewMipmapDirty = true;')
    && patchFunction.includes('isPreviewTextureMinified()')
    && patchFunction.includes('previewLevelZeroFilter()')
    && patchFunction.includes('previewMipmapFilterLowered = true;')
    && patchFunction.includes('schedulePreviewMipmapRebuild()')
    && !patchFunction.includes('zoomLevel < 1'),
    'uploaded patches must sample level 0 when minified and schedule a 300 ms mipmap rebuild'
);
const mipmapStart = main.indexOf('function rebuildPreviewMipmapNow(');
const mipmapEnd = main.indexOf('function uploadDustPatch(', mipmapStart);
const mipmapSource = main.slice(mipmapStart, mipmapEnd);
assert.ok(mipmapStart >= 0 && mipmapEnd > mipmapStart, 'mipmap debounce helpers are missing');
assert.ok(mipmapSource.includes('gl.generateMipmap'), 'dust patches must regenerate mipmaps');
assert.ok(mipmapSource.includes('previewTextureMipmap'), 'mipmap capability must be respected');
assert.ok(
    main.includes('let previewMipmapFilterLowered = false;')
    && mipmapSource.includes('gl.LINEAR_MIPMAP_LINEAR')
    && mipmapSource.includes('previewMipmapDirty = false;')
    && mipmapSource.includes('const wasLowered = previewMipmapFilterLowered;')
    && mipmapSource.includes('previewMipmapFilterLowered = false;')
    && mipmapSource.includes('if (wasLowered || isPreviewTextureMinified()) requestRender();')
    && mipmapSource.includes('}, 300);'),
    'the 300 ms rebuild must restore LINEAR_MIPMAP_LINEAR and only redraw when the filter was lowered or the texture is minified'
);
const scaleStart = main.indexOf('function previewTextureScaleFor(');
const scaleEnd = main.indexOf('function previewLevelZeroFilter(', scaleStart);
const scaleSource = main.slice(scaleStart, scaleEnd);
assert.ok(
    scaleSource.includes('const previewTextureScale = Math.max(proxyWidth, proxyHeight, 1)')
    && scaleSource.includes('/ Math.max(renderWidth, renderHeight, 1)')
    && scaleSource.includes('return previewTextureScale;')
    && scaleSource.includes('return previewTextureScale() > 1.0;')
    && scaleSource.includes('if (zoomLevel > 1 && proxyWidth > 0 && proxyHeight > 0)')
    && scaleSource.includes('previewCanvas.getBoundingClientRect?.()')
    && scaleSource.includes('window.devicePixelRatio || 1')
    && scaleSource.includes('Math.ceil(displayedWidth)')
    && scaleSource.includes('Math.ceil(displayedHeight)'),
    'mipmap decisions must use the real proxy/render ratio including the displayed zoom and DPR'
);
const ensureMipmapStart = main.indexOf('function ensurePreviewMipmapForRender(');
const ensureMipmapEnd = main.indexOf('function uploadDustPatch(', ensureMipmapStart);
const ensureMipmapSource = main.slice(ensureMipmapStart, ensureMipmapEnd);
assert.ok(
    ensureMipmapSource.includes('previewMipmapDirty')
    && ensureMipmapSource.includes('isPreviewTextureMinified()')
    && ensureMipmapSource.includes('gl.TEXTURE_MIN_FILTER')
    && ensureMipmapSource.includes('previewLevelZeroFilter()')
    && ensureMipmapSource.includes('previewMipmapFilterLowered = true;')
    && ensureMipmapSource.includes('schedulePreviewMipmapRebuild()'),
    'render entry must force level-0 sampling when zooming out inside the debounce window'
);
assert.ok(
    scaleSource.includes('previewLevelZeroFilter()') === false
    && !main.includes('zoomLevel < 1'),
    'zooming must no longer use the old zoomLevel < 1 mipmap heuristic'
);

const applyStart = main.indexOf('function applyDustPatchResult(');
const applyEnd = main.indexOf('async function suggestDustSource(', applyStart);
const applySource = main.slice(applyStart, applyEnd);
assert.ok(
    applySource.includes('const patches = dustPatchTiles(result);')
    && applySource.includes('for (const tile of patches)')
    && applySource.includes('updateDustPixelCopy(proxyPixels, rect, working);')
    && applySource.includes('uploadDustPatch(rect, working)')
    && applySource.includes('patches.some(tile => !rectInTexture(tile?.rect))'),
    'dust patch results must upload every compact tile'
);
assert.ok(
    applySource.indexOf('uploadDustPatch(rect, working)')
        < applySource.indexOf('proxyCache.delete(activeId)')
    && applySource.indexOf('proxyCache.delete(activeId)')
        < applySource.indexOf('renderWebGL({ skipInstantThumbnail: true, skipHistogram: true });'),
    'all tiles must upload before dropping the proxy cache and rendering once'
);
assert.equal(
    (applySource.match(/uploadDustPatch\(rect, working\)/g) || []).length,
    1,
    'multi-tile upload must stay inside a single loop'
);
assert.ok(
    (applySource.match(/renderWebGL\(\{ skipInstantThumbnail: true, skipHistogram: true \}\);/g) || []).length === 1
    && !applySource.includes('renderWebGL();'),
    'multi-tile patches must issue exactly one render after all uploads, skipping histogram and instant thumbnail readback'
);

const renderStart = main.indexOf('function renderWebGL(options = {})');
const renderEnd = main.indexOf('// WebGL already owns', renderStart);
const renderSource = main.slice(renderStart, renderEnd);
assert.ok(
    renderStart >= 0 && renderEnd > renderStart
    && renderSource.includes('skipInstantThumbnail = false')
    && renderSource.includes('skipHistogram = false')
    && renderSource.includes('!skipHistogram && !sliderDragActive')
    && renderSource.includes('if (!skipInstantThumbnail) scheduleInstantThumbnailUpdate({ immediate: true });'),
    'renderWebGL must skip histogram FBO readback and instant thumbnail capture for dust patch frames'
);

const resolutionScheduleStart = main.indexOf('function schedulePreviewResolutionRefresh(');
const resolutionScheduleEnd = main.indexOf(
    'async function refreshActivePreviewResolution()',
    resolutionScheduleStart
);
const resolutionScheduleSource = main.slice(resolutionScheduleStart, resolutionScheduleEnd);
assert.ok(
    resolutionScheduleStart >= 0 && resolutionScheduleEnd > resolutionScheduleStart
    && resolutionScheduleSource.includes('function schedulePreviewResolutionRefresh(delay = 350)')
    && resolutionScheduleSource.includes('if (dustPainting || dustCommitInFlight || pendingDustCommit)')
    && resolutionScheduleSource.includes('schedulePreviewResolutionRefresh(600);')
    && resolutionScheduleSource.includes('}, delay);')
    && !resolutionScheduleSource.includes('}, 180);'),
    'preview resolution upgrades must debounce for 350 ms and defer for 600 ms while dust is being painted or committed'
);

const refreshStart = main.indexOf('async function refreshActivePreviewResolution()');
const refreshEnd = main.indexOf('function queueProxyPrewarm(', refreshStart);
const refreshSource = main.slice(refreshStart, refreshEnd);
assert.ok(
    refreshSource.includes('dustPainting')
    && refreshSource.includes('dustCommitInFlight')
    && refreshSource.includes('pendingDustCommit')
    && refreshSource.includes('await flushDustCommitQueue();')
    && refreshSource.indexOf('await flushDustCommitQueue();')
        < refreshSource.indexOf('await loadProxyImage(token, current_geom, {')
    && /await flushDustCommitQueue\(\);[\s\S]{0,240}token !== currentImageRequestToken \|\| targetId !== activeId/
        .test(refreshSource),
    'resolution upgrades must converge dust commits before replacing the GPU texture'
);

assert.ok(!main.includes('proxyCleanPixels'), 'the unused clean-source copy must be removed');
assert.ok(!main.includes('cleanPixelsBase64'), 'the unused clean-pixel IPC payload must not be decoded');
assert.ok(main.includes('pixelsBase64'), 'the backend patch response is not wired up');
assert.ok(main.includes("invoke('set_dust_spots'"), 'dust persistence command is missing');

for (const key of [
    'develop.dust',
    'develop.dustPanelTitle',
    'develop.visualizeSpots',
    'develop.heal',
    'develop.clone',
    'develop.clearDust',
]) {
    assert.ok(i18n.includes(`'${key}'`), `missing i18n key ${key}`);
}

console.log('Dust controls contract tests passed.');
