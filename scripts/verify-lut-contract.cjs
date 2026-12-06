const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const frontend = fs.readFileSync(path.join(root, 'ui', 'main.js'), 'utf8');
const backend = fs.readFileSync(path.join(root, 'src', 'commands.rs'), 'utf8');
const catalogSource = fs.readFileSync(path.join(root, 'src', 'lut_catalog.rs'), 'utf8');
const html = fs.readFileSync(path.join(root, 'ui', 'index.html'), 'utf8');
const i18n = fs.readFileSync(path.join(root, 'ui', 'i18n.js'), 'utf8');
const settingsCopy = fs.readFileSync(path.join(root, 'ui', 'settings-copy.js'), 'utf8');
const shim = fs.readFileSync(path.join(root, 'website', 'scripts', 'tauri-web-shim.js'), 'utf8');
const buildScript = fs.readFileSync(
    path.join(root, 'scripts', 'build-print-luts.py'),
    'utf8',
);
const updateUiStart = frontend.indexOf('function updateUIFromParams');
const updateUiEnd = frontend.indexOf('\nfunction ', updateUiStart + 10);
const updateUiSource = updateUiStart >= 0
    ? frontend.slice(updateUiStart, updateUiEnd > updateUiStart ? updateUiEnd : undefined)
    : '';

// ---- Single-slot routing ---------------------------------------------------
assert.ok(!frontend.includes('LUT_CONTROL_SCALE'), 'frontend still halves LUT opacity');
assert.ok(!backend.includes('LUT_CONTROL_SCALE'), 'backend still halves LUT opacity');
assert.match(frontend, /uniform int u_lut_stage;/);
assert.match(frontend, /baseUniform1i\(u_lut_stage_loc, currentLutStage === 'print' \? 1 : 0\)/);
assert.match(frontend, /let currentLutStage = 'look';/);
assert.match(frontend, /function lutStageForDomain\(domain\)/);
assert.match(frontend, /function lutStageForReference\(reference, domain\)/);
assert.match(frontend, /option\.dataset\.stage = entry\.stage === 'print' \? 'print' : 'look';/);
assert.match(frontend, /lutStage: nextStage/);
assert.match(frontend, /if \(!currentLutPath\) \{[\s\S]{0,220}?event\.target\.value = currentLutDomain;/);
assert.ok(
    /const showDomain = Boolean\(activeId\) && hasLUT && Boolean\(currentLutPath\);/.test(frontend),
    'Input Domain must only be visible for external custom LUTs',
);
assert.ok(
    /const printStageActive = hasLUT && currentLutStage === 'print';/.test(frontend),
    'Paper tint/contrast must be gated on the print stage',
);
assert.ok(
    /paperTintField\.hidden = !printStageActive/.test(frontend)
        && /printContrastField\.hidden = !printStageActive/.test(frontend),
    'Paper tint/contrast rows must be hidden outside the print stage',
);
assert.ok(
    updateUiSource && !updateUiSource.includes('currentLutId = params.lut_id'),
    'updateUIFromParams must not publish a pending LUT identity before restore completes',
);

// ---- WebGL print fork ------------------------------------------------------
assert.match(frontend, /vec3 sampleTetrahedralLut3D/);
assert.match(frontend, /texelFetch\(u_lut3d/);
assert.ok(!frontend.includes('texture(u_lut3d'), '3D LUT preview still uses hardware trilinear sampling');
assert.match(frontend, /float srgbToLinearChannelUnclamped\(float value\)/);
assert.match(frontend, /vec3 encodePrintCineonHeadroom\(vec3 printLinear\)/);
assert.match(frontend, /float offset = pow\(10\.0, \(95\.0 - 685\.0\) \/ 300\.0\);/);
assert.match(frontend, /applyCameraDisplayGammaUnclamped\(max\(work, vec3\(0\.0\)\), 1\.0 \/ safe_gamma\)/);
assert.match(frontend, /bool hasPrintLut = u_has_lut == 1 && u_lut_stage == 1;/);
assert.match(frontend, /u_lut_stage == 0/);
assert.match(frontend, /u_print_paper_tint/);
assert.match(frontend, /u_print_contrast/);
// B&W keeps strict neutrality without a print LUT and keeps the paper tint
// with one; the post-gamma neutralization must be conditional.
assert.match(frontend, /if \(u_mode != 0 && !hasPrintLut\) \{\s*final_rgb = vec3\(getLuma\(final_rgb\)\);/);

// ---- Rust print fork -------------------------------------------------------
assert.match(catalogSource, /pub enum LutStage/);
assert.match(backend, /fn form_print_lut_display\(/);
assert.match(backend, /fn encode_print_cineon_headroom\(/);
assert.match(backend, /fn display_srgb_to_linear_unclamped_component\(/);
assert.match(backend, /fn apply_camera_display_gamma_unclamped\(/);
assert.match(backend, /let offset = 10\.0f32\.powf\(\(95\.0 - 685\.0\) \/ 300\.0\);/);
assert.match(backend, /fn lut_stage_for_domain\(domain: LutDomain\) -> LutStage/);
assert.match(backend, /lut_stage == Some\(LutStage::Print\)/);
assert.match(backend, /lut_stage == Some\(LutStage::Look\)/);
assert.match(backend, /is_builtin: bool/);
assert.match(catalogSource, /pub struct ResolvedLut/);
assert.match(catalogSource, /fn from_category\(category: &str\) -> Self/);
assert.match(catalogSource, /stage: Some\(entry\.stage\)/);
assert.match(catalogSource, /fn stage_for_existing_builtin_path/);
assert.match(catalogSource, /entry_path == canonical/);
assert.match(catalogSource, /pub fn resolve_lut\(reference: &str\) -> Result<ResolvedLut, String>/);
assert.match(backend, /let resolved = crate::lut_catalog::resolve_lut\(reference\)\?;/);
// No-LUT / neutral-parameter renders keep the historical post-gamma B&W
// neutralization, so the branch must stay conditional on the print stage.
assert.match(backend, /let baseline = if is_bw && !has_print_lut \{/);
assert.ok(!backend.includes('sample_color_lut('), 'legacy end-of-pipeline LUT sampling is still present');
assert.ok(!backend.includes('lut_input_for_domain'), 'legacy display-domain LUT routing is still present');

// ---- UI surface ------------------------------------------------------------
assert.match(html, /id="select-lut-domain"/);
assert.match(html, /id="lut-domain-field"[^>]*hidden/);
assert.match(html, /value="display_srgb"/);
assert.match(html, /value="cineon_log"/);
assert.match(html, /id="paper-base-tint"/);
assert.match(html, /id="print-contrast"/);
assert.match(html, /id="paper-tint-field"/);
assert.match(html, /id="print-contrast-field"/);
for (const key of [
    'fields.lutInputDomain',
    'fields.lutDomainDisplay',
    'fields.lutDomainCineon',
    'fields.paperBaseTint',
    'fields.printContrast',
]) {
    assert.ok(i18n.includes(`'${key}'`), `missing i18n key ${key}`);
}
assert.match(settingsCopy, /'lut_path', 'lut_id', 'lut_domain'/);
assert.match(settingsCopy, /'print_paper_tint', 'print_contrast'/);
assert.match(shim, /stage: entry\.stage \|\| 'look'/);
assert.match(shim, /DecompressionStream\('gzip'\)/);

// ---- Rebuildable assets ----------------------------------------------------
assert.match(buildScript, /def sample_tetrahedral\(cube: np\.ndarray, value: np\.ndarray\)/);
assert.ok(
    buildScript.includes('c010 = cube[lb, hg, lr]') && buildScript.includes('c001 = cube[hb, lg, lr]'),
    'build script did not fix the c010/c001 axis swap',
);
assert.ok(
    buildScript.includes('c110 = cube[lb, hg, hr]') && buildScript.includes('c101 = cube[hb, lg, hr]'),
    'build script did not fix the c110/c101 axis swap',
);
assert.match(buildScript, /code = \(CIN_WHITE_CODE \+ 300\.0 \* np\.log10\(scaled\)\) \/ 1023\.0/);
assert.ok(
    buildScript.includes('np.clip(code, BLACK_CODE, 1.0)'),
    'print encoder still clips the Cineon shoulder at 685',
);
assert.match(buildScript, /write_cube\(LUT_DIR \/ paper\.file, cube, paper\.title\)/);
assert.match(buildScript, /def display_linear_from_densities\(/);
assert.match(buildScript, /def deramp_flat_toe\(/);
assert.match(buildScript, /def apply_paper_contrast\(/);
assert.match(buildScript, /unmix = unmix \/ unmix\.sum\(axis=1, keepdims=True\)/);
assert.match(buildScript, /adapt_strength=0\.55/);
assert.match(buildScript, /base_illuminant="D60"/);

const css = fs.readFileSync(path.join(root, 'ui', 'reference.css'), 'utf8');
assert.ok(
    /#paper-tint-field\[hidden\][\s\S]{0,120}?display: none !important;/.test(css),
    'Paper tint row has no explicit hidden rule',
);
assert.ok(
    /#develop-inspector \.slider-container:has\(input:disabled\)[\s\S]{0,80}?opacity: \.55;/.test(css),
    'Disabled slider rows must dim as a whole',
);
assert.ok(
    !/input\.custom-range:not\(\.temperature-track\):not\(\.tint-track\):disabled::-webkit-slider-runnable-track[\s\S]{0,200}?var\(--ui-brand\)/.test(css),
    'Disabled tracks still inherit the brand-blue fill',
);

// ---- Catalog contract ------------------------------------------------------
const manifest = JSON.parse(
    fs.readFileSync(path.join(root, 'assets', 'luts', 'manifest.json'), 'utf8')
);
assert.equal(manifest.luts.length, 23);
assert.equal(manifest.categories.length, 4);
assert.equal(new Set(manifest.luts.map(entry => entry.id)).size, manifest.luts.length);
assert.ok(manifest.luts.every(entry => entry.file.endsWith('.cube.gz')));
assert.ok(manifest.luts.every(entry => ['CC BY-SA 4.0', 'GPL-3.0-only'].includes(entry.license)));
assert.ok(manifest.luts.every(entry => ['print', 'look'].includes(entry.stage)));
assert.ok(manifest.luts
    .filter(entry => ['color-print', 'cinema-print', 'bw-paper'].includes(entry.category))
    .every(entry => entry.stage === 'print' && entry.default_domain === 'cineon_log'));
assert.ok(manifest.luts
    .filter(entry => entry.category === 'stylized')
    .every(entry => entry.stage === 'look' && entry.default_domain === 'display_srgb'));

console.log(
    'LUT contract verified (single-slot stage routing, print fork, look end, '
    + 'external-domain control, rebuildable GPL datasheet assets).',
);
