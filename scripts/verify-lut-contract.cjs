const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const frontend = fs.readFileSync(path.join(root, 'ui', 'main.js'), 'utf8');
const backend = fs.readFileSync(path.join(root, 'src', 'commands.rs'), 'utf8');
const html = fs.readFileSync(path.join(root, 'ui', 'index.html'), 'utf8');
const i18n = fs.readFileSync(path.join(root, 'ui', 'i18n.js'), 'utf8');
const settingsCopy = fs.readFileSync(path.join(root, 'ui', 'settings-copy.js'), 'utf8');
const shim = fs.readFileSync(path.join(root, 'website', 'scripts', 'tauri-web-shim.js'), 'utf8');
const lutCatalog = fs.readFileSync(path.join(root, 'src', 'lut_catalog.rs'), 'utf8');
const updateUiStart = frontend.indexOf('function updateUIFromParams');
const updateUiEnd = frontend.indexOf('\nfunction ', updateUiStart + 10);
const updateUiSource = updateUiStart >= 0
    ? frontend.slice(updateUiStart, updateUiEnd > updateUiStart ? updateUiEnd : undefined)
    : '';

assert.ok(!frontend.includes('LUT_CONTROL_SCALE'), 'frontend still halves LUT opacity');
assert.ok(!backend.includes('LUT_CONTROL_SCALE'), 'backend still halves LUT opacity');
assert.match(frontend, /baseUniform1f\(u_lut_opacity_loc, parseFloat\(sliders\.lutOpacity\.el\.value\)\)/);
assert.match(frontend, /vec3 sampleTetrahedralLut3D/);
assert.match(frontend, /texelFetch\(u_lut3d/);
assert.match(frontend, /u_lut_domain/);
assert.match(frontend, /u_print_paper_tint/);
assert.match(frontend, /u_print_contrast/);
assert.match(frontend, /optgroup/);
assert.match(frontend, /builtinLutCatalog/);
assert.match(frontend, /entry\.default_domain/);
assert.match(frontend, /normalizedLutFilename/);
assert.match(frontend, /replace\(\/\\\.gz\$\/, ''\)/);
assert.match(frontend, /let loadedLutReference = null;/);
assert.match(frontend, /const alreadyLoaded = hasLUT && loadedLutReference === reference;/);
assert.match(frontend, /if \(params\?\.lut_id \|\| params\?\.lut_path\)/);
assert.match(frontend, /float offset = pow\(10\.0, \(95\.0 - 685\.0\) \/ 300\.0\);/);
assert.match(frontend, /if \(u_mode != 0\)[\s\S]{0,160}?u_has_lut == 1/);
assert.ok(
    updateUiSource && !updateUiSource.includes('currentLutId = params.lut_id'),
    'updateUIFromParams must not publish a pending LUT identity before restore completes'
);
assert.ok(!frontend.includes('texture(u_lut3d'), '3D LUT preview still uses hardware trilinear sampling');

assert.match(html, /id="select-lut-domain"/);
assert.match(html, /id="lut-domain-field"[^>]*hidden/);
assert.match(html, /value="display_srgb"/);
assert.match(html, /value="cineon_log"/);
assert.match(html, /id="paper-base-tint"/);
assert.match(html, /id="print-contrast"/);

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

assert.match(backend, /DOMAIN_MIN/);
assert.match(backend, /DOMAIN_MAX/);
assert.ok(!backend.includes('max_val > 1.0'), 'parser still divides every LDR-looking LUT by 1023');
assert.match(backend, /GzDecoder/);
assert.match(backend, /builtin_lut_entries/);
assert.match(backend, /resolve_lut_reference/);
assert.match(backend, /let offset = 10\.0f32\.powf\(\(95\.0 - 685\.0\) \/ 300\.0\);/);
assert.match(backend, /Mixed Shaper\+3D/);
assert.match(lutCatalog, /comparable_lut_filename/);
assert.match(lutCatalog, /strip_suffix\("\.gz"\)/);
assert.match(shim, /DecompressionStream\('gzip'\)/);

const manifest = JSON.parse(
    fs.readFileSync(path.join(root, 'assets', 'luts', 'manifest.json'), 'utf8')
);
assert.equal(manifest.luts.length, 23);
assert.equal(manifest.categories.length, 4);
assert.equal(new Set(manifest.luts.map(entry => entry.id)).size, manifest.luts.length);
assert.ok(manifest.luts.every(entry => entry.file.endsWith('.cube.gz')));
assert.ok(manifest.luts.every(entry => ['CC BY-SA 4.0', 'GPL-3.0-only'].includes(entry.license)));

console.log('LUT contract verified (opacity, parser domain, manifest, grouping, darkest-room controls).');
