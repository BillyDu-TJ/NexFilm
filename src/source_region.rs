//! Virtual-subframe source-region extraction.
//!
//! A subframe shares its source file with the parent strip. The region is kept
//! in normalized, unrotated source coordinates; the optional tilt turns the
//! extracted rectangle upright without rewriting the file.

use crate::app_state::SourceRegion;
use crate::dust_removal::DustSpot;
use image::{ImageBuffer, Rgb};
use rayon::prelude::*;

const MIN_REGION_EDGE: f32 = 0.001;
const ROI_SAFETY_MARGIN_PX: f32 = 2.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SourcePixelBounds {
    pub x0: u32,
    pub y0: u32,
    pub width: u32,
    pub height: u32,
}

fn sanitize_region(region: &SourceRegion) -> (f32, f32, f32, f32, f32) {
    let width = region.width.clamp(MIN_REGION_EDGE, 1.0);
    let height = region.height.clamp(MIN_REGION_EDGE, 1.0);
    let x = region.x.clamp(0.0, (1.0 - width).max(0.0));
    let y = region.y.clamp(0.0, (1.0 - height).max(0.0));
    let angle = if region.angle_degrees.is_finite() {
        region.angle_degrees.clamp(-45.0, 45.0)
    } else {
        0.0
    };
    (x, y, width, height, angle)
}

pub fn region_pixel_size(
    source_width: u32,
    source_height: u32,
    region: &SourceRegion,
) -> (u32, u32) {
    let (_, _, width, height, _) = sanitize_region(region);
    (
        ((source_width as f32 * width).round() as u32).max(1),
        ((source_height as f32 * height).round() as u32).max(1),
    )
}

pub fn region_source_bounds(
    source_width: u32,
    source_height: u32,
    region: &SourceRegion,
) -> SourcePixelBounds {
    if source_width == 0 || source_height == 0 {
        return SourcePixelBounds {
            x0: 0,
            y0: 0,
            width: 0,
            height: 0,
        };
    }
    let (x, y, width, height, angle) = sanitize_region(region);
    let center_x = (x + width * 0.5) * source_width as f32;
    let center_y = (y + height * 0.5) * source_height as f32;
    let (native_width, native_height) = region_pixel_size(source_width, source_height, region);
    let half_width = native_width as f32 * 0.5;
    let half_height = native_height as f32 * 0.5;
    let (sin, cos) = if angle.abs() < 0.0001 {
        (0.0, 1.0)
    } else {
        angle.to_radians().sin_cos()
    };
    let mut min_x = f32::INFINITY;
    let mut max_x = f32::NEG_INFINITY;
    let mut min_y = f32::INFINITY;
    let mut max_y = f32::NEG_INFINITY;
    for (local_x, local_y) in [
        (-half_width, -half_height),
        (half_width, -half_height),
        (half_width, half_height),
        (-half_width, half_height),
    ] {
        let source_x = center_x + local_x * cos - local_y * sin;
        let source_y = center_y + local_x * sin + local_y * cos;
        min_x = min_x.min(source_x);
        max_x = max_x.max(source_x);
        min_y = min_y.min(source_y);
        max_y = max_y.max(source_y);
    }
    let max_width = source_width as f32;
    let max_height = source_height as f32;
    let x0 = (min_x - ROI_SAFETY_MARGIN_PX).floor().clamp(0.0, max_width) as u32;
    let y0 = (min_y - ROI_SAFETY_MARGIN_PX)
        .floor()
        .clamp(0.0, max_height) as u32;
    let x1 = (max_x + ROI_SAFETY_MARGIN_PX).ceil().clamp(0.0, max_width) as u32;
    let y1 = (max_y + ROI_SAFETY_MARGIN_PX).ceil().clamp(0.0, max_height) as u32;
    let x0 = x0.min(source_width.saturating_sub(1));
    let y0 = y0.min(source_height.saturating_sub(1));
    let x1 = x1.max((x0 + 1).min(source_width));
    let y1 = y1.max((y0 + 1).min(source_height));
    SourcePixelBounds {
        x0,
        y0,
        width: x1.saturating_sub(x0),
        height: y1.saturating_sub(y0),
    }
}

/// Ask decoders for enough source pixels that the cropped proxy still reaches
/// the requested long edge. A six-frame strip otherwise yields a six-times
/// smaller Develop proxy.
pub fn region_adjusted_decode_target(target_long_edge: u32, region: Option<&SourceRegion>) -> u32 {
    let Some(region) = region else {
        return target_long_edge;
    };
    let (_, _, width, height, _) = sanitize_region(region);
    let fraction = width.min(height).clamp(0.02, 1.0);
    ((target_long_edge as f32 / fraction).ceil() as u32).clamp(target_long_edge.max(1), 8_192)
}

pub(crate) fn crop_output_size(
    source_width: u32,
    source_height: u32,
    region: &SourceRegion,
    target_long_edge: Option<u32>,
) -> (u32, u32) {
    let (native_width, native_height) = region_pixel_size(source_width, source_height, region);
    let Some(target_long_edge) = target_long_edge.filter(|target| *target > 0) else {
        return (native_width, native_height);
    };
    let long_edge = native_width.max(native_height);
    if long_edge <= target_long_edge {
        return (native_width, native_height);
    }
    let scale = target_long_edge as f32 / long_edge as f32;
    (
        ((native_width as f32 * scale).round() as u32).max(1),
        ((native_height as f32 * scale).round() as u32).max(1),
    )
}

pub(crate) fn source_position(
    output_x: f32,
    output_y: f32,
    output_width: u32,
    output_height: u32,
    source_width: u32,
    source_height: u32,
    region: &SourceRegion,
) -> (f32, f32) {
    let (x, y, width, height, angle) = sanitize_region(region);
    let (native_width, native_height) = region_pixel_size(source_width, source_height, region);
    let scale_x = native_width as f32 / output_width.max(1) as f32;
    let scale_y = native_height as f32 / output_height.max(1) as f32;
    let local_x = (output_x - output_width as f32 * 0.5) * scale_x;
    let local_y = (output_y - output_height as f32 * 0.5) * scale_y;
    let (dx, dy) = if angle.abs() < 0.0001 {
        (local_x, local_y)
    } else {
        let radians = angle.to_radians();
        let (sin, cos) = radians.sin_cos();
        (local_x * cos - local_y * sin, local_x * sin + local_y * cos)
    };
    let center_x = (x + width * 0.5) * source_width as f32;
    let center_y = (y + height * 0.5) * source_height as f32;
    (center_x + dx, center_y + dy)
}

/// Offsets (in output pixel units) used to integrate one output pixel over
/// the source area it covers. When the source is reduced by more than 1.5x a
/// single bilinear tap aliases high-frequency content, so sample a bounded
/// uniform grid across the pixel footprint instead.
pub(crate) fn box_sample_offsets(scale: f32) -> Vec<f32> {
    let count = if scale > 1.5 {
        (scale.ceil() as u32).clamp(2, 6) as usize
    } else {
        1
    };
    (0..count)
        .map(|index| (index as f32 + 0.5) / count as f32 - 0.5)
        .collect()
}

fn crop_scale_factors(
    source_width: u32,
    source_height: u32,
    output_width: u32,
    output_height: u32,
    region: &SourceRegion,
) -> (f32, f32) {
    let (native_width, native_height) = region_pixel_size(source_width, source_height, region);
    (
        native_width as f32 / output_width.max(1) as f32,
        native_height as f32 / output_height.max(1) as f32,
    )
}

/// Map a normalized point in the extracted (tilted) subframe back to parent
/// source pixels. This is the continuous-coordinate form of `source_position`
/// used by the crop pipeline.
pub fn subframe_uv_to_source_px(
    uv: [f32; 2],
    source_w: u32,
    source_h: u32,
    region: &SourceRegion,
) -> [f32; 2] {
    if source_w == 0 || source_h == 0 {
        return [0.0, 0.0];
    }
    let (x, y, width, height, angle) = sanitize_region(region);
    let (output_width, output_height) = region_pixel_size(source_w, source_h, region);
    let center_x = (x + width * 0.5) * source_w as f32;
    let center_y = (y + height * 0.5) * source_h as f32;
    let local_x = (uv[0] - 0.5) * output_width as f32;
    let local_y = (uv[1] - 0.5) * output_height as f32;
    let (sin, cos) = if angle.abs() < 0.0001 {
        (0.0, 1.0)
    } else {
        angle.to_radians().sin_cos()
    };
    [
        center_x + local_x * cos - local_y * sin,
        center_y + local_x * sin + local_y * cos,
    ]
}

/// Exact inverse of `subframe_uv_to_source_px`.
pub fn source_px_to_subframe_uv(
    px: [f32; 2],
    source_w: u32,
    source_h: u32,
    region: &SourceRegion,
) -> [f32; 2] {
    if source_w == 0 || source_h == 0 {
        return [0.5, 0.5];
    }
    let (x, y, width, height, angle) = sanitize_region(region);
    let (output_width, output_height) = region_pixel_size(source_w, source_h, region);
    let center_x = (x + width * 0.5) * source_w as f32;
    let center_y = (y + height * 0.5) * source_h as f32;
    let dx = px[0] - center_x;
    let dy = px[1] - center_y;
    let (sin, cos) = if angle.abs() < 0.0001 {
        (0.0, 1.0)
    } else {
        angle.to_radians().sin_cos()
    };
    let local_x = dx * cos + dy * sin;
    let local_y = -dx * sin + dy * cos;
    [
        local_x / output_width as f32 + 0.5,
        local_y / output_height as f32 + 0.5,
    ]
}

fn subframe_point_is_inside(uv: [f32; 2]) -> bool {
    const EDGE_EPSILON: f32 = 1.0e-6;
    uv[0].is_finite()
        && uv[1].is_finite()
        && uv[0] >= -EDGE_EPSILON
        && uv[0] <= 1.0 + EDGE_EPSILON
        && uv[1] >= -EDGE_EPSILON
        && uv[1] <= 1.0 + EDGE_EPSILON
}

/// Move dust/scratch edits from one subframe crop to another without losing
/// their physical position on the parent scan.
pub fn remap_dust_spots_between_regions(
    spots: &[DustSpot],
    source_w: u32,
    source_h: u32,
    old_region: &SourceRegion,
    new_region: &SourceRegion,
) -> Vec<DustSpot> {
    if spots.is_empty() {
        return Vec::new();
    }
    let (old_width, old_height) = region_pixel_size(source_w, source_h, old_region);
    let (new_width, new_height) = region_pixel_size(source_w, source_h, new_region);
    let old_short_edge = old_width.min(old_height).max(1) as f32;
    let new_short_edge = new_width.min(new_height).max(1) as f32;
    let radius_scale = old_short_edge / new_short_edge;
    let map_point = |point: [f32; 2]| {
        let source = subframe_uv_to_source_px(point, source_w, source_h, old_region);
        source_px_to_subframe_uv(source, source_w, source_h, new_region)
    };
    spots
        .iter()
        .filter_map(|spot| {
            let points = spot
                .points
                .iter()
                .map(|point| map_point(*point))
                .filter(|point| subframe_point_is_inside(*point))
                .map(|point| [point[0].clamp(0.0, 1.0), point[1].clamp(0.0, 1.0)])
                .collect::<Vec<_>>();
            if points.is_empty() {
                return None;
            }
            let mut remapped = spot.clone();
            remapped.points = points;
            remapped.radius = spot.radius * radius_scale;
            if spot.source_offset[0].abs() > 1.0e-6 || spot.source_offset[1].abs() > 1.0e-6 {
                let anchor = spot.points.first().copied().unwrap_or([0.0, 0.0]);
                let mapped_anchor = map_point(anchor);
                let shifted = [
                    anchor[0] + spot.source_offset[0],
                    anchor[1] + spot.source_offset[1],
                ];
                let mapped_shifted = map_point(shifted);
                remapped.source_offset = [
                    mapped_shifted[0] - mapped_anchor[0],
                    mapped_shifted[1] - mapped_anchor[1],
                ];
            } else {
                remapped.source_offset = [0.0, 0.0];
            }
            Some(remapped)
        })
        .collect()
}

fn sample_bilinear_u16(
    source: &ImageBuffer<Rgb<u16>, Vec<u16>>,
    x: f32,
    y: f32,
) -> Option<[f32; 3]> {
    let width = source.width();
    let height = source.height();
    if width == 0 || height == 0 || !x.is_finite() || !y.is_finite() {
        return None;
    }
    let x = x.clamp(0.5, width as f32 - 0.5) - 0.5;
    let y = y.clamp(0.5, height as f32 - 0.5) - 0.5;
    let x0 = x.floor();
    let y0 = y.floor();
    let tx = x - x0;
    let ty = y - y0;
    let mut result = [0.0f32; 3];
    let mut total_weight = 0.0f32;
    for (offset_y, weight_y) in [(0.0, 1.0 - ty), (1.0, ty)] {
        for (offset_x, weight_x) in [(0.0, 1.0 - tx), (1.0, tx)] {
            let sample_x = x0 + offset_x;
            let sample_y = y0 + offset_y;
            if sample_x < 0.0
                || sample_y < 0.0
                || sample_x >= width as f32
                || sample_y >= height as f32
            {
                continue;
            }
            let pixel = source.get_pixel(sample_x as u32, sample_y as u32);
            let converted = pixel.0.map(|value| value as f32 / 65535.0);
            let weight = weight_x * weight_y;
            total_weight += weight;
            for channel in 0..3 {
                result[channel] += converted[channel] * weight;
            }
        }
    }
    (total_weight > f32::EPSILON).then(|| result.map(|value| value / total_weight))
}

fn sample_bilinear_f32(
    source: &ImageBuffer<Rgb<f32>, Vec<f32>>,
    x: f32,
    y: f32,
) -> Option<[f32; 3]> {
    let width = source.width();
    let height = source.height();
    if width == 0 || height == 0 || !x.is_finite() || !y.is_finite() {
        return None;
    }
    let x = x.clamp(0.5, width as f32 - 0.5) - 0.5;
    let y = y.clamp(0.5, height as f32 - 0.5) - 0.5;
    let x0 = x.floor();
    let y0 = y.floor();
    let tx = x - x0;
    let ty = y - y0;
    let mut result = [0.0f32; 3];
    let mut total_weight = 0.0f32;
    for (offset_y, weight_y) in [(0.0, 1.0 - ty), (1.0, ty)] {
        for (offset_x, weight_x) in [(0.0, 1.0 - tx), (1.0, tx)] {
            let sample_x = x0 + offset_x;
            let sample_y = y0 + offset_y;
            if sample_x < 0.0
                || sample_y < 0.0
                || sample_x >= width as f32
                || sample_y >= height as f32
            {
                continue;
            }
            let pixel = source.get_pixel(sample_x as u32, sample_y as u32);
            let weight = weight_x * weight_y;
            total_weight += weight;
            for channel in 0..3 {
                result[channel] += pixel[channel] * weight;
            }
        }
    }
    (total_weight > f32::EPSILON).then(|| result.map(|value| value / total_weight))
}

fn sample_bilinear_u8(source: &ImageBuffer<Rgb<u8>, Vec<u8>>, x: f32, y: f32) -> Option<[f32; 3]> {
    let width = source.width();
    let height = source.height();
    if width == 0 || height == 0 || !x.is_finite() || !y.is_finite() {
        return None;
    }
    let x = x.clamp(0.5, width as f32 - 0.5) - 0.5;
    let y = y.clamp(0.5, height as f32 - 0.5) - 0.5;
    let x0 = x.floor();
    let y0 = y.floor();
    let tx = x - x0;
    let ty = y - y0;
    let mut result = [0.0f32; 3];
    let mut total_weight = 0.0f32;
    for (offset_y, weight_y) in [(0.0, 1.0 - ty), (1.0, ty)] {
        for (offset_x, weight_x) in [(0.0, 1.0 - tx), (1.0, tx)] {
            let sample_x = x0 + offset_x;
            let sample_y = y0 + offset_y;
            if sample_x < 0.0
                || sample_y < 0.0
                || sample_x >= width as f32
                || sample_y >= height as f32
            {
                continue;
            }
            let pixel = source.get_pixel(sample_x as u32, sample_y as u32);
            let weight = weight_x * weight_y;
            total_weight += weight;
            for channel in 0..3 {
                result[channel] += pixel[channel] as f32 / 255.0 * weight;
            }
        }
    }
    (total_weight > f32::EPSILON).then(|| result.map(|value| value / total_weight))
}

pub fn crop_u16(
    source: &ImageBuffer<Rgb<u16>, Vec<u16>>,
    region: &SourceRegion,
) -> ImageBuffer<Rgb<u16>, Vec<u16>> {
    let (source_width, source_height) = source.dimensions();
    crop_u16_from_roi(source, 0, 0, source_width, source_height, region, None)
}

pub fn crop_u16_from_roi(
    roi: &ImageBuffer<Rgb<u16>, Vec<u16>>,
    roi_x0: u32,
    roi_y0: u32,
    full_source_width: u32,
    full_source_height: u32,
    region: &SourceRegion,
    target_long_edge: Option<u32>,
) -> ImageBuffer<Rgb<u16>, Vec<u16>> {
    let (output_width, output_height) = crop_output_size(
        full_source_width,
        full_source_height,
        region,
        target_long_edge,
    );
    let (scale_x, scale_y) = crop_scale_factors(
        full_source_width,
        full_source_height,
        output_width,
        output_height,
        region,
    );
    let x_offsets = box_sample_offsets(scale_x);
    let y_offsets = box_sample_offsets(scale_y);
    let mut output = ImageBuffer::new(output_width, output_height);
    let row_samples = output_width as usize * 3;
    output
        .as_mut()
        .par_chunks_exact_mut(row_samples)
        .enumerate()
        .for_each(|(out_y, row)| {
            for out_x in 0..output_width as usize {
                let mut sums = [0.0f32; 3];
                let mut valid_samples = 0u32;
                for &offset_y in &y_offsets {
                    for &offset_x in &x_offsets {
                        let (source_x, source_y) = source_position(
                            out_x as f32 + 0.5 + offset_x,
                            out_y as f32 + 0.5 + offset_y,
                            output_width,
                            output_height,
                            full_source_width,
                            full_source_height,
                            region,
                        );
                        if let Some(sampled) = sample_bilinear_u16(
                            roi,
                            source_x - roi_x0 as f32,
                            source_y - roi_y0 as f32,
                        ) {
                            for channel in 0..3 {
                                sums[channel] += sampled[channel];
                            }
                            valid_samples += 1;
                        }
                    }
                }
                let pixel = if valid_samples > 0 {
                    let divisor = valid_samples as f32;
                    sums.map(|value| ((value / divisor).clamp(0.0, 1.0) * 65535.0).round() as u16)
                } else {
                    [0, 0, 0]
                };
                row[out_x * 3..out_x * 3 + 3].copy_from_slice(&pixel);
            }
        });
    output
}

pub fn crop_f32(
    source: &ImageBuffer<Rgb<f32>, Vec<f32>>,
    region: &SourceRegion,
) -> ImageBuffer<Rgb<f32>, Vec<f32>> {
    let (source_width, source_height) = source.dimensions();
    crop_f32_from_roi(source, 0, 0, source_width, source_height, region, None)
}

pub fn crop_f32_from_roi(
    roi: &ImageBuffer<Rgb<f32>, Vec<f32>>,
    roi_x0: u32,
    roi_y0: u32,
    full_source_width: u32,
    full_source_height: u32,
    region: &SourceRegion,
    target_long_edge: Option<u32>,
) -> ImageBuffer<Rgb<f32>, Vec<f32>> {
    let (output_width, output_height) = crop_output_size(
        full_source_width,
        full_source_height,
        region,
        target_long_edge,
    );
    let (scale_x, scale_y) = crop_scale_factors(
        full_source_width,
        full_source_height,
        output_width,
        output_height,
        region,
    );
    let x_offsets = box_sample_offsets(scale_x);
    let y_offsets = box_sample_offsets(scale_y);
    let mut output = ImageBuffer::new(output_width, output_height);
    let row_samples = output_width as usize * 3;
    output
        .as_mut()
        .par_chunks_exact_mut(row_samples)
        .enumerate()
        .for_each(|(out_y, row)| {
            for out_x in 0..output_width as usize {
                let mut sums = [0.0f32; 3];
                let mut valid_samples = 0u32;
                for &offset_y in &y_offsets {
                    for &offset_x in &x_offsets {
                        let (source_x, source_y) = source_position(
                            out_x as f32 + 0.5 + offset_x,
                            out_y as f32 + 0.5 + offset_y,
                            output_width,
                            output_height,
                            full_source_width,
                            full_source_height,
                            region,
                        );
                        if let Some(sampled) = sample_bilinear_f32(
                            roi,
                            source_x - roi_x0 as f32,
                            source_y - roi_y0 as f32,
                        ) {
                            for channel in 0..3 {
                                sums[channel] += sampled[channel];
                            }
                            valid_samples += 1;
                        }
                    }
                }
                let pixel = if valid_samples > 0 {
                    let divisor = valid_samples as f32;
                    sums.map(|value| value / divisor)
                } else {
                    [0.0; 3]
                };
                row[out_x * 3..out_x * 3 + 3].copy_from_slice(&pixel);
            }
        });
    output
}

pub(crate) fn crop_quality(
    quality: &crate::raw_backend::QualityMask,
    source_width: u32,
    source_height: u32,
    region: &SourceRegion,
) -> crate::raw_backend::QualityMask {
    crop_quality_with_target(quality, source_width, source_height, region, None)
}

pub(crate) fn crop_quality_with_target(
    quality: &crate::raw_backend::QualityMask,
    source_width: u32,
    source_height: u32,
    region: &SourceRegion,
    target_long_edge: Option<u32>,
) -> crate::raw_backend::QualityMask {
    let (output_width, output_height) =
        crop_output_size(source_width, source_height, region, target_long_edge);
    let mut output =
        crate::raw_backend::QualityMask::new(output_width as usize * output_height as usize);
    if quality.valid.len() != source_width as usize * source_height as usize {
        return output;
    }
    let row_len = output_width as usize;
    output
        .valid
        .par_chunks_exact_mut(row_len)
        .zip(output.flags.par_chunks_exact_mut(row_len))
        .enumerate()
        .for_each(|(out_y, (valid_row, flags_row))| {
            for out_x in 0..row_len {
                let (source_x, source_y) = source_position(
                    out_x as f32 + 0.5,
                    out_y as f32 + 0.5,
                    output_width,
                    output_height,
                    source_width,
                    source_height,
                    region,
                );
                let source_x = source_x
                    .floor()
                    .clamp(0.0, source_width.saturating_sub(1) as f32)
                    as usize;
                let source_y = source_y
                    .floor()
                    .clamp(0.0, source_height.saturating_sub(1) as f32)
                    as usize;
                let source_index = source_y * source_width as usize + source_x;
                valid_row[out_x] = quality.valid[source_index];
                flags_row[out_x] = quality.flags[source_index];
            }
        });
    output
}

pub fn crop_rgb8(
    source: &ImageBuffer<Rgb<u8>, Vec<u8>>,
    region: &SourceRegion,
) -> ImageBuffer<Rgb<u8>, Vec<u8>> {
    let (source_width, source_height) = source.dimensions();
    crop_rgb8_from_roi(source, 0, 0, source_width, source_height, region, None)
}

pub fn crop_rgb8_from_roi(
    roi: &ImageBuffer<Rgb<u8>, Vec<u8>>,
    roi_x0: u32,
    roi_y0: u32,
    full_source_width: u32,
    full_source_height: u32,
    region: &SourceRegion,
    target_long_edge: Option<u32>,
) -> ImageBuffer<Rgb<u8>, Vec<u8>> {
    let (output_width, output_height) = crop_output_size(
        full_source_width,
        full_source_height,
        region,
        target_long_edge,
    );
    let (scale_x, scale_y) = crop_scale_factors(
        full_source_width,
        full_source_height,
        output_width,
        output_height,
        region,
    );
    let x_offsets = box_sample_offsets(scale_x);
    let y_offsets = box_sample_offsets(scale_y);
    let mut output = ImageBuffer::new(output_width, output_height);
    let row_samples = output_width as usize * 3;
    output
        .as_mut()
        .par_chunks_exact_mut(row_samples)
        .enumerate()
        .for_each(|(out_y, row)| {
            for out_x in 0..output_width as usize {
                let mut sums = [0.0f32; 3];
                let mut valid_samples = 0u32;
                for &offset_y in &y_offsets {
                    for &offset_x in &x_offsets {
                        let (source_x, source_y) = source_position(
                            out_x as f32 + 0.5 + offset_x,
                            out_y as f32 + 0.5 + offset_y,
                            output_width,
                            output_height,
                            full_source_width,
                            full_source_height,
                            region,
                        );
                        if let Some(sampled) = sample_bilinear_u8(
                            roi,
                            source_x - roi_x0 as f32,
                            source_y - roi_y0 as f32,
                        ) {
                            for channel in 0..3 {
                                sums[channel] += sampled[channel];
                            }
                            valid_samples += 1;
                        }
                    }
                }
                let pixel = if valid_samples > 0 {
                    let divisor = valid_samples as f32;
                    sums.map(|value| ((value / divisor).clamp(0.0, 1.0) * 255.0).round() as u8)
                } else {
                    [0, 0, 0]
                };
                row[out_x * 3..out_x * 3 + 3].copy_from_slice(&pixel);
            }
        });
    output
}

pub fn crop_base64_thumbnail(encoded: &str, region: &SourceRegion) -> Option<String> {
    use base64::Engine;
    let raw = base64::engine::general_purpose::STANDARD
        .decode(encoded.trim())
        .ok()?;
    let image = image::load_from_memory(&raw).ok()?.to_rgb8();
    let cropped = crop_rgb8(&image, region);
    let mut cursor = std::io::Cursor::new(Vec::new());
    cropped
        .write_to(&mut cursor, image::ImageOutputFormat::Jpeg(80))
        .ok()?;
    Some(base64::engine::general_purpose::STANDARD.encode(cursor.into_inner()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{ImageBuffer, Rgb};

    fn source() -> ImageBuffer<Rgb<u16>, Vec<u16>> {
        let mut image = ImageBuffer::new(20, 10);
        for (x, _, pixel) in image.enumerate_pixels_mut() {
            *pixel = Rgb([(x as u16) * 1000, 100, 200]);
        }
        image
    }

    #[test]
    fn unrotated_crop_preserves_source_samples() {
        let region = SourceRegion {
            x: 0.25,
            y: 0.2,
            width: 0.5,
            height: 0.6,
            ..Default::default()
        };
        let cropped = crop_u16(&source(), &region);
        assert_eq!(cropped.dimensions(), (10, 6));
        assert_eq!(cropped.get_pixel(0, 0).0[0], 5000);
        assert_eq!(cropped.get_pixel(9, 5).0[0], 14000);
    }

    #[test]
    fn target_grows_for_a_small_virtual_subframe() {
        let region = SourceRegion {
            x: 0.0,
            y: 0.0,
            width: 0.125,
            height: 1.0,
            ..Default::default()
        };
        assert_eq!(region_adjusted_decode_target(2560, Some(&region)), 8_192);
    }

    #[test]
    fn tilted_crop_preserves_a_flat_source_without_black_edges() {
        let source = ImageBuffer::from_pixel(200, 200, Rgb([12000u16, 18000, 24000]));
        let region = SourceRegion {
            x: 0.2,
            y: 0.2,
            width: 0.6,
            height: 0.6,
            angle_degrees: 7.5,
            ..Default::default()
        };
        let cropped = crop_u16(&source, &region);
        assert_eq!(cropped.dimensions(), (120, 120));
        assert!(cropped.pixels().all(|pixel| {
            (pixel[0] as i32 - 12000).abs() <= 1
                && (pixel[1] as i32 - 18000).abs() <= 1
                && (pixel[2] as i32 - 24000).abs() <= 1
        }));
    }

    #[test]
    fn fractional_edge_crop_normalizes_available_bilinear_weight() {
        let source = ImageBuffer::from_pixel(17, 13, Rgb([9000u16, 12000, 15000]));
        let region = SourceRegion {
            x: 0.0,
            y: 0.0,
            width: 0.17,
            height: 0.37,
            angle_degrees: 7.0,
            ..Default::default()
        };
        let cropped = crop_u16(&source, &region);
        assert_eq!(
            cropped.dimensions(),
            region_pixel_size(source.width(), source.height(), &region)
        );
        assert!(cropped
            .pixels()
            .all(|pixel| pixel.0 == [9000, 12000, 15000]));
    }

    #[test]
    fn quality_mask_uses_the_tilted_source_mapping_and_crop_size() {
        let source_width = 40u32;
        let source_height = 20u32;
        let source = ImageBuffer::from_pixel(source_width, source_height, Rgb([0.5f32; 3]));
        let region = SourceRegion {
            x: 0.25,
            y: 0.25,
            width: 0.5,
            height: 0.5,
            angle_degrees: 12.0,
            ..Default::default()
        };
        let cropped = crop_f32(&source, &region);
        let mut quality =
            crate::raw_backend::QualityMask::new((source_width * source_height) as usize);
        for y in 0..source_height {
            for x in 0..source_width {
                quality.valid[(y * source_width + x) as usize] = x < source_width / 2;
            }
        }
        let cropped_quality = crop_quality(&quality, source_width, source_height, &region);
        assert_eq!(
            region_pixel_size(source_width, source_height, &region),
            (cropped.width(), cropped.height())
        );
        assert_eq!(
            cropped_quality.valid.len(),
            (cropped.width() * cropped.height()) as usize
        );
        let row_valid = |row: u32| {
            let start = (row * cropped.width()) as usize;
            cropped_quality.valid[start..start + cropped.width() as usize]
                .iter()
                .filter(|valid| **valid)
                .count()
        };
        assert_ne!(row_valid(0), row_valid(cropped.height() - 1));
    }

    #[test]
    fn region_source_bounds_adds_safety_margin_and_clamps_to_source() {
        let region = SourceRegion {
            x: 0.25,
            y: 0.25,
            width: 0.5,
            height: 0.5,
            ..Default::default()
        };
        assert_eq!(
            region_source_bounds(100, 80, &region),
            SourcePixelBounds {
                x0: 23,
                y0: 18,
                width: 54,
                height: 44,
            }
        );

        let edge = SourceRegion {
            x: 0.0,
            y: 0.0,
            width: 0.01,
            height: 0.01,
            angle_degrees: 7.5,
            ..Default::default()
        };
        let bounds = region_source_bounds(10, 10, &edge);
        assert_eq!(bounds.x0, 0);
        assert_eq!(bounds.y0, 0);
        assert!(bounds.x0 + bounds.width <= 10);
        assert!(bounds.y0 + bounds.height <= 10);
        assert!(bounds.width > 0 && bounds.height > 0);
    }

    #[test]
    fn roi_crop_matches_full_crop_for_upright_and_tilted_regions() {
        let (width, height) = (240u32, 160u32);
        let source_u16 = ImageBuffer::from_fn(width, height, |x, y| {
            Rgb([
                ((x * 137 + y * 53 + 4000) % 65536) as u16,
                ((x * 211 + y * 97 + 9000) % 65536) as u16,
                (((x + 3) * (y + 7) * 29 + 12000) % 65536) as u16,
            ])
        });
        let source_f32 = ImageBuffer::from_fn(width, height, |x, y| {
            Rgb([
                ((x * 37 + y * 19 + 11) % 101) as f32 / 101.0,
                ((x * 53 + y * 29 + 7) % 97) as f32 / 97.0,
                ((x * 71 + y * 13 + 3) % 89) as f32 / 89.0,
            ])
        });
        let regions = [
            SourceRegion {
                x: 0.13,
                y: 0.17,
                width: 0.47,
                height: 0.51,
                ..Default::default()
            },
            SourceRegion {
                x: 0.15,
                y: 0.12,
                width: 0.52,
                height: 0.58,
                angle_degrees: 7.5,
                ..Default::default()
            },
        ];
        for region in regions {
            let bounds = region_source_bounds(width, height, &region);
            let roi_u16 = image::imageops::crop_imm(
                &source_u16,
                bounds.x0,
                bounds.y0,
                bounds.width,
                bounds.height,
            )
            .to_image();
            let roi_f32 = image::imageops::crop_imm(
                &source_f32,
                bounds.x0,
                bounds.y0,
                bounds.width,
                bounds.height,
            )
            .to_image();
            for target in [None, Some(96)] {
                let full_u16 = crop_u16_from_roi(&source_u16, 0, 0, width, height, &region, target);
                let roi_crop_u16 = crop_u16_from_roi(
                    &roi_u16, bounds.x0, bounds.y0, width, height, &region, target,
                );
                assert_eq!(full_u16.dimensions(), roi_crop_u16.dimensions());
                for (full, local) in full_u16.pixels().zip(roi_crop_u16.pixels()) {
                    for channel in 0..3 {
                        assert!(
                            (i32::from(full[channel]) - i32::from(local[channel])).abs() <= 1,
                            "u16 channel {channel} differs by more than one LSB"
                        );
                    }
                }

                let full_f32 = crop_f32_from_roi(&source_f32, 0, 0, width, height, &region, target);
                let roi_crop_f32 = crop_f32_from_roi(
                    &roi_f32, bounds.x0, bounds.y0, width, height, &region, target,
                );
                assert_eq!(full_f32.dimensions(), roi_crop_f32.dimensions());
                for (full, local) in full_f32.pixels().zip(roi_crop_f32.pixels()) {
                    for channel in 0..3 {
                        assert!(
                            (full[channel] - local[channel]).abs() <= 1.0e-4,
                            "f32 channel {channel} differs by more than 1e-4"
                        );
                    }
                }
            }
        }
    }

    fn test_dust_spot(
        id: &str,
        kind: crate::dust_removal::DustSpotKind,
        points: Vec<[f32; 2]>,
    ) -> crate::dust_removal::DustSpot {
        crate::dust_removal::DustSpot {
            id: id.to_string(),
            kind,
            mode: crate::dust_removal::DustSpotMode::Heal,
            source: crate::dust_removal::DustSpotSource::Manual,
            points,
            radius: 0.02,
            feather: 0.25,
            opacity: 0.9,
            source_offset: [0.0, 0.0],
            enabled: true,
        }
    }

    #[test]
    fn subframe_uv_and_source_px_are_exact_inverse_for_tilted_regions() {
        let region = SourceRegion {
            x: 0.13,
            y: 0.09,
            width: 0.42,
            height: 0.57,
            angle_degrees: 11.5,
            ..Default::default()
        };
        for uv in [
            [0.0, 0.0],
            [0.5, 0.5],
            [0.25, 0.8],
            [1.0, 1.0],
            [0.73, 0.11],
        ] {
            let px = subframe_uv_to_source_px(uv, 4000, 3000, &region);
            let round_trip = source_px_to_subframe_uv(px, 4000, 3000, &region);
            assert!((round_trip[0] - uv[0]).abs() < 1.0e-5);
            assert!((round_trip[1] - uv[1]).abs() < 1.0e-5);
        }
        // Center maps to the geometric center of the cropped source rectangle.
        let center = subframe_uv_to_source_px([0.5, 0.5], 4000, 3000, &region);
        assert!((center[0] - (0.13 + 0.21) * 4000.0).abs() < 1.0e-3);
        assert!((center[1] - (0.09 + 0.285) * 3000.0).abs() < 1.0e-3);
    }

    #[test]
    fn remap_dust_spots_translates_scales_rotates_and_keeps_radius_physical() {
        use crate::dust_removal::DustSpotKind;
        let old_region = SourceRegion {
            x: 0.1,
            y: 0.1,
            width: 0.4,
            height: 0.3,
            ..Default::default()
        };
        let new_region = SourceRegion {
            x: 0.05,
            y: 0.02,
            width: 0.5,
            height: 0.4,
            angle_degrees: 8.0,
            ..Default::default()
        };
        let mut spot = test_dust_spot("spot", DustSpotKind::Spot, vec![[0.5, 0.5]]);
        spot.radius = 0.03;
        let source_w = 1000u32;
        let source_h = 800u32;
        let remapped =
            remap_dust_spots_between_regions(&[spot], source_w, source_h, &old_region, &new_region);
        assert_eq!(remapped.len(), 1);
        let expected_px = subframe_uv_to_source_px([0.5, 0.5], source_w, source_h, &old_region);
        let expected_uv = source_px_to_subframe_uv(expected_px, source_w, source_h, &new_region);
        assert!((remapped[0].points[0][0] - expected_uv[0]).abs() < 1.0e-5);
        assert!((remapped[0].points[0][1] - expected_uv[1]).abs() < 1.0e-5);
        let old_short = 400f32.min(240.0);
        let new_short = 500f32.min(320.0);
        assert!((remapped[0].radius - 0.03 * old_short / new_short).abs() < 1.0e-6);
    }

    #[test]
    fn remap_dust_spots_keeps_clone_offset_at_the_same_parent_location() {
        use crate::dust_removal::DustSpotKind;
        let old_region = SourceRegion {
            x: 0.2,
            y: 0.1,
            width: 0.5,
            height: 0.6,
            angle_degrees: -7.0,
            ..Default::default()
        };
        let new_region = SourceRegion {
            x: 0.15,
            y: 0.18,
            width: 0.62,
            height: 0.45,
            angle_degrees: 5.5,
            ..Default::default()
        };
        let mut spot = test_dust_spot("clone", DustSpotKind::Spot, vec![[0.4, 0.65]]);
        spot.mode = crate::dust_removal::DustSpotMode::Clone;
        spot.source_offset = [0.08, -0.04];
        let remapped =
            remap_dust_spots_between_regions(&[spot.clone()], 1600, 1200, &old_region, &new_region);
        assert_eq!(remapped.len(), 1);
        let old_anchor = subframe_uv_to_source_px(spot.points[0], 1600, 1200, &old_region);
        let old_shifted = subframe_uv_to_source_px(
            [
                spot.points[0][0] + spot.source_offset[0],
                spot.points[0][1] + spot.source_offset[1],
            ],
            1600,
            1200,
            &old_region,
        );
        let new_anchor_px =
            subframe_uv_to_source_px(remapped[0].points[0], 1600, 1200, &new_region);
        let new_shifted_px = subframe_uv_to_source_px(
            [
                remapped[0].points[0][0] + remapped[0].source_offset[0],
                remapped[0].points[0][1] + remapped[0].source_offset[1],
            ],
            1600,
            1200,
            &new_region,
        );
        for axis in 0..2 {
            assert!((new_anchor_px[axis] - old_anchor[axis]).abs() < 1.0e-3);
            assert!((new_shifted_px[axis] - old_shifted[axis]).abs() < 1.0e-3);
        }
    }

    #[test]
    fn remap_dust_spots_filters_out_of_frame_points_and_keeps_partial_strokes() {
        use crate::dust_removal::DustSpotKind;
        let old_region = SourceRegion {
            x: 0.0,
            y: 0.0,
            width: 1.0,
            height: 1.0,
            ..Default::default()
        };
        let new_region = SourceRegion {
            x: 0.0,
            y: 0.0,
            width: 0.5,
            height: 0.5,
            ..Default::default()
        };
        let outside = test_dust_spot("outside", DustSpotKind::Spot, vec![[0.8, 0.8]]);
        let stroke = test_dust_spot(
            "stroke",
            DustSpotKind::Stroke,
            vec![[0.1, 0.1], [0.9, 0.1], [0.2, 0.3]],
        );
        let fully_inside = test_dust_spot("inside", DustSpotKind::Spot, vec![[0.25, 0.25]]);
        let remapped = remap_dust_spots_between_regions(
            &[outside, stroke, fully_inside],
            800,
            600,
            &old_region,
            &new_region,
        );
        assert_eq!(remapped.len(), 2);
        assert_eq!(remapped[0].id, "stroke");
        assert_eq!(remapped[0].points.len(), 2);
        assert!((remapped[0].points[0][0] - 0.2).abs() < 1.0e-5);
        assert!((remapped[0].points[0][1] - 0.2).abs() < 1.0e-5);
        assert!((remapped[0].points[1][0] - 0.4).abs() < 1.0e-5);
        assert!((remapped[0].points[1][1] - 0.6).abs() < 1.0e-5);
        assert_eq!(remapped[1].id, "inside");
        assert!((remapped[1].points[0][0] - 0.5).abs() < 1.0e-5);
        assert!((remapped[1].points[0][1] - 0.5).abs() < 1.0e-5);
    }

    fn synthetic_subframe_color(uv: [f32; 2]) -> [u16; 3] {
        if uv[0] < 0.25 && uv[1] < 0.25 {
            [60000, 4000, 4000]
        } else if uv[0] > 0.75 && uv[1] < 0.25 {
            [4000, 60000, 4000]
        } else if uv[0] < 0.25 && uv[1] > 0.75 {
            [4000, 4000, 60000]
        } else if uv[0] > 0.75 && uv[1] > 0.75 {
            [60000, 60000, 4000]
        } else if (uv[0] - 0.5).abs() < 0.16 && (uv[1] - 0.5).abs() < 0.16 {
            [60000, 4000, 60000]
        } else {
            [9000, 9000, 9000]
        }
    }

    fn assert_color_close_u16(actual: [u16; 3], expected: [u16; 3], tolerance: i32, label: &str) {
        for channel in 0..3 {
            assert!(
                (i32::from(actual[channel]) - i32::from(expected[channel])).abs() <= tolerance,
                "{label} channel {channel}: expected {:?}, got {:?}",
                expected,
                actual
            );
        }
    }

    #[test]
    fn downsampled_crop_preserves_all_four_corner_colors_and_center() {
        let (source_width, source_height) = (512u32, 512u32);
        let region = SourceRegion {
            x: 0.15,
            y: 0.15,
            width: 0.7,
            height: 0.7,
            angle_degrees: 8.0,
            ..Default::default()
        };
        let source_u16 = ImageBuffer::from_fn(source_width, source_height, |x, y| {
            let uv = source_px_to_subframe_uv(
                [x as f32 + 0.5, y as f32 + 0.5],
                source_width,
                source_height,
                &region,
            );
            Rgb(synthetic_subframe_color(uv))
        });
        let source_f32 = ImageBuffer::from_fn(source_width, source_height, |x, y| {
            let pixel = source_u16.get_pixel(x, y).0;
            Rgb(pixel.map(|value| value as f32 / 65535.0))
        });
        let source_u8 = ImageBuffer::from_fn(source_width, source_height, |x, y| {
            let pixel = source_u16.get_pixel(x, y).0;
            Rgb(pixel.map(|value| ((value as f32 / 65535.0) * 255.0).round() as u8))
        });
        let (native_width, native_height) = region_pixel_size(source_width, source_height, &region);
        assert_eq!((native_width, native_height), (358, 358));
        let bounds = region_source_bounds(source_width, source_height, &region);
        let roi_u16 = image::imageops::crop_imm(
            &source_u16,
            bounds.x0,
            bounds.y0,
            bounds.width,
            bounds.height,
        )
        .to_image();
        let roi_f32 = image::imageops::crop_imm(
            &source_f32,
            bounds.x0,
            bounds.y0,
            bounds.width,
            bounds.height,
        )
        .to_image();
        let roi_u8 = image::imageops::crop_imm(
            &source_u8,
            bounds.x0,
            bounds.y0,
            bounds.width,
            bounds.height,
        )
        .to_image();
        let expected_u16_corners = [
            [60000u16, 4000, 4000],
            [4000, 60000, 4000],
            [4000, 4000, 60000],
            [60000, 60000, 4000],
        ];
        let expected_u16_center = [60000u16, 4000, 60000];
        let expected_u8_corners = [
            [233u8, 16, 16],
            [16, 233, 16],
            [16, 16, 233],
            [233, 233, 16],
        ];
        let expected_u8_center = [233u8, 16, 233];
        let expected_f32_corners =
            expected_u16_corners.map(|pixel| pixel.map(|value| value as f32 / 65535.0));
        let expected_f32_center = expected_u16_center.map(|value| value as f32 / 65535.0);

        for target in [native_width / 4, native_width / 2] {
            let cropped_u16 = crop_u16_from_roi(
                &roi_u16,
                bounds.x0,
                bounds.y0,
                source_width,
                source_height,
                &region,
                Some(target),
            );
            let (width, height) = cropped_u16.dimensions();
            assert_eq!(width.max(height), target);
            let corners = [
                cropped_u16.get_pixel(0, 0).0,
                cropped_u16.get_pixel(width - 1, 0).0,
                cropped_u16.get_pixel(0, height - 1).0,
                cropped_u16.get_pixel(width - 1, height - 1).0,
            ];
            for (index, (actual, expected)) in
                corners.iter().zip(expected_u16_corners.iter()).enumerate()
            {
                assert_color_close_u16(
                    *actual,
                    *expected,
                    4,
                    &format!("u16 target {target} corner {index}"),
                );
            }
            assert_color_close_u16(
                cropped_u16.get_pixel(width / 2, height / 2).0,
                expected_u16_center,
                4,
                &format!("u16 target {target} center"),
            );

            let cropped_f32 = crop_f32_from_roi(
                &roi_f32,
                bounds.x0,
                bounds.y0,
                source_width,
                source_height,
                &region,
                Some(target),
            );
            let (width, height) = cropped_f32.dimensions();
            assert_eq!(width.max(height), target);
            let corners = [
                cropped_f32.get_pixel(0, 0).0,
                cropped_f32.get_pixel(width - 1, 0).0,
                cropped_f32.get_pixel(0, height - 1).0,
                cropped_f32.get_pixel(width - 1, height - 1).0,
            ];
            for (index, (actual, expected)) in
                corners.iter().zip(expected_f32_corners.iter()).enumerate()
            {
                for channel in 0..3 {
                    assert!(
                        (actual[channel] - expected[channel]).abs() <= 4.0 / 65535.0,
                        "f32 target {target} corner {index} channel {channel}: expected {expected:?}, got {actual:?}"
                    );
                }
            }
            let center = cropped_f32.get_pixel(width / 2, height / 2).0;
            for channel in 0..3 {
                assert!(
                    (center[channel] - expected_f32_center[channel]).abs() <= 4.0 / 65535.0,
                    "f32 target {target} center channel {channel}: expected {expected_f32_center:?}, got {center:?}"
                );
            }

            let cropped_u8 = crop_rgb8_from_roi(
                &roi_u8,
                bounds.x0,
                bounds.y0,
                source_width,
                source_height,
                &region,
                Some(target),
            );
            let (width, height) = cropped_u8.dimensions();
            assert_eq!(width.max(height), target);
            let corners = [
                cropped_u8.get_pixel(0, 0).0,
                cropped_u8.get_pixel(width - 1, 0).0,
                cropped_u8.get_pixel(0, height - 1).0,
                cropped_u8.get_pixel(width - 1, height - 1).0,
            ];
            for (index, (actual, expected)) in
                corners.iter().zip(expected_u8_corners.iter()).enumerate()
            {
                for channel in 0..3 {
                    assert!(
                        actual[channel].abs_diff(expected[channel]) <= 1,
                        "u8 target {target} corner {index} channel {channel}: expected {expected:?}, got {actual:?}"
                    );
                }
            }
            let center = cropped_u8.get_pixel(width / 2, height / 2).0;
            for channel in 0..3 {
                assert!(
                    center[channel].abs_diff(expected_u8_center[channel]) <= 1,
                    "u8 target {target} center channel {channel}: expected {expected_u8_center:?}, got {center:?}"
                );
            }
        }
    }
}
