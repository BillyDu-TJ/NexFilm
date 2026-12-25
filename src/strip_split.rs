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
const MAX_FRAMES_PER_LANE: usize = 12;
const MAX_TOTAL_FRAMES: usize = 36;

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

fn fallback_runs(
    axis_start: usize,
    axis_end: usize,
    perp_len: usize,
    pitch_ratio: f32,
) -> Vec<(usize, usize)> {
    let span = axis_end.saturating_sub(axis_start);
    if span < 4 {
        return Vec::new();
    }
    let expected = (perp_len as f32 * pitch_ratio.max(0.25)).max(1.0) as usize;
    let count =
        ((span as f32 / (expected as f32 * 1.06)).round() as usize).clamp(1, MAX_FRAMES_PER_LANE);
    let gap = (expected as f32 * 0.04).round().max(1.0) as usize;
    let usable = span.saturating_sub(gap.saturating_mul(count.saturating_sub(1)));
    let frame_len = (usable / count).max(1);
    (0..count)
        .map(|index| {
            let start = axis_start + index * (frame_len + gap);
            (
                start.min(axis_end.saturating_sub(1)),
                (start + frame_len).min(axis_end),
            )
        })
        .filter(|(start, end)| end > start)
        .collect()
}

fn frame_content_evidence(act: &[f32], gap: &[f32], frame: (usize, usize)) -> (f32, f32) {
    let (start, end) = frame;
    let start = start.min(act.len());
    let end = end.min(act.len());
    if end <= start {
        return (0.0, 1.0);
    }
    let length = end - start;
    let margin = ((length as f32 * 0.12).round() as usize).max(1);
    let inner_start = (start + margin).min(end);
    let inner_end = end.saturating_sub(margin).max(inner_start);
    let (inner_start, inner_end) = if inner_end > inner_start {
        (inner_start, inner_end)
    } else {
        (start, end)
    };
    let activity = percentile(&act[inner_start..inner_end], 0.75);
    let gap_like_fraction = gap
        .get(inner_start..inner_end)
        .map(|values| {
            values.iter().filter(|value| **value >= 0.50).count() as f32
                / values.len().max(1) as f32
        })
        .unwrap_or(1.0);
    (activity, gap_like_fraction)
}

fn trim_unbacked_blank_frames(frames: &mut Vec<(usize, usize)>, act: &[f32], gap: &[f32]) {
    if frames.len() < 2 {
        return;
    }
    let reference_activity = frames
        .iter()
        .map(|frame| frame_content_evidence(act, gap, *frame).0)
        .fold(0.0f32, f32::max);
    if reference_activity <= 1.0e-4 {
        return;
    }
    let activity_limit = reference_activity * 0.25;
    let is_blank = |frame: (usize, usize)| {
        let (activity, gap_like_fraction) = frame_content_evidence(act, gap, frame);
        activity < activity_limit && gap_like_fraction >= 0.50
    };
    loop {
        if frames.len() > 1 && frames.last().copied().is_some_and(is_blank) {
            frames.pop();
            continue;
        }
        if frames.len() > 1 && frames.first().copied().is_some_and(is_blank) {
            frames.remove(0);
            continue;
        }
        break;
    }
}

/// Segment one lane along its long axis using a signed net-gain DP when
/// explicit inter-frame gaps are weak or irregular.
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
    let max_count = ((axis_len / minimum).max(1)).min(MAX_FRAMES_PER_LANE);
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

#[allow(clippy::too_many_arguments)]
fn trim_rebate_band(
    lane: (usize, usize),
    from_low: bool,
    max_trim: usize,
    row_mean: &[f32],
    row_std: &[f32],
    row_p10: &[f32],
    row_median: &[f32],
    row_p60: &[f32],
    row_p95: &[f32],
    row_dark_ratio: &[f32],
) -> (usize, usize) {
    let lane_h = lane.1.saturating_sub(lane.0);
    if lane_h < 8 || max_trim < 2 {
        return lane;
    }
    let minimum_remaining = ((lane_h as f32 * 0.60).round() as usize).max(4);
    let limit = max_trim.min(lane_h.saturating_sub(minimum_remaining));
    if limit < 2 {
        return lane;
    }
    let index_at = |depth: usize| -> usize {
        if from_low {
            lane.0 + depth
        } else {
            lane.1 - 1 - depth
        }
    };
    let evidence = |index: usize| -> bool {
        let median = row_median[index];
        let spread = median - row_p10[index];
        let highlight = row_p95[index] - median;
        (row_dark_ratio[index] >= 0.65
            && median < 0.14
            && row_p60[index] < 0.18
            && row_p95[index] < 0.85)
            || (median >= 0.10
                && row_p60[index] >= 0.10
                && row_p60[index] < 0.27
                && highlight > 0.18
                && highlight > 7.0 * spread.max(0.015))
    };

    // Edge markings can sit a few rows inside the light-table boundary, so
    // allow a short leading base strip before requiring text/dark evidence.
    let leading_limit = ((lane_h as f32 * 0.08).round() as usize)
        .max(3)
        .min(limit - 1);
    let search_start = ((lane_h as f32 * 0.01).round() as usize)
        .max(4)
        .min(limit - 1);
    let Some(first_evidence) =
        (search_start..=leading_limit).find(|depth| evidence(index_at(*depth)))
    else {
        return lane;
    };
    let internal_gap = ((lane_h as f32 * 0.02).round() as usize).max(2);
    let mut last_evidence = first_evidence;
    let mut evidence_count = 0usize;
    let mut gap = 0usize;
    let mut depth = first_evidence;
    while depth < limit {
        if evidence(index_at(depth)) {
            last_evidence = depth;
            evidence_count += 1;
            gap = 0;
        } else {
            gap += 1;
            if gap > internal_gap {
                break;
            }
        }
        depth += 1;
    }
    if evidence_count < 2 {
        return lane;
    }

    // Some rebates keep a dark base strip between the edge text and the gate.
    // Cross that strip only at a real inward step into picture content.
    let tail_limit = ((lane_h as f32 * 0.04).round() as usize).max(3);
    let tail_end = (last_evidence + tail_limit).min(limit - 1);
    let mut boundary = last_evidence + 1;
    for candidate in (last_evidence + 1)..=tail_end {
        let inner = index_at(candidate);
        let outer = index_at(candidate - 1);
        let enters_picture = row_p95[inner] - row_p95[outer] > 0.10
            || row_mean[inner] - row_mean[outer] > 0.035
            || row_std[inner] - row_std[outer] > 0.05;
        if enters_picture {
            boundary = candidate;
            break;
        }
    }
    boundary = boundary.min(limit);
    if from_low {
        (lane.0 + boundary, lane.1)
    } else {
        (lane.0, lane.1 - boundary)
    }
}

/// Stage 1: detect one or more strip picture lanes along the perpendicular axis
/// before running frame segmentation, excluding black scanner dividers,
/// bright light-table bands, and dark text rebates.
fn detect_perpendicular_lanes(gray: &GrayImage, horizontal: bool) -> (Vec<(usize, usize)>, bool) {
    let (width, height) = gray.dimensions();
    let (axis_len, perp_len) = if horizontal {
        (width as usize, height as usize)
    } else {
        (height as usize, width as usize)
    };
    if axis_len < 4 || perp_len < 4 {
        return (Vec::new(), false);
    }
    let stride = (axis_len / 720).max(1);
    let sampled_axes = (0..axis_len).step_by(stride).collect::<Vec<_>>();
    let mut row_mean = vec![0.0f32; perp_len];
    let mut row_std = vec![0.0f32; perp_len];
    let mut row_p10 = vec![0.0f32; perp_len];
    let mut row_median = vec![0.0f32; perp_len];
    let mut row_p60 = vec![0.0f32; perp_len];
    let mut row_p95 = vec![0.0f32; perp_len];
    let mut row_dark_ratio = vec![0.0f32; perp_len];
    let sample_count = sampled_axes.len().max(1) as f32;
    for perp in 0..perp_len {
        let mut sum = 0.0f32;
        let mut sum_sq = 0.0f32;
        let mut values = Vec::with_capacity(sampled_axes.len());
        let mut dark_count = 0usize;
        for &axis in &sampled_axes {
            let (x, y) = if horizontal {
                (axis as u32, perp as u32)
            } else {
                (perp as u32, axis as u32)
            };
            let value = gray.get_pixel(x, y).0[0] as f32 / 255.0;
            values.push(value);
            if value < 0.14 {
                dark_count += 1;
            }
            sum += value;
            sum_sq += value * value;
        }
        let mean = sum / sample_count;
        row_mean[perp] = mean;
        row_std[perp] = (sum_sq / sample_count - mean * mean).max(0.0).sqrt();
        row_dark_ratio[perp] = dark_count as f32 / sample_count;
        values.sort_unstable_by(|left, right| left.total_cmp(right));
        let sorted_percentile = |percentile: f32| -> f32 {
            if values.is_empty() {
                0.0
            } else {
                let index = ((values.len() - 1) as f32 * percentile).round() as usize;
                values[index.min(values.len() - 1)]
            }
        };
        row_p10[perp] = sorted_percentile(0.10);
        row_median[perp] = sorted_percentile(0.50);
        row_p60[perp] = sorted_percentile(0.60);
        row_p95[perp] = sorted_percentile(0.95);
    }
    let radius = (perp_len / 150).max(1);
    let s_mean = smooth(&row_mean, radius);
    let s_std = smooth(&row_std, radius);
    let peak_std = percentile(&s_std, 0.95);
    if peak_std < 0.01 {
        return (Vec::new(), false);
    }
    let backlight_std_cap = (peak_std * 0.45).max(0.08);
    let black_std_cap = (peak_std * 0.25).max(0.035);
    let is_backlight = s_mean
        .iter()
        .zip(s_std.iter())
        .map(|(mean, std)| *mean > 0.80 && *std < backlight_std_cap)
        .collect::<Vec<_>>();
    let is_black = s_mean
        .iter()
        .zip(s_std.iter())
        .map(|(mean, std)| *mean < 0.045 && *std < black_std_cap)
        .collect::<Vec<_>>();
    let has_backlight = is_backlight.iter().any(|&flag| flag);

    let rebate_std_cap = (peak_std * 0.40).max(0.06);
    let mut mask = vec![false; perp_len];
    for index in 0..perp_len {
        if is_backlight[index] || is_black[index] {
            continue;
        }
        if has_backlight {
            let is_rebate = s_mean[index] < 0.21 && s_std[index] < rebate_std_cap;
            if !is_rebate
                && (s_std[index] >= peak_std * 0.18
                    || (s_mean[index] >= 0.21 && s_mean[index] <= 0.80))
            {
                mask[index] = true;
            }
        } else if s_std[index] >= peak_std * 0.25
            || (s_mean[index] >= 0.12 && s_mean[index] <= 0.85)
        {
            mask[index] = true;
        }
    }

    // Bridge small uniform dips inside one picture lane, but never cross black
    // scanner dividers or light-table strips.
    let max_fill = (perp_len as f32 * 0.03).round().max(1.0) as usize;
    let mut index = 0usize;
    while index < perp_len {
        if mask[index] {
            index += 1;
            continue;
        }
        let start = index;
        while index < perp_len && !mask[index] {
            index += 1;
        }
        if start > 0
            && index < perp_len
            && index - start <= max_fill
            && !(start..index).any(|pos| is_black[pos] || is_backlight[pos])
        {
            mask[start..index].fill(true);
        }
    }

    let min_lane = (perp_len as f32 * 0.18).round().max(4.0) as usize;
    let mut lanes = runs(&mask, min_lane);
    if lanes.is_empty() {
        return (Vec::new(), has_backlight);
    }

    // When bright light-table bands or black scan borders flank the strip,
    // tighten past dark/text rebates. Sparse bright lettering raises row_std,
    // so trim decisions use robust row percentiles and the dark-pixel share.
    if has_backlight {
        let search_out = (perp_len as f32 * 0.10).round().max(1.0) as usize;
        for lane in &mut lanes {
            let lane_h = lane.1.saturating_sub(lane.0);
            let max_trim = ((lane_h as f32 * 0.14).round() as usize).max(2);
            let low_backlight =
                (lane.0.saturating_sub(search_out)..lane.0).any(|pos| is_backlight[pos]);
            let low_black = (lane.0.saturating_sub(3)..lane.0).any(|pos| is_black[pos]);
            if low_backlight || low_black {
                *lane = trim_rebate_band(
                    *lane,
                    true,
                    max_trim,
                    &row_mean,
                    &row_std,
                    &row_p10,
                    &row_median,
                    &row_p60,
                    &row_p95,
                    &row_dark_ratio,
                );
            }
            let high_backlight =
                (lane.1..(lane.1 + search_out).min(perp_len)).any(|pos| is_backlight[pos]);
            let high_black = (lane.1..(lane.1 + 3).min(perp_len)).any(|pos| is_black[pos]);
            if high_backlight || high_black {
                *lane = trim_rebate_band(
                    *lane,
                    false,
                    max_trim,
                    &row_mean,
                    &row_std,
                    &row_p10,
                    &row_median,
                    &row_p60,
                    &row_p95,
                    &row_dark_ratio,
                );
            }
        }
        lanes.retain(|(lo, hi)| hi > lo && hi - lo >= min_lane);
    }

    if !has_backlight && !lanes.is_empty() {
        let max_trim = (perp_len as f32 * 0.06).round().max(2.0) as usize;
        for lane in &mut lanes {
            let low_black = (lane.0.saturating_sub(3)..lane.0).any(|pos| is_black[pos]);
            if low_black {
                *lane = trim_rebate_band(
                    *lane,
                    true,
                    max_trim,
                    &row_mean,
                    &row_std,
                    &row_p10,
                    &row_median,
                    &row_p60,
                    &row_p95,
                    &row_dark_ratio,
                );
            }
            let high_black = (lane.1..(lane.1 + 3).min(perp_len)).any(|pos| is_black[pos]);
            if high_black {
                *lane = trim_rebate_band(
                    *lane,
                    false,
                    max_trim,
                    &row_mean,
                    &row_std,
                    &row_p10,
                    &row_median,
                    &row_p60,
                    &row_p95,
                    &row_dark_ratio,
                );
            }
        }
        lanes.retain(|(lo, hi)| hi > lo && hi - lo >= min_lane);
    }

    // Borderless smooth-content guard: preserve the full short axis when a
    // single full-bleed scan has no dark border or light-table framing.
    if lanes.len() == 1 && !has_backlight {
        let outer = (perp_len / 20).max(1);
        let outer_has_black = (0..outer).any(|pos| is_black[pos])
            || (perp_len - outer..perp_len).any(|pos| is_black[pos]);
        let outer_luma = (s_mean[..outer].iter().sum::<f32>()
            + s_mean[perp_len - outer..].iter().sum::<f32>())
            / (outer * 2) as f32;
        let inner_start = perp_len / 4;
        let inner_end = (perp_len * 3 / 4).max(inner_start + 1);
        let inner_luma =
            s_mean[inner_start..inner_end].iter().sum::<f32>() / (inner_end - inner_start) as f32;
        if !outer_has_black
            && outer_luma >= inner_luma * 0.45
            && percentile(&s_std, 0.20) >= peak_std * 0.06
        {
            return (vec![(0, perp_len)], false);
        }
    }

    (lanes, has_backlight)
}

fn lane_prior_ratio(
    pitch_ratio: f32,
    roll_format: Option<&str>,
    aspect_override: Option<f32>,
    trimmed_gate: bool,
) -> f32 {
    let base_ratio = roll_format
        .map(|format| strip_pitch_ratio_for_aspect(format, aspect_override))
        .unwrap_or(pitch_ratio);
    if !trimmed_gate {
        return base_ratio;
    }
    let Some(format) = roll_format else {
        return base_ratio;
    };
    let normalized = format.trim().to_ascii_lowercase();
    if normalized == "135" || normalized == "35mm" || normalized == "35 mm" {
        let default_gate = format_gate_aspect(format).max(0.1);
        let override_ratio = aspect_override
            .filter(|value| value.is_finite() && *value > 0.05)
            .map(|value| value.clamp(0.1, 8.0))
            .unwrap_or(default_gate);
        if (override_ratio - default_gate).abs() <= 0.02 {
            return default_gate;
        }
        return (default_gate * (override_ratio / default_gate)).clamp(0.25, 8.0);
    }
    base_ratio
}

fn trim_outer_frame_borders(
    frames: &mut [(usize, usize)],
    lane_h: usize,
    col_mean: &[f32],
    col_std: &[f32],
    col_dark_ratio: &[f32],
    col_shadow_ratio: &[f32],
) {
    if frames.len() < 2 {
        return;
    }
    let max_scan = ((lane_h as f32 * 0.10).round() as usize).max(2);
    let transition_lookahead = ((lane_h as f32 * 0.02).round() as usize).max(6);

    let (start, end) = frames[0];
    let max_first = max_scan.min((end.saturating_sub(start)) / 3).max(1);
    let mut new_start = start;
    let mut scanned = 0usize;
    while new_start + 4 < end && scanned < max_first {
        let is_left_border = |index: usize| -> bool {
            col_mean[index] > 0.65
                || (col_shadow_ratio[index] >= 0.75
                    && col_std[index] < 0.04
                    && col_mean[index] < 0.24)
        };
        let bright_border = col_mean[new_start] > 0.65;
        let dark_border = col_shadow_ratio[new_start] >= 0.75
            && col_std[new_start] < 0.04
            && col_mean[new_start] < 0.24;
        if !(bright_border || dark_border) {
            // A slight rotation mixes the outer frame edge with fill pixels.
            // Skip those transition columns only when a real border follows.
            let transition_to_border = (1..=transition_lookahead).any(|offset| {
                let candidate = new_start + offset;
                candidate < end && is_left_border(candidate)
            });
            if !transition_to_border {
                break;
            }
        }
        new_start += 1;
        scanned += 1;
    }
    if new_start > start {
        let picture_like = col_shadow_ratio[new_start] < 0.60
            || col_std[new_start] > 0.06
            || col_mean[new_start] > 0.30;
        if picture_like {
            frames[0].0 = new_start;
        }
    }

    let last = frames.len() - 1;
    let (start, end) = frames[last];
    let max_last = max_scan.min((end.saturating_sub(start)) / 3).max(1);
    let mut new_end = end;
    let mut scanned = 0usize;
    while new_end > start + 4 && scanned < max_last {
        let is_right_border = |index: usize| -> bool {
            col_mean[index] > 0.65
                || (col_dark_ratio[index] > 0.60 && col_mean[index] < 0.12 && col_std[index] < 0.02)
        };
        let index = new_end - 1;
        let bright_border = col_mean[index] > 0.65;
        let dark_border =
            col_dark_ratio[index] > 0.60 && col_mean[index] < 0.12 && col_std[index] < 0.02;
        if !(bright_border || dark_border) {
            let transition_to_border = (1..=transition_lookahead)
                .any(|offset| new_end > start + offset && is_right_border(new_end - 1 - offset));
            if !transition_to_border {
                break;
            }
        }
        new_end -= 1;
        scanned += 1;
    }
    if new_end < end {
        let picture_index = new_end.saturating_sub(1).max(start);
        let picture_like = col_mean[picture_index] > 0.09
            || col_dark_ratio[picture_index] < 0.75
            || col_std[picture_index] > 0.035;
        if picture_like {
            frames[last].1 = new_end;
        }
    }
}

fn balance_lane_frame_widths(
    frames: &mut [(usize, usize)],
    axis_len: usize,
    col_mean: &[f32],
    col_std: &[f32],
    col_shadow_ratio: &[f32],
) {
    if frames.len() < 2 {
        return;
    }
    frames.sort_by_key(|frame| frame.0);
    let widths = frames
        .iter()
        .map(|(start, end)| end.saturating_sub(*start) as f32)
        .collect::<Vec<_>>();
    let median_w = percentile(&widths, 0.50);
    if median_w < 8.0 {
        return;
    }
    let minimum_full_width = median_w * 0.94;
    let target_width = median_w.round() as usize;
    let edge_strength = |position: usize| -> f32 {
        if position == 0 || position >= axis_len {
            return f32::INFINITY;
        }
        let outside = position - 1;
        let inside = position;
        (col_mean[inside] - col_mean[outside]).abs()
            + 2.0 * (col_std[inside] - col_std[outside]).abs()
            + 0.5 * (col_shadow_ratio[inside] - col_shadow_ratio[outside]).abs()
    };

    for index in 0..frames.len() {
        let (start, end) = frames[index];
        let width = end.saturating_sub(start);
        if width as f32 >= minimum_full_width {
            continue;
        }
        let mut deficit = target_width.saturating_sub(width);
        if deficit == 0 {
            continue;
        }
        let min_start = if index == 0 {
            0
        } else {
            frames[index - 1].1.saturating_add(1)
        };
        let max_end = if index + 1 == frames.len() {
            axis_len
        } else {
            frames[index + 1].0.saturating_sub(1)
        };
        let mut left_room = start.saturating_sub(min_start);
        let mut right_room = max_end.saturating_sub(end);

        if index == 0 && left_room > 0 {
            // Do not grow through a real backlight or near-black outer border.
            let mut allowed = 0usize;
            while allowed < left_room {
                let column = start - 1 - allowed;
                let hard_border = col_mean[column] > 0.65
                    || (col_mean[column] < 0.05
                        && col_shadow_ratio[column] > 0.90
                        && col_std[column] < 0.02);
                if hard_border {
                    break;
                }
                allowed += 1;
            }
            left_room = allowed;
        }
        if index + 1 == frames.len() && right_room > 0 {
            let mut allowed = 0usize;
            while allowed < right_room {
                let column = end + allowed;
                let hard_border = col_mean[column] > 0.65
                    || (col_mean[column] < 0.05
                        && col_shadow_ratio[column] > 0.90
                        && col_std[column] < 0.02);
                if hard_border {
                    break;
                }
                allowed += 1;
            }
            right_room = allowed;
        }
        if left_room == 0 && right_room == 0 {
            continue;
        }

        let prefer_left = if index == 0 {
            true
        } else if index + 1 == frames.len() {
            false
        } else {
            edge_strength(start) <= edge_strength(end)
        };
        let mut expand_left = |frames: &mut [(usize, usize)], deficit: &mut usize| {
            let amount = (*deficit).min(left_room);
            if amount > 0 {
                frames[index].0 -= amount;
                *deficit -= amount;
                left_room -= amount;
            }
        };
        let mut expand_right = |frames: &mut [(usize, usize)], deficit: &mut usize| {
            let amount = (*deficit).min(right_room);
            if amount > 0 {
                frames[index].1 += amount;
                *deficit -= amount;
                right_room -= amount;
            }
        };
        if prefer_left {
            expand_left(frames, &mut deficit);
            expand_right(frames, &mut deficit);
        } else {
            expand_right(frames, &mut deficit);
            expand_left(frames, &mut deficit);
        }
    }
}

#[derive(Debug, Clone, Default)]
struct LaneFrameDetection {
    frames: Vec<(usize, usize)>,
    found_multi_frame_gap: bool,
    min_div: f32,
    mean_div: f32,
    width_cv: f32,
    mean_gap_width: f32,
}

/// Stage 2: segment one detected picture lane along the strip axis using a
/// periodic gap comb search (matching clear film-base or dark divider gaps)
/// with signed net-gain DP as fallback when inter-frame gaps lack clear contrast.
fn detect_frames_in_lane_evidence(
    gray: &GrayImage,
    horizontal: bool,
    lane_low: usize,
    lane_high: usize,
    prior_ratio: f32,
    allow_fallback: bool,
) -> LaneFrameDetection {
    let (width, height) = gray.dimensions();
    let (axis_len, perp_len) = if horizontal {
        (width as usize, height as usize)
    } else {
        (height as usize, width as usize)
    };
    let lo = lane_low.min(perp_len.saturating_sub(1));
    let hi = lane_high.min(perp_len).max(lo + 1);
    let lane_h = hi - lo;
    if axis_len < 8 || lane_h < 2 {
        return LaneFrameDetection::default();
    }
    let margin = ((lane_h as f32 * 0.10).round() as usize).min(lane_h.saturating_sub(1) / 2);
    let sample_lo = lo + margin;
    let sample_hi = (hi - margin).max(sample_lo + 1);
    let sample_count = (sample_hi - sample_lo) as f32;

    let mut col_mean = vec![0.0f32; axis_len];
    let mut col_std = vec![0.0f32; axis_len];
    let mut col_grad = vec![0.0f32; axis_len];
    let mut col_dark_ratio = vec![0.0f32; axis_len];
    let mut col_shadow_ratio = vec![0.0f32; axis_len];
    for axis in 0..axis_len {
        let mut sum = 0.0f32;
        let mut sum_sq = 0.0f32;
        let mut grad_sum = 0.0f32;
        let mut previous_value = 0.0f32;
        let mut dark_count = 0usize;
        let mut shadow_count = 0usize;
        for (offset, perp) in (sample_lo..sample_hi).enumerate() {
            let (x, y) = if horizontal {
                (axis as u32, perp as u32)
            } else {
                (perp as u32, axis as u32)
            };
            let value = gray.get_pixel(x, y).0[0] as f32 / 255.0;
            if value < 0.10 {
                dark_count += 1;
            }
            if value < 0.14 {
                shadow_count += 1;
            }
            sum += value;
            sum_sq += value * value;
            if offset > 0 {
                grad_sum += (value - previous_value).abs();
            }
            previous_value = value;
        }
        let mean = sum / sample_count;
        col_mean[axis] = mean;
        col_std[axis] = (sum_sq / sample_count - mean * mean).max(0.0).sqrt();
        col_dark_ratio[axis] = dark_count as f32 / sample_count;
        col_shadow_ratio[axis] = shadow_count as f32 / sample_count;
        col_grad[axis] = if sample_hi - sample_lo > 1 {
            grad_sum / (sample_hi - sample_lo - 1) as f32
        } else {
            0.0
        };
    }

    let raw_act = col_std
        .iter()
        .zip(col_grad.iter())
        .map(|(std, grad)| 0.6 * *std + 0.4 * *grad)
        .collect::<Vec<_>>();
    let act = smooth(&raw_act, 1);
    let med_act = percentile(&act, 0.60).max(1.0e-4);
    let med_std = percentile(&col_std, 0.50).max(1.0e-4);
    let p96 = percentile(&col_mean, 0.96);
    let p04 = percentile(&col_mean, 0.04);
    let p50 = percentile(&col_mean, 0.50);
    let bright_base = (p50 + 0.02).max(p96 - 0.10);
    let dark_base = (p50 - 0.02).min(p04 + 0.032);

    let mut raw_gap = vec![0.0f32; axis_len];
    for axis in 0..axis_len {
        let uniform = (1.0 - act[axis] / (med_act * 0.65)).clamp(0.0, 1.0);
        let std_low = (1.0 - col_std[axis] / (med_std * 0.70)).clamp(0.0, 1.0);
        let quiet = std_low.max(uniform);
        let bright_extreme = ((col_mean[axis] - bright_base) / 0.08).clamp(0.0, 1.0);
        // A dark picture edge can be almost as dim as a film-base gap. Require
        // a nearly all-dark column, or a very uniform shadow column that is
        // measurably darker than the image's dark reference.
        let consistent_dark = col_dark_ratio[axis] >= 0.80
            || (col_shadow_ratio[axis] >= 0.80
                && col_mean[axis] <= dark_base - 0.010
                && col_std[axis] < med_std * 0.55);
        let dark_extreme = if consistent_dark {
            ((dark_base - col_mean[axis]) / 0.032).clamp(0.0, 1.0)
        } else {
            0.0
        };
        raw_gap[axis] = (bright_extreme * quiet).max(dark_extreme * quiet);
    }
    let gap = smooth(&raw_gap, 1);

    let active_cols = gap
        .iter()
        .enumerate()
        .filter_map(|(index, value)| (*value < 0.60).then_some(index))
        .collect::<Vec<_>>();
    let (strip_start, strip_end) = if active_cols.len() >= 8 {
        (active_cols[0], active_cols[active_cols.len() - 1] + 1)
    } else {
        (0, axis_len)
    };
    let strip_span = strip_end.saturating_sub(strip_start);
    if strip_span < 4 {
        return if allow_fallback {
            let mut frames = fallback_runs(strip_start, strip_end, lane_h, prior_ratio);
            trim_unbacked_blank_frames(&mut frames, &act, &gap);
            LaneFrameDetection {
                frames,
                ..Default::default()
            }
        } else {
            LaneFrameDetection::default()
        };
    }

    let min_ratio = 0.45f32.min(prior_ratio * 0.55);
    let max_ratio = 2.2f32.max(prior_ratio * 1.45);
    let mut best_score = f32::NEG_INFINITY;
    let mut best_frames: Option<Vec<(usize, usize)>> = None;
    let mut found_multi_frame_gap = false;
    let mut best_min_div = 0.0f32;
    let mut best_mean_div = 0.0f32;
    let mut best_width_cv = 1.0f32;

    for count in 1..=MAX_FRAMES_PER_LANE {
        let pitch = strip_span as f32 / count as f32;
        let ratio = pitch / lane_h as f32;
        if ratio < min_ratio || ratio > max_ratio {
            continue;
        }
        if count == 1 {
            let inset = (strip_span as f32 * 0.15).round() as usize;
            let interior_start = (strip_start + inset).min(strip_end);
            let interior_end = strip_end.saturating_sub(inset).max(interior_start);
            let max_interior_gap = gap[interior_start..interior_end]
                .iter()
                .copied()
                .fold(0.0f32, f32::max);
            let score = 0.30 - max_interior_gap * 0.90;
            if score > best_score {
                best_score = score;
                best_frames = Some(vec![(strip_start, strip_end)]);
            }
            continue;
        }

        let search_r = (pitch * 0.14).round().max(2.0) as usize;
        let mut dividers = Vec::with_capacity(count - 1);
        let mut div_scores = Vec::with_capacity(count - 1);
        let mut valid = true;
        for step in 1..count {
            let approx = (strip_start as f32 + step as f32 * pitch).round() as usize;
            let w0 = approx.saturating_sub(search_r).max(strip_start + 2);
            let w1 = (approx + search_r + 1).min(strip_end.saturating_sub(2));
            if w1 <= w0 {
                valid = false;
                break;
            }
            let mut best_idx = w0;
            let mut best_val = f32::NEG_INFINITY;
            for (offset, &val) in gap[w0..w1].iter().enumerate() {
                if val > best_val {
                    best_val = val;
                    best_idx = w0 + offset;
                }
            }
            dividers.push(best_idx);
            div_scores.push(best_val);
        }
        if !valid || div_scores.is_empty() {
            continue;
        }
        let mean_div = div_scores.iter().sum::<f32>() / div_scores.len() as f32;
        let min_div = div_scores.iter().copied().fold(f32::INFINITY, f32::min);
        // Reject phantom dividers when there is no real clear/dark gap signal.
        if min_div < 0.25 || mean_div < 0.40 {
            continue;
        }
        let mut pts = Vec::with_capacity(count + 1);
        pts.push(strip_start);
        pts.extend(dividers);
        pts.push(strip_end);
        let widths = pts
            .windows(2)
            .map(|pair| pair[1].saturating_sub(pair[0]) as f32)
            .collect::<Vec<_>>();
        let mean_width = (widths.iter().sum::<f32>() / widths.len().max(1) as f32).max(1.0e-4);
        let variance = widths
            .iter()
            .map(|width| (width - mean_width).powi(2))
            .sum::<f32>()
            / widths.len().max(1) as f32;
        let width_cv = variance.sqrt() / mean_width;
        let prior_dist = (ratio - prior_ratio).abs() / prior_ratio.max(0.5);
        let score = mean_div * 0.65 + min_div * 0.45 - width_cv * 0.50 - prior_dist * 0.08;
        if score <= best_score {
            continue;
        }
        let max_step = (pitch * 0.30).round().max(1.0) as usize;
        let mut refined = Vec::with_capacity(count);
        for index in 0..count {
            let mut f0 = pts[index];
            let mut f1 = pts[index + 1];
            if index > 0 {
                let mut steps = 0usize;
                while f0 + 2 < f1 && steps < max_step && gap[f0] > 0.50 {
                    f0 += 1;
                    steps += 1;
                }
            }
            if index + 1 < count {
                let mut steps = 0usize;
                while f1 > f0 + 2 && steps < max_step && gap[f1 - 1] > 0.50 {
                    f1 -= 1;
                    steps += 1;
                }
            }
            if f1 > f0 {
                refined.push((f0, f1));
            }
        }
        if refined.len() == count {
            let refined_widths = refined
                .iter()
                .map(|(start, end)| end.saturating_sub(*start) as f32)
                .collect::<Vec<_>>();
            let refined_mean = (refined_widths.iter().sum::<f32>()
                / refined_widths.len().max(1) as f32)
                .max(1.0e-4);
            let refined_variance = refined_widths
                .iter()
                .map(|width| (width - refined_mean).powi(2))
                .sum::<f32>()
                / refined_widths.len().max(1) as f32;
            let refined_cv = refined_variance.sqrt() / refined_mean;
            found_multi_frame_gap = true;
            best_score = score;
            best_min_div = min_div;
            best_mean_div = mean_div;
            best_width_cv = refined_cv;
            best_frames = Some(refined);
        }
    }

    if found_multi_frame_gap {
        if let Some(mut frames) = best_frames {
            trim_unbacked_blank_frames(&mut frames, &act, &gap);
            trim_outer_frame_borders(
                &mut frames,
                lane_h,
                &col_mean,
                &col_std,
                &col_dark_ratio,
                &col_shadow_ratio,
            );
            balance_lane_frame_widths(
                &mut frames,
                axis_len,
                &col_mean,
                &col_std,
                &col_shadow_ratio,
            );
            let final_gaps = frames
                .windows(2)
                .map(|pair| pair[1].0.saturating_sub(pair[0].1) as f32)
                .collect::<Vec<_>>();
            let mean_gap_width = if final_gaps.is_empty() {
                0.0
            } else {
                final_gaps.iter().sum::<f32>() / final_gaps.len() as f32
            };
            return LaneFrameDetection {
                frames,
                found_multi_frame_gap: true,
                min_div: best_min_div,
                mean_div: best_mean_div,
                width_cv: best_width_cv,
                mean_gap_width,
            };
        }
    }

    if !allow_fallback {
        return LaneFrameDetection::default();
    }

    let peak_act = percentile(&act, 0.95).max(1.0e-6);
    let dp_score = act
        .iter()
        .map(|value| (*value / peak_act).clamp(0.0, 4.0))
        .collect::<Vec<_>>();
    let expected = (lane_h as f32 * prior_ratio.max(0.25)).max(4.0).round() as usize;
    let mut detected = refine_with_dynamic_programming(&dp_score, expected, axis_len);
    detected.retain(|(start, end)| end > start && *end <= axis_len);
    trim_unbacked_blank_frames(&mut detected, &act, &gap);
    if !detected.is_empty() && detected.len() <= MAX_FRAMES_PER_LANE {
        return LaneFrameDetection {
            frames: detected,
            ..Default::default()
        };
    }
    if let Some(single) = best_frames {
        return LaneFrameDetection {
            frames: single,
            ..Default::default()
        };
    }
    let mut frames = fallback_runs(strip_start, strip_end, lane_h, prior_ratio);
    trim_unbacked_blank_frames(&mut frames, &act, &gap);
    LaneFrameDetection {
        frames,
        ..Default::default()
    }
}

fn detect_frames_in_lane(
    gray: &GrayImage,
    horizontal: bool,
    lane_low: usize,
    lane_high: usize,
    prior_ratio: f32,
) -> Vec<(usize, usize)> {
    detect_frames_in_lane_evidence(gray, horizontal, lane_low, lane_high, prior_ratio, true).frames
}

/// Cheap library-suggestion check for camera-scanned strips whose aspect ratio
/// is not extreme enough for the dimension-only fast path. This only accepts
/// clear periodic frame gaps; DP and fallback segmentation are intentionally
/// excluded so ordinary single-frame photos do not produce false suggestions.
pub fn looks_like_multi_frame_strip(image: &DynamicImage) -> bool {
    const SUGGESTION_LONG_EDGE: u32 = 384;
    let (width, height) = (image.width(), image.height());
    if width < 24 || height < 24 {
        return false;
    }
    let long_edge = width.max(height);
    let scaled = if long_edge == SUGGESTION_LONG_EDGE {
        image.clone()
    } else {
        let scale = SUGGESTION_LONG_EDGE as f32 / long_edge as f32;
        image.resize_exact(
            (width as f32 * scale).round().max(1.0) as u32,
            (height as f32 * scale).round().max(1.0) as u32,
            image::imageops::FilterType::Triangle,
        )
    };
    let gray = scaled.to_luma8();
    let primary_horizontal = width >= height;
    for horizontal in [primary_horizontal, !primary_horizontal] {
        let (gray_width, gray_height) = gray.dimensions();
        let perp_len = if horizontal {
            gray_height as usize
        } else {
            gray_width as usize
        };
        if perp_len < 8 {
            continue;
        }
        let (lanes, has_backlight) = detect_perpendicular_lanes(&gray, horizontal);
        if lanes.is_empty() {
            continue;
        }
        let multi_lane = lanes.len() >= 2;
        let mut multi_lane_matches = 0usize;
        for (lane_low, lane_high) in lanes {
            let lane_h = lane_high.saturating_sub(lane_low);
            let lane_ratio = lane_h as f32 / perp_len as f32;
            let evidence =
                detect_frames_in_lane_evidence(&gray, horizontal, lane_low, lane_high, 1.0, false);
            if !evidence.found_multi_frame_gap
                || evidence.frames.len() < 2
                || evidence.mean_gap_width < 1.8
            {
                continue;
            }
            if multi_lane {
                multi_lane_matches += 1;
                continue;
            }
            let clamped_single_lane = has_backlight || lane_ratio <= 0.72;
            if clamped_single_lane
                && evidence.min_div >= 0.42
                && evidence.mean_div >= 0.52
                && evidence.width_cv <= 0.16
            {
                return true;
            }
        }
        // A bright photo background can split ordinary content into two
        // pseudo-lanes. In backlit images require both lanes to carry real
        // periodic gaps; a dark-divider dual-lane scan needs only one.
        let required_multi_lane_matches = if has_backlight { 2 } else { 1 };
        if multi_lane && multi_lane_matches >= required_multi_lane_matches {
            return true;
        }
    }
    false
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
    let perp_low = perp_low.clamp(0.0, 0.98);
    let perp_high = perp_high.clamp((perp_low + 0.02).min(1.0), 1.0);
    let center_axis = (low + high) * 0.5;
    let center_perp = (perp_low + perp_high) * 0.5;
    let radians = tilt.to_radians();
    let (sin, cos) = radians.sin_cos();
    // Rotation must happen in source-pixel space. Using normalized coordinates
    // here stretches the perpendicular displacement by the scan aspect ratio.
    let (upright_dx, upright_dy) = if horizontal {
        (
            (center_axis - 0.5) * axis_len as f32,
            (center_perp - 0.5) * perp_len as f32,
        )
    } else {
        (
            (center_perp - 0.5) * perp_len as f32,
            (center_axis - 0.5) * axis_len as f32,
        )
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
    let (upright_w, upright_h) = upright.dimensions();
    let (axis_len, perp_len) = if horizontal {
        (upright_w as usize, upright_h as usize)
    } else {
        (upright_h as usize, upright_w as usize)
    };
    let safe_inset = safe_inset.clamp(0.0, 0.20);
    let fallback_perp = perpendicular_inset.clamp(0.0, 0.35);
    let (detected_lanes, has_backlight) = detect_perpendicular_lanes(&upright, horizontal);
    let lanes = if detected_lanes.is_empty() {
        let lo = (perp_len as f32 * fallback_perp).round() as usize;
        let hi = (perp_len as f32 * (1.0 - fallback_perp))
            .round()
            .max((lo + 2) as f32) as usize;
        vec![(lo.min(perp_len.saturating_sub(2)), hi.min(perp_len))]
    } else {
        detected_lanes
    };
    let lane_count = lanes.len();
    let mut frames = Vec::new();
    for (lane_lo, lane_hi) in lanes {
        let lane_h = lane_hi.saturating_sub(lane_lo).max(1);
        let trimmed_gate =
            lane_count > 1 || has_backlight || (lane_h as f32) < (perp_len as f32 * 0.85);
        let prior = lane_prior_ratio(pitch_ratio, roll_format, aspect_override, trimmed_gate);
        let lane_frames = detect_frames_in_lane(&upright, horizontal, lane_lo, lane_hi, prior);
        let lane_low_norm = lane_lo as f32 / perp_len.max(1) as f32;
        let lane_high_norm = lane_hi as f32 / perp_len.max(1) as f32;
        let lane_span = (lane_high_norm - lane_low_norm).max(0.02);
        let perp_low = lane_low_norm + lane_span * safe_inset;
        let perp_high = (lane_high_norm - lane_span * safe_inset).max(perp_low + 0.02);
        for (start, end) in lane_frames {
            if frames.len() >= MAX_TOTAL_FRAMES {
                break;
            }
            frames.push(map_upright_region_to_source_with_bounds(
                start, end, axis_len, perp_len, horizontal, tilt, safe_inset, perp_low, perp_high,
            ));
        }
    }
    if frames.is_empty() {
        return Err("No film frames were found in this strip.".to_string());
    }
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

    fn dual_lane_strip(left_frames: u32, right_frames: u32) -> DynamicImage {
        // Mirror a Flextight dual-lane vertical 135 negative scan: two 6-frame
        // strips separated by a black central divider, with bright clear-base
        // inter-frame gaps.
        let (width, height) = (200u32, 720u32);
        let mut image = RgbImage::from_pixel(width, height, Rgb([0, 0, 0]));
        let gap_y = 6u32;
        let frame_h = (height - 7 * gap_y) / 6;
        for &(x0, x1, exposed) in &[(4u32, 84u32, left_frames), (114u32, 194u32, right_frames)] {
            for y in 0..height {
                for x in x0..x1 {
                    image.put_pixel(x, y, Rgb([185, 185, 185]));
                }
            }
            for frame in 0..exposed.min(6) {
                let y0 = gap_y + frame * (frame_h + gap_y);
                for y in y0..(y0 + frame_h).min(height) {
                    for x in x0..x1 {
                        let value = if ((x / 5) + (y / 5)) % 2 == 0 {
                            135
                        } else {
                            55
                        };
                        image.put_pixel(x, y, Rgb([value, value, value]));
                    }
                }
            }
        }
        DynamicImage::ImageRgb8(image)
    }

    #[test]
    fn multi_lane_vertical_negative_strip_detects_both_lanes_and_twelve_frames() {
        let detection = detect_strip_frames_with_format(
            &dual_lane_strip(6, 6),
            Some("135"),
            0.015,
            0.165,
            Some(1.5),
        )
        .unwrap();
        assert_eq!(detection.axis, "vertical");
        assert_eq!(detection.frames.len(), 12, "{detection:?}");
        let left_count = detection
            .frames
            .iter()
            .filter(|frame| frame.x + frame.width < 0.46)
            .count();
        let right_count = detection
            .frames
            .iter()
            .filter(|frame| frame.x > 0.54)
            .count();
        assert_eq!(left_count, 6, "{detection:?}");
        assert_eq!(right_count, 6, "{detection:?}");
    }

    #[test]
    fn partial_dual_lane_strip_does_not_pad_unexposed_capacity_slots() {
        let detection = detect_strip_frames_with_format(
            &dual_lane_strip(4, 6),
            Some("135"),
            0.015,
            0.165,
            Some(1.5),
        )
        .unwrap();
        assert_eq!(detection.axis, "vertical");
        assert_eq!(detection.frames.len(), 10, "{detection:?}");
        let left_count = detection
            .frames
            .iter()
            .filter(|frame| frame.x + frame.width < 0.46)
            .count();
        let right_count = detection
            .frames
            .iter()
            .filter(|frame| frame.x > 0.54)
            .count();
        assert_eq!(left_count, 4, "{detection:?}");
        assert_eq!(right_count, 6, "{detection:?}");
    }

    #[test]
    fn backlit_positive_slide_strip_excludes_light_table_and_detects_three_frames() {
        // Mirror a camera-scanned positive strip: black letterboxing, flat
        // saturated light-table bands, thin dark rebates, and 3 picture frames
        // separated by dark borders.
        let (width, height) = (600u32, 400u32);
        let mut image = RgbImage::from_pixel(width, height, Rgb([2, 2, 2]));
        for y in 74..94 {
            for x in 0..width {
                image.put_pixel(x, y, Rgb([248, 248, 248]));
            }
        }
        for y in 288..304 {
            for x in 0..width {
                image.put_pixel(x, y, Rgb([248, 248, 248]));
            }
        }
        for y in 94..288 {
            for x in 0..width {
                image.put_pixel(x, y, Rgb([28, 28, 28]));
            }
        }
        let frames_x = [(10u32, 190u32), (208u32, 388u32), (406u32, 586u32)];
        for &(x0, x1) in &frames_x {
            for y in 104..278 {
                for x in x0..x1 {
                    let value = if ((x / 8) + (y / 8)) % 2 == 0 {
                        180
                    } else {
                        75
                    };
                    image.put_pixel(x, y, Rgb([value, value, value]));
                }
            }
        }
        let detection = detect_strip_frames_with_format(
            &DynamicImage::ImageRgb8(image),
            Some("135"),
            0.015,
            0.165,
            Some(1.5),
        )
        .unwrap();
        assert_eq!(detection.axis, "horizontal");
        assert_eq!(detection.frames.len(), 3, "{detection:?}");
        for frame in &detection.frames {
            assert!(
                frame.y >= 0.23 && frame.y + frame.height <= 0.72,
                "light-table / rebate should be excluded: {frame:?}"
            );
            assert!(frame.height >= 0.36 && frame.height <= 0.48, "{frame:?}");
        }
    }

    #[test]
    fn looks_like_multi_frame_strip_requires_confident_periodic_gaps() {
        let mut strip = RgbImage::from_pixel(600, 400, Rgb([2, 2, 2]));
        for y in [74..94, 288..304] {
            for x in 0..600 {
                for row in y.clone() {
                    strip.put_pixel(x, row, Rgb([248, 248, 248]));
                }
            }
        }
        for y in 94..288 {
            for x in 0..600 {
                strip.put_pixel(x, y, Rgb([28, 28, 28]));
            }
        }
        for &(x0, x1) in &[(10u32, 190u32), (208, 388), (406, 586)] {
            for y in 104..278 {
                for x in x0..x1 {
                    let value = if ((x / 8) + (y / 8)) % 2 == 0 {
                        180
                    } else {
                        75
                    };
                    strip.put_pixel(x, y, Rgb([value, value, value]));
                }
            }
        }
        assert!(looks_like_multi_frame_strip(&DynamicImage::ImageRgb8(
            strip.clone()
        )));

        // Same camera-scan framing, but only one picture gate: no suggestion.
        let mut single_gate = RgbImage::from_pixel(600, 400, Rgb([2, 2, 2]));
        for y in [74..94, 288..304] {
            for x in 0..600 {
                for row in y.clone() {
                    single_gate.put_pixel(x, row, Rgb([248, 248, 248]));
                }
            }
        }
        for y in 94..288 {
            for x in 0..600 {
                single_gate.put_pixel(x, y, Rgb([28, 28, 28]));
            }
        }
        for y in 104..278 {
            for x in 30..570 {
                let value = if ((x / 8) + (y / 8)) % 2 == 0 {
                    180
                } else {
                    75
                };
                single_gate.put_pixel(x, y, Rgb([value, value, value]));
            }
        }
        assert!(!looks_like_multi_frame_strip(&DynamicImage::ImageRgb8(
            single_gate
        )));

        // A normal single-frame capture with sprocket holes is not a strip.
        let mut sprocket_photo = RgbImage::from_pixel(600, 400, Rgb([205, 150, 120]));
        for y in 100..300 {
            for x in 90..510 {
                let value = if ((x / 10) + (y / 10)) % 2 == 0 {
                    130
                } else {
                    70
                };
                sprocket_photo.put_pixel(x, y, Rgb([value, value, value]));
            }
        }
        for &(y0, y1) in &[(28u32, 62u32), (338, 372)] {
            for x in (30..570).step_by(70) {
                for y in y0..y1 {
                    for px in x..(x + 30).min(600) {
                        sprocket_photo.put_pixel(px, y, Rgb([250, 250, 250]));
                    }
                }
            }
        }
        assert!(!looks_like_multi_frame_strip(&DynamicImage::ImageRgb8(
            sprocket_photo
        )));
    }

    #[test]
    fn looks_like_multi_frame_strip_accepts_dual_lane_scan() {
        let (width, height) = (200u32, 720u32);
        let mut image = RgbImage::from_pixel(width, height, Rgb([0, 0, 0]));
        let gap_y = 6u32;
        let frame_h = (height - 7 * gap_y) / 6;
        for &(x0, x1) in &[(4u32, 84u32), (114u32, 194u32)] {
            for y in 0..height {
                for x in x0..x1 {
                    image.put_pixel(x, y, Rgb([185, 185, 185]));
                }
            }
            for frame in 0..6u32 {
                let y0 = gap_y + frame * (frame_h + gap_y);
                for y in y0..(y0 + frame_h).min(height) {
                    for x in x0..x1 {
                        let value = if ((x / 5) + (y / 5)) % 2 == 0 {
                            135
                        } else {
                            55
                        };
                        image.put_pixel(x, y, Rgb([value, value, value]));
                    }
                }
            }
        }
        assert!(looks_like_multi_frame_strip(&DynamicImage::ImageRgb8(
            image
        )));
    }

    #[test]
    fn text_rebates_and_dark_picture_edges_are_trimmed_without_overcut() {
        let (width, height) = (600u32, 400u32);
        let mut image = RgbImage::from_pixel(width, height, Rgb([2, 2, 2]));
        for y in [74..94, 288..304] {
            for x in 0..width {
                for row in y.clone() {
                    image.put_pixel(x, row, Rgb([248, 248, 248]));
                }
            }
        }
        for y in 94..288 {
            for x in 0..width {
                let text_row = (94..104).contains(&y) || (278..288).contains(&y);
                let value = if text_row && x % 6 == 0 { 200 } else { 28 };
                image.put_pixel(x, y, Rgb([value, value, value]));
            }
        }
        let frames_x = [(10u32, 190u32), (208, 388), (406, 586)];
        for &(x0, x1) in &frames_x {
            for y in 104..278 {
                for x in x0..x1 {
                    let value = if ((x / 8) + (y / 8)) % 2 == 0 {
                        180
                    } else {
                        75
                    };
                    image.put_pixel(x, y, Rgb([value, value, value]));
                }
            }
        }
        // The rightmost gate ends in a dark picture area, not a film-base gap.
        for y in 104..278 {
            for x in 560..586 {
                image.put_pixel(x, y, Rgb([38, 38, 38]));
            }
        }
        let detection = detect_strip_frames_with_format(
            &DynamicImage::ImageRgb8(image),
            Some("135"),
            0.015,
            0.165,
            Some(1.5),
        )
        .unwrap();
        assert_eq!(detection.frames.len(), 3, "{detection:?}");
        let widths = detection
            .frames
            .iter()
            .map(|frame| frame.width)
            .collect::<Vec<_>>();
        let max_width = widths.iter().copied().fold(0.0f32, f32::max);
        let min_width = widths.iter().copied().fold(f32::INFINITY, f32::min);
        assert!(max_width / min_width <= 1.06, "{detection:?}");
        for frame in &detection.frames {
            assert!(
                frame.y >= 0.26 && frame.y + frame.height <= 0.695,
                "text rebate leaked into the gate: {frame:?}"
            );
            assert!(
                frame.height >= 0.405 && frame.height <= 0.435,
                "picture gate was over-trimmed: {frame:?}"
            );
        }
    }

    #[test]
    fn equal_width_check_recovers_a_frame_edge_lost_in_a_dark_gap() {
        let (width, height) = (420u32, 100u32);
        let mut image = RgbImage::from_pixel(width, height, Rgb([30, 30, 30]));
        for &start in &[12u32, 150u32, 288u32] {
            for y in 0..height {
                for x in start..start + 120 {
                    let value = if ((x / 6) + (y / 6)) % 2 == 0 {
                        210
                    } else {
                        95
                    };
                    image.put_pixel(x, y, Rgb([value, value, value]));
                }
            }
        }
        // The second frame starts with a featureless dark picture area that is
        // almost identical to the film-base gaps on either side.
        for y in 0..height {
            for x in 150..174 {
                image.put_pixel(x, y, Rgb([31, 31, 31]));
            }
        }
        let detection = detect_strip_frames(&DynamicImage::ImageRgb8(image), 1.085, 0.0).unwrap();
        assert_eq!(detection.frames.len(), 3, "{detection:?}");
        let widths = detection
            .frames
            .iter()
            .map(|frame| frame.width)
            .collect::<Vec<_>>();
        let max_width = widths.iter().copied().fold(0.0f32, f32::max);
        let min_width = widths.iter().copied().fold(f32::INFINITY, f32::min);
        assert!(
            max_width / min_width <= 1.05,
            "equal-width check should restore the dark edge: {detection:?}"
        );
        assert!(
            detection.frames[1].width >= 120.0 / 420.0 * 0.96,
            "{detection:?}"
        );
    }
}
