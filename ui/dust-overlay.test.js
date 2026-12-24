const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const interactions = require('./develop-interactions.js');

const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const main = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8');

const voidTags = new Set([
    'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link',
    'meta', 'param', 'source', 'track', 'wbr', 'path', 'circle', 'line',
    'rect', 'polygon', 'polyline', 'use', 'stop',
]);

function parentElementId(source, targetId) {
    const stack = [];
    const pattern = /<(\/?)([a-zA-Z][\w:-]*)([^>]*)>/g;
    let match;
    while ((match = pattern.exec(source))) {
        const closing = match[1] === '/';
        const tag = match[2].toLowerCase();
        const attributes = match[3] || '';
        if (closing) {
            for (let index = stack.length - 1; index >= 0; index--) {
                if (stack[index].tag === tag) {
                    stack.length = index;
                    break;
                }
            }
            continue;
        }
        const id = attributes.match(/\bid="([^"]+)"/)?.[1];
        if (id === targetId) {
            return stack[stack.length - 1]?.id || null;
        }
        if (!voidTags.has(tag) && !attributes.trim().endsWith('/')) {
            stack.push({ tag, id });
        }
    }
    return null;
}

assert.equal(
    parentElementId(html, 'dust-overlay'),
    'preview-viewport',
    '#dust-overlay must be a direct child of #preview-viewport, outside the scaled wrapper'
);
assert.equal(
    parentElementId(html, 'preview-canvas'),
    'canvas-wrapper',
    'the picture canvas must remain inside the zoom wrapper'
);

const dustStart = main.indexOf('// DUST & SCRATCH');
const webglStart = main.indexOf('// WebGL Render Pipeline & Visualization');
const dustSource = main.slice(dustStart, webglStart);
assert.ok(dustStart >= 0 && webglStart > dustStart);

assert.ok(
    dustSource.includes('previewViewport?.getBoundingClientRect()')
    && dustSource.includes('canvasWrapper?.getBoundingClientRect()')
    && dustSource.includes('mapping.originX + displayUv[0] * mapping.width'),
    'dust UV mapping must use the wrapper rect relative to the viewport rect'
);
assert.ok(
    !dustSource.includes('dustOverlay.clientWidth,') ||
    !/displayUv\[0\]\s*\*\s*dustOverlay\.clientWidth/.test(dustSource),
    'display UV must not be multiplied by the overlay bitmap width'
);

const drawStart = main.indexOf('function drawDustOverlay()');
const drawEnd = main.indexOf('function updateDustPanelState()');
const drawSource = main.slice(drawStart, drawEnd);
assert.ok(drawStart >= 0 && drawEnd > drawStart);
assert.ok(
    !drawSource.includes('getComputedStyle(document.documentElement)'),
    'the per-frame overlay draw must use the cached accent colour'
);
assert.ok(
    !drawSource.includes('drawDustSourceConnector')
    && !drawSource.includes('drawDustHandle')
    && !drawSource.includes('selectedDustSpot')
    && !drawSource.includes('sourcePoints'),
    'committed spots must never paint blue target/source lines, arrows or handles'
);
assert.ok(
    !main.includes('function drawDustSourceConnector')
    && !main.includes('function drawDustHandle')
    && !main.includes('function drawDustPath')
    && !main.includes('function dustHitSpot')
    && !main.includes('dustDragging')
    && !main.includes('dustShowPins'),
    'the hidden whole-spot selection/drag layer and Show Pins state must be removed'
);

const ellipseStart = main.indexOf('function drawDustEllipse(');
const ellipseEnd = main.indexOf('function drawDustPaintingBrush(');
const ellipseSource = main.slice(ellipseStart, ellipseEnd);
assert.ok(ellipseStart >= 0 && ellipseEnd > ellipseStart);
assert.ok(
    !ellipseSource.includes('dustOverlayCtx.transform('),
    'transformed canvas paths scale lineWidth; the ellipse must be built in screen space'
);
assert.ok(
    ellipseSource.includes('const segments = 72')
    && ellipseSource.includes('mapped[0] + axisX * cosine + axisX2 * sine'),
    'ellipse outlines must be sampled in screen space'
);

const lineWidths = Array.from(
    dustSource.matchAll(/lineWidth\s*=\s*([0-9.]+)/g),
    match => Number(match[1])
);
assert.ok(lineWidths.length > 0);
assert.ok(
    lineWidths.every(width => width <= 1.5),
    `dust overlay line widths must stay 1-1.5 CSS px: ${lineWidths.join(', ')}`
);
const crosshairStart = main.indexOf('function drawDustSourceCrosshair(');
const crosshairEnd = main.indexOf('function drawDustEllipse(', crosshairStart);
const crosshairSource = main.slice(crosshairStart, crosshairEnd);
assert.ok(
    crosshairStart >= 0
    && crosshairEnd > crosshairStart
    && crosshairSource.includes('ctx.lineWidth = 1;')
    && crosshairSource.includes('ctx.moveTo(point[0] - 5, point[1]);')
    && crosshairSource.includes('ctx.lineTo(point[0] + 5, point[1]);')
    && crosshairSource.includes('ctx.moveTo(point[0], point[1] - 5);')
    && crosshairSource.includes('ctx.lineTo(point[0], point[1] + 5);'),
    'source markers must be drawn as 1px screen-space crosshairs'
);
assert.ok(
    drawSource.includes("dustMode === 'clone'")
    && drawSource.includes('!dustPendingSourceOffset')
    && drawSource.includes('Array.isArray(dustStickyCloneOffset)')
    && drawSource.includes('dustPointer[0] + dustStickyCloneOffset[0]')
    && drawSource.includes('dustPointer[1] + dustStickyCloneOffset[1]')
    && drawSource.includes('Number.isFinite(value) && value >= 0 && value <= 1')
    && drawSource.includes('drawDustSourceCrosshair(sourceUv, 0.48)'),
    'Clone mode must preview the sticky source crosshair only inside the unit UV range'
);

assert.ok(
    main.includes('const DUST_REFERENCE_SHORT_EDGE = 2048;')
    && main.includes('(Math.max(1, dustSizePx) * 0.5) / DUST_REFERENCE_SHORT_EDGE'),
    'brush radius must use the fixed logical reference instead of proxy short edge'
);
assert.ok(
    main.includes('function scheduleDustOverlayDraw()')
    && main.includes('dustOverlayDrawFrame')
    && /if \(dustPainting\)[\s\S]{0,800}scheduleDustOverlayDraw\(\)/.test(main),
    'mouse painting redraws must be coalesced through requestAnimationFrame'
);
assert.ok(
    main.includes('function simplifyDustPolyline(points, tolerancePixels)')
    && main.includes('simplifyDustPolyline(painting.points, brushRadiusPixels * 0.12)'),
    'stroke commits must run Ramer-Douglas-Peucker simplification'
);
assert.ok(
    main.includes('const noWarp = dustGeometryHasNoWarp();')
    && main.includes('const lensInput = noWarp')
    && main.includes('const perspectiveUv = noWarp'),
    'zero lens/perspective geometry must bypass iterative inverse mapping'
);

const brushStart = main.indexOf('function drawDustPaintingBrush()');
const brushEnd = main.indexOf('function drawDustOverlay()');
const brushSource = main.slice(brushStart, brushEnd);
assert.ok(brushStart >= 0 && brushEnd > brushStart);
assert.ok(
    main.includes("const DUST_PAINT_BRUSH_RGB = '64, 64, 68';")
    && main.includes('const DUST_PAINT_BRUSH_LAYERS = 14;')
    && main.includes('const DUST_PAINT_BRUSH_LAYER_ALPHA = 0.038;'),
    'the Photoshop-style brush preview must use layered translucent neutral grey'
);
assert.ok(
    brushSource.includes('strokeBand(radius * 2 * (1 + spread), color)')
    && brushSource.includes('ctx.lineWidth = lineWidth')
    && brushSource.includes('ctx.stroke()')
    && !brushSource.includes('1.25'),
    'drag painting must stroke grey bands at the real screen brush diameter'
);
assert.ok(
    brushSource.includes('points.length === 1')
    && brushSource.includes('ctx.fillStyle = color')
    && brushSource.includes('ctx.fill()'),
    'a single press must fill the real brush ellipse instead of drawing a thin line'
);
assert.ok(
    (brushSource.match(/ctx\.beginPath\(\)/g) || []).length === 1,
    'the whole painted path must be one beginPath/stroke so overlaps never darken'
);
assert.ok(
    brushSource.includes('for (let layer = 0; layer < DUST_PAINT_BRUSH_LAYERS; layer++)')
    && brushSource.includes('const spread = feather * (1 - t);'),
    'the brush edge must fade through layered feather bands instead of a hard outline'
);
assert.ok(
    drawSource.includes('drawDustPaintingBrush();'),
    'painting must show the translucent brush band'
);
assert.ok(
    !drawSource.includes('drawDustPath(dustPainting.points, { width: 1.25'),
    'the old thin blue painting line must be gone'
);

assert.equal(interactions.isTextEditingElement({ tagName: 'INPUT', type: 'range' }), false);
assert.equal(interactions.isTextEditingElement({ tagName: 'INPUT', type: 'checkbox' }), false);
assert.equal(interactions.isTextEditingElement({ tagName: 'INPUT', type: 'radio' }), false);
assert.equal(interactions.isTextEditingElement({ tagName: 'INPUT', type: 'text' }), true);
assert.equal(interactions.isTextEditingElement({ tagName: 'TEXTAREA' }), true);
assert.equal(interactions.isTextEditingElement({ tagName: 'DIV', isContentEditable: true }), true);
assert.equal(interactions.isTextEditingElement(null), false);

assert.equal(interactions.nextDustBrushSize(9, true), 10);
assert.equal(interactions.nextDustBrushSize(10, true), 12);
assert.equal(interactions.nextDustBrushSize(29, true), 31);
assert.equal(interactions.nextDustBrushSize(30, true), 35);
assert.equal(interactions.nextDustBrushSize(59, true), 64);
assert.equal(interactions.nextDustBrushSize(60, true), 70);
assert.equal(interactions.nextDustBrushSize(160, true), 160);
assert.equal(interactions.nextDustBrushSize(1, false), 1);
assert.equal(interactions.nextDustBrushSize(10, false), 8);
assert.equal(interactions.nextDustBrushSize(30, false), 25);
assert.equal(interactions.nextDustBrushSize(60, false), 50);
assert.ok(
    main.includes('const typing = isTextEditingElement(target);')
    && main.includes('nextDustBrushSize(dustSizePx, increase)')
    && main.includes("event.key === '['")
    && main.includes("event.key === ']'"),
    'dust keyboard shortcuts must allow sliders/checkboxes and accept bracket key codes'
);

const applyStart = main.indexOf('function applyDustPatchResult(');
const applyEnd = main.indexOf('async function suggestDustSource(', applyStart);
const applySource = main.slice(applyStart, applyEnd);
assert.ok(applyStart >= 0 && applyEnd > applyStart);
assert.ok(
    applySource.includes('resultProxyWidth !== proxyWidth')
    && applySource.includes('resultProxyHeight !== proxyHeight')
    && applySource.includes('rect.x + rect.width <= proxyWidth')
    && applySource.includes("reloadDevelopProxy(current_geom, { showLoading: false })"),
    'a stale proxy size or out-of-texture rect must refresh the committed proxy'
);
assert.ok(
    applySource.includes("detailStageCache.delete('preview')")
    && applySource.includes('renderWebGL({ skipInstantThumbnail: true, skipHistogram: true })'),
    'the repaired texture must invalidate the Detail preview cache and redraw immediately'
);

console.log('Dust overlay architecture tests passed.');
