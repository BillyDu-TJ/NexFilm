use image::{ImageBuffer, Rgb};
use serde::{Deserialize, Serialize};

/// A non-destructive dust/scratch repair.
///
/// `points` and `source_offset` are normalized coordinates in the logical
/// frame's source UV space: the virtual-subframe crop (when present) has already
/// been applied, but rotation, flips, perspective, lens distortion and display
/// crop have not. `radius` is normalized by the shorter source edge, so the same
/// spot covers the same physical film area on a preview proxy and on a
/// full-resolution export.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct DustSpot {
    pub id: String,
    pub kind: DustSpotKind,
    pub mode: DustSpotMode,
    #[serde(default)]
    pub source: DustSpotSource,
    pub points: Vec<[f32; 2]>,
    pub radius: f32,
    #[serde(default)]
    pub feather: f32,
    #[serde(default = "default_opacity")]
    pub opacity: f32,
    #[serde(default)]
    pub source_offset: [f32; 2],
    #[serde(default = "default_enabled")]
    pub enabled: bool,
}

fn default_opacity() -> f32 {
    1.0
}

fn default_enabled() -> bool {
    true
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum DustSpotKind {
    Spot,
    Stroke,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum DustSpotMode {
    Heal,
    Clone,
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum DustSpotSource {
    #[default]
    Manual,
    Auto,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
pub struct DustPixelRect {
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
}

impl DustPixelRect {
    pub fn is_empty(self) -> bool {
        self.width == 0 || self.height == 0
    }

    pub fn union(self, other: Self) -> Self {
        if self.is_empty() {
            return other;
        }
        if other.is_empty() {
            return self;
        }
        let x = self.x.min(other.x);
        let y = self.y.min(other.y);
        let right = (self.x + self.width).max(other.x + other.width);
        let bottom = (self.y + self.height).max(other.y + other.height);
        Self {
            x,
            y,
            width: right - x,
            height: bottom - y,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DustProxyEncoding {
    /// Historical linear-sRGB u16 proxy stored directly as normalized RGB.
    LinearSrgbU16,
    /// Signed linear ProPhoto transport decoded back to f32.
    ProPhotoLinear,
    /// Capture-corrected relative transmission RGB.
    RelativeTransmission,
}

/// The clean source copy retained outside the WebGL texture.
///
/// Dust edits are always evaluated from these pixels so adding, moving or
/// deleting one spot cannot bake a previous repair into the source.
#[derive(Clone)]
pub struct DustWorkingProxy {
    pub clean: ImageBuffer<Rgb<f32>, Vec<f32>>,
    pub encoding: DustProxyEncoding,
    pub quality_valid: Option<Vec<bool>>,
}

impl DustWorkingProxy {
    pub fn new(
        clean: ImageBuffer<Rgb<f32>, Vec<f32>>,
        encoding: DustProxyEncoding,
        quality_valid: Option<Vec<bool>>,
    ) -> Self {
        Self {
            clean,
            encoding,
            quality_valid,
        }
    }
}

#[derive(Clone)]
struct PreparedSpot {
    mode: DustSpotMode,
    points: Vec<[f32; 2]>,
    radius: f32,
    outer_radius: f32,
    opacity: f32,
    feather_softness: f32,
    source_offset: [f32; 2],
}

fn finite(value: f32, fallback: f32) -> f32 {
    if value.is_finite() {
        value
    } else {
        fallback
    }
}

fn clamp01(value: f32) -> f32 {
    finite(value, 0.0).clamp(0.0, 1.0)
}

const DUST_LOG_EPSILON: f32 = 1.0e-5;

/// Signed log transform. For positive values this is `ln(x + eps) - ln(eps)`,
/// so its Laplacian is exactly the logarithmic density Laplacian. The signed
/// extension keeps near-zero and slightly negative ProPhoto channels finite and
/// invertible without a hard clamp.
fn dust_log(value: f32) -> f32 {
    let value = finite(value, 0.0);
    value.signum() * (1.0 + value.abs() / DUST_LOG_EPSILON).ln()
}

fn dust_exp(value: f32) -> f32 {
    let value = finite(value, 0.0);
    value.signum() * (value.abs().exp() - 1.0) * DUST_LOG_EPSILON
}

pub fn sanitize_dust_spots(spots: &[DustSpot]) -> Vec<DustSpot> {
    spots
        .iter()
        .filter_map(|spot| {
            let mut next = spot.clone();
            next.radius = finite(next.radius, 0.002).clamp(0.0005, 0.35);
            next.feather = clamp01(next.feather);
            next.opacity = clamp01(next.opacity);
            next.source_offset = [
                finite(next.source_offset[0], 0.0).clamp(-4.0, 4.0),
                finite(next.source_offset[1], 0.0).clamp(-4.0, 4.0),
            ];
            next.points = next
                .points
                .into_iter()
                .filter(|point| point[0].is_finite() && point[1].is_finite())
                .map(|point| [point[0].clamp(0.0, 1.0), point[1].clamp(0.0, 1.0)])
                .collect();
            if next.kind == DustSpotKind::Spot && next.points.is_empty() {
                return None;
            }
            if next.kind == DustSpotKind::Stroke && next.points.is_empty() {
                return None;
            }
            if next.id.trim().is_empty() {
                next.id = uuid::Uuid::new_v4().to_string();
            }
            Some(next)
        })
        .collect()
}

fn stroke_distance(normalized: [f32; 2], points: &[[f32; 2]], aspect: [f32; 2]) -> f32 {
    if points.len() == 1 {
        let dx = (normalized[0] - points[0][0]) * aspect[0];
        let dy = (normalized[1] - points[0][1]) * aspect[1];
        return dx.hypot(dy);
    }
    let mut minimum = f32::INFINITY;
    for pair in points.windows(2) {
        let start = [pair[0][0] * aspect[0], pair[0][1] * aspect[1]];
        let end = [pair[1][0] * aspect[0], pair[1][1] * aspect[1]];
        let point = [normalized[0] * aspect[0], normalized[1] * aspect[1]];
        let segment = [end[0] - start[0], end[1] - start[1]];
        let length_squared = segment[0] * segment[0] + segment[1] * segment[1];
        let t = if length_squared <= 1.0e-12 {
            0.0
        } else {
            (((point[0] - start[0]) * segment[0] + (point[1] - start[1]) * segment[1])
                / length_squared)
                .clamp(0.0, 1.0)
        };
        let closest = [start[0] + segment[0] * t, start[1] + segment[1] * t];
        minimum = minimum.min((point[0] - closest[0]).hypot(point[1] - closest[1]));
    }
    minimum
}

fn pixel_distance(x: f32, y: f32, points: &[[f32; 2]], width: u32, height: u32) -> f32 {
    let short_edge = width.min(height).max(1) as f32;
    let aspect = [width as f32 / short_edge, height as f32 / short_edge];
    stroke_distance(
        [x / width.max(1) as f32, y / height.max(1) as f32],
        points,
        aspect,
    ) * short_edge
}

fn mask_weight(distance_pixels: f32, radius_pixels: f32, feather_softness: f32) -> f32 {
    let inner = radius_pixels.max(0.35);
    let outer = (inner + feather_softness.max(0.5)).max(inner + 0.35);
    if distance_pixels <= inner {
        1.0
    } else if distance_pixels >= outer {
        0.0
    } else {
        let t = ((distance_pixels - inner) / (outer - inner)).clamp(0.0, 1.0);
        1.0 - t * t * (3.0 - 2.0 * t)
    }
}

fn sample_bilinear(image: &ImageBuffer<Rgb<f32>, Vec<f32>>, x: f32, y: f32) -> [f32; 3] {
    let width = image.width().max(1);
    let height = image.height().max(1);
    let x = x.clamp(0.0, width.saturating_sub(1) as f32);
    let y = y.clamp(0.0, height.saturating_sub(1) as f32);
    let x0 = x.floor() as u32;
    let y0 = y.floor() as u32;
    let x1 = (x0 + 1).min(width - 1);
    let y1 = (y0 + 1).min(height - 1);
    let tx = x - x0 as f32;
    let ty = y - y0 as f32;
    let p00 = image.get_pixel(x0, y0).0;
    let p10 = image.get_pixel(x1, y0).0;
    let p01 = image.get_pixel(x0, y1).0;
    let p11 = image.get_pixel(x1, y1).0;
    let mut out = [0.0; 3];
    for channel in 0..3 {
        let top = p00[channel] + (p10[channel] - p00[channel]) * tx;
        let bottom = p01[channel] + (p11[channel] - p01[channel]) * tx;
        out[channel] = top + (bottom - top) * ty;
    }
    out
}

fn luma(rgb: [f32; 3]) -> f32 {
    rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722
}

fn prepare_spots(image: &ImageBuffer<Rgb<f32>, Vec<f32>>, spots: &[DustSpot]) -> Vec<PreparedSpot> {
    let width = image.width();
    let height = image.height();
    let short_edge = width.min(height).max(1) as f32;
    spots
        .iter()
        .filter(|spot| spot.enabled)
        .filter_map(|spot| {
            let mut points = spot.points.clone();
            if spot.kind == DustSpotKind::Spot {
                points.truncate(1);
            }
            if points.is_empty() {
                return None;
            }
            let radius_pixels = (spot.radius.max(0.0005) * short_edge).max(0.5);
            let feather_pixels = spot.feather.clamp(0.0, 1.0) * radius_pixels;
            Some(PreparedSpot {
                mode: spot.mode,
                points,
                radius: radius_pixels,
                outer_radius: radius_pixels + feather_pixels.max(0.5),
                opacity: spot.opacity.clamp(0.0, 1.0),
                feather_softness: feather_pixels,
                source_offset: spot.source_offset,
            })
        })
        .collect()
}

fn spot_bounds_pixels(width: u32, height: u32, spot: &DustSpot, offset: [f32; 2]) -> DustPixelRect {
    let short_edge = width.min(height).max(1) as f32;
    let radius_pixels = (spot.radius.max(0.0005) * short_edge).max(0.5);
    let outer = radius_pixels * (1.0 + spot.feather.clamp(0.0, 1.0)) + 2.0;
    let mut min_x = f32::INFINITY;
    let mut min_y = f32::INFINITY;
    let mut max_x = f32::NEG_INFINITY;
    let mut max_y = f32::NEG_INFINITY;
    for point in &spot.points {
        let x = (point[0] + offset[0]) * width as f32;
        let y = (point[1] + offset[1]) * height as f32;
        min_x = min_x.min(x - outer);
        min_y = min_y.min(y - outer);
        max_x = max_x.max(x + outer);
        max_y = max_y.max(y + outer);
    }
    if !min_x.is_finite() {
        return DustPixelRect {
            x: 0,
            y: 0,
            width: 0,
            height: 0,
        };
    }
    let x = min_x.floor().clamp(0.0, width as f32) as u32;
    let y = min_y.floor().clamp(0.0, height as f32) as u32;
    let right = max_x.ceil().clamp(0.0, width as f32) as u32;
    let bottom = max_y.ceil().clamp(0.0, height as f32) as u32;
    DustPixelRect {
        x,
        y,
        width: right.saturating_sub(x),
        height: bottom.saturating_sub(y),
    }
}

pub fn dust_spot_affected_rect(width: u32, height: u32, spot: &DustSpot) -> DustPixelRect {
    spot_bounds_pixels(width, height, spot, [0.0, 0.0]).union(spot_bounds_pixels(
        width,
        height,
        spot,
        spot.source_offset,
    ))
}

fn full_bounds(width: u32, height: u32, spots: &[DustSpot]) -> DustPixelRect {
    spots.iter().filter(|spot| spot.enabled).fold(
        DustPixelRect {
            x: 0,
            y: 0,
            width: 0,
            height: 0,
        },
        |rect, spot| rect.union(dust_spot_affected_rect(width, height, spot)),
    )
}

pub fn dust_spots_dirty_rect(
    width: u32,
    height: u32,
    previous: &[DustSpot],
    next: &[DustSpot],
) -> DustPixelRect {
    let previous_by_id: std::collections::HashMap<&str, &DustSpot> = previous
        .iter()
        .map(|spot| (spot.id.as_str(), spot))
        .collect();
    let next_by_id: std::collections::HashMap<&str, &DustSpot> =
        next.iter().map(|spot| (spot.id.as_str(), spot)).collect();
    let mut dirty = DustPixelRect {
        x: 0,
        y: 0,
        width: 0,
        height: 0,
    };
    for spot in previous {
        if previous_by_id.get(spot.id.as_str()) != next_by_id.get(spot.id.as_str()) {
            dirty = dirty.union(dust_spot_affected_rect(width, height, spot));
        }
    }
    for spot in next {
        if previous_by_id.get(spot.id.as_str()) != next_by_id.get(spot.id.as_str()) {
            dirty = dirty.union(dust_spot_affected_rect(width, height, spot));
        }
    }
    dirty
}

fn clip_rect(width: u32, height: u32, rect: DustPixelRect) -> DustPixelRect {
    if width == 0 || height == 0 || rect.is_empty() {
        return DustPixelRect {
            x: 0,
            y: 0,
            width: 0,
            height: 0,
        };
    }
    let x = rect.x.min(width);
    let y = rect.y.min(height);
    DustPixelRect {
        x,
        y,
        width: rect.width.min(width.saturating_sub(x)),
        height: rect.height.min(height.saturating_sub(y)),
    }
}

/// Sample a clean view whose top-left corner is `origin` in full-image
/// coordinates. The view is either the full proxy or a rect-sized patch.
fn sample_clean_view(
    clean: &ImageBuffer<Rgb<f32>, Vec<f32>>,
    origin: [u32; 2],
    global_x: f32,
    global_y: f32,
) -> [f32; 3] {
    sample_bilinear(
        clean,
        global_x - origin[0] as f32,
        global_y - origin[1] as f32,
    )
}

fn prepared_spot_bounds(width: u32, height: u32, spot: &PreparedSpot) -> DustPixelRect {
    let outer = spot.outer_radius + 2.0;
    let mut min_x = f32::INFINITY;
    let mut min_y = f32::INFINITY;
    let mut max_x = f32::NEG_INFINITY;
    let mut max_y = f32::NEG_INFINITY;
    for point in &spot.points {
        let x = point[0] * width as f32;
        let y = point[1] * height as f32;
        min_x = min_x.min(x - outer);
        min_y = min_y.min(y - outer);
        max_x = max_x.max(x + outer);
        max_y = max_y.max(y + outer);
    }
    if !min_x.is_finite() {
        return DustPixelRect {
            x: 0,
            y: 0,
            width: 0,
            height: 0,
        };
    }
    clip_rect(
        width,
        height,
        DustPixelRect {
            x: min_x.floor().max(0.0) as u32,
            y: min_y.floor().max(0.0) as u32,
            width: (max_x.ceil().max(0.0) as u32).saturating_sub(min_x.floor().max(0.0) as u32),
            height: (max_y.ceil().max(0.0) as u32).saturating_sub(min_y.floor().max(0.0) as u32),
        },
    )
}

fn apply_clone_spot(
    patch: &mut ImageBuffer<Rgb<f32>, Vec<f32>>,
    clean: &ImageBuffer<Rgb<f32>, Vec<f32>>,
    clean_origin: [u32; 2],
    patch_rect: DustPixelRect,
    spot: &PreparedSpot,
) {
    let width = clean.width().max(1);
    let height = clean.height().max(1);
    let bounds = prepared_spot_bounds(width, height, spot);
    for y in bounds.y..bounds.y + bounds.height {
        for x in bounds.x..bounds.x + bounds.width {
            let distance =
                pixel_distance(x as f32 + 0.5, y as f32 + 0.5, &spot.points, width, height);
            if distance >= spot.outer_radius {
                continue;
            }
            let weight = mask_weight(distance, spot.radius, spot.feather_softness);
            if weight <= 0.0 {
                continue;
            }
            let local_x = x.saturating_sub(patch_rect.x);
            let local_y = y.saturating_sub(patch_rect.y);
            if local_x >= patch.width() || local_y >= patch.height() {
                continue;
            }
            let source = sample_clean_view(
                clean,
                clean_origin,
                x as f32 + spot.source_offset[0] * width as f32,
                y as f32 + spot.source_offset[1] * height as f32,
            );
            let blend = (weight * spot.opacity).clamp(0.0, 1.0);
            let target = patch.get_pixel_mut(local_x, local_y);
            for channel in 0..3 {
                target[channel] += (source[channel] - target[channel]) * blend;
            }
        }
    }
}

fn apply_heal_spot(
    patch: &mut ImageBuffer<Rgb<f32>, Vec<f32>>,
    clean: &ImageBuffer<Rgb<f32>, Vec<f32>>,
    clean_origin: [u32; 2],
    patch_rect: DustPixelRect,
    spot: &PreparedSpot,
) {
    let width = clean.width().max(1);
    let height = clean.height().max(1);
    let bounds = prepared_spot_bounds(width, height, spot);
    if bounds.is_empty() {
        return;
    }
    let count = (bounds.width * bounds.height) as usize;
    let mut inside = vec![false; count];
    let mut fixed = vec![false; count];
    let mut weights = vec![0.0f32; count];
    let mut boundary_sum = [0.0f64; 3];
    let mut boundary_count = 0u64;
    for y in 0..bounds.height {
        for x in 0..bounds.width {
            let global_x = bounds.x + x;
            let global_y = bounds.y + y;
            let distance = pixel_distance(
                global_x as f32 + 0.5,
                global_y as f32 + 0.5,
                &spot.points,
                width,
                height,
            );
            let weight = if distance < spot.outer_radius {
                mask_weight(distance, spot.radius, spot.feather_softness)
            } else {
                0.0
            };
            let index = y as usize * bounds.width as usize + x as usize;
            weights[index] = weight;
            inside[index] = weight > 0.0;
            fixed[index] = !inside[index]
                || global_x == 0
                || global_y == 0
                || global_x + 1 == width
                || global_y + 1 == height;
            if fixed[index] {
                let pixel = clean.get_pixel(global_x, global_y).0;
                for channel in 0..3 {
                    boundary_sum[channel] += dust_log(pixel[channel]) as f64;
                }
                boundary_count += 1;
            }
        }
    }
    if boundary_count == 0 || !inside.iter().any(|value| *value) {
        return;
    }
    let boundary_mean: [f32; 3] =
        std::array::from_fn(|channel| (boundary_sum[channel] / boundary_count as f64) as f32);

    let mut source_values = vec![[0.0f32; 3]; count];
    let mut source_sum = [0.0f64; 3];
    let mut source_count = 0u64;
    let mut source_laplacian = vec![[0.0f32; 3]; count];
    for y in 0..bounds.height {
        for x in 0..bounds.width {
            let index = y as usize * bounds.width as usize + x as usize;
            if !inside[index] {
                continue;
            }
            let global_x = bounds.x + x;
            let global_y = bounds.y + y;
            let source_x = global_x as f32 + spot.source_offset[0] * width as f32;
            let source_y = global_y as f32 + spot.source_offset[1] * height as f32;
            let center = sample_clean_view(clean, clean_origin, source_x, source_y);
            let left = sample_clean_view(clean, clean_origin, source_x - 1.0, source_y);
            let right = sample_clean_view(clean, clean_origin, source_x + 1.0, source_y);
            let up = sample_clean_view(clean, clean_origin, source_x, source_y - 1.0);
            let down = sample_clean_view(clean, clean_origin, source_x, source_y + 1.0);
            for channel in 0..3 {
                let center = dust_log(center[channel]);
                let lap = dust_log(left[channel])
                    + dust_log(right[channel])
                    + dust_log(up[channel])
                    + dust_log(down[channel])
                    - 4.0 * center;
                source_values[index][channel] = center;
                source_laplacian[index][channel] = lap;
                source_sum[channel] += center as f64;
            }
            source_count += 1;
        }
    }
    if source_count == 0 {
        return;
    }
    let source_mean: [f32; 3] =
        std::array::from_fn(|channel| (source_sum[channel] / source_count as f64) as f32);

    let max_dimension = bounds.width.max(bounds.height);
    let max_iterations = if max_dimension <= 48 {
        160
    } else if max_dimension <= 96 {
        320
    } else {
        640
    };
    let omega = 1.85f32;
    let tolerance = 2.0e-4f32;
    for channel in 0..3 {
        let mut values = vec![0.0f32; count];
        for y in 0..bounds.height {
            for x in 0..bounds.width {
                let index = y as usize * bounds.width as usize + x as usize;
                let global_x = bounds.x + x;
                let global_y = bounds.y + y;
                if fixed[index] {
                    values[index] = dust_log(clean.get_pixel(global_x, global_y).0[channel]);
                } else {
                    values[index] = source_values[index][channel] - source_mean[channel]
                        + boundary_mean[channel];
                }
            }
        }
        for _ in 0..max_iterations {
            let mut maximum_delta = 0.0f32;
            for parity in 0..2u32 {
                for y in 1..bounds.height.saturating_sub(1) {
                    for x in 1..bounds.width.saturating_sub(1) {
                        if (x + y) % 2 != parity {
                            continue;
                        }
                        let index = y as usize * bounds.width as usize + x as usize;
                        if !inside[index] || fixed[index] {
                            continue;
                        }
                        let up = values[index - bounds.width as usize];
                        let down = values[index + bounds.width as usize];
                        let left = values[index - 1];
                        let right = values[index + 1];
                        let target =
                            (up + down + left + right - source_laplacian[index][channel]) * 0.25;
                        let next = values[index] + omega * (target - values[index]);
                        maximum_delta = maximum_delta.max((next - values[index]).abs());
                        values[index] = next;
                    }
                }
            }
            if maximum_delta < tolerance {
                break;
            }
        }
        for y in 0..bounds.height {
            for x in 0..bounds.width {
                let index = y as usize * bounds.width as usize + x as usize;
                if !inside[index] {
                    continue;
                }
                let local_x = bounds.x + x - patch_rect.x;
                let local_y = bounds.y + y - patch_rect.y;
                if local_x >= patch.width() || local_y >= patch.height() {
                    continue;
                }
                let replacement = dust_exp(values[index]).clamp(-4.0, 4.0);
                let blend = (weights[index] * spot.opacity).clamp(0.0, 1.0);
                let target = patch.get_pixel_mut(local_x, local_y);
                target[channel] += (replacement - target[channel]) * blend;
            }
        }
    }
}

/// Render a dirty rectangle from the clean source. Only the requested patch is
/// allocated; the full proxy is never cloned.
pub fn render_dust_patch(
    clean: &ImageBuffer<Rgb<f32>, Vec<f32>>,
    spots: &[DustSpot],
    rect: DustPixelRect,
) -> (ImageBuffer<Rgb<f32>, Vec<f32>>, DustPixelRect) {
    let clipped = clip_rect(clean.width(), clean.height(), rect);
    if clipped.is_empty() {
        return (
            ImageBuffer::<Rgb<f32>, Vec<f32>>::new(0, 0),
            DustPixelRect {
                x: 0,
                y: 0,
                width: 0,
                height: 0,
            },
        );
    }
    let mut patch = ImageBuffer::<Rgb<f32>, Vec<f32>>::new(clipped.width, clipped.height);
    for y in 0..clipped.height {
        for x in 0..clipped.width {
            *patch.get_pixel_mut(x, y) = *clean.get_pixel(clipped.x + x, clipped.y + y);
        }
    }
    let prepared = prepare_spots(clean, spots);
    for spot in &prepared {
        match spot.mode {
            DustSpotMode::Clone => apply_clone_spot(&mut patch, clean, [0, 0], clipped, spot),
            DustSpotMode::Heal => apply_heal_spot(&mut patch, clean, [0, 0], clipped, spot),
        }
    }
    (patch, clipped)
}

fn copy_patch_into_target(
    target: &mut ImageBuffer<Rgb<f32>, Vec<f32>>,
    patch: &ImageBuffer<Rgb<f32>, Vec<f32>>,
    rect: DustPixelRect,
) {
    for y in 0..rect.height {
        for x in 0..rect.width {
            *target.get_pixel_mut(rect.x + x, rect.y + y) = *patch.get_pixel(x, y);
        }
    }
}

/// Apply enabled spots to a whole f32 image. Returns the changed pixel bounds.
pub fn apply_dust_spots_f32(
    image: &mut ImageBuffer<Rgb<f32>, Vec<f32>>,
    spots: &[DustSpot],
) -> DustPixelRect {
    let bounds = full_bounds(image.width(), image.height(), spots);
    if bounds.is_empty() {
        return bounds;
    }
    let (patch, rect) = render_dust_patch(image, spots, bounds);
    if rect.is_empty() {
        return rect;
    }
    copy_patch_into_target(image, &patch, rect);
    rect
}

/// Recompute a dirty region against the read-only clean source. Only a
/// rect-sized patch is allocated.
pub fn apply_dust_spots_f32_region(
    target: &mut ImageBuffer<Rgb<f32>, Vec<f32>>,
    clean: &ImageBuffer<Rgb<f32>, Vec<f32>>,
    spots: &[DustSpot],
    rect: DustPixelRect,
) -> DustPixelRect {
    if target.dimensions() != clean.dimensions() {
        return DustPixelRect {
            x: 0,
            y: 0,
            width: 0,
            height: 0,
        };
    }
    let (patch, clipped) = render_dust_patch(clean, spots, rect);
    if clipped.is_empty() {
        return clipped;
    }
    copy_patch_into_target(target, &patch, clipped);
    clipped
}

pub fn apply_dust_spots_u16(
    image: &mut ImageBuffer<Rgb<u16>, Vec<u16>>,
    spots: &[DustSpot],
) -> DustPixelRect {
    let width = image.width();
    let height = image.height();
    let bounds = full_bounds(width, height, spots);
    if bounds.is_empty() {
        return bounds;
    }
    let mut f32_image = ImageBuffer::<Rgb<f32>, Vec<f32>>::new(width, height);
    for (target, source) in f32_image
        .as_mut()
        .chunks_exact_mut(3)
        .zip(image.as_raw().chunks_exact(3))
    {
        target[0] = source[0] as f32 / 65535.0;
        target[1] = source[1] as f32 / 65535.0;
        target[2] = source[2] as f32 / 65535.0;
    }
    let applied = apply_dust_spots_f32(&mut f32_image, spots);
    for y in applied.y..applied.y + applied.height {
        for x in applied.x..applied.x + applied.width {
            let pixel = f32_image.get_pixel(x, y).0;
            *image.get_pixel_mut(x, y) = Rgb([
                (pixel[0].clamp(0.0, 1.0) * 65535.0).round() as u16,
                (pixel[1].clamp(0.0, 1.0) * 65535.0).round() as u16,
                (pixel[2].clamp(0.0, 1.0) * 65535.0).round() as u16,
            ]);
        }
    }
    applied
}

/// Search a nearby clean patch with a similar low-frequency level and local
/// variance. The returned offset is `source_uv - target_uv`.
pub fn suggest_dust_source(image: &ImageBuffer<Rgb<f32>, Vec<f32>>, spot: &DustSpot) -> [f32; 2] {
    if image.width() < 2 || image.height() < 2 || spot.points.is_empty() {
        return [0.0, 0.0];
    }
    let width = image.width();
    let height = image.height();
    let short_edge = width.min(height).max(1) as f32;
    let points: Vec<[f32; 2]> = if spot.kind == DustSpotKind::Spot {
        vec![spot.points[0]]
    } else {
        spot.points.clone()
    };
    let center = points.iter().fold([0.0, 0.0], |sum, point| {
        [sum[0] + point[0], sum[1] + point[1]]
    });
    let center = [
        center[0] / points.len().max(1) as f32,
        center[1] / points.len().max(1) as f32,
    ];
    let radius = spot.radius.max(0.001);
    let sample_radius_pixels = (radius * short_edge).max(1.0);
    let patch_statistics = |offset: [f32; 2]| -> Option<(f32, f32)> {
        let shifted_center = [center[0] + offset[0], center[1] + offset[1]];
        let cx = shifted_center[0] * width as f32 - 0.5;
        let cy = shifted_center[1] * height as f32 - 0.5;
        let r = sample_radius_pixels.max(2.0);
        let mut mean = 0.0f64;
        let mut mean_sq = 0.0f64;
        let mut gradient = 0.0f64;
        let mut count = 0u64;
        for y in (cy - r).floor() as i64..=(cy + r).ceil() as i64 {
            for x in (cx - r).floor() as i64..=(cx + r).ceil() as i64 {
                if x < 0 || y < 0 || x >= width as i64 || y >= height as i64 {
                    return None;
                }
                let dx = x as f32 - cx;
                let dy = y as f32 - cy;
                if dx * dx + dy * dy > r * r {
                    continue;
                }
                let value = luma(image.get_pixel(x as u32, y as u32).0);
                mean += value as f64;
                mean_sq += (value * value) as f64;
                let cx_i = x.clamp(1, width as i64 - 2) as u32;
                let cy_i = y.clamp(1, height as i64 - 2) as u32;
                let horizontal = (luma(image.get_pixel(cx_i + 1, cy_i).0)
                    - luma(image.get_pixel(cx_i - 1, cy_i).0))
                .abs();
                let vertical = (luma(image.get_pixel(cx_i, cy_i + 1).0)
                    - luma(image.get_pixel(cx_i, cy_i - 1).0))
                .abs();
                gradient += (horizontal + vertical) as f64;
                count += 1;
            }
        }
        if count == 0 {
            return None;
        }
        let count = count as f64;
        let mean = mean / count;
        let variance = (mean_sq / count - mean * mean).max(0.0) as f32;
        Some((mean as f32, variance + (gradient / count) as f32 * 0.5))
    };
    let Some(target_stats) = patch_statistics([0.0, 0.0]) else {
        return [0.0, 0.0];
    };
    let path_extent = points
        .iter()
        .map(|point| {
            let dx = (point[0] - center[0]) * width as f32;
            let dy = (point[1] - center[1]) * height as f32;
            dx.hypot(dy)
        })
        .fold(0.0f32, f32::max)
        / short_edge;
    let minimum_distance = (radius * 2.1)
        .max(path_extent + radius * 1.5)
        .min(0.4)
        .max(0.01);
    let mut best = [0.0, 0.0];
    let mut best_score = f32::INFINITY;
    for distance in [
        minimum_distance,
        minimum_distance * 1.5,
        minimum_distance * 2.5,
        minimum_distance * 4.0,
    ] {
        for direction in 0..24 {
            let angle = direction as f32 * std::f32::consts::TAU / 24.0;
            let offset = [angle.cos() * distance, angle.sin() * distance];
            let shifted = [center[0] + offset[0], center[1] + offset[1]];
            if shifted[0] - radius < 0.0
                || shifted[0] + radius > 1.0
                || shifted[1] - radius < 0.0
                || shifted[1] + radius > 1.0
            {
                continue;
            }
            let Some(stats) = patch_statistics(offset) else {
                continue;
            };
            let luma_delta = (stats.0 - target_stats.0).abs();
            let variance_delta = (stats.1 - target_stats.1).abs() / (target_stats.1 + 0.01);
            // A dust/scratch target raises the variance and gradient of its own
            // patch. Prefer a clean nearby patch instead of simply matching that
            // contaminated variance, which would clone another speck or edge.
            let score = luma_delta * 4.0 + variance_delta.min(4.0) * 0.5 + stats.1 * 0.25;
            if score < best_score {
                best_score = score;
                best = offset;
            }
        }
    }
    best
}

#[cfg(test)]
mod tests {
    use super::*;

    fn textured_image(width: u32, height: u32) -> ImageBuffer<Rgb<f32>, Vec<f32>> {
        ImageBuffer::from_fn(width, height, |x, y| {
            let base = 0.32 + y as f32 / height as f32 * 0.12;
            let grain = ((x * 17 + y * 29) % 13) as f32 / 13.0 * 0.025;
            let neutral = base + grain;
            Rgb([neutral * 1.02, neutral, neutral * 0.97])
        })
    }

    fn spot(points: Vec<[f32; 2]>, radius: f32) -> DustSpot {
        DustSpot {
            id: "spot".to_string(),
            kind: DustSpotKind::Spot,
            mode: DustSpotMode::Heal,
            source: DustSpotSource::Manual,
            points,
            radius,
            feather: 0.4,
            opacity: 1.0,
            source_offset: [0.15, 0.0],
            enabled: true,
        }
    }

    #[test]
    fn heal_preserves_high_frequency_texture() {
        let mut image = textured_image(64, 48);
        for y in 20..24 {
            for x in 28..32 {
                image.put_pixel(x, y, Rgb([0.92, 0.92, 0.92]));
            }
        }
        let spot = spot(vec![[30.0 / 64.0, 22.0 / 48.0]], 4.0 / 48.0);
        let rect = apply_dust_spots_f32(&mut image, &[spot]);
        assert!(!rect.is_empty());
        let mut mean = 0.0;
        let mut variance = 0.0;
        let mut count = 0.0;
        for y in 18..26 {
            for x in 26..34 {
                let value = luma(image.get_pixel(x, y).0);
                mean += value;
                count += 1.0;
            }
        }
        mean /= count;
        for y in 18..26 {
            for x in 26..34 {
                let delta = luma(image.get_pixel(x, y).0) - mean;
                variance += delta * delta;
            }
        }
        variance /= count;
        assert!(variance > 1.0e-6, "heal flattened the grain: {variance}");
        for pixel in image.pixels() {
            assert!(pixel.0.iter().all(|channel| channel.is_finite()));
            assert!(pixel
                .0
                .iter()
                .all(|channel| *channel >= -1.0 && *channel <= 4.0));
        }
    }

    #[test]
    fn heal_removes_a_soft_dark_spot_without_using_the_defect_as_low_frequency() {
        let mut image = textured_image(96, 64);
        for y in 24..40 {
            for x in 36..52 {
                let dx = (x as f32 - 44.0) / 4.0;
                let dy = (y as f32 - 32.0) / 4.0;
                let falloff = (-(dx * dx + dy * dy) * 0.5).exp();
                let pixel = image.get_pixel_mut(x, y);
                for channel in &mut pixel.0 {
                    *channel *= 1.0 - 0.45 * falloff;
                }
            }
        }
        let mut heal = spot(vec![[44.0 / 96.0, 32.0 / 64.0]], 7.0 / 64.0);
        heal.feather = 0.8;
        heal.source_offset = [-0.22, 0.0];
        assert!(!apply_dust_spots_f32(&mut image, &[heal]).is_empty());

        let mut center = 0.0;
        let mut center_count = 0.0;
        for y in 30..34 {
            for x in 42..46 {
                center += luma(image.get_pixel(x, y).0);
                center_count += 1.0;
            }
        }
        center /= center_count;
        let mut ring = 0.0;
        let mut ring_count = 0.0;
        for y in 16..49 {
            for x in 27..62 {
                let dx = x as f32 - 44.0;
                let dy = y as f32 - 32.0;
                let distance = dx.hypot(dy);
                if distance < 12.0 || distance > 17.0 {
                    continue;
                }
                ring += luma(image.get_pixel(x, y).0);
                ring_count += 1.0;
            }
        }
        ring /= ring_count;
        assert!(
            (center - ring).abs() < ring * 0.08,
            "heal left the dark spot behind: center={center}, ring={ring}"
        );
    }

    #[test]
    fn stroke_repairs_a_polyline_without_gaps() {
        let mut image = textured_image(120, 80);
        for x in 20..100 {
            let y = 30 + (x / 20) as u32;
            image.put_pixel(x, y, Rgb([1.4, 1.4, 1.4]));
        }
        let stroke = DustSpot {
            kind: DustSpotKind::Stroke,
            points: vec![
                [22.0 / 120.0, 31.0 / 80.0],
                [62.0 / 120.0, 33.0 / 80.0],
                [97.0 / 120.0, 35.0 / 80.0],
            ],
            radius: 3.0 / 80.0,
            source_offset: [0.0, 0.18],
            ..spot(vec![[0.5, 0.5]], 0.04)
        };
        let rect = apply_dust_spots_f32(&mut image, &[stroke]);
        assert!(rect.width > 60);
        let max = image
            .pixels()
            .map(|pixel| pixel.0.iter().copied().fold(0.0f32, f32::max))
            .fold(0.0f32, f32::max);
        assert!(max < 1.2, "stroke left its bright ridge behind: {max}");
    }

    #[test]
    fn deletion_restores_the_clean_buffer() {
        let clean = textured_image(48, 40);
        let mut target = clean.clone();
        let spot = spot(vec![[0.5, 0.5]], 0.08);
        apply_dust_spots_f32(&mut target, &[spot.clone()]);
        let rect = apply_dust_spots_f32_region(
            &mut target,
            &clean,
            &[],
            dust_spot_affected_rect(clean.width(), clean.height(), &spot),
        );
        for y in rect.y..rect.y + rect.height {
            for x in rect.x..rect.x + rect.width {
                assert_eq!(target.get_pixel(x, y), clean.get_pixel(x, y));
            }
        }
    }

    #[test]
    fn clone_is_feathered_bounded_and_finite_at_the_frame_edge() {
        let clean = textured_image(80, 60);
        let mut target = clean.clone();
        let mut clone = spot(vec![[0.0, 0.0]], 0.12);
        clone.mode = DustSpotMode::Clone;
        clone.feather = 0.75;
        clone.opacity = 0.65;
        clone.source_offset = [0.18, 0.12];
        let rect = apply_dust_spots_f32(&mut target, &[clone]);
        assert!(!rect.is_empty());
        assert!(rect.x < target.width());
        assert!(rect.y < target.height());
        assert!(target
            .pixels()
            .all(|pixel| pixel.0.iter().all(|channel| channel.is_finite())));
        assert_ne!(
            target.get_pixel(0, 0),
            clean.get_pixel(0, 0),
            "Clone must replace the selected edge pixel"
        );
    }

    #[test]
    fn dirty_rect_matches_full_repair_for_add_and_remove() {
        let clean = textured_image(96, 64);
        let spot_a = spot(vec![[0.28, 0.4]], 0.06);
        let mut spot_b = spot(vec![[0.62, 0.55]], 0.05);
        spot_b.mode = DustSpotMode::Clone;
        spot_b.source_offset = [-0.12, 0.04];
        let mut full = clean.clone();
        apply_dust_spots_f32(&mut full, &[spot_a.clone(), spot_b.clone()]);
        let mut incremental = clean.clone();
        let rect_one = apply_dust_spots_f32_region(
            &mut incremental,
            &clean,
            &[spot_a.clone()],
            dust_spot_affected_rect(clean.width(), clean.height(), &spot_a),
        );
        let rect_two = apply_dust_spots_f32_region(
            &mut incremental,
            &clean,
            &[spot_a.clone(), spot_b.clone()],
            dust_spot_affected_rect(clean.width(), clean.height(), &spot_b).union(rect_one),
        );
        assert!(!rect_two.is_empty());
        for y in 0..clean.height() {
            for x in 0..clean.width() {
                assert_eq!(incremental.get_pixel(x, y), full.get_pixel(x, y));
            }
        }
    }

    #[test]
    fn dirty_rect_matches_full_repair_when_removing_and_clearing_spots() {
        let clean = textured_image(96, 64);
        let spot_a = spot(vec![[0.28, 0.4]], 0.06);
        let mut spot_b = spot(vec![[0.62, 0.55]], 0.05);
        spot_b.mode = DustSpotMode::Clone;
        spot_b.source_offset = [-0.12, 0.04];
        let all = [spot_a.clone(), spot_b];

        let mut full_all = clean.clone();
        apply_dust_spots_f32(&mut full_all, &all);
        let mut incremental = clean.clone();
        apply_dust_spots_f32_region(
            &mut incremental,
            &clean,
            &all,
            full_bounds(clean.width(), clean.height(), &all),
        );
        assert_eq!(incremental, full_all);

        let remaining = [spot_a];
        let removal_rect = dust_spots_dirty_rect(clean.width(), clean.height(), &all, &remaining);
        apply_dust_spots_f32_region(&mut incremental, &clean, &remaining, removal_rect);
        let mut full_remaining = clean.clone();
        apply_dust_spots_f32(&mut full_remaining, &remaining);
        assert_eq!(incremental, full_remaining);

        let clear_rect = dust_spots_dirty_rect(clean.width(), clean.height(), &remaining, &[]);
        assert!(!clear_rect.is_empty());
        apply_dust_spots_f32_region(&mut incremental, &clean, &[], clear_rect);
        for y in clear_rect.y..clear_rect.y + clear_rect.height {
            for x in clear_rect.x..clear_rect.x + clear_rect.width {
                assert_eq!(incremental.get_pixel(x, y), clean.get_pixel(x, y));
            }
        }
    }

    #[test]
    fn source_search_stays_inside_the_frame() {
        let image = textured_image(80, 60);
        let mut edge = spot(vec![[0.01, 0.01]], 0.08);
        edge.source_offset = [0.0, 0.0];
        let offset = suggest_dust_source(&image, &edge);
        assert!(edge.points[0][0] + offset[0] >= 0.0);
        assert!(edge.points[0][0] + offset[0] <= 1.0);
        assert!(edge.points[0][1] + offset[1] >= 0.0);
        assert!(edge.points[0][1] + offset[1] <= 1.0);
    }

    #[test]
    fn source_search_moves_a_long_stroke_clear_of_its_own_path() {
        let image = textured_image(480, 240);
        let stroke = DustSpot {
            kind: DustSpotKind::Stroke,
            points: vec![[0.2, 0.5], [0.6, 0.5]],
            radius: 4.0 / 240.0,
            source_offset: [0.0, 0.0],
            ..spot(vec![[0.4, 0.5]], 4.0 / 240.0)
        };
        let offset = suggest_dust_source(&image, &stroke);
        let distance = (offset[0] * 480.0).hypot(offset[1] * 240.0);
        assert!(
            distance > 20.0,
            "long stroke source search stayed on the scratch: {offset:?}"
        );
    }

    #[test]
    fn radius_is_normalized_to_the_short_edge() {
        let spot = spot(vec![[0.5, 0.5]], 0.1);
        let proxy = dust_spot_affected_rect(1000, 600, &spot);
        let full = dust_spot_affected_rect(4000, 2400, &spot);
        let proxy_ratio = proxy.width as f32 / 600.0;
        let full_ratio = full.width as f32 / 2400.0;
        assert!((proxy_ratio - full_ratio).abs() < 0.01);
    }
}
