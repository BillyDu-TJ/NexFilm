//! Single-row film strip detection for the Virtual Subframe workbench.
//!
//! The detector intentionally targets one horizontal or vertical 1×N strip.
//! It estimates the strip tilt, projects texture across the short axis, finds
//! the inter-frame gaps, and returns normalized upright frame rectangles.

use crate::app_state::SourceRegion;
use image::{DynamicImage, GrayImage, Luma};
use imageproc::geometric_transformations::{rotate_about_center, Interpolation};
use serde::Serialize;

const MAX_ANALYSIS_EDGE: u32 = 1800;
const MAX_FRAMES: usize = 12;

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct StripFrameRegion {
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
    pub angle_degrees: f32,
}

impl StripFrameRegion {
    pub fn to_source_region(
        &self,
        frame_index: u32,
        parent_frame_id: Option<String>,
    ) -> SourceRegion {
        SourceRegion {
            x: self.x,
            y: self.y,
            width: self.width,
            height: self.height,
            angle_degrees: self.angle_degrees,
            parent_frame_id,
            frame_index: Some(frame_index),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct StripDetection {
    pub axis: String,
    pub angle_degrees: f32,
    pub source_width: u32,
    pub source_height: u32,
    pub frames: Vec<StripFrameRegion>,
}

pub fn strip_pitch_ratio(format: &str) -> f32 {
    let value = format.trim().to_ascii_lowercase();
    if value == "135" || value == "35mm" || value == "35 mm" {
        1.085
    } else if value.starts_with("135 half") || value == "half-frame" {
        0.545
    } else if value == "aps" {
        1.26
    } else if value.starts_with("120 (645)") {
        0.74
    } else if value.starts_with("120 (6x6)") {
        1.0
    } else if value.starts_with("120 (6x7)") {
        1.25
    } else if value.starts_with("120 (6x9)") {
        1.5
    } else if value.starts_with("120 (6x12)") {
        2.0
    } else if value.starts_with("120 (6x17)") {
        3.0
    } else {
        1.0
    }
}

pub fn format_gate_aspect(format: &str) -> f32 {
    let value = format.trim().to_ascii_lowercase();
    if value == "135" || value == "35mm" || value == "35 mm" {
        1.5
    } else if value.starts_with("135 half") {
        1.0
    } else if value == "aps" {
        1.5
    } else if value.starts_with("120 (645)") {
        1.333
    } else if value.starts_with("120 (6x6)") {
        1.0
    } else if value.starts_with("120 (6x7)") {
        1.167
    } else if value.starts_with("120 (6x9)") {
        1.5
    } else if value.starts_with("120 (6x12)") {
        2.0
    } else if value.starts_with("120 (6x17)") {
        2.833
    } else if value == "4x5" {
        1.25
    } else if value == "5x7" {
        1.4
    } else if value == "8x10" {
        1.25
    } else {
        1.5
    }
}

/// Fraction of the film width occupied by the rebate/sprocket bands on each
/// side of the actual frame. A 135 scan shows roughly 35 mm of film but only
/// 24 mm of picture, while 120 roll film is almost all gate.
pub fn format_rebate_inset(format: &str) -> f32 {
    let value = format.trim().to_ascii_lowercase();
    if value == "135" || value == "35mm" || value == "35 mm" || value.starts_with("135 half") {
        0.15
    } else if value == "aps" {
        0.06
    } else {
        0.02
    }
}

fn analysis_image(image: &DynamicImage) -> DynamicImage {
    let (width, height) = (image.width(), image.height());
    let long_edge = width.max(height);
    if long_edge <= MAX_ANALYSIS_EDGE {
        return image.clone();
    }
    let scale = MAX_ANALYSIS_EDGE as f32 / long_edge as f32;
    image.resize_exact(
        (width as f32 * scale).round().max(1.0) as u32,
        (height as f32 * scale).round().max(1.0) as u32,
        image::imageops::FilterType::Triangle,
    )
}

fn projection_score(gray: &image::GrayImage, horizontal: bool) -> f32 {
    let (width, height) = gray.dimensions();
    let (axis_len, perp_len) = if horizontal {
        (width as usize, height as usize)
    } else {
        (height as usize, width as usize)
    };
    if axis_len < 4 || perp_len < 4 {
        return 0.0;
    }
    let perp_start = (perp_len as f32 * 0.08).floor() as usize;
    let perp_end = (perp_len as f32 * 0.92).ceil() as usize;
    let mut profile = vec![0.0f32; axis_len];
    for axis in 0..axis_len {
        let mut sum = 0.0f32;
        let mut count = 0usize;
        for perp in perp_start..perp_end.min(perp_len) {
            let (x, y) = if horizontal {
                (axis as u32, perp as u32)
            } else {
                (perp as u32, axis as u32)
            };
            sum += gray.get_pixel(x, y).0[0] as f32 / 255.0;
            count += 1;
        }
        profile[axis] = if count == 0 { 0.0 } else { sum / count as f32 };
    }
    let mut score = 0.0f32;
    for index in 1..profile.len() {
        let slope = (profile[index] - profile[index - 1]).abs();
        score += slope * slope;
    }
    score
}

fn estimate_tilt(image: &DynamicImage, horizontal: bool) -> f32 {
    let gray = analysis_image(image).to_luma8();
    let (width, height) = gray.dimensions();
    let mut best_angle = 0.0f32;
    let mut best_score = 0.0f32;
    for step in -10..=10 {
        let tilt = step as f32 * 0.5;
        let corrected = if tilt.abs() < 0.01 {
            gray.clone()
        } else {
            rotate_about_center(
                &gray,
                (-tilt).to_radians(),
                Interpolation::Bilinear,
                Luma([0u8]),
            )
        };
        let score = projection_score(&corrected, horizontal);
        if score > best_score {
            best_score = score;
            best_angle = tilt;
        }
    }
    if best_angle.abs() < 0.35 || width.min(height) < 32 {
        0.0
    } else {
        best_angle
    }
}

fn smooth(values: &[f32], radius: usize) -> Vec<f32> {
    if evidence_finite(values).is_none() {
        return values.to_vec();
    }
    let mut output = vec![0.0f32; values.len()];
    for index in 0..values.len() {
        let start = index.saturating_sub(radius);
        let end = (index + radius + 1).min(values.len());
        let slice = &values[start..end];
        output[index] = slice.iter().copied().sum::<f32>() / slice.len().max(1) as f32;
    }
    output
}

fn evidence_finite(values: &[f32]) -> Option<()> {
    values.iter().all(|value| value.is_finite()).then_some(())
}

fn percentile(values: &[f32], percentile: f32) -> f32 {
    if values.is_empty() {
        return 0.0;
    }
    let mut sorted = values.to_vec();
    sorted.sort_by(|left, right| left.total_cmp(right));
    let index = ((sorted.len() - 1) as f32 * percentile.clamp(0.0, 1.0)).round() as usize;
    sorted[index]
}

fn otsu_threshold(values: &[f32]) -> f32 {
    if values.is_empty() {
        return 0.0;
    }
    let maximum = values.iter().copied().fold(0.0f32, f32::max).max(1.0e-6);
    let bins = 64usize;
    let mut histogram = vec![0u32; bins];
    for value in values {
        let index = ((value / maximum).clamp(0.0, 0.999_999) * bins as f32) as usize;
        histogram[index] += 1;
    }
    let total = values.len() as f64;
    let sum = histogram
        .iter()
        .enumerate()
        .map(|(index, count)| index as f64 * *count as f64)
        .sum::<f64>();
    let mut background_weight = 0.0f64;
    let mut background_sum = 0.0f64;
    let mut best_variance = -1.0f64;
    let mut best_index = bins / 2;
    for index in 0..bins {
        background_weight += histogram[index] as f64;
        if background_weight <= 0.0 {
            continue;
        }
        let foreground_weight = total - background_weight;
        if foreground_weight <= 0.0 {
            break;
        }
        background_sum += index as f64 * histogram[index] as f64;
        let background_mean = background_sum / background_weight;
        let foreground_mean = (sum - background_sum) / foreground_weight;
        let variance =
            background_weight * foreground_weight * (background_mean - foreground_mean).powi(2);
        if variance > best_variance {
            best_variance = variance;
            best_index = index;
        }
    }
    (best_index as f32 + 0.5) / bins as f32 * maximum
}

fn normalized_profile(values: &[f32]) -> Vec<f32> {
    let peak = percentile(values, 0.95).max(1.0e-6);
    values
        .iter()
        .map(|value| (value / peak).clamp(0.0, 4.0))
        .collect()
}

fn content_profile(gray: &GrayImage, horizontal: bool) -> (Vec<f32>, Vec<f32>, usize, usize) {
    let (width, height) = gray.dimensions();
    let (axis_len, perp_len) = if horizontal {
        (width as usize, height as usize)
    } else {
        (height as usize, width as usize)
    };
    let perp_start = (perp_len as f32 * 0.08).floor() as usize;
    let perp_end = (perp_len as f32 * 0.92).ceil() as usize;
    let mut texture = vec![0.0f32; axis_len];
    let mut gradient = vec![0.0f32; axis_len];
    let mut profile = vec![0.0f32; axis_len];
    for axis in 0..axis_len {
        let mut sum = 0.0f32;
        let mut sum_sq = 0.0f32;
        let mut count = 0usize;
        for perp in perp_start..perp_end.min(perp_len) {
            let (x, y) = if horizontal {
                (axis as u32, perp as u32)
            } else {
                (perp as u32, axis as u32)
            };
            let value = gray.get_pixel(x, y).0[0] as f32 / 255.0;
            sum += value;
            sum_sq += value * value;
            count += 1;
        }
        if count > 0 {
            let mean = sum / count as f32;
            profile[axis] = mean;
            texture[axis] = (sum_sq / count as f32 - mean * mean).max(0.0).sqrt();
        }
    }
    for axis in 0..axis_len {
        let left = profile[axis.saturating_sub(1)];
        let right = profile[(axis + 1).min(axis_len.saturating_sub(1))];
        gradient[axis] = (right - left).abs();
    }
    let texture = normalized_profile(&smooth(&texture, 2));
    let gradient = normalized_profile(&smooth(&gradient, 1));
    let score = texture
        .iter()
        .zip(gradient.iter())
        .map(|(texture, gradient)| texture * 0.65 + gradient * 0.35)
        .collect::<Vec<_>>();
    (smooth(&score, 2), profile, axis_len, perp_len)
}

fn fill_short_gaps(mask: &mut [bool], maximum_gap: usize) {
    let mut index = 0usize;
    while index < mask.len() {
        if mask[index] {
            index += 1;
            continue;
        }
        let start = index;
        while index < mask.len() && !mask[index] {
            index += 1;
        }
        if start > 0 && index < mask.len() && index - start <= maximum_gap {
            mask[start..index].fill(true);
        }
    }
}

fn runs(mask: &[bool], minimum_len: usize) -> Vec<(usize, usize)> {
    let mut output = Vec::new();
    let mut index = 0usize;
    while index < mask.len() {
        if !mask[index] {
            index += 1;
            continue;
        }
        let start = index;
        while index < mask.len() && mask[index] {
            index += 1;
        }
        if index - start >= minimum_len {
            output.push((start, index));
        }
    }
    output
}

fn fallback_runs(axis_len: usize, perp_len: usize, pitch_ratio: f32) -> Vec<(usize, usize)> {
    let expected = (perp_len as f32 * pitch_ratio.max(0.25)).max(1.0) as usize;
    let count =
        ((axis_len as f32 / (expected as f32 * 1.06)).round() as usize).clamp(1, MAX_FRAMES);
    let gap = (expected as f32 * 0.04).round().max(1.0) as usize;
    let usable = axis_len.saturating_sub(gap.saturating_mul(count.saturating_sub(1)));
    let frame_len = (usable / count).max(1);
    (0..count)
        .map(|index| {
            let start = index * (frame_len + gap);
            (
                start.min(axis_len.saturating_sub(1)),
                (start + frame_len).min(axis_len),
            )
        })
        .filter(|(start, end)| end > start)
        .collect()
}

fn refine_with_dynamic_programming(
    score: &[f32],
    count: usize,
    expected_len: usize,
    axis_len: usize,
) -> Vec<(usize, usize)> {
    if count == 0 || expected_len == 0 || axis_len < count {
        return Vec::new();
    }
    let minimum = ((expected_len as f32 * 0.58) as usize).max(1);
    let maximum = ((expected_len as f32 * 1.55) as usize)
        .max(minimum + 1)
        .min(axis_len);
    let mut prefix = vec![0.0f32; score.len() + 1];
    for (index, value) in score.iter().enumerate() {
        prefix[index + 1] = prefix[index] + value;
    }
    let mut previous = vec![f32::NEG_INFINITY; axis_len + 1];
    let mut parents = vec![vec![0usize; axis_len + 1]; count + 1];
    previous[0] = 0.0;
    for segment in 1..=count {
        let mut current = vec![f32::NEG_INFINITY; axis_len + 1];
        for end in 0..=axis_len {
            for width in minimum..=maximum {
                if width > end {
                    break;
                }
                let start = end - width;
                if !previous[start].is_finite() {
                    continue;
                }
                let content = prefix[end] - prefix[start];
                let size_penalty = ((width as f32 - expected_len as f32).abs()
                    / expected_len.max(1) as f32)
                    * 0.18
                    * width as f32;
                let candidate = previous[start] + content - size_penalty;
                if candidate > current[end] {
                    current[end] = candidate;
                    parents[segment][end] = start;
                }
            }
        }
        previous = current;
    }
    if !previous[axis_len].is_finite() {
        return Vec::new();
    }
    let mut boundaries = vec![axis_len];
    let mut end = axis_len;
    for segment in (1..=count).rev() {
        end = parents[segment][end];
        boundaries.push(end);
    }
    boundaries.reverse();
    boundaries
        .windows(2)
        .map(|pair| (pair[0], pair[1]))
        .collect()
}

fn upright_runs(
    gray: &GrayImage,
    horizontal: bool,
    pitch_ratio: f32,
) -> (Vec<(usize, usize)>, Vec<f32>, usize, usize) {
    let (score, _profile, axis_len, perp_len) = content_profile(gray, horizontal);
    let threshold = otsu_threshold(&score).max(0.02);
    let expected = (perp_len as f32 * pitch_ratio.max(0.25)).max(1.0) as usize;
    let mut mask = score
        .iter()
        .map(|value| *value > threshold)
        .collect::<Vec<_>>();
    fill_short_gaps(
        &mut mask,
        (expected as f32 * 0.025).round().max(1.0) as usize,
    );
    let mut detected = runs(&mask, (expected as f32 * 0.35).max(2.0) as usize);
    detected.retain(|(start, end)| {
        let width = end.saturating_sub(*start);
        width <= (expected as f32 * 1.85).round().max(2.0) as usize
    });
    if detected.is_empty() || detected.len() > MAX_FRAMES {
        detected = fallback_runs(axis_len, perp_len, pitch_ratio);
    }
    if detected.len() > 1 {
        let expected_gap = (expected as f32 * 0.04).round().max(1.0) as usize;
        let mut merged: Vec<(usize, usize)> = Vec::new();
        for run in detected {
            if let Some(previous) = merged.last_mut() {
                if run.0.saturating_sub(previous.1) <= expected_gap {
                    previous.1 = run.1;
                    continue;
                }
            }
            merged.push(run);
        }
        detected = merged;
    }

    // The projection mask gives the frame count and coarse ends. DP keeps the
    // same count while rebalancing the cuts against the texture profile and the
    // roll's physical frame pitch.
    let expected_len = if detected.is_empty() {
        expected
    } else {
        detected
            .iter()
            .map(|(start, end)| end - start)
            .sum::<usize>()
            / detected.len()
    };
    if !detected.is_empty() {
        let refined =
            refine_with_dynamic_programming(&score, detected.len(), expected_len, axis_len);
        if refined.len() == detected.len()
            && refined
                .iter()
                .all(|(start, end)| end > start && *end <= axis_len)
        {
            detected = refined;
        }
    }
    (detected, score, axis_len, perp_len)
}

fn map_upright_region_to_source(
    start: usize,
    end: usize,
    axis_len: usize,
    perp_len: usize,
    horizontal: bool,
    tilt: f32,
    axis_inset: f32,
    perpendicular_inset: f32,
) -> StripFrameRegion {
    let inset = axis_inset.clamp(0.0, 0.20);
    let perpendicular_inset = perpendicular_inset.clamp(0.0, 0.35);
    let start_f = start as f32 / axis_len.max(1) as f32;
    let end_f = end as f32 / axis_len.max(1) as f32;
    let low = start_f + (end_f - start_f) * inset;
    let high = end_f - (end_f - start_f) * inset;
    let perp_low = perpendicular_inset;
    let perp_high = 1.0 - perpendicular_inset;
    let center_axis = (low + high) * 0.5;
    let radians = tilt.to_radians();
    let (sin, cos) = radians.sin_cos();
    // Rotation must happen in source-pixel space. Using normalized coordinates
    // here stretches the perpendicular displacement by the scan aspect ratio.
    let (upright_dx, upright_dy) = if horizontal {
        ((center_axis - 0.5) * axis_len as f32, 0.0)
    } else {
        (0.0, (center_axis - 0.5) * axis_len as f32)
    };
    let source_dx = upright_dx * cos - upright_dy * sin;
    let source_dy = upright_dx * sin + upright_dy * cos;
    let (source_width, source_height) = if horizontal {
        (axis_len, perp_len)
    } else {
        (perp_len, axis_len)
    };
    let source_center_x = 0.5 + source_dx / source_width.max(1) as f32;
    let source_center_y = 0.5 + source_dy / source_height.max(1) as f32;
    let frame_perp = (perp_high - perp_low).max(0.01);
    let frame_axis = (high - low).max(0.01);
    let (width, height) = if horizontal {
        (frame_axis, frame_perp)
    } else {
        (frame_perp, frame_axis)
    };
    StripFrameRegion {
        x: (source_center_x - width * 0.5).clamp(0.0, (1.0 - width).max(0.0)),
        y: (source_center_y - height * 0.5).clamp(0.0, (1.0 - height).max(0.0)),
        width,
        height,
        angle_degrees: tilt,
    }
}

pub fn detect_strip_frames(
    image: &DynamicImage,
    pitch_ratio: f32,
    safe_inset: f32,
) -> Result<StripDetection, String> {
    detect_strip_frames_with_insets(image, pitch_ratio, safe_inset, safe_inset)
}

pub fn detect_strip_frames_with_insets(
    image: &DynamicImage,
    pitch_ratio: f32,
    safe_inset: f32,
    perpendicular_inset: f32,
) -> Result<StripDetection, String> {
    let (source_width, source_height) = (image.width(), image.height());
    if source_width == 0 || source_height == 0 {
        return Err("The strip has no pixels.".to_string());
    }
    let horizontal = source_width >= source_height;
    let analysis = analysis_image(image);
    let tilt = estimate_tilt(&analysis, horizontal);
    let gray = analysis.to_luma8();
    let upright = if tilt.abs() < 0.01 {
        gray
    } else {
        rotate_about_center(
            &gray,
            (-tilt).to_radians(),
            Interpolation::Bilinear,
            Luma([0u8]),
        )
    };
    let (detected, _score, axis_len, perp_len) = upright_runs(&upright, horizontal, pitch_ratio);
    if detected.is_empty() {
        return Err("No film frames were found in this strip.".to_string());
    }
    let frames = detected
        .into_iter()
        .map(|(start, end)| {
            map_upright_region_to_source(
                start,
                end,
                axis_len,
                perp_len,
                horizontal,
                tilt,
                safe_inset,
                perpendicular_inset,
            )
        })
        .collect::<Vec<_>>();
    Ok(StripDetection {
        axis: if horizontal {
            "horizontal".to_string()
        } else {
            "vertical".to_string()
        },
        angle_degrees: tilt,
        source_width,
        source_height,
        frames,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{DynamicImage, Rgb, RgbImage};

    fn synthetic_strip(horizontal: bool, frame_count: u32, rotated: bool) -> DynamicImage {
        let frame_width = 120u32;
        let frame_height = 80u32;
        let gap = 12u32;
        let (width, height) = if horizontal {
            (frame_count * (frame_width + gap) + gap, 120)
        } else {
            (120, frame_count * (frame_height + gap) + gap)
        };
        let mut image = RgbImage::from_pixel(width, height, Rgb([4, 4, 4]));
        for index in 0..frame_count {
            let offset = gap
                + index
                    * (if horizontal {
                        frame_width + gap
                    } else {
                        frame_height + gap
                    });
            for y in 0..if horizontal { 100 } else { frame_height } {
                for x in 0..if horizontal { frame_width } else { 100 } {
                    let image_x = if horizontal { offset + x } else { 10 + x };
                    let image_y = if horizontal { 10 + y } else { offset + y };
                    let value = if (x / 8 + y / 8) % 2 == 0 { 210 } else { 95 };
                    image.put_pixel(image_x, image_y, Rgb([value, value, value]));
                }
            }
        }
        let image = DynamicImage::ImageRgb8(image);
        if !rotated {
            return image;
        }
        let rotated = rotate_about_center(
            &image.to_rgb8(),
            2.0f32.to_radians(),
            Interpolation::Bilinear,
            Rgb([4, 4, 4]),
        );
        DynamicImage::ImageRgb8(rotated)
    }

    #[test]
    fn detects_four_horizontal_frames() {
        let detection = detect_strip_frames(&synthetic_strip(true, 4, false), 1.085, 0.02).unwrap();
        assert_eq!(detection.frames.len(), 4);
        assert_eq!(detection.axis, "horizontal");
        assert!(detection.frames.iter().all(|frame| frame.width > 0.1));
        assert!(detection
            .frames
            .windows(2)
            .all(|pair| pair[0].x < pair[1].x));
    }

    #[test]
    fn detects_vertical_strip_and_tilt() {
        let detection = detect_strip_frames(&synthetic_strip(false, 3, true), 1.0, 0.02).unwrap();
        assert_eq!(detection.frames.len(), 3);
        assert_eq!(detection.axis, "vertical");
        assert!(detection.angle_degrees.abs() >= 1.0);
    }

    #[test]
    fn tilted_region_centers_rotate_in_source_pixel_space() {
        let axis_len = 6000;
        let perp_len = 1000;
        let tilt = 3.0f32;
        let first =
            map_upright_region_to_source(0, 1000, axis_len, perp_len, true, tilt, 0.0, 0.25);
        let last =
            map_upright_region_to_source(5000, 6000, axis_len, perp_len, true, tilt, 0.0, 0.25);
        let radians = tilt.to_radians();
        let expected_first_y = 0.5 - 2500.0 * radians.sin() / perp_len as f32;
        let expected_last_y = 0.5 + 2500.0 * radians.sin() / perp_len as f32;
        assert!(
            (first.x + first.width * 0.5 - 0.5 + 2500.0 * radians.cos() / axis_len as f32).abs()
                < 1e-5
        );
        assert!((first.y + first.height * 0.5 - expected_first_y).abs() < 1e-5);
        assert!(
            (last.x + last.width * 0.5 - 0.5 - 2500.0 * radians.cos() / axis_len as f32).abs()
                < 1e-5
        );
        assert!((last.y + last.height * 0.5 - expected_last_y).abs() < 1e-5);
    }

    #[test]
    fn format_fallbacks_match_scan_pitch() {
        assert!(strip_pitch_ratio("135") > 1.0);
        assert!(strip_pitch_ratio("120 (6x7)") > strip_pitch_ratio("120 (6x6)"));
        assert_eq!(format_gate_aspect("120 (6x6)"), 1.0);
        assert!(format_rebate_inset("135") > format_rebate_inset("120 (6x6)"));
    }
}
