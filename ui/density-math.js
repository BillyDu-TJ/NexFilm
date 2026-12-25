(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    root.NexFilmDensity = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    const statusMToPrintingDensity = Object.freeze([
        Object.freeze([1.0197, 0.0317, 0.0091]),
        Object.freeze([-0.0052, 0.8933, 0.0521]),
        Object.freeze([0.0131, -0.0011, 0.9712]),
    ]);
    const lumaCoefficients = Object.freeze([0.2126, 0.7152, 0.0722]);
    const identityMatrix3 = Object.freeze([1, 0, 0, 0, 1, 0, 0, 0, 1]);
    const POSITIVE_DENSITY_RANGE = 3.0;
    // The positive shader clamps output density to [-1.2, 4.5] and then
    // clamps the resulting transmission to 16 before display processing.
    const POSITIVE_NORM_MIN = Math.pow(10, -4.5);
    const POSITIVE_NORM_MAX = Math.min(16, Math.pow(10, 1.2));

    function applyStatusMToPrintingDensity(density) {
        return statusMToPrintingDensity.map(row =>
            row[0] * density[0] + row[1] * density[1] + row[2] * density[2]
        );
    }

    function getNeutralExposureOffsets(rawDensity, greenExposure = 0) {
        const corrected = applyStatusMToPrintingDensity(rawDensity);
        return [
            corrected[1] + greenExposure - corrected[0],
            greenExposure,
            corrected[1] + greenExposure - corrected[2],
        ];
    }

    function densityLuma(rgb) {
        return lumaCoefficients.reduce(
            (sum, coefficient, channel) => sum + coefficient * rgb[channel],
            0
        );
    }

    function isFiniteTriple(values) {
        return values != null
            && typeof values.length === 'number'
            && values.length >= 3
            && [0, 1, 2].every(channel => Number.isFinite(values[channel]));
    }

    function clampTriple(values, minimum, maximum, fallback) {
        return [0, 1, 2].map(channel => {
            const value = Number(values?.[channel]);
            return Number.isFinite(value)
                ? Math.min(maximum, Math.max(minimum, value))
                : fallback;
        });
    }

    function multiplyColumnMajorMatrix3(matrix, vector) {
        return [
            matrix[0] * vector[0] + matrix[3] * vector[1] + matrix[6] * vector[2],
            matrix[1] * vector[0] + matrix[4] * vector[1] + matrix[7] * vector[2],
            matrix[2] * vector[0] + matrix[5] * vector[1] + matrix[8] * vector[2],
        ];
    }

    function invertColumnMajorMatrix3(matrix) {
        const a = matrix[0];
        const b = matrix[3];
        const c = matrix[6];
        const d = matrix[1];
        const e = matrix[4];
        const f = matrix[7];
        const g = matrix[2];
        const h = matrix[5];
        const i = matrix[8];
        const determinant = a * (e * i - f * h)
            - b * (d * i - f * g)
            + c * (d * h - e * g);
        if (!Number.isFinite(determinant) || Math.abs(determinant) <= 1e-12) {
            return null;
        }
        return [
            (e * i - f * h) / determinant,
            (f * g - d * i) / determinant,
            (d * h - e * g) / determinant,
            (c * h - b * i) / determinant,
            (a * i - c * g) / determinant,
            (b * g - a * h) / determinant,
            (b * f - c * e) / determinant,
            (c * d - a * f) / determinant,
            (a * e - b * d) / determinant,
        ];
    }

    function solveWhiteBalanceExposureOffsets(options = {}) {
        if (!options || typeof options !== 'object') return null;
        const {
            transmission,
            baseDensity = [0, 0, 0],
            dMin,
            dMax,
            isLegacy = false,
            isPositive = false,
            masterExposure = 0,
            positivePreprocess = null,
            positiveToDisplay = null,
            negativeUnmix = null,
            unmixMidtoneGamma = null,
            maxOffset = 0.5,
        } = options;
        if (!isFiniteTriple(transmission)
            || !isFiniteTriple(dMin)
            || !isFiniteTriple(dMax)
            || !(Number.isFinite(maxOffset) && maxOffset > 0)) {
            return null;
        }

        const sampledTransmission = [0, 1, 2].map(channel => transmission[channel]);
        const minimumDensity = [0, 1, 2].map(channel => dMin[channel]);
        const maximumDensity = [0, 1, 2].map(channel => dMax[channel]);

        if (!isPositive) {
            const hasValidNegativeUnmix = !isLegacy
                && negativeUnmix != null
                && typeof negativeUnmix.length === 'number'
                && negativeUnmix.length === 9
                && typeof negativeUnmix.every === 'function'
                && negativeUnmix.every(Number.isFinite);
            const span = [0, 1, 2].map(
                channel => maximumDensity[channel] - minimumDensity[channel]
            );
            if (span.some(value => Math.abs(value) <= 1e-6)) return null;

            let delta = [0, 1, 2].map(channel => {
                const base = Number(baseDensity?.[channel]) || 0;
                return -Math.log10(Math.max(sampledTransmission[channel], 1e-6)) - base;
            });
            if (hasValidNegativeUnmix) {
                delta = multiplyColumnMajorMatrix3(negativeUnmix, delta);
            }
            const numericMasterExposure = Number(masterExposure);
            const master = Number.isFinite(numericMasterExposure) ? numericMasterExposure : 0;
            const density0 = isLegacy
                ? applyStatusMToPrintingDensity(delta).map(value => value + master)
                : delta;
            const normalized0 = [0, 1, 2].map(
                channel => (density0[channel] - minimumDensity[channel]) / span[channel]
            );
            const hasValidUnmixMidtoneGamma = hasValidNegativeUnmix
                && unmixMidtoneGamma != null
                && typeof unmixMidtoneGamma.length === 'number'
                && unmixMidtoneGamma.length === 3
                && [0, 1, 2].every(channel =>
                    Number.isFinite(unmixMidtoneGamma[channel])
                    && unmixMidtoneGamma[channel] >= 0.50
                    && unmixMidtoneGamma[channel] <= 1.75
                )
                && [0, 1, 2].some(
                    channel => Math.abs(unmixMidtoneGamma[channel] - 1) > 1e-6
                );
            if (hasValidUnmixMidtoneGamma) {
                const gamma = unmixMidtoneGamma;
                const curve = (value, exponent) => value <= 0
                    ? 0
                    : Math.pow(Math.max(value, 1e-7), exponent);
                const curved0 = [0, 1, 2].map(
                    channel => curve(normalized0[channel], gamma[channel])
                );
                let curvedTarget = Math.max(0, densityLuma(curved0));
                let feasibleLow = -Infinity;
                let feasibleHigh = Infinity;
                for (let channel = 0; channel < 3; channel++) {
                    const halfWidth = maxOffset / Math.abs(span[channel]);
                    const lower = curve(
                        normalized0[channel] - halfWidth,
                        gamma[channel]
                    );
                    const upper = curve(
                        normalized0[channel] + halfWidth,
                        gamma[channel]
                    );
                    feasibleLow = Math.max(feasibleLow, Math.min(lower, upper));
                    feasibleHigh = Math.min(feasibleHigh, Math.max(lower, upper));
                }
                if (feasibleLow <= feasibleHigh) {
                    curvedTarget = Math.max(
                        feasibleLow,
                        Math.min(feasibleHigh, curvedTarget)
                    );
                }
                return [0, 1, 2].map(channel => {
                    const requiredNorm = curvedTarget <= 0
                        ? 0
                        : Math.pow(curvedTarget, 1 / gamma[channel]);
                    return Math.max(
                        -maxOffset,
                        Math.min(
                            maxOffset,
                            minimumDensity[channel]
                                + requiredNorm * span[channel]
                                - density0[channel]
                        )
                    );
                });
            }
            let normalizedTarget = densityLuma(normalized0);
            let feasibleLow = -Infinity;
            let feasibleHigh = Infinity;
            for (let channel = 0; channel < 3; channel++) {
                const halfWidth = maxOffset / Math.abs(span[channel]);
                feasibleLow = Math.max(feasibleLow, normalized0[channel] - halfWidth);
                feasibleHigh = Math.min(feasibleHigh, normalized0[channel] + halfWidth);
            }
            if (feasibleLow <= feasibleHigh) {
                normalizedTarget = Math.max(
                    feasibleLow,
                    Math.min(feasibleHigh, normalizedTarget)
                );
            }
            return [0, 1, 2].map(channel => Math.max(
                -maxOffset,
                Math.min(
                    maxOffset,
                    minimumDensity[channel]
                        + normalizedTarget * span[channel]
                        - density0[channel]
                )
            ));
        }

        const inputDensity = [0, 1, 2].map(
            channel => -Math.log10(Math.max(sampledTransmission[channel], 1e-6))
        );
        const span = [0, 1, 2].map(
            channel => Math.max(maximumDensity[channel] - minimumDensity[channel], 1e-4)
        );
        const highlight = [0, 1, 2].map(channel => Math.max(
            (maximumDensity[channel] - inputDensity[channel]) / span[channel],
            0
        ));
        const baseOutputDensity = [0, 1, 2].map(
            channel => (1 - highlight[channel]) * POSITIVE_DENSITY_RANGE
        );
        const baseTransmission = [0, 1, 2].map(
            channel => Math.pow(10, -baseOutputDensity[channel])
        );

        let preprocessedExposureOffsets = null;
        if (positivePreprocess?.enabled) {
            const floor = clampTriple(positivePreprocess.black_floor, 0, 0.035, 0);
            const gain = clampTriple(positivePreprocess.wb_gain, 0.82, 1.22, 1);
            const floorScale = [0, 1, 2].map(
                channel => Math.max(1 - floor[channel], 0.5)
            );
            const hasMatrix = positiveToDisplay != null
                && typeof positiveToDisplay.length === 'number'
                && positiveToDisplay.length >= 9;
            const matrix = hasMatrix
                ? Array.from({ length: 9 }, (_, index) => Number(positiveToDisplay[index]))
                : identityMatrix3;
            const inverse = invertColumnMajorMatrix3(matrix);
            if (inverse && inverse.every(Number.isFinite)) {
                const work0 = multiplyColumnMajorMatrix3(matrix, baseTransmission);
                const color0 = [0, 1, 2].map(channel =>
                    Math.max(work0[channel] - floor[channel], 0)
                    / floorScale[channel]
                    * gain[channel]
                );
                const preferredLuma = densityLuma(color0);
                const preferredTargetLuma = Number.isFinite(preferredLuma)
                    ? Math.max(preferredLuma, 1e-4)
                    : 1e-4;

                // In the preprocessed branch the display target is linear in
                // the common output luma L:
                //   normTarget(L) = M^-1 * floor + L * M^-1 * (floorScale / gain)
                // Exposure bounds and shader clamps therefore each constrain
                // L to a closed interval. Intersect them before choosing the
                // target so a common exposure shift never breaks neutrality
                // after per-channel floor/gain handling.
                const affineOffset = multiplyColumnMajorMatrix3(inverse, floor);
                const affineSlope = multiplyColumnMajorMatrix3(
                    inverse,
                    floorScale.map((value, channel) => value / gain[channel])
                );
                let feasibleLow = 1e-4;
                let feasibleHigh = Infinity;
                let feasible = true;
                for (let channel = 0; channel < 3; channel++) {
                    const exposureMinNorm = Math.pow(
                        10,
                        -maxOffset - baseOutputDensity[channel]
                    );
                    const exposureMaxNorm = Math.pow(
                        10,
                        maxOffset - baseOutputDensity[channel]
                    );
                    const lowerNorm = Math.max(POSITIVE_NORM_MIN, exposureMinNorm);
                    const upperNorm = Math.min(POSITIVE_NORM_MAX, exposureMaxNorm);
                    if (!Number.isFinite(lowerNorm)
                        || !Number.isFinite(upperNorm)
                        || lowerNorm > upperNorm + 1e-12
                        || !Number.isFinite(affineOffset[channel])
                        || !Number.isFinite(affineSlope[channel])) {
                        feasible = false;
                        break;
                    }

                    if (Math.abs(affineSlope[channel]) <= 1e-15) {
                        if (affineOffset[channel] < lowerNorm - 1e-12
                            || affineOffset[channel] > upperNorm + 1e-12) {
                            feasible = false;
                            break;
                        }
                        continue;
                    }

                    const first = (lowerNorm - affineOffset[channel])
                        / affineSlope[channel];
                    const second = (upperNorm - affineOffset[channel])
                        / affineSlope[channel];
                    feasibleLow = Math.max(feasibleLow, Math.min(first, second));
                    feasibleHigh = Math.min(feasibleHigh, Math.max(first, second));
                }

                if (feasible && feasibleLow <= feasibleHigh + 1e-12) {
                    const targetLuma = Math.max(
                        feasibleLow,
                        Math.min(feasibleHigh, preferredTargetLuma)
                    );
                    const normalizedTarget = affineOffset.map(
                        (value, channel) => value + targetLuma * affineSlope[channel]
                    );
                    if (normalizedTarget.every(
                        value => Number.isFinite(value) && value > 0
                    )) {
                        preprocessedExposureOffsets = normalizedTarget.map(
                            (value, channel) =>
                                baseOutputDensity[channel] + Math.log10(value)
                        );
                    }
                }
            }
        }

        if (preprocessedExposureOffsets) {
            return preprocessedExposureOffsets.map(value => Math.max(
                -maxOffset,
                Math.min(maxOffset, value)
            ));
        }

        const targetDensity = -Math.log10(
            Math.max(densityLuma(baseTransmission), 1e-6)
        );
        const targetOutputDensity = [targetDensity, targetDensity, targetDensity];

        let exposureOffsets = [0, 1, 2].map(
            channel => baseOutputDensity[channel] - targetOutputDensity[channel]
        );
        const feasibleLow = Math.max(
            ...exposureOffsets.map(value => value - maxOffset)
        );
        const feasibleHigh = Math.min(
            ...exposureOffsets.map(value => value + maxOffset)
        );
        if (feasibleLow <= feasibleHigh) {
            const shift = Math.max(feasibleLow, Math.min(feasibleHigh, 0));
            exposureOffsets = exposureOffsets.map(value => value - shift);
        }
        return exposureOffsets.map(value => Math.max(
            -maxOffset,
            Math.min(maxOffset, value)
        ));
    }

    // The display endpoints are per channel, and a sampled Roll measures its own
    // base-to-leader span in each of them. Adding the same raw density offset to
    // all three therefore changes each channel's gain by a different relative
    // amount, which tints the print: raising D-Max by one uniform offset
    // visibly turns the frame green. Scaling each channel's offset by its share
    // of the span keeps the trim equal in normalised display units, so the
    // sliders stay a neutral exposure and contrast move.
    function trimDensityEndpoints(dMin, dMax, minOffset, maxOffset) {
        const span = [
            dMax[0] - dMin[0],
            dMax[1] - dMin[1],
            dMax[2] - dMin[2],
        ];
        const spanLuma = densityLuma(span);
        if (!Number.isFinite(spanLuma) || spanLuma <= 1e-4) {
            // A collapsed window has no share to scale by; keep the plain shift.
            return {
                dMin: dMin.map(value => value + minOffset),
                dMax: dMax.map(value => value + maxOffset),
            };
        }
        const scale = span.map(value => (Number.isFinite(value) ? value / spanLuma : 1));
        return {
            dMin: dMin.map((value, channel) => value + minOffset * scale[channel]),
            dMax: dMax.map((value, channel) => value + maxOffset * scale[channel]),
        };
    }

    return {
        applyStatusMToPrintingDensity,
        getNeutralExposureOffsets,
        solveWhiteBalanceExposureOffsets,
        trimDensityEndpoints,
    };
}));
