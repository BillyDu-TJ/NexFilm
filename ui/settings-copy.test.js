const assert = require('node:assert/strict');
const { createCopyPayload, mergeCopyPayload } = require('./settings-copy.js');
require('./color-science.js');

const colorScience = globalThis.NexFilmColorScience;

const currentParams = {
    film_mode: 'Color', d_min: [0.1, 0.1, 0.1], d_max: [2, 2, 2], exposure: 0,
    gamma: 1, contrast: 0, saturation: 0, temperature: 0, tint: 0, exp_r: 0, exp_g: 0, exp_b: 0,
    highlights: 0, shadows: 0, lut_path: null, lut_id: null, lut_opacity: 1,
    lut_domain: 'display_srgb', print_paper_tint: 0, print_contrast: 0,
    working_colorspace: 'linear-srgb', sprocket_uv: [-1, -1], sprocket_tolerance: 0.1,
    sprocket_feather: 0.05
};
const sourceParams = {
    ...currentParams, film_mode: 'BW', d_min: [0.2, 0.2, 0.2], exposure: 0.4,
    contrast: 0.25, saturation: 0.3, tint: 0.2, exp_r: 0.1, lut_path: 'film.cube',
    lut_id: 'builtin:cinema-print/kodak-2383-d60', lut_opacity: 0.7,
    lut_domain: 'cineon_log', print_paper_tint: 0.2, print_contrast: -0.1,
    working_colorspace: 'acescg', sprocket_uv: [0.2, 0.8],
    sprocket_tolerance: 0.2, sprocket_feather: 0.1,
    sprocket_target_color: [0.2, 0.3, 0.4], sprocket_target_color_version: 2
};
const currentGeom = {
    crop_rect: { x: 0, y: 0, width: 1, height: 1 }, angle: 0, flip_h: false,
    flip_v: false, rotate_90_count: 0, calibration_points: null,
    calibration_confirmed: false, perspective_vertical: 0, perspective_horizontal: 0,
    perspective_aspect: 0, lens_distortion: 0, perspective_scale: 1, constrain_crop: false
};
const sourceGeom = {
    crop_rect: { x: 0.1, y: 0.2, width: 0.7, height: 0.6 }, angle: 2.5, flip_h: true,
    flip_v: false, rotate_90_count: 1,
    perspective_vertical: 24, perspective_horizontal: -12, perspective_aspect: 8,
    lens_distortion: -32,
    perspective_scale: 1.18, constrain_crop: true,
    calibration_points: [[0.1, 0.1], [0.9, 0.1], [0.9, 0.9], [0.1, 0.9]],
    calibration_confirmed: true
};

const selectedPayload = createCopyPayload(sourceParams, sourceGeom, ['exposure', 'tint', 'crop']);
assert.deepEqual(selectedPayload.settings, ['exposure', 'tint', 'crop']);
assert.deepEqual(selectedPayload.params, { exposure: 0.4, tint: 0.2 });
assert.deepEqual(selectedPayload.geom, {
    crop_rect: sourceGeom.crop_rect,
    calibration_points: sourceGeom.calibration_points,
    calibration_confirmed: true
});

const selectedResult = mergeCopyPayload(currentParams, currentGeom, selectedPayload);
assert.equal(selectedResult.params.exposure, 0.4);
assert.equal(selectedResult.params.tint, 0.2);
assert.equal(selectedResult.params.saturation, 0);
assert.deepEqual(selectedResult.geom.crop_rect, sourceGeom.crop_rect);
assert.equal(selectedResult.geom.flip_h, false);

const exposureOnlyPositive = createCopyPayload(
    { ...sourceParams, film_polarity: 'negative' },
    sourceGeom,
    ['exposure'],
    { film_polarity: 'positive' }
);
assert.equal(
    exposureOnlyPositive.extra.film_polarity,
    'positive',
    'extra film polarity must win and survive payloads containing no polarity-dependent modules'
);

const rotateOnly = mergeCopyPayload(
    currentParams,
    currentGeom,
    createCopyPayload(sourceParams, sourceGeom, ['rotateFlip'])
);
assert.equal(rotateOnly.geom.flip_h, true);
assert.equal(rotateOnly.geom.rotate_90_count, 1);
assert.equal(rotateOnly.geom.angle, 0);

const densityLimits = createCopyPayload(
    { ...sourceParams, d_min_offset: 0.05, d_max_offset: -0.05 },
    sourceGeom,
    ['densityLimits']
);
assert.deepEqual(densityLimits.params, {
    d_min: [0.2, 0.2, 0.2],
    d_max: [2, 2, 2],
    d_min_offset: 0.05,
    d_max_offset: -0.05
});

const positivePreprocess = {
    enabled: true,
    wb_gain: [1.05, 1.0, 0.95],
    exposure_ev: 0.7,
    shadow_lift: 0.4,
    highlight_rolloff: 0.5
};
const positiveDensityLimits = createCopyPayload(
    {
        ...sourceParams,
        film_polarity: 'positive',
        positive_preprocess: positivePreprocess
    },
    sourceGeom,
    ['densityLimits']
);
assert.deepEqual(positiveDensityLimits.params.positive_preprocess, positivePreprocess);
const positiveDensityTarget = mergeCopyPayload(
    { ...currentParams, film_polarity: 'positive' },
    currentGeom,
    positiveDensityLimits
);
assert.equal(positiveDensityTarget.warnings, undefined);
assert.deepEqual(positiveDensityTarget.params.positive_preprocess, positivePreprocess);
const negativeTargetPreprocess = {
    enabled: true,
    wb_gain: [0.9, 1.0, 1.1],
    exposure_ev: -0.2,
    shadow_lift: 0.2,
    highlight_rolloff: 0.3
};
const crossPolarityDensity = mergeCopyPayload(
    {
        ...currentParams,
        film_polarity: 'negative',
        positive_preprocess: negativeTargetPreprocess
    },
    currentGeom,
    positiveDensityLimits
);
assert.ok(crossPolarityDensity.warnings.includes('film_polarity_mismatch'));
assert.deepEqual(crossPolarityDensity.params.positive_preprocess, negativeTargetPreprocess);

const perspectiveOnly = mergeCopyPayload(
    currentParams,
    currentGeom,
    createCopyPayload(sourceParams, sourceGeom, ['perspective'])
);
assert.equal(perspectiveOnly.geom.lens_distortion, -32);

const sprocketPoint = createCopyPayload(sourceParams, sourceGeom, ['sprocketPoint']);
assert.deepEqual(sprocketPoint.params, {
    sprocket_uv: [0.2, 0.8],
    sprocket_target_color: [0.2, 0.3, 0.4],
    sprocket_target_color_version: 2
});
const legacySprocketPoint = createCopyPayload(
    { ...sourceParams, sprocket_target_color_version: undefined },
    sourceGeom,
    ['sprocketPoint']
);
assert.deepEqual(legacySprocketPoint.params.sprocket_target_color, [0.2, 0.3, 0.4]);
assert.equal(legacySprocketPoint.params.sprocket_target_color_version, null);

for (const previousVersion of [undefined, null, 1]) {
    const targetParams = {
        ...currentParams,
        sprocket_uv: [0.4, 0.2],
        sprocket_target_color: [0.1, 0.1, 0.1],
        sprocket_target_color_version: previousVersion
    };
    const pasted = mergeCopyPayload(targetParams, currentGeom, sprocketPoint);
    assert.deepEqual(pasted.params.sprocket_uv, sourceParams.sprocket_uv);
    assert.deepEqual(pasted.params.sprocket_target_color, sourceParams.sprocket_target_color);
    assert.equal(
        pasted.params.sprocket_target_color_version,
        2,
        `a v2 sample must remain paired after replacing target version ${previousVersion}`
    );
}

const clearedSprocketPoint = createCopyPayload(
    { ...sourceParams, sprocket_target_color: null, sprocket_target_color_version: undefined },
    sourceGeom,
    ['sprocketPoint']
);
assert.equal(clearedSprocketPoint.params.sprocket_target_color, null);
assert.equal(clearedSprocketPoint.params.sprocket_target_color_version, null);
const clearedTarget = mergeCopyPayload(
    {
        ...currentParams,
        sprocket_target_color: [0.2, 0.3, 0.4],
        sprocket_target_color_version: 2
    },
    currentGeom,
    clearedSprocketPoint
);
assert.equal(clearedTarget.params.sprocket_target_color, null);
assert.equal(clearedTarget.params.sprocket_target_color_version, null);

const legacyClearedTarget = mergeCopyPayload(
    {
        ...currentParams,
        sprocket_target_color: [0.2, 0.3, 0.4],
        sprocket_target_color_version: 2
    },
    currentGeom,
    {
        settings: ['sprocketPoint'],
        params: { sprocket_uv: [0.2, 0.8], sprocket_target_color: null }
    }
);
assert.equal(legacyClearedTarget.params.sprocket_target_color_version, null);

const linearTarget = 0.8;
const v2SprocketPoint = createCopyPayload(
    {
        ...sourceParams,
        sprocket_target_color: [linearTarget, linearTarget, linearTarget],
        sprocket_target_color_version: 2
    },
    sourceGeom,
    ['sprocketPoint']
);
const v2Pasted = mergeCopyPayload(
    { ...currentParams, sprocket_target_color: null, sprocket_target_color_version: null },
    currentGeom,
    v2SprocketPoint
);
assert.equal(v2Pasted.params.sprocket_target_color_version, 2);
const retiredMigrationValue = colorScience.decodeProPhotoTransportSample(
    (linearTarget + 1.0) * 0.25
);
const pastedLinearTarget = v2Pasted.params.sprocket_target_color_version >= 2
    ? v2Pasted.params.sprocket_target_color[0]
    : retiredMigrationValue;
assert.ok(
    Math.abs(pastedLinearTarget - linearTarget) < 1e-6,
    'a v2 copied target must stay in linear range'
);
assert.ok(
    retiredMigrationValue < 0.05,
    'the retired v1 migration would visibly crush a 0.8 target'
);

const contrastOnly = createCopyPayload(sourceParams, sourceGeom, ['contrast']);
assert.deepEqual(contrastOnly.params, { contrast: 0.25 });
assert.equal(mergeCopyPayload(currentParams, currentGeom, contrastOnly).params.contrast, 0.25);
assert.equal(mergeCopyPayload(currentParams, currentGeom, contrastOnly).params.gamma, 1);

const printEmulation = createCopyPayload(sourceParams, sourceGeom, ['lut']);
assert.deepEqual(printEmulation.params, {
    lut_path: 'film.cube',
    lut_id: 'builtin:cinema-print/kodak-2383-d60',
    lut_domain: 'cineon_log',
    print_paper_tint: 0.2,
    print_contrast: -0.1
});

const curveOnly = createCopyPayload(
    {
        ...sourceParams,
        curve_rgb: [[0, 0], [0.5, 0.4], [1, 1]],
        curve_red: [[0, 0.1], [1, 1]],
        curve_green: [[0, 0], [1, 1]],
        curve_blue: [[0, 0], [1, 1]],
        sharpening_amount: 70,
        sharpening_radius: 1.4,
        sharpening_detail: 30,
        sharpening_masking: 20,
        texture: 12,
        clarity: -8,
        dehaze: 25
    },
    sourceGeom,
    ['curve']
);
assert.deepEqual(Object.keys(curveOnly.params).sort(), ['curve_blue', 'curve_green', 'curve_red', 'curve_rgb']);
assert.deepEqual(curveOnly.params.curve_rgb, [[0, 0], [0.5, 0.4], [1, 1]]);

const detailOnly = createCopyPayload(
    {
        ...sourceParams,
        curve_rgb: [[0, 0], [0.5, 0.4], [1, 1]],
        sharpening_amount: 70,
        sharpening_radius: 1.4,
        sharpening_detail: 30,
        sharpening_masking: 20,
        texture: 12,
        clarity: -8,
        dehaze: 25
    },
    sourceGeom,
    ['sharpen', 'clarity']
);
assert.deepEqual(detailOnly.params, {
    sharpening_amount: 70,
    sharpening_radius: 1.4,
    sharpening_detail: 30,
    sharpening_masking: 20,
    clarity: -8
});

const mergedDetail = mergeCopyPayload(
    { ...currentParams, texture: 5, clarity: 0 },
    currentGeom,
    detailOnly
);
assert.equal(mergedDetail.params.clarity, -8);
assert.equal(mergedDetail.params.texture, 5);
assert.equal(mergedDetail.params.sharpening_amount, 70);

const legacyEdit = mergeCopyPayload(
    currentParams,
    currentGeom,
    createCopyPayload(sourceParams, sourceGeom, ['edit'])
);
assert.equal(legacyEdit.params.exposure, 0.4);
assert.equal(legacyEdit.params.working_colorspace, 'acescg');
assert.deepEqual(legacyEdit.params.sprocket_uv, [-1, -1]);

const sourceExtra = {
    base_density: [0.85, 1.15, 1.45],
    base_color: { base_r: 9200, base_g: 4600, base_b: 2300 },
    base_source: 'detected_film_base',
    invert_active: true
};
const filmBasePayload = createCopyPayload(sourceParams, sourceGeom, ['filmBase'], sourceExtra);
assert.deepEqual(filmBasePayload.settings, ['filmBase']);
assert.deepEqual(filmBasePayload.extra, { ...sourceExtra, film_polarity: 'negative' });

const mergedFilmBase = mergeCopyPayload(currentParams, currentGeom, filmBasePayload, {
    base_density: [0, 0, 0],
    invert_active: false
});
assert.deepEqual(mergedFilmBase.extra.base_density, [0.85, 1.15, 1.45]);
assert.equal(mergedFilmBase.extra.invert_active, true);

const polarityProtectedPayload = createCopyPayload(
    { ...sourceParams, film_polarity: 'negative', inversion_enabled: true },
    sourceGeom,
    ['filmBase', 'densityLimits', 'exposure'],
    {
        ...sourceExtra,
        film_polarity: 'negative',
        invert_active: true
    }
);
const polarityProtectedTarget = mergeCopyPayload(
    { ...currentParams, film_polarity: 'positive', inversion_enabled: false },
    currentGeom,
    polarityProtectedPayload
);
assert.ok(polarityProtectedTarget.warnings.includes('film_polarity_mismatch'));
assert.equal(polarityProtectedTarget.params.exposure, 0.4);
assert.deepEqual(polarityProtectedTarget.params.d_min, currentParams.d_min);
assert.equal(polarityProtectedTarget.params.inversion_enabled, false);

const samePolarityTarget = mergeCopyPayload(
    { ...currentParams, film_polarity: 'negative', inversion_enabled: false },
    currentGeom,
    polarityProtectedPayload
);
assert.equal(samePolarityTarget.params.inversion_enabled, true);
assert.equal(samePolarityTarget.warnings, undefined);

for (const [sourcePolarity, targetPolarity] of [
    ['negative', 'positive'],
    ['positive', 'negative'],
    ['positive', 'positive'],
    ['negative', 'negative'],
]) {
    const mismatch = sourcePolarity !== targetPolarity;
    const copied = createCopyPayload(
        {
            ...sourceParams,
            film_polarity: sourcePolarity,
            inversion_enabled: sourcePolarity === 'negative',
            d_min: sourcePolarity === 'positive' ? [0, 0, 0] : [0.2, 0.2, 0.2],
            d_max: [3, 3, 3],
        },
        sourceGeom,
        ['filmBase', 'densityLimits', 'exposure'],
        {
            ...sourceExtra,
            film_polarity: sourcePolarity,
            invert_active: sourcePolarity === 'negative',
        }
    );
    assert.equal(
        copied.extra.film_polarity,
        sourcePolarity,
        `createCopyPayload must preserve ${sourcePolarity} metadata regardless of selected modules`
    );
    const target = {
        ...currentParams,
        film_polarity: targetPolarity,
        inversion_enabled: targetPolarity === 'negative',
        d_min: [0.15, 0.15, 0.15],
        d_max: [2.5, 2.5, 2.5],
    };
    const pasted = mergeCopyPayload(target, currentGeom, copied);
    assert.equal(pasted.params.exposure, sourceParams.exposure);
    assert.equal(pasted.params.film_mode, target.film_mode);
    if (mismatch) {
        assert.ok(pasted.warnings.includes('film_polarity_mismatch'));
        assert.deepEqual(pasted.params.d_min, target.d_min);
        assert.deepEqual(pasted.params.d_max, target.d_max);
        assert.equal(
            pasted.params.inversion_enabled,
            targetPolarity === 'negative'
        );
    } else {
        assert.equal(pasted.warnings, undefined);
        assert.deepEqual(pasted.params.d_min, copied.params.d_min);
        assert.deepEqual(pasted.params.d_max, copied.params.d_max);
        assert.equal(
            pasted.params.inversion_enabled,
            sourcePolarity === 'negative'
        );
    }
}

const positiveInversionSource = createCopyPayload(
    { ...sourceParams, film_polarity: 'positive', inversion_enabled: true },
    sourceGeom,
    ['filmBase'],
    { film_polarity: 'positive', invert_active: false }
);
const positiveInversionTarget = mergeCopyPayload(
    { ...currentParams, film_polarity: 'positive', inversion_enabled: false },
    currentGeom,
    positiveInversionSource
);
assert.equal(
    positiveInversionTarget.params.inversion_enabled,
    false,
    'positive targets must never accept inversion_enabled = true from a paste'
);

const targetDust = [{ id: 'target-dust', points: [[0.4, 0.5]], radius: 0.01 }];
const sourceDust = [{ id: 'source-dust', points: [[0.2, 0.2]], radius: 0.02 }];
const allSettingsCopy = createCopyPayload(
    { ...sourceParams, dust_spots: sourceDust },
    sourceGeom,
    ['filmBase', 'densityLimits', 'exposure', 'tint', 'crop', 'rotateFlip', 'perspective']
);
assert.equal(
    Object.prototype.hasOwnProperty.call(allSettingsCopy.params, 'dust_spots'),
    false,
    'dust spots must never be part of Copy Settings'
);
const mergedDustTarget = mergeCopyPayload(
    { ...currentParams, dust_spots: targetDust },
    currentGeom,
    allSettingsCopy
);
assert.deepEqual(
    mergedDustTarget.params.dust_spots,
    targetDust,
    'pasting other settings must preserve the target frame dust'
);

assert.throws(() => createCopyPayload(sourceParams, sourceGeom, []), /At least one/);
console.log('Settings copy module tests passed.');
