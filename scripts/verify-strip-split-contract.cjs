const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');

const html = read('ui/index.html');
const main = read('ui/main.js');
const i18n = read('ui/i18n.js');
const workbench = read('ui/strip-workbench.js');
const commands = read('src/commands.rs');
const persistence = read('src/persistence.rs');
const appState = read('src/app_state.rs');
const mainRs = read('src/main.rs');
const stripSplit = read('src/strip_split.rs');
const sourceRegion = read('src/source_region.rs');

const toolsPopover = html.match(/id="menu-tools-popover"[\s\S]*?<\/div>/)?.[0] || '';
assert.match(toolsPopover, /id="menu-tools-strip-crop"/);
assert.match(toolsPopover, /id="btn-calibrate-density"/);
assert.doesNotMatch(
    html.match(/id="view-library"[\s\S]*?id="library-grid"/)?.[0] || '',
    /id="btn-calibrate-density"/,
    'Calibrate Film must no longer live in the Library toolbar',
);

for (const action of ['strip-crop', 'calibrate', 'negative', 'positive']) {
    assert.match(
        html,
        new RegExp(`data-library-context-action="${action}"`),
        `Library context action ${action} is missing`,
    );
}
for (const id of [
    'strip-workbench-modal',
    'strip-workbench-canvas',
    'btn-strip-detection',
    'btn-strip-confirm',
    'btn-strip-restore',
    'strip-apply-roll',
    'strip-save-tiff',
    'roll-strip-scan',
    'strip-suggestion-banner',
]) {
    assert.match(html, new RegExp(`id="${id}"`), `${id} is missing`);
}
assert.match(html, /<script src="strip-workbench\.js"><\/script>/);

assert.match(main, /window\.NexFilmStripWorkbench\?\.init/);
assert.match(main, /async function openStripWorkbenchForSelection/);
assert.match(main, /invoke\('get_strip_candidate_ids'/);
assert.match(main, /invoke\('delete_images'[\s\S]{0,180}frame_id: id/);
assert.match(main, /function itemIdentity\(item\)[\s\S]{0,120}item\.status !== 'importing'/);
assert.match(main, /function itemPathIdentity\(item\)/);
assert.match(main, /itemPathIdentity\(i\) === payloadIdentity/);
assert.match(main, /target\.frame_id/);
assert.match(main, /proxyCache\.delete\(id\)/);
assert.match(main, /imageStates\.delete\(id\)/);
assert.match(main, /await renderLibraryAndFilmstrip\(false\)/);
assert.match(main, /selectImage\(change\.activeReplacement\.id/);
assert.match(
    main,
    /async function openStripWorkbenchForSelection\(\)[\s\S]{0,500}const items = stripWorkbenchSelectionItems\(\)/,
);
assert.match(main, /function rollFrameItems\(roll, candidates\)/);
assert.match(main, /const historyItems = rollFrameItems\(currentRoll, items\)/);
assert.match(main, /const knownRollItems = rollFrameItems\(roll, itemIndex\.values\(\)\)/);
assert.match(
    main,
    /btnCalibrateDensity\.addEventListener\('click', \(\) => \{[\s\S]{0,100}switchView\('library'\)/,
);
assert.match(main, /openDensityCalibration\(selected\)/);
assert.match(main, /pendingStripWorkbenchRollId/);
assert.match(main, /refreshStripSuggestionBanner/);
assert.match(main, /dismissedStripSuggestionSignatures/);

assert.match(workbench, /invoke\('detect_strip_frames'/);
assert.match(workbench, /invoke\('split_strip_frame'/);
assert.match(workbench, /invoke\('restore_strip_parent'/);
assert.match(workbench, /angle_degrees/);
assert.match(workbench, /frame_index/);
assert.match(workbench, /strip-workbench-canvas/);
assert.match(workbench, /pointerToImagePixels/);
assert.match(workbench, /frame\.width \* layout\.imageWidth/);
assert.match(workbench, /for \(const strip of splitTargets\)/);
assert.match(workbench, /target\.matches\('input, textarea, select'\)/);
assert.match(workbench, /strip\.batchTiffHint/);

assert.match(i18n, /'menu\.tools'/);
assert.match(i18n, /'strip\.menuOpen'/);
assert.match(i18n, /'strip\.applyRoll'/);
assert.match(i18n, /'strip\.saveTiff'/);
assert.match(i18n, /'strip\.splitPartial'/);
assert.match(i18n, /'strip\.batchTiffHint'/);

assert.match(appState, /pub struct SourceRegion/);
assert.match(appState, /pub source_region: Option<SourceRegion>/);
assert.match(appState, /pub film_polarity: FilmPolarity/);
assert.match(appState, /pub frame_ids: Vec<String>/);
assert.match(stripSplit, /pub fn detect_strip_frames/);
assert.match(stripSplit, /fn estimate_tilt/);
assert.match(stripSplit, /fn refine_with_dynamic_programming/);
assert.match(stripSplit, /upright_dx \* cos - upright_dy \* sin/);
assert.match(stripSplit, /tilted_region_centers_rotate_in_source_pixel_space/);
assert.match(sourceRegion, /pub fn crop_u16/);
assert.match(sourceRegion, /pub fn crop_f32/);
assert.match(sourceRegion, /region_adjusted_decode_target/);
assert.match(sourceRegion, /total_weight/);
assert.match(sourceRegion, /crop_quality[\s\S]*?source_position/);
assert.match(sourceRegion, /quality_mask_uses_the_tilted_source_mapping_and_crop_size/);

assert.match(commands, /pub async fn detect_strip_frames/);
assert.match(commands, /pub async fn split_strip_frame/);
assert.match(commands, /pub async fn restore_strip_parent/);
assert.match(commands, /pub async fn export_strip_subframes_as_tiff/);
assert.match(commands, /pub fn get_strip_candidate_ids/);
assert.match(commands, /crate::source_region::crop_u16\(&prepared\.transport/);
assert.match(commands, /crate::source_region::crop_f32\(&input/);
assert.match(commands, /replace_roll_strip_group/);
assert.match(commands, /subframe_export_stem/);
assert.match(commands, /WHERE frame_id = \?1/);
assert.match(commands, /delete_frame_ids_and_update_rolls/);
assert.match(commands, /protected_paths/);
assert.match(commands, /preserve_virtual_source_region/);
assert.match(commands, /embedded_thumbnail_dimensions/);
assert.match(commands, /strip_candidate_dimensions/);
assert.match(commands, /hidden_parent_ids/);
assert.match(commands, /development_updates_reset_and_restore_preserve_virtual_source_region/);
assert.match(commands, /strip_candidates_use_embedded_thumbnail_dimensions_for_raw_paths/);
assert.match(commands, /hidden_strip_parent_stays_out_of_the_roll_and_working_library/);
assert.match(commands, /roll_card_previews_virtual_subframes_by_frame_id/);
assert.match(persistence, /migrate_virtual_frame_uniqueness/);
assert.match(persistence, /image_states_has_legacy_path_unique_index/);
assert.match(persistence, /replace_virtual_frames_and_rolls/);
assert.match(persistence, /delete_frame_ids_and_update_rolls/);
assert.match(mainRs, /commands::detect_strip_frames/);
assert.match(mainRs, /commands::split_strip_frame/);
assert.match(mainRs, /commands::restore_strip_parent/);
assert.match(mainRs, /commands::export_strip_subframes_as_tiff/);
assert.match(mainRs, /commands::get_strip_candidate_ids/);

console.log('Phase 2 virtual subframe, strip crop, and Tools menu contract verified.');
