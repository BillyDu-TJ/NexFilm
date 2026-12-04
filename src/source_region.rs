//! Virtual-subframe source-region extraction.
//!
//! A subframe shares its source file with the parent strip. The region is kept
//! in normalized, unrotated source coordinates; the optional tilt turns the
//! extracted rectangle upright without rewriting the file.

use crate::app_state::SourceRegion;
use image::{ImageBuffer, Rgb};

const MIN_REGION_EDGE: f32 = 0.001;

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

fn source_position(
    output_x: f32,
    output_y: f32,
    output_width: u32,
    output_height: u32,
    source_width: u32,
    source_height: u32,
    region: &SourceRegion,
) -> (f32, f32) {
    let (x, y, width, height, angle) = sanitize_region(region);
    let local_x = output_x - output_width as f32 * 0.5;
    let local_y = output_y - output_height as f32 * 0.5;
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
    let (output_width, output_height) = region_pixel_size(source_width, source_height, region);
    let mut output = ImageBuffer::new(output_width, output_height);
    for (out_x, out_y, pixel) in output.enumerate_pixels_mut() {
        let (source_x, source_y) = source_position(
            out_x as f32 + 0.5,
            out_y as f32 + 0.5,
            output_width,
            output_height,
            source_width,
            source_height,
            region,
        );
        let sampled = sample_bilinear_u16(source, source_x, source_y);
        *pixel = match sampled {
            Some(sampled) => {
                Rgb(sampled.map(|value| (value.clamp(0.0, 1.0) * 65535.0).round() as u16))
            }
            None => Rgb([0, 0, 0]),
        };
    }
    output
}

pub fn crop_f32(
    source: &ImageBuffer<Rgb<f32>, Vec<f32>>,
    region: &SourceRegion,
) -> ImageBuffer<Rgb<f32>, Vec<f32>> {
    let (source_width, source_height) = source.dimensions();
    let (output_width, output_height) = region_pixel_size(source_width, source_height, region);
    let mut output = ImageBuffer::new(output_width, output_height);
    for (out_x, out_y, pixel) in output.enumerate_pixels_mut() {
        let (source_x, source_y) = source_position(
            out_x as f32 + 0.5,
            out_y as f32 + 0.5,
            output_width,
            output_height,
            source_width,
            source_height,
            region,
        );
        *pixel = match sample_bilinear_f32(source, source_x, source_y) {
            Some(sampled) => Rgb(sampled),
            None => Rgb([0.0; 3]),
        };
    }
    output
}

pub(crate) fn crop_quality(
    quality: &crate::raw_backend::QualityMask,
    source_width: u32,
    source_height: u32,
    region: &SourceRegion,
) -> crate::raw_backend::QualityMask {
    let (output_width, output_height) = region_pixel_size(source_width, source_height, region);
    let mut output =
        crate::raw_backend::QualityMask::new(output_width as usize * output_height as usize);
    if quality.valid.len() != source_width as usize * source_height as usize {
        return output;
    }
    for out_y in 0..output_height {
        for out_x in 0..output_width {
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
            let output_index = out_y as usize * output_width as usize + out_x as usize;
            output.valid[output_index] = quality.valid[source_index];
            output.flags[output_index] = quality.flags[source_index];
        }
    }
    output
}

pub fn crop_rgb8(
    source: &ImageBuffer<Rgb<u8>, Vec<u8>>,
    region: &SourceRegion,
) -> ImageBuffer<Rgb<u8>, Vec<u8>> {
    let (source_width, source_height) = source.dimensions();
    let (output_width, output_height) = region_pixel_size(source_width, source_height, region);
    let mut output = ImageBuffer::new(output_width, output_height);
    for (out_x, out_y, pixel) in output.enumerate_pixels_mut() {
        let (source_x, source_y) = source_position(
            out_x as f32 + 0.5,
            out_y as f32 + 0.5,
            output_width,
            output_height,
            source_width,
            source_height,
            region,
        );
        *pixel = match sample_bilinear_u8(source, source_x, source_y) {
            Some(sampled) => {
                Rgb(sampled.map(|value| (value.clamp(0.0, 1.0) * 255.0).round() as u8))
            }
            None => Rgb([0, 0, 0]),
        };
    }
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
}
