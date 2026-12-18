const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');

const main = read('ui/main.js');
const html = read('ui/index.html');
const i18n = read('ui/i18n.js');
const commands = read('src/commands.rs');
const appState = read('src/app_state.rs');
const persistence = read('src/persistence.rs');
const mainRs = read('src/main.rs');
const settingsCopy = read('ui/settings-copy.js');
const batchSettings = read('src/batch_settings.rs');

for (const id of [
    'roll-film-polarity',
    'btn-mode-negative',
    'btn-mode-positive',
    'btn-mode-color',
    'btn-mode-bw',
    'btn-inversion-original',
    'btn-inversion-developed',
    'library-context-menu',
]) {
    assert.match(html, new RegExp(`id=["']${id}["']`), `${id} is missing`);
}

assert.match(main, /function filmStockImpliesPositive\(/);
assert.match(main, /function selectFilmMode\(/);
assert.match(main, /function updateFilmModeButtons\(/);
assert.match(main, /currentFilmMode/);
assert.match(main, /currentFilmMode === 'BW'/);
assert.match(main, /const activePolarityId = physicalPositive \? 'btn-mode-positive' : 'btn-mode-negative';/);
assert.match(main, /const activeLookId = currentFilmMode === 'BW' \? 'btn-mode-bw' : 'btn-mode-color';/);
assert.doesNotMatch(
    main,
    /physicalPositive \|\| currentInversionEnabled[\s\S]{0,40}?'btn-mode-positive'/,
    'physical Positive must no longer alias the negative preview inversion state'
);
assert.match(main, /if \(target === 'negative' \|\| target === 'positive'\)/);
assert.match(main, /await setActiveFramePolarity\(target\);/);
assert.match(main, /async function selectNegativeInversion\(inverted\)/);
assert.match(main, /setActiveFrameInversion\(nextInversion\)/);
const inversionUiStart = main.indexOf('async function selectNegativeInversion(');
const inversionUiEnd = main.indexOf('async function setActiveFrameInversion(', inversionUiStart);
assert.doesNotMatch(
    main.slice(inversionUiStart, inversionUiEnd),
    /setMode\(/,
    'changing a negative preview between Original and Inverted must preserve Color/B&W'
);
assert.match(main, /function setActiveFrameInversion\(/);
assert.match(main, /invoke\('set_frame_inversion'/);
assert.match(main, /function setActiveFramePolarity\(/);
assert.match(main, /resetLocalDensityDefaults\(polarity\);/);
assert.match(main, /function densityDefaultsForPolarity\(polarity\)/);
assert.match(main, /\? \{ dMin: \[0\.0, 0\.0, 0\.0\], dMax: \[3\.0, 3\.0, 3\.0\] \}/);
assert.match(main, /function applyLibraryPolarity\(/);
assert.match(main, /data-library-context-action/);
assert.match(main, /invoke\('set_frames_film_polarity'/);
assert.match(main, /invoke\('set_roll_film_polarity'/);
assert.match(main, /frameId: item\.id/);
assert.match(main, /u_film_polarity/);
assert.match(main, /vec3 input_density = -log\(max\(raw_rgb/);
assert.match(main, /POSITIVE_DENSITY_RANGE = 3\.0/);
assert.match(main, /vec3 transmission = pow\(vec3\(10\.0\), -output_density\);/);
assert.match(main, /norm = clamp\(transmission, 0\.0, 1\.0\);/);
assert.doesNotMatch(
    main,
    /transmission - vec3\(black_transmission\)/,
    'unadjusted positive transmission must remain one-to-one instead of subtracting a black floor'
);
assert.match(main, /linearSrgbToDisplay\(pow\(display_linear/);
assert.match(main, /function runAutoOptimize\(/);
assert.match(main, /positiveOptimize: true/);
assert.match(main, /if \(currentFilmPolarity === 'positive'\)[\s\S]{0,80}?await runAutoOptimize\(\);/);
assert.match(main, /'develop\.autoOptimize'/);
assert.match(
    main,
    /const shouldInvert = positiveFilm \|\| \(currentInversionEnabled && proxyHasAnalyzedBase\);/,
    'the Develop inversion uniform must follow the explicit inversion state',
);
assert.match(
    main,
    /proxyHasAnalyzedBase = proxyAnalyzedBaseIds\.has\(targetId\)[\s\S]{0,100}?currentInversionEnabled/,
    'polarity changes must not invent an analysed base',
);
assert.match(main, /const resetPositiveFilm = currentFilmPolarity === 'positive';/);
assert.match(main, /autoInvertAppliedActiveImage = resetPositiveFilm;/);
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
assert.match(i18n, /'develop\.filmLook'/);
assert.match(i18n, /'develop\.originalNegative'/);
assert.match(i18n, /'develop\.dustProxyNotReady'/);
assert.match(i18n, /'context\.setPositive'/);
assert.match(i18n, /'develop\.pastePolarityProtected'/);

assert.match(appState, /pub enum FilmPolarity/);
assert.match(appState, /pub inversion_enabled: bool/);
assert.match(appState, /pub film_polarity: FilmPolarity/);
assert.match(appState, /pub frame_ids: Vec<String>/);
assert.match(commands, /fn map_positive_density_to_linear\(/);
assert.match(commands, /map_positive_density_to_linear\(/);
assert.match(commands, /params\.inversion_enabled = true;/);
assert.match(commands, /pub async fn set_frames_film_polarity\(/);
assert.match(commands, /pub async fn set_frame_inversion\(/);
assert.match(commands, /pub async fn set_roll_film_polarity\(/);
assert.match(mainRs, /commands::set_frames_film_polarity/);
assert.match(mainRs, /commands::set_frame_inversion/);
assert.match(mainRs, /commands::set_roll_film_polarity/);
assert.match(commands, /POSITIVE_TRANSMISSION_DENSITY_RANGE: f32 = 3\.0/);
assert.match(commands, /output\[channel\] = 10\.0f32\.powf\(-mapped_density\)\.clamp\(0\.0, 1\.0\);/);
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
assert.match(batchSettings, /read_frame_polarity/);
assert.match(batchSettings, /film_polarity_mismatch/);

const srgbOetf = value => value <= 0.0031308
    ? value * 12.92
    : 1.055 * Math.pow(value, 1 / 2.4) - 0.055;
assert.ok(Math.abs(srgbOetf(0.18) - 0.46135613) < 1e-5);
assert.ok(Math.abs(srgbOetf(0.25) - 0.5370987) < 1e-5);

console.log('Phase 1 film polarity and frame identity contract verified.');
