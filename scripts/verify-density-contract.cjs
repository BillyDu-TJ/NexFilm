const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
    applyStatusMToPrintingDensity,
    getNeutralExposureOffsets,
    solveWhiteBalanceExposureOffsets,
    trimDensityEndpoints,
} = require('../ui/density-math.js');

function assertClose(actual, expected, epsilon = 1e-12, message = '') {
    assert.ok(
        Math.abs(actual - expected) < epsilon,
        message || `${actual} != ${expected}`
    );
}

const sampleDensity = [0.42, 0.58, 0.71];
const corrected = applyStatusMToPrintingDensity(sampleDensity);
assertClose(corrected[0], 1.0197 * 0.42 + 0.0317 * 0.58 + 0.0091 * 0.71);
assertClose(corrected[1], -0.0052 * 0.42 + 0.8933 * 0.58 + 0.0521 * 0.71);
assertClose(corrected[2], 0.0131 * 0.42 - 0.0011 * 0.58 + 0.9712 * 0.71);

const mainSource = fs.readFileSync(path.join(__dirname, '..', 'ui', 'main.js'), 'utf8');
const commandSource = fs.readFileSync(path.join(__dirname, '..', 'src', 'commands.rs'), 'utf8');
const appStateSource = fs.readFileSync(path.join(__dirname, '..', 'src', 'app_state.rs'), 'utf8');
const positiveToLinearSrgbMatch = mainSource.match(
    /const PROPHOTO_TO_LINEAR_SRGB = new Float32Array\(\[([\s\S]*?)\]\);/
);
assert.ok(positiveToLinearSrgbMatch, 'the ProPhoto display matrix was not found');
const positiveToLinearSrgb = positiveToLinearSrgbMatch[1]
    .split(',')
    .map(value => Number.parseFloat(value.trim()));
assert.equal(positiveToLinearSrgb.length, 9);
assert.ok(positiveToLinearSrgb.every(Number.isFinite));
const shaderMatrixMatch = mainSource.match(/const mat3 STATUS_M = mat3\(([\s\S]*?)\);/);
assert.ok(shaderMatrixMatch, 'WebGL STATUS_M matrix was not found');
// A colour negative gains density where the scene is bright, so every route
// ramps the density upward from D-min. The shader must not invert the
// roll-anchored route a second time.
assert.match(mainSource, /\(density - effective_dmin\) \/ safe_range/);
assert.doesNotMatch(mainSource, /effective_dmax - density/);
assert.match(commandSource, /RollAnchoredDirectInvert/);
assert.match(commandSource, /roll_density_mapping_with_frame_base\(/);
assert.match(
    commandSource,
    /fn detect_frame_base_density\(/,
    'Roll rendering must measure the film base on each frame',
);
assert.match(
    commandSource,
    /fn detect_frame_highlight_fraction\(/,
    'Roll rendering must place the white point from the scene highlights',
);
// A pasted film base is a starting point, not a constant: one Roll can record
// a different clear-film density on either side of a scan pass, and
// subtracting another frame's figure tints that frame end to end. The paste
// therefore measures the target frame and only falls back to the copied figure
// when the frame has no analysis of its own.
assert.match(commandSource, /fn choose_pasted_film_base\(/);
assert.match(
    fs.readFileSync(path.join(__dirname, '..', 'src', 'pipeline.rs'), 'utf8'),
    /const INHERITED_FILM_BASE_SOURCE: &str = "inherited_film_base";/,
);
const measureFrameFilmBaseBody = commandSource.match(
    /fn measure_frame_film_base\(item: &FilmItem\) -> Option<FilmBaseEstimate> \{[\s\S]*?\n\}/
)?.[0] || '';
assert.ok(
    measureFrameFilmBaseBody.length > 300,
    'Film-base helper body was not found',
);
assert.match(
    measureFrameFilmBaseBody,
    /let proxy = item\.prophoto_estimate_proxy\.as_ref\(\)\?;/,
    'Film-base helper must take the target frame proxy from item.prophoto_estimate_proxy',
);
assert.match(
    measureFrameFilmBaseBody,
    /negative_unmix_analysis_eligible\([\s\S]{0,260}?state\.processing_report\.negative_unmix_matrix[\s\S]{0,200}?\.filter\(\|matrix\| is_valid_unmix_matrix\(\*matrix\)\);/,
    'Film-base helper must select and validate the target frame negative unmix matrix',
);
assert.match(
    measureFrameFilmBaseBody,
    /estimate_film_base_f32_with_unmix\(\s*proxy,\s*&item\.geom,\s*unmix\.is_some\(\),\s*smart_auto_working_basis\(&item\.file_path\) == WorkingBasis::CameraNative,\s*\)/,
    'Film-base helper must measure the raw target frame proxy inside item.geom, pass whether density unmix is active, and preserve the CameraNative channel clamp',
);
assert.doesNotMatch(
    commandSource,
    /balance_collapsed_green_shadow_floor|apply_negative_unmix_to_buffer/,
    'Density-domain unmixing must not restore the transmission-domain clone or green shadow-floor hacks',
);
assert.match(
    commandSource,
    /pub async fn apply_film_base[\s\S]{0,900}?let measured = measure_frame_film_base\(&item\)/,
    'Pasting a film base must measure the target frame',
);
const pasteHandler =
    mainSource.match(/btnPasteSettings\.addEventListener\('click',[\s\S]*?\n\}\);/)?.[0] || '';
assert.ok(pasteHandler, 'the Paste Settings handler was not found');
assert.ok(
    pasteHandler.indexOf('await updateBackendParams(targetId, nextParams);') <
        pasteHandler.indexOf("invoke('apply_film_base'"),
    'Pasted geometry and density limits must be persisted before the film base is measured',
);
assert.match(
    pasteHandler,
    /applied\?\.base_density/,
    'The preview must render the film base the backend installed',
);
assert.doesNotMatch(
    pasteHandler,
    /currentBaseDensity = copiedSettings\.extra\.base_density\.slice\(\);/,
    'The copied film base must not be rendered directly',
);
// Batch Apply and Copy Settings stay separated: the batch carries the frame's
// physical settings (Film Area, film base), while the display endpoints belong
// to Copy Settings. Each target measures its own base the next time it is
// decoded, which is why the batch never opens an image by itself.
const batchSource = fs.readFileSync(
    path.join(__dirname, '..', 'src', 'batch_settings.rs'),
    'utf8',
);
const batchCore = batchSource.split('#[cfg(test)]')[0];
assert.doesNotMatch(
    batchCore,
    /d_min|d_max/,
    'Batch Apply must not move another frame\'s display endpoints',
);
// The modal carries no module picker: the batch always applies the frame's
// Film Area and its film base together.
const htmlSource = fs.readFileSync(path.join(__dirname, '..', 'ui', 'index.html'), 'utf8');
assert.doesNotMatch(
    htmlSource,
    /batch-module-film-area|batch-module-film-base/,
    'Batch Apply must not ask which settings to apply',
);
assert.match(
    mainSource,
    /const modules = \['film_area', 'base_color'\];/,
    'Batch Apply must always send the Film Area and the film base',
);
assert.match(batchSource, /fn mark_inherited_film_base\(/);
assert.match(batchSource, /fn target_keeps_its_own_base\(/);
assert.doesNotMatch(
    batchSource,
    /estimate_film_base_f32|decode_/,
    'Batch Apply must not decode or measure anything',
);
assert.match(
    commandSource,
    /fn remeasure_inherited_film_base\(/,
    'An inherited film base must be re-measured on the frame that inherited it',
);
assert.match(commandSource, /fn inherited_film_base_measurement\(/);
// The measurement runs where the pixels arrive — an already prepared proxy, a
// freshly decoded one, and the export decode — never in the batch itself.
assert.match(
    commandSource,
    /if current_long_edge >= effective_target_long_edge[\s\S]{0,1400}?remeasure_inherited_film_base\(&mut item\)[\s\S]{0,300}?return Ok\(PreparedProxyResult/,
    'An already prepared frame must still re-measure an inherited base',
);
assert.match(
    commandSource,
    /item\.runtime_pipeline_key = Some\(final_resolution_key\);[\s\S]{0,400}?remeasure_inherited_film_base\(&mut item\)/,
    'A freshly decoded frame must re-measure an inherited base',
);
// Exporting a frame must not print another frame's film base either — but the
// measurement happens where the frame gets its pixels (import/prepare above),
// never in the export itself: batch export is read-only and renders exactly
// the persisted base and render mapping the canvas shows. The guard lives
// further down with the batch export body assertions.
// Opening a frame must never de-mask it: stored analysis state is not a user
// action, so only Auto Invert or a Paste Settings commit may show a positive.
assert.doesNotMatch(
    mainSource,
    /storedDevelopedFrame/,
    'Opening a frame must not enable inversion by itself',
);
assert.match(
    mainSource,
    /autoInvertAppliedActiveImage = developedFrame[\s\S]{0,180}?currentFilmPolarity === 'positive' \|\| currentInversionEnabled/,
    'Opening a frame must derive development from the explicit inversion/polarity state',
);
// A frame that was never inverted has no endpoints to render with. Nothing may
// turn it into a positive — the canvas or a stored render — before the user
// runs Auto Invert, which is what Batch Apply used to trigger by accident.
assert.match(appStateSource, /pub fn frame_has_display_endpoints\(/);
assert.match(
    commandSource,
    /pub async fn sync_thumbnail_buffer[\s\S]{0,700}?if !frame_is_developed\(&read_lock\(&item_arc\)\.params\)/,
    'A stored render must not be produced for a frame that was never inverted',
);
assert.match(
    commandSource,
    /pub developed: bool,/,
    'The Develop state must report whether the frame carries display endpoints',
);
assert.match(
    mainSource,
    /const developedFrame = Boolean\(state\.developed\);/,
    'Opening a frame must ask whether an inversion was committed',
);
assert.match(
    mainSource,
    /const showsRenderedPreview = hasRenderedPreview && developedFrame;/,
    'A stored render only counts for a frame that was inverted',
);
// The Roll white point is one value shared by every frame, so it has to come
// from the brightest frame of the Roll. Sampling a few frames can only
// under-estimate it, and a white point below a frame's highlights clips them.
assert.match(
    commandSource,
    /fn measure_roll_highlight_frames\(/,
    'The Roll white point must be measured frame by frame on the whole Roll',
);
assert.doesNotMatch(
    commandSource,
    /median_value\(/,
    'A sampled median cannot be the Roll white point',
);
assert.doesNotMatch(
    commandSource,
    /let sample_step = \(item_arcs\.len\(\) \/ 5\)/,
    'The Roll white point must not be sampled from five frames',
);
assert.match(
    commandSource,
    /highlight_fraction/,
    'The Roll white point must be persisted with the density anchors',
);
assert.match(
    commandSource,
    /current\.max\(fraction\)/,
    'The Roll white point must keep the brightest frame',
);
// The Master D-Min/D-Max sliders stay adjustable on the Roll Anchored route:
// the manual trim is applied on top of the sampled anchors instead of being
// locked out, and the same trim reaches the Rust renderer.
assert.match(mainSource, /currentDMinOffset = current;/);
assert.match(mainSource, /d_min_offset: currentDMinOffset/);
// The trim is a whole-frame exposure/contrast move, and a sampled Roll gives
// every channel a different span: the slider amount is scaled by each channel's
// share of the span, in the shader and in the Rust renderers alike, so the same
// raw offset cannot tint the frame green.
assert.match(mainSource, /u_dmin_trim/);
assert.match(mainSource, /endpoint_span \/ endpoint_span_luma/);
// The upload goes through the keyed helper the Detail chain reads, so the
// uniform call itself is either the plain one or `baseUniform1f`.
assert.match(mainSource, /(?:gl\.uniform1f|baseUniform1f)\(u_dmax_trim_loc, currentDMaxOffset\)/);
assert.match(commandSource, /fn trim_density_endpoints|trim_density_endpoints\(/);
assert.doesNotMatch(
    commandSource,
    /\.map\(\|value\| value \+ density_max_offset\)/,
    'The Master trim must not be a uniform raw density shift',
);
assert.doesNotMatch(
    mainSource,
    /masterDmin\.el\.disabled\s*=/,
    'The Master D-Min slider must stay adjustable after Roll sampling',
);
assert.doesNotMatch(
    mainSource,
    /masterDmax\.el\.disabled\s*=/,
    'The Master D-Max slider must stay adjustable after Roll sampling',
);
assert.match(commandSource, /params\.density\.d_min_offset/);
// There is exactly one density maths for every input class, and it carries no
// per-channel display response: the shared density window plus the working-space
// conversion is the whole mapping. A per-channel film-response curve was tried
// and removed because it changed an already-validated look.
assert.doesNotMatch(
    commandSource,
    /display_response|DisplayResponse/,
    'The unified pipeline must not carry a per-channel display response',
);
assert.doesNotMatch(
    mainSource,
    /display_response|u_display_response/,
    'The WebGL shader must not apply a per-channel display response',
);
assert.match(commandSource, /pipeline_state\.content_range = None/);
assert.match(
    mainSource,
    /pipelineHasCompleteRollAnchors\(currentPipelineState\)\s*&&\s*!showsRenderedPreview/,
    'A Roll frame stays staged until a render it can show exists',
);
assert.match(
    mainSource,
    /autoInvertAppliedActiveImage\s*=\s*true;[\s\S]*proxyHasAnalyzedBase\s*=\s*true;[\s\S]*await reloadDevelopProxy/,
    'Single-frame Auto Invert must reload the analyzed proxy before rendering',
);
const shaderMatrix = shaderMatrixMatch[1]
    .split(',')
    .map(value => Number.parseFloat(value.trim()));
assert.equal(shaderMatrix.length, 9);
const shaderCorrected = [
    shaderMatrix[0] * sampleDensity[0] + shaderMatrix[3] * sampleDensity[1] + shaderMatrix[6] * sampleDensity[2],
    shaderMatrix[1] * sampleDensity[0] + shaderMatrix[4] * sampleDensity[1] + shaderMatrix[7] * sampleDensity[2],
    shaderMatrix[2] * sampleDensity[0] + shaderMatrix[5] * sampleDensity[1] + shaderMatrix[8] * sampleDensity[2],
];
shaderCorrected.forEach((value, channel) => assertClose(corrected[channel], value));

const greenExposure = 0.035;
const offsets = getNeutralExposureOffsets(sampleDensity, greenExposure);
assertClose(corrected[0] + offsets[0], corrected[1] + offsets[1]);
assertClose(corrected[2] + offsets[2], corrected[1] + offsets[1]);

function valueRange(values) {
    return Math.max(...values) - Math.min(...values);
}

function densityLuma(rgb) {
    return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

function multiplyColumnMajorMatrix3(matrix, vector) {
    return [
        matrix[0] * vector[0] + matrix[3] * vector[1] + matrix[6] * vector[2],
        matrix[1] * vector[0] + matrix[4] * vector[1] + matrix[7] * vector[2],
        matrix[2] * vector[0] + matrix[5] * vector[1] + matrix[8] * vector[2],
    ];
}

function negativeNormalized(transmission, config, exposureOffsets) {
    const baseDensity = config.baseDensity || [0, 0, 0];
    let density = transmission.map((sample, channel) =>
        -Math.log10(Math.max(sample, 1e-6)) - (Number(baseDensity[channel]) || 0)
    );
    if (!config.isLegacy && config.negativeUnmix) {
        density = multiplyColumnMajorMatrix3(config.negativeUnmix, density);
    }
    if (config.isLegacy) {
        const masterExposure = Number(config.masterExposure) || 0;
        density = applyStatusMToPrintingDensity(density).map(value => value + masterExposure);
    }
    let normalized = density.map((value, channel) =>
        (value + exposureOffsets[channel] - config.dMin[channel])
        / (config.dMax[channel] - config.dMin[channel])
    );
    if (!config.isLegacy && config.unmixMidtoneGamma) {
        normalized = normalized.map((value, channel) => value <= 0
            ? 0
            : Math.pow(Math.max(value, 1e-7), config.unmixMidtoneGamma[channel])
        );
    }
    return normalized;
}

function transmissionForNegativeNormalized(normalized, config) {
    return normalized.map((value, channel) => Math.pow(
        10,
        -(config.baseDensity[channel]
            + config.dMin[channel]
            + value * (config.dMax[channel] - config.dMin[channel]))
    ));
}

function positiveForwardOutput(transmission, config, exposureOffsets) {
    const inputDensity = transmission.map(
        sample => -Math.log10(Math.max(sample, 1e-6))
    );
    const span = [0, 1, 2].map(channel =>
        Math.max(config.dMax[channel] - config.dMin[channel], 1e-4)
    );
    const highlight = [0, 1, 2].map(channel => Math.max(
        (config.dMax[channel] - inputDensity[channel]) / span[channel],
        0
    ));
    const baseOutputDensity = [0, 1, 2].map(
        channel => (1 - highlight[channel]) * 3.0
    );
    const outputDensity = baseOutputDensity.map((value, channel) => Math.max(
        -1.2,
        Math.min(4.5, value - exposureOffsets[channel])
    ));
    let output = outputDensity.map(value => Math.pow(10, -value));
    if (config.positiveToDisplay) {
        output = multiplyColumnMajorMatrix3(config.positiveToDisplay, output);
    }
    if (config.positivePreprocess?.enabled) {
        const floor = [0, 1, 2].map(channel => Math.min(
            0.035,
            Math.max(0, Number(config.positivePreprocess.black_floor?.[channel]) || 0)
        ));
        const gain = [0, 1, 2].map(channel => {
            const raw = Number(config.positivePreprocess.wb_gain?.[channel]);
            return Number.isFinite(raw) ? Math.min(1.22, Math.max(0.82, raw)) : 1;
        });
        output = output.map((value, channel) =>
            Math.max(value - floor[channel], 0)
            / Math.max(1 - floor[channel], 0.5)
            * gain[channel]
        );
    }
    return output;
}

const rolloffProPhotoSource = mainSource.match(
    /vec3 rolloffProPhotoDisplay\(vec3 rgb\) \{[\s\S]*?\n    \}/
)?.[0] || '';
assert.ok(rolloffProPhotoSource, 'WebGL rolloffProPhotoDisplay was not found');
assert.match(rolloffProPhotoSource, /rolloffHighlights\(rgb, 0\.88, 1\.0\);/);
assert.match(
    mainSource,
    /bool proPhotoNegativeDisplay = modernPipeline && u_film_polarity == 0 && u_mode == 0 && !cameraNativeDisplay;/,
    'ProPhoto rolloff must stay limited to modern colour negative display output'
);
assert.match(
    mainSource,
    /display_linear = cameraNativeDisplay[\s\S]{0,220}?rolloffProPhotoDisplay\(work\)/,
    'The modern ProPhoto negative display branch must use the same-source rolloff'
);
assert.match(
    mainSource,
    /rolloffHighlights\(work, 0\.85, 0\.990\)/,
    'Camera-native display rolloff must remain unchanged'
);

const modernNegativeCases = [
    {
        name: 'normal asymmetric endpoints',
        dMin: [0.02, 0.05, 0.08],
        dMax: [1.22, 1.54, 1.95],
        baseDensity: [0.08, 0.12, 0.18],
    },
    {
        name: 'Lucky abnormal endpoints',
        dMin: [0.04, 0.03, 0.05],
        dMax: [0.691, 0.375, 0.495],
        baseDensity: [0.12, 0.08, 0.15],
    },
];
for (const config of modernNegativeCases) {
    const neutralNormalized = [0.45, 0.45, 0.45];
    const neutralTransmission = transmissionForNegativeNormalized(
        neutralNormalized,
        config
    );
    const neutralOffsets = solveWhiteBalanceExposureOffsets({
        transmission: neutralTransmission,
        baseDensity: config.baseDensity,
        dMin: config.dMin,
        dMax: config.dMax,
    });
    assert.ok(Array.isArray(neutralOffsets), `${config.name}: neutral solve failed`);
    neutralOffsets.forEach((value, channel) => assertClose(
        value,
        0,
        1e-12,
        `${config.name}: neutral channel ${channel} drifted by ${value}`
    ));

    for (const biased of [
        { label: 'warm', normalized: [0.30, 0.62, 0.50] },
        { label: 'green', normalized: [0.60, 0.30, 0.58] },
    ]) {
        const transmission = transmissionForNegativeNormalized(
            biased.normalized,
            config
        );
        const solved = solveWhiteBalanceExposureOffsets({
            transmission,
            baseDensity: config.baseDensity,
            dMin: config.dMin,
            dMax: config.dMax,
        });
        assert.ok(Array.isArray(solved), `${config.name} ${biased.label}: solve failed`);
        const rendered = negativeNormalized(transmission, config, solved);
        assert.ok(
            valueRange(rendered) < 1e-6,
            `${config.name} ${biased.label}: normalized channels stayed split: ${rendered}`
        );
        assertClose(
            densityLuma(rendered),
            densityLuma(biased.normalized),
            1e-9,
            `${config.name} ${biased.label}: neutral solve changed density luma`
        );
    }

    const largeBias = config.dMax[0] > 1
        ? [0.20, 0.75, 0.70]
        : [0.00, 1.05, 1.00];
    const largeTransmission = transmissionForNegativeNormalized(largeBias, config);
    const largeOffsets = solveWhiteBalanceExposureOffsets({
        transmission: largeTransmission,
        baseDensity: config.baseDensity,
        dMin: config.dMin,
        dMax: config.dMax,
        maxOffset: 0.5,
    });
    assert.ok(Array.isArray(largeOffsets), `${config.name}: large-bias solve failed`);
    assert.ok(largeOffsets.every(value => Number.isFinite(value) && Math.abs(value) <= 0.5 + 1e-12));
    assertClose(
        Math.max(...largeOffsets.map(Math.abs)),
        0.5,
        1e-9,
        `${config.name}: large bias must engage the feasible-offset boundary`
    );
    const largeRendered = negativeNormalized(largeTransmission, config, largeOffsets);
    assert.ok(
        valueRange(largeRendered) < 1e-6,
        `${config.name}: feasible interval shift must preserve neutrality: ${largeRendered}`
    );
    assert.ok(
        Math.abs(densityLuma(largeRendered) - densityLuma(largeBias)) > 1e-4,
        `${config.name}: large bias should shift to the nearest feasible neutral target`
    );
}

const legacyNegativeConfig = {
    dMin: [0.03, 0.05, 0.02],
    dMax: [1.30, 1.45, 1.70],
    baseDensity: [0.10, 0.08, 0.12],
    isLegacy: true,
    masterExposure: 0.12,
};
const legacyTransmission = [0.45, 0.32, 0.24];
const legacyOffsets = solveWhiteBalanceExposureOffsets({
    transmission: legacyTransmission,
    baseDensity: legacyNegativeConfig.baseDensity,
    dMin: legacyNegativeConfig.dMin,
    dMax: legacyNegativeConfig.dMax,
    isLegacy: true,
    masterExposure: legacyNegativeConfig.masterExposure,
});
assert.ok(Array.isArray(legacyOffsets), 'legacy negative solve failed');
const legacyRendered = negativeNormalized(
    legacyTransmission,
    legacyNegativeConfig,
    legacyOffsets
);
assert.ok(
    valueRange(legacyRendered) < 1e-6,
    `legacy negative stayed split after STATUS_M and master exposure: ${legacyRendered}`
);
const legacyWithoutMaster = solveWhiteBalanceExposureOffsets({
    transmission: legacyTransmission,
    baseDensity: legacyNegativeConfig.baseDensity,
    dMin: legacyNegativeConfig.dMin,
    dMax: legacyNegativeConfig.dMax,
    isLegacy: true,
    masterExposure: 0,
});
const legacyRenderedWithoutMasterInSolver = negativeNormalized(
    legacyTransmission,
    legacyNegativeConfig,
    legacyWithoutMaster
);
assert.ok(
    valueRange(legacyRenderedWithoutMasterInSolver) > 1e-4,
    'legacy solve must include the master exposure carried in shader density'
);
const legacyWithoutStatusM = negativeNormalized(
    legacyTransmission,
    { ...legacyNegativeConfig, isLegacy: false },
    legacyOffsets
);
assert.ok(
    valueRange(legacyWithoutStatusM) > 1e-4,
    'legacy test must distinguish STATUS_M from the modern negative path'
);

const positivePlainConfig = {
    dMin: [0.05, 0.08, 0.12],
    dMax: [2.80, 3.00, 3.20],
};
const positivePlainTransmission = [0.35, 0.28, 0.22];
const positivePlainOffsets = solveWhiteBalanceExposureOffsets({
    transmission: positivePlainTransmission,
    dMin: positivePlainConfig.dMin,
    dMax: positivePlainConfig.dMax,
    isPositive: true,
});
assert.ok(Array.isArray(positivePlainOffsets), 'plain positive solve failed');
const positivePlainOutput = positiveForwardOutput(
    positivePlainTransmission,
    positivePlainConfig,
    positivePlainOffsets
);
assert.ok(
    positivePlainOutput.every(value => Number.isFinite(value) && value > 0)
    && valueRange(positivePlainOutput) < 1e-6,
    `plain positive output was not neutral: ${positivePlainOutput}`
);

const positivePreprocess = {
    enabled: true,
    black_floor: [0.004, 0.008, 0.018],
    wb_gain: [1.08, 1.00, 0.92],
};
const positivePreprocessConfig = {
    ...positivePlainConfig,
    positivePreprocess,
    positiveToDisplay: positiveToLinearSrgb,
};
const positivePreprocessTransmission = [0.32, 0.25, 0.18];
const positivePreprocessOffsets = solveWhiteBalanceExposureOffsets({
    transmission: positivePreprocessTransmission,
    dMin: positivePreprocessConfig.dMin,
    dMax: positivePreprocessConfig.dMax,
    isPositive: true,
    positivePreprocess,
    positiveToDisplay: positiveToLinearSrgb,
});
assert.ok(Array.isArray(positivePreprocessOffsets), 'preprocessed positive solve failed');
const positivePreprocessOutput = positiveForwardOutput(
    positivePreprocessTransmission,
    positivePreprocessConfig,
    positivePreprocessOffsets
);
assert.ok(
    positivePreprocessOutput.every(value => Number.isFinite(value) && value > 0)
    && valueRange(positivePreprocessOutput) < 1e-6,
    `preprocessed positive output was not neutral: ${positivePreprocessOutput}`
);
assert.ok(
    positivePreprocessOffsets.every(value => Math.abs(value) < 0.5 - 1e-9),
    'preprocessed positive fixture should solve without saturating the exposure limit'
);

const positiveBoundaryConfig = {
    dMin: [0.10, 0.18, 0.10],
    dMax: [1.32, 2.73, 1.27],
    positivePreprocess: {
        enabled: true,
        black_floor: [0.0, 0.01, 0.01],
        wb_gain: [0.90, 1.14, 1.14],
    },
    positiveToDisplay: positiveToLinearSrgb,
};
const positiveBoundaryTransmission = [0.36, 0.82, 0.75];
const positiveBoundaryOffsets = solveWhiteBalanceExposureOffsets({
    transmission: positiveBoundaryTransmission,
    dMin: positiveBoundaryConfig.dMin,
    dMax: positiveBoundaryConfig.dMax,
    isPositive: true,
    positivePreprocess: positiveBoundaryConfig.positivePreprocess,
    positiveToDisplay: positiveBoundaryConfig.positiveToDisplay,
    maxOffset: 0.5,
});
assert.ok(Array.isArray(positiveBoundaryOffsets), 'boundary-constrained positive solve failed');
assert.ok(
    positiveBoundaryOffsets.every(value => Number.isFinite(value) && Math.abs(value) <= 0.5 + 1e-12),
    `preprocessed positive offsets must stay inside the slider range: ${positiveBoundaryOffsets}`
);
assert.ok(
    Math.max(...positiveBoundaryOffsets.map(value => Math.abs(value))) >= 0.5 - 1e-9,
    'the boundary fixture must exercise a saturated exposure channel'
);
const positiveBoundaryOutput = positiveForwardOutput(
    positiveBoundaryTransmission,
    positiveBoundaryConfig,
    positiveBoundaryOffsets
);
assert.ok(
    positiveBoundaryOutput.every(value => Number.isFinite(value) && value > 0)
    && valueRange(positiveBoundaryOutput) < 1e-6,
    `boundary-constrained preprocessing must choose a feasible neutral target: ${positiveBoundaryOutput}`
);

assert.equal(solveWhiteBalanceExposureOffsets(), null);
assert.equal(solveWhiteBalanceExposureOffsets({}), null);
assert.equal(solveWhiteBalanceExposureOffsets({
    transmission: [0.2, 0.3],
    dMin: [0, 0, 0],
    dMax: [1, 1, 1],
}), null);
assert.equal(solveWhiteBalanceExposureOffsets({
    transmission: [0.2, Number.NaN, 0.4],
    dMin: [0, 0, 0],
    dMax: [1, 1, 1],
}), null);
assert.equal(solveWhiteBalanceExposureOffsets({
    transmission: [0.2, 0.3, 0.4],
    dMin: [0, 0, Number.POSITIVE_INFINITY],
    dMax: [1, 1, 1],
}), null);
assert.equal(solveWhiteBalanceExposureOffsets({
    transmission: [0.2, 0.3, 0.4],
    dMin: [0, 0, 0],
    dMax: [1, 1, 1],
    maxOffset: 0,
}), null);
assert.equal(solveWhiteBalanceExposureOffsets({
    transmission: [0.2, 0.3, 0.4],
    dMin: [0.1, 0.1, 0.1],
    dMax: [1, 0.1000001, 2],
}), null, 'a collapsed negative channel span must fail safely');

const wbHandler = mainSource.match(
    /function handlePreviewCanvasClick\(e\) \{[\s\S]*?\n\}/
)?.[0] || '';
assert.ok(wbHandler.length > 500, 'the white-balance click handler was not found');
assert.match(
    wbHandler,
    /solveWhiteBalanceExposureOffsets\(\{/
);
assert.match(
    wbHandler,
    /toTransmission\(proxyPixels\[idx\]\)/
);
assert.match(
    wbHandler,
    /sumR \+= toTransmission\(proxyPixels\[idx\]\);/
);
assert.match(wbHandler, /proxyPixels\[idx \+ 3\] \/ 65535\.0/);
assert.match(wbHandler, /aNorm < 0\.5/);
assert.match(wbHandler, /baseDensity: currentBaseDensity/);
assert.match(wbHandler, /dMin: effectiveDMin/);
assert.match(wbHandler, /dMax: effectiveDMax/);
assert.match(wbHandler, /isPositive: currentFilmPolarity === 'positive'/);
assert.match(wbHandler, /positivePreprocess:/);
assert.match(wbHandler, /positiveToDisplay:/);
assert.match(wbHandler, /maxOffset: CHANNEL_CONTROL_SCALE/);
assert.match(wbHandler, /sliders\.expr\.el\.value =/);
assert.match(wbHandler, /sliders\.expg\.el\.value =/);
assert.match(wbHandler, /sliders\.expb\.el\.value =/);
assert.match(wbHandler, /sliders\.expr\.val\.textContent/);
assert.match(wbHandler, /sliders\.expg\.val\.textContent/);
assert.match(wbHandler, /sliders\.expb\.val\.textContent/);
assert.match(wbHandler, /updateSliderTrack\(sliders\.expr\.el\)/);
assert.match(wbHandler, /updateSliderTrack\(sliders\.expg\.el\)/);
assert.match(wbHandler, /updateSliderTrack\(sliders\.expb\.el\)/);
assert.match(wbHandler, /histogramReadbackReady = false;/);
assert.match(wbHandler, /setEyedropperActive\(false\)/);
assert.match(
    wbHandler,
    /updateBackendParams\(sampledId, paramsSnapshot, generation\)[\s\S]{0,260}?requestThumbnailSync\(\)/,
    'the white-balance update must persist and then synchronize the thumbnail'
);
assert.match(
    wbHandler,
    /Failed to save white balance[\s\S]{0,180}?showToast\(/,
    'the white-balance update must surface persistence failures'
);
assert.match(
    wbHandler,
    /updateBackendParams\(sampledId, paramsSnapshot, generation\)[\s\S]{0,260}?if \(sampledId === activeId && generation === developOperationRevision\) \{[\s\S]{0,180}?requestThumbnailSync\(\);[\s\S]{0,120}?showToast\("White Balance updated\.", "success"\);/,
    'the white-balance success toast must wait for the current-generation save to succeed'
);

const eyedropperBody = mainSource.match(
    /function setEyedropperActive\(active\) \{[\s\S]*?\n\}/
)?.[0] || '';
assert.ok(eyedropperBody, 'setEyedropperActive body was not found');
assert.match(eyedropperBody, /classList\.toggle\('is-active', isEyedropperActive\)/);
assert.match(eyedropperBody, /setAttribute\('aria-pressed', String\(isEyedropperActive\)\)/);
assert.match(eyedropperBody, /if \(isDustMode\) setDustMode\(false\);/);
assert.match(eyedropperBody, /if \(isPerspectiveMode\) setPerspectiveMode\(false\);/);
assert.match(eyedropperBody, /if \(isCalibrationMode\) exitCalibrationMode\(\);/);
const eyedropperBranch = eyedropperBody.indexOf('if (isEyedropperActive) {');
const cropExit = eyedropperBody.indexOf('if (isCropMode) setCropMode(false);', eyedropperBranch);
assert.ok(
    eyedropperBranch >= 0 && cropExit > eyedropperBranch && cropExit - eyedropperBranch < 180,
    'the eyedropper must exit Crop immediately after leaving sprocket picking'
);
assert.match(
    mainSource,
    /if \(isEyedropperActive\) \{[\s\S]{0,180}?if \(isCropMode\) setCropMode\(false\);/,
    'the eyedropper must exit Crop so the overlay cannot swallow the click'
);

const availabilityBody = mainSource.match(
    /function updateWbEyedropperAvailability\(\) \{[\s\S]*?\n\}/
)?.[0] || '';
assert.ok(availabilityBody, 'updateWbEyedropperAvailability body was not found');
assert.match(availabilityBody, /!activeId/);
assert.match(availabilityBody, /currentFilmMode === 'BW'/);
assert.match(
    availabilityBody,
    /currentFilmPolarity !== 'positive'[\s\S]{0,120}?currentInversionEnabled && proxyHasAnalyzedBase/
);
assert.match(availabilityBody, /setEyedropperActive\(false\)/);
for (const [label, pattern] of [
    ['enableUI', /function enableUI\(\) \{[\s\S]*?\n\}/],
    ['disableUI', /function disableUI\(\) \{[\s\S]*?\n\}/],
    ['setMode', /function setMode\(mode\) \{[\s\S]*?\n\}/],
    ['updatePolarityUI', /function updatePolarityUI\(\) \{[\s\S]*?\n\}/],
]) {
    const body = mainSource.match(pattern)?.[0] || '';
    assert.match(
        body,
        /updateWbEyedropperAvailability\(\);/,
        `${label} must refresh white-balance eyedropper availability`
    );
}
assert.match(
    mainSource,
    /document\.addEventListener\('keydown', event => \{[\s\S]{0,160}?event\.key === 'Escape'[\s\S]{0,100}?isEyedropperActive[\s\S]{0,100}?setEyedropperActive\(false\)/,
    'Escape must cancel the white-balance eyedropper'
);

// A Roll batch owns its own token: looking at another frame while it runs must
// leave the work alone, and only the progress card's cancel button or a newer
// batch may stop it.
const selectImageStart = mainSource.indexOf('async function selectImage(');
const selectImageTail = mainSource.slice(selectImageStart + 10);
const selectImageBody = mainSource.slice(
    selectImageStart,
    selectImageStart + 10 + selectImageTail.search(/\n(?:async )?function /)
);
assert.ok(selectImageBody.length > 200, 'selectImage body was not found');
assert.doesNotMatch(
    selectImageBody,
    /cancel_auto_invert_roll/,
    'Selecting a frame must not cancel the Roll batch',
);
assert.match(mainSource, /let autoInvertRollRevision = 0;/);
assert.match(mainSource, /batchToken !== autoInvertRollRevision\) break;/);
assert.match(
    mainSource,
    /invoke\('calibrate_roll_highlight_fraction'[\s\S]*?for \(const frame of frameItems\)/,
    'The Roll white point must be measured before the frames are rendered',
);
assert.match(
    mainSource,
    /async function syncActiveFrameAfterRollInvert\(rollId\)[\s\S]{0,1800}?updateUIFromParams\(activeState\.params, current_geom\)[\s\S]{0,1200}?reloadDevelopProxy\(current_geom/,
    'The active frame must refresh its parameters and proxy after a Roll invert',
);
const rollThumbnailRefreshBody = mainSource.slice(
    mainSource.indexOf('async function refreshRollFilmstripThumbnails('),
    mainSource.indexOf("listen('auto_invert_roll_progress'")
);
assert.ok(
    rollThumbnailRefreshBody.length > 200,
    'The Roll thumbnail refresh body was not found'
);
assert.doesNotMatch(
    rollThumbnailRefreshBody,
    /previewCanvas\.style\.display|showThumbnailPlaceholder\(/,
    'A background thumbnail refresh must never take over the Develop canvas'
);
assert.match(
    mainSource,
    /if \(viewName === 'develop'\) \{[\s\S]{0,700}?revealPreviewCanvasIfReady\(activeId, currentImageRequestToken\)/,
    'Returning to Develop must restore a ready WebGL canvas'
);

// The Master trim is scaled per channel, so a neutral frame stays neutral even
// though a sampled Roll measures a different span in every channel. The plain
// uniform shift the sliders used to apply splits the channels instead.
const rollLow = [0.02, -0.01, -0.05];
const rollHigh = [1.22, 1.54, 1.95];
const trimmedRoll = trimDensityEndpoints(rollLow, rollHigh, -0.03, 0.09);
const normalizedRoll = [0, 1, 2].map(channel => {
    const span = rollHigh[channel] - rollLow[channel];
    const density = rollLow[channel] + 0.5 * span;
    return (density - trimmedRoll.dMin[channel]) / (trimmedRoll.dMax[channel] - trimmedRoll.dMin[channel]);
});
assert.ok(
    Math.max(...normalizedRoll) - Math.min(...normalizedRoll) < 1e-9,
    `the Master trim split a neutral frame: ${normalizedRoll}`,
);
const shiftedRoll = [0, 1, 2].map(channel => {
    const span = rollHigh[channel] - rollLow[channel];
    const density = rollLow[channel] + 0.5 * span;
    return (density - (rollLow[channel] - 0.03)) / ((rollHigh[channel] + 0.09) - (rollLow[channel] - 0.03));
});
assert.ok(
    Math.max(...shiftedRoll) - Math.min(...shiftedRoll) > 1e-3,
    'a uniform raw density shift must split the channels',
);

// The Film Area selection changes analysis only: inside and outside the quad
// render identically. The rebate whitening that made "select the whole frame
// and the picture disappears" was removed on purpose, and only the sprocket
// tool may whiten pixels (by its own colour-similarity mask).
assert.doesNotMatch(
    commandSource,
    /film_area_confirmed/,
    'the export renderer must not whiten pixels outside the Film Area quad',
);
assert.doesNotMatch(
    mainSource,
    /if \(sprocket_configured \|\| has_visible_border\)/,
    'the WebGL shader must not whiten outside the Film Area without a sprocket sample',
);
// Batch export is read-only and renders the persisted base and render mapping
// exactly as the canvas shows them. Re-measuring the film on the full
// resolution decode drifted the window away from the preview and wrote the
// new base back to the database. The one exception is an inherited placeholder:
// it is measured at the canvas proxy scale for this render only, never at full
// resolution and never written back.
const batchExportBody =
    commandSource.match(/pub async fn batch_export_images\([\s\S]*?\n\}\n/)?.[0] || '';
assert.ok(batchExportBody.length > 200, 'batch_export_images body was not found');
assert.doesNotMatch(
    batchExportBody,
    /inherited_film_base_measurement|detect_frame_base_density|detect_frame_highlight_fraction|roll_density_mapping_with_frame_base|persist_base_and_pipeline/,
    'batch export must render the persisted state, not re-measure the film',
);
const inheritedExportBody =
    commandSource.match(/fn inherited_export_render_state\([\s\S]*?\n\}\n/)?.[0] || '';
assert.ok(inheritedExportBody.length > 200, 'the inherited export-base fallback was not found');
assert.match(
    inheritedExportBody,
    /decode_modern_input\(\s*&snapshot\.file_path,\s*DecodeMode::DevelopProxy,/,
    'an inherited base must be measured from a proxy decode',
);
assert.match(
    inheritedExportBody,
    /target_long_edge = PROXY_LONG_EDGE as u32/,
    'the inherited base measurement must use the canvas proxy scale',
);
assert.match(
    inheritedExportBody,
    /inherited_film_base_render_mapping/,
    'the inherited export must rebuild the same Roll mapping as the first open',
);
assert.doesNotMatch(
    inheritedExportBody,
    /persist_base|persist_base_and_pipeline/,
    'the export-time inherited base measurement must not be written back',
);

// The Auto Invert analysis returns the base it persisted so the canvas can
// commit it immediately. Without this the canvas keeps the previous proxy
// header's base while the stored state moves on, and the post-invert look
// silently differs from any later reopen (the washed-reopen report).
assert.match(
    commandSource,
    /pub struct AutoColorLimits[\s\S]{0,400}?pub base_density: \[f32; 3\]/,
    'AutoColorLimits must report the base the analysis used',
);
const doAutoColorBody =
    mainSource.match(/async function doAutoColor\([\s\S]*?\n\}\n/)?.[0] || '';
assert.ok(doAutoColorBody.length > 200, 'doAutoColor body was not found');
assert.match(
    doAutoColorBody,
    /currentBaseDensity = limits\.base_density\.slice\(0, 3\)/,
    'Auto Invert must commit the analysed base to the canvas immediately',
);
// Frame-scoped render state may not leak across frames: switching images
// resets the invert flag and the base until the new proxy header commits.
const selectImageReset =
    mainSource.match(/proxyPixels = null;[\s\S]{0,300}?readyProxyIds\.delete\(id\);[\s\S]{0,800}?updateUIFromParams/)?.[0] || '';
assert.ok(selectImageReset.length > 100, 'the selectImage reset block was not found');
assert.match(
    selectImageReset,
    /proxyHasAnalyzedBase = false;/,
    'switching frames must reset the invert flag',
);
assert.match(
    selectImageReset,
    /currentBaseDensity = \[0, 0, 0\];/,
    'switching frames must reset the render base',
);

// The staging negative is composited straight onto the page whenever the
// Detail stage is idle. Its alpha must therefore be 1: an alpha-0 staging
// frame turns the whole canvas transparent and the loaded proxy visually
// disappears behind the page background ("open a frame, 1-2 s later the
// picture is gone; Auto Invert brings it back").
const stagingBranch =
    mainSource.match(/if \(u_invert_enabled == 0\) \{[\s\S]*?return;\n        \}/)?.[0] || '';
assert.ok(stagingBranch.length > 200, 'the shader staging branch was not found');
assert.match(
    stagingBranch,
    /outColor = vec4\(linearSrgbToDisplay\(pow\(staged[\s\S]{0,80}?1\.0\);/,
    'the staging frame must render opaque: a transparent staging frame blanks the canvas',
);
// Defensive depth: the canvas element itself carries a dark background so no
// future transparent frame can ever read as a blank white page.
assert.match(
    mainSource,
    /previewCanvas\.style\.backgroundColor = '#050506';/,
    'the preview canvas must pin a dark background behind the alpha-capable context',
);

// v1.3 Phase 3: proxy metadata for SourceNative display, optical-density
// negative unmixing and bounded midtone H-D gamma, plus the matching WebGL
// and eyedropper guards.
assert.match(
    mainSource,
    /const IDENTITY_VEC3 = new Float32Array\(\[1, 1, 1\]\);/,
    'the identity gamma vector must be available for proxy defaults and resets',
);
assert.match(
    mainSource,
    /const IDENTITY_MAT3 = new Float32Array\(\[1, 0, 0, 0, 1, 0, 0, 0, 1\]\);/,
    'the identity 3x3 matrix must be available for proxy defaults and resets',
);
assert.match(mainSource, /let currentNegativeUnmix = IDENTITY_MAT3;/);
assert.match(mainSource, /let currentHasNegativeUnmix = false;/);
assert.match(mainSource, /let currentUnmixMidtoneGamma = IDENTITY_VEC3;/);
assert.match(mainSource, /let u_negative_unmix_loc;/);
assert.match(mainSource, /let u_has_negative_unmix_loc;/);
assert.match(mainSource, /let u_unmix_midtone_gamma_loc;/);
const syncNegativeUnmixFunction = mainSource.match(
    /function syncNegativeUnmixFromReport\(reportOrState\) \{[\s\S]*?\n\}/
)?.[0] || '';
assert.ok(
    syncNegativeUnmixFunction.length > 200,
    'the negative unmix report synchronizer was not found',
);
assert.match(
    syncNegativeUnmixFunction,
    /const report = reportOrState\?\.processing_report \?\? reportOrState;/,
    'Auto Invert must accept either a PipelineState wrapper or a processing report',
);
assert.match(
    doAutoColorBody,
    /if \(limits\.pipeline_state\) \{\s*syncNegativeUnmixFromReport\(limits\.pipeline_state\.processing_report\);/,
    'doAutoColor must synchronize the reported unmix metadata before rendering',
);
assert.doesNotMatch(
    doAutoColorBody,
    /syncNegativeUnmixFromReport\(limits\.pipeline_state\);/,
    'doAutoColor must pass the processing report, not the outer PipelineState',
);
const runNegativeUnmixReportSync = new Function('reportOrState', `
    const IDENTITY_MAT3 = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
    const IDENTITY_VEC3 = new Float32Array([1, 1, 1]);
    let currentNegativeUnmix = IDENTITY_MAT3;
    let currentHasNegativeUnmix = false;
    let currentUnmixMidtoneGamma = IDENTITY_VEC3;
    ${syncNegativeUnmixFunction}
    syncNegativeUnmixFromReport(reportOrState);
    return {
        matrix: Array.from(currentNegativeUnmix),
        hasUnmix: currentHasNegativeUnmix,
        gamma: Array.from(currentUnmixMidtoneGamma),
    };
`);
const syncedFromPipelineState = runNegativeUnmixReportSync({
    processing_report: {
        negative_unmix_matrix: [1, 0, 0, 0.16, 1, 0, 0.22, 0, 1],
        negative_unmix_gamma: [0.95, 1.28, 0.72],
    },
});
assert.equal(
    syncedFromPipelineState.hasUnmix,
    true,
    'a real PipelineState-shaped response must keep density unmix active',
);
[1, 0.16, 0.22, 0, 1, 0, 0, 0, 1].forEach((expected, index) => assertClose(
    syncedFromPipelineState.matrix[index],
    expected,
    1e-6,
    `the reported row-major density matrix must be transposed for WebGL at ${index}`,
));
[0.95, 1.28, 0.72].forEach((expected, index) => assertClose(
    syncedFromPipelineState.gamma[index],
    expected,
    1e-6,
    `the reported midtone gamma must synchronize with the density matrix at ${index}`,
));
const clearedFromEmptyReport = runNegativeUnmixReportSync({
    processing_report: {
        negative_unmix_matrix: null,
        negative_unmix_gamma: [0.95, 1.28, 0.72],
    },
});
assert.equal(clearedFromEmptyReport.hasUnmix, false);
assert.deepEqual(clearedFromEmptyReport.matrix, [1, 0, 0, 0, 1, 0, 0, 0, 1]);
assert.deepEqual(clearedFromEmptyReport.gamma, [1, 1, 1]);

const proxyHeaderParse = mainSource.match(
    /let headerLength = dataView\.byteLength >= 28 \? 28 : 24;[\s\S]*?const pixels = new Uint16Array\(arrayBuffer, byteOffset \+ headerLength, width \* height \* 4\);/
)?.[0] || '';
assert.ok(proxyHeaderParse.length > 500, 'the proxy header parser was not found');
assert.match(proxyHeaderParse, /let negativeUnmix = IDENTITY_MAT3;/);
assert.match(proxyHeaderParse, /let hasNegativeUnmix = false;/);
assert.match(proxyHeaderParse, /let unmixMidtoneGamma = IDENTITY_VEC3;/);
assert.match(
    proxyHeaderParse,
    /if \(\(flags & 8\) !== 0 && dataView\.byteLength >= headerLength \+ 36\) \{/
);
assert.match(
    proxyHeaderParse,
    /\} else if \(\(flags & 16\) !== 0 && dataView\.byteLength >= headerLength \+ 36\) \{/
);
assert.match(
    proxyHeaderParse,
    /if \(\(flags & 32\) !== 0 && dataView\.byteLength >= headerLength \+ 36\) \{/
);
assert.match(
    proxyHeaderParse,
    /if \(\(flags & 64\) !== 0 && dataView\.byteLength >= headerLength \+ 12\) \{/
);
assert.ok(
    proxyHeaderParse.indexOf('(flags & 32)') < proxyHeaderParse.indexOf('(flags & 64)'),
    'flag 64 must be read after the optional density unmix matrix',
);
assert.equal(
    (proxyHeaderParse.match(/headerLength \+= 36;/g) || []).length,
    3,
    'each optional proxy matrix header must append exactly 36 bytes',
);
assert.match(
    proxyHeaderParse,
    /headerLength \+= 12;/,
    'flag 64 must append exactly 12 bytes',
);
const sourceNativeHeaderBranch = proxyHeaderParse.match(
    /else if \(\(flags & 16\) !== 0[\s\S]*?(?=\n        \}\n        if \(\(flags & 32\))/
)?.[0] || '';
assert.ok(
    sourceNativeHeaderBranch.length > 100,
    'the SourceNative proxy header branch was not found',
);
assert.match(
    sourceNativeHeaderBranch,
    /if \(rowMajor\.every\(Number\.isFinite\)\) \{\s*positiveToDisplay = new Float32Array\(\[/,
    'flag 16 must accept any finite display matrix, including Identity',
);
assert.doesNotMatch(
    sourceNativeHeaderBranch,
    /determinant|Math\.abs/,
    'flag 16 must not reject the Identity SourceNative matrix',
);
assert.match(sourceNativeHeaderBranch, /cameraNativeDisplay = false;/);
assert.match(sourceNativeHeaderBranch, /headerLength \+= 36;/);
const negativeUnmixHeaderBranch = proxyHeaderParse.match(
    /if \(\(flags & 32\) !== 0[\s\S]*?headerLength \+= 36;/
)?.[0] || '';
assert.ok(
    negativeUnmixHeaderBranch.length > 100,
    'the negative unmix proxy header branch was not found',
);
assert.match(
    negativeUnmixHeaderBranch,
    /dataView\.getFloat32\(headerLength \+ index \* 4, true\)/,
    'flag 32 must be read after the optional display matrix',
);
assert.match(
    negativeUnmixHeaderBranch,
    /rowMajor\[0\], rowMajor\[3\], rowMajor\[6\],\s*rowMajor\[1\], rowMajor\[4\], rowMajor\[7\],\s*rowMajor\[2\], rowMajor\[5\], rowMajor\[8\]/,
    'flag 32 must transpose the row-major matrix for uniformMatrix3fv',
);
assert.match(negativeUnmixHeaderBranch, /hasNegativeUnmix = true;/);
assert.match(negativeUnmixHeaderBranch, /headerLength \+= 36;/);
const midtoneGammaHeaderBranch = proxyHeaderParse.match(
    /if \(\(flags & 64\) !== 0[\s\S]*?headerLength \+= 12;/
)?.[0] || '';
assert.ok(
    midtoneGammaHeaderBranch.length > 100,
    'the midtone gamma proxy header branch was not found',
);
assert.match(midtoneGammaHeaderBranch, /dataView\.getFloat32\(headerLength \+ index \* 4, true\)/);
assert.match(
    midtoneGammaHeaderBranch,
    /gammaValues\.every\(value => Number\.isFinite\(value\) && value >= 0\.50 && value <= 1\.75\)/,
    'flag 64 must validate the bounded midtone gamma before accepting it',
);
assert.match(
    midtoneGammaHeaderBranch,
    /if \(hasNegativeUnmix/,
    'flag 64 must require an accepted density unmix matrix',
);
assert.match(midtoneGammaHeaderBranch, /unmixMidtoneGamma = new Float32Array\(gammaValues\);/);
assert.match(
    mainSource,
    /currentPositiveToDisplay = positiveToDisplay;[\s\S]{0,120}?currentCameraNativeDisplay = cameraNativeDisplay;[\s\S]{0,120}?currentNegativeUnmix = negativeUnmix;[\s\S]{0,120}?currentHasNegativeUnmix = hasNegativeUnmix;[\s\S]{0,120}?currentUnmixMidtoneGamma = unmixMidtoneGamma;/,
    'proxy matrices and midtone gamma must commit atomically with the texture metadata',
);
const resetWebGLRefsBody = mainSource.match(
    /function resetWebGLObjectReferences\([\s\S]*?\n\}/
)?.[0] || '';
assert.match(
    resetWebGLRefsBody,
    /if \(clearProxyData\) \{\s*proxyPixels = null;[\s\S]{0,120}?currentNegativeUnmix = IDENTITY_MAT3;[\s\S]{0,80}?currentHasNegativeUnmix = false;[\s\S]{0,80}?currentUnmixMidtoneGamma = IDENTITY_VEC3;/,
    'clearing proxy data must reset the negative unmix matrix and midtone gamma',
);
assert.match(selectImageReset, /currentNegativeUnmix = IDENTITY_MAT3;/);
assert.match(selectImageReset, /currentHasNegativeUnmix = false;/);
assert.match(selectImageReset, /currentUnmixMidtoneGamma = IDENTITY_VEC3;/);

const fragmentShaderSource = mainSource.match(
    /const fsSource = `([\s\S]*?)`;\n/
)?.[1] || '';
assert.ok(fragmentShaderSource.length > 1000, 'the WebGL fragment shader was not found');
assert.match(fragmentShaderSource, /uniform mat3 u_negative_unmix;/);
assert.match(fragmentShaderSource, /uniform int u_has_negative_unmix;/);
assert.match(fragmentShaderSource, /uniform vec3 u_unmix_midtone_gamma;/);
assert.doesNotMatch(
    fragmentShaderSource,
    /vec3 neg_rgb/,
    'negative unmixing must not run before the logarithm',
);
assert.match(
    fragmentShaderSource,
    /float t_r = u_capture_corrected_pipeline != 0 \? raw_rgb\.r : max\(raw_rgb\.r, epsilon\);\s*float t_g = u_capture_corrected_pipeline != 0 \? raw_rgb\.g : max\(raw_rgb\.g, epsilon\);\s*float t_b = u_capture_corrected_pipeline != 0 \? raw_rgb\.b : max\(raw_rgb\.b, epsilon\);/,
    'negative densities must be computed directly from the raw transmission sample',
);
assert.match(
    fragmentShaderSource,
    /\} else if \(u_has_negative_unmix != 0 && u_capture_corrected_pipeline == 0 && u_camera_native_display == 0\) \{\s*density = u_negative_unmix \* delta;\s*\} else \{\s*density = delta;/,
    'optical-density negative unmixing must apply the matrix to delta after -log10',
);
assert.doesNotMatch(
    mainSource,
    /u_negative_unmix\s*\*\s*raw_rgb/,
    'negative unmixing must not be applied in the pre-log transmission domain',
);
assert.match(
    fragmentShaderSource,
    /if \(u_has_negative_unmix != 0 && u_legacy_pipeline == 0 && u_capture_corrected_pipeline == 0 && u_camera_native_display == 0 && u_mode == 0\) \{\s*vec3 safe_gamma = clamp\(u_unmix_midtone_gamma, vec3\(0\.50\), vec3\(1\.75\)\);\s*norm = mix\(vec3\(0\.0\), pow\(max\(norm, vec3\(1e-7\)\), safe_gamma\), greaterThan\(norm, vec3\(0\.0\)\)\);\s*\}/,
    'the shader must apply bounded midtone gamma only to active modern colour-negative unmixing',
);
assert.doesNotMatch(
    stagingBranch,
    /u_negative_unmix/,
    'the staging negative view must never apply negative unmixing',
);
assert.doesNotMatch(
    stagingBranch,
    /u_unmix_midtone_gamma/,
    'the staging negative view must never apply midtone gamma',
);
assert.match(
    mainSource,
    /u_unmix_midtone_gamma_loc = gl\.getUniformLocation\(shaderProgram, "u_unmix_midtone_gamma"\);/,
);
assert.match(
    mainSource,
    /u_has_negative_unmix_loc,\s*currentHasNegativeUnmix && !currentCameraNativeDisplay && currentFilmPolarity !== 'positive' && mode === 0 \? 1 : 0/,
    'negative unmixing must be gated off for CameraNative, positives, and B&W',
);
assert.match(
    mainSource,
    /baseUniform3fv\(u_unmix_midtone_gamma_loc, currentUnmixMidtoneGamma\);/,
    'the renderer must upload the active midtone gamma with the negative unmix state',
);
assert.match(
    wbHandler,
    /negativeUnmix:\s*\(!isLegacy && !isCaptureCorrected && !currentCameraNativeDisplay && currentFilmPolarity !== 'positive' && currentHasNegativeUnmix\)\s*\? currentNegativeUnmix : null/,
    'the white-balance eyedropper must use the active negative unmix matrix',
);
assert.match(
    wbHandler,
    /unmixMidtoneGamma:\s*\(!isLegacy && !isCaptureCorrected && !currentCameraNativeDisplay && currentFilmPolarity !== 'positive' && currentHasNegativeUnmix\)\s*\? currentUnmixMidtoneGamma : null/,
    'the white-balance eyedropper must use the active bounded midtone gamma',
);

const autoColorDMinIndex = doAutoColorBody.indexOf('currentDMin = batchState.dmin;');
const autoColorDMaxIndex = doAutoColorBody.indexOf('currentDMax = batchState.dmax;');
const autoColorHistogramResetIndex = doAutoColorBody.indexOf('histogramReadbackReady = false;');
const autoColorRenderIndex = doAutoColorBody.lastIndexOf('renderWebGL();');
assert.ok(
    autoColorDMinIndex >= 0
        && autoColorDMaxIndex >= 0
        && autoColorHistogramResetIndex > Math.max(autoColorDMinIndex, autoColorDMaxIndex)
        && autoColorHistogramResetIndex < autoColorRenderIndex,
    'doAutoColor must invalidate histogram readback after committing endpoints and before rendering',
);

const negativeUnmixConfig = {
    dMin: [0.02, 0.04, 0.03],
    dMax: [1.20, 1.40, 1.10],
    baseDensity: [0.08, 0.10, 0.06],
};
const negativeUnmixColumnMajor = [
    1.00, 0.16, 0.22,
    0.00, 1.00, 0.00,
    0.00, 0.00, 1.00,
];
const unmixMidtoneGamma = [0.95, 1.28, 0.72];
const negativeUnmixInput = [0.52, 0.34, 0.21];
const negativeUnmixOffsets = solveWhiteBalanceExposureOffsets({
    transmission: negativeUnmixInput,
    baseDensity: negativeUnmixConfig.baseDensity,
    dMin: negativeUnmixConfig.dMin,
    dMax: negativeUnmixConfig.dMax,
    negativeUnmix: negativeUnmixColumnMajor,
    unmixMidtoneGamma,
});
assert.ok(Array.isArray(negativeUnmixOffsets), 'density unmix and midtone gamma white-balance solve failed');
assert.ok(
    negativeUnmixOffsets.every(value => Number.isFinite(value) && Math.abs(value) <= 0.5 + 1e-12),
    `density unmix offsets must stay bounded: ${negativeUnmixOffsets}`,
);
const negativeUnmixRendered = negativeNormalized(
    negativeUnmixInput,
    {
        ...negativeUnmixConfig,
        negativeUnmix: negativeUnmixColumnMajor,
        unmixMidtoneGamma,
    },
    negativeUnmixOffsets
);
assert.ok(
    valueRange(negativeUnmixRendered) < 1e-6,
    `delta -> C*delta -> offsets -> norm -> pow(gamma) stayed split: ${negativeUnmixRendered}`,
);
const matrixOnlyOffsets = solveWhiteBalanceExposureOffsets({
    transmission: negativeUnmixInput,
    baseDensity: negativeUnmixConfig.baseDensity,
    dMin: negativeUnmixConfig.dMin,
    dMax: negativeUnmixConfig.dMax,
    negativeUnmix: negativeUnmixColumnMajor,
});
assert.ok(Array.isArray(matrixOnlyOffsets), 'density unmix-only white-balance solve failed');
const matrixOnlyRendered = negativeNormalized(
    negativeUnmixInput,
    {
        ...negativeUnmixConfig,
        negativeUnmix: negativeUnmixColumnMajor,
    },
    matrixOnlyOffsets
);
assert.ok(
    valueRange(matrixOnlyRendered) < 1e-6,
    `density delta -> C*delta -> offsets -> norm stayed split: ${matrixOnlyRendered}`,
);
assert.notDeepEqual(
    negativeUnmixOffsets,
    matrixOnlyOffsets,
    'the nonzero midtone gamma fixture must change the solved offsets',
);
const identityGammaOffsets = solveWhiteBalanceExposureOffsets({
    transmission: negativeUnmixInput,
    baseDensity: negativeUnmixConfig.baseDensity,
    dMin: negativeUnmixConfig.dMin,
    dMax: negativeUnmixConfig.dMax,
    negativeUnmix: negativeUnmixColumnMajor,
    unmixMidtoneGamma: [1, 1, 1],
});
assert.deepEqual(
    identityGammaOffsets,
    matrixOnlyOffsets,
    'an identity midtone gamma must preserve the linear density solve bit for bit',
);
const negativeUnmixIgnoredRendered = negativeNormalized(
    negativeUnmixInput,
    negativeUnmixConfig,
    negativeUnmixOffsets
);
assert.ok(
    valueRange(negativeUnmixIgnoredRendered) > 1e-4,
    'the fixture must distinguish applying the density matrix and gamma from ignoring them',
);
const negativeUnmixIgnoredGammaRendered = negativeNormalized(
    negativeUnmixInput,
    {
        ...negativeUnmixConfig,
        negativeUnmix: negativeUnmixColumnMajor,
    },
    negativeUnmixOffsets
);
assert.ok(
    valueRange(negativeUnmixIgnoredGammaRendered) > 1e-4,
    'the fixture must distinguish applying midtone gamma from the linear solve',
);
const linearOffsetsWithoutUnmix = solveWhiteBalanceExposureOffsets({
    transmission: negativeUnmixInput,
    baseDensity: negativeUnmixConfig.baseDensity,
    dMin: negativeUnmixConfig.dMin,
    dMax: negativeUnmixConfig.dMax,
});
assert.deepEqual(
    solveWhiteBalanceExposureOffsets({
        transmission: negativeUnmixInput,
        baseDensity: negativeUnmixConfig.baseDensity,
        dMin: negativeUnmixConfig.dMin,
        dMax: negativeUnmixConfig.dMax,
        unmixMidtoneGamma,
    }),
    linearOffsetsWithoutUnmix,
    'midtone gamma without a valid density unmix matrix must be ignored bit for bit',
);
assert.deepEqual(
    solveWhiteBalanceExposureOffsets({
        transmission: negativeUnmixInput,
        baseDensity: negativeUnmixConfig.baseDensity,
        dMin: negativeUnmixConfig.dMin,
        dMax: negativeUnmixConfig.dMax,
        negativeUnmix: negativeUnmixColumnMajor,
        unmixMidtoneGamma: [0.40, 1.20, 0.70],
    }),
    matrixOnlyOffsets,
    'out-of-range midtone gamma must fall back to the linear density solve bit for bit',
);

const positiveIgnoredUnmix = solveWhiteBalanceExposureOffsets({
    transmission: positivePlainTransmission,
    dMin: positivePlainConfig.dMin,
    dMax: positivePlainConfig.dMax,
    isPositive: true,
    negativeUnmix: negativeUnmixColumnMajor,
    unmixMidtoneGamma,
});
assert.deepEqual(
    positiveIgnoredUnmix,
    positivePlainOffsets,
    'isPositive must ignore negativeUnmix and unmixMidtoneGamma bit for bit',
);
const legacyIgnoredUnmix = solveWhiteBalanceExposureOffsets({
    transmission: legacyTransmission,
    baseDensity: legacyNegativeConfig.baseDensity,
    dMin: legacyNegativeConfig.dMin,
    dMax: legacyNegativeConfig.dMax,
    isLegacy: true,
    masterExposure: legacyNegativeConfig.masterExposure,
    negativeUnmix: negativeUnmixColumnMajor,
    unmixMidtoneGamma,
});
assert.deepEqual(
    legacyIgnoredUnmix,
    legacyOffsets,
    'isLegacy must ignore negativeUnmix and unmixMidtoneGamma bit for bit',
);

console.log('Density-domain white balance contract verified.');
