const assert = require('node:assert/strict');
const interactions = require('./develop-interactions.js');
const geometry = require('./geometry.js');

assert.deepEqual(
    interactions.normalizeWheelDelta({ deltaX: 2, deltaY: -3, deltaMode: 1 }, 900, 18),
    { x: 36, y: -54 }
);
assert.deepEqual(
    interactions.normalizeWheelDelta({ deltaX: 0, deltaY: 1, deltaMode: 2 }, 720),
    { x: 0, y: 720 }
);
assert.equal(interactions.horizontalWheelDelta({ x: 80, y: 20 }), 80);
assert.equal(interactions.horizontalWheelDelta({ x: 5, y: -40 }), -40);
assert.equal(interactions.canScrollBy(0, 100, -20), false);
assert.equal(interactions.canScrollBy(0, 100, 20), true);
assert.equal(interactions.canScrollBy(100, 100, 20), false);

const zoomed = interactions.getZoomViewUpdate({
    zoom: 1,
    deltaY: -120,
    minZoom: 0.1,
    maxZoom: 10,
    panX: 0,
    panY: 0,
    pointerX: 750,
    pointerY: 300,
    centerX: 500,
    centerY: 300,
});
assert.ok(zoomed.zoom > 1);
assert.ok(zoomed.panX < 0, 'zooming at the right side must keep that image point under the pointer');
assert.equal(zoomed.panY, 0);

const zoomedBack = interactions.getZoomViewUpdate({
    zoom: zoomed.zoom,
    deltaY: 120,
    minZoom: 0.1,
    maxZoom: 10,
    panX: zoomed.panX,
    panY: zoomed.panY,
    pointerX: 750,
    pointerY: 300,
    centerX: 500,
    centerY: 300,
});
assert.ok(Math.abs(zoomedBack.zoom - 1) < 1e-12, 'opposite wheel steps must restore the zoom');
assert.ok(Math.abs(zoomedBack.panX) < 1e-12, 'opposite wheel steps must not drift the image');
assert.equal(
    interactions.getCanvasCompositeTransform({ zoom: 2, panX: -15.5, panY: 8.25 }),
    'translate3d(-15.5px, 8.25px, 0) scale(2)'
);
assert.equal(interactions.formatZoomPercent(1), '100%');
assert.equal(interactions.formatZoomPercent(1.234), '123%');
assert.equal(interactions.formatZoomPercent(0.625), '62.5%');

const clamped = interactions.getZoomViewUpdate({ zoom: 10, deltaY: -1000, minZoom: 0.1, maxZoom: 10 });
assert.equal(clamped.zoom, 10);

assert.equal(interactions.getPreviewProxyTarget({
    displayWidth: 1200, displayHeight: 800, renderedWidth: 2560, renderedHeight: 1700,
    sourceLongEdge: 2560, currentLongEdge: 2560, pixelRatio: 2,
    baseLongEdge: 2560, maxLongEdge: 4096, step: 1024,
}), null, 'a proxy that already covers the display pixels must not be redecoded');
assert.equal(interactions.getPreviewProxyTarget({
    displayWidth: 1800, displayHeight: 1200, renderedWidth: 1280, renderedHeight: 850,
    sourceLongEdge: 2560, currentLongEdge: 2560, pixelRatio: 1,
    baseLongEdge: 2560, maxLongEdge: 4096, step: 1024,
}), 4096, 'a zoomed crop must request enough source pixels for its rendered area');
assert.equal(interactions.getPreviewProxyTarget({
    displayWidth: 1800, displayHeight: 1200, renderedWidth: 1280, renderedHeight: 850,
    sourceLongEdge: 2560, currentLongEdge: 2560, attemptedLongEdge: 4096, pixelRatio: 1,
    baseLongEdge: 2560, maxLongEdge: 4096, step: 1024,
}), null, 'a native-size limit must not cause the same upgrade to loop');
assert.equal(interactions.getPreviewProxyTarget({
    displayWidth: 1500, displayHeight: 1000, renderedWidth: 1200, renderedHeight: 800,
    sourceLongEdge: 1200, currentLongEdge: 1200, pixelRatio: 1,
    baseLongEdge: 2560, maxLongEdge: 4096, step: 1024,
}), 3584, 'an adaptive request must be distinguishable from base proxy prewarming');

const tierOptions = {
    sourceLongEdge: 8192, currentLongEdge: 8192,
    renderedWidth: 6144, renderedHeight: 4096,
    baseLongEdge: 2560, maxLongEdge: 8192,
    pixelRatio: 2, tiers: [4096, 6144, 8192],
};
assert.equal(interactions.getPreviewProxyTarget({
    ...tierOptions, displayWidth: 1600, displayHeight: 1067,
}), null, '1x source-pass pixels must not trigger an upgrade');
assert.equal(interactions.getPreviewProxyTarget({
    ...tierOptions, displayWidth: 1840, displayHeight: 1227,
}), null, 'a 1.15x source-pass span must remain below the upgrade threshold');
assert.equal(interactions.getPreviewProxyTarget({
    sourceLongEdge: 4096, currentLongEdge: 4096,
    renderedWidth: 4096, renderedHeight: 2731,
    displayWidth: 1600, displayHeight: 1067,
    baseLongEdge: 2560, maxLongEdge: 8192,
    pixelRatio: Math.min(2, 3), tiers: [4096, 6144, 8192],
}), null, 'a DPR=3 display capped to two must not inflate the proxy request');

const tierUpgrade = (currentLongEdge, displayWidth) => interactions.getPreviewProxyTarget({
    displayWidth, displayHeight: Math.round(displayWidth * 2 / 3),
    renderedWidth: currentLongEdge, renderedHeight: Math.round(currentLongEdge * 2 / 3),
    sourceLongEdge: currentLongEdge, currentLongEdge,
    baseLongEdge: 2560, maxLongEdge: 8192,
    pixelRatio: 2, tiers: [4096, 6144, 8192],
});
assert.equal(tierUpgrade(2560, 1600), 4096, 'the first adaptive tier is 4096');
assert.equal(tierUpgrade(4096, 2400), 6144, 'the second adaptive tier is 6144');
assert.equal(tierUpgrade(6144, 3500), 8192, 'the final adaptive tier is 8192');

assert.deepEqual(interactions.getPreviewRenderTargetSize({
    sourceWidth: 2560, sourceHeight: 1700, cssWidth: 1200, cssHeight: 800,
    pixelRatio: 2, maxLongEdge: 8192,
}), { width: 2400, height: 1594 }, 'the render target follows the DPR-scaled display and stays inside the source');
assert.deepEqual(interactions.getPreviewRenderTargetSize({
    sourceWidth: 8192, sourceHeight: 5461, cssWidth: 800, cssHeight: 600,
    pixelRatio: 3, maxLongEdge: 8192,
}), { width: 1600, height: 1067 }, 'device pixel ratios above two are capped');
assert.deepEqual(interactions.getPreviewRenderTargetSize({
    sourceWidth: 8192, sourceHeight: 5461, cssWidth: 8000, cssHeight: 6000,
    pixelRatio: 2, maxLongEdge: 4096,
}), { width: 4096, height: 2731 }, 'the Detail FBO ceiling also caps the preview render target');

const batchItems = [
    { id: 'source', roll_id: 'roll-a', file_path: 'A/source.nef', base_analyzed: true },
    { id: 'fresh', roll_id: 'roll-a', file_path: 'A/fresh.nef', base_analyzed: false },
    { id: 'visited', roll_id: 'roll-a', file_path: 'A/visited.nef', base_analyzed: false, rendered_thumbnail_base64: 'negative-preview' },
    { id: 'done', roll_id: 'roll-a', file_path: 'A/done.nef', base_analyzed: true },
    { id: 'other', roll_id: 'roll-b', file_path: 'B/other.nef', base_analyzed: false },
];
assert.deepEqual(
    interactions.selectFilmAreaBatchTargets({ items: batchItems, activeId: 'source', mode: 'roll-unprocessed' }).map(item => item.id),
    ['fresh', 'visited', 'done'],
    'batch apply must allow every other frame in the source roll'
);
assert.deepEqual(
    interactions.selectFilmAreaBatchTargets({
        items: batchItems, activeId: 'source', mode: 'selected', selectedIds: ['source', 'done', 'other'],
    }).map(item => item.id),
    ['done', 'other']
);

const siblingSubframes = Array.from({ length: 12 }, (_, index) => ({
    id: `subframe-${index + 1}`,
    roll_id: 'strip-roll',
    file_path: 'scans/003.fff',
}));
assert.deepEqual(
    interactions.selectFilmAreaBatchTargets({
        items: siblingSubframes,
        activeId: 'subframe-1',
        mode: 'roll-unprocessed',
    }).map(item => item.id),
    siblingSubframes.slice(1).map(item => item.id),
    'batch apply must include every sibling subframe that shares one source file'
);

const normalized23 = interactions.getNormalizedCropAspect('2:3', 6000, 4000);
assert.ok(Math.abs(normalized23 - 4 / 9) < 1e-12);
assert.equal(interactions.getNormalizedCropAspect('original', 6000, 4000), 1);
assert.ok(Math.abs(
    interactions.getNormalizedCropAspect('original', 7072, 7072, 6000, 4000) - 1.5
) < 1e-12);
assert.ok(Math.abs(
    interactions.getNormalizedCropAspect('original', 6580, 5460, 6000, 4000) - (1.5 * 5460 / 6580)
) < 1e-12);
for (const angle of [15, 45]) {
    const oriented = geometry.getOrientedDimensions(6000, 4000, { angle });
    const natural = geometry.getOrientedDimensions(6000, 4000, { angle: 0 });
    const normalized = interactions.getNormalizedCropAspect(
        'original',
        oriented.width,
        oriented.height,
        natural.width,
        natural.height
    );
    assert.ok(Math.abs(
        normalized * oriented.width / oriented.height - 1.5
    ) < 1e-12, `original crop aspect stays natural at ${angle} degrees`);
}
assert.equal(interactions.getNormalizedCropAspect('free', 6000, 4000), null);

const fitted = interactions.fitCropRectToAspect(
    { x: 0.1, y: 0.1, width: 0.8, height: 0.8 },
    normalized23
);
assert.ok(Math.abs(fitted.width / fitted.height - normalized23) < 1e-12);
assert.ok(fitted.x >= 0 && fitted.y >= 0 && fitted.x + fitted.width <= 1 && fitted.y + fitted.height <= 1);

const resized = interactions.constrainCropResize(
    { x: 0.2, y: 0.2, width: 0.6, height: 0.6 },
    { x: 0.1, y: 0.15, width: 0.7, height: 0.65 },
    'nw',
    normalized23
);
assert.ok(Math.abs(resized.width / resized.height - normalized23) < 1e-12);
assert.ok(Math.abs(resized.x + resized.width - 0.8) < 1e-12, 'opposite horizontal edge stays anchored');
assert.ok(Math.abs(resized.y + resized.height - 0.8) < 1e-12, 'opposite vertical edge stays anchored');

assert.equal(
    interactions.thumbnailPixelsAreUsable(new Uint8Array([0, 0, 0, 255, 4, 4, 4, 255])),
    false,
    'an all-black GPU readback must never replace a valid thumbnail'
);
assert.equal(
    interactions.thumbnailPixelsAreUsable(new Uint8Array([0, 0, 0, 255, 5, 1, 1, 255])),
    true,
    'a genuinely dark image remains usable when it contains visible image data'
);
const thumbnailNodes = [
    { dataset: { imgId: 'frame-a' }, location: 'library' },
    { dataset: { imgId: 'frame-a' }, location: 'filmstrip' },
    { dataset: { imgId: 'frame-b' }, location: 'other' },
    { dataset: { imgId: 'frame-a' }, location: 'history' },
];
const updatedLocations = [];
assert.equal(
    interactions.updateMatchingThumbnails(thumbnailNodes, 'frame-a', node => {
        updatedLocations.push(node.location);
    }),
    3,
    'one live thumbnail publication must update every visible instance of that image'
);
assert.deepEqual(updatedLocations, ['library', 'filmstrip', 'history']);
assert.deepEqual(
    interactions.getQuarterTurnAction('left'),
    { clockwise: false, turnDelta: -1 },
    'Rotate Counterclockwise must apply a counter-clockwise quarter turn'
);
assert.deepEqual(
    interactions.getQuarterTurnAction('right'),
    { clockwise: true, turnDelta: 1 },
    'Rotate Clockwise must apply a clockwise quarter turn'
);
assert.equal(interactions.snapRotationDegrees(0.4), 0.4, 'zero does not magnetically snap by default');
assert.equal(interactions.snapRotationDegrees(-0.5), -0.5, 'negative near-zero angles stay continuous');
assert.equal(interactions.snapRotationDegrees(89.7), 89.7, 'near-quarter-turn angles stay continuous');
assert.equal(interactions.snapRotationDegrees(0.4, 0.5), 0, 'explicit snap thresholds still work when requested');
assert.deepEqual(
    interactions.decomposeRotationDegrees(0.1),
    { degrees: 0.1, quarterTurns: 0, angle: 0.1 },
    'default decomposition keeps fine zero-degree angles unsnapped'
);
assert.deepEqual(
    interactions.decomposeRotationDegrees(90.05),
    { degrees: 90.05, quarterTurns: 1, angle: 0.05 },
    'default decomposition preserves hundredth-degree input'
);
assert.deepEqual(
    interactions.decomposeRotationDegrees(90.4, 0.5),
    { degrees: 90, quarterTurns: 1, angle: 0 },
    'an explicit threshold still snaps when passed'
);
assert.equal(
    interactions.composeRotationDegrees({ angle: -3, rotate_90_count: 1 }),
    87,
    'composeRotationDegrees reflects quarter turns and residual angle together'
);
assert.equal(interactions.roundRotationDegrees(0.149), 0.15, 'rotation values retain two decimal places');

assert.deepEqual(
    interactions.seekPrecisionRangeValue({
        clientX: 100,
        rectLeft: 5,
        rectWidth: 190,
        min: -45,
        max: 45,
        step: 0.01,
        currentValue: 0,
        shiftKey: false,
    }),
    { value: 0, thumbCenterX: 100, jumped: false },
    'grabbing the rotation thumb keeps the active angle anchored'
);
assert.deepEqual(
    interactions.seekPrecisionRangeValue({
        clientX: 145,
        rectLeft: 5,
        rectWidth: 190,
        min: -45,
        max: 45,
        step: 0.01,
        currentValue: 0,
        shiftKey: true,
    }),
    { value: 0, thumbCenterX: 100, jumped: false },
    'Shift-clicking the slider track never jumps before fine dragging'
);
assert.deepEqual(
    interactions.seekPrecisionRangeValue({
        clientX: 145,
        rectLeft: 5,
        rectWidth: 190,
        min: -45,
        max: 45,
        step: 0.01,
        currentValue: 0,
        shiftKey: false,
    }),
    { value: 22.5, thumbCenterX: 100, jumped: true },
    'plain clicking empty track away from the thumb seeks proportionally'
);

const normalDrag = interactions.advancePrecisionRangeDrag({
    rawValue: 0,
    deltaX: 10,
    rangeWidth: 190,
    min: -45,
    max: 45,
    shiftKey: false,
});
assert.deepEqual(
    normalDrag,
    { rawValue: 5, value: 5 },
    'ordinary drag maps cursor travel 1:1 with the slider thumb'
);

const shiftMidDrag = interactions.advancePrecisionRangeDrag({
    rawValue: normalDrag.rawValue,
    deltaX: 10,
    rangeWidth: 190,
    min: -45,
    max: 45,
    shiftKey: true,
});
assert.deepEqual(
    shiftMidDrag,
    { rawValue: 5.5, value: 5.5 },
    'engaging Shift mid-drag slows both angle and thumb travel 10x without jumping'
);

const releasedMidDrag = interactions.advancePrecisionRangeDrag({
    rawValue: shiftMidDrag.rawValue,
    deltaX: 10,
    rangeWidth: 190,
    min: -45,
    max: 45,
    shiftKey: false,
});
assert.deepEqual(
    releasedMidDrag,
    { rawValue: 10.5, value: 10.5 },
    'releasing Shift mid-drag resumes 1:1 speed seamlessly from the current value'
);

assert.deepEqual(
    interactions.advancePrecisionRangeDrag({
        rawValue: 44.8,
        deltaX: 50,
        rangeWidth: 190,
        min: -45,
        max: 45,
        shiftKey: false,
    }),
    { rawValue: 45, value: 45 },
    'precision drag clamps cleanly at the rotation bounds'
);

// Placeholder layout must match the exact source -> oriented mapping used by
// the geometry module, including odd quarter turns swapping the CSS box.
const placeholderSourceWidth = 1200;
const placeholderSourceHeight = 800;
for (const rotateInput of [0, 1, 2, 3, -1]) {
    for (const flipH of [false, true]) {
        for (const flipV of [false, true]) {
            const placeholderGeom = {
                angle: 0,
                rotate_90_count: rotateInput,
                flip_h: flipH,
                flip_v: flipV,
            };
            const oriented = geometry.getOrientedDimensions(
                placeholderSourceWidth,
                placeholderSourceHeight,
                placeholderGeom
            );
            const wrapperWidth = oriented.width / 10;
            const wrapperHeight = oriented.height / 10;
            const layout = interactions.getThumbnailPlaceholderLayout({
                wrapperWidth,
                wrapperHeight,
                rotate_90_count: rotateInput,
                flip_h: flipH,
                flip_v: flipV,
            });
            const turns = ((Math.trunc(rotateInput) % 4) + 4) % 4;
            const swapped = turns % 2 === 1;
            assert.equal(layout.position, 'absolute');
            assert.equal(layout.left, '50%');
            assert.equal(layout.top, '50%');
            assert.equal(layout.width, swapped ? wrapperHeight : wrapperWidth);
            assert.equal(layout.height, swapped ? wrapperWidth : wrapperHeight);
            assert.equal(
                layout.transform,
                `translate(-50%, -50%) scaleX(${flipH ? -1 : 1}) scaleY(${flipV ? -1 : 1}) rotate(${turns * 90}deg)`
            );
            const match = /^translate\(-50%, -50%\) scaleX\((-?1)\) scaleY\((-?1)\) rotate\((\d+)deg\)$/.exec(layout.transform);
            assert.ok(match, 'transform must use the canonical right-to-left order');
            const scaleX = Number(match[1]);
            const scaleY = Number(match[2]);
            const radians = Number(match[3]) * Math.PI / 180;
            const cosine = Math.cos(radians);
            const sine = Math.sin(radians);
            for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1], [0.25, 0.7]]) {
                const localX = (u - 0.5) * layout.width;
                const localY = (v - 0.5) * layout.height;
                const rotatedX = localX * cosine - localY * sine;
                const rotatedY = localX * sine + localY * cosine;
                const cssX = wrapperWidth / 2 + scaleX * rotatedX;
                const cssY = wrapperHeight / 2 + scaleY * rotatedY;
                const expected = geometry.mapSourcePointToOriented(
                    [u, v],
                    placeholderSourceWidth,
                    placeholderSourceHeight,
                    placeholderGeom
                );
                assert.ok(
                    Math.abs(cssX / wrapperWidth - expected[0]) < 1e-9,
                    `x mismatch for turns=${rotateInput} flipH=${flipH} flipV=${flipV}`
                );
                assert.ok(
                    Math.abs(cssY / wrapperHeight - expected[1]) < 1e-9,
                    `y mismatch for turns=${rotateInput} flipH=${flipH} flipV=${flipV}`
                );
            }
        }
    }
}

console.log('Develop mouse interaction tests passed.');
