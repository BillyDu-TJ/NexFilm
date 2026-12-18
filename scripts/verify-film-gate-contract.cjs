const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');

const html = read('ui/index.html');
const main = read('ui/main.js');
const i18n = read('ui/i18n.js');
const commands = read('src/commands.rs');
const mainRs = read('src/main.rs');
const filmBorder = read('src/film_border.rs');

assert.match(
    html,
    /id="menu-tools-export-annotations"[^>]*data-i18n="menu\.exportAnnotations"/,
    'Tools menu must expose sanitized annotation export'
);
assert.match(
    main,
    /invoke\('export_film_gate_annotations',\s*\{[\s\S]*?frame_ids:\s*ids,[\s\S]*?output_dir:\s*outputDir/,
    'main.js must call export_film_gate_annotations with the snake_case IPC contract'
);
assert.match(main, /invoke\('select_export_dir'\)/, 'annotation export must let the user choose an output folder');
const annotationStart = main.indexOf("document.getElementById('menu-tools-export-annotations')");
const annotationEnd = main.indexOf("document.getElementById('menu-view-reset')", annotationStart);
const annotationHandler = main.slice(annotationStart, annotationEnd);
assert.ok(annotationStart >= 0 && annotationEnd > annotationStart, 'annotation export click handler is missing');
assert.ok(
    annotationHandler.includes("const ids = currentView === 'develop' && activeId")
    && annotationHandler.includes("[activeId]")
    && annotationHandler.includes('selectedLibraryIds.size > 0 ? [...selectedLibraryIds] : []')
    && !annotationHandler.includes('if (ids.length === 0)'),
    'annotation export must mirror strip selection and let an empty list export all confirmed frames'
);
assert.ok(
    annotationHandler.includes('await geometrySyncChain.catch(() => {});')
    && annotationHandler.indexOf('await geometrySyncChain.catch(() => {});')
        < annotationHandler.indexOf("invoke('export_film_gate_annotations'"),
    'annotation export must wait for pending geometry confirmation'
);
assert.match(commands, /pub async fn export_film_gate_annotations\(/, 'backend annotation export command is missing');
assert.match(
    commands,
    /#\[tauri::command\(rename_all = "snake_case"\)\]\s*pub async fn export_film_gate_annotations\(\s*frame_ids: Vec<String>,\s*output_dir: String,/,
    'backend annotation export must keep the snake_case frame_ids/output_dir parameter contract'
);
assert.match(commands, /"provenance":\s*"user_confirmed"/, 'exported labels must mark user confirmation provenance');
assert.match(commands, /"polarity":\s*polarity/, 'exported labels must carry film polarity');
assert.match(commands, /"format":\s*format/, 'exported labels must carry film format');
assert.match(commands, /annotation_output_is_forbidden/, 'annotation export must refuse test_picture output paths');
assert.match(mainRs, /export_film_gate_annotations/, 'Tauri invoke handler must register annotation export');
assert.ok(
    i18n.split("'menu.exportAnnotations'").length - 1 >= 2,
    'menu.exportAnnotations must exist in both locales'
);

assert.match(filmBorder, /include!\("film_border_verifier_weights\.rs"\)/, 'film-border neural weights must be embedded');
assert.match(filmBorder, /pub enum FilmGatePolarity/, 'film-border polarity contract is missing');
assert.match(filmBorder, /pub struct FilmGateTuning/, 'film-border tunable geometry contract is missing');
assert.match(filmBorder, /strip_measured_height_ratio/, 'strip height prior must follow measured sprocket pitch');
assert.match(filmBorder, /normalize_local_contrast/, 'dual-polarity local contrast normalization is missing');
assert.ok(fs.existsSync(path.join(root, 'src/film_border_verifier_weights.rs')));
assert.ok(fs.existsSync(path.join(root, 'tools/film_gate_eval/src/main.rs')));
assert.ok(fs.existsSync(path.join(root, 'tools/film_gate_model/train.py')));
assert.ok(fs.existsSync(path.join(root, 'tools/film_gate_model/export.py')));

console.log('Film-gate Phase 5A contract verified.');
