use crate::app_state::PositivePreprocessParams;
use crate::core_math::DENSITY_LUMA_COEFFICIENTS;
use image::{ImageBuffer, Rgb};

pub const POSITIVE_TRANSMISSION_DENSITY_RANGE: f32 = 3.0;
pub const POSITIVE_WB_MIN_GAIN: f32 = 0.82;
pub const POSITIVE_WB_MAX_GAIN: f32 = 1.22;
const DEFAULT_POSITIVE_HIGHLIGHT_LIMIT: f32 = 15.848_932;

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
    let floor = params.black_floor.map(|value| {
        if value.is_finite() {
            value.clamp(0.0, 0.035)
        } else {
            0.0
        }
    });
    let clean = [
        ((rgb[0] - floor[0]).max(0.0)) / (1.0 - floor[0]).max(0.5),
        ((rgb[1] - floor[1]).max(0.0)) / (1.0 - floor[1]).max(0.5),
        ((rgb[2] - floor[2]).max(0.0)) / (1.0 - floor[2]).max(0.5),
    ];
    let gain = params.wb_gain.map(|value| {
        if value.is_finite() {
            value.clamp(POSITIVE_WB_MIN_GAIN, POSITIVE_WB_MAX_GAIN)
        } else {
            1.0
        }
    });
    let exposure = if params.exposure_ev.is_finite() {
        params.exposure_ev.clamp(-0.5, 1.0)
    } else {
        0.0
    };
    let exposure_gain = 2.0f32.powf(exposure);
    let mut color = [
        (clean[0] * gain[0]).max(0.0) * exposure_gain,
        (clean[1] * gain[1]).max(0.0) * exposure_gain,
        (clean[2] * gain[2]).max(0.0) * exposure_gain,
    ];

    let shadow_lift = if params.shadow_lift.is_finite() {
        params.shadow_lift.clamp(0.0, 1.0)
    } else {
        0.0
    };
    let mut y = positive_luma(color);
    if shadow_lift > 0.0 && y > 0.0 {
        let black_anchor = smoothstep(0.002, 0.010, y);
        let shadow_gain = 1.0 + shadow_lift * 0.55 * (-y / 0.075).exp() * black_anchor;
        let y_lifted = y * shadow_gain;
        let chroma = smoothstep(0.002, 0.012, y);
        color = [
            y_lifted + (color[0] * shadow_gain - y_lifted) * chroma,
            y_lifted + (color[1] * shadow_gain - y_lifted) * chroma,
            y_lifted + (color[2] * shadow_gain - y_lifted) * chroma,
        ];
    }

    let highlight_rolloff = if params.highlight_rolloff.is_finite() {
        params.highlight_rolloff.clamp(0.0, 1.0)
    } else {
        0.0
    };
    y = positive_luma(color);
    let knee = 0.96 + (0.72 - 0.96) * highlight_rolloff;
    if y > knee {
        let span = (1.0 - knee).max(1.0e-6);
        let excess = y - knee;
        let y_out = knee + span * (excess / (excess + span));
        color = color.map(|value| value * (y_out / y));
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

fn normalize_analysis_wb_gain(mut gain: [f32; 3]) -> [f32; 3] {
    gain = gain.map(|value| {
        if value.is_finite() {
            value.clamp(0.85, 1.18)
        } else {
            1.0
        }
    });
    let mean = geometric_mean(gain);
    if mean > 1e-6 {
        gain = gain.map(|value| (value / mean).clamp(0.85, 1.18));
    }
    gain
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
    let total = exposure_samples.len().max(1) as f32;
    let core_ratio = neutral.len() as f32 / total;
    let diversity = circular_hue_diversity(exposure_samples);
    let (neutral_ratio, robust) = if core_ratio >= 0.05 {
        let robust = [0, 1, 2].map(|channel| {
            robust_channel_estimate(neutral.iter().map(|rgb| rgb[channel]).collect::<Vec<_>>())
        });
        (core_ratio, robust)
    } else {
        let hue_diversity = diversity;
        if hue_diversity < 0.15 {
            return (core_ratio, [1.0; 3]);
        }
        let mut weighted_sum = [0.0f64; 3];
        let mut weight_total = 0.0f64;
        let mut relaxed_count = 0usize;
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
            if saturation < 0.55 {
                let weight = (1.0 - saturation / 0.55).powi(2) as f64;
                for channel in 0..3 {
                    weighted_sum[channel] += weight * rgb[channel] as f64;
                }
                weight_total += weight;
                relaxed_count += 1;
            }
        }
        let relaxed_ratio = relaxed_count as f32 / total;
        if relaxed_ratio < 0.02 || weight_total <= 1.0e-9 {
            return (core_ratio, [1.0; 3]);
        }
        let robust = weighted_sum.map(|sum| (sum / weight_total) as f32);
        (relaxed_ratio, robust)
    };
    let reference = positive_luma(robust).max(1.0e-4);
    let raw_gain = robust.map(|channel| reference / channel.max(1.0e-4));
    let normalized = normalize_wb_gain(raw_gain);
    let coverage = smoothstep(0.02, 0.12, neutral_ratio);
    let strength = coverage * 0.45;
    let attenuated = [
        1.0 + (normalized[0] - 1.0) * strength,
        1.0 + (normalized[1] - 1.0) * strength,
        1.0 + (normalized[2] - 1.0) * strength,
    ];
    (neutral_ratio, normalize_analysis_wb_gain(attenuated))
}

fn circular_hue_diversity(samples: &[[f32; 3]]) -> f32 {
    let mut cos_sum = 0.0f64;
    let mut sin_sum = 0.0f64;
    let mut count = 0usize;
    for &rgb in samples {
        let maximum = rgb[0].max(rgb[1]).max(rgb[2]);
        if maximum <= 1.0e-5 {
            continue;
        }
        let minimum = rgb[0].min(rgb[1]).min(rgb[2]);
        let delta = maximum - minimum;
        if delta <= 1.0e-6 {
            continue;
        }
        let saturation = delta / maximum;
        if saturation <= 0.15 {
            continue;
        }
        let sector = if maximum == rgb[0] {
            ((rgb[1] - rgb[2]) / delta).rem_euclid(6.0)
        } else if maximum == rgb[1] {
            (rgb[2] - rgb[0]) / delta + 2.0
        } else {
            (rgb[0] - rgb[1]) / delta + 4.0
        };
        let angle = sector as f64 * std::f64::consts::FRAC_PI_3;
        cos_sum += angle.cos();
        sin_sum += angle.sin();
        count += 1;
    }
    if count == 0 {
        return 0.0;
    }
    let resultant = (cos_sum * cos_sum + sin_sum * sin_sum).sqrt() / count as f64;
    (1.0 - resultant).clamp(0.0, 1.0) as f32
}

#[inline]
fn positive_linear_for_default_density_map(raw: f32) -> f32 {
    if raw <= 1.0e-7 {
        return 0.0;
    }
    let clamped = raw.max(1.0e-6);
    if clamped <= 1.0e-3 {
        return 1.0e-3;
    }
    if clamped >= DEFAULT_POSITIVE_HIGHLIGHT_LIMIT {
        return DEFAULT_POSITIVE_HIGHLIGHT_LIMIT;
    }
    clamped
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
        .filter_map(|&raw| {
            let display = apply_matrix(raw, display_matrix);
            display
                .iter()
                .all(|value| value.is_finite())
                .then_some((raw, display))
        })
        .collect::<Vec<_>>();
    let strict_indices = transformed
        .iter()
        .enumerate()
        .filter_map(|(index, (_, display))| {
            let y = positive_luma(*display);
            (y > 0.0008 && y < 0.98).then_some(index)
        })
        .collect::<Vec<_>>();
    let effective_indices = if strict_indices.len() * 100 >= transformed.len().max(1) * 15 {
        strict_indices
    } else {
        transformed
            .iter()
            .enumerate()
            .filter_map(|(index, (_, display))| (positive_luma(*display) > 0.0).then_some(index))
            .collect::<Vec<_>>()
    };
    if effective_indices.len() < 64 {
        return Err("The selected film area has no usable positive density range.".to_string());
    }

    let mut densities = effective_indices
        .iter()
        .map(|&index| {
            -positive_luma(transformed[index].1)
                .clamp(1.0e-5, 1.0)
                .log10()
        })
        .filter(|value| value.is_finite())
        .collect::<Vec<_>>();
    densities.sort_unstable_by(|left, right| left.total_cmp(right));
    let density_p02 = percentile(&densities, 0.02);
    let density_p98 = percentile(&densities, 0.98);
    let d_min = [0.0; 3];
    let d_max = [3.0; 3];

    let mapped = effective_indices
        .iter()
        .map(|&index| {
            let (raw, display) = transformed[index];
            if raw
                .iter()
                .all(|value| *value > 1.0e-3 && *value < DEFAULT_POSITIVE_HIGHLIGHT_LIMIT)
            {
                return display;
            }
            let linear = raw.map(positive_linear_for_default_density_map);
            apply_matrix(linear, display_matrix)
        })
        .collect::<Vec<_>>();
    let mapped_y = luma_percentiles(mapped.iter().copied());
    // The renderer displays the density-mapped linear sRGB image, so `before`
    // must describe that same stage to keep the before/after comparison honest.
    let before = mapped_y;

    let deep_shadow = mapped
        .iter()
        .copied()
        .filter(|rgb| rgb.iter().all(|value| value.is_finite()) && positive_luma(*rgb) < 0.04)
        .collect::<Vec<_>>();
    let black_floor = if deep_shadow.len() >= 32 && deep_shadow.len() * 100 >= mapped.len() {
        [0, 1, 2].map(|channel| {
            let mut values = deep_shadow
                .iter()
                .map(|rgb| rgb[channel])
                .collect::<Vec<_>>();
            values.sort_unstable_by(|left, right| left.total_cmp(right));
            let raw_floor = percentile(&values, 0.05);
            (raw_floor * 0.85).clamp(0.0, 0.025)
        })
    } else {
        [0.0; 3]
    };
    let clean_floor = black_floor.map(|value| {
        if value.is_finite() {
            value.clamp(0.0, 0.035)
        } else {
            0.0
        }
    });
    let clean_samples = mapped
        .iter()
        .map(|rgb| {
            [
                ((rgb[0] - clean_floor[0]).max(0.0)) / (1.0 - clean_floor[0]).max(0.5),
                ((rgb[1] - clean_floor[1]).max(0.0)) / (1.0 - clean_floor[1]).max(0.5),
                ((rgb[2] - clean_floor[2]).max(0.0)) / (1.0 - clean_floor[2]).max(0.5),
            ]
        })
        .collect::<Vec<_>>();
    let clean_y = luma_percentiles(clean_samples.iter().copied());
    let y_target = (0.06 + 0.25 * clean_y.p90).clamp(0.05, 0.16);
    let mut exposure_ev = (y_target / clean_y.p50.max(0.012)).log2().clamp(-0.5, 1.0);
    if clean_y.p98 > 1.0e-4 {
        exposure_ev = exposure_ev
            .min((1.15 / clean_y.p98).log2())
            .clamp(-0.5, 1.0);
    }
    let exposure_gain = 2.0f32.powf(exposure_ev);
    let exposure_samples = clean_samples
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
    let shadow_lift = (0.10 + 0.55 * strength).clamp(0.0, 0.75);
    let highlight_rolloff = (0.18 + 0.52 * strength).clamp(0.0, 0.75);
    let (neutral_ratio, wb_gain) = neutral_wb_gain(&exposure_samples);
    let params = PositivePreprocessParams {
        enabled: true,
        black_floor,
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

fn line_stats_with(
    width: u32,
    height: u32,
    pixel: &impl Fn(u32, u32) -> [f32; 3],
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
        if x < width && y < height {
            values.push(positive_luma(pixel(x, y)));
        }
        index += stride;
    }
    if values.is_empty() {
        return (0.0, 0.0);
    }
    values.sort_unstable_by(|left, right| left.total_cmp(right));
    (percentile(&values, 0.50), percentile(&values, 0.90))
}

fn positive_edge_trim_rect_with(
    width: u32,
    height: u32,
    pixel: impl Fn(u32, u32) -> [f32; 3],
) -> [f32; 4] {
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
                let (_, high) = line_stats_with(width, height, &pixel, current, side, 0);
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
                let (median, _) = line_stats_with(width, height, &pixel, current, side, 0);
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

/// Detect the effective picture area on a positive proxy without modifying the
/// user's crop. Outer lamp-panel white leaks (contiguous edge bands <=12% of
/// the dimension) and pure-black reversal borders are peeled off, then the
/// remaining frame receives a 4% safety inset. A cropped frame with no
/// detectable border falls back to a 6% inset.
pub fn positive_edge_trim_rect(proxy: &ImageBuffer<Rgb<f32>, Vec<f32>>) -> [f32; 4] {
    let (width, height) = proxy.dimensions();
    positive_edge_trim_rect_with(width, height, |x, y| {
        let pixel = proxy.get_pixel(x, y);
        [pixel[0], pixel[1], pixel[2]]
    })
}

pub(crate) fn positive_edge_trim_rect_u16(proxy: &ImageBuffer<Rgb<u16>, Vec<u16>>) -> [f32; 4] {
    let (width, height) = proxy.dimensions();
    positive_edge_trim_rect_with(width, height, |x, y| {
        let pixel = proxy.get_pixel(x, y);
        pixel.0.map(|value| value as f32 / 65535.0)
    })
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
    fn default_positive_density_fast_path_matches_reference_mapping() {
        for raw in [
            0.0f32, 5.0e-8, 1.0e-7, 5.0e-7, 1.0e-6, 5.0e-4, 1.0e-3, 0.005, 0.18, 1.0, 15.0, 16.0,
            64.0,
        ] {
            let input_density = -raw.max(1.0e-6).log10();
            let mut expected =
                map_positive_density_to_linear([input_density; 3], [0.0; 3], [3.0; 3], [0.0; 3]);
            if raw <= 1.0e-7 {
                expected = [0.0; 3];
            }
            let actual = [positive_linear_for_default_density_map(raw); 3];
            for channel in 0..3 {
                assert!(
                    (actual[channel] - expected[channel]).abs() < 1.0e-5,
                    "raw={raw}: actual={actual:?} expected={expected:?}"
                );
            }
        }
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
        let black_floor = [0.001, 0.0035, 0.014];
        for shadow_lift in [0.0f32, 0.50, 0.72, 1.0] {
            let params = PositivePreprocessParams {
                enabled: true,
                black_floor,
                wb_gain: [1.08, 0.98, 0.94],
                exposure_ev: 0.8,
                shadow_lift,
                highlight_rolloff: 0.75,
            };
            assert_eq!(
                apply_positive_preprocess([0.0, 0.0, 0.0], &params),
                [0.0, 0.0, 0.0]
            );
            let mut previous = -1.0f32;
            for step in 0..=200 {
                let input = step as f32 / 200.0;
                let output = apply_positive_preprocess([input, input, input], &params);
                assert!(output
                    .iter()
                    .all(|value| value.is_finite() && *value >= 0.0));
                let y = positive_luma(output);
                assert!(
                    y > previous,
                    "shadow_lift {shadow_lift} step {step}: {y} <= {previous}"
                );
                previous = y;
            }
            let bright = apply_positive_preprocess([2.5, 2.0, 1.5], &params);
            assert!(bright
                .iter()
                .all(|value| value.is_finite() && *value >= 0.0));
            assert!(positive_luma(bright) <= 1.0 + 1e-4);
        }
        let neutral_params = PositivePreprocessParams {
            enabled: true,
            black_floor: [0.0; 3],
            wb_gain: [1.0; 3],
            exposure_ev: 0.0,
            shadow_lift: 0.72,
            highlight_rolloff: 0.0,
        };
        let lifted = apply_positive_preprocess([0.02; 3], &neutral_params);
        let expected = 0.02 * (1.0 + 0.72 * 0.55 * (-0.02f32 / 0.075).exp());
        assert!(
            (lifted[0] - expected).abs() < 1.0e-6,
            "{lifted:?} != {expected}"
        );
    }

    #[test]
    fn positive_preprocess_black_floor_preserves_black_and_is_strictly_monotonic() {
        for shadow_lift in [0.0f32, 0.5, 0.75, 1.0] {
            let params = PositivePreprocessParams {
                enabled: true,
                black_floor: [0.001, 0.0035, 0.014],
                wb_gain: [1.06, 0.99, 0.94],
                exposure_ev: 1.0,
                shadow_lift,
                highlight_rolloff: 0.6,
            };
            assert_eq!(
                apply_positive_preprocess([0.0, 0.0, 0.0], &params),
                [0.0, 0.0, 0.0]
            );
            let mut previous = 0.0f32;
            for step in 1..=200 {
                let input = step as f32 / 200.0;
                let output = apply_positive_preprocess([input, input, input], &params);
                assert!(output
                    .iter()
                    .all(|value| value.is_finite() && *value >= 0.0));
                let y = positive_luma(output);
                assert!(
                    y > previous,
                    "black_floor shadow_lift {shadow_lift} step {step}: {y} <= {previous}"
                );
                previous = y;
            }
        }
    }

    #[test]
    fn positive_preprocess_black_floor_subtracts_per_channel_blue_flare() {
        let params = PositivePreprocessParams {
            enabled: true,
            black_floor: [0.001, 0.0035, 0.014],
            wb_gain: [1.0; 3],
            exposure_ev: 0.0,
            shadow_lift: 0.0,
            highlight_rolloff: 0.0,
        };
        let output = apply_positive_preprocess([0.001, 0.0035, 0.014], &params);
        assert_eq!(output, [0.0, 0.0, 0.0]);
        let residual = apply_positive_preprocess([0.002, 0.005, 0.016], &params);
        let expected = [
            (0.002 - 0.001) / (1.0 - 0.001),
            (0.005 - 0.0035) / (1.0 - 0.0035),
            (0.016 - 0.014) / (1.0 - 0.014),
        ];
        for channel in 0..3 {
            assert!((residual[channel] - expected[channel]).abs() < 1.0e-6);
        }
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
    fn neutral_wb_balances_blue_backlit_multicolor_scene() {
        let mut samples = Vec::new();
        for index in 0..600 {
            let value = 0.12 + 0.33 * index as f32 / 599.0;
            samples.push([value, value, value * 1.6]);
        }
        for index in 0..200 {
            let t = index as f32 / 199.0;
            samples.push([0.04 + 0.03 * t, 0.16 + 0.08 * t, (0.55 + 0.20 * t) * 1.6]);
        }
        for index in 0..200 {
            let t = index as f32 / 199.0;
            samples.push([0.55 + 0.15 * t, 0.36 + 0.10 * t, (0.06 + 0.02 * t) * 1.6]);
        }
        let (neutral_ratio, wb_gain) = neutral_wb_gain(&samples);
        assert!(neutral_ratio >= 0.02, "{neutral_ratio}");
        assert!(wb_gain[2] < 0.96, "{wb_gain:?}");
        assert!(wb_gain[0] > 1.02, "{wb_gain:?}");
        assert!(wb_gain
            .iter()
            .all(|value| (POSITIVE_WB_MIN_GAIN..=POSITIVE_WB_MAX_GAIN).contains(value)));
        let geometric = (wb_gain[0] * wb_gain[1] * wb_gain[2]).cbrt();
        assert!((geometric - 1.0).abs() < 0.02, "{geometric}");
    }

    #[test]
    fn analysis_after_matches_density_matrix_preprocess_chain() {
        let display_matrix = [
            0.82, 0.14, 0.04, //
            0.08, 0.84, 0.08, //
            0.03, 0.10, 0.87,
        ];
        let samples = (0..256)
            .map(|index| {
                let t = index as f32 / 255.0;
                let r = 0.06 + 0.30 * t;
                let g = 0.08 + 0.24 * (1.0 - t) + 0.02 * ((index * 7) % 13) as f32 / 13.0;
                let b = if index % 17 == 0 {
                    0.0
                } else {
                    0.10 + 0.20 * (((index * 37) % 256) as f32 / 255.0)
                };
                [r, g, b]
            })
            .collect::<Vec<_>>();
        let displayed = samples
            .iter()
            .map(|&raw| apply_matrix(raw, display_matrix))
            .collect::<Vec<_>>();
        for rgb in &displayed {
            let y = positive_luma(*rgb);
            assert!(y > 0.0008 && y < 0.98, "{y}");
        }
        let analysis = analyze_positive_samples(&samples, display_matrix).unwrap();
        assert_eq!(analysis.d_min, [0.0; 3]);
        assert_eq!(analysis.d_max, [3.0; 3]);
        let mapped = samples
            .iter()
            .map(|&raw| {
                let input_density = [
                    -raw[0].max(1.0e-6).log10(),
                    -raw[1].max(1.0e-6).log10(),
                    -raw[2].max(1.0e-6).log10(),
                ];
                let mut linear = map_positive_density_to_linear(
                    input_density,
                    analysis.d_min,
                    analysis.d_max,
                    [0.0; 3],
                );
                for channel in 0..3 {
                    if raw[channel] <= 1.0e-7 {
                        linear[channel] = 0.0;
                    }
                }
                apply_matrix(linear, display_matrix)
            })
            .collect::<Vec<_>>();
        let expected_before = luma_percentiles(mapped.iter().copied());
        for (label, actual, expected) in [
            ("p10", analysis.before.p10, expected_before.p10),
            ("p50", analysis.before.p50, expected_before.p50),
            ("p90", analysis.before.p90, expected_before.p90),
            ("p98", analysis.before.p98, expected_before.p98),
        ] {
            assert!(
                (actual - expected).abs() < 1.0e-6,
                "before {label}: {actual} != {expected}"
            );
        }
        let expected_after = luma_percentiles(
            mapped
                .iter()
                .map(|rgb| apply_positive_preprocess(*rgb, &analysis.params)),
        );
        for (label, actual, expected) in [
            ("p10", analysis.after.p10, expected_after.p10),
            ("p50", analysis.after.p50, expected_after.p50),
            ("p90", analysis.after.p90, expected_after.p90),
            ("p98", analysis.after.p98, expected_after.p98),
        ] {
            assert!(
                (actual - expected).abs() < 1.0e-6,
                "{label}: {actual} != {expected}"
            );
        }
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
        assert!(analysis.d_min.iter().all(|value| *value == 0.0));
        assert!(analysis.d_max.iter().all(|value| *value == 3.0));
        assert!((-0.5..=1.0).contains(&analysis.params.exposure_ev));
        assert!((0.0..=0.75).contains(&analysis.params.shadow_lift));
        assert!((0.0..=0.75).contains(&analysis.params.highlight_rolloff));
        assert!(analysis
            .params
            .wb_gain
            .iter()
            .all(|value| (0.85..=1.18).contains(value)));
        assert!(analysis
            .params
            .black_floor
            .iter()
            .all(|value| (0.0..=0.025).contains(value)));
        let geometric_mean =
            (analysis.params.wb_gain[0] * analysis.params.wb_gain[1] * analysis.params.wb_gain[2])
                .cbrt();
        assert!((geometric_mean - 1.0).abs() < 0.02, "{geometric_mean}");
    }

    #[test]
    fn high_key_frames_without_deep_shadows_keep_zero_black_floor() {
        let samples = (0..1024)
            .map(|index| {
                let t = index as f32 / 1023.0;
                [0.42 + 0.30 * t, 0.48 + 0.30 * t, 0.55 + 0.28 * t]
            })
            .collect::<Vec<_>>();
        let analysis =
            analyze_positive_samples(&samples, [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0])
                .unwrap();
        assert_eq!(analysis.params.black_floor, [0.0; 3]);
        assert_eq!(analysis.d_min, [0.0; 3]);
        assert_eq!(analysis.d_max, [3.0; 3]);
    }

    #[test]
    fn underexposed_blue_dmax_noise_estimates_channel_black_floor() {
        let mut samples = Vec::new();
        for index in 0..80 {
            let t = index as f32 / 79.0;
            samples.push([0.00055 + 0.0003 * t, 0.0027 + 0.0005 * t, 0.012 + 0.002 * t]);
        }
        for index in 0..944 {
            let t = index as f32 / 943.0;
            samples.push([0.035 + 0.22 * t, 0.055 + 0.24 * t, 0.12 + 0.30 * t]);
        }
        let analysis =
            analyze_positive_samples(&samples, [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0])
                .unwrap();
        let floor = analysis.params.black_floor;
        assert!(
            floor[2] > floor[0],
            "blue D-Max flare floor was not detected: {floor:?}"
        );
        assert!(floor[2] > 0.008, "{floor:?}");
        assert!(floor[0] < floor[2], "{floor:?}");
        let before = apply_positive_preprocess(
            [0.0006, 0.0028, 0.0125],
            &PositivePreprocessParams {
                enabled: true,
                highlight_rolloff: 0.0,
                shadow_lift: 0.0,
                exposure_ev: 0.0,
                wb_gain: [1.0; 3],
                black_floor: [0.0; 3],
            },
        );
        let after = apply_positive_preprocess([0.0006, 0.0028, 0.0125], &analysis.params);
        let before_blue_excess = before[2] - before[0];
        let after_blue_excess = after[2] - after[0];
        assert!(
            after_blue_excess < before_blue_excess * 0.25,
            "before={before:?} after={after:?} floor={floor:?}"
        );
        assert!(
            after[2] < 0.0025,
            "residual blue floor should be near black: {after:?}"
        );
    }
}
