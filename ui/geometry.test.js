const assert = require('node:assert/strict');
const geometry = require('./geometry.js');

const square = [[0.1, 0.1], [0.9, 0.1], [0.9, 0.9], [0.1, 0.9]];

function assertPointsClose(actual, expected) {
    assert.equal(actual.length, expected.length);
    actual.forEach((point, index) => {
        assert.ok(Math.abs(point[0] - expected[index][0]) < 1e-12, `point ${index} x`);
        assert.ok(Math.abs(point[1] - expected[index][1]) < 1e-12, `point ${index} y`);
    });
}

assert.deepEqual(geometry.calibrationEdgeIndices, [[0, 1], [1, 2], [2, 3], [3, 0]]);

const movedTop = geometry.translateCalibrationEdge(square, 0, [0, 50], [1000, 500]);
assert.deepEqual(movedTop, [[0.1, 0.2], [0.9, 0.2], [0.9, 0.9], [0.1, 0.9]]);

const movedRight = geometry.translateCalibrationEdge(square, 1, [-100, 0], [1000, 500]);
assert.deepEqual(movedRight, [[0.1, 0.1], [0.8, 0.1], [0.8, 0.9], [0.1, 0.9]]);

const movedBottom = geometry.translateCalibrationEdge(square, 2, [0, -50], [1000, 500]);
assert.deepEqual(movedBottom, [[0.1, 0.1], [0.9, 0.1], [0.9, 0.8], [0.1, 0.8]]);

const movedLeft = geometry.translateCalibrationEdge(square, 3, [100, 0], [1000, 500]);
assert.deepEqual(movedLeft, [[0.2, 0.1], [0.9, 0.1], [0.9, 0.9], [0.2, 0.9]]);

const movedQuad = geometry.translateCalibrationQuad(square, [100, 50], [1000, 500]);
assertPointsClose(movedQuad, [[0.2, 0.2], [1, 0.2], [1, 1], [0.2, 1]]);

const squareLock = geometry.aspectLockedCalibrationQuad(square, 1, [1000, 500]);
assertPointsClose(squareLock, [[0.3, 0.1], [0.7, 0.1], [0.7, 0.9], [0.3, 0.9]]);

const threeByTwoLock = geometry.aspectLockedCalibrationQuad(square, 3 / 2, [1000, 500]);
assertPointsClose(threeByTwoLock, [[0.2, 0.1], [0.8, 0.1], [0.8, 0.9], [0.2, 0.9]]);

const cornerLock = geometry.resizeCalibrationCornerLocked(
    square, 2, [0.8, 0.6], [1000, 1000], 1
);
assertPointsClose(cornerLock, [[0.1, 0.1], [0.6, 0.1], [0.6, 0.6], [0.1, 0.6]]);

const topEdgeLock = geometry.resizeCalibrationEdgeLocked(
    square, 0, [0, 100], [1000, 1000], 1
);
assertPointsClose(topEdgeLock, [[0.15, 0.2], [0.85, 0.2], [0.85, 0.9], [0.15, 0.9]]);

assert.equal(geometry.isValidCalibrationQuad(square), true);
assert.equal(geometry.isValidCalibrationQuad([[0.1, 0.1], [0.9, 0.9], [0.9, 0.1], [0.1, 0.9]]), false);

assert.deepEqual(
    geometry.mapDisplayPointToSource(
        [0.25, 0.75],
        { x: 0.1, y: 0.2, width: 0.6, height: 0.4 },
        1000,
        500,
        { calibration_points: square }
    ),
    [0.25, 0.5],
    'film-area points must not apply perspective correction'
);
assert.notDeepEqual(
    geometry.mapDisplayPointToSource(
        [0.25, 0.75],
        { x: 0.1, y: 0.2, width: 0.6, height: 0.4 },
        1000,
        500,
        { calibration_points: square, perspective_horizontal: 60 }
    ),
    [0.25, 0.5],
    'explicit perspective controls must remain active'
);

assert.deepEqual(geometry.normalizeGeometryState({}).crop_rect, { x: 0, y: 0, width: 1, height: 1 });
assert.equal(geometry.normalizeGeometryState({}).perspective_scale, 1);
assert.equal(geometry.normalizeGeometryState({}).lens_distortion, 0);
assert.equal(geometry.needsFilmAreaConfirmation({ calibration_confirmed: false }), true);
assert.equal(geometry.needsFilmAreaConfirmation({ calibration_confirmed: true }), false);
assert.equal(geometry.normalizeGeometryState({ calibration_confirmed: 1 }).calibration_confirmed, true);
assert.equal(geometry.normalizeGeometryState({ calibration_confirmed: 'true' }).calibration_confirmed, true);
assert.equal(geometry.needsFilmAreaConfirmation({}), true);
assert.deepEqual(
    geometry.getFilmAreaCalibrationDraft({ calibration_confirmed: false, calibration_points: square }),
    [[0, 0], [1, 0], [1, 1], [0, 1]],
    'first-time film-area setup must default to the full frame'
);
assert.deepEqual(
    geometry.getFilmAreaCalibrationDraft({ calibration_confirmed: true, calibration_points: square }),
    square,
    'manual recalibration must start from the saved film area'
);
const neutralPerspective = geometry.mapPerspectivePoint([0.2, 0.8], {});
assert.ok(Math.abs(neutralPerspective[0] - 0.2) < 1e-12);
assert.ok(Math.abs(neutralPerspective[1] - 0.8) < 1e-12);
const neutralDistortion = geometry.mapLensDistortionPoint([0.2, 0.8], {});
assert.ok(Math.abs(neutralDistortion[0] - 0.2) < 1e-12);
assert.ok(Math.abs(neutralDistortion[1] - 0.8) < 1e-12);
const barrelCorrection = geometry.mapLensDistortionPoint([0.1, 0.5], { lens_distortion: -50 });
const pincushionCorrection = geometry.mapLensDistortionPoint([0.1, 0.5], { lens_distortion: 50 });
assert.ok(barrelCorrection[0] > 0.1);
assert.ok(pincushionCorrection[0] < 0.1);
const constrainedScale = geometry.getConstrainedPerspectiveScale({
    perspective_vertical: 60,
    perspective_horizontal: -45,
    perspective_aspect: 20,
    perspective_scale: 1,
});
assert.ok(constrainedScale >= 1 && constrainedScale <= 3);
const croppedConstrainedScale = geometry.getConstrainedPerspectiveScale({
    crop_rect: { x: 0.25, y: 0.25, width: 0.5, height: 0.5 },
});
assert.ok(Math.abs(croppedConstrainedScale - 0.5) < 1e-12);

// --- Mirror parity ---------------------------------------------------------
assert.equal(geometry.getMirrorParity({ flip_h: false, flip_v: false }), 1);
assert.equal(geometry.getMirrorParity({ flip_h: true, flip_v: true }), 1);
assert.equal(geometry.getMirrorParity({ flip_h: true, flip_v: false }), -1);
assert.equal(geometry.getMirrorParity({ flip_h: false, flip_v: true }), -1);
const mirroredAngle = { angle: 12.5, flip_h: true, flip_v: false };
assert.equal(geometry.getVisualRotationAngle(mirroredAngle), -12.5);
assert.equal(geometry.getStoredRotationAngle(-12.5, mirroredAngle), 12.5);

for (const flipH of [false, true]) {
    for (const flipV of [false, true]) {
        const before = {
            crop_rect: { x: 0.1, y: 0.2, width: 0.6, height: 0.5 },
            angle: 0,
            rotate_90_count: 1,
            flip_h: flipH,
            flip_v: flipV,
        };
        const parity = geometry.getMirrorParity(before);
        for (const clockwise of [true, false]) {
            const delta = clockwise ? 1 : -1;
            const after = {
                ...before,
                rotate_90_count: before.rotate_90_count + delta * parity,
            };
            const turn = geometry.transformGeometryForQuarterTurn(before, clockwise);
            for (const point of [[0, 0], [1, 0], [1, 1], [0, 1], [0.2, 0.7]]) {
                const sourceBefore = geometry.mapOrientedPointToSource(
                    point,
                    6000,
                    4000,
                    before
                );
                const sourceAfter = geometry.mapOrientedPointToSource(
                    turn.transformPoint(point),
                    6000,
                    4000,
                    after
                );
                assert.ok(Math.abs(sourceAfter[0] - sourceBefore[0]) < 1e-9);
                assert.ok(Math.abs(sourceAfter[1] - sourceBefore[1]) < 1e-9);
            }
        }
    }
}

for (const flipH of [false, true]) {
    const calibration = [[0.12, 0.18], [0.88, 0.16], [0.84, 0.86], [0.16, 0.82]];
    const before = {
        crop_rect: { x: 0.1, y: 0.2, width: 0.6, height: 0.5 },
        calibration_points: calibration,
        angle: 0,
        rotate_90_count: 1,
        flip_h: flipH,
        flip_v: false,
    };
    const after = {
        ...before,
        rotate_90_count: before.rotate_90_count + geometry.getMirrorParity(before),
    };
    const turn = geometry.transformGeometryForQuarterTurn(before, true);
    const sourcesAfter = turn.calibrationPoints.map(point =>
        geometry.mapOrientedPointToSource(point, 6000, 4000, after)
    );
    calibration.forEach(point => {
        const sourceBefore = geometry.mapOrientedPointToSource(
            point, 6000, 4000, before
        );
        assert.ok(sourcesAfter.some(sourceAfter =>
            Math.abs(sourceAfter[0] - sourceBefore[0]) < 1e-9
            && Math.abs(sourceAfter[1] - sourceBefore[1]) < 1e-9
        ));
    });
}

for (const flipH of [false, true]) {
    let geom = {
        crop_rect: { x: 0.1, y: 0.2, width: 0.6, height: 0.5 },
        angle: 0,
        rotate_90_count: 0,
        flip_h: flipH,
        flip_v: false,
    };
    const sourcePoint = [0.2, 0.7];
    const source = geometry.mapOrientedPointToSource(sourcePoint, 6000, 4000, geom);
    let point = sourcePoint;
    for (let step = 0; step < 4; step++) {
        const turn = geometry.transformGeometryForQuarterTurn(geom, true);
        point = turn.transformPoint(point);
        geom = {
            ...geom,
            rotate_90_count: geom.rotate_90_count + geometry.getMirrorParity(geom),
        };
        const mapped = geometry.mapOrientedPointToSource(point, 6000, 4000, geom);
        assert.ok(Math.abs(mapped[0] - source[0]) < 1e-9);
        assert.ok(Math.abs(mapped[1] - source[1]) < 1e-9);
    }
    assert.ok(Math.abs(point[0] - sourcePoint[0]) < 1e-9);
    assert.ok(Math.abs(point[1] - sourcePoint[1]) < 1e-9);
}

for (const flipH of [false, true]) {
    const before = {
        angle: 0,
        rotate_90_count: 0,
        flip_h: flipH,
        flip_v: false,
    };
    const visualAngle = 5;
    const after = {
        ...before,
        angle: geometry.getStoredRotationAngle(visualAngle, before),
    };
    const sourcePoint = [0.65, 0.5];
    const beforePoint = geometry.mapSourcePointToOriented(
        sourcePoint, 1000, 1000, before
    );
    const afterPoint = geometry.mapSourcePointToOriented(
        sourcePoint, 1000, 1000, after
    );
    const beforeHeading = Math.atan2(beforePoint[1] - 0.5, beforePoint[0] - 0.5);
    const afterHeading = Math.atan2(afterPoint[1] - 0.5, afterPoint[0] - 0.5);
    let headingDelta = afterHeading - beforeHeading;
    while (headingDelta <= -Math.PI) headingDelta += Math.PI * 2;
    while (headingDelta > Math.PI) headingDelta -= Math.PI * 2;
    assert.ok(
        headingDelta > 0,
        'a positive visual straighten angle must rotate the picture clockwise in every mirror state'
    );
}

for (const flipH of [false, true]) {
    const before = {
        crop_rect: { x: 0.1, y: 0.2, width: 0.6, height: 0.5 },
        angle: 7.5,
        rotate_90_count: 1,
        flip_h: flipH,
        flip_v: false,
    };
    const flippedGeom = { ...before, flip_h: !before.flip_h };
    const after = { ...flippedGeom };
    const flip = geometry.transformGeometryForFlip(before, true, false);
    for (const point of [[0.2, 0.3], [0.8, 0.6]]) {
        const sourceBefore = geometry.mapOrientedPointToSource(
            point, 6000, 4000, before
        );
        const sourceAfter = geometry.mapOrientedPointToSource(
            flip.transformPoint(point), 6000, 4000, after
        );
        assert.ok(Math.abs(sourceAfter[0] - sourceBefore[0]) < 1e-9);
        assert.ok(Math.abs(sourceAfter[1] - sourceBefore[1]) < 1e-9);
    }
}

// --- Picture-anchored rotation -------------------------------------------
// The oriented frame is normalised by the rotated bounding box. Anything placed
// in it has to be re-placed when the fine angle changes, or the crop box and the
// film area slide over the picture.
const anchorWidth = 3000;
const anchorHeight = 2000;
for (const angle of [0, 12.5, 45, -33]) {
    for (const rotate90 of [0, 1, 2, 3]) {
        for (const flipH of [false, true]) {
            const geom = { angle, rotate_90_count: rotate90, flip_h: flipH, flip_v: !flipH };
            for (const point of [[0.1, 0.2], [0.5, 0.5], [0.93, 0.04], [0, 1]]) {
                const picture = geometry.mapOrientedPointToSource(point, anchorWidth, anchorHeight, geom);
                const restored = geometry.mapSourcePointToOriented(picture, anchorWidth, anchorHeight, geom);
                assert.ok(Math.abs(restored[0] - point[0]) < 1e-9, 'source round trip x');
                assert.ok(Math.abs(restored[1] - point[1]) < 1e-9, 'source round trip y');
            }
        }
    }
}

const flattened = { angle: 0, rotate_90_count: 0, flip_h: false, flip_v: false };
const tilted = { angle: 18, rotate_90_count: 0, flip_h: false, flip_v: false };
const placedCrop = { x: 0.2, y: 0.25, width: 0.4, height: 0.35 };
const anchoredCrop = geometry.anchorRectForAngleChange(
    placedCrop, anchorWidth, anchorHeight, flattened, tilted
);
const placedCentre = geometry.mapOrientedPointToSource(
    [placedCrop.x + placedCrop.width / 2, placedCrop.y + placedCrop.height / 2],
    anchorWidth,
    anchorHeight,
    flattened
);
const anchoredCentre = geometry.mapOrientedPointToSource(
    [anchoredCrop.x + anchoredCrop.width / 2, anchoredCrop.y + anchoredCrop.height / 2],
    anchorWidth,
    anchorHeight,
    tilted
);
assert.ok(Math.abs(anchoredCentre[0] - placedCentre[0]) < 1e-9, 'crop centre stays on the picture');
assert.ok(Math.abs(anchoredCentre[1] - placedCentre[1]) < 1e-9, 'crop centre stays on the picture');
// The crop covers the same physical region, so it keeps scaling with the picture
// instead of zooming out from under the frame as the angle grows.
const tiltedExtent = geometry.getOrientedDimensions(anchorWidth, anchorHeight, tilted);
assert.ok(
    Math.abs(anchoredCrop.width * tiltedExtent.width - placedCrop.width * anchorWidth) < 1,
    'crop keeps its source-pixel width'
);
assert.ok(
    Math.abs(anchoredCrop.height * tiltedExtent.height - placedCrop.height * anchorHeight) < 1,
    'crop keeps its source-pixel height'
);
assert.ok(anchoredCrop.x >= 0 && anchoredCrop.y >= 0, 'anchored crop stays inside the frame');
assert.ok(anchoredCrop.x + anchoredCrop.width <= 1.000001);
assert.ok(anchoredCrop.y + anchoredCrop.height <= 1.000001);

const filmArea = [[0.15, 0.2], [0.85, 0.18], [0.88, 0.82], [0.12, 0.8]];
const anchoredFilmArea = geometry.anchorQuadForAngleChange(
    filmArea, anchorWidth, anchorHeight, flattened, tilted
);
filmArea.forEach((point, index) => {
    const before = geometry.mapOrientedPointToSource(point, anchorWidth, anchorHeight, flattened);
    const after = geometry.mapOrientedPointToSource(
        anchoredFilmArea[index], anchorWidth, anchorHeight, tilted
    );
    assert.ok(Math.abs(after[0] - before[0]) < 1e-9, 'film-area corner stays on the picture');
    assert.ok(Math.abs(after[1] - before[1]) < 1e-9, 'film-area corner stays on the picture');
});
assert.equal(geometry.isValidCalibrationQuad(anchoredFilmArea), true);
const edgeFilmArea = [[0, 0.2], [1, 0.2], [1, 0.8], [0, 0.8]];
const anchoredEdgeFilmArea = geometry.anchorQuadForAngleChange(
    edgeFilmArea,
    anchorWidth,
    anchorHeight,
    flattened,
    tilted
);
assert.ok(anchoredEdgeFilmArea.flat().every(value => value >= 0 && value <= 1));
assert.equal(
    geometry.isValidCalibrationQuad(anchoredEdgeFilmArea),
    true,
    'a film area touching the frame edge must survive angle anchoring'
);

// --- Display frame -------------------------------------------------------
assert.deepEqual(geometry.getDisplayFrame(placedCrop, true), { x: 0, y: 0, width: 1, height: 1 });
assert.deepEqual(geometry.getDisplayFrame({ crop_rect: placedCrop }, false), placedCrop);
const displayFrame = { x: 0.25, y: 0.5, width: 0.5, height: 0.25 };
assert.deepEqual(geometry.orientedPointToDisplay([0.25, 0.5], displayFrame), [0, 0]);
assert.deepEqual(geometry.orientedPointToDisplay([0.75, 0.75], displayFrame), [1, 1]);
assert.deepEqual(geometry.displayPointToOriented([0.5, 0.5], displayFrame), [0.5, 0.625]);
assert.deepEqual(geometry.orientedRectToDisplay({ x: 0.25, y: 0.5, width: 0.25, height: 0.125 }, displayFrame), {
    x: 0,
    y: 0,
    width: 0.5,
    height: 0.5,
});
const fullFrameRect = geometry.orientedRectToDisplay(
    placedCrop,
    geometry.getDisplayFrame(placedCrop, true)
);
['x', 'y', 'width', 'height'].forEach(key => {
    assert.ok(
        Math.abs(fullFrameRect[key] - placedCrop[key]) < 1e-12,
        'the crop and film-area editing view keeps the oriented frame'
    );
});

const flatStage = geometry.getCropStageFrame(3000, 2000, 1000, 700, flattened, 0.84);
const tiltedStage = geometry.getCropStageFrame(3000, 2000, 1000, 700, tilted, 0.84);
assert.ok(
    Math.abs(flatStage.pixelWidth - tiltedStage.pixelWidth) < 1e-9
        && Math.abs(flatStage.pixelHeight - tiltedStage.pixelHeight) < 1e-9,
    'crop stage pixel dimensions stay invariant across fine rotation angles'
);
assert.ok(
    Math.abs(tiltedStage.pixelWidth / tiltedStage.pixelHeight - 1000 / 700) < 1e-9,
    'crop stage matches the outer viewport aspect ratio'
);
const centeredCrop = { x: 0, y: 0, width: 1, height: 1 };
const centeredBefore = geometry.orientedRectToDisplay(centeredCrop, flatStage.frame);
const anchoredCentered = geometry.anchorRectForAngleChange(centeredCrop, 3000, 2000, flattened, tilted);
const centeredAfter = geometry.orientedRectToDisplay(anchoredCentered, tiltedStage.frame);
['x', 'y', 'width', 'height'].forEach(key => {
    assert.ok(
        Math.abs(centeredAfter[key] - centeredBefore[key]) < 0.002,
        'centered crop overlay stays stationary on the fixed crop stage while the picture rotates'
    );
});
const turnedStage = geometry.getCropStageFrame(3000, 2000, 1000, 700, { rotate_90_count: 1, angle: 0 }, 0.84);
assert.ok(
    turnedStage.pixelHeight > flatStage.pixelHeight,
    'quarter turns adapt the fixed stage scale to the upright portrait dimensions'
);

// Dust overlay markers walk the same geometry chain in reverse. These
// round-trips keep a source UV pinned to the same picture point after
// perspective/distortion edits.
const dustGeometry = {
    ...tilted,
    perspective_vertical: 28,
    perspective_horizontal: -17,
    perspective_aspect: 12,
    lens_distortion: -24,
    perspective_scale: 1.22,
};
for (const sourcePoint of [[0.18, 0.22], [0.5, 0.5], [0.83, 0.71]]) {
    const oriented = geometry.mapSourcePointToOriented(
        sourcePoint,
        3000,
        2000,
        dustGeometry
    );
    const lensInput = geometry.inverseLensDistortionPoint(oriented, dustGeometry);
    assert.ok(lensInput, 'lens distortion must have an inverse');
    const perspectiveInput = geometry.inversePerspectivePoint(lensInput, dustGeometry);
    assert.ok(perspectiveInput, 'perspective must have an inverse');
    const perspectiveRoundTrip = geometry.mapPerspectivePoint(perspectiveInput, dustGeometry);
    const lensRoundTrip = geometry.mapLensDistortionPoint(perspectiveRoundTrip, dustGeometry);
    assert.ok(
        Math.abs(lensRoundTrip[0] - oriented[0]) < 1e-5
            && Math.abs(lensRoundTrip[1] - oriented[1]) < 1e-5,
        'source-space dust markers must round-trip through perspective and lens distortion'
    );
}

console.log('Calibration edge geometry tests passed.');
