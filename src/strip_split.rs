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

/// Adjust the frame-pitch prior when the caller overrides the roll format's
/// gate aspect (for example a half-frame box on a 135 scan).
pub fn strip_pitch_ratio_for_aspect(format: &str, aspect_override: Option<f32>) -> f32 {
    let Some(aspect_override) = aspect_override else {
        return strip_pitch_ratio(format);
    };
    if !aspect_override.is_finite() || aspect_override <= 0.05 {
        return strip_pitch_ratio(format);
    }
    let default_aspect = format_gate_aspect(format).max(0.1);
    let aspect = aspect_override.clamp(0.1, 8.0);
    if (aspect - default_aspect).abs() <= 0.02 {
        return strip_pitch_ratio(format);
    }
    (strip_pitch_ratio(format) * (aspect / default_aspect)).clamp(0.25, 8.0)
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

/// Segment the strip along its long axis using a signed net-gain DP.
///
/// A previous implementation forced `count` seamless segments from 0 to
/// `axis_len`; the prefix sums telescoped to one constant, so the optimiser
/// ignored the image and split the strip into equal parts. This DP allows a
/// real gap between frames and leading/trailing blank film, rewards boundaries
/// that land in low-energy valleys, and penalises frame widths that drift from
/// the roll's physical pitch prior.
fn refine_with_dynamic_programming(
    score: &[f32],
    expected_len: usize,
    axis_len: usize,
) -> Vec<(usize, usize)> {
    if axis_len < 4 || expected_len == 0 {
        return Vec::new();
    }
    let threshold = otsu_threshold(score).max(0.025);
    let mut signed_prefix = vec![0.0f32; axis_len + 1];
    for (index, value) in score.iter().take(axis_len).enumerate() {
        signed_prefix[index + 1] = signed_prefix[index] + (value - threshold);
    }
    let expected = expected_len.max(2);
    let minimum = ((expected as f32 * 0.52).round() as usize)
        .max(2)
        .min(axis_len);
    let maximum = ((expected as f32 * 1.6).round() as usize)
        .max(minimum + 1)
        .min(axis_len);
    let max_count = ((axis_len / minimum).max(1)).min(MAX_FRAMES);
    let valley_bonus_weight = 0.05 * expected as f32;
    let valley_bonus = |position: usize| -> f32 {
        if position == 0 || position >= axis_len {
            return 0.0;
        }
        let valley = (1.0 - score[position] / threshold.max(1.0e-6)).clamp(0.0, 1.0);
        valley * valley_bonus_weight
    };
    let mut best = vec![vec![f32::NEG_INFINITY; axis_len + 1]; max_count + 1];
    // choice: 0 = skip one position, 1 = use fewer frames, 2 = take a frame.
    let mut choice = vec![vec![0u8; axis_len + 1]; max_count + 1];
    let mut parent_start = vec![vec![0usize; axis_len + 1]; max_count + 1];
    best[0].fill(0.0);
    for segment in 1..=max_count {
        best[segment][0] = 0.0;
        choice[segment][0] = 1;
        for end in 1..=axis_len {
            let mut best_value = best[segment][end - 1];
            let mut best_choice = 0u8;
            let mut best_start = 0usize;
            if best[segment - 1][end] > best_value {
                best_value = best[segment - 1][end];
                best_choice = 1;
            }
            let upper = maximum.min(end);
            for width in minimum..=upper {
                let start = end - width;
                let previous = best[segment - 1][start];
                if !previous.is_finite() {
                    continue;
                }
                let content_gain = signed_prefix[end] - signed_prefix[start];
                let deviation = (width as f32 - expected as f32).abs() / expected.max(1) as f32;
                let size_penalty = deviation * 0.10 * expected as f32;
                let candidate = previous + content_gain - size_penalty
                    + valley_bonus(start)
                    + valley_bonus(end);
                if candidate > best_value {
                    best_value = candidate;
                    best_choice = 2;
                    best_start = start;
                }
            }
            best[segment][end] = best_value;
            choice[segment][end] = best_choice;
            parent_start[segment][end] = best_start;
        }
    }
    let mut frames = Vec::new();
    let mut segment = max_count;
    let mut end = axis_len;
    while segment > 0 && end > 0 {
        match choice[segment][end] {
            0 => end -= 1,
            1 => segment -= 1,
            2 => {
                let start = parent_start[segment][end];
                if end > start {
                    frames.push((start, end));
                }
                segment -= 1;
                end = start;
            }
            _ => break,
        }
    }
    frames.reverse();
    frames
        .into_iter()
        .filter(|(start, end)| end > start && *end <= axis_len)
        .collect()
}

/// Detect the real picture extent along the short axis from the perpendicular
/// gradient envelope. Returns normalized `(low, high)` bounds already shrunk
/// by `safe_inset`, or `None` when the envelope lacks confidence and the
/// caller should use the format rebate fallback.
fn detect_perpendicular_band(
    gray: &GrayImage,
    horizontal: bool,
    score: &[f32],
    threshold: f32,
    safe_inset: f32,
) -> Option<(f32, f32)> {
    let (width, height) = gray.dimensions();
    let (axis_len, perp_len) = if horizontal {
        (width as usize, height as usize)
    } else {
        (height as usize, width as usize)
    };
    if axis_len < 8 || perp_len < 8 {
        return None;
    }
    let mut active_axis: Vec<usize> = (0..axis_len)
        .filter(|index| score.get(*index).copied().unwrap_or(0.0) > threshold)
        .collect();
    if active_axis.is_empty() {
        active_axis = (0..axis_len).collect();
    }
    // Keep the envelope cheap on large scans while still covering the strip.
    let stride = (active_axis.len() / 720).max(1);
    let active_axis: Vec<usize> = active_axis.into_iter().step_by(stride).collect();
    let mut activity = vec![0.0f32; perp_len];
    let mut luminance = vec![0.0f32; perp_len];
    for perp in 0..perp_len {
        let previous = perp.saturating_sub(1);
        let next = (perp + 1).min(perp_len - 1);
        let mut total = 0.0f32;
        let mut luma_total = 0.0f32;
        for &axis in &active_axis {
            let value_at = |position: usize| -> f32 {
                let (x, y) = if horizontal {
                    (axis as u32, position as u32)
                } else {
                    (position as u32, axis as u32)
                };
                gray.get_pixel(x, y).0[0] as f32 / 255.0
            };
            let center = value_at(perp);
            luma_total += center;
            total += (value_at(next) - center).abs() + (center - value_at(previous)).abs();
        }
        let count = active_axis.len().max(1) as f32;
        activity[perp] = total / count;
        luminance[perp] = luma_total / count;
    }
    let radius = (perp_len / 120).max(1);
    let smoothed = smooth(&activity, radius);
    let peak = smoothed.iter().copied().fold(0.0f32, f32::max);
    if peak < 1.0e-4 {
        return None;
    }
    let safe_inset = safe_inset.clamp(0.0, 0.20);
    let outer_count = (perp_len / 20).max(1);
    let outer_mean = (smoothed[..outer_count].iter().sum::<f32>()
        + smoothed[perp_len - outer_count..].iter().sum::<f32>())
        / (outer_count * 2) as f32;
    let inner_start = perp_len / 4;
    let inner_end = (perp_len * 3 / 4).max(inner_start + 1);
    let inner_mean =
        smoothed[inner_start..inner_end].iter().sum::<f32>() / (inner_end - inner_start) as f32;
    let outer_luma = (luminance[..outer_count].iter().sum::<f32>()
        + luminance[perp_len - outer_count..].iter().sum::<f32>())
        / (outer_count * 2) as f32;
    let inner_luma =
        luminance[inner_start..inner_end].iter().sum::<f32>() / (inner_end - inner_start) as f32;
    let dark_border = outer_luma < (inner_luma * 0.5).max(0.04) && outer_mean < inner_mean * 0.7;
    let p20 = percentile(&smoothed, 0.20);
    let content_like_edges = outer_luma >= inner_luma * 0.45 || outer_mean >= inner_mean * 0.25;
    if !dark_border && content_like_edges && p20 >= peak * 0.06 {
        // Content fills the whole short axis (for example a borderless 135
        // scan): the real edge is the scan edge, so only safe_inset applies.
        return Some((safe_inset, 1.0 - safe_inset));
    }
    let otsu = otsu_threshold(&smoothed);
    let mask_threshold = otsu.max(peak * 0.10).min(peak * 0.9);
    let mut mask = smoothed
        .iter()
        .map(|value| *value > mask_threshold)
        .collect::<Vec<_>>();
    fill_short_gaps(
        &mut mask,
        (perp_len as f32 * 0.03).round().max(1.0) as usize,
    );
    let candidate_runs = runs(&mask, (perp_len as f32 * 0.08).round().max(2.0) as usize);
    let (low, high) = candidate_runs.into_iter().max_by(|left, right| {
        let left_sum: f32 = smoothed[left.0..left.1].iter().sum();
        let right_sum: f32 = smoothed[right.0..right.1].iter().sum();
        left_sum.total_cmp(&right_sum)
    })?;
    let run_len = high - low;
    let inside_mean = smoothed[low..high].iter().sum::<f32>() / run_len.max(1) as f32;
    let border = (perp_len / 25).max(1);
    let mut outside_mean = 0.0f32;
    let mut max_luma_step = 0.0f32;
    if low > 0 {
        let start = low.saturating_sub(border);
        outside_mean = outside_mean
            .max(smoothed[start..low].iter().sum::<f32>() / (low - start).max(1) as f32);
        let outside_luma = luminance[start..low].iter().sum::<f32>() / (low - start).max(1) as f32;
        let inside_end = (low + border).min(high);
        let inside_luma =
            luminance[low..inside_end].iter().sum::<f32>() / (inside_end - low).max(1) as f32;
        max_luma_step = max_luma_step.max((outside_luma - inside_luma).abs());
    }
    if high < perp_len {
        let end = (high + border).min(perp_len);
        outside_mean =
            outside_mean.max(smoothed[high..end].iter().sum::<f32>() / (end - high).max(1) as f32);
        let outside_luma = luminance[high..end].iter().sum::<f32>() / (end - high).max(1) as f32;
        let inside_start = high.saturating_sub(border).max(low);
        let inside_luma =
            luminance[inside_start..high].iter().sum::<f32>() / (high - inside_start).max(1) as f32;
        max_luma_step = max_luma_step.max((outside_luma - inside_luma).abs());
    }
    // A border that does not step in luminance is actually smooth picture
    // content near the edge of a borderless scan. Keep the full frame there
    // instead of slicing away valid pixels.
    if (low > 0 || high < perp_len)
        && max_luma_step <= inner_luma.max(0.05) * 0.18 + 0.015
        && run_len as f32 >= perp_len as f32 * 0.30
    {
        return Some((safe_inset, 1.0 - safe_inset));
    }
    let nearly_full = run_len >= (perp_len as f32 * 0.96) as usize;
    let confident = if nearly_full {
        inside_mean >= peak * 0.25
    } else {
        run_len as f32 >= perp_len as f32 * 0.25 && inside_mean > outside_mean * 2.0 + peak * 0.03
    };
    if !confident {
        return None;
    }
    let low = low as f32 / perp_len as f32 + safe_inset;
    let high = high as f32 / perp_len as f32 - safe_inset;
    (high - low >= 0.15).then_some((low, high))
}

fn upright_runs(
    gray: &GrayImage,
    horizontal: bool,
    pitch_ratio: f32,
    roll_format: Option<&str>,
    aspect_override: Option<f32>,
) -> (Vec<(usize, usize)>, Vec<f32>, usize, usize) {
    let (score, _profile, axis_len, perp_len) = content_profile(gray, horizontal);
    let pitch_ratio = roll_format
        .map(|format| strip_pitch_ratio_for_aspect(format, aspect_override))
        .unwrap_or(pitch_ratio);
    let expected = (perp_len as f32 * pitch_ratio.max(0.25)).max(4.0).round() as usize;
    let mut detected = refine_with_dynamic_programming(&score, expected, axis_len);
    detected.retain(|(start, end)| end > start && *end <= axis_len);
    if detected.is_empty() || detected.len() > MAX_FRAMES {
        detected = fallback_runs(axis_len, perp_len, pitch_ratio);
    }
    (detected, score, axis_len, perp_len)
}

#[cfg(test)]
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
    let perpendicular_inset = perpendicular_inset.clamp(0.0, 0.35);
    map_upright_region_to_source_with_bounds(
        start,
        end,
        axis_len,
        perp_len,
        horizontal,
        tilt,
        axis_inset,
        perpendicular_inset,
        1.0 - perpendicular_inset,
    )
}

#[allow(clippy::too_many_arguments)]
fn map_upright_region_to_source_with_bounds(
    start: usize,
    end: usize,
    axis_len: usize,
    perp_len: usize,
    horizontal: bool,
    tilt: f32,
    axis_inset: f32,
    perp_low: f32,
    perp_high: f32,
) -> StripFrameRegion {
    let inset = axis_inset.clamp(0.0, 0.20);
    let start_f = start as f32 / axis_len.max(1) as f32;
    let end_f = end as f32 / axis_len.max(1) as f32;
    let low = start_f + (end_f - start_f) * inset;
    let high = end_f - (end_f - start_f) * inset;
    let perp_low = perp_low.clamp(0.0, 0.34);
    let perp_high = perp_high.clamp(0.66, 1.0).max(perp_low + 0.02).min(1.0);
    let perp_low = perp_low.min(perp_high - 0.02).max(0.0);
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
    detect_strip_frames_with_options(image, pitch_ratio, safe_inset, perpendicular_inset, None)
}

pub fn detect_strip_frames_with_options(
    image: &DynamicImage,
    pitch_ratio: f32,
    safe_inset: f32,
    perpendicular_inset: f32,
    aspect_override: Option<f32>,
) -> Result<StripDetection, String> {
    detect_strip_frames_with_context(
        image,
        pitch_ratio,
        safe_inset,
        perpendicular_inset,
        None,
        aspect_override,
    )
}

pub fn detect_strip_frames_with_format(
    image: &DynamicImage,
    roll_format: Option<&str>,
    safe_inset: f32,
    perpendicular_inset: f32,
    aspect_override: Option<f32>,
) -> Result<StripDetection, String> {
    let pitch_ratio = roll_format.map(strip_pitch_ratio).unwrap_or(1.0);
    detect_strip_frames_with_context(
        image,
        pitch_ratio,
        safe_inset,
        perpendicular_inset,
        roll_format,
        aspect_override,
    )
}

fn detect_strip_frames_with_context(
    image: &DynamicImage,
    pitch_ratio: f32,
    safe_inset: f32,
    perpendicular_inset: f32,
    roll_format: Option<&str>,
    aspect_override: Option<f32>,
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
    let (detected, score, axis_len, perp_len) = upright_runs(
        &upright,
        horizontal,
        pitch_ratio,
        roll_format,
        aspect_override,
    );
    if detected.is_empty() {
        return Err("No film frames were found in this strip.".to_string());
    }
    let score_threshold = otsu_threshold(&score).max(0.02);
    let fallback_perp = perpendicular_inset.clamp(0.0, 0.35);
    let (perp_low, perp_high) =
        detect_perpendicular_band(&upright, horizontal, &score, score_threshold, safe_inset)
            .unwrap_or((fallback_perp, 1.0 - fallback_perp));
    let frames = detected
        .into_iter()
        .map(|(start, end)| {
            map_upright_region_to_source_with_bounds(
                start, end, axis_len, perp_len, horizontal, tilt, safe_inset, perp_low, perp_high,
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

    fn asymmetric_strip(
        horizontal: bool,
        frame_count: u32,
        frame_len: u32,
        gap: u32,
        lead: u32,
        trail: u32,
        perp_len: u32,
        border: u32,
    ) -> DynamicImage {
        let axis_len = lead + frame_count * frame_len + (frame_count - 1) * gap + trail;
        let (width, height) = if horizontal {
            (axis_len, perp_len)
        } else {
            (perp_len, axis_len)
        };
        let mut image = RgbImage::from_pixel(width, height, Rgb([0, 0, 0]));
        for index in 0..frame_count {
            let offset = lead + index * (frame_len + gap);
            for perp in border..perp_len.saturating_sub(border) {
                for along in 0..frame_len {
                    let axis_position = offset + along;
                    let (x, y) = if horizontal {
                        (axis_position, perp)
                    } else {
                        (perp, axis_position)
                    };
                    let value = if ((along / 6) + (perp / 6)) % 2 == 0 {
                        220
                    } else {
                        70
                    };
                    image.put_pixel(x, y, Rgb([value, value, value]));
                }
            }
        }
        DynamicImage::ImageRgb8(image)
    }

    fn assert_frames_match_content(
        detection: &StripDetection,
        horizontal: bool,
        frame_count: u32,
        frame_len: u32,
        gap: u32,
        lead: u32,
        axis_len: u32,
        tolerance: f32,
    ) {
        assert_eq!(
            detection.frames.len(),
            frame_count as usize,
            "{detection:?}"
        );
        for (index, frame) in detection.frames.iter().enumerate() {
            let expected_start = (lead + index as u32 * (frame_len + gap)) as f32 / axis_len as f32;
            let expected_end = expected_start + frame_len as f32 / axis_len as f32;
            let (start, end) = if horizontal {
                (frame.x, frame.x + frame.width)
            } else {
                (frame.y, frame.y + frame.height)
            };
            assert!(
                (start - expected_start).abs() <= tolerance,
                "frame {index} start {start} != {expected_start} ({detection:?})"
            );
            assert!(
                (end - expected_end).abs() <= tolerance,
                "frame {index} end {end} != {expected_end} ({detection:?})"
            );
        }
    }

    #[test]
    fn d135_horizontal_strip_tracks_asymmetric_header_and_footer() {
        let (frame_len, gap, lead, trail, perp_len) = (300u32, 26u32, 210u32, 80u32, 300u32);
        let axis_len = lead + 4 * frame_len + 3 * gap + trail;
        let image = asymmetric_strip(true, 4, frame_len, gap, lead, trail, perp_len, 0);
        let detection = detect_strip_frames(&image, strip_pitch_ratio("135"), 0.0).unwrap();
        assert_eq!(detection.axis, "horizontal");
        assert_frames_match_content(&detection, true, 4, frame_len, gap, lead, axis_len, 0.03);
        // The first frame must not start at the scan edge, nor the last frame
        // stretch to 1.0 like the old equal split did.
        assert!(detection.frames[0].x > 0.08);
        assert!(detection.frames.last().unwrap().x + detection.frames.last().unwrap().width < 0.97);
        // Borderless 135 must not lose the hard-coded 15% rebate on each side.
        assert!(detection.frames.iter().all(|frame| frame.height > 0.95));
    }

    #[test]
    fn d120_vertical_strip_with_black_border_tracks_content_and_short_axis() {
        // 120 film has almost no rebate; an actual black scan border must still
        // be trimmed by the perpendicular envelope instead of the 2% fallback.
        let (frame_len, gap, lead, trail, perp_len, border) =
            (240u32, 24u32, 150u32, 40u32, 240u32, 34u32);
        let axis_len = lead + 3 * frame_len + 2 * gap + trail;
        let image = asymmetric_strip(false, 3, frame_len, gap, lead, trail, perp_len, border);
        let detection = detect_strip_frames(&image, strip_pitch_ratio("120 (6x7)"), 0.0).unwrap();
        assert_eq!(detection.axis, "vertical");
        assert_frames_match_content(&detection, false, 3, frame_len, gap, lead, axis_len, 0.03);
        for frame in &detection.frames {
            assert!(
                frame.x >= border as f32 / perp_len as f32 - 0.03,
                "black border was not trimmed: {frame:?}"
            );
            assert!(
                frame.x + frame.width <= (perp_len - border) as f32 / perp_len as f32 + 0.08,
                "black border was not trimmed: {frame:?}"
            );
            assert!(
                frame.width < 0.86,
                "black border should be excluded: {frame:?}"
            );
        }
    }

    #[test]
    fn d135_vertical_and_d120_horizontal_with_black_border() {
        let (frame_len, gap, lead, trail, perp_len) = (260u32, 24u32, 130u32, 60u32, 300u32);
        let axis_len = lead + 3 * frame_len + 2 * gap + trail;
        let image = asymmetric_strip(false, 3, frame_len, gap, lead, trail, perp_len, 24);
        let detection = detect_strip_frames(&image, strip_pitch_ratio("135"), 0.0).unwrap();
        assert_eq!(detection.axis, "vertical");
        assert_frames_match_content(&detection, false, 3, frame_len, gap, lead, axis_len, 0.03);
        for frame in &detection.frames {
            assert!(
                frame.width < 0.90,
                "black border should be excluded: {frame:?}"
            );
        }

        let (frame_len, gap, lead, trail, perp_len) = (300u32, 30u32, 120u32, 50u32, 300u32);
        let axis_len = lead + 2 * frame_len + gap + trail;
        let image = asymmetric_strip(true, 2, frame_len, gap, lead, trail, perp_len, 20);
        let detection = detect_strip_frames(&image, strip_pitch_ratio("120 (6x12)"), 0.0).unwrap();
        assert_eq!(detection.axis, "horizontal");
        assert_frames_match_content(&detection, true, 2, frame_len, gap, lead, axis_len, 0.03);
        for frame in &detection.frames {
            assert!(
                frame.height < 0.92,
                "black border should be excluded: {frame:?}"
            );
        }
    }

    #[test]
    fn aspect_override_changes_the_pitch_prior() {
        assert!(
            (strip_pitch_ratio_for_aspect("135", Some(0.75)) - strip_pitch_ratio("135") * 0.5)
                .abs()
                < 1.0e-4
        );
        assert_eq!(
            strip_pitch_ratio_for_aspect("135", Some(format_gate_aspect("135"))),
            strip_pitch_ratio("135")
        );
        assert_eq!(
            strip_pitch_ratio_for_aspect("120 (645)", Some(format_gate_aspect("120 (645)"))),
            strip_pitch_ratio("120 (645)")
        );
        assert_eq!(
            strip_pitch_ratio_for_aspect("135 Half", Some(format_gate_aspect("135 Half"))),
            strip_pitch_ratio("135 Half")
        );
        let image = asymmetric_strip(true, 4, 300, 26, 60, 40, 300, 0);
        let detection = detect_strip_frames_with_options(
            &image,
            strip_pitch_ratio("135"),
            0.0,
            0.015,
            Some(1.2),
        )
        .unwrap();
        assert!(!detection.frames.is_empty());
        assert!(detection.frames.iter().all(|frame| frame.width > 0.1));
    }

    #[test]
    fn d120_645_default_aspect_override_detects_all_four_frames() {
        let short_edge = 300u32;
        let pitch = (short_edge as f32 * strip_pitch_ratio("120 (645)")).round() as u32;
        let gap = 16u32;
        let frame_len = pitch - gap;
        let lead = 60u32;
        let trail = 40u32;
        let image = asymmetric_strip(true, 4, frame_len, gap, lead, trail, short_edge, 0);
        let detection = detect_strip_frames_with_format(
            &image,
            Some("120 (645)"),
            0.0,
            0.0,
            Some(format_gate_aspect("120 (645)")),
        )
        .unwrap();
        assert_eq!(detection.frames.len(), 4, "{detection:?}");
        assert!(detection.frames.iter().all(|frame| frame.width > 0.1));
    }

    #[test]
    fn borderless_135_with_smooth_content_edges_keeps_the_full_short_axis() {
        let (frame_count, frame_len, gap, lead, trail, perp_len, smooth) =
            (4u32, 300u32, 26u32, 100u32, 60u32, 300u32, 30u32);
        let axis_len = lead + frame_count * frame_len + (frame_count - 1) * gap + trail;
        let mut image = RgbImage::from_pixel(axis_len, perp_len, Rgb([0, 0, 0]));
        for index in 0..frame_count {
            let offset = lead + index * (frame_len + gap);
            for y in 0..perp_len {
                for x in 0..frame_len {
                    let value = if y < smooth || y >= perp_len - smooth {
                        // Smooth, uniform picture edge with luma close to the
                        // textured interior (no border step).
                        145
                    } else if ((x / 6) + (y / 6)) % 2 == 0 {
                        220
                    } else {
                        70
                    };
                    image.put_pixel(offset + x, y, Rgb([value, value, value]));
                }
            }
        }
        let detection = detect_strip_frames(
            &DynamicImage::ImageRgb8(image),
            strip_pitch_ratio("135"),
            0.0,
        )
        .unwrap();
        assert_eq!(detection.frames.len(), 4);
        for frame in &detection.frames {
            assert!(
                frame.height > 0.97 && frame.y < 0.02,
                "smooth content edge must not be cut as a rebate: {frame:?}"
            );
        }
    }
}
