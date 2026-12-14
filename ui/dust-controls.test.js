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

const patchStart = main.indexOf('function uploadDustPatch(');
const patchEnd = main.indexOf('function applyDustPatchResult(');
const patchFunction = main.slice(patchStart, patchEnd);
assert.ok(patchStart >= 0 && patchEnd > patchStart, 'dirty patch upload helper is missing');
assert.ok(patchFunction.includes('gl.texSubImage2D'), 'dust dirty patch must use texSubImage2D');
assert.ok(patchFunction.includes('gl.generateMipmap'), 'dust patches must regenerate mipmaps');
assert.ok(patchFunction.includes('previewTextureMipmap'), 'mipmap capability must be respected');

assert.ok(main.includes('proxyCleanPixels'), 'the front-end clean-source copy is missing');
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
