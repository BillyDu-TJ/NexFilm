//! Lightweight optical polarity classifier for freshly imported previews.
//!
//! The classifier only answers one conservative question: is this preview
//! unmistakably a colour reversal (slide) frame? Anything ambiguous stays a
//! negative so real negatives are never mislabelled.

use crate::app_state::FilmPolarity;
use image::DynamicImage;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PolarityConfidence {
    High,
    Low,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PolarityEstimate {
    pub polarity: FilmPolarity,
    pub confidence: PolarityConfidence,
    pub reason: &'static str,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PolarityFeatures {
    pub bdr_luma: f32,
    pub dark_border_frac: f32,
    pub bright_border_frac: f32,
    pub ctr_luma: f32,
    pub rb_ratio: f32,
    pub gb_ratio: f32,
    pub orange_frac: f32,
    pub sat50: f32,
    pub sat90: f32,
    pub hue_diversity: f32,
}

const MIN_DIMENSION: u32 = 8;
const BORDER_FRACTION: f32 = 0.06;
const CENTER_START_PERCENT: u32 = 18;
const CENTER_END_PERCENT: u32 = 82;
const MIN_VALID_CENTER_PIXELS: usize = 16;

fn luma(r: f32, g: f32, b: f32) -> f32 {
    0.2126 * r + 0.7152 * g + 0.0722 * b
}

fn median(values: &mut [f32]) -> f32 {
    if values.is_empty() {
        return 0.0;
    }
    values.sort_unstable_by(f32::total_cmp);
    values[values.len() / 2]
}

fn quantile(values: &mut [f32], q: f32) -> f32 {
    if values.is_empty() {
        return 0.0;
    }
    values.sort_unstable_by(f32::total_cmp);
    let index = ((values.len() - 1) as f32 * q).round() as usize;
    values[index.min(values.len() - 1)]
}

pub fn extract_features_rgb(width: u32, height: u32, rgb: &[u8]) -> Option<PolarityFeatures> {
    if width < MIN_DIMENSION || height < MIN_DIMENSION {
        return None;
    }
    let pixel_count = width as usize * height as usize;
    if rgb.len() < pixel_count * 3 {
        return None;
    }

    let border_x = ((width as f32 * BORDER_FRACTION).ceil() as u32).clamp(1, width / 4);
    let border_y = ((height as f32 * BORDER_FRACTION).ceil() as u32).clamp(1, height / 4);
    let center_x0 = width * CENTER_START_PERCENT / 100;
    let center_x1 = width * CENTER_END_PERCENT / 100;
    let center_y0 = height * CENTER_START_PERCENT / 100;
    let center_y1 = height * CENTER_END_PERCENT / 100;
    if center_x1 <= center_x0 || center_y1 <= center_y0 {
        return None;
    }

    let mut border_lumas: Vec<f32> = Vec::new();
    let mut center_all: Vec<[f32; 3]> = Vec::new();
    let mut center_valid: Vec<[f32; 3]> = Vec::new();

    for y in 0..height {
        for x in 0..width {
            let offset = (y as usize * width as usize + x as usize) * 3;
            let r = rgb[offset] as f32 / 255.0;
            let g = rgb[offset + 1] as f32 / 255.0;
            let b = rgb[offset + 2] as f32 / 255.0;
            let y_luma = luma(r, g, b);
            if x < border_x || x >= width - border_x || y < border_y || y >= height - border_y {
                border_lumas.push(y_luma);
            }
            if x >= center_x0 && x < center_x1 && y >= center_y0 && y < center_y1 {
                let pixel = [r, g, b];
                center_all.push(pixel);
                if y_luma > 0.05 && y_luma < 0.95 {
                    center_valid.push(pixel);
                }
            }
        }
    }
    if border_lumas.is_empty() || center_all.is_empty() {
        return None;
    }

    let dark_border_frac = border_lumas.iter().filter(|value| **value < 0.12).count() as f32
        / border_lumas.len() as f32;
    let bright_border_frac = border_lumas.iter().filter(|value| **value > 0.45).count() as f32
        / border_lumas.len() as f32;
    let bdr_luma = median(&mut border_lumas);

    let center_pixels = if center_valid.len() >= MIN_VALID_CENTER_PIXELS {
        &center_valid
    } else {
        &center_all
    };

    let mut r_values: Vec<f32> = Vec::with_capacity(center_pixels.len());
    let mut g_values: Vec<f32> = Vec::with_capacity(center_pixels.len());
    let mut b_values: Vec<f32> = Vec::with_capacity(center_pixels.len());
    let mut luma_values: Vec<f32> = Vec::with_capacity(center_pixels.len());
    let mut saturations: Vec<f32> = Vec::with_capacity(center_pixels.len());
    let mut orange_count = 0usize;
    let mut cos_sum = 0.0f64;
    let mut sin_sum = 0.0f64;
    let mut saturated_count = 0usize;

    for pixel in center_pixels {
        let [r, g, b] = *pixel;
        r_values.push(r);
        g_values.push(g);
        b_values.push(b);
        luma_values.push(luma(r, g, b));

        let max_channel = r.max(g).max(b);
        let min_channel = r.min(g).min(b);
        let saturation = if max_channel > 1.0e-6 {
            (max_channel - min_channel) / max_channel
        } else {
            0.0
        };
        saturations.push(saturation);

        if r > g + 0.03 && g > b + 0.02 && (r - b) > 0.12 {
            orange_count += 1;
        }
        if saturation > 0.15 {
            let angle = (r - g).atan2(0.5 * (r + g) - b);
            cos_sum += angle.cos() as f64;
            sin_sum += angle.sin() as f64;
            saturated_count += 1;
        }
    }

    let center_count = center_pixels.len() as f32;
    let r_med = median(&mut r_values);
    let g_med = median(&mut g_values);
    let b_med = median(&mut b_values);
    let ctr_luma = median(&mut luma_values);
    let rb_ratio = r_med / b_med.max(1.0e-3);
    let gb_ratio = g_med / b_med.max(1.0e-3);
    let orange_frac = orange_count as f32 / center_count;
    let sat50 = quantile(&mut saturations, 0.50);
    let sat90 = quantile(&mut saturations, 0.90);
    let hue_diversity = if saturated_count == 0 {
        0.0
    } else {
        let mean_cos = cos_sum / saturated_count as f64;
        let mean_sin = sin_sum / saturated_count as f64;
        let resultant = (mean_cos * mean_cos + mean_sin * mean_sin).sqrt();
        (1.0 - resultant) as f32
    };

    Some(PolarityFeatures {
        bdr_luma,
        dark_border_frac,
        bright_border_frac,
        ctr_luma,
        rb_ratio,
        gb_ratio,
        orange_frac,
        sat50,
        sat90,
        hue_diversity,
    })
}

pub fn classify_features(features: &PolarityFeatures) -> PolarityEstimate {
    let negative_low = |reason| PolarityEstimate {
        polarity: FilmPolarity::Negative,
        confidence: PolarityConfidence::Low,
        reason,
    };
    let negative_high = |reason| PolarityEstimate {
        polarity: FilmPolarity::Negative,
        confidence: PolarityConfidence::High,
        reason,
    };
    let positive_high = |reason| PolarityEstimate {
        polarity: FilmPolarity::Positive,
        confidence: PolarityConfidence::High,
        reason,
    };

    // Monochrome / nearly colourless frames are never auto-promoted.
    if features.sat90 < 0.25 {
        return negative_low("achromatic_conservative");
    }

    // Orange-mask evidence or a tightly clustered chroma direction is the
    // signature of a colour negative. A strong mask with concentrated hue is
    // high-confidence negative; borderline cases stay low-confidence.
    let orange_mask = features.orange_frac >= 0.25 || features.rb_ratio >= 1.35;
    if orange_mask || features.hue_diversity < 0.05 {
        if orange_mask && features.hue_diversity < 0.05 {
            return negative_high("orange_mask");
        }
        return negative_low("colour_cast_conservative");
    }

    // Rule 1: standard reversal scan with a dark film border.
    if features.dark_border_frac >= 0.55
        && features.bdr_luma <= 0.12
        && features.ctr_luma > features.bdr_luma + 0.015
        && features.orange_frac < 0.20
        && features.rb_ratio < 1.30
        && features.hue_diversity >= 0.06
        && features.sat90 >= 0.30
    {
        return positive_high("dark_border_reversal");
    }

    // Rule 2: cropped colour reversal without a dark border. Stricter hue,
    // saturation and cast limits keep unusual scanner negatives safe.
    if features.bright_border_frac < 0.45
        && features.bdr_luma < 0.45
        && features.orange_frac < 0.12
        && features.rb_ratio < 1.25
        && features.gb_ratio < 1.25
        && features.hue_diversity >= 0.30
        && features.sat90 >= 0.45
    {
        return positive_high("borderless_colour_reversal");
    }

    negative_low("low_confidence_conservative")
}

pub fn estimate_polarity_rgb(width: u32, height: u32, rgb: &[u8]) -> PolarityEstimate {
    match extract_features_rgb(width, height, rgb) {
        Some(features) => classify_features(&features),
        None => PolarityEstimate {
            polarity: FilmPolarity::Negative,
            confidence: PolarityConfidence::Low,
            reason: "invalid_preview",
        },
    }
}

pub fn estimate_polarity(image: &DynamicImage) -> PolarityEstimate {
    let rgb = image.to_rgb8();
    estimate_polarity_rgb(rgb.width(), rgb.height(), rgb.as_raw())
}

/// Decode the preview at import resolution and classify it in memory.
pub fn estimate_polarity_from_encoded_preview(bytes: &[u8]) -> PolarityEstimate {
    let Ok(image) = image::load_from_memory(bytes) else {
        return PolarityEstimate {
            polarity: FilmPolarity::Negative,
            confidence: PolarityConfidence::Low,
            reason: "preview_decode_failed",
        };
    };
    let long_edge = image.width().max(image.height());
    if long_edge > 320 {
        let scale = 320.0 / long_edge as f32;
        let width = ((image.width() as f32 * scale).round() as u32).max(MIN_DIMENSION);
        let height = ((image.height() as f32 * scale).round() as u32).max(MIN_DIMENSION);
        let resized = image.resize_exact(width, height, image::imageops::FilterType::Triangle);
        estimate_polarity(&resized)
    } else {
        estimate_polarity(&image)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn image_with<F>(width: u32, height: u32, mut pixel: F) -> Vec<u8>
    where
        F: FnMut(u32, u32) -> [u8; 3],
    {
        let mut rgb = vec![0u8; width as usize * height as usize * 3];
        for y in 0..height {
            for x in 0..width {
                let value = pixel(x, y);
                let offset = (y as usize * width as usize + x as usize) * 3;
                rgb[offset..offset + 3].copy_from_slice(&value);
            }
        }
        rgb
    }

    fn in_border(x: u32, y: u32, width: u32, height: u32) -> bool {
        let bx = ((width as f32 * BORDER_FRACTION).ceil() as u32).clamp(1, width / 4);
        let by = ((height as f32 * BORDER_FRACTION).ceil() as u32).clamp(1, height / 4);
        x < bx || x >= width - bx || y < by || y >= height - by
    }

    fn palette(x: u32, y: u32) -> [u8; 3] {
        const COLORS: [[u8; 3]; 8] = [
            [140, 60, 60],
            [60, 140, 60],
            [60, 60, 140],
            [140, 140, 60],
            [60, 140, 140],
            [140, 60, 140],
            [105, 120, 85],
            [110, 105, 140],
        ];
        let index = ((x / 12) + (y / 12) * 3) as usize % COLORS.len();
        COLORS[index]
    }

    fn black_border_positive() -> Vec<u8> {
        let (width, height) = (320, 320);
        image_with(width, height, |x, y| {
            if in_border(x, y, width, height) {
                [0, 0, 0]
            } else {
                palette(x, y)
            }
        })
    }

    #[test]
    fn standard_black_border_reversal_is_high_confidence_positive() {
        let rgb = black_border_positive();
        let estimate = estimate_polarity_rgb(320, 320, &rgb);
        let features = extract_features_rgb(320, 320, &rgb).unwrap();
        assert_eq!(estimate.polarity, FilmPolarity::Positive, "{features:?}");
        assert_eq!(
            estimate.confidence,
            PolarityConfidence::High,
            "{features:?}"
        );
        assert_eq!(estimate.reason, "dark_border_reversal");
    }

    #[test]
    fn borderless_saturated_colour_reversal_is_high_confidence_positive() {
        let (width, height) = (320, 320);
        let rgb = image_with(width, height, |x, y| palette(x + 5, y + 9));
        let estimate = estimate_polarity_rgb(width, height, &rgb);
        let features = extract_features_rgb(width, height, &rgb).unwrap();
        assert_eq!(estimate.polarity, FilmPolarity::Positive, "{features:?}");
        assert_eq!(
            estimate.confidence,
            PolarityConfidence::High,
            "{features:?}"
        );
        assert_eq!(estimate.reason, "borderless_colour_reversal");
    }

    #[test]
    fn orange_mask_negative_is_never_promoted() {
        let (width, height) = (320, 320);
        let rgb = image_with(width, height, |x, y| {
            let variation = ((x + y) % 24) as u8;
            [205 + variation / 4, 130 + variation / 2, 55 + variation]
        });
        let estimate = estimate_polarity_rgb(width, height, &rgb);
        let features = extract_features_rgb(width, height, &rgb).unwrap();
        assert_eq!(estimate.polarity, FilmPolarity::Negative, "{features:?}");
        assert_eq!(estimate.reason, "orange_mask");
    }

    #[test]
    fn orange_negative_with_black_holder_is_never_promoted() {
        let (width, height) = (320, 320);
        let rgb = image_with(width, height, |x, y| {
            if in_border(x, y, width, height) {
                [4, 4, 4]
            } else {
                let variation = ((x * 3 + y) % 30) as u8;
                [200 + variation / 3, 128 + variation / 2, 50 + variation]
            }
        });
        let estimate = estimate_polarity_rgb(width, height, &rgb);
        let features = extract_features_rgb(width, height, &rgb).unwrap();
        assert_eq!(estimate.polarity, FilmPolarity::Negative, "{features:?}");
    }

    #[test]
    fn monochrome_negative_stays_low_confidence_negative() {
        let (width, height) = (320, 320);
        let rgb = image_with(width, height, |x, y| {
            let value = (40 + (x + y) % 180) as u8;
            [value, value, value]
        });
        let estimate = estimate_polarity_rgb(width, height, &rgb);
        let features = extract_features_rgb(width, height, &rgb).unwrap();
        assert_eq!(estimate.polarity, FilmPolarity::Negative, "{features:?}");
        assert_eq!(estimate.confidence, PolarityConfidence::Low);
        assert_eq!(estimate.reason, "achromatic_conservative");
    }

    #[test]
    fn cyan_cast_bright_border_negative_is_never_promoted() {
        let (width, height) = (320, 320);
        let rgb = image_with(width, height, |x, y| {
            if in_border(x, y, width, height) {
                [120, 190, 185]
            } else {
                let variation = ((x * 2 + y * 3) % 20) as u8;
                [35 + variation / 4, 155 + variation, 150 + variation]
            }
        });
        let estimate = estimate_polarity_rgb(width, height, &rgb);
        let features = extract_features_rgb(width, height, &rgb).unwrap();
        assert_eq!(estimate.polarity, FilmPolarity::Negative, "{features:?}");
    }

    #[test]
    fn pure_sunset_red_orange_scene_stays_low_confidence_negative() {
        let (width, height) = (320, 320);
        let rgb = image_with(width, height, |x, y| {
            // Warm sunset gradient with a dusky violet band inside the centre
            // region so hues vary, yet orange/red still dominates the frame.
            if y >= height * 18 / 100 && y < height * 30 / 100 {
                [60, 40, 150]
            } else {
                let t = x as f32 / width as f32;
                let r = 245.0;
                let g = 70.0 + 130.0 * t;
                let b = 25.0 + 30.0 * t;
                [r as u8, g as u8, b as u8]
            }
        });
        let estimate = estimate_polarity_rgb(width, height, &rgb);
        let features = extract_features_rgb(width, height, &rgb).unwrap();
        assert_eq!(estimate.polarity, FilmPolarity::Negative, "{features:?}");
        assert_eq!(estimate.confidence, PolarityConfidence::Low, "{features:?}");
    }
}
