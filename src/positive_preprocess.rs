use crate::app_state::PositivePreprocessParams;
use crate::core_math::DENSITY_LUMA_COEFFICIENTS;
use image::{ImageBuffer, Rgb};

pub const POSITIVE_TRANSMISSION_DENSITY_RANGE: f32 = 3.0;
pub const POSITIVE_WB_MIN_GAIN: f32 = 0.82;
pub const POSITIVE_WB_MAX_GAIN: f32 = 1.22;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct LumaPercentiles {
    pub p10: f32,
    pub p50: f32,
    pub p90: f32,
    pub p98: f32,
}

#[derive(Debug, Clone, PartialEq)]
pub struct PositivePreprocessAnalysis {
    pub d_min: [f32; 3],
    pub d_max: [f32; 3],
    pub params: PositivePreprocessParams,
    pub before: LumaPercentiles,
    pub after: LumaPercentiles,
    pub dark_frac: f32,
    pub neutral_ratio: f32,
    pub density_p02: f32,
    pub density_p98: f32,
}

#[inline]
pub fn positive_luma(rgb: [f32; 3]) -> f32 {
    rgb[0] * DENSITY_LUMA_COEFFICIENTS[0]
        + rgb[1] * DENSITY_LUMA_COEFFICIENTS[1]
        + rgb[2] * DENSITY_LUMA_COEFFICIENTS[2]
}

#[inline]
fn apply_matrix(rgb: [f32; 3], matrix: [f32; 9]) -> [f32; 3] {
    [
        matrix[0] * rgb[0] + matrix[1] * rgb[1] + matrix[2] * rgb[2],
        matrix[3] * rgb[0] + matrix[4] * rgb[1] + matrix[5] * rgb[2],
        matrix[6] * rgb[0] + matrix[7] * rgb[1] + matrix[8] * rgb[2],
    ]
}

#[inline]
fn smoothstep(edge0: f32, edge1: f32, value: f32) -> f32 {
    if edge1 <= edge0 {
        return f32::from(value >= edge1);
    }
    let t = ((value - edge0) / (edge1 - edge0)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// Map positive transmission density to linear light.
///
/// `highlight` is deliberately only clamped at zero: a bright value above the
/// clear-film endpoint is allowed to carry real headroom above 1.0 into the
/// display matrix, highlight recovery and Cineon print shoulder. The output
/// density still has a finite safety range so an extreme exposure control can
/// never produce NaN or an unbounded buffer.
pub fn map_positive_density_to_linear(
    input_density: [f32; 3],
    d_min: [f32; 3],
    d_max: [f32; 3],
    printer_offsets: [f32; 3],
) -> [f32; 3] {
    let mut output = [0.0; 3];
    for channel in 0..3 {
        let span = (d_max[channel] - d_min[channel]).max(1e-4);
        let highlight = ((d_max[channel] - input_density[channel]) / span).max(0.0);
        let output_density = ((1.0 - highlight) * POSITIVE_TRANSMISSION_DENSITY_RANGE
            - printer_offsets[channel])
            .clamp(-1.2, 4.5);
        output[channel] = 10.0f32.powf(-output_density).clamp(0.0, 16.0);
    }
    output
}

/// Shared linear-light positive preprocessing formula used by both the WebGL
/// shader and the Rust CPU renderer.
pub fn apply_positive_preprocess(rgb: [f32; 3], params: &PositivePreprocessParams) -> [f32; 3] {
    if !params.enabled {
        return rgb;
    }
    let gain = params.wb_gain.map(|value| {
        if value.is_finite() {
            value.clamp(POSITIVE_WB_MIN_GAIN, POSITIVE_WB_MAX_GAIN)
        } else {
            1.0
        }
    });
    let exposure = if params.exposure_ev.is_finite() {
        params.exposure_ev.clamp(-0.6, 1.8)
    } else {
        0.0
    };
    let exposure_gain = 2.0f32.powf(exposure);
    let mut color = [
        (rgb[0] * gain[0]).max(0.0) * exposure_gain,
        (rgb[1] * gain[1]).max(0.0) * exposure_gain,
        (rgb[2] * gain[2]).max(0.0) * exposure_gain,
    ];

    let shadow_lift = if params.shadow_lift.is_finite() {
        params.shadow_lift.clamp(0.0, 1.0)
    } else {
        0.0
    };
    let mut y = positive_luma(color);
    if shadow_lift > 0.0 && y > 1.0e-6 {
        let t = y.clamp(0.0, 1.0);
        // D-Max black anchor: mapped film rebate sits just above zero, and a
        // full-strength lift there would turn it visibly gray. Fade the lift
        // in smoothly above the black floor so pure borders stay black while
        // real shadow detail still receives the protection lift.
        let black_anchor = smoothstep(0.0015, 0.006, y);
        let lift = shadow_lift * 1.45 * y * (1.0 - t).powi(3) / (y + 0.045) * black_anchor;
        let y_lifted = y + lift;
        let ratio = y_lifted / y;
        let scaled = color.map(|value| value * ratio);
        // Near-black chroma can be boosted by the luminance ratio; pull it
        // smoothly toward neutral there so sensor noise does not become colour.
        let chroma = smoothstep(0.002, 0.01, y);
        color = [
            y_lifted + (scaled[0] - y_lifted) * chroma,
            y_lifted + (scaled[1] - y_lifted) * chroma,
            y_lifted + (scaled[2] - y_lifted) * chroma,
        ];
    }

    let highlight_rolloff = if params.highlight_rolloff.is_finite() {
        params.highlight_rolloff.clamp(0.0, 1.0)
    } else {
        0.0
    };
    y = positive_luma(color);
    let knee = 0.96 + (0.68 - 0.96) * highlight_rolloff;
    if y > knee {
        let span = (1.0 - knee).max(1.0e-6);
        let excess = y - knee;
        let y_out = knee + span * (excess / (excess + span));
        let ratio = y_out / y.max(1.0e-6);
        color = color.map(|value| value * ratio);
    }
    color
}

#[inline]
fn percentile(sorted: &[f32], fraction: f32) -> f32 {
    if sorted.is_empty() {
        return 0.0;
    }
    let position = (sorted.len() - 1) as f32 * fraction.clamp(0.0, 1.0);
    let lower = position.floor() as usize;
    let upper = position.ceil() as usize;
    let weight = position - lower as f32;
    sorted[lower] * (1.0 - weight) + sorted[upper] * weight
}

fn luma_percentiles(samples: impl Iterator<Item = [f32; 3]>) -> LumaPercentiles {
    let mut values = samples
        .map(positive_luma)
        .filter(|value| value.is_finite())
        .collect::<Vec<_>>();
    values.sort_unstable_by(|left, right| left.total_cmp(right));
    LumaPercentiles {
        p10: percentile(&values, 0.10),
        p50: percentile(&values, 0.50),
        p90: percentile(&values, 0.90),
        p98: percentile(&values, 0.98),
    }
}

fn geometric_mean(rgb: [f32; 3]) -> f32 {
    let product = (rgb[0].max(1e-6) * rgb[1].max(1e-6) * rgb[2].max(1e-6)).max(1e-12);
    product.cbrt()
}

fn normalize_wb_gain(mut gain: [f32; 3]) -> [f32; 3] {
    gain = gain.map(|value| {
        if value.is_finite() {
            value.clamp(POSITIVE_WB_MIN_GAIN, POSITIVE_WB_MAX_GAIN)
        } else {
            1.0
        }
    });
    let mean = geometric_mean(gain);
    if mean > 1e-6 {
        gain = gain.map(|value| value / mean);
    }
    gain.map(|value| value.clamp(POSITIVE_WB_MIN_GAIN, POSITIVE_WB_MAX_GAIN))
}

fn robust_channel_estimate(mut values: Vec<f32>) -> f32 {
    if values.is_empty() {
        return 0.0;
    }
    values.sort_unstable_by(|left, right| left.total_cmp(right));
    let median = percentile(&values, 0.5);
    let trim = (values.len() as f32 * 0.10).floor() as usize;
    let trimmed = if values.len() > trim * 2 + 1 {
        &values[trim..values.len() - trim]
    } else {
        &values[..]
    };
    let mean = trimmed.iter().copied().sum::<f32>() / trimmed.len().max(1) as f32;
    0.5 * median + 0.5 * mean
}

fn neutral_wb_gain(exposure_samples: &[[f32; 3]]) -> (f32, [f32; 3]) {
    let mut neutral = Vec::new();
    for &rgb in exposure_samples {
        let y = positive_luma(rgb);
        if !(0.03..=0.85).contains(&y) {
            continue;
        }
        let maximum = rgb[0].max(rgb[1]).max(rgb[2]);
        if maximum <= 1.0e-5 {
            continue;
        }
        let minimum = rgb[0].min(rgb[1]).min(rgb[2]);
        let saturation = (maximum - minimum) / maximum;
        if saturation < 0.35 {
            neutral.push(rgb);
        }
    }
    let neutral_ratio = neutral.len() as f32 / exposure_samples.len().max(1) as f32;
    if neutral_ratio < 0.02 {
        return (neutral_ratio, [1.0; 3]);
    }
    let robust = [0, 1, 2].map(|channel| {
        robust_channel_estimate(neutral.iter().map(|rgb| rgb[channel]).collect::<Vec<_>>())
    });
    let reference = positive_luma(robust).max(1.0e-4);
    let raw_gain = robust.map(|channel| reference / channel.max(1.0e-4));
    let normalized = normalize_wb_gain(raw_gain);
    let coverage = smoothstep(0.02, 0.12, neutral_ratio);
    let strength = coverage * 0.58;
    let attenuated = [
        1.0 + (normalized[0] - 1.0) * strength,
        1.0 + (normalized[1] - 1.0) * strength,
        1.0 + (normalized[2] - 1.0) * strength,
    ];
    (neutral_ratio, normalize_wb_gain(attenuated))
}

pub fn analyze_positive_samples(
    samples: &[[f32; 3]],
    display_matrix: [f32; 9],
) -> Result<PositivePreprocessAnalysis, String> {
    if samples.len() < 64 {
        return Err("The selected film area contains too little positive image data.".to_string());
    }
    let transformed = samples
        .iter()
        .map(|&rgb| apply_matrix(rgb, display_matrix))
        .filter(|rgb| rgb.iter().all(|value| value.is_finite()))
        .collect::<Vec<_>>();
    let strict = transformed
        .iter()
        .copied()
        .filter(|rgb| {
            let y = positive_luma(*rgb);
            y > 0.0008 && y < 0.98
        })
        .collect::<Vec<_>>();
    let effective = if strict.len() * 100 >= transformed.len().max(1) * 15 {
        strict
    } else {
        transformed
            .into_iter()
            .filter(|rgb| positive_luma(*rgb) > 0.0)
            .collect::<Vec<_>>()
    };
    if effective.len() < 64 {
        return Err("The selected film area has no usable positive density range.".to_string());
    }

    let before = luma_percentiles(effective.iter().copied());
    let mut densities = effective
        .iter()
        .map(|rgb| -positive_luma(*rgb).clamp(1.0e-5, 1.0).log10())
        .filter(|value| value.is_finite())
        .collect::<Vec<_>>();
    densities.sort_unstable_by(|left, right| left.total_cmp(right));
    let density_p01 = percentile(&densities, 0.01);
    let density_p02 = percentile(&densities, 0.02);
    let density_p98 = percentile(&densities, 0.98);
    let d_min_val = (density_p01 - 0.08).clamp(0.0, 0.45);
    let mut d_max_val = (density_p98 + 0.15).clamp(2.20, 3.20);
    d_max_val = d_max_val.max(d_min_val + 1.40).min(3.20);
    let d_min = [d_min_val; 3];
    let d_max = [d_max_val; 3];

    let mapped = effective
        .iter()
        .map(|rgb| {
            let input_density = [
                -rgb[0].max(1.0e-6).log10(),
                -rgb[1].max(1.0e-6).log10(),
                -rgb[2].max(1.0e-6).log10(),
            ];
            map_positive_density_to_linear(input_density, d_min, d_max, [0.0; 3])
        })
        .collect::<Vec<_>>();
    let mapped_y = luma_percentiles(mapped.iter().copied());
    let y_target = if mapped_y.p90 < 0.20 {
        0.11 + 0.03 * (mapped_y.p90 / 0.20).clamp(0.0, 1.0)
    } else if mapped_y.p90 < 0.35 {
        0.14 + 0.02 * ((mapped_y.p90 - 0.20) / 0.15).clamp(0.0, 1.0)
    } else {
        0.16
    };
    let mut exposure_ev = (y_target / mapped_y.p50.max(0.015)).log2().clamp(-0.6, 1.8);
    if mapped_y.p98 > 0.0 {
        let highlight_limit = (1.28 / mapped_y.p98.max(1.0e-5)).log2();
        exposure_ev = exposure_ev.min(highlight_limit).clamp(-0.6, 1.8);
    }

    let exposure_gain = 2.0f32.powf(exposure_ev);
    let exposure_samples = mapped
        .iter()
        .map(|rgb| rgb.map(|value| value * exposure_gain))
        .collect::<Vec<_>>();
    let dark_frac = exposure_samples
        .iter()
        .filter(|rgb| positive_luma(**rgb) < 0.045)
        .count() as f32
        / exposure_samples.len() as f32;
    let density_span = density_p98 - density_p02;
    let contrast_strength = ((density_span - 1.2) / 1.8).clamp(0.0, 1.0);
    let shadow_strength = (dark_frac / 0.30).clamp(0.0, 1.0);
    let strength = contrast_strength.max(shadow_strength);
    let shadow_lift = (0.12 + 0.60 * strength).clamp(0.0, 1.0);
    let highlight_rolloff = (0.20 + 0.55 * strength).clamp(0.0, 1.0);
    let (neutral_ratio, wb_gain) = neutral_wb_gain(&exposure_samples);
    let params = PositivePreprocessParams {
        enabled: true,
        wb_gain,
        exposure_ev,
        shadow_lift,
        highlight_rolloff,
    };
    let after = luma_percentiles(
        mapped
            .iter()
            .map(|rgb| apply_positive_preprocess(*rgb, &params)),
    );

    Ok(PositivePreprocessAnalysis {
        d_min,
        d_max,
        params,
        before,
        after,
        dark_frac,
        neutral_ratio,
        density_p02,
        density_p98,
    })
}

fn line_stats(
    proxy: &ImageBuffer<Rgb<f32>, Vec<f32>>,
    bounds: [u32; 4],
    side: usize,
    offset: u32,
) -> (f32, f32) {
    let [left, top, right, bottom] = bounds;
    if right <= left || bottom <= top {
        return (0.0, 0.0);
    }
    let (start, end, vertical, fixed) = match side {
        0 => (top, bottom, true, left.saturating_add(offset)),
        1 => (
            top,
            bottom,
            true,
            right.saturating_sub(1).saturating_sub(offset),
        ),
        2 => (left, right, false, top.saturating_add(offset)),
        _ => (
            left,
            right,
            false,
            bottom.saturating_sub(1).saturating_sub(offset),
        ),
    };
    let span = end.saturating_sub(start).max(1);
    let stride = (span / 256).max(1);
    let mut values = Vec::with_capacity((span / stride + 1) as usize);
    let mut index = start;
    while index < end {
        let (x, y) = if vertical {
            (fixed, index)
        } else {
            (index, fixed)
        };
        if x < proxy.width() && y < proxy.height() {
            let pixel = proxy.get_pixel(x, y);
            values.push(positive_luma([pixel[0], pixel[1], pixel[2]]));
        }
        index += stride;
    }
    if values.is_empty() {
        return (0.0, 0.0);
    }
    values.sort_unstable_by(|left, right| left.total_cmp(right));
    (percentile(&values, 0.50), percentile(&values, 0.90))
}

/// Detect the effective picture area on a positive proxy without modifying the
/// user's crop. Outer lamp-panel white leaks (contiguous edge bands <=12% of
/// the dimension) and pure-black reversal borders are peeled off, then the
/// remaining frame receives a 4% safety inset. A cropped frame with no
/// detectable border falls back to a 6% inset.
pub fn positive_edge_trim_rect(proxy: &ImageBuffer<Rgb<f32>, Vec<f32>>) -> [f32; 4] {
    let (width, height) = proxy.dimensions();
    if width < 16 || height < 16 {
        return [0.06, 0.06, 0.88, 0.88];
    }
    let mut bounds = [0u32, 0u32, width, height];
    let original_width = width as f32;
    let original_height = height as f32;
    let min_width = ((width as f32) * 0.25).ceil() as u32;
    let min_height = ((height as f32) * 0.25).ceil() as u32;
    let mut changed = false;

    let trim_bright = |bounds: &mut [u32; 4], changed: &mut bool| {
        for side in 0..4 {
            let limit = (((if side < 2 {
                original_width
            } else {
                original_height
            }) * 0.12)
                .ceil() as u32)
                .max(1);
            let mut removed = 0u32;
            while removed < limit {
                let current = *bounds;
                let can_shrink = if side < 2 {
                    current[2].saturating_sub(current[0]) > min_width
                } else {
                    current[3].saturating_sub(current[1]) > min_height
                };
                if !can_shrink {
                    break;
                }
                let (_, high) = line_stats(proxy, current, side, 0);
                if high <= 0.92 {
                    break;
                }
                match side {
                    0 => bounds[0] += 1,
                    1 => bounds[2] -= 1,
                    2 => bounds[1] += 1,
                    _ => bounds[3] -= 1,
                }
                removed += 1;
                *changed = true;
            }
        }
    };

    let trim_dark = |bounds: &mut [u32; 4], changed: &mut bool| {
        for side in 0..4 {
            let limit = (((if side < 2 {
                original_width
            } else {
                original_height
            }) * 0.45)
                .ceil() as u32)
                .max(1);
            let mut removed = 0u32;
            while removed < limit {
                let current = *bounds;
                let can_shrink = if side < 2 {
                    current[2].saturating_sub(current[0]) > min_width
                } else {
                    current[3].saturating_sub(current[1]) > min_height
                };
                if !can_shrink {
                    break;
                }
                let (median, _) = line_stats(proxy, current, side, 0);
                if median >= 0.004 {
                    break;
                }
                match side {
                    0 => bounds[0] += 1,
                    1 => bounds[2] -= 1,
                    2 => bounds[1] += 1,
                    _ => bounds[3] -= 1,
                }
                removed += 1;
                *changed = true;
            }
        }
    };

    trim_bright(&mut bounds, &mut changed);
    trim_dark(&mut bounds, &mut changed);
    trim_bright(&mut bounds, &mut changed);
    trim_dark(&mut bounds, &mut changed);

    let [left, top, right, bottom] = bounds;
    let inner_width = right.saturating_sub(left) as f32 / width as f32;
    let inner_height = bottom.saturating_sub(top) as f32 / height as f32;
    let x0 = left as f32 / width as f32;
    let y0 = top as f32 / height as f32;
    if !changed {
        [0.06, 0.06, 0.88, 0.88]
    } else {
        let inset_x = inner_width * 0.04;
        let inset_y = inner_height * 0.04;
        [
            x0 + inset_x,
            y0 + inset_y,
            (inner_width - inset_x * 2.0).max(0.05),
            (inner_height - inset_y * 2.0).max(0.05),
        ]
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_square() -> ImageBuffer<Rgb<f32>, Vec<f32>> {
        ImageBuffer::from_fn(100, 100, |x, y| {
            let r = 0.12 + x as f32 / 600.0;
            let g = 0.18 + y as f32 / 500.0;
            let b = 0.16 + (x + y) as f32 / 900.0;
            Rgb([r, g, b])
        })
    }

    #[test]
    fn positive_preprocess_disabled_is_exact_identity() {
        let params = PositivePreprocessParams::default();
        for rgb in [[0.0, 0.0, 0.0], [0.18, 0.25, 0.4], [2.0, 1.5, 0.5]] {
            assert_eq!(apply_positive_preprocess(rgb, &params), rgb);
        }
    }

    #[test]
    fn positive_preprocess_keeps_black_anchored_and_monotonic() {
        let params = PositivePreprocessParams {
            enabled: true,
            wb_gain: [1.08, 0.98, 0.94],
            exposure_ev: 0.8,
            shadow_lift: 0.50,
            highlight_rolloff: 0.75,
        };
        assert_eq!(
            apply_positive_preprocess([0.0, 0.0, 0.0], &params),
            [0.0, 0.0, 0.0]
        );
        let mut previous = -1.0;
        for step in 0..=200 {
            let input = step as f32 / 200.0;
            let output = apply_positive_preprocess([input, input, input], &params);
            assert!(output
                .iter()
                .all(|value| value.is_finite() && *value >= 0.0));
            let y = positive_luma(output);
            assert!(y >= previous - 1e-5, "step {step}: {y} < {previous}");
            previous = y;
        }
        let bright = apply_positive_preprocess([2.5, 2.0, 1.5], &params);
        assert!(bright
            .iter()
            .all(|value| value.is_finite() && *value >= 0.0));
        assert!(positive_luma(bright) <= 1.0 + 1e-4);
        let mut strongest = params;
        strongest.shadow_lift = 0.72;
        let extreme = apply_positive_preprocess([0.35, 0.25, 0.18], &strongest);
        assert!(extreme
            .iter()
            .all(|value| value.is_finite() && *value >= 0.0));
    }

    #[test]
    fn edge_trim_ignores_black_border_and_white_lamp_leak() {
        let clean = sample_square();
        let mut bordered = ImageBuffer::from_pixel(100, 100, Rgb([0.0; 3]));
        for y in 0..100 {
            for x in 0..100 {
                if y >= 20 && y < 97 && x >= 10 && x < 90 {
                    *bordered.get_pixel_mut(x, y) = *clean
                        .get_pixel(((x - 10) * 99 / 79).min(99), ((y - 20) * 99 / 76).min(99));
                }
                if y >= 97 {
                    *bordered.get_pixel_mut(x, y) = Rgb([0.99, 0.99, 0.99]);
                }
            }
        }
        let rect = positive_edge_trim_rect(&bordered);
        assert!(rect[1] > 0.20, "black border was not excluded: {rect:?}");
        assert!(
            rect[1] + rect[3] < 0.97,
            "lamp leak was not excluded: {rect:?}"
        );
        let plain_rect = positive_edge_trim_rect(&clean);
        assert_eq!(plain_rect, [0.06, 0.06, 0.88, 0.88]);
    }

    #[test]
    fn saturated_blue_sky_and_sunset_do_not_get_neutralized() {
        let samples = (0..1024)
            .map(|index| {
                let t = index as f32 / 1023.0;
                if index % 2 == 0 {
                    [0.04 + 0.10 * t, 0.18 + 0.22 * t, 0.55 + 0.30 * t]
                } else {
                    [0.65 + 0.25 * t, 0.18 + 0.10 * t, 0.04 + 0.03 * t]
                }
            })
            .collect::<Vec<_>>();
        let analysis =
            analyze_positive_samples(&samples, [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0])
                .unwrap();
        assert!(analysis.neutral_ratio < 0.02);
        assert_eq!(analysis.params.wb_gain, [1.0; 3]);
    }

    #[test]
    fn analysis_endpoints_and_controls_stay_within_contract_ranges() {
        let proxy = ImageBuffer::from_fn(160, 120, |x, y| {
            let fx = x as f32 / 159.0;
            let fy = y as f32 / 119.0;
            let neutral = 0.04 + 0.50 * fx;
            Rgb([
                (neutral * 1.10 + 0.02 * fy).clamp(0.005, 0.95),
                neutral.clamp(0.005, 0.95),
                (neutral * 0.88).clamp(0.005, 0.95),
            ])
        });
        let samples = proxy.pixels().map(|pixel| pixel.0).collect::<Vec<_>>();
        let analysis =
            analyze_positive_samples(&samples, [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0])
                .unwrap();
        assert!(analysis
            .d_min
            .iter()
            .all(|value| (0.0..=0.45).contains(value)));
        assert!(analysis
            .d_max
            .iter()
            .all(|value| (2.20..=3.20).contains(value)));
        assert!(analysis.d_max[0] - analysis.d_min[0] >= 1.40);
        assert!((-0.6..=1.8).contains(&analysis.params.exposure_ev));
        assert!((0.0..=1.0).contains(&analysis.params.shadow_lift));
        assert!((0.0..=1.0).contains(&analysis.params.highlight_rolloff));
        assert!(analysis
            .params
            .wb_gain
            .iter()
            .all(|value| (0.82..=1.22).contains(value)));
        let geometric_mean =
            (analysis.params.wb_gain[0] * analysis.params.wb_gain[1] * analysis.params.wb_gain[2])
                .cbrt();
        assert!((geometric_mean - 1.0).abs() < 0.02, "{geometric_mean}");
    }
}
