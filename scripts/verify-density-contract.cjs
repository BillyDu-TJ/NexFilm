const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
    applyStatusMToPrintingDensity,
    getNeutralExposureOffsets,
    trimDensityEndpoints,
} = require('../ui/density-math.js');

function assertClose(actual, expected, epsilon = 1e-12) {
    assert.ok(Math.abs(actual - expected) < epsilon, `${actual} != ${expected}`);
}

const sampleDensity = [0.42, 0.58, 0.71];
const corrected = applyStatusMToPrintingDensity(sampleDensity);
assertClose(corrected[0], 1.0197 * 0.42 + 0.0317 * 0.58 + 0.0091 * 0.71);
assertClose(corrected[1], -0.0052 * 0.42 + 0.8933 * 0.58 + 0.0521 * 0.71);
assertClose(corrected[2], 0.0131 * 0.42 - 0.0011 * 0.58 + 0.9712 * 0.71);

const mainSource = fs.readFileSync(path.join(__dirname, '..', 'ui', 'main.js'), 'utf8');
const commandSource = fs.readFileSync(path.join(__dirname, '..', 'src', 'commands.rs'), 'utf8');
const appStateSource = fs.readFileSync(path.join(__dirname, '..', 'src', 'app_state.rs'), 'utf8');
const shaderMatrixMatch = mainSource.match(/const mat3 STATUS_M = mat3\(([\s\S]*?)\);/);
assert.ok(shaderMatrixMatch, 'WebGL STATUS_M matrix was not found');
// A colour negative gains density where the scene is bright, so every route
// ramps the density upward from D-min. The shader must not invert the
// roll-anchored route a second time.
assert.match(mainSource, /\(density - effective_dmin\) \/ safe_range/);
assert.doesNotMatch(mainSource, /effective_dmax - density/);
assert.match(commandSource, /RollAnchoredDirectInvert/);
assert.match(commandSource, /roll_density_mapping_with_frame_base\(/);
assert.match(
    commandSource,
    /fn detect_frame_base_density\(/,
    'Roll rendering must measure the film base on each frame',
);
assert.match(
    commandSource,
    /fn detect_frame_highlight_fraction\(/,
    'Roll rendering must place the white point from the scene highlights',
);
// A pasted film base is a starting point, not a constant: one Roll can record
// a different clear-film density on either side of a scan pass, and
// subtracting another frame's figure tints that frame end to end. The paste
// therefore measures the target frame and only falls back to the copied figure
// when the frame has no analysis of its own.
assert.match(commandSource, /fn choose_pasted_film_base\(/);
assert.match(
    fs.readFileSync(path.join(__dirname, '..', 'src', 'pipeline.rs'), 'utf8'),
    /const INHERITED_FILM_BASE_SOURCE: &str = "inherited_film_base";/,
);
assert.match(
    commandSource,
    /fn measure_frame_film_base[\s\S]{0,800}?estimate_film_base_f32\(proxy, &item\.geom\)/,
    'Film-base helper must measure the target frame proxy inside Film Area',
);
assert.match(
    commandSource,
    /pub async fn apply_film_base[\s\S]{0,900}?let measured = measure_frame_film_base\(&item\)/,
    'Pasting a film base must measure the target frame',
);
const pasteHandler =
    mainSource.match(/btnPasteSettings\.addEventListener\('click',[\s\S]*?\n\}\);/)?.[0] || '';
assert.ok(pasteHandler, 'the Paste Settings handler was not found');
assert.ok(
    pasteHandler.indexOf('await updateBackendParams(targetId, nextParams);') <
        pasteHandler.indexOf("invoke('apply_film_base'"),
    'Pasted geometry and density limits must be persisted before the film base is measured',
);
assert.match(
    pasteHandler,
    /applied\?\.base_density/,
    'The preview must render the film base the backend installed',
);
assert.doesNotMatch(
    pasteHandler,
    /currentBaseDensity = copiedSettings\.extra\.base_density\.slice\(\);/,
    'The copied film base must not be rendered directly',
);
// Batch Apply and Copy Settings stay separated: the batch carries the frame's
// physical settings (Film Area, film base), while the display endpoints belong
// to Copy Settings. Each target measures its own base the next time it is
// decoded, which is why the batch never opens an image by itself.
const batchSource = fs.readFileSync(
    path.join(__dirname, '..', 'src', 'batch_settings.rs'),
    'utf8',
);
const batchCore = batchSource.split('#[cfg(test)]')[0];
assert.doesNotMatch(
    batchCore,
    /d_min|d_max/,
    'Batch Apply must not move another frame\'s display endpoints',
);
// The modal carries no module picker: the batch always applies the frame's
// Film Area and its film base together.
const htmlSource = fs.readFileSync(path.join(__dirname, '..', 'ui', 'index.html'), 'utf8');
assert.doesNotMatch(
    htmlSource,
    /batch-module-film-area|batch-module-film-base/,
    'Batch Apply must not ask which settings to apply',
);
assert.match(
    mainSource,
    /const modules = \['film_area', 'base_color'\];/,
    'Batch Apply must always send the Film Area and the film base',
);
assert.match(batchSource, /fn mark_inherited_film_base\(/);
assert.match(batchSource, /fn target_keeps_its_own_base\(/);
assert.doesNotMatch(
    batchSource,
    /estimate_film_base_f32|decode_/,
    'Batch Apply must not decode or measure anything',
);
assert.match(
    commandSource,
    /fn remeasure_inherited_film_base\(/,
    'An inherited film base must be re-measured on the frame that inherited it',
);
assert.match(commandSource, /fn inherited_film_base_measurement\(/);
// The measurement runs where the pixels arrive — an already prepared proxy, a
// freshly decoded one, and the export decode — never in the batch itself.
assert.match(
    commandSource,
    /if current_long_edge >= target_long_edge[\s\S]{0,1400}?remeasure_inherited_film_base\(&mut item\)[\s\S]{0,300}?return Ok\(PreparedProxyResult/,
    'An already prepared frame must still re-measure an inherited base',
);
assert.match(
    commandSource,
    /item\.runtime_pipeline_key = Some\(final_resolution_key\);[\s\S]{0,400}?remeasure_inherited_film_base\(&mut item\)/,
    'A freshly decoded frame must re-measure an inherited base',
);
// Exporting a frame must not print another frame's film base either — but the
// measurement happens where the frame gets its pixels (import/prepare above),
// never in the export itself: batch export is read-only and renders exactly
// the persisted base and render mapping the canvas shows. The guard lives
// further down with the batch export body assertions.
// Opening a frame must never de-mask it: stored analysis state is not a user
// action, so only Auto Invert or a Paste Settings commit may show a positive.
assert.doesNotMatch(
    mainSource,
    /storedDevelopedFrame/,
    'Opening a frame must not enable inversion by itself',
);
assert.match(
    mainSource,
    /autoInvertAppliedActiveImage = developedFrame[\s\S]{0,180}?currentFilmPolarity === 'positive' \|\| currentInversionEnabled/,
    'Opening a frame must derive development from the explicit inversion/polarity state',
);
// A frame that was never inverted has no endpoints to render with. Nothing may
// turn it into a positive — the canvas or a stored render — before the user
// runs Auto Invert, which is what Batch Apply used to trigger by accident.
assert.match(appStateSource, /pub fn frame_has_display_endpoints\(/);
assert.match(
    commandSource,
    /pub async fn sync_thumbnail_buffer[\s\S]{0,700}?if !frame_is_developed\(&read_lock\(&item_arc\)\.params\)/,
    'A stored render must not be produced for a frame that was never inverted',
);
assert.match(
    commandSource,
    /pub developed: bool,/,
    'The Develop state must report whether the frame carries display endpoints',
);
assert.match(
    mainSource,
    /const developedFrame = Boolean\(state\.developed\);/,
    'Opening a frame must ask whether an inversion was committed',
);
assert.match(
    mainSource,
    /const showsRenderedPreview = hasRenderedPreview && developedFrame;/,
    'A stored render only counts for a frame that was inverted',
);
// The Roll white point is one value shared by every frame, so it has to come
// from the brightest frame of the Roll. Sampling a few frames can only
// under-estimate it, and a white point below a frame's highlights clips them.
assert.match(
    commandSource,
    /fn measure_roll_highlight_frames\(/,
    'The Roll white point must be measured frame by frame on the whole Roll',
);
assert.doesNotMatch(
    commandSource,
    /median_value\(/,
    'A sampled median cannot be the Roll white point',
);
assert.doesNotMatch(
    commandSource,
    /let sample_step = \(item_arcs\.len\(\) \/ 5\)/,
    'The Roll white point must not be sampled from five frames',
);
assert.match(
    commandSource,
    /highlight_fraction/,
    'The Roll white point must be persisted with the density anchors',
);
assert.match(
    commandSource,
    /current\.max\(fraction\)/,
    'The Roll white point must keep the brightest frame',
);
// The Master D-Min/D-Max sliders stay adjustable on the Roll Anchored route:
// the manual trim is applied on top of the sampled anchors instead of being
// locked out, and the same trim reaches the Rust renderer.
assert.match(mainSource, /currentDMinOffset = current;/);
assert.match(mainSource, /d_min_offset: currentDMinOffset/);
// The trim is a whole-frame exposure/contrast move, and a sampled Roll gives
// every channel a different span: the slider amount is scaled by each channel's
// share of the span, in the shader and in the Rust renderers alike, so the same
// raw offset cannot tint the frame green.
assert.match(mainSource, /u_dmin_trim/);
assert.match(mainSource, /endpoint_span \/ endpoint_span_luma/);
// The upload goes through the keyed helper the Detail chain reads, so the
// uniform call itself is either the plain one or `baseUniform1f`.
assert.match(mainSource, /(?:gl\.uniform1f|baseUniform1f)\(u_dmax_trim_loc, currentDMaxOffset\)/);
assert.match(commandSource, /fn trim_density_endpoints|trim_density_endpoints\(/);
assert.doesNotMatch(
    commandSource,
    /\.map\(\|value\| value \+ density_max_offset\)/,
    'The Master trim must not be a uniform raw density shift',
);
assert.doesNotMatch(
    mainSource,
    /masterDmin\.el\.disabled\s*=/,
    'The Master D-Min slider must stay adjustable after Roll sampling',
);
assert.doesNotMatch(
    mainSource,
    /masterDmax\.el\.disabled\s*=/,
    'The Master D-Max slider must stay adjustable after Roll sampling',
);
assert.match(commandSource, /params\.density\.d_min_offset/);
// There is exactly one density maths for every input class, and it carries no
// per-channel display response: the shared density window plus the working-space
// conversion is the whole mapping. A per-channel film-response curve was tried
// and removed because it changed an already-validated look.
assert.doesNotMatch(
    commandSource,
    /display_response|DisplayResponse/,
    'The unified pipeline must not carry a per-channel display response',
);
assert.doesNotMatch(
    mainSource,
    /display_response|u_display_response/,
    'The WebGL shader must not apply a per-channel display response',
);
assert.match(commandSource, /pipeline_state\.content_range = None/);
assert.match(
    mainSource,
    /pipelineHasCompleteRollAnchors\(currentPipelineState\)\s*&&\s*!showsRenderedPreview/,
    'A Roll frame stays staged until a render it can show exists',
);
assert.match(
    mainSource,
    /autoInvertAppliedActiveImage\s*=\s*true;[\s\S]*proxyHasAnalyzedBase\s*=\s*true;[\s\S]*await reloadDevelopProxy/,
    'Single-frame Auto Invert must reload the analyzed proxy before rendering',
);
const shaderMatrix = shaderMatrixMatch[1]
    .split(',')
    .map(value => Number.parseFloat(value.trim()));
assert.equal(shaderMatrix.length, 9);
const shaderCorrected = [
    shaderMatrix[0] * sampleDensity[0] + shaderMatrix[3] * sampleDensity[1] + shaderMatrix[6] * sampleDensity[2],
    shaderMatrix[1] * sampleDensity[0] + shaderMatrix[4] * sampleDensity[1] + shaderMatrix[7] * sampleDensity[2],
    shaderMatrix[2] * sampleDensity[0] + shaderMatrix[5] * sampleDensity[1] + shaderMatrix[8] * sampleDensity[2],
];
shaderCorrected.forEach((value, channel) => assertClose(corrected[channel], value));

const greenExposure = 0.035;
const offsets = getNeutralExposureOffsets(sampleDensity, greenExposure);
assertClose(corrected[0] + offsets[0], corrected[1] + offsets[1]);
assertClose(corrected[2] + offsets[2], corrected[1] + offsets[1]);

// A Roll batch owns its own token: looking at another frame while it runs must
// leave the work alone, and only the progress card's cancel button or a newer
// batch may stop it.
const selectImageStart = mainSource.indexOf('async function selectImage(');
const selectImageTail = mainSource.slice(selectImageStart + 10);
const selectImageBody = mainSource.slice(
    selectImageStart,
    selectImageStart + 10 + selectImageTail.search(/\n(?:async )?function /)
);
assert.ok(selectImageBody.length > 200, 'selectImage body was not found');
assert.doesNotMatch(
    selectImageBody,
    /cancel_auto_invert_roll/,
    'Selecting a frame must not cancel the Roll batch',
);
assert.match(mainSource, /let autoInvertRollRevision = 0;/);
assert.match(mainSource, /batchToken !== autoInvertRollRevision\) break;/);
assert.match(
    mainSource,
    /invoke\('calibrate_roll_highlight_fraction'[\s\S]*?for \(const frame of frameItems\)/,
    'The Roll white point must be measured before the frames are rendered',
);
assert.match(
    mainSource,
    /async function syncActiveFrameAfterRollInvert\(rollId\)[\s\S]{0,1800}?updateUIFromParams\(activeState\.params, current_geom\)[\s\S]{0,800}?reloadDevelopProxy\(current_geom/,
    'The active frame must refresh its parameters and proxy after a Roll invert',
);
const rollThumbnailRefreshBody = mainSource.slice(
    mainSource.indexOf('async function refreshRollFilmstripThumbnails('),
    mainSource.indexOf("listen('auto_invert_roll_progress'")
);
assert.ok(
    rollThumbnailRefreshBody.length > 200,
    'The Roll thumbnail refresh body was not found'
);
assert.doesNotMatch(
    rollThumbnailRefreshBody,
    /previewCanvas\.style\.display|showThumbnailPlaceholder\(/,
    'A background thumbnail refresh must never take over the Develop canvas'
);
assert.match(
    mainSource,
    /if \(viewName === 'develop'\) \{[\s\S]{0,700}?revealPreviewCanvasIfReady\(activeId, currentImageRequestToken\)/,
    'Returning to Develop must restore a ready WebGL canvas'
);

// The Master trim is scaled per channel, so a neutral frame stays neutral even
// though a sampled Roll measures a different span in every channel. The plain
// uniform shift the sliders used to apply splits the channels instead.
const rollLow = [0.02, -0.01, -0.05];
const rollHigh = [1.22, 1.54, 1.95];
const trimmedRoll = trimDensityEndpoints(rollLow, rollHigh, -0.03, 0.09);
const normalizedRoll = [0, 1, 2].map(channel => {
    const span = rollHigh[channel] - rollLow[channel];
    const density = rollLow[channel] + 0.5 * span;
    return (density - trimmedRoll.dMin[channel]) / (trimmedRoll.dMax[channel] - trimmedRoll.dMin[channel]);
});
assert.ok(
    Math.max(...normalizedRoll) - Math.min(...normalizedRoll) < 1e-9,
    `the Master trim split a neutral frame: ${normalizedRoll}`,
);
const shiftedRoll = [0, 1, 2].map(channel => {
    const span = rollHigh[channel] - rollLow[channel];
    const density = rollLow[channel] + 0.5 * span;
    return (density - (rollLow[channel] - 0.03)) / ((rollHigh[channel] + 0.09) - (rollLow[channel] - 0.03));
});
assert.ok(
    Math.max(...shiftedRoll) - Math.min(...shiftedRoll) > 1e-3,
    'a uniform raw density shift must split the channels',
);

// The Film Area selection changes analysis only: inside and outside the quad
// render identically. The rebate whitening that made "select the whole frame
// and the picture disappears" was removed on purpose, and only the sprocket
// tool may whiten pixels (by its own colour-similarity mask).
assert.doesNotMatch(
    commandSource,
    /film_area_confirmed/,
    'the export renderer must not whiten pixels outside the Film Area quad',
);
assert.doesNotMatch(
    mainSource,
    /if \(sprocket_configured \|\| has_visible_border\)/,
    'the WebGL shader must not whiten outside the Film Area without a sprocket sample',
);
// Batch export is read-only and renders the persisted base and render mapping
// exactly as the canvas shows them. Re-measuring the film on the full
// resolution decode drifted the window away from the preview and wrote the
// new base back to the database. The one exception is an inherited placeholder:
// it is measured at the canvas proxy scale for this render only, never at full
// resolution and never written back.
const batchExportBody =
    commandSource.match(/pub async fn batch_export_images\([\s\S]*?\n\}\n/)?.[0] || '';
assert.ok(batchExportBody.length > 200, 'batch_export_images body was not found');
assert.doesNotMatch(
    batchExportBody,
    /inherited_film_base_measurement|detect_frame_base_density|detect_frame_highlight_fraction|roll_density_mapping_with_frame_base|persist_base_and_pipeline/,
    'batch export must render the persisted state, not re-measure the film',
);
const inheritedExportBody =
    commandSource.match(/fn inherited_export_render_state\([\s\S]*?\n\}\n/)?.[0] || '';
assert.ok(inheritedExportBody.length > 200, 'the inherited export-base fallback was not found');
assert.match(
    inheritedExportBody,
    /decode_scanner_profiled_estimate_image_buffer\([\s\S]*?DecodeMode::DevelopProxy/,
    'an inherited base must be measured from a proxy decode',
);
assert.match(
    inheritedExportBody,
    /target_long_edge = PROXY_LONG_EDGE as u32/,
    'the inherited base measurement must use the canvas proxy scale',
);
assert.match(
    inheritedExportBody,
    /inherited_film_base_render_mapping/,
    'the inherited export must rebuild the same Roll mapping as the first open',
);
assert.doesNotMatch(
    inheritedExportBody,
    /persist_base|persist_base_and_pipeline/,
    'the export-time inherited base measurement must not be written back',
);

// The Auto Invert analysis returns the base it persisted so the canvas can
// commit it immediately. Without this the canvas keeps the previous proxy
// header's base while the stored state moves on, and the post-invert look
// silently differs from any later reopen (the washed-reopen report).
assert.match(
    commandSource,
    /pub struct AutoColorLimits[\s\S]{0,400}?pub base_density: \[f32; 3\]/,
    'AutoColorLimits must report the base the analysis used',
);
const doAutoColorBody =
    mainSource.match(/async function doAutoColor\([\s\S]*?\n\}\n/)?.[0] || '';
assert.ok(doAutoColorBody.length > 200, 'doAutoColor body was not found');
assert.match(
    doAutoColorBody,
    /currentBaseDensity = limits\.base_density\.slice\(0, 3\)/,
    'Auto Invert must commit the analysed base to the canvas immediately',
);
// Frame-scoped render state may not leak across frames: switching images
// resets the invert flag and the base until the new proxy header commits.
const selectImageReset =
    mainSource.match(/proxyPixels = null;[\s\S]{0,300}?readyProxyIds\.delete\(id\);[\s\S]{0,800}?updateUIFromParams/)?.[0] || '';
assert.ok(selectImageReset.length > 100, 'the selectImage reset block was not found');
assert.match(
    selectImageReset,
    /proxyHasAnalyzedBase = false;/,
    'switching frames must reset the invert flag',
);
assert.match(
    selectImageReset,
    /currentBaseDensity = \[0, 0, 0\];/,
    'switching frames must reset the render base',
);

// The staging negative is composited straight onto the page whenever the
// Detail stage is idle. Its alpha must therefore be 1: an alpha-0 staging
// frame turns the whole canvas transparent and the loaded proxy visually
// disappears behind the page background ("open a frame, 1-2 s later the
// picture is gone; Auto Invert brings it back").
const stagingBranch =
    mainSource.match(/if \(u_invert_enabled == 0\) \{[\s\S]*?return;\n        \}/)?.[0] || '';
assert.ok(stagingBranch.length > 200, 'the shader staging branch was not found');
assert.match(
    stagingBranch,
    /outColor = vec4\(linearSrgbToDisplay\(pow\(staged[\s\S]{0,80}?1\.0\);/,
    'the staging frame must render opaque: a transparent staging frame blanks the canvas',
);
// Defensive depth: the canvas element itself carries a dark background so no
// future transparent frame can ever read as a blank white page.
assert.match(
    mainSource,
    /previewCanvas\.style\.backgroundColor = '#050506';/,
    'the preview canvas must pin a dark background behind the alpha-capable context',
);

console.log('Density-domain white balance contract verified.');
