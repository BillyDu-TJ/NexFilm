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

    pub fn intersects(self, other: Self) -> bool {
        if self.is_empty() || other.is_empty() {
            return false;
        }
        let self_right = self.x as u64 + self.width as u64;
        let self_bottom = self.y as u64 + self.height as u64;
        let other_right = other.x as u64 + other.width as u64;
        let other_bottom = other.y as u64 + other.height as u64;
        (self.x as u64) < other_right
            && (other.x as u64) < self_right
            && (self.y as u64) < other_bottom
            && (other.y as u64) < self_bottom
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
    pub clean: ImageBuffer<Rgb<u16>, Vec<u16>>,
    pub encoding: DustProxyEncoding,
    pub quality_valid: Option<Vec<bool>>,
    pub applied_spots: Vec<DustSpot>,
}

impl DustWorkingProxy {
    pub fn new(
        clean: ImageBuffer<Rgb<u16>, Vec<u16>>,
        encoding: DustProxyEncoding,
        quality_valid: Option<Vec<bool>>,
    ) -> Self {
        Self {
            clean,
            encoding,
            quality_valid,
            applied_spots: Vec::new(),
        }
    }
}

pub trait DustImageSource {
    fn dust_width(&self) -> u32;
    fn dust_height(&self) -> u32;
    fn dust_pixel(&self, x: u32, y: u32) -> [f32; 3];
}

impl DustImageSource for ImageBuffer<Rgb<f32>, Vec<f32>> {
    fn dust_width(&self) -> u32 {
        self.width()
    }

    fn dust_height(&self) -> u32 {
        self.height()
    }

    fn dust_pixel(&self, x: u32, y: u32) -> [f32; 3] {
        self.get_pixel(x, y).0
    }
}

impl DustImageSource for DustWorkingProxy {
    fn dust_width(&self) -> u32 {
        self.clean.width()
    }

    fn dust_height(&self) -> u32 {
        self.clean.height()
    }

    fn dust_pixel(&self, x: u32, y: u32) -> [f32; 3] {
        let pixel = self.clean.get_pixel(x, y).0;
        let decode = |value: u16| -> f32 {
            let normalized = value as f32 / 65535.0;
            match self.encoding {
                DustProxyEncoding::ProPhotoLinear => {
                    crate::commands::decode_prophoto_transport_sample(normalized)
                }
                DustProxyEncoding::LinearSrgbU16 | DustProxyEncoding::RelativeTransmission => {
                    normalized
                }
            }
        };
        [decode(pixel[0]), decode(pixel[1]), decode(pixel[2])]
    }
}

impl DustImageSource for ImageBuffer<Rgb<u16>, Vec<u16>> {
    fn dust_width(&self) -> u32 {
        self.width()
    }

    fn dust_height(&self) -> u32 {
        self.height()
    }

    fn dust_pixel(&self, x: u32, y: u32) -> [f32; 3] {
        let pixel = self.get_pixel(x, y).0;
        [
            pixel[0] as f32 / 65535.0,
            pixel[1] as f32 / 65535.0,
            pixel[2] as f32 / 65535.0,
        ]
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

const DUST_LOG_FLOOR: f32 = 0.02;

/// Smooth signed log-density transform. For values well above the floor this
/// is `ln(2x/floor)` plus a constant, so its Laplacian is the logarithmic
/// density Laplacian the heal solver expects. The asinh extension keeps the
/// derivative bounded near zero and on slightly negative ProPhoto channels,
/// which the old `1e-5` signed log turned into a 1e5-slope singularity.
fn dust_log(value: f32) -> f32 {
    (finite(value, 0.0) / DUST_LOG_FLOOR).asinh()
}

fn dust_exp(value: f32) -> f32 {
    finite(value, 0.0).sinh() * DUST_LOG_FLOOR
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

/// Distance in proxy pixels. Each segment's bounding box rejects the segment
/// before the projection maths whenever it cannot beat the best distance found
/// so far, which keeps long diagonal stroke masks cheap.
fn polyline_distance_pixels(
    x: f32,
    y: f32,
    points: &[[f32; 2]],
    width: u32,
    height: u32,
    limit: f32,
) -> f32 {
    if points.is_empty() {
        return limit;
    }
    let width = width.max(1) as f32;
    let height = height.max(1) as f32;
    let limit = finite(limit, f32::INFINITY).max(0.0);
    let mut best_squared = if limit.is_finite() {
        limit * limit
    } else {
        f32::INFINITY
    };
    let first = [points[0][0] * width, points[0][1] * height];
    if points.len() == 1 {
        return ((x - first[0]).hypot(y - first[1])).min(limit);
    }
    for pair in points.windows(2) {
        let start = [pair[0][0] * width, pair[0][1] * height];
        let end = [pair[1][0] * width, pair[1][1] * height];
        let minimum_x = start[0].min(end[0]);
        let maximum_x = start[0].max(end[0]);
        let minimum_y = start[1].min(end[1]);
        let maximum_y = start[1].max(end[1]);
        let outside_x = if x < minimum_x {
            minimum_x - x
        } else if x > maximum_x {
            x - maximum_x
        } else {
            0.0
        };
        let outside_y = if y < minimum_y {
            minimum_y - y
        } else if y > maximum_y {
            y - maximum_y
        } else {
            0.0
        };
        if outside_x * outside_x + outside_y * outside_y >= best_squared {
            continue;
        }
        let segment = [end[0] - start[0], end[1] - start[1]];
        let length_squared = segment[0] * segment[0] + segment[1] * segment[1];
        let t = if length_squared <= 1.0e-12 {
            0.0
        } else {
            (((x - start[0]) * segment[0] + (y - start[1]) * segment[1]) / length_squared)
                .clamp(0.0, 1.0)
        };
        let closest = [start[0] + segment[0] * t, start[1] + segment[1] * t];
        let distance_squared = (x - closest[0]).powi(2) + (y - closest[1]).powi(2);
        if distance_squared < best_squared {
            best_squared = distance_squared;
        }
    }
    best_squared.sqrt().min(limit)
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

fn luma(rgb: [f32; 3]) -> f32 {
    rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722
}

const MAX_CHROMA_DELTA: f32 = 0.025;

fn constrain_chroma_delta(delta: [f32; 3]) -> [f32; 3] {
    let mean = (delta[0] + delta[1] + delta[2]) / 3.0;
    [
        mean + (delta[0] - mean).clamp(-MAX_CHROMA_DELTA, MAX_CHROMA_DELTA),
        mean + (delta[1] - mean).clamp(-MAX_CHROMA_DELTA, MAX_CHROMA_DELTA),
        mean + (delta[2] - mean).clamp(-MAX_CHROMA_DELTA, MAX_CHROMA_DELTA),
    ]
}

fn prepare_spots(width: u32, height: u32, spots: &[DustSpot]) -> Vec<PreparedSpot> {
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
    spot_bounds_pixels(width, height, spot, [0.0, 0.0])
}

#[cfg(test)]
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

fn dust_rects_within_merge_gap(left: DustPixelRect, right: DustPixelRect) -> bool {
    if left.is_empty() || right.is_empty() {
        return false;
    }
    let left_right = left.x as u64 + left.width as u64;
    let left_bottom = left.y as u64 + left.height as u64;
    let right_right = right.x as u64 + right.width as u64;
    let right_bottom = right.y as u64 + right.height as u64;
    let gap_x = if left_right < right.x as u64 {
        right.x as u64 - left_right
    } else if right_right < left.x as u64 {
        left.x as u64 - right_right
    } else {
        0
    };
    let gap_y = if left_bottom < right.y as u64 {
        right.y as u64 - left_bottom
    } else if right_bottom < left.y as u64 {
        left.y as u64 - right_bottom
    } else {
        0
    };
    gap_x <= 8 && gap_y <= 8
}

/// Compute the compact, mutually separated pixel rectangles affected by added,
/// removed or edited spots. Only touching (or within 8 px) clusters are merged.
pub fn dust_spots_dirty_rects(
    width: u32,
    height: u32,
    previous: &[DustSpot],
    next: &[DustSpot],
) -> Vec<DustPixelRect> {
    let previous_by_id: std::collections::HashMap<&str, &DustSpot> = previous
        .iter()
        .map(|spot| (spot.id.as_str(), spot))
        .collect();
    let next_by_id: std::collections::HashMap<&str, &DustSpot> =
        next.iter().map(|spot| (spot.id.as_str(), spot)).collect();
    let previous_positions: std::collections::HashMap<&str, usize> = previous
        .iter()
        .enumerate()
        .map(|(index, spot)| (spot.id.as_str(), index))
        .collect();
    let next_positions: std::collections::HashMap<&str, usize> = next
        .iter()
        .enumerate()
        .map(|(index, spot)| (spot.id.as_str(), index))
        .collect();

    struct DirtyCause {
        rect: DustPixelRect,
        affects_from: usize,
    }
    let mut causes: Vec<DirtyCause> = Vec::new();
    for (previous_index, spot) in previous.iter().enumerate() {
        if spot.enabled && previous_by_id.get(spot.id.as_str()) != next_by_id.get(spot.id.as_str())
        {
            let affects_from = if let Some(&next_position) = next_positions.get(spot.id.as_str()) {
                next_position.saturating_add(1)
            } else {
                next.iter()
                    .enumerate()
                    .filter_map(|(next_index, next_spot)| {
                        if !next_spot.enabled {
                            return None;
                        }
                        let previous_position = *previous_positions.get(next_spot.id.as_str())?;
                        (previous_position > previous_index).then_some(next_index)
                    })
                    .min()
                    .unwrap_or(next.len())
            };
            causes.push(DirtyCause {
                rect: dust_spot_affected_rect(width, height, spot),
                affects_from,
            });
        }
    }
    for (next_index, spot) in next.iter().enumerate() {
        if spot.enabled && previous_by_id.get(spot.id.as_str()) != next_by_id.get(spot.id.as_str())
        {
            causes.push(DirtyCause {
                rect: dust_spot_affected_rect(width, height, spot),
                affects_from: next_index.saturating_add(1),
            });
        }
    }
    for (next_index, spot) in next.iter().enumerate() {
        if !spot.enabled {
            continue;
        }
        let changed_in_next =
            previous_by_id.get(spot.id.as_str()) != next_by_id.get(spot.id.as_str());
        if changed_in_next {
            // The changed spot's new target is already seeded above with
            // `affects_from = next_index + 1`; later spots will pick it up.
            continue;
        }
        let target = dust_spot_affected_rect(width, height, spot);
        if target.is_empty() {
            continue;
        }
        let target_overlaps_dirty = causes.iter().any(|cause| {
            !cause.rect.is_empty()
                && cause.affects_from <= next_index
                && cause.rect.intersects(target)
        });
        let needs_recompute = if target_overlaps_dirty {
            true
        } else {
            let dependency = dust_spot_dependency_rect(width, height, spot);
            !dependency.is_empty()
                && causes.iter().any(|cause| {
                    !cause.rect.is_empty()
                        && cause.affects_from <= next_index
                        && cause.rect.intersects(dependency)
                })
        };
        if needs_recompute {
            causes.push(DirtyCause {
                rect: target,
                affects_from: next_index.saturating_add(1),
            });
        }
    }
    let dirty: Vec<DustPixelRect> = causes
        .into_iter()
        .map(|cause| cause.rect)
        .filter(|rect| !rect.is_empty())
        .collect();
    let mut merged: Vec<DustPixelRect> = Vec::with_capacity(dirty.len());
    for rect in dirty {
        let mut current = rect;
        let mut index = 0;
        while index < merged.len() {
            if dust_rects_within_merge_gap(current, merged[index]) {
                current = current.union(merged.swap_remove(index));
                index = 0;
            } else {
                index += 1;
            }
        }
        merged.push(current);
    }
    merged.sort_by_key(|rect| (rect.y, rect.x, rect.height, rect.width));
    merged
}

pub fn dust_spots_dirty_rect(
    width: u32,
    height: u32,
    previous: &[DustSpot],
    next: &[DustSpot],
) -> DustPixelRect {
    dust_spots_dirty_rects(width, height, previous, next)
        .into_iter()
        .fold(
            DustPixelRect {
                x: 0,
                y: 0,
                width: 0,
                height: 0,
            },
            DustPixelRect::union,
        )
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

fn patch_contains_pixel(patch_rect: DustPixelRect, global_x: u32, global_y: u32) -> bool {
    !patch_rect.is_empty()
        && global_x >= patch_rect.x
        && global_y >= patch_rect.y
        && global_x - patch_rect.x < patch_rect.width
        && global_y - patch_rect.y < patch_rect.height
}

/// Read a pixel that may already contain the result of an earlier spot in the
/// same patch; fall back to the clean view when it lies outside `patch_rect`.
fn sample_pixel_patch_or_clean<S: DustImageSource + ?Sized>(
    patch: &ImageBuffer<Rgb<f32>, Vec<f32>>,
    patch_rect: DustPixelRect,
    clean: &S,
    clean_origin: [u32; 2],
    global_x: u32,
    global_y: u32,
) -> [f32; 3] {
    if patch_contains_pixel(patch_rect, global_x, global_y) {
        return patch
            .get_pixel(global_x - patch_rect.x, global_y - patch_rect.y)
            .0;
    }
    let width = clean.dust_width().max(1);
    let height = clean.dust_height().max(1);
    let x = global_x.saturating_sub(clean_origin[0]).min(width - 1);
    let y = global_y.saturating_sub(clean_origin[1]).min(height - 1);
    clean.dust_pixel(x, y)
}

/// Bilinear counterpart of `sample_pixel_patch_or_clean`; each corner chooses
/// the patched or clean source independently so interpolation stays continuous
/// across the patch boundary.
fn sample_bilinear_patch_or_clean<S: DustImageSource + ?Sized>(
    patch: &ImageBuffer<Rgb<f32>, Vec<f32>>,
    patch_rect: DustPixelRect,
    clean: &S,
    clean_origin: [u32; 2],
    global_x: f32,
    global_y: f32,
) -> [f32; 3] {
    let width = clean.dust_width().max(1);
    let height = clean.dust_height().max(1);
    let min_x = clean_origin[0] as f32;
    let min_y = clean_origin[1] as f32;
    let max_x = clean_origin[0].saturating_add(width - 1) as f32;
    let max_y = clean_origin[1].saturating_add(height - 1) as f32;
    let x = global_x.clamp(min_x, max_x);
    let y = global_y.clamp(min_y, max_y);
    let x0 = x.floor() as u32;
    let y0 = y.floor() as u32;
    let x1 = x0.saturating_add(1).min(max_x as u32);
    let y1 = y0.saturating_add(1).min(max_y as u32);
    let tx = x - x0 as f32;
    let ty = y - y0 as f32;
    let p00 = sample_pixel_patch_or_clean(patch, patch_rect, clean, clean_origin, x0, y0);
    let p10 = sample_pixel_patch_or_clean(patch, patch_rect, clean, clean_origin, x1, y0);
    let p01 = sample_pixel_patch_or_clean(patch, patch_rect, clean, clean_origin, x0, y1);
    let p11 = sample_pixel_patch_or_clean(patch, patch_rect, clean, clean_origin, x1, y1);
    let mut out = [0.0; 3];
    for channel in 0..3 {
        let top = p00[channel] + (p10[channel] - p00[channel]) * tx;
        let bottom = p01[channel] + (p11[channel] - p01[channel]) * tx;
        out[channel] = top + (bottom - top) * ty;
    }
    out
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

fn apply_clone_spot<S: DustImageSource + ?Sized>(
    patch: &mut ImageBuffer<Rgb<f32>, Vec<f32>>,
    clean: &S,
    clean_origin: [u32; 2],
    patch_rect: DustPixelRect,
    spot: &PreparedSpot,
) {
    let width = clean.dust_width().max(1);
    let height = clean.dust_height().max(1);
    let bounds = prepared_spot_bounds(width, height, spot);
    if bounds.is_empty() || !bounds.intersects(patch_rect) {
        return;
    }
    // Sample every source pixel before writing any destination pixel. A Clone
    // source that overlaps its own target must read the pre-spot state instead
    // of values already written earlier in this scan.
    let mut updates: Vec<(u32, u32, [f32; 3])> = Vec::new();
    for y in bounds.y..bounds.y + bounds.height {
        for x in bounds.x..bounds.x + bounds.width {
            let distance = polyline_distance_pixels(
                x as f32 + 0.5,
                y as f32 + 0.5,
                &spot.points,
                width,
                height,
                spot.outer_radius,
            );
            if distance >= spot.outer_radius {
                continue;
            }
            let weight = mask_weight(distance, spot.radius, spot.feather_softness);
            if weight <= 0.0 {
                continue;
            }
            let Some(local_x) = x.checked_sub(patch_rect.x) else {
                continue;
            };
            let Some(local_y) = y.checked_sub(patch_rect.y) else {
                continue;
            };
            if local_x >= patch.width() || local_y >= patch.height() {
                continue;
            }
            let source = sample_bilinear_patch_or_clean(
                patch,
                patch_rect,
                clean,
                clean_origin,
                x as f32 + spot.source_offset[0] * width as f32,
                y as f32 + spot.source_offset[1] * height as f32,
            );
            let blend = (weight * spot.opacity).clamp(0.0, 1.0);
            let target = patch.get_pixel(local_x, local_y).0;
            let mut blended = target;
            for channel in 0..3 {
                blended[channel] += (source[channel] - target[channel]) * blend;
            }
            updates.push((local_x, local_y, blended));
        }
    }
    for (local_x, local_y, pixel) in updates {
        *patch.get_pixel_mut(local_x, local_y) = Rgb(pixel);
    }
}

const CONTENT_PENALTY_RING: [[i32; 2]; 16] = [
    [2, 0],
    [1, 1],
    [0, 2],
    [-1, 1],
    [-2, 0],
    [-1, -1],
    [0, -2],
    [1, -1],
    [3, 0],
    [2, 2],
    [0, 3],
    [-2, 2],
    [-3, 0],
    [-2, -2],
    [0, -3],
    [2, -2],
];

fn content_luma(value: [f32; 3]) -> f32 {
    value[0] * 0.2126 + value[1] * 0.7152 + value[2] * 0.0722
}

fn content_isolated_source_penalty(
    data: &[[f32; 3]],
    hole: &[bool],
    width: usize,
    height: usize,
) -> Vec<f32> {
    let mut penalty = vec![0.0f32; data.len()];
    let mut ring = [0.0f32; 16];
    for y in 0..height {
        for x in 0..width {
            let index = y * width + x;
            if hole[index] {
                continue;
            }
            let center = content_luma(data[index]);
            let mut count = 0usize;
            for [dx, dy] in CONTENT_PENALTY_RING {
                let nx = x as i32 + dx;
                let ny = y as i32 + dy;
                if nx < 0 || ny < 0 || nx >= width as i32 || ny >= height as i32 {
                    continue;
                }
                let neighbor = ny as usize * width + nx as usize;
                if hole[neighbor] {
                    continue;
                }
                ring[count] = content_luma(data[neighbor]);
                count += 1;
            }
            if count < 8 {
                continue;
            }
            let (_, median, _) = ring[..count].select_nth_unstable_by(count / 2, f32::total_cmp);
            let median = *median;
            let deviation = (center - median).abs();
            if deviation <= 0.16 {
                continue;
            }
            // A continuous roof edge has several near neighbours at nearly the
            // same level. An isolated defect has none, so reject the latter as
            // a source while keeping legitimate strong edges available.
            let close = ring[..count]
                .iter()
                .filter(|value| (*value - center).abs() <= (0.012f32).max(deviation * 0.25))
                .count();
            if close <= 2 {
                penalty[index] = 4.0 + ((deviation - 0.16) * 12.0).min(12.0);
            }
        }
    }
    penalty
}

const CRIMINISI_GRADIENT_WEIGHT: f32 = 0.35;
const CRIMINISI_DISTANCE_WEIGHT: f32 = 1.0e-3;
const CRIMINISI_DATA_ALPHA: f32 = 0.08;
const CRIMINISI_STRONG_EDGE: f32 = 0.35;

/// A single-resolution Criminisi exemplar level. The coarse pyramid used by
/// PatchMatch is intentionally absent: the fill target is the original dirty
/// canvas, so every copied block keeps the real grain and fine grid.
struct CriminisiLevel {
    width: usize,
    height: usize,
    data: Vec<[f32; 3]>,
    hole: Vec<bool>,
    filled: Vec<bool>,
    confidence: Vec<f32>,
    source_penalty: Vec<f32>,
    source_gradient: Vec<[f32; 2]>,
    source_valid: Vec<bool>,
    source_centers: Vec<[i32; 2]>,
    source_coord: Vec<[i32; 2]>,
    patch_half: i32,
    distance_scale: f32,
}

fn criminisi_gradient_at(
    data: &[[f32; 3]],
    filled: &[bool],
    width: usize,
    height: usize,
    x: i32,
    y: i32,
) -> [f32; 2] {
    if x < 0 || y < 0 || x >= width as i32 || y >= height as i32 {
        return [0.0, 0.0];
    }
    let index = y as usize * width + x as usize;
    let x = x as usize;
    let y = y as usize;
    let left_filled = x > 0 && filled[index - 1];
    let right_filled = x + 1 < width && filled[index + 1];
    let up_filled = y > 0 && filled[index - width];
    let down_filled = y + 1 < height && filled[index + width];
    let center = content_luma(data[index]);
    let gx = if left_filled && right_filled {
        (content_luma(data[index + 1]) - content_luma(data[index - 1])) * 0.5
    } else if right_filled {
        content_luma(data[index + 1]) - center
    } else if left_filled {
        center - content_luma(data[index - 1])
    } else {
        0.0
    };
    let gy = if up_filled && down_filled {
        (content_luma(data[index + width]) - content_luma(data[index - width])) * 0.5
    } else if down_filled {
        content_luma(data[index + width]) - center
    } else if up_filled {
        center - content_luma(data[index - width])
    } else {
        0.0
    };
    [gx, gy]
}

fn criminisi_prepare_sources(level: &mut CriminisiLevel) {
    let width = level.width;
    let height = level.height;
    let patch_half = level.patch_half;
    if width <= (patch_half as usize) * 2 || height <= (patch_half as usize) * 2 {
        return;
    }
    let stride = width + 1;
    let mut integral = vec![0u32; (width + 1) * (height + 1)];
    for y in 0..height {
        let mut row_sum = 0u32;
        for x in 0..width {
            row_sum += u32::from(level.hole[y * width + x]);
            integral[(y + 1) * stride + x + 1] = integral[y * stride + x + 1] + row_sum;
        }
    }
    let hole_count = |x0: usize, y0: usize, x1: usize, y1: usize| -> u32 {
        integral[y1 * stride + x1] + integral[y0 * stride + x0]
            - integral[y0 * stride + x1]
            - integral[y1 * stride + x0]
    };
    let half = patch_half as usize;
    for y in half..height - half {
        for x in half..width - half {
            let x0 = x - half;
            let y0 = y - half;
            let x1 = x + half + 1;
            let y1 = y + half + 1;
            if hole_count(x0, y0, x1, y1) == 0 {
                let index = y * width + x;
                level.source_valid[index] = true;
                level.source_centers.push([x as i32, y as i32]);
            }
        }
    }
}

fn criminisi_is_frontier(level: &CriminisiLevel, index: usize) -> bool {
    if level.filled[index] {
        return false;
    }
    let x = index % level.width;
    let y = index / level.width;
    (x > 0 && level.filled[index - 1])
        || (x + 1 < level.width && level.filled[index + 1])
        || (y > 0 && level.filled[index - level.width])
        || (y + 1 < level.height && level.filled[index + level.width])
}

fn remove_frontier_entry(
    index: usize,
    frontier_list: &mut Vec<usize>,
    frontier_positions: &mut [usize],
) {
    let position = frontier_positions[index];
    if position == usize::MAX {
        return;
    }
    frontier_list.swap_remove(position);
    frontier_positions[index] = usize::MAX;
    if position < frontier_list.len() {
        frontier_positions[frontier_list[position]] = position;
    }
}

fn criminisi_normal(level: &CriminisiLevel, x: i32, y: i32) -> [f32; 2] {
    let width = level.width as i32;
    let height = level.height as i32;
    let filled_at = |px: i32, py: i32| -> f32 {
        if px < 0 || py < 0 || px >= width || py >= height {
            0.0
        } else if level.filled[py as usize * level.width + px as usize] {
            1.0
        } else {
            0.0
        }
    };
    let gx = (filled_at(x + 1, y - 1) + 2.0 * filled_at(x + 1, y) + filled_at(x + 1, y + 1))
        - (filled_at(x - 1, y - 1) + 2.0 * filled_at(x - 1, y) + filled_at(x - 1, y + 1));
    let gy = (filled_at(x - 1, y + 1) + 2.0 * filled_at(x, y + 1) + filled_at(x + 1, y + 1))
        - (filled_at(x - 1, y - 1) + 2.0 * filled_at(x, y - 1) + filled_at(x + 1, y - 1));
    let magnitude = (gx * gx + gy * gy).sqrt();
    if magnitude <= 1.0e-6 {
        [0.0, 0.0]
    } else {
        [gx / magnitude, gy / magnitude]
    }
}

fn criminisi_confidence(level: &CriminisiLevel, x: i32, y: i32) -> f32 {
    let half = level.patch_half;
    let mut sum = 0.0f64;
    let mut count = 0u32;
    for dy in -half..=half {
        for dx in -half..=half {
            let px = x + dx;
            let py = y + dy;
            if px < 0 || py < 0 || px >= level.width as i32 || py >= level.height as i32 {
                continue;
            }
            sum += level.confidence[py as usize * level.width + px as usize] as f64;
            count += 1;
        }
    }
    if count == 0 {
        0.0
    } else {
        (sum / f64::from(count)) as f32
    }
}

/// Strongest isophote inside the filled part of p's 5×5 neighbourhood. The
/// returned vector is the unit tangent `(-gy, gx) / |∇I|`.
fn criminisi_isophote(
    level: &CriminisiLevel,
    exemplar: &[[f32; 3]],
    x: i32,
    y: i32,
) -> ([f32; 2], f32) {
    let mut jxx = 0.0f32;
    let mut jxy = 0.0f32;
    let mut jyy = 0.0f32;
    let mut samples = 0u32;
    for dy in -2..=2 {
        for dx in -2..=2 {
            let px = x + dx;
            let py = y + dy;
            if px < 0
                || py < 0
                || px >= level.width as i32
                || py >= level.height as i32
                || !level.filled[py as usize * level.width + px as usize]
            {
                continue;
            }
            let gradient =
                criminisi_gradient_at(exemplar, &level.filled, level.width, level.height, px, py);
            jxx += gradient[0] * gradient[0];
            jxy += gradient[0] * gradient[1];
            jyy += gradient[1] * gradient[1];
            samples += 1;
        }
    }
    if samples < 3 || jxx + jyy <= 1.0e-12 {
        ([0.0, 0.0], 0.0)
    } else {
        // Average the 5×5 gradients so film grain cannot dictate the search
        // direction on a concrete beam, grid line or steel cable.
        let angle = 0.5 * (2.0 * jxy).atan2(jxx - jyy);
        let magnitude = (0.5 * (jxx + jyy) + 0.5 * ((jxx - jyy).powi(2) + 4.0 * jxy * jxy).sqrt())
            .max(0.0)
            .sqrt();
        let mut tangent = [-angle.sin(), angle.cos()];
        // A slightly tilted estimate accumulates several pixels of drift over a
        // long probe, so axis-aligned beams, grid lines and cables are snapped
        // to their exact horizontal/vertical direction.
        if tangent[0].abs() >= 0.937 {
            tangent = [tangent[0].signum(), 0.0];
        } else if tangent[1].abs() >= 0.937 {
            tangent = [0.0, tangent[1].signum()];
        }
        (tangent, magnitude)
    }
}

fn criminisi_priority(level: &CriminisiLevel, exemplar: &[[f32; 3]], x: i32, y: i32) -> f32 {
    let confidence = criminisi_confidence(level, x, y);
    let normal = criminisi_normal(level, x, y);
    let (tangent, isophote_magnitude) = criminisi_isophote(level, exemplar, x, y);
    let dot = (tangent[0] * normal[0] + tangent[1] * normal[1]).abs() * isophote_magnitude;
    let data_term = if isophote_magnitude <= 1.0e-12 {
        0.05
    } else {
        (dot / CRIMINISI_DATA_ALPHA).clamp(0.05, 10.0)
    };
    confidence * (0.25 + data_term)
}

fn criminisi_target_gradients(
    level: &CriminisiLevel,
    exemplar: &[[f32; 3]],
    center_x: i32,
    center_y: i32,
) -> Vec<[f32; 2]> {
    let half = level.patch_half;
    let size = (half * 2 + 1) as usize;
    let mut gradients = vec![[0.0f32; 2]; size * size];
    for dy in -half..=half {
        for dx in -half..=half {
            let tx = center_x + dx;
            let ty = center_y + dy;
            if tx < 0
                || ty < 0
                || tx >= level.width as i32
                || ty >= level.height as i32
                || !level.filled[ty as usize * level.width + tx as usize]
            {
                continue;
            }
            gradients[(dy + half) as usize * size + (dx + half) as usize] =
                criminisi_gradient_at(exemplar, &level.filled, level.width, level.height, tx, ty);
        }
    }
    gradients
}

fn criminisi_block_distance(
    level: &CriminisiLevel,
    exemplar: &[[f32; 3]],
    target_x: i32,
    target_y: i32,
    target_gradients: &[[f32; 2]],
    source_x: i32,
    source_y: i32,
    best_distance: f32,
    step: i32,
) -> f32 {
    let half = level.patch_half;
    if source_x < half
        || source_y < half
        || source_x >= level.width as i32 - half
        || source_y >= level.height as i32 - half
        || !level.source_valid[source_y as usize * level.width + source_x as usize]
    {
        return f32::INFINITY;
    }
    let size = (half * 2 + 1) as i32;
    let offset_x = source_x - target_x;
    let offset_y = source_y - target_y;
    let mut distance = CRIMINISI_DISTANCE_WEIGHT
        * (offset_x * offset_x + offset_y * offset_y) as f32
        / level.distance_scale.max(1.0);
    let step = step.max(1);
    let mut dy = -half;
    while dy <= half {
        if dy % step != 0 {
            dy += 1;
            continue;
        }
        let mut dx = -half;
        while dx <= half {
            if dx % step != 0 {
                dx += 1;
                continue;
            }
            let tx = target_x + dx;
            let ty = target_y + dy;
            if tx < 0 || ty < 0 || tx >= level.width as i32 || ty >= level.height as i32 {
                dx += 1;
                continue;
            }
            let target_index = ty as usize * level.width + tx as usize;
            if !level.filled[target_index] {
                dx += 1;
                continue;
            }
            let source_index = (source_y + dy) as usize * level.width + (source_x + dx) as usize;
            let target_weight = if level.hole[target_index] { 1.0 } else { 1.5 };
            let target = exemplar[target_index];
            let source = level.data[source_index];
            let color = (target[0] - source[0]).powi(2)
                + (target[1] - source[1]).powi(2)
                + (target[2] - source[2]).powi(2);
            let target_gradient = target_gradients[((dy + half) * size + (dx + half)) as usize];
            let source_gradient = level.source_gradient[source_index];
            let gradient = (target_gradient[0] - source_gradient[0]).powi(2)
                + (target_gradient[1] - source_gradient[1]).powi(2);
            distance += target_weight
                * (color
                    + gradient * CRIMINISI_GRADIENT_WEIGHT
                    + level.source_penalty[source_index]);
            if distance >= best_distance {
                return distance;
            }
            dx += 1;
        }
        dy += 1;
    }
    distance
}

fn criminisi_offer(
    level: &CriminisiLevel,
    exemplar: &[[f32; 3]],
    target_x: i32,
    target_y: i32,
    target_gradients: &[[f32; 2]],
    source_x: i32,
    source_y: i32,
    step: i32,
    best_source: &mut Option<[i32; 2]>,
    best_distance: &mut f32,
) {
    if source_x < 0
        || source_y < 0
        || source_x >= level.width as i32
        || source_y >= level.height as i32
        || !level.source_valid[source_y as usize * level.width + source_x as usize]
    {
        return;
    }
    let distance = criminisi_block_distance(
        level,
        exemplar,
        target_x,
        target_y,
        target_gradients,
        source_x,
        source_y,
        *best_distance,
        step,
    );
    if distance < *best_distance {
        *best_distance = distance;
        *best_source = Some([source_x, source_y]);
    }
}

fn criminisi_search_source(
    level: &CriminisiLevel,
    exemplar: &[[f32; 3]],
    x: i32,
    y: i32,
    margin: i32,
) -> Option<[i32; 2]> {
    if level.source_centers.is_empty() {
        return None;
    }
    let target_gradients = criminisi_target_gradients(level, exemplar, x, y);
    let half = level.patch_half;
    let mut best_source = None;
    let mut best_distance = f32::INFINITY;
    let mut coherent_source = None;
    let mut coherent_distance = f32::INFINITY;
    let step = (half / 2).clamp(2, 4);

    // 1. Follow the dominant isophote. A grid line, beam edge or cable is
    // continued by its own tangent instead of by a randomly similar flat tile.
    let (tangent, magnitude) = criminisi_isophote(level, exemplar, x, y);
    if magnitude > 0.02 {
        for sign in [-1.0f32, 1.0] {
            let mut distance = half;
            while distance <= margin {
                let base_x = x as f32 + sign * distance as f32 * tangent[0];
                let base_y = y as f32 + sign * distance as f32 * tangent[1];
                for perpendicular in [-1.0f32, 0.0, 1.0] {
                    let source_x = (base_x - tangent[1] * perpendicular).round() as i32;
                    let source_y = (base_y + tangent[0] * perpendicular).round() as i32;
                    criminisi_offer(
                        level,
                        exemplar,
                        x,
                        y,
                        &target_gradients,
                        source_x,
                        source_y,
                        1,
                        &mut best_source,
                        &mut best_distance,
                    );
                }
                distance += 2;
            }
        }
    }

    // 2. Continue an already synthesised patch with the exact same source
    // translation. This keeps grain and regular grids seamless across blocks.
    for dy in -1..=1 {
        for dx in -1..=1 {
            if dx == 0 && dy == 0 {
                continue;
            }
            let qx = x + dx;
            let qy = y + dy;
            if qx < 0 || qy < 0 || qx >= level.width as i32 || qy >= level.height as i32 {
                continue;
            }
            let qindex = qy as usize * level.width + qx as usize;
            if !level.hole[qindex] || !level.filled[qindex] {
                continue;
            }
            let source = level.source_coord[qindex];
            if source[0] < 0 || source[1] < 0 {
                continue;
            }
            criminisi_offer(
                level,
                exemplar,
                x,
                y,
                &target_gradients,
                x + source[0] - qx,
                y + source[1] - qy,
                1,
                &mut coherent_source,
                &mut coherent_distance,
            );
        }
    }

    // 3. Coarse legal-source scan with 2×2 block sampling, then one-pixel
    // refinement around the four strongest coarse candidates.
    let mut coarse: Vec<([i32; 2], f32)> = Vec::with_capacity(4);
    let scan_min_x = (x - margin).max(half);
    let scan_max_x = (x + margin).min(level.width as i32 - half);
    let scan_min_y = (y - margin).max(half);
    let scan_max_y = (y + margin).min(level.height as i32 - half);
    let mut scan_y = scan_min_y;
    while scan_y <= scan_max_y {
        let mut scan_x = scan_min_x;
        while scan_x <= scan_max_x {
            if level.source_valid[scan_y as usize * level.width + scan_x as usize] {
                let mut threshold = if coarse.len() < 4 {
                    f32::INFINITY
                } else {
                    coarse.last().map_or(f32::INFINITY, |entry| entry.1)
                };
                if coarse.len() == 4 && best_distance.is_finite() {
                    threshold = threshold.min(best_distance * 2.5);
                }
                let distance = criminisi_block_distance(
                    level,
                    exemplar,
                    x,
                    y,
                    &target_gradients,
                    scan_x,
                    scan_y,
                    threshold,
                    2,
                );
                if distance < threshold && distance.is_finite() {
                    let insert_at = coarse
                        .iter()
                        .position(|entry| distance < entry.1)
                        .unwrap_or(coarse.len());
                    coarse.insert(insert_at, ([scan_x, scan_y], distance));
                    coarse.truncate(4);
                }
            }
            scan_x += step;
        }
        scan_y += step;
    }
    let probe_source = best_source;
    let half_step = (step / 2).max(1);
    let mut candidates: Vec<[i32; 2]> = coarse.into_iter().map(|entry| entry.0).collect();
    if let Some(probe) = probe_source {
        candidates.push(probe);
    }
    for candidate in candidates {
        let mut local_source = None;
        let mut local_distance = f32::INFINITY;
        let mut dy = -step;
        while dy <= step {
            let mut dx = -step;
            while dx <= step {
                criminisi_offer(
                    level,
                    exemplar,
                    x,
                    y,
                    &target_gradients,
                    candidate[0] + dx,
                    candidate[1] + dy,
                    1,
                    &mut local_source,
                    &mut local_distance,
                );
                dx += half_step;
            }
            dy += half_step;
        }
        if let Some(local) = local_source {
            let best_offset = [local[0] - candidate[0], local[1] - candidate[1]];
            for dy in -2..=2 {
                for dx in -2..=2 {
                    let offset_x = (best_offset[0] + dx).clamp(-step, step);
                    let offset_y = (best_offset[1] + dy).clamp(-step, step);
                    criminisi_offer(
                        level,
                        exemplar,
                        x,
                        y,
                        &target_gradients,
                        candidate[0] + offset_x,
                        candidate[1] + offset_y,
                        1,
                        &mut local_source,
                        &mut local_distance,
                    );
                }
            }
            if local_distance < best_distance {
                best_source = local_source;
                best_distance = local_distance;
            }
        }
    }
    if let Some(coherent) = coherent_source {
        // Once a block is synthesised, the same translation usually carries
        // grain and a regular grid across the hole with no internal seam. Give
        // that offset a modest preference over a marginally closer stranger.
        if coherent_distance <= best_distance * 1.35 {
            best_source = Some(coherent);
        }
    }
    best_source
}

fn criminisi_fill_from_source(
    level: &mut CriminisiLevel,
    exemplar: &mut [[f32; 3]],
    x: i32,
    y: i32,
    source_x: i32,
    source_y: i32,
    confidence: f32,
) {
    let half = level.patch_half;
    for dy in -half..=half {
        for dx in -half..=half {
            let tx = x + dx;
            let ty = y + dy;
            if tx < 0 || ty < 0 || tx >= level.width as i32 || ty >= level.height as i32 {
                continue;
            }
            let target_index = ty as usize * level.width + tx as usize;
            if level.filled[target_index] {
                continue;
            }
            let source_index = (source_y + dy) as usize * level.width + (source_x + dx) as usize;
            // Source windows are restricted to original known pixels, so this
            // copy can never feed a previous synthesis back into the hole.
            exemplar[target_index] = level.data[source_index];
            level.source_coord[target_index] = [source_x + dx, source_y + dy];
            level.filled[target_index] = true;
            level.confidence[target_index] = confidence * 0.96;
        }
    }
}

fn criminisi_harmonic_fill(level: &CriminisiLevel, exemplar: &mut [[f32; 3]], iterations: usize) {
    let width = level.width;
    let height = level.height;
    let mut known_sum = [0.0f64; 3];
    let mut known_count = 0u64;
    for index in 0..level.data.len() {
        if level.hole[index] {
            continue;
        }
        for channel in 0..3 {
            known_sum[channel] += level.data[index][channel] as f64;
        }
        known_count += 1;
    }
    let mean = if known_count == 0 {
        [0.0f32; 3]
    } else {
        std::array::from_fn(|channel| (known_sum[channel] / known_count as f64) as f32)
    };
    for index in 0..exemplar.len() {
        if level.hole[index] {
            exemplar[index] = mean;
        }
    }
    for _ in 0..iterations {
        for parity in 0..2usize {
            for y in 0..height {
                for x in 0..width {
                    let index = y * width + x;
                    if !level.hole[index] || (x + y) % 2 != parity {
                        continue;
                    }
                    let mut sum = [0.0f32; 3];
                    let mut count = 0.0f32;
                    for (nx, ny) in [
                        (x.saturating_sub(1), y),
                        ((x + 1).min(width - 1), y),
                        (x, y.saturating_sub(1)),
                        (x, (y + 1).min(height - 1)),
                    ] {
                        if nx == x && ny == y {
                            continue;
                        }
                        for channel in 0..3 {
                            sum[channel] += exemplar[ny * width + nx][channel];
                        }
                        count += 1.0;
                    }
                    if count == 0.0 {
                        continue;
                    }
                    for channel in 0..3 {
                        let target = sum[channel] / count;
                        exemplar[index][channel] += 1.60 * (target - exemplar[index][channel]);
                    }
                }
            }
        }
    }
}

/// Remove the mean brightness step between the copied hole and its clean
/// boundary while leaving every grain sample untouched. This is the DC part
/// of the Poisson solve and also covers tiny spots cheaply.
fn criminisi_boundary_align(level: &CriminisiLevel, exemplar: &mut [[f32; 3]]) {
    let width = level.width;
    let height = level.height;
    let mut samples: Vec<[f32; 3]> = Vec::new();
    for y in 0..height {
        for x in 0..width {
            let index = y * width + x;
            if !level.hole[index] {
                continue;
            }
            for (qx, qy) in [
                (x.wrapping_sub(1), y),
                (x + 1, y),
                (x, y.wrapping_sub(1)),
                (x, y + 1),
            ] {
                if qx >= width || qy >= height {
                    continue;
                }
                let qindex = qy * width + qx;
                if level.hole[qindex] {
                    continue;
                }
                let delta: [f32; 3] = std::array::from_fn(|channel| {
                    exemplar[qindex][channel] - exemplar[index][channel]
                });
                if delta.iter().all(|value| value.is_finite()) {
                    samples.push(delta);
                }
            }
        }
    }
    if samples.is_empty() {
        return;
    }

    // A handful of uncovered dust pixels on the brush edge can carry a huge
    // brightness or colour step. Weight boundary differences by their
    // deviation from the per-channel median trend so those outliers cannot
    // pull the whole patch.
    let medians: [f32; 3] = std::array::from_fn(|channel| {
        let mut values: Vec<f32> = samples.iter().map(|delta| delta[channel]).collect();
        values.sort_unstable_by(f32::total_cmp);
        median_sorted(&values)
    });
    let channel_deviation = |delta: &[f32; 3]| {
        (0..3)
            .map(|channel| (delta[channel] - medians[channel]).abs())
            .fold(0.0f32, f32::max)
    };
    let mut deviations: Vec<f32> = samples.iter().map(channel_deviation).collect();
    deviations.sort_unstable_by(f32::total_cmp);
    let mad = median_sorted(&deviations);
    let cutoff = (mad * 2.5).max(0.02);
    let mut sum = [0.0f64; 3];
    let mut weight_sum = 0.0f64;
    for delta in &samples {
        let deviation = channel_deviation(delta);
        if deviation > cutoff * 8.0 {
            continue;
        }
        let weight = if deviation <= cutoff {
            1.0
        } else {
            cutoff / deviation
        } as f64;
        for channel in 0..3 {
            sum[channel] += delta[channel] as f64 * weight;
        }
        weight_sum += weight;
    }
    if weight_sum <= 1.0e-9 {
        return;
    }
    let raw_offset: [f32; 3] = std::array::from_fn(|channel| (sum[channel] / weight_sum) as f32);
    let offset = constrain_chroma_delta(raw_offset);
    for index in 0..exemplar.len() {
        if !level.hole[index] {
            continue;
        }
        for channel in 0..3 {
            exemplar[index][channel] += offset[channel];
        }
    }
}

fn median_sorted(values: &[f32]) -> f32 {
    if values.is_empty() {
        return 0.0;
    }
    let middle = values.len() / 2;
    if values.len() % 2 == 1 {
        values[middle]
    } else {
        (values[middle - 1] + values[middle]) * 0.5
    }
}

/// True Pérez gradient-domain fusion. The old implementation compared
/// `synth` against `clean` on both sides of a Dirichlet solve at the same
/// boundary, so uniqueness forced `u == synth` and the solve was a no-op.
/// Here the guidance is the source image's own gradient, including across the
/// hole boundary, which removes the low-frequency seam without touching grain.
fn criminisi_poisson_fuse(level: &CriminisiLevel, exemplar: &mut [[f32; 3]]) -> bool {
    let width = level.width;
    let height = level.height;
    if width < 3 || height < 3 {
        return false;
    }
    let mut red_indices = Vec::new();
    let mut black_indices = Vec::new();
    for y in 0..height {
        for x in 0..width {
            let index = y * width + x;
            if !level.hole[index] {
                continue;
            }
            if (x + y) % 2 == 0 {
                red_indices.push(index);
            } else {
                black_indices.push(index);
            }
        }
    }
    if red_indices.is_empty() && black_indices.is_empty() {
        return false;
    }
    let mut right_hand_side = vec![[0.0f32; 3]; exemplar.len()];
    for &index in red_indices.iter().chain(black_indices.iter()) {
        let x = index % width;
        let y = index / width;
        let source = level.source_coord[index];
        if source[0] < 0 || source[1] < 0 {
            continue;
        }
        let source_center = level.data[source[1] as usize * width + source[0] as usize];
        let center = exemplar[index];
        let mut divergence = [0.0f32; 3];
        let mut laplacian = [0.0f32; 3];
        for (dx, dy) in [(-1i32, 0i32), (1, 0), (0, -1), (0, 1)] {
            let qx = x as i32 + dx;
            let qy = y as i32 + dy;
            if qx < 0 || qy < 0 || qx >= width as i32 || qy >= height as i32 {
                continue;
            }
            let qindex = qy as usize * width + qx as usize;
            let same_block = level.hole[qindex]
                && level.source_coord[qindex][0] == source[0] + dx
                && level.source_coord[qindex][1] == source[1] + dy;
            let strong_preserved_edge = level.hole[qindex]
                && (content_luma(exemplar[qindex]) - content_luma(exemplar[index])).abs()
                    > CRIMINISI_STRONG_EDGE;
            if same_block || strong_preserved_edge {
                // `criminisi_boundary_align` has already shifted the copied
                // block, so its interior gradient is measured against the
                // aligned centre rather than the unshifted source centre.
                for channel in 0..3 {
                    divergence[channel] += exemplar[qindex][channel] - center[channel];
                    laplacian[channel] += exemplar[qindex][channel] - center[channel];
                }
                continue;
            }
            let sx = source[0] + dx;
            let sy = source[1] + dy;
            let guided = if sx < 0 || sy < 0 || sx >= width as i32 || sy >= height as i32 {
                source_center
            } else {
                level.data[sy as usize * width + sx as usize]
            };
            for channel in 0..3 {
                divergence[channel] += guided[channel] - source_center[channel];
                laplacian[channel] += exemplar[qindex][channel] - center[channel];
            }
        }
        for channel in 0..3 {
            // Only low-frequency brightness offsets belong in the Poisson
            // solve. A structural jump at a beam or grid edge must stay in the
            // exemplar instead of being diffused across the hole.
            right_hand_side[index][channel] =
                (divergence[channel] - laplacian[channel]).clamp(-0.12, 0.12);
        }
        right_hand_side[index] = constrain_chroma_delta(right_hand_side[index]);
    }

    // Solve for a zero-at-the-boundary correction field. Solving for the
    // absolute image instead makes a large boundary mismatch ring through the
    // hole; the correction form is numerically identical but keeps grain in
    // `exemplar` and only smooths the low-frequency seam.
    let mut correction = vec![[0.0f32; 3]; exemplar.len()];
    let mut maximum_correction = 0.0f32;
    for _ in 0..40 {
        for indices in [&red_indices, &black_indices] {
            for &index in indices {
                let x = index % width;
                let y = index / width;
                let mut sum = [0.0f32; 3];
                for (qx, qy) in [
                    (x.wrapping_sub(1), y),
                    (x + 1, y),
                    (x, y.wrapping_sub(1)),
                    (x, y + 1),
                ] {
                    if qx >= width || qy >= height || x == 0 && qx == usize::MAX {
                        continue;
                    }
                    let qindex = qy * width + qx;
                    if level.hole[qindex] {
                        for channel in 0..3 {
                            sum[channel] += correction[qindex][channel];
                        }
                    }
                }
                for channel in 0..3 {
                    // Screening keeps a non-integrable guidance field local:
                    // it smooths a block seam over roughly ten pixels instead
                    // of letting it accumulate into a hole-wide brightness
                    // bowl.
                    let target = (sum[channel] - right_hand_side[index][channel]) / 4.02;
                    correction[index][channel] += 1.55 * (target - correction[index][channel]);
                    maximum_correction = maximum_correction.max(correction[index][channel].abs());
                }
            }
        }
    }
    // Some source-patch combinations are not integrable. In that case the
    // correction grows far past a real seam offset and would paint bright
    // halos over grain; let the caller use the bounded harmonic seam model.
    // A 10% low-frequency gain is already enough to visibly raise grain
    // variance after unsigned-log inversion, so keep the guard tight.
    if !maximum_correction.is_finite() || maximum_correction > 0.10 {
        return false;
    }
    for &index in red_indices.iter().chain(black_indices.iter()) {
        let delta = constrain_chroma_delta(correction[index].map(|value| value.clamp(-0.20, 0.20)));
        for channel in 0..3 {
            exemplar[index][channel] += delta[channel];
        }
    }
    true
}

/// Bounded fallback for a non-integrable guidance field. Boundary offsets are
/// harmonic-extended into the hole, so a bright/dark source patch relaxes to
/// the clean surround without introducing halos or touching grain.
fn criminisi_harmonic_seam_fuse(level: &CriminisiLevel, exemplar: &mut [[f32; 3]]) {
    let width = level.width;
    let height = level.height;
    let mut boundary = vec![false; exemplar.len()];
    let mut correction = vec![[0.0f32; 3]; exemplar.len()];
    for y in 0..height {
        for x in 0..width {
            let index = y * width + x;
            if !level.hole[index] {
                continue;
            }
            let mut sum = [0.0f32; 3];
            let mut count = 0u32;
            for (qx, qy) in [
                (x.wrapping_sub(1), y),
                (x + 1, y),
                (x, y.wrapping_sub(1)),
                (x, y + 1),
            ] {
                if qx >= width || qy >= height {
                    continue;
                }
                let qindex = qy * width + qx;
                if level.hole[qindex] {
                    continue;
                }
                if (content_luma(exemplar[qindex]) - content_luma(exemplar[index])).abs() > 0.35 {
                    continue;
                }
                for channel in 0..3 {
                    sum[channel] += exemplar[qindex][channel] - exemplar[index][channel];
                }
                count += 1;
            }
            if count > 0 {
                boundary[index] = true;
                let delta: [f32; 3] =
                    std::array::from_fn(|channel| (sum[channel] / count as f32).clamp(-0.16, 0.16));
                correction[index] = constrain_chroma_delta(delta);
            }
        }
    }
    for _ in 0..80 {
        for y in 0..height {
            for x in 0..width {
                let index = y * width + x;
                if !level.hole[index] || boundary[index] {
                    continue;
                }
                let mut sum = [0.0f32; 3];
                let mut count = 0.0f32;
                for (qx, qy) in [
                    (x.wrapping_sub(1), y),
                    (x + 1, y),
                    (x, y.wrapping_sub(1)),
                    (x, y + 1),
                ] {
                    if qx >= width || qy >= height {
                        continue;
                    }
                    let qindex = qy * width + qx;
                    if level.hole[qindex] {
                        for channel in 0..3 {
                            sum[channel] += correction[qindex][channel];
                        }
                        count += 1.0;
                    }
                }
                if count > 0.0 {
                    for channel in 0..3 {
                        correction[index][channel] = sum[channel] / count;
                    }
                }
            }
        }
    }
    for index in 0..exemplar.len() {
        if !level.hole[index] {
            continue;
        }
        let delta = constrain_chroma_delta(correction[index].map(|value| value.clamp(-0.16, 0.16)));
        for channel in 0..3 {
            exemplar[index][channel] += delta[channel];
        }
    }
}

/// Align the DC level of flat source blocks (sky, concrete, smooth paint)
/// against their neighbours. Blocks containing a strong edge are skipped, so
/// beam, grid and cable geometry is never softened.
fn criminisi_align_flat_blocks(level: &CriminisiLevel, exemplar: &mut [[f32; 3]]) {
    let width = level.width;
    let height = level.height;
    let mut block_id = vec![-1i32; exemplar.len()];
    let mut blocks: Vec<Vec<usize>> = Vec::new();
    let mut lookup: std::collections::HashMap<(i32, i32), i32> = std::collections::HashMap::new();
    for y in 0..height {
        for x in 0..width {
            let index = y * width + x;
            if !level.hole[index] {
                continue;
            }
            let source = level.source_coord[index];
            if source[0] < 0 || source[1] < 0 {
                continue;
            }
            let key = (source[0] - x as i32, source[1] - y as i32);
            let id = *lookup.entry(key).or_insert_with(|| {
                blocks.push(Vec::new());
                (blocks.len() - 1) as i32
            });
            block_id[index] = id;
            blocks[id as usize].push(index);
        }
    }
    let flat: Vec<bool> = blocks
        .iter()
        .map(|pixels| {
            let mut minimum = f32::INFINITY;
            let mut maximum = f32::NEG_INFINITY;
            for &index in pixels {
                let value = content_luma(exemplar[index]);
                minimum = minimum.min(value);
                maximum = maximum.max(value);
            }
            maximum - minimum < 0.30
        })
        .collect();
    let threshold = 0.30f32;
    for _ in 0..12 {
        for (block, pixels) in blocks.iter().enumerate() {
            if !flat[block] || pixels.is_empty() {
                continue;
            }
            let mut sum = [0.0f32; 3];
            let mut weight_sum = 0.0f32;
            for &index in pixels {
                let x = index % width;
                let y = index / width;
                for (qx, qy) in [
                    (x.wrapping_sub(1), y),
                    (x + 1, y),
                    (x, y.wrapping_sub(1)),
                    (x, y + 1),
                ] {
                    if qx >= width || qy >= height {
                        continue;
                    }
                    let qindex = qy * width + qx;
                    if block_id[qindex] == block as i32 {
                        continue;
                    }
                    let difference =
                        (content_luma(exemplar[qindex]) - content_luma(exemplar[index])).abs()
                            / threshold;
                    let weight = 1.0 / (1.0 + difference.powi(4));
                    if weight < 0.05 {
                        continue;
                    }
                    for channel in 0..3 {
                        sum[channel] +=
                            (exemplar[qindex][channel] - exemplar[index][channel]) * weight;
                    }
                    weight_sum += weight;
                }
            }
            if weight_sum <= 1.0e-6 {
                continue;
            }
            let delta: [f32; 3] = constrain_chroma_delta(std::array::from_fn(|channel| {
                (sum[channel] / weight_sum) * 0.6
            }));
            for &index in pixels {
                for channel in 0..3 {
                    exemplar[index][channel] += delta[channel];
                }
            }
        }
    }
}

fn apply_content_aware_heal_spot(
    patch: &mut ImageBuffer<Rgb<f32>, Vec<f32>>,
    clean: &impl DustImageSource,
    patch_rect: DustPixelRect,
    spot: &PreparedSpot,
) {
    let image_width = clean.dust_width().max(1);
    let image_height = clean.dust_height().max(1);
    let target_bounds = prepared_spot_bounds(image_width, image_height, spot);
    if target_bounds.is_empty() || !target_bounds.intersects(patch_rect) {
        return;
    }
    let large_hole = spot.outer_radius > 24.0;
    // Feather-only growth of a medium hole must not enlarge the synthesis
    // kernel enough to bleed nearby structure into an adjacent region.
    let patch_radius = if large_hole {
        spot.radius
    } else {
        spot.outer_radius
    };
    let patch_half = (patch_radius * 0.45)
        .clamp(4.0, if large_hole { 14.0 } else { 10.0 })
        .round() as i32;
    let margin = (spot.outer_radius * 3.5)
        .max(patch_half as f32 * 4.5)
        .clamp(48.0, if large_hole { 128.0 } else { 180.0 })
        .ceil() as u32;
    let left = target_bounds.x.saturating_sub(margin);
    let top = target_bounds.y.saturating_sub(margin);
    let right = (target_bounds.x + target_bounds.width)
        .saturating_add(margin)
        .min(image_width);
    let bottom = (target_bounds.y + target_bounds.height)
        .saturating_add(margin)
        .min(image_height);
    let roi = DustPixelRect {
        x: left,
        y: top,
        width: right.saturating_sub(left),
        height: bottom.saturating_sub(top),
    };
    if roi.width < 3 || roi.height < 3 {
        return;
    }
    let width = roi.width as usize;
    let height = roi.height as usize;
    let count = width * height;
    let mut data = vec![[0.0f32; 3]; count];
    let mut hole = vec![false; count];
    let mut weights = vec![0.0f32; count];
    for y in 0..roi.height {
        for x in 0..roi.width {
            let global_x = roi.x + x;
            let global_y = roi.y + y;
            let pixel = if global_x >= patch_rect.x
                && global_y >= patch_rect.y
                && global_x < patch_rect.x + patch_rect.width
                && global_y < patch_rect.y + patch_rect.height
            {
                *patch.get_pixel(global_x - patch_rect.x, global_y - patch_rect.y)
            } else {
                Rgb(clean.dust_pixel(global_x, global_y))
            };
            let index = y as usize * width + x as usize;
            for channel in 0..3 {
                data[index][channel] = dust_log(pixel.0[channel]);
            }
            let distance = polyline_distance_pixels(
                global_x as f32 + 0.5,
                global_y as f32 + 0.5,
                &spot.points,
                image_width,
                image_height,
                spot.outer_radius,
            );
            if distance < spot.outer_radius {
                weights[index] = mask_weight(distance, spot.radius, spot.feather_softness);
                hole[index] = weights[index] > 0.0;
            }
        }
    }
    if !hole.iter().any(|value| *value) {
        return;
    }

    let source_penalty = content_isolated_source_penalty(&data, &hole, width, height);
    let filled: Vec<bool> = hole.iter().map(|value| !*value).collect();
    let confidence: Vec<f32> = filled
        .iter()
        .map(|value| if *value { 1.0 } else { 0.0 })
        .collect();
    let mut source_gradient = vec![[0.0f32; 2]; count];
    for y in 0..height as i32 {
        for x in 0..width as i32 {
            source_gradient[y as usize * width + x as usize] =
                criminisi_gradient_at(&data, &filled, width, height, x, y);
        }
    }
    let mut level = CriminisiLevel {
        width,
        height,
        data,
        hole,
        filled,
        confidence,
        source_penalty,
        source_gradient,
        source_valid: vec![false; count],
        source_centers: Vec::new(),
        source_coord: vec![[-1, -1]; count],
        patch_half,
        distance_scale: (width * width + height * height) as f32,
    };
    criminisi_prepare_sources(&mut level);
    let mut exemplar = level.data.clone();
    let hole_pixel_count = level.hole.iter().filter(|value| **value).count();
    let mut fell_back = level.source_centers.is_empty();
    if !fell_back {
        let mut frontier = vec![false; count];
        let mut priorities = vec![0.0f32; count];
        let mut frontier_list = Vec::new();
        let mut frontier_positions = vec![usize::MAX; count];
        for index in 0..count {
            if !criminisi_is_frontier(&level, index) {
                continue;
            }
            frontier[index] = true;
            let x = (index % width) as i32;
            let y = (index / width) as i32;
            priorities[index] = criminisi_priority(&level, &exemplar, x, y);
            frontier_positions[index] = frontier_list.len();
            frontier_list.push(index);
        }
        let search_margin = margin as i32;
        while !frontier_list.is_empty() {
            let mut selected_position = None;
            let mut selected_priority = f32::NEG_INFINITY;
            for (position, &index) in frontier_list.iter().enumerate() {
                if priorities[index] > selected_priority {
                    selected_position = Some(position);
                    selected_priority = priorities[index];
                }
            }
            let Some(selected_position) = selected_position else {
                break;
            };
            let index = frontier_list.swap_remove(selected_position);
            frontier_positions[index] = usize::MAX;
            if selected_position < frontier_list.len() {
                frontier_positions[frontier_list[selected_position]] = selected_position;
            }
            frontier[index] = false;
            priorities[index] = 0.0;
            let x = (index % width) as i32;
            let y = (index / width) as i32;
            let patch_confidence = criminisi_confidence(&level, x, y);
            let Some(source) = criminisi_search_source(&level, &exemplar, x, y, search_margin)
            else {
                fell_back = true;
                break;
            };
            criminisi_fill_from_source(
                &mut level,
                &mut exemplar,
                x,
                y,
                source[0],
                source[1],
                patch_confidence,
            );
            let affected = patch_half * 2;
            let x0 = (x - affected).max(0);
            let x1 = (x + affected).min(width as i32 - 1);
            let y0 = (y - affected).max(0);
            let y1 = (y + affected).min(height as i32 - 1);
            for py in y0..=y1 {
                for px in x0..=x1 {
                    let update_index = py as usize * width + px as usize;
                    if level.filled[update_index] {
                        remove_frontier_entry(
                            update_index,
                            &mut frontier_list,
                            &mut frontier_positions,
                        );
                        frontier[update_index] = false;
                        priorities[update_index] = 0.0;
                        continue;
                    }
                    let was_frontier = frontier[update_index];
                    let is_frontier = criminisi_is_frontier(&level, update_index);
                    frontier[update_index] = is_frontier;
                    if is_frontier {
                        priorities[update_index] = criminisi_priority(&level, &exemplar, px, py);
                        if !was_frontier {
                            frontier_positions[update_index] = frontier_list.len();
                            frontier_list.push(update_index);
                        }
                    } else {
                        if was_frontier {
                            remove_frontier_entry(
                                update_index,
                                &mut frontier_list,
                                &mut frontier_positions,
                            );
                        }
                        priorities[update_index] = 0.0;
                    }
                }
            }
        }
    }
    if fell_back
        || level
            .hole
            .iter()
            .zip(level.filled.iter())
            .any(|(hole, filled)| *hole && !*filled)
    {
        criminisi_harmonic_fill(&level, &mut exemplar, 60);
    } else {
        criminisi_boundary_align(&level, &mut exemplar);
        if hole_pixel_count >= 256 {
            if !criminisi_poisson_fuse(&level, &mut exemplar) {
                criminisi_harmonic_seam_fuse(&level, &mut exemplar);
            }
            criminisi_align_flat_blocks(&level, &mut exemplar);
        }
    }

    for y in 0..roi.height {
        for x in 0..roi.width {
            let index = y as usize * width + x as usize;
            let blend = (weights[index] * spot.opacity).clamp(0.0, 1.0);
            if blend <= 0.0 {
                continue;
            }
            let global_x = roi.x + x;
            let global_y = roi.y + y;
            if global_x < patch_rect.x
                || global_y < patch_rect.y
                || global_x >= patch_rect.x + patch_rect.width
                || global_y >= patch_rect.y + patch_rect.height
            {
                continue;
            }
            let replacement: [f32; 3] =
                std::array::from_fn(|channel| dust_exp(exemplar[index][channel]));
            let target = patch.get_pixel_mut(global_x - patch_rect.x, global_y - patch_rect.y);
            for channel in 0..3 {
                target[channel] +=
                    (replacement[channel].clamp(-4.0, 4.0) - target[channel]) * blend;
            }
        }
    }
}

fn apply_heal_spot(
    patch: &mut ImageBuffer<Rgb<f32>, Vec<f32>>,
    clean: &impl DustImageSource,
    clean_origin: [u32; 2],
    patch_rect: DustPixelRect,
    spot: &PreparedSpot,
) {
    if spot.source_offset[0].abs() < 1.0e-6 && spot.source_offset[1].abs() < 1.0e-6 {
        apply_content_aware_heal_spot(patch, clean, patch_rect, spot);
    } else {
        apply_manual_heal_spot(patch, clean, clean_origin, patch_rect, spot);
    }
}

fn apply_manual_heal_spot(
    patch: &mut ImageBuffer<Rgb<f32>, Vec<f32>>,
    clean: &impl DustImageSource,
    clean_origin: [u32; 2],
    patch_rect: DustPixelRect,
    spot: &PreparedSpot,
) {
    let width = clean.dust_width().max(1);
    let height = clean.dust_height().max(1);
    let bounds = prepared_spot_bounds(width, height, spot);
    if bounds.is_empty() || !bounds.intersects(patch_rect) {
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
            let distance = polyline_distance_pixels(
                global_x as f32 + 0.5,
                global_y as f32 + 0.5,
                &spot.points,
                width,
                height,
                spot.outer_radius,
            );
            let weight = if distance < spot.outer_radius {
                mask_weight(distance, spot.radius, spot.feather_softness)
            } else {
                0.0
            };
            let index = y as usize * bounds.width as usize + x as usize;
            weights[index] = weight;
            inside[index] = weight > 0.0;
            let at_image_edge =
                global_x == 0 || global_y == 0 || global_x + 1 == width || global_y + 1 == height;
            let at_bounds_edge =
                x == 0 || y == 0 || x + 1 == bounds.width || y + 1 == bounds.height;
            fixed[index] = !inside[index] || (at_bounds_edge && !at_image_edge);
            if fixed[index] {
                let pixel = sample_pixel_patch_or_clean(
                    patch,
                    patch_rect,
                    clean,
                    clean_origin,
                    global_x,
                    global_y,
                );
                for channel in 0..3 {
                    boundary_sum[channel] += dust_log(pixel[channel]) as f64;
                }
                boundary_count += 1;
            }
        }
    }
    // SOR only ever touches the compact list of pixels that the mask actually
    // owns. A thin diagonal stroke leaves most of its bounding box outside the
    // mask; walking those pixels made a 200 px scratch much slower than it
    // needed to be.
    let active_indices: Vec<usize> = (0..count)
        .filter(|&index| inside[index] && !fixed[index])
        .collect();
    if boundary_count == 0 || active_indices.is_empty() {
        return;
    }
    let boundary_mean: [f32; 3] =
        std::array::from_fn(|channel| (boundary_sum[channel] / boundary_count as f64) as f32);

    let mut source_values = vec![[0.0f32; 3]; count];
    let mut source_sum = [0.0f64; 3];
    let mut source_count = 0u64;
    let mut source_laplacian = vec![[0.0f32; 3]; count];
    for &index in &active_indices {
        let x = index % bounds.width as usize;
        let y = index / bounds.width as usize;
        let global_x = bounds.x + x as u32;
        let global_y = bounds.y + y as u32;
        let source_x = global_x as f32 + spot.source_offset[0] * width as f32;
        let source_y = global_y as f32 + spot.source_offset[1] * height as f32;
        let has_left = global_x > 0;
        let has_right = global_x + 1 < width;
        let has_up = global_y > 0;
        let has_down = global_y + 1 < height;
        let center = sample_bilinear_patch_or_clean(
            patch,
            patch_rect,
            clean,
            clean_origin,
            source_x,
            source_y,
        );
        let left = has_left.then(|| {
            sample_bilinear_patch_or_clean(
                patch,
                patch_rect,
                clean,
                clean_origin,
                source_x - 1.0,
                source_y,
            )
        });
        let right = has_right.then(|| {
            sample_bilinear_patch_or_clean(
                patch,
                patch_rect,
                clean,
                clean_origin,
                source_x + 1.0,
                source_y,
            )
        });
        let up = has_up.then(|| {
            sample_bilinear_patch_or_clean(
                patch,
                patch_rect,
                clean,
                clean_origin,
                source_x,
                source_y - 1.0,
            )
        });
        let down = has_down.then(|| {
            sample_bilinear_patch_or_clean(
                patch,
                patch_rect,
                clean,
                clean_origin,
                source_x,
                source_y + 1.0,
            )
        });
        for channel in 0..3 {
            let center = dust_log(center[channel]);
            let mut sum = 0.0f32;
            let mut neighbor_count = 0.0f32;
            if let Some(pixel) = left {
                sum += dust_log(pixel[channel]);
                neighbor_count += 1.0;
            }
            if let Some(pixel) = right {
                sum += dust_log(pixel[channel]);
                neighbor_count += 1.0;
            }
            if let Some(pixel) = up {
                sum += dust_log(pixel[channel]);
                neighbor_count += 1.0;
            }
            if let Some(pixel) = down {
                sum += dust_log(pixel[channel]);
                neighbor_count += 1.0;
            }
            let lap = sum - neighbor_count * center;
            source_values[index][channel] = center;
            source_laplacian[index][channel] = lap;
            source_sum[channel] += center as f64;
        }
        source_count += 1;
    }
    if source_count == 0 {
        return;
    }
    let source_mean: [f32; 3] =
        std::array::from_fn(|channel| (source_sum[channel] / source_count as f64) as f32);

    let max_dimension = bounds.width.max(bounds.height);
    let max_iterations = if max_dimension <= 48 {
        96
    } else if max_dimension <= 96 {
        140
    } else {
        180
    };
    let omega = 1.75f32;
    let tolerance = 5.0e-4f32;
    let red_indices: Vec<usize> = active_indices
        .iter()
        .copied()
        .filter(|index| {
            let x = index % bounds.width as usize;
            let y = index / bounds.width as usize;
            (x + y) % 2 == 0
        })
        .collect();
    let black_indices: Vec<usize> = active_indices
        .iter()
        .copied()
        .filter(|index| {
            let x = index % bounds.width as usize;
            let y = index / bounds.width as usize;
            (x + y) % 2 == 1
        })
        .collect();
    for channel in 0..3 {
        let mut values = vec![0.0f32; count];
        for y in 0..bounds.height {
            for x in 0..bounds.width {
                let index = y as usize * bounds.width as usize + x as usize;
                let global_x = bounds.x + x;
                let global_y = bounds.y + y;
                if fixed[index] {
                    let pixel = sample_pixel_patch_or_clean(
                        patch,
                        patch_rect,
                        clean,
                        clean_origin,
                        global_x,
                        global_y,
                    );
                    values[index] = dust_log(pixel[channel]);
                } else {
                    values[index] = source_values[index][channel] - source_mean[channel]
                        + boundary_mean[channel];
                }
            }
        }
        for _ in 0..max_iterations {
            let mut maximum_delta = 0.0f32;
            for indices in [&red_indices, &black_indices] {
                for &index in indices.iter() {
                    let x = index % bounds.width as usize;
                    let y = index / bounds.width as usize;
                    let global_x = bounds.x + x as u32;
                    let global_y = bounds.y + y as u32;
                    let has_left = x > 0 && global_x > 0;
                    let has_right = x + 1 < bounds.width as usize && global_x + 1 < width;
                    let has_up = y > 0 && global_y > 0;
                    let has_down = y + 1 < bounds.height as usize && global_y + 1 < height;
                    let mut sum = 0.0f32;
                    let mut neighbor_count = 0.0f32;
                    if has_left {
                        sum += values[index - 1];
                        neighbor_count += 1.0;
                    }
                    if has_right {
                        sum += values[index + 1];
                        neighbor_count += 1.0;
                    }
                    if has_up {
                        sum += values[index - bounds.width as usize];
                        neighbor_count += 1.0;
                    }
                    if has_down {
                        sum += values[index + bounds.width as usize];
                        neighbor_count += 1.0;
                    }
                    if neighbor_count <= 0.0 {
                        continue;
                    }
                    let target = (sum - source_laplacian[index][channel]) / neighbor_count;
                    let next = values[index] + omega * (target - values[index]);
                    maximum_delta = maximum_delta.max((next - values[index]).abs());
                    values[index] = next;
                }
            }
            if maximum_delta < tolerance {
                break;
            }
        }
        for &index in &active_indices {
            let x = index % bounds.width as usize;
            let y = index / bounds.width as usize;
            let global_x = bounds.x + x as u32;
            let global_y = bounds.y + y as u32;
            let Some(local_x) = global_x.checked_sub(patch_rect.x) else {
                continue;
            };
            let Some(local_y) = global_y.checked_sub(patch_rect.y) else {
                continue;
            };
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

fn shifted_source_bounds(
    width: u32,
    height: u32,
    bounds: DustPixelRect,
    source_offset: [f32; 2],
    neighbor_span: f32,
) -> DustPixelRect {
    let empty = DustPixelRect {
        x: 0,
        y: 0,
        width: 0,
        height: 0,
    };
    if bounds.is_empty() || width == 0 || height == 0 {
        return empty;
    }
    let offset_x = source_offset[0] * width as f32;
    let offset_y = source_offset[1] * height as f32;
    let max_image_x = width.saturating_sub(1) as f32;
    let max_image_y = height.saturating_sub(1) as f32;
    let min_x = (bounds.x as f32 - neighbor_span + offset_x).clamp(0.0, max_image_x);
    let max_x =
        ((bounds.x + bounds.width) as f32 - 1.0 + neighbor_span + offset_x).clamp(0.0, max_image_x);
    let min_y = (bounds.y as f32 - neighbor_span + offset_y).clamp(0.0, max_image_y);
    let max_y = ((bounds.y + bounds.height) as f32 - 1.0 + neighbor_span + offset_y)
        .clamp(0.0, max_image_y);
    let left = (min_x.floor() as u32).saturating_sub(1);
    let right = (max_x.floor() as u32).saturating_add(2).min(width);
    let top = (min_y.floor() as u32).saturating_sub(1);
    let bottom = (max_y.floor() as u32).saturating_add(2).min(height);
    DustPixelRect {
        x: left,
        y: top,
        width: right.saturating_sub(left),
        height: bottom.saturating_sub(top),
    }
}

// Mirrors the ROI bounds computed inside apply_content_aware_heal_spot so a
// dirty-rect render can include earlier spots that the synthesis ROI reads.
fn content_aware_dependency_roi(
    width: u32,
    height: u32,
    target_bounds: DustPixelRect,
    spot: &PreparedSpot,
) -> DustPixelRect {
    let image_width = width.max(1);
    let image_height = height.max(1);
    if target_bounds.is_empty() {
        return DustPixelRect {
            x: 0,
            y: 0,
            width: 0,
            height: 0,
        };
    }
    let large_hole = spot.outer_radius > 24.0;
    let patch_radius = if large_hole {
        spot.radius
    } else {
        spot.outer_radius
    };
    let patch_half = (patch_radius * 0.45)
        .clamp(4.0, if large_hole { 14.0 } else { 10.0 })
        .round() as i32;
    let margin = (spot.outer_radius * 3.5)
        .max(patch_half as f32 * 4.5)
        .clamp(48.0, if large_hole { 128.0 } else { 180.0 })
        .ceil() as u32;
    let left = target_bounds.x.saturating_sub(margin);
    let top = target_bounds.y.saturating_sub(margin);
    let right = (target_bounds.x + target_bounds.width)
        .saturating_add(margin)
        .min(image_width);
    let bottom = (target_bounds.y + target_bounds.height)
        .saturating_add(margin)
        .min(image_height);
    let roi = DustPixelRect {
        x: left,
        y: top,
        width: right.saturating_sub(left),
        height: bottom.saturating_sub(top),
    };
    if roi.width < 3 || roi.height < 3 {
        return DustPixelRect {
            x: 0,
            y: 0,
            width: 0,
            height: 0,
        };
    }
    roi
}

fn prepared_spot_dependency_rect(
    width: u32,
    height: u32,
    target_bounds: DustPixelRect,
    spot: &PreparedSpot,
) -> DustPixelRect {
    match spot.mode {
        DustSpotMode::Clone => {
            shifted_source_bounds(width, height, target_bounds, spot.source_offset, 0.0)
        }
        DustSpotMode::Heal
            if spot.source_offset[0].abs() < 1.0e-6 && spot.source_offset[1].abs() < 1.0e-6 =>
        {
            content_aware_dependency_roi(width, height, target_bounds, spot)
        }
        DustSpotMode::Heal => {
            shifted_source_bounds(width, height, target_bounds, spot.source_offset, 1.0)
        }
    }
}

fn dust_spot_dependency_rect(width: u32, height: u32, spot: &DustSpot) -> DustPixelRect {
    let prepared = prepare_spots(width, height, std::slice::from_ref(spot));
    let Some(spot) = prepared.first() else {
        return DustPixelRect {
            x: 0,
            y: 0,
            width: 0,
            height: 0,
        };
    };
    let target_bounds = prepared_spot_bounds(width, height, spot);
    prepared_spot_dependency_rect(width, height, target_bounds, spot)
}

fn dust_render_working_rect(
    width: u32,
    height: u32,
    prepared: &[PreparedSpot],
    target_bounds: &[DustPixelRect],
    requested: DustPixelRect,
) -> DustPixelRect {
    let mut working = requested;
    if working.is_empty() {
        return working;
    }
    loop {
        let before = working;
        for (index, spot) in prepared.iter().enumerate() {
            let target = target_bounds[index];
            if target.is_empty() || !target.intersects(working) {
                continue;
            }
            working = working.union(target);
            let dependency = prepared_spot_dependency_rect(width, height, target, spot);
            if dependency.is_empty() {
                continue;
            }
            let reads_previous_spot = target_bounds[..index]
                .iter()
                .any(|previous| !previous.is_empty() && previous.intersects(dependency));
            if reads_previous_spot {
                working = working.union(dependency);
            }
        }
        if working == before {
            break;
        }
    }
    working
}

/// Render a dirty rectangle from the clean source. Dependencies on earlier
/// spots may temporarily widen the working patch, but the returned patch is
/// cropped back to the requested rectangle and the full proxy is never cloned.
pub(crate) fn render_dust_patch_from_source(
    clean: &impl DustImageSource,
    spots: &[DustSpot],
    rect: DustPixelRect,
) -> (ImageBuffer<Rgb<f32>, Vec<f32>>, DustPixelRect) {
    let width = clean.dust_width();
    let height = clean.dust_height();
    let clipped = clip_rect(width, height, rect);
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
    let prepared = prepare_spots(width, height, spots);
    let target_bounds: Vec<DustPixelRect> = prepared
        .iter()
        .map(|spot| prepared_spot_bounds(width, height, spot))
        .collect();
    let working = dust_render_working_rect(width, height, &prepared, &target_bounds, clipped);
    let mut patch = ImageBuffer::<Rgb<f32>, Vec<f32>>::new(working.width, working.height);
    for y in 0..working.height {
        for x in 0..working.width {
            *patch.get_pixel_mut(x, y) = Rgb(clean.dust_pixel(working.x + x, working.y + y));
        }
    }
    for (spot, bounds) in prepared.iter().zip(target_bounds.iter()) {
        if bounds.is_empty() || !bounds.intersects(working) {
            continue;
        }
        match spot.mode {
            DustSpotMode::Clone => apply_clone_spot(&mut patch, clean, [0, 0], working, spot),
            DustSpotMode::Heal => apply_heal_spot(&mut patch, clean, [0, 0], working, spot),
        }
    }
    if working == clipped {
        return (patch, clipped);
    }
    let mut rendered = ImageBuffer::<Rgb<f32>, Vec<f32>>::new(clipped.width, clipped.height);
    for y in 0..clipped.height {
        for x in 0..clipped.width {
            *rendered.get_pixel_mut(x, y) =
                *patch.get_pixel(clipped.x + x - working.x, clipped.y + y - working.y);
        }
    }
    (rendered, clipped)
}

pub fn render_dust_patch(
    clean: &ImageBuffer<Rgb<f32>, Vec<f32>>,
    spots: &[DustSpot],
    rect: DustPixelRect,
) -> (ImageBuffer<Rgb<f32>, Vec<f32>>, DustPixelRect) {
    render_dust_patch_from_source(clean, spots, rect)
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
    let width = image.width();
    let height = image.height();
    let mut applied = DustPixelRect {
        x: 0,
        y: 0,
        width: 0,
        height: 0,
    };
    let prepared = prepare_spots(width, height, spots);
    for spot in &prepared {
        let bounds = prepared_spot_bounds(width, height, spot);
        if bounds.is_empty() {
            continue;
        }
        let mut patch = ImageBuffer::<Rgb<f32>, Vec<f32>>::new(bounds.width, bounds.height);
        for y in 0..bounds.height {
            for x in 0..bounds.width {
                *patch.get_pixel_mut(x, y) = *image.get_pixel(bounds.x + x, bounds.y + y);
            }
        }
        {
            let clean: &ImageBuffer<Rgb<f32>, Vec<f32>> = &*image;
            match spot.mode {
                DustSpotMode::Clone => apply_clone_spot(&mut patch, clean, [0, 0], bounds, spot),
                DustSpotMode::Heal => apply_heal_spot(&mut patch, clean, [0, 0], bounds, spot),
            }
        }
        copy_patch_into_target(image, &patch, bounds);
        applied = applied.union(bounds);
    }
    applied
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
    let mut applied = DustPixelRect {
        x: 0,
        y: 0,
        width: 0,
        height: 0,
    };
    let prepared = prepare_spots(width, height, spots);
    for spot in &prepared {
        let bounds = prepared_spot_bounds(width, height, spot);
        if bounds.is_empty() {
            continue;
        }
        let mut patch = ImageBuffer::<Rgb<f32>, Vec<f32>>::new(bounds.width, bounds.height);
        for y in 0..bounds.height {
            for x in 0..bounds.width {
                let pixel = image.get_pixel(bounds.x + x, bounds.y + y).0;
                *patch.get_pixel_mut(x, y) = Rgb([
                    pixel[0] as f32 / 65535.0,
                    pixel[1] as f32 / 65535.0,
                    pixel[2] as f32 / 65535.0,
                ]);
            }
        }
        {
            let clean: &ImageBuffer<Rgb<u16>, Vec<u16>> = &*image;
            match spot.mode {
                DustSpotMode::Clone => apply_clone_spot(&mut patch, clean, [0, 0], bounds, spot),
                DustSpotMode::Heal => apply_heal_spot(&mut patch, clean, [0, 0], bounds, spot),
            }
        }
        for y in 0..bounds.height {
            for x in 0..bounds.width {
                let pixel = patch.get_pixel(x, y).0;
                *image.get_pixel_mut(bounds.x + x, bounds.y + y) = Rgb([
                    (pixel[0].clamp(0.0, 1.0) * 65535.0).round() as u16,
                    (pixel[1].clamp(0.0, 1.0) * 65535.0).round() as u16,
                    (pixel[2].clamp(0.0, 1.0) * 65535.0).round() as u16,
                ]);
            }
        }
        applied = applied.union(bounds);
    }
    applied
}

#[derive(Clone, Copy)]
struct DustPatchStatistics {
    luma: f32,
    chroma: [f32; 2],
    variance: f32,
    gradient: f32,
    gradient_p90: f32,
    gradient_max: f32,
    luma_p10: f32,
    luma_p90: f32,
}

#[derive(Default)]
struct DustSampleAccumulator {
    luma: Vec<f32>,
    chroma_red: Vec<f32>,
    chroma_blue: Vec<f32>,
    gradients: Vec<f32>,
    gradient_sum: f64,
    count: u64,
}

impl DustSampleAccumulator {
    fn push<S: DustImageSource + ?Sized>(&mut self, image: &S, x: u32, y: u32) {
        let width = image.dust_width().max(1);
        let height = image.dust_height().max(1);
        let pixel = image.dust_pixel(x, y);
        let value = luma(pixel);
        self.luma.push(value);
        self.chroma_red.push(pixel[0] - value);
        self.chroma_blue.push(pixel[2] - value);
        let left = luma(image.dust_pixel(x.saturating_sub(1), y));
        let right = luma(image.dust_pixel((x + 1).min(width - 1), y));
        let up = luma(image.dust_pixel(x, y.saturating_sub(1)));
        let down = luma(image.dust_pixel(x, (y + 1).min(height - 1)));
        let gradient = ((right - left).abs() + (down - up).abs()) * 0.5;
        self.gradients.push(gradient);
        self.gradient_sum += gradient as f64;
        self.count += 1;
    }

    fn finish(mut self) -> Option<DustPatchStatistics> {
        if self.count == 0 {
            return None;
        }
        self.luma.sort_unstable_by(f32::total_cmp);
        self.chroma_red.sort_unstable_by(f32::total_cmp);
        self.chroma_blue.sort_unstable_by(f32::total_cmp);
        self.gradients.sort_unstable_by(f32::total_cmp);
        let middle = self.luma.len() / 2;
        let luma = self.luma[middle];
        let chroma_red = self.chroma_red[middle];
        let chroma_blue = self.chroma_blue[middle];
        let percentile = |values: &[f32], fraction: f32| -> f32 {
            let index = ((values.len().saturating_sub(1)) as f32 * fraction)
                .round()
                .clamp(0.0, values.len().saturating_sub(1) as f32) as usize;
            values[index]
        };
        let variance = self
            .luma
            .iter()
            .map(|value| {
                let delta = value - luma;
                delta * delta
            })
            .sum::<f32>()
            / self.count.max(1) as f32;
        Some(DustPatchStatistics {
            luma,
            chroma: [chroma_red, chroma_blue],
            variance,
            gradient: (self.gradient_sum / self.count.max(1) as f64) as f32,
            gradient_p90: percentile(&self.gradients, 0.90),
            gradient_max: *self.gradients.last().unwrap_or(&0.0),
            luma_p10: percentile(&self.luma, 0.10),
            luma_p90: percentile(&self.luma, 0.90),
        })
    }
}

fn accumulate_patch_disc<S: DustImageSource + ?Sized>(
    accumulator: &mut DustSampleAccumulator,
    image: &S,
    center_x: f32,
    center_y: f32,
    radius: f32,
) -> bool {
    let width = image.dust_width() as f32;
    let height = image.dust_height() as f32;
    let radius = radius.max(2.0);
    if center_x - radius < 0.0
        || center_y - radius < 0.0
        || center_x + radius >= width
        || center_y + radius >= height
    {
        return false;
    }
    let step = ((radius / 4.0) as i64).max(1);
    let minimum_x = (center_x - radius).floor() as i64;
    let maximum_x = (center_x + radius).ceil() as i64;
    let minimum_y = (center_y - radius).floor() as i64;
    let maximum_y = (center_y + radius).ceil() as i64;
    for y in (minimum_y..=maximum_y).step_by(step as usize) {
        for x in (minimum_x..=maximum_x).step_by(step as usize) {
            let dx = x as f32 + 0.5 - center_x;
            let dy = y as f32 + 0.5 - center_y;
            if dx * dx + dy * dy > radius * radius {
                continue;
            }
            accumulator.push(image, x as u32, y as u32);
        }
    }
    true
}

fn sample_path_positions(
    points: &[[f32; 2]],
    count: usize,
    width: u32,
    height: u32,
) -> Vec<[f32; 2]> {
    if points.len() <= 1 || count <= 1 {
        return vec![points[0]];
    }
    let mut lengths = Vec::with_capacity(points.len() - 1);
    let mut total = 0.0f32;
    for pair in points.windows(2) {
        let length = ((pair[1][0] - pair[0][0]) * width as f32)
            .hypot((pair[1][1] - pair[0][1]) * height as f32);
        lengths.push(length);
        total += length;
    }
    if total <= 1.0e-6 {
        return vec![points[0]];
    }
    let mut samples = Vec::with_capacity(count);
    for index in 0..count {
        let target = total * index as f32 / (count - 1) as f32;
        let mut travelled = 0.0f32;
        let mut sample = points[points.len() - 1];
        for (segment, pair) in points.windows(2).enumerate() {
            let length = lengths[segment];
            if travelled + length >= target || segment + 1 == lengths.len() {
                let t = if length <= 1.0e-6 {
                    0.0
                } else {
                    ((target - travelled) / length).clamp(0.0, 1.0)
                };
                sample = [
                    pair[0][0] + (pair[1][0] - pair[0][0]) * t,
                    pair[0][1] + (pair[1][1] - pair[0][1]) * t,
                ];
                break;
            }
            travelled += length;
        }
        samples.push(sample);
    }
    samples
}

fn candidate_patch_statistics<S: DustImageSource + ?Sized>(
    image: &S,
    points: &[[f32; 2]],
    radius_pixels: f32,
) -> Option<DustPatchStatistics> {
    let width = image.dust_width();
    let height = image.dust_height();
    let samples = if points.len() <= 1 {
        vec![points[0]]
    } else {
        sample_path_positions(points, 5, width, height)
    };
    let mut accumulator = DustSampleAccumulator::default();
    for point in samples {
        if !accumulate_patch_disc(
            &mut accumulator,
            image,
            point[0] * width as f32,
            point[1] * height as f32,
            radius_pixels,
        ) {
            return None;
        }
    }
    accumulator.finish()
}

fn ring_patch_statistics<S: DustImageSource + ?Sized>(
    image: &S,
    points: &[[f32; 2]],
    inner_radius: f32,
    outer_radius: f32,
) -> Option<DustPatchStatistics> {
    let width = image.dust_width().max(1);
    let height = image.dust_height().max(1);
    let mut minimum_x = f32::INFINITY;
    let mut minimum_y = f32::INFINITY;
    let mut maximum_x = f32::NEG_INFINITY;
    let mut maximum_y = f32::NEG_INFINITY;
    for point in points {
        let x = point[0] * width as f32;
        let y = point[1] * height as f32;
        minimum_x = minimum_x.min(x - outer_radius);
        minimum_y = minimum_y.min(y - outer_radius);
        maximum_x = maximum_x.max(x + outer_radius);
        maximum_y = maximum_y.max(y + outer_radius);
    }
    if !minimum_x.is_finite() {
        return None;
    }
    let minimum_x = minimum_x.floor().clamp(0.0, width as f32 - 1.0) as i64;
    let minimum_y = minimum_y.floor().clamp(0.0, height as f32 - 1.0) as i64;
    let maximum_x = maximum_x.ceil().clamp(0.0, width as f32 - 1.0) as i64;
    let maximum_y = maximum_y.ceil().clamp(0.0, height as f32 - 1.0) as i64;
    let collect = |step: i64| {
        let mut accumulator = DustSampleAccumulator::default();
        for y in (minimum_y..=maximum_y).step_by(step.max(1) as usize) {
            for x in (minimum_x..=maximum_x).step_by(step.max(1) as usize) {
                let distance = polyline_distance_pixels(
                    x as f32 + 0.5,
                    y as f32 + 0.5,
                    points,
                    width,
                    height,
                    outer_radius,
                );
                if distance >= inner_radius && distance <= outer_radius {
                    accumulator.push(image, x as u32, y as u32);
                }
            }
        }
        accumulator
    };
    let step = ((outer_radius / 4.0) as i64).max(1);
    let mut accumulator = collect(step);
    if accumulator.count < 32 && step > 1 {
        accumulator = collect(1);
    }
    accumulator.finish()
}

fn path_is_clear_of_source(
    original: &[[f32; 2]],
    shifted: &[[f32; 2]],
    width: u32,
    height: u32,
    separation: f32,
) -> bool {
    for pair in shifted.windows(2) {
        let midpoint = [
            (pair[0][0] + pair[1][0]) * 0.5,
            (pair[0][1] + pair[1][1]) * 0.5,
        ];
        for point in [pair[0], midpoint, pair[1]] {
            let distance = polyline_distance_pixels(
                point[0] * width as f32,
                point[1] * height as f32,
                original,
                width,
                height,
                separation,
            );
            if distance < separation {
                return false;
            }
        }
    }
    if shifted.len() == 1 && !original.is_empty() {
        let distance = polyline_distance_pixels(
            shifted[0][0] * width as f32,
            shifted[0][1] * height as f32,
            original,
            width,
            height,
            separation,
        );
        if distance < separation {
            return false;
        }
    }
    true
}

/// Search a nearby clean patch with the same low-frequency level and grain as
/// the clean ring around the defect. The returned offset is `source_uv -
/// target_uv`.
pub fn suggest_dust_source<S: DustImageSource + ?Sized>(image: &S, spot: &DustSpot) -> [f32; 2] {
    if image.dust_width() < 4 || image.dust_height() < 4 || spot.points.is_empty() {
        return [0.0, 0.0];
    }
    let width = image.dust_width();
    let height = image.dust_height();
    let short_edge = width.min(height).max(1) as f32;
    let points: Vec<[f32; 2]> = if spot.kind == DustSpotKind::Spot {
        vec![spot.points[0]]
    } else {
        spot.points.clone()
    };
    let radius_pixels = (spot.radius.max(0.001) * short_edge).max(1.0);
    let feather_pixels = spot.feather.clamp(0.0, 1.0) * radius_pixels;
    let inner_radius = radius_pixels + feather_pixels.max(0.5);
    let outer_radius = inner_radius * 2.0 + 2.0;
    // The target statistics deliberately ignore the pixels inside the dust
    // mask. Measuring the defect itself would teach the matcher to clone more
    // dirt or the bright foreign object sitting next to it.
    let Some(target) = ring_patch_statistics(image, &points, inner_radius, outer_radius) else {
        return [0.0, 0.0];
    };
    let center = points.iter().fold([0.0, 0.0], |sum, point| {
        [sum[0] + point[0], sum[1] + point[1]]
    });
    let center = [
        center[0] / points.len().max(1) as f32,
        center[1] / points.len().max(1) as f32,
    ];
    let path_extent_pixels = points
        .iter()
        .map(|point| {
            ((point[0] - center[0]) * width as f32).hypot((point[1] - center[1]) * height as f32)
        })
        .fold(0.0f32, f32::max);
    let minimum_distance = (radius_pixels * 2.1)
        .max(inner_radius + radius_pixels)
        .max(path_extent_pixels * 0.5)
        .max(6.0);
    let maximum_distance = minimum_distance * 4.0;
    let distances = [
        minimum_distance,
        minimum_distance * 1.4,
        minimum_distance * 2.0,
        maximum_distance,
    ];
    let target_gradient = target.gradient.max(0.0015);
    let target_variance = target.variance.max(1.0e-5);
    let bright_limit = target.luma + (0.11 + target.luma * 0.35).max(0.17);
    let mut best = [0.0, 0.0];
    let mut best_score = f32::INFINITY;
    for distance in distances {
        for direction in 0..24 {
            let angle = direction as f32 * std::f32::consts::TAU / 24.0;
            let offset_pixels = [angle.cos() * distance, angle.sin() * distance];
            let offset = [
                offset_pixels[0] / width as f32,
                offset_pixels[1] / height as f32,
            ];
            let shifted: Vec<[f32; 2]> = points
                .iter()
                .map(|point| [point[0] + offset[0], point[1] + offset[1]])
                .collect();
            let inside_source_discs = shifted.iter().all(|point| {
                let x = point[0] * width as f32;
                let y = point[1] * height as f32;
                x - radius_pixels >= 0.0
                    && y - radius_pixels >= 0.0
                    && x + radius_pixels < width as f32
                    && y + radius_pixels < height as f32
            });
            if !inside_source_discs {
                continue;
            }
            if !path_is_clear_of_source(
                &points,
                &shifted,
                width,
                height,
                inner_radius + radius_pixels,
            ) {
                continue;
            }
            let Some(stats) = candidate_patch_statistics(image, &shifted, radius_pixels) else {
                continue;
            };
            let luma_delta = (stats.luma - target.luma).abs();
            let chroma_delta = (stats.chroma[0] - target.chroma[0]).abs()
                + (stats.chroma[1] - target.chroma[1]).abs();
            let variance_delta =
                ((stats.variance - target_variance).abs() / (target_variance + 1.0e-4)).min(4.0);
            let strong_edge = stats.gradient > (target_gradient * 2.5 + 0.008).max(0.03)
                && stats.luma > target.luma + 0.035;
            let bright_foreign_object = stats.luma > bright_limit
                && (stats.gradient > target_gradient * 1.25 + 0.0015 || stats.luma > 0.86);
            let percentile_edge = stats.gradient_p90 > target.gradient_p90 * 2.2 + 0.006
                || stats.gradient_max > target.gradient_max + 0.12;
            let brightness_outlier =
                stats.luma_p90 > target.luma_p90 + 0.18 || stats.luma_p10 < target.luma_p10 - 0.18;
            if strong_edge || bright_foreign_object || percentile_edge || brightness_outlier {
                continue;
            }
            // Prefer a patch that matches the clean surround and is itself as
            // flat as possible. The gradient term is a direct rejection of
            // cloning another scratch, grain peak or specular edge.
            let score = luma_delta * 6.0
                + chroma_delta * 2.5
                + variance_delta * 0.25
                + stats.gradient * 2.0
                + distance * 1.0e-4;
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

    fn disjoint_spots_only_repair_the_requested_dirty_rect(mode: DustSpotMode) {
        let clean = textured_image(260, 180);
        let width = clean.width();
        let height = clean.height();
        let make_spot = |id: &str, x: f32, y: f32| {
            let mut value = spot(vec![[x, y]], 0.028);
            value.id = id.to_string();
            value.mode = mode;
            value.feather = 0.35;
            value
        };
        let left = make_spot("left", 0.10, 0.16);
        let mut center = make_spot("center", 0.50, 0.50);
        center.kind = DustSpotKind::Stroke;
        center.points = vec![[0.42, 0.47], [0.50, 0.50], [0.58, 0.53]];
        center.radius = 0.018;
        center.source_offset = [0.0, 0.12];
        let right = make_spot("right", 0.86, 0.82);
        let spots = [left.clone(), center.clone(), right.clone()];

        let dirty = dust_spot_affected_rect(width, height, &center);
        assert!(!dirty.intersects(dust_spot_affected_rect(width, height, &left)));
        assert!(!dirty.intersects(dust_spot_affected_rect(width, height, &right)));

        let mut full = clean.clone();
        apply_dust_spots_f32(&mut full, &spots);
        let (patch, rect) = render_dust_patch(&clean, &spots, dirty);
        assert_eq!(rect, dirty);
        let mut incremental = clean.clone();
        let applied = apply_dust_spots_f32_region(&mut incremental, &clean, &spots, dirty);
        assert_eq!(applied, dirty);

        for y in rect.y..rect.y + rect.height {
            for x in rect.x..rect.x + rect.width {
                assert_eq!(
                    incremental.get_pixel(x, y),
                    full.get_pixel(x, y),
                    "{mode:?} dirty region differed from the full repair at ({x}, {y})"
                );
                assert_eq!(
                    patch.get_pixel(x - rect.x, y - rect.y),
                    full.get_pixel(x, y),
                    "{mode:?} patch differed from the full repair at ({x}, {y})"
                );
            }
        }
        // Disjoint spots used to clamp their negative local coordinates to
        // zero, silently repainting this dirty patch's top and left edges.
        for x in rect.x..rect.x + rect.width {
            assert_eq!(
                incremental.get_pixel(x, rect.y),
                full.get_pixel(x, rect.y),
                "{mode:?} polluted the top edge at x={x}"
            );
        }
        for y in rect.y..rect.y + rect.height {
            assert_eq!(
                incremental.get_pixel(rect.x, y),
                full.get_pixel(rect.x, y),
                "{mode:?} polluted the left edge at y={y}"
            );
        }
    }

    #[test]
    fn disjoint_heal_spots_only_touch_the_requested_dirty_rect() {
        disjoint_spots_only_repair_the_requested_dirty_rect(DustSpotMode::Heal);
    }

    #[test]
    fn disjoint_clone_spots_only_touch_the_requested_dirty_rect() {
        disjoint_spots_only_repair_the_requested_dirty_rect(DustSpotMode::Clone);
    }

    #[test]
    fn phase4a_six_k_incremental_dust_strokes_stay_compact_and_match_full_apply() {
        let width = 6000u32;
        let height = 4000u32;
        let mut clean = ImageBuffer::from_pixel(width, height, Rgb([0.32f32, 0.30, 0.27]));
        let mut spots = Vec::with_capacity(20);
        for index in 0..20u32 {
            let column = index % 5;
            let row = index / 5;
            let x = 0.10 + column as f32 * 0.20;
            let y = 0.14 + row as f32 * 0.24;
            let center_x = (x * width as f32).round() as u32;
            let center_y = (y * height as f32).round() as u32;
            for offset_y in -18i32..=18 {
                for offset_x in -18i32..=18 {
                    let px = (center_x as i32 + offset_x).clamp(0, width as i32 - 1) as u32;
                    let py = (center_y as i32 + offset_y).clamp(0, height as i32 - 1) as u32;
                    let ripple = ((offset_x * 7 + offset_y * 11) & 31) as f32 / 992.0;
                    clean.put_pixel(px, py, Rgb([0.62 + ripple, 0.54 + ripple, 0.46 + ripple]));
                }
            }
            spots.push(DustSpot {
                id: format!("six-k-spot-{index}"),
                kind: DustSpotKind::Spot,
                mode: DustSpotMode::Clone,
                source: DustSpotSource::Manual,
                points: vec![[x, y]],
                radius: 12.0 / height as f32,
                feather: 0.35,
                opacity: 1.0,
                source_offset: [0.008, 0.006],
                enabled: true,
            });
        }

        let dirty = dust_spots_dirty_rects(width, height, &[], &spots);
        assert_eq!(
            dirty.len(),
            20,
            "widely scattered spots must stay separate instead of forming one frame-sized rect"
        );
        for rect in &dirty {
            let area = rect.width as u64 * rect.height as u64;
            assert!(
                rect.width < 200 && rect.height < 200 && area < 80_000,
                "dirty cluster is not compact: {rect:?}"
            );
        }

        let mut incremental = clean.clone();
        let mut applied_spots: Vec<DustSpot> = Vec::with_capacity(20);
        let mut timings = [0.0f64; 20];
        let mut areas = [0u64; 20];
        for (index, spot) in spots.iter().enumerate() {
            applied_spots.push(spot.clone());
            let started = std::time::Instant::now();
            let dirty =
                dust_spots_dirty_rects(width, height, &applied_spots[..index], &applied_spots);
            assert_eq!(
                dirty.len(),
                1,
                "each incremental stroke must touch exactly its own cluster"
            );
            let (patch, rect) = render_dust_patch(&clean, &applied_spots, dirty[0]);
            assert_eq!(rect, dirty[0]);
            copy_patch_into_target(&mut incremental, &patch, rect);
            timings[index] = started.elapsed().as_secs_f64() * 1000.0;
            areas[index] = rect.width as u64 * rect.height as u64;
        }

        let mut full = clean;
        let full_rect = apply_dust_spots_f32(&mut full, &spots);
        assert!(!full_rect.is_empty());
        assert!(
            incremental.as_raw() == full.as_raw(),
            "20 incremental cluster repairs must match one full application pixel-for-pixel"
        );

        let first_average = timings[..5].iter().sum::<f64>() / 5.0;
        let last_average = timings[15..].iter().sum::<f64>() / 5.0;
        eprintln!(
            "[Phase 4A incremental 6K] stroke_1={:.3}ms area={} stroke_5={:.3}ms area={} stroke_10={:.3}ms area={} stroke_20={:.3}ms area={} first_avg={:.3}ms last_avg={:.3}ms clusters={}",
            timings[0],
            areas[0],
            timings[4],
            areas[4],
            timings[9],
            areas[9],
            timings[19],
            areas[19],
            first_average,
            last_average,
            dirty.len(),
        );
        assert!(
            areas[19] <= areas[0].saturating_mul(2).saturating_add(64),
            "the 20th patch area grew with history: first={} last={}",
            areas[0],
            areas[19]
        );
        assert!(
            last_average <= first_average * 3.0 + 5.0,
            "per-stroke cost grew with history: first_avg={first_average:.3}ms last_avg={last_average:.3}ms"
        );
        let limit_ms = if cfg!(debug_assertions) { 1000.0 } else { 50.0 };
        assert!(
            timings[19] < limit_ms,
            "the 20th 6K stroke took {:.3} ms (limit {limit_ms} ms)",
            timings[19]
        );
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
    fn dust_log_round_trips_slightly_negative_prophoto_values() {
        for value in [
            -0.05f32, -0.01, -1.0e-4, -1.0e-7, 0.0, 1.0e-7, 1.0e-4, 0.01, 0.05, 0.5, 2.0,
        ] {
            let encoded = dust_log(value);
            assert!(encoded.is_finite(), "log({value}) is not finite");
            let decoded = dust_exp(encoded);
            assert!(decoded.is_finite(), "exp(log({value})) is not finite");
            assert!(
                (decoded - value).abs() <= 2.0e-4 * value.abs().max(1.0),
                "round trip drifted: {value} -> {encoded} -> {decoded}"
            );
        }
        let slope = (dust_log(1.0e-4) - dust_log(-1.0e-4)) / 2.0e-4;
        assert!(
            slope.abs() < 120.0,
            "the old 1e-5 signed log produced a 1e5 zero crossing slope: {slope}"
        );
        assert!(dust_log(0.0).abs() < 1.0e-6);
    }

    #[test]
    fn source_search_prefers_the_clean_wall_over_a_bright_foreign_blotch() {
        let width = 240;
        let height = 160;
        let mut image = textured_image(width, height);
        let dust_center = [80.0f32, 80.0f32];
        let white_center = [96.0f32, 80.0f32];
        for y in 60..101 {
            for x in 60..101 {
                let dx = (x as f32 - dust_center[0]) / 6.0;
                let dy = (y as f32 - dust_center[1]) / 6.0;
                let falloff = (-(dx * dx + dy * dy) * 0.5).exp();
                let pixel = image.get_pixel_mut(x, y);
                for channel in &mut pixel.0 {
                    *channel *= 1.0 - 0.55 * falloff;
                }
            }
        }
        for y in 68..93 {
            for x in 84..109 {
                let dx = (x as f32 - white_center[0]) / 9.0;
                let dy = (y as f32 - white_center[1]) / 9.0;
                if dx * dx + dy * dy <= 1.0 {
                    image.put_pixel(x, y, Rgb([0.96, 0.95, 0.92]));
                }
            }
        }
        let spot = spot(
            vec![[
                dust_center[0] / width as f32,
                dust_center[1] / height as f32,
            ]],
            6.0 / height as f32,
        );
        let offset = suggest_dust_source(&image, &spot);
        assert!(
            offset[0].abs() + offset[1].abs() > 1.0e-5,
            "the search returned the dirty target itself"
        );
        let source = [
            (dust_center[0] + offset[0] * width as f32),
            (dust_center[1] + offset[1] * height as f32),
        ];
        let white_distance = (source[0] - white_center[0]).hypot(source[1] - white_center[1]);
        assert!(
            white_distance > 12.0,
            "source matched the bright foreign blotch instead of clean background: {source:?}"
        );
        let source_luma = luma(image.get_pixel(source[0] as u32, source[1] as u32).0);
        assert!(
            source_luma < 0.5,
            "source point is still on the white blotch: luma={source_luma}"
        );
    }

    #[test]
    fn source_search_rejects_a_high_contrast_building_next_to_sky() {
        let width = 260u32;
        let height = 170u32;
        let boundary = 150u32;
        let image = ImageBuffer::from_fn(width, height, |x, y| {
            if x < boundary {
                let sky = 0.50 + x as f32 / width as f32 * 0.08 + y as f32 / height as f32 * 0.04;
                Rgb([sky * 1.02, sky, sky * 0.96])
            } else if x < boundary + 3 {
                Rgb([0.92, 0.91, 0.88])
            } else {
                Rgb([0.035, 0.045, 0.055])
            }
        });
        let mut dirty = image.clone();
        let center = [boundary as f32 - 7.0, 86.0];
        for y in 78..95 {
            for x in 136..151 {
                let distance = (x as f32 + 0.5 - center[0]).hypot(y as f32 + 0.5 - center[1]);
                let pixel = dirty.get_pixel_mut(x, y);
                for channel in 0..3 {
                    pixel[channel] += 0.9 * (-(distance * distance) / 4.0).exp();
                }
            }
        }
        let spot = spot(
            vec![[center[0] / width as f32, center[1] / height as f32]],
            4.0 / height as f32,
        );
        let offset = suggest_dust_source(&dirty, &spot);
        let source_x = (center[0] + offset[0] * width as f32).round() as u32;
        let source_y = (center[1] + offset[1] * height as f32).round() as u32;
        assert!(
            source_x < boundary,
            "source search sampled the building edge instead of sky: offset={offset:?}, source=({source_x}, {source_y})"
        );
        assert!(
            luma(dirty.get_pixel(source_x, source_y).0) > 0.38,
            "source search selected a dark roof pixel: offset={offset:?}"
        );
    }

    #[test]
    fn source_search_keeps_a_long_stroke_offset_clear_of_its_own_path() {
        let width = 480;
        let height = 240;
        let image = textured_image(width, height);
        let stroke = DustSpot {
            kind: DustSpotKind::Stroke,
            points: vec![[0.18, 0.48], [0.30, 0.52], [0.46, 0.49], [0.62, 0.53]],
            radius: 5.0 / 240.0,
            feather: 0.6,
            source_offset: [0.0, 0.0],
            ..spot(vec![[0.4, 0.5]], 5.0 / 240.0)
        };
        let offset = suggest_dust_source(&image, &stroke);
        let inner = stroke.radius * 240.0 * (1.0 + stroke.feather);
        let separation = inner + stroke.radius * 240.0;
        for point in &stroke.points {
            let shifted = [point[0] + offset[0], point[1] + offset[1]];
            let distance = polyline_distance_pixels(
                shifted[0] * width as f32,
                shifted[1] * height as f32,
                &stroke.points,
                width,
                height,
                separation,
            );
            assert!(
                distance >= separation - 1.0e-4,
                "shifted stroke overlaps its own dirty path: {offset:?} at {shifted:?}"
            );
        }
    }

    fn heal_spot_without_source(points: Vec<[f32; 2]>, radius: f32) -> DustSpot {
        DustSpot {
            id: "content-aware-test".to_string(),
            kind: if points.len() > 1 {
                DustSpotKind::Stroke
            } else {
                DustSpotKind::Spot
            },
            mode: DustSpotMode::Heal,
            source: DustSpotSource::Auto,
            points,
            radius,
            feather: 0.6,
            opacity: 1.0,
            source_offset: [0.0, 0.0],
            enabled: true,
        }
    }

    fn local_luma_variance(
        image: &ImageBuffer<Rgb<f32>, Vec<f32>>,
        center_x: f32,
        center_y: f32,
        inner: f32,
        outer: f32,
    ) -> f32 {
        let mut sum = 0.0;
        let mut sum_squared = 0.0;
        let mut count = 0.0;
        let width = image.width();
        let height = image.height();
        for y in 0..height {
            for x in 0..width {
                let distance = (x as f32 + 0.5 - center_x).hypot(y as f32 + 0.5 - center_y);
                if distance < inner || distance > outer {
                    continue;
                }
                let value = luma(image.get_pixel(x, y).0);
                sum += value;
                sum_squared += value * value;
                count += 1.0;
            }
        }
        if count <= 0.0 {
            return 0.0;
        }
        (sum_squared / count - (sum / count).powi(2)).max(0.0)
    }

    #[test]
    fn content_aware_heal_rejects_a_nearby_building_edge() {
        let width = 180u32;
        let height = 140u32;
        let boundary = 90u32;
        let clean = ImageBuffer::from_fn(width, height, |x, y| {
            if x < boundary {
                let sky = 0.56 + y as f32 / height as f32 * 0.09 + x as f32 * 0.0007;
                Rgb([sky * 1.015, sky * 0.995, sky * 0.97])
            } else if x < boundary + 3 {
                Rgb([0.94, 0.93, 0.89])
            } else {
                let roof = if (x / 7 + y / 9) % 3 == 0 { 0.03 } else { 0.11 };
                Rgb([roof * 0.9, roof, roof * 1.08])
            }
        });
        let center = [82.0f32, 70.0f32];
        let radius_pixels = 3.2;
        let mut dirty = clean.clone();
        for y in 60..80 {
            for x in 72..92 {
                let dx = (x as f32 + 0.5 - center[0]) / 1.2;
                let dy = (y as f32 + 0.5 - center[1]) / 1.2;
                let falloff = (-(dx * dx + dy * dy) * 0.5).exp();
                let pixel = dirty.get_pixel_mut(x, y);
                for channel in 0..3 {
                    pixel[channel] += 1.05 * falloff;
                }
            }
        }
        let spot = heal_spot_without_source(
            vec![[center[0] / width as f32, center[1] / height as f32]],
            radius_pixels / height as f32,
        );
        let mut healed = dirty.clone();
        assert!(!apply_dust_spots_f32(&mut healed, &[spot]).is_empty());
        let outer = radius_pixels * 1.6;
        let mut maximum_error = 0.0f32;
        let mut maximum_location = (0u32, 0u32, 0usize);
        for y in 0..height {
            for x in 0..width {
                let distance = (x as f32 + 0.5 - center[0]).hypot(y as f32 + 0.5 - center[1]);
                if distance >= outer {
                    continue;
                }
                for channel in 0..3 {
                    let error =
                        (healed.get_pixel(x, y)[channel] - clean.get_pixel(x, y)[channel]).abs();
                    if error > maximum_error {
                        maximum_error = error;
                        maximum_location = (x, y, channel);
                    }
                }
            }
        }
        eprintln!("[dust metric] near-edge max error: {maximum_error:.6}");
        assert!(
            maximum_error < 0.03,
            "near-edge content-aware heal leaked the building: max error {maximum_error} at {maximum_location:?}, healed={:?}, clean={:?}",
            healed.get_pixel(maximum_location.0, maximum_location.1),
            clean.get_pixel(maximum_location.0, maximum_location.1)
        );
    }

    #[test]
    fn content_aware_heal_continues_a_scratch_across_a_sharp_edge() {
        let width = 180u32;
        let height = 140u32;
        let boundary = 90u32;
        let clean = ImageBuffer::from_fn(width, height, |x, y| {
            if x < boundary {
                let building = 0.10 + y as f32 / height as f32 * 0.035;
                Rgb([building * 0.9, building, building * 1.06])
            } else {
                let sky = 0.58 + x as f32 / width as f32 * 0.08 + y as f32 / height as f32 * 0.03;
                Rgb([sky * 1.02, sky, sky * 0.96])
            }
        });
        let mut dirty = clean.clone();
        let points = [[64.0f32, 61.0], [82.0, 68.0], [100.0, 75.0], [118.0, 78.0]];
        for pair in points.windows(2) {
            let steps = 30;
            for step in 0..=steps {
                let t = step as f32 / steps as f32;
                let x = pair[0][0] + (pair[1][0] - pair[0][0]) * t;
                let y = pair[0][1] + (pair[1][1] - pair[0][1]) * t;
                for oy in -2..=2 {
                    for ox in -2..=2 {
                        let px = (x.round() as i32 + ox).clamp(0, width as i32 - 1) as u32;
                        let py = (y.round() as i32 + oy).clamp(0, height as i32 - 1) as u32;
                        let falloff = (-(ox * ox + oy * oy) as f32 / 3.0).exp();
                        let pixel = dirty.get_pixel_mut(px, py);
                        for channel in 0..3 {
                            pixel[channel] += 1.2 * falloff;
                        }
                    }
                }
            }
        }
        let stroke = heal_spot_without_source(
            points
                .iter()
                .map(|point| [point[0] / width as f32, point[1] / height as f32])
                .collect(),
            2.4 / height as f32,
        );
        let mut healed = dirty;
        assert!(!apply_dust_spots_f32(&mut healed, &[stroke]).is_empty());
        let sample = |x: u32| luma(healed.get_pixel(x, 70).0);
        let left = sample(boundary - 3);
        let right = sample(boundary + 3);
        let crossing_gradient = sample(boundary + 1) - sample(boundary - 1);
        eprintln!(
            "[dust metric] scratch edge left={left:.6} right={right:.6} gradient={crossing_gradient:.6}"
        );
        assert!(
            left < 0.28 && right > 0.42 && crossing_gradient > 0.18,
            "the repaired edge lost its two-sided structure: left={left}, right={right}, gradient={crossing_gradient}"
        );
    }

    #[test]
    fn phase4a_colored_negative_keeps_chroma_bounded_with_edge_dust_outliers() {
        let width = 128u32;
        let height = 128u32;
        let clean = ImageBuffer::from_fn(width, height, |x, y| {
            let structure = 0.84 + 0.24 * x as f32 / width as f32 + 0.12 * y as f32 / height as f32;
            Rgb([0.20 * structure, 0.07 * structure, 0.018 * structure])
        });
        let mut dirty = clean.clone();
        let center = [64.0f32, 64.0f32];
        for y in 45..83u32 {
            for x in 45..83u32 {
                if (x as f32 + 0.5 - center[0]).hypot(y as f32 + 0.5 - center[1]) < 8.0 {
                    dirty.put_pixel(x, y, Rgb([0.62, 0.58, 0.54]));
                }
            }
        }
        // Two uncovered, strongly coloured dust pixels sit directly outside
        // the brush mask and touch its boundary.
        for (x, y) in [(80u32, 64u32), (64u32, 80u32)] {
            dirty.put_pixel(x, y, Rgb([1.6, 0.005, 0.02]));
        }
        let spot = heal_spot_without_source(
            vec![[center[0] / width as f32, center[1] / height as f32]],
            10.0 / height as f32,
        );
        let mut healed = dirty;
        apply_dust_spots_f32(&mut healed, &[spot]);

        let mut maximum_chroma_error = 0.0f32;
        let mut total_chroma_error = 0.0f32;
        let mut count = 0.0f32;
        for y in 0..height {
            for x in 0..width {
                let distance = (x as f32 + 0.5 - center[0]).hypot(y as f32 + 0.5 - center[1]);
                if distance >= 8.0 {
                    continue;
                }
                let clean_pixel = clean.get_pixel(x, y).0;
                let healed_pixel = healed.get_pixel(x, y).0;
                let clean_mean = (clean_pixel[0] + clean_pixel[1] + clean_pixel[2]) / 3.0;
                let healed_mean = (healed_pixel[0] + healed_pixel[1] + healed_pixel[2]) / 3.0;
                for channel in 0..3 {
                    let error = ((healed_pixel[channel] - healed_mean)
                        - (clean_pixel[channel] - clean_mean))
                        .abs();
                    maximum_chroma_error = maximum_chroma_error.max(error);
                    total_chroma_error += error;
                }
                count += 3.0;
            }
        }
        let mean_chroma_error = total_chroma_error / count.max(1.0);
        eprintln!(
            "[dust metric] colored-negative criminisi chroma max={maximum_chroma_error:.6} mean={mean_chroma_error:.6}"
        );
        assert!(
            maximum_chroma_error < 0.07,
            "edge dust introduced a coloured patch: max chroma error {maximum_chroma_error}"
        );
        assert!(
            mean_chroma_error < 0.035,
            "edge dust biased the repaired chroma: mean chroma error {mean_chroma_error}"
        );
    }

    #[test]
    fn content_aware_heal_preserves_film_grain_variance() {
        let width = 160u32;
        let height = 120u32;
        let clean = ImageBuffer::from_fn(width, height, |x, y| {
            let base = 0.42 + y as f32 / height as f32 * 0.14;
            let noise = ((x * 73 + y * 151) % 97) as f32 / 96.0 - 0.5;
            let value = base + noise * 0.075;
            Rgb([value * 1.02, value, value * 0.97])
        });
        let center = [80.0f32, 60.0f32];
        let clean_variance = local_luma_variance(&clean, center[0], center[1], 0.0, 5.0);
        let mut dirty = clean.clone();
        for y in 50..71 {
            for x in 70..91 {
                let dx = (x as f32 + 0.5 - center[0]) / 3.6;
                let dy = (y as f32 + 0.5 - center[1]) / 3.6;
                let falloff = (-(dx * dx + dy * dy) * 0.5).exp();
                let pixel = dirty.get_pixel_mut(x, y);
                for channel in &mut pixel.0 {
                    *channel *= 1.0 - 0.58 * falloff;
                }
            }
        }
        let spot = heal_spot_without_source(
            vec![[center[0] / width as f32, center[1] / height as f32]],
            4.2 / height as f32,
        );
        let mut healed = dirty;
        apply_dust_spots_f32(&mut healed, &[spot]);
        let repaired_variance = local_luma_variance(&healed, center[0], center[1], 0.0, 5.0);
        let ratio = repaired_variance / clean_variance.max(1.0e-9);
        eprintln!(
            "[dust metric] grain variance ratio={ratio:.6} repaired={repaired_variance:.8} clean={clean_variance:.8}"
        );
        assert!(
            (0.75..=1.4).contains(&ratio),
            "content-aware heal flattened grain: ratio={ratio}, repaired={repaired_variance}, clean={clean_variance}"
        );
    }

    #[test]
    fn content_aware_heal_does_not_clone_isolated_dust_specks() {
        let width = 170u32;
        let height = 120u32;
        let mut clean = textured_image(width, height);
        for y in 40..80 {
            for x in 60..100 {
                let pixel = clean.get_pixel_mut(x, y);
                for channel in &mut pixel.0 {
                    *channel = 0.34 + y as f32 / height as f32 * 0.03;
                }
            }
        }
        let mut dirty = clean.clone();
        for (center_x, center_y) in [(80.0f32, 60.0f32), (98.0, 58.0), (72.0, 43.0)] {
            for y in 30..80 {
                for x in 60..110 {
                    let distance = (x as f32 - center_x).hypot(y as f32 - center_y);
                    if distance > 4.0 {
                        continue;
                    }
                    let falloff = (-(distance * distance) / 6.0).exp();
                    let pixel = dirty.get_pixel_mut(x, y);
                    for channel in 0..3 {
                        pixel[channel] += 1.25 * falloff;
                    }
                }
            }
        }
        let spot = heal_spot_without_source(
            vec![[80.0 / width as f32, 60.0 / height as f32]],
            4.0 / height as f32,
        );
        let mut healed = dirty;
        apply_dust_spots_f32(&mut healed, &[spot]);
        let mut maximum = 0.0f32;
        for y in 55..65 {
            for x in 75..85 {
                maximum = maximum.max(luma(healed.get_pixel(x, y).0));
            }
        }
        assert!(
            maximum < 0.62,
            "content-aware heal copied a neighbouring dust speck: max={maximum}"
        );
    }

    #[test]
    fn overlapping_content_aware_heals_match_the_full_render() {
        let clean = textured_image(140, 100);
        let first = heal_spot_without_source(vec![[60.0 / 140.0, 48.0 / 100.0]], 5.0 / 100.0);
        let mut second = heal_spot_without_source(vec![[70.0 / 140.0, 54.0 / 100.0]], 5.5 / 100.0);
        second.id = "content-aware-test-two".to_string();
        let both = [first.clone(), second.clone()];
        let mut full = clean.clone();
        apply_dust_spots_f32(&mut full, &both);
        let mut incremental = clean.clone();
        let first_rect = apply_dust_spots_f32_region(
            &mut incremental,
            &clean,
            std::slice::from_ref(&first),
            dust_spot_affected_rect(clean.width(), clean.height(), &first),
        );
        let second_rect =
            dust_spot_affected_rect(clean.width(), clean.height(), &second).union(first_rect);
        let applied = apply_dust_spots_f32_region(&mut incremental, &clean, &both, second_rect);
        assert!(!applied.is_empty());
        assert_eq!(incremental, full);
        assert!(full
            .pixels()
            .all(|pixel| pixel.0.iter().all(|channel| channel.is_finite())));
    }

    #[test]
    fn content_aware_heal_stays_within_the_interactive_budget_on_4k() {
        let width = 3840u32;
        let height = 2160u32;
        let image = ImageBuffer::from_pixel(width, height, Rgb([0.36f32, 0.35, 0.32]));
        let single = heal_spot_without_source(
            vec![[1920.0 / width as f32, 1080.0 / height as f32]],
            12.0 / height as f32,
        );
        let single_rect = dust_spot_affected_rect(width, height, &single);
        let mut single_ms = f64::INFINITY;
        let mut single_patch = ImageBuffer::<Rgb<f32>, Vec<f32>>::new(0, 0);
        for _ in 0..3 {
            let started = std::time::Instant::now();
            let (patch, _) = render_dust_patch(&image, std::slice::from_ref(&single), single_rect);
            single_ms = single_ms.min(started.elapsed().as_secs_f64() * 1000.0);
            single_patch = patch;
        }

        let stroke = heal_spot_without_source(
            vec![
                [1600.0 / width as f32, 1050.0 / height as f32],
                [1800.0 / width as f32, 1070.0 / height as f32],
            ],
            12.0 / height as f32,
        );
        let stroke_rect = dust_spot_affected_rect(width, height, &stroke);
        let mut stroke_ms = f64::INFINITY;
        let mut stroke_patch = ImageBuffer::<Rgb<f32>, Vec<f32>>::new(0, 0);
        for _ in 0..3 {
            let started = std::time::Instant::now();
            let (patch, _) = render_dust_patch(&image, std::slice::from_ref(&stroke), stroke_rect);
            stroke_ms = stroke_ms.min(started.elapsed().as_secs_f64() * 1000.0);
            stroke_patch = patch;
        }

        let wide_stroke = heal_spot_without_source(
            vec![
                [1600.0 / width as f32, 1050.0 / height as f32],
                [1800.0 / width as f32, 1070.0 / height as f32],
            ],
            35.0 / height as f32,
        );
        let wide_rect = dust_spot_affected_rect(width, height, &wide_stroke);
        let mut wide_ms = f64::INFINITY;
        let mut wide_patch = ImageBuffer::<Rgb<f32>, Vec<f32>>::new(0, 0);
        for _ in 0..3 {
            let started = std::time::Instant::now();
            let (patch, _) =
                render_dust_patch(&image, std::slice::from_ref(&wide_stroke), wide_rect);
            wide_ms = wide_ms.min(started.elapsed().as_secs_f64() * 1000.0);
            wide_patch = patch;
        }
        eprintln!(
            "[dust benchmark] content-aware 4K radius=12: {single_ms:.2} ms rect={single_rect:?}; 200px stroke radius=12: {stroke_ms:.2} ms rect={stroke_rect:?}; 200px stroke radius=35: {wide_ms:.2} ms rect={wide_rect:?}"
        );
        assert!(!single_patch.pixels().next().is_none());
        assert!(!stroke_patch.pixels().next().is_none());
        assert!(!wide_patch.pixels().next().is_none());
        let (single_limit, stroke_limit, wide_limit) = if cfg!(debug_assertions) {
            (350.0, 900.0, 2500.0)
        } else {
            (10.0, 35.0, 180.0)
        };
        assert!(
            single_ms < single_limit,
            "4K content-aware single point took {single_ms:.2} ms (limit {single_limit} ms)"
        );
        assert!(
            stroke_ms < stroke_limit,
            "4K content-aware 200 px stroke took {stroke_ms:.2} ms (limit {stroke_limit} ms)"
        );
        assert!(
            wide_ms < wide_limit,
            "4K content-aware 200 px wide scratch took {wide_ms:.2} ms (limit {wide_limit} ms)"
        );
    }

    #[test]
    fn frontier_removal_keeps_positions_compact_and_unique() {
        let mut list = vec![2usize, 7, 11, 19];
        let mut positions = vec![usize::MAX; 24];
        for (position, index) in list.iter().copied().enumerate() {
            positions[index] = position;
        }
        remove_frontier_entry(7, &mut list, &mut positions);
        remove_frontier_entry(11, &mut list, &mut positions);
        remove_frontier_entry(19, &mut list, &mut positions);
        assert_eq!(list, vec![2]);
        for (position, index) in list.iter().copied().enumerate() {
            assert_eq!(positions[index], position);
        }
        assert_eq!(positions[7], usize::MAX);
        assert_eq!(positions[11], usize::MAX);
        assert_eq!(positions[19], usize::MAX);
        assert_eq!(
            list.iter()
                .copied()
                .collect::<std::collections::BTreeSet<_>>(),
            [2usize].into_iter().collect()
        );
    }

    #[test]
    fn compact_sor_repairs_a_200px_scratch_quickly() {
        let width = 3840;
        let height = 2160;
        let mut image = ImageBuffer::from_pixel(width, height, Rgb([0.32f32, 0.30, 0.27]));
        let start_x = 800u32;
        let start_y = 1000u32;
        let mut clean = image.clone();
        for step in 0..200u32 {
            let x = start_x + step;
            let y = start_y + step / 4;
            for offset in 0..2u32 {
                clean.put_pixel(x, y + offset, Rgb([1.45f32, 1.45, 1.45]));
            }
        }
        image = clean.clone();
        let stroke = DustSpot {
            kind: DustSpotKind::Stroke,
            points: vec![
                [
                    start_x as f32 / width as f32,
                    start_y as f32 / height as f32,
                ],
                [
                    (start_x + 100) as f32 / width as f32,
                    (start_y + 25) as f32 / height as f32,
                ],
                [
                    (start_x + 199) as f32 / width as f32,
                    (start_y + 50) as f32 / height as f32,
                ],
            ],
            radius: 5.0 / height as f32,
            feather: 0.55,
            source_offset: [0.0, 32.0 / height as f32],
            ..spot(vec![[0.5, 0.5]], 5.0 / height as f32)
        };
        let rect = dust_spot_affected_rect(width, height, &stroke);
        let started = std::time::Instant::now();
        let (patch, clipped) = render_dust_patch(&image, &[stroke], rect);
        let elapsed_ms = started.elapsed().as_secs_f64() * 1000.0;
        eprintln!(
            "[dust benchmark] 3840x2160 200px stroke: {elapsed_ms:.2} ms, active rect {:?}",
            clipped
        );
        assert!(!clipped.is_empty());
        let limit_ms = if cfg!(debug_assertions) { 400.0 } else { 15.0 };
        assert!(
            elapsed_ms < limit_ms,
            "compact SOR took {elapsed_ms:.2} ms (limit {limit_ms} ms)"
        );
        let maximum = patch
            .pixels()
            .map(|pixel| pixel.0.iter().copied().fold(0.0f32, f32::max))
            .fold(0.0f32, f32::max);
        assert!(
            maximum < 0.36,
            "the bright scratch survived the compact SOR repair: max={maximum}"
        );
    }

    #[test]
    fn source_search_stays_fast_on_a_4k_proxy() {
        let width = 3840;
        let height = 2160;
        let mut image = ImageBuffer::from_pixel(width, height, Rgb([0.32f32, 0.30, 0.27]));
        for y in (0..height).step_by(7) {
            for x in (0..width).step_by(7) {
                let grain = ((x * 17 + y * 29) % 11) as f32 / 11.0 * 0.012;
                image.put_pixel(x, y, Rgb([0.32 + grain, 0.30 + grain, 0.27 + grain]));
            }
        }
        let stroke = DustSpot {
            kind: DustSpotKind::Stroke,
            points: vec![
                [1600.0 / width as f32, 1050.0 / height as f32],
                [1800.0 / width as f32, 1090.0 / height as f32],
            ],
            radius: 6.0 / height as f32,
            feather: 0.6,
            source_offset: [0.0, 0.0],
            ..spot(vec![[0.44, 0.49]], 6.0 / height as f32)
        };
        let _ = suggest_dust_source(&image, &stroke);
        let started = std::time::Instant::now();
        let mut offset = [0.0, 0.0];
        for _ in 0..5 {
            offset = suggest_dust_source(&image, &stroke);
        }
        let elapsed_ms = started.elapsed().as_secs_f64() * 1000.0 / 5.0;
        eprintln!(
            "[dust benchmark] suggest_dust_source on 3840x2160: {elapsed_ms:.2} ms, offset={offset:?}"
        );
        assert!(
            offset[0].abs() + offset[1].abs() > 1.0e-5,
            "source search returned the target itself"
        );
        let limit_ms = if cfg!(debug_assertions) { 20.0 } else { 3.0 };
        assert!(
            elapsed_ms < limit_ms,
            "source search took {elapsed_ms:.2} ms (limit {limit_ms} ms)"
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

    fn image_to_u16(image: &ImageBuffer<Rgb<f32>, Vec<f32>>) -> ImageBuffer<Rgb<u16>, Vec<u16>> {
        ImageBuffer::from_fn(image.width(), image.height(), |x, y| {
            let pixel = image.get_pixel(x, y).0;
            Rgb([
                (pixel[0].clamp(0.0, 1.0) * 65535.0).round() as u16,
                (pixel[1].clamp(0.0, 1.0) * 65535.0).round() as u16,
                (pixel[2].clamp(0.0, 1.0) * 65535.0).round() as u16,
            ])
        })
    }

    fn quantize_unit_to_u16(pixel: [f32; 3]) -> [u16; 3] {
        [
            (pixel[0].clamp(0.0, 1.0) * 65535.0).round() as u16,
            (pixel[1].clamp(0.0, 1.0) * 65535.0).round() as u16,
            (pixel[2].clamp(0.0, 1.0) * 65535.0).round() as u16,
        ]
    }

    fn render_dirty_rects_f32(
        clean: &ImageBuffer<Rgb<f32>, Vec<f32>>,
        spots: &[DustSpot],
        dirty_rects: &[DustPixelRect],
    ) -> ImageBuffer<Rgb<f32>, Vec<f32>> {
        let mut rendered = clean.clone();
        for dirty in dirty_rects {
            let (patch, rect) = render_dust_patch_from_source(clean, spots, *dirty);
            assert_eq!(rect, *dirty, "render must return the requested dirty rect");
            copy_patch_into_target(&mut rendered, &patch, rect);
        }
        rendered
    }

    fn render_dirty_rects_u16(
        clean: &ImageBuffer<Rgb<u16>, Vec<u16>>,
        spots: &[DustSpot],
        dirty_rects: &[DustPixelRect],
    ) -> ImageBuffer<Rgb<u16>, Vec<u16>> {
        let mut rendered = clean.clone();
        for dirty in dirty_rects {
            let (patch, rect) = render_dust_patch_from_source(clean, spots, *dirty);
            assert_eq!(rect, *dirty, "render must return the requested dirty rect");
            for y in 0..rect.height {
                for x in 0..rect.width {
                    let pixel = quantize_unit_to_u16(patch.get_pixel(x, y).0);
                    *rendered.get_pixel_mut(rect.x + x, rect.y + y) = Rgb(pixel);
                }
            }
        }
        rendered
    }

    fn assert_f32_images_close(
        actual: &ImageBuffer<Rgb<f32>, Vec<f32>>,
        expected: &ImageBuffer<Rgb<f32>, Vec<f32>>,
        tolerance: f32,
        context: &str,
    ) {
        assert_eq!(actual.dimensions(), expected.dimensions());
        for y in 0..actual.height() {
            for x in 0..actual.width() {
                let actual_pixel = actual.get_pixel(x, y).0;
                let expected_pixel = expected.get_pixel(x, y).0;
                for channel in 0..3 {
                    let difference = (actual_pixel[channel] - expected_pixel[channel]).abs();
                    assert!(
                        difference <= tolerance,
                        "{context} mismatch at ({x}, {y}) channel {channel}: actual={} expected={} diff={difference}",
                        actual_pixel[channel],
                        expected_pixel[channel]
                    );
                }
            }
        }
    }

    fn assert_u16_images_close(
        actual: &ImageBuffer<Rgb<u16>, Vec<u16>>,
        expected: &ImageBuffer<Rgb<u16>, Vec<u16>>,
        tolerance: i32,
        context: &str,
    ) {
        assert_eq!(actual.dimensions(), expected.dimensions());
        for y in 0..actual.height() {
            for x in 0..actual.width() {
                let actual_pixel = actual.get_pixel(x, y).0;
                let expected_pixel = expected.get_pixel(x, y).0;
                for channel in 0..3 {
                    let difference =
                        (actual_pixel[channel] as i32 - expected_pixel[channel] as i32).abs();
                    assert!(
                        difference <= tolerance,
                        "{context} mismatch at ({x}, {y}) channel {channel}: actual={} expected={} diff={difference}",
                        actual_pixel[channel],
                        expected_pixel[channel]
                    );
                }
            }
        }
    }

    fn rect_contains_pixel(rect: DustPixelRect, x: u32, y: u32) -> bool {
        x >= rect.x && y >= rect.y && x < rect.x + rect.width && y < rect.y + rect.height
    }

    fn region_max_difference(
        left: &ImageBuffer<Rgb<f32>, Vec<f32>>,
        right: &ImageBuffer<Rgb<f32>, Vec<f32>>,
        rect: DustPixelRect,
    ) -> f32 {
        let mut maximum = 0.0f32;
        for y in rect.y..rect.y + rect.height {
            for x in rect.x..rect.x + rect.width {
                let left_pixel = left.get_pixel(x, y).0;
                let right_pixel = right.get_pixel(x, y).0;
                for channel in 0..3 {
                    maximum = maximum.max((left_pixel[channel] - right_pixel[channel]).abs());
                }
            }
        }
        maximum
    }

    fn assert_dirty_update_matches_full_f32(
        clean: &ImageBuffer<Rgb<f32>, Vec<f32>>,
        previous: &[DustSpot],
        next: &[DustSpot],
        context: &str,
    ) -> Vec<DustPixelRect> {
        let dirty_rects = dust_spots_dirty_rects(clean.width(), clean.height(), previous, next);
        let mut incremental = clean.clone();
        apply_dust_spots_f32(&mut incremental, previous);
        for dirty in &dirty_rects {
            let applied = apply_dust_spots_f32_region(&mut incremental, clean, next, *dirty);
            assert_eq!(applied, *dirty, "{context}: dirty rect was clipped");
        }
        let mut full = clean.clone();
        apply_dust_spots_f32(&mut full, next);
        assert_f32_images_close(&incremental, &full, 1.0e-5, context);
        dirty_rects
    }

    fn assert_dirty_update_matches_full_u16(
        clean: &ImageBuffer<Rgb<u16>, Vec<u16>>,
        previous: &[DustSpot],
        next: &[DustSpot],
        context: &str,
    ) -> Vec<DustPixelRect> {
        let dirty_rects = dust_spots_dirty_rects(clean.width(), clean.height(), previous, next);
        let mut incremental = clean.clone();
        apply_dust_spots_u16(&mut incremental, previous);
        for dirty in &dirty_rects {
            let (patch, rect) = render_dust_patch_from_source(clean, next, *dirty);
            assert_eq!(rect, *dirty, "{context}: dirty rect was clipped");
            for y in 0..rect.height {
                for x in 0..rect.width {
                    let pixel = quantize_unit_to_u16(patch.get_pixel(x, y).0);
                    *incremental.get_pixel_mut(rect.x + x, rect.y + y) = Rgb(pixel);
                }
            }
        }
        let mut full = clean.clone();
        apply_dust_spots_u16(&mut full, next);
        assert_u16_images_close(&incremental, &full, 1, context);
        dirty_rects
    }

    fn clone_dependency_scene() -> (ImageBuffer<Rgb<f32>, Vec<f32>>, DustSpot, DustSpot) {
        let width = 120u32;
        let height = 80u32;
        let mut clean = ImageBuffer::from_pixel(width, height, Rgb([0.2f32; 3]));
        for y in 38..43 {
            for x in 58..63 {
                clean.put_pixel(x, y, Rgb([0.8, 0.8, 0.8]));
            }
        }
        let mut first = spot(vec![[0.2, 0.5]], 0.08);
        first.id = "clone-dependency-a".to_string();
        first.mode = DustSpotMode::Clone;
        first.feather = 0.0;
        first.opacity = 1.0;
        first.source_offset = [0.3, 0.0];
        let mut second = spot(vec![[0.5, 0.5]], 0.08);
        second.id = "clone-dependency-b".to_string();
        second.mode = DustSpotMode::Clone;
        second.feather = 0.0;
        second.opacity = 1.0;
        second.source_offset = [-0.3, 0.0];
        (clean, first, second)
    }

    #[test]
    fn dirty_rect_covers_only_the_target_mask_for_any_source_offset() {
        let mut auto = spot(vec![[0.4, 0.5]], 0.05);
        auto.source_offset = [0.0, 0.0];
        let mut manual = auto.clone();
        manual.source_offset = [0.18, 0.0];
        let mut far = auto.clone();
        far.source_offset = [0.5, 0.3];
        let auto_rect = dust_spot_affected_rect(800, 600, &auto);
        let manual_rect = dust_spot_affected_rect(800, 600, &manual);
        let far_rect = dust_spot_affected_rect(800, 600, &far);
        assert!(auto_rect.width > 0 && auto_rect.height > 0);
        assert_eq!(
            manual_rect, auto_rect,
            "a manual source offset must not expand the dirty rect"
        );
        assert_eq!(
            far_rect, auto_rect,
            "a long-distance source offset must not expand the dirty rect"
        );
        let source_x = (manual.points[0][0] + manual.source_offset[0]) * 800.0;
        let source_y = (manual.points[0][1] + manual.source_offset[1]) * 600.0;
        let source_pixel_outside = (source_x as u32) < auto_rect.x
            || (source_x as u32) >= auto_rect.x + auto_rect.width
            || (source_y as u32) < auto_rect.y
            || (source_y as u32) >= auto_rect.y + auto_rect.height;
        assert!(
            source_pixel_outside,
            "the dirty rect still reaches the source region: rect={auto_rect:?}, source=({source_x}, {source_y})"
        );
    }

    #[test]
    fn long_distance_clone_dirty_rect_covers_only_target_and_keeps_source_untouched() {
        let width = 200u32;
        let height = 120u32;
        let clean = textured_image(width, height);
        let mut clone = spot(vec![[0.15, 0.30]], 0.06);
        clone.mode = DustSpotMode::Clone;
        clone.feather = 0.4;
        clone.opacity = 1.0;
        clone.source_offset = [0.6, 0.5];
        let target = spot_bounds_pixels(width, height, &clone, [0.0, 0.0]);
        let source = spot_bounds_pixels(width, height, &clone, clone.source_offset);
        let rect = dust_spot_affected_rect(width, height, &clone);
        assert_eq!(
            rect, target,
            "affected rect must only cover the target mask"
        );
        assert!(
            !rect.intersects(source),
            "long-distance clone expanded into its source region: target={rect:?}, source={source:?}"
        );
        assert!(
            rect.width as u64 * rect.height as u64 <= target.width as u64 * target.height as u64
        );

        let mut healed = clean.clone();
        let applied = apply_dust_spots_f32(&mut healed, std::slice::from_ref(&clone));
        assert_eq!(applied, target);
        let source_center_x = ((clone.points[0][0] + clone.source_offset[0]) * width as f32) as u32;
        let source_center_y =
            ((clone.points[0][1] + clone.source_offset[1]) * height as f32) as u32;
        assert_eq!(
            healed.get_pixel(source_center_x, source_center_y),
            clean.get_pixel(source_center_x, source_center_y),
            "the distant clone source must stay untouched"
        );
        for y in source.y..source.y + source.height {
            for x in source.x..source.x + source.width {
                assert_eq!(
                    healed.get_pixel(x, y),
                    clean.get_pixel(x, y),
                    "clone modified a source-region pixel at ({x}, {y})"
                );
            }
        }
        let target_center_x = (clone.points[0][0] * width as f32) as u32;
        let target_center_y = (clone.points[0][1] * height as f32) as u32;
        assert_ne!(
            healed.get_pixel(target_center_x, target_center_y),
            clean.get_pixel(target_center_x, target_center_y),
            "the clone target must be repaired"
        );
    }

    fn assert_overlapping_spots_match(mode: DustSpotMode) {
        let width = 96u32;
        let height = 72u32;
        let clean = textured_image(width, height);
        let mut first = spot(vec![[0.60, 0.64]], 0.085);
        first.id = "overlap-first".to_string();
        first.mode = mode;
        first.feather = 0.45;
        first.opacity = 1.0;
        first.source_offset = [-0.28, -0.20];
        let mut second = spot(vec![[0.48, 0.52]], 0.09);
        second.id = "overlap-second".to_string();
        second.mode = mode;
        second.feather = 0.4;
        second.opacity = 0.85;
        // The second spot is above/left of the first and samples its repaired
        // area, so array order and patch-or-clean sampling both matter.
        second.source_offset = [0.12, 0.12];
        let spots = [first.clone(), second.clone()];
        let full_rect = full_bounds(width, height, &spots);

        let mut target = clean.clone();
        let applied = apply_dust_spots_f32(&mut target, &spots);
        assert!(!applied.is_empty());
        assert_eq!(applied, full_rect);
        let (patch, rect) = render_dust_patch_from_source(&clean, &spots, full_rect);
        assert_eq!(rect, full_rect);
        let dirty_rects = dust_spots_dirty_rects(width, height, &[], &spots);
        assert_eq!(dirty_rects.len(), 1);
        let dirty_rendered = render_dirty_rects_f32(&clean, &spots, &dirty_rects);
        let mut expected_dirty = clean.clone();
        copy_patch_into_target(&mut expected_dirty, &patch, rect);
        assert_f32_images_close(
            &dirty_rendered,
            &expected_dirty,
            1.0e-5,
            &format!("{mode:?} overlapping per-dirty f32 render"),
        );
        for y in 0..height {
            for x in 0..width {
                let expected = if x >= rect.x
                    && y >= rect.y
                    && x < rect.x + rect.width
                    && y < rect.y + rect.height
                {
                    patch.get_pixel(x - rect.x, y - rect.y).0
                } else {
                    clean.get_pixel(x, y).0
                };
                let actual = target.get_pixel(x, y).0;
                for channel in 0..3 {
                    assert!(
                        (actual[channel] - expected[channel]).abs() <= 1.0e-5,
                        "{mode:?} f32 mismatch at ({x}, {y}) channel {channel}: actual={} expected={}",
                        actual[channel],
                        expected[channel]
                    );
                }
            }
        }

        let mut stepwise = clean.clone();
        for spot in &spots {
            apply_dust_spots_f32(&mut stepwise, std::slice::from_ref(spot));
        }
        for (actual, expected) in target.pixels().zip(stepwise.pixels()) {
            for channel in 0..3 {
                assert!(
                    (actual.0[channel] - expected.0[channel]).abs() <= 1.0e-5,
                    "{mode:?} stepwise f32 mismatch: actual={:?} expected={:?}",
                    actual.0,
                    expected.0
                );
            }
        }

        let reversed = [second, first];
        let mut reverse_target = clean.clone();
        apply_dust_spots_f32(&mut reverse_target, &reversed);
        let order_difference = target
            .pixels()
            .zip(reverse_target.pixels())
            .flat_map(|(left, right)| {
                (0..3).map(move |channel| (left.0[channel] - right.0[channel]).abs())
            })
            .fold(0.0f32, f32::max);
        assert!(
            order_difference > 1.0e-5,
            "{mode:?} ignored the spot application order"
        );

        let clean_u16 = image_to_u16(&clean);
        let mut target_u16 = clean_u16.clone();
        let applied_u16 = apply_dust_spots_u16(&mut target_u16, &spots);
        assert_eq!(applied_u16, full_rect);
        let (patch_u16, rect_u16) = render_dust_patch_from_source(&clean_u16, &spots, full_rect);
        assert_eq!(rect_u16, full_rect);
        let dirty_rendered_u16 = render_dirty_rects_u16(&clean_u16, &spots, &dirty_rects);
        let mut expected_dirty_u16 = clean_u16.clone();
        for y in 0..rect_u16.height {
            for x in 0..rect_u16.width {
                let pixel = quantize_unit_to_u16(patch_u16.get_pixel(x, y).0);
                *expected_dirty_u16.get_pixel_mut(rect_u16.x + x, rect_u16.y + y) = Rgb(pixel);
            }
        }
        assert_u16_images_close(
            &dirty_rendered_u16,
            &expected_dirty_u16,
            1,
            &format!("{mode:?} overlapping per-dirty u16 render"),
        );
        for y in 0..height {
            for x in 0..width {
                let expected = if x >= rect_u16.x
                    && y >= rect_u16.y
                    && x < rect_u16.x + rect_u16.width
                    && y < rect_u16.y + rect_u16.height
                {
                    quantize_unit_to_u16(patch_u16.get_pixel(x - rect_u16.x, y - rect_u16.y).0)
                } else {
                    clean_u16.get_pixel(x, y).0
                };
                let actual = target_u16.get_pixel(x, y).0;
                for channel in 0..3 {
                    let difference = (actual[channel] as i32 - expected[channel] as i32).abs();
                    assert!(
                        difference <= 1,
                        "{mode:?} u16 mismatch at ({x}, {y}) channel {channel}: actual={} expected={} diff={difference}",
                        actual[channel],
                        expected[channel]
                    );
                }
            }
        }

        let mut stepwise_u16 = clean_u16.clone();
        for spot in &spots {
            apply_dust_spots_u16(&mut stepwise_u16, std::slice::from_ref(spot));
        }
        assert_eq!(
            target_u16, stepwise_u16,
            "{mode:?} sequential u16 apply must match one-by-one application"
        );
    }

    #[test]
    fn overlapping_clone_spots_match_full_render_and_stepwise_order() {
        assert_overlapping_spots_match(DustSpotMode::Clone);
    }

    #[test]
    fn overlapping_manual_heal_spots_match_full_render_and_stepwise_order() {
        assert_overlapping_spots_match(DustSpotMode::Heal);
    }

    #[test]
    fn manual_heal_repairs_dust_touching_every_image_edge_and_corner() {
        let width = 48u32;
        let height = 40u32;
        let background = [0.45f32, 0.42, 0.38];
        let clean = ImageBuffer::from_pixel(width, height, Rgb(background));
        let radius_pixels = 5.0f32;
        let radius = radius_pixels / height.min(width) as f32;
        let cases: [([f32; 2], [f32; 2]); 12] = [
            ([0.5, 0.0], [0.0, 0.25]),
            ([0.5, 1.0], [0.0, -0.25]),
            ([0.0, 0.5], [0.25, 0.0]),
            ([1.0, 0.5], [-0.25, 0.0]),
            ([0.0, 0.0], [0.25, 0.25]),
            ([1.0, 0.0], [-0.25, 0.25]),
            ([0.0, 1.0], [0.25, -0.25]),
            ([1.0, 1.0], [-0.25, -0.25]),
            ([(width - 1) as f32 / width as f32, 0.5], [-0.25, 0.0]),
            ([0.5, (height - 1) as f32 / height as f32], [0.0, -0.25]),
            (
                [
                    (width - 1) as f32 / width as f32,
                    (height - 1) as f32 / height as f32,
                ],
                [-0.25, -0.25],
            ),
            ([0.0, (height - 1) as f32 / height as f32], [0.25, -0.25]),
        ];
        for (point, offset) in cases {
            let mut dirty = clean.clone();
            let center_x = point[0] * width as f32;
            let center_y = point[1] * height as f32;
            for y in 0..height {
                for x in 0..width {
                    let distance = (x as f32 + 0.5 - center_x).hypot(y as f32 + 0.5 - center_y);
                    if distance <= radius_pixels * 0.8 {
                        let pixel = dirty.get_pixel_mut(x, y);
                        for channel in 0..3 {
                            pixel[channel] *= 0.35;
                        }
                    }
                }
            }
            let mut manual = spot(vec![point], radius);
            manual.mode = DustSpotMode::Heal;
            manual.feather = 0.4;
            manual.opacity = 1.0;
            manual.source_offset = offset;
            let mut healed = dirty.clone();
            let applied = apply_dust_spots_f32(&mut healed, std::slice::from_ref(&manual));
            assert!(
                !applied.is_empty(),
                "no dirty rect for edge point {point:?}"
            );
            for y in 0..height {
                for x in 0..width {
                    let pixel = healed.get_pixel(x, y).0;
                    assert!(
                        pixel.iter().all(|channel| channel.is_finite()),
                        "non-finite pixel at ({x}, {y}) for edge point {point:?}: {pixel:?}"
                    );
                    assert!(pixel
                        .iter()
                        .all(|channel| *channel >= -1.0 && *channel <= 4.0));
                    let distance = (x as f32 + 0.5 - center_x).hypot(y as f32 + 0.5 - center_y);
                    let on_image_edge = x == 0 || y == 0 || x + 1 == width || y + 1 == height;
                    if distance <= radius_pixels * 0.8 || on_image_edge {
                        for channel in 0..3 {
                            let difference = (pixel[channel] - background[channel]).abs();
                            assert!(
                                difference < 0.02,
                                "edge heal left an artifact at ({x}, {y}) for point {point:?}, offset {offset:?}: channel={channel} healed={} clean={}",
                                pixel[channel],
                                background[channel]
                            );
                        }
                    }
                }
            }
            let sample_x = (center_x.floor() as u32).min(width - 1);
            let sample_y = (center_y.floor() as u32).min(height - 1);
            assert!(
                luma(dirty.get_pixel(sample_x, sample_y).0)
                    < luma(clean.get_pixel(sample_x, sample_y).0) * 0.9,
                "edge test setup did not darken ({sample_x}, {sample_y}) for point {point:?}"
            );
            assert!(
                (luma(healed.get_pixel(sample_x, sample_y).0)
                    - luma(clean.get_pixel(sample_x, sample_y).0))
                .abs()
                    < 0.02,
                "edge dust pixel ({sample_x}, {sample_y}) remained unrepaired for point {point:?}"
            );
        }
    }

    #[test]
    fn independent_dirty_rects_clone_propagates_previous_repair_f32_and_u16() {
        let width = 120u32;
        let height = 80u32;
        let background = 0.2f32;
        let mut clean = ImageBuffer::from_pixel(width, height, Rgb([background; 3]));
        for y in 38..43 {
            for x in 58..63 {
                clean.put_pixel(x, y, Rgb([0.8, 0.8, 0.8]));
            }
        }
        let mut first = spot(vec![[0.2, 0.5]], 0.08);
        first.id = "independent-clone-a".to_string();
        first.mode = DustSpotMode::Clone;
        first.feather = 0.0;
        first.opacity = 1.0;
        first.source_offset = [0.3, 0.0];
        let mut second = spot(vec![[0.5, 0.5]], 0.08);
        second.id = "independent-clone-b".to_string();
        second.mode = DustSpotMode::Clone;
        second.feather = 0.0;
        second.opacity = 1.0;
        second.source_offset = [-0.3, 0.0];
        let spots = [first.clone(), second.clone()];

        let dirty_rects = dust_spots_dirty_rects(width, height, &[], &spots);
        assert_eq!(
            dirty_rects.len(),
            2,
            "independent targets must keep two separate dirty rects"
        );
        let rect_a = dust_spot_affected_rect(width, height, &first);
        let rect_b = dust_spot_affected_rect(width, height, &second);
        assert_eq!(
            rect_a,
            spot_bounds_pixels(width, height, &first, [0.0, 0.0])
        );
        assert_eq!(
            rect_b,
            spot_bounds_pixels(width, height, &second, [0.0, 0.0])
        );
        assert!(!rect_a.intersects(rect_b));
        assert!(dirty_rects.contains(&rect_a));
        assert!(dirty_rects.contains(&rect_b));
        assert!(rect_contains_pixel(rect_a, 24, 40));
        assert!(!rect_contains_pixel(rect_a, 60, 40));
        assert!(rect_contains_pixel(rect_b, 60, 40));
        assert!(!rect_contains_pixel(rect_b, 24, 40));

        let mut sequential = clean.clone();
        apply_dust_spots_f32(&mut sequential, &spots);
        assert!(
            luma(sequential.get_pixel(24, 40).0) > 0.75,
            "spot A must copy the bright source area"
        );
        assert!(
            luma(sequential.get_pixel(60, 40).0) > 0.75,
            "spot B must propagate spot A's repaired result"
        );
        let mut second_only = clean.clone();
        apply_dust_spots_f32(&mut second_only, std::slice::from_ref(&second));
        assert!(
            (luma(second_only.get_pixel(60, 40).0) - background).abs() < 0.02,
            "spot B alone must read the original dark A target"
        );
        let rendered = render_dirty_rects_f32(&clean, &spots, &dirty_rects);
        assert_f32_images_close(
            &rendered,
            &sequential,
            1.0e-5,
            "independent dirty-rect clone f32",
        );
        assert!(
            luma(rendered.get_pixel(60, 40).0) > 0.75,
            "per-dirty clone render must propagate A into B"
        );

        let clean_u16 = image_to_u16(&clean);
        let mut sequential_u16 = clean_u16.clone();
        apply_dust_spots_u16(&mut sequential_u16, &spots);
        let bright_u16 = (0.8f32 * 65535.0).round() as u16;
        assert!(
            (sequential_u16.get_pixel(60, 40)[0] as i32 - bright_u16 as i32).abs() <= 1,
            "u16 sequential clone must propagate A's bright result into B"
        );
        let rendered_u16 = render_dirty_rects_u16(&clean_u16, &spots, &dirty_rects);
        assert_u16_images_close(
            &rendered_u16,
            &sequential_u16,
            1,
            "independent dirty-rect clone u16",
        );
        assert!(
            (rendered_u16.get_pixel(60, 40)[0] as i32 - bright_u16 as i32).abs() <= 1,
            "u16 per-dirty clone render must propagate A into B"
        );
    }

    #[test]
    fn independent_dirty_rects_manual_heal_propagates_previous_repair_f32_and_u16() {
        let width = 120u32;
        let height = 80u32;
        let background = 0.2f32;
        let radius_pixels = 0.08f32 * height as f32;
        let mut clean = ImageBuffer::from_pixel(width, height, Rgb([background; 3]));
        for y in 0..height {
            for x in 0..width {
                let distance = (x as f32 + 0.5 - 60.0).hypot(y as f32 + 0.5 - 40.0);
                if distance <= radius_pixels {
                    let value = if (x + y) % 2 == 0 { 0.35 } else { 0.05 };
                    clean.put_pixel(x, y, Rgb([value; 3]));
                }
            }
        }
        let mut first = spot(vec![[0.2, 0.5]], 0.08);
        first.id = "independent-manual-a".to_string();
        first.mode = DustSpotMode::Heal;
        first.feather = 0.0;
        first.opacity = 1.0;
        first.source_offset = [0.3, 0.0];
        let mut second = spot(vec![[0.5, 0.5]], 0.08);
        second.id = "independent-manual-b".to_string();
        second.mode = DustSpotMode::Heal;
        second.feather = 0.0;
        second.opacity = 1.0;
        second.source_offset = [-0.3, 0.0];
        let spots = [first.clone(), second.clone()];

        let dirty_rects = dust_spots_dirty_rects(width, height, &[], &spots);
        assert_eq!(
            dirty_rects.len(),
            2,
            "independent manual-heal targets must keep two separate dirty rects"
        );
        let rect_a = dust_spot_affected_rect(width, height, &first);
        let rect_b = dust_spot_affected_rect(width, height, &second);
        assert_eq!(
            rect_a,
            spot_bounds_pixels(width, height, &first, [0.0, 0.0])
        );
        assert_eq!(
            rect_b,
            spot_bounds_pixels(width, height, &second, [0.0, 0.0])
        );
        assert!(!rect_a.intersects(rect_b));
        assert!(rect_contains_pixel(rect_a, 24, 40));
        assert!(!rect_contains_pixel(rect_a, 60, 40));
        assert!(rect_contains_pixel(rect_b, 60, 40));
        assert!(!rect_contains_pixel(rect_b, 24, 40));

        let mut sequential = clean.clone();
        apply_dust_spots_f32(&mut sequential, &spots);
        let mut second_only = clean.clone();
        apply_dust_spots_f32(&mut second_only, std::slice::from_ref(&second));
        let sequential_center = luma(sequential.get_pixel(60, 40).0);
        let second_only_center = luma(second_only.get_pixel(60, 40).0);
        assert!(
            (second_only_center - background).abs() < 0.02,
            "manual heal B alone must sample the uniform original A target: {second_only_center}"
        );
        assert!(
            (sequential_center - second_only_center).abs() > 0.1,
            "manual heal B must propagate A's repaired texture: sequential={sequential_center} second_only={second_only_center}"
        );
        let rendered = render_dirty_rects_f32(&clean, &spots, &dirty_rects);
        assert_f32_images_close(
            &rendered,
            &sequential,
            1.0e-5,
            "independent dirty-rect manual heal f32",
        );
        let rendered_center = luma(rendered.get_pixel(60, 40).0);
        assert!(
            (rendered_center - sequential_center).abs() <= 1.0e-5,
            "per-dirty manual-heal render must propagate A into B: rendered={rendered_center} sequential={sequential_center}"
        );

        let clean_u16 = image_to_u16(&clean);
        let mut sequential_u16 = clean_u16.clone();
        apply_dust_spots_u16(&mut sequential_u16, &spots);
        let mut second_only_u16 = clean_u16.clone();
        apply_dust_spots_u16(&mut second_only_u16, std::slice::from_ref(&second));
        let sequential_u16_center = sequential_u16.get_pixel(60, 40)[0];
        let second_only_u16_center = second_only_u16.get_pixel(60, 40)[0];
        assert!(
            (sequential_u16_center as i32 - second_only_u16_center as i32).abs() > 9000,
            "u16 manual heal B must propagate A's repaired texture: sequential={sequential_u16_center} second_only={second_only_u16_center}"
        );
        let rendered_u16 = render_dirty_rects_u16(&clean_u16, &spots, &dirty_rects);
        assert_u16_images_close(
            &rendered_u16,
            &sequential_u16,
            1,
            "independent dirty-rect manual heal u16",
        );
        assert!(
            (rendered_u16.get_pixel(60, 40)[0] as i32 - sequential_u16_center as i32).abs() <= 1,
            "u16 per-dirty manual-heal render must propagate A into B"
        );
    }

    #[test]
    fn clone_overlapping_its_own_source_does_not_self_feedback() {
        let width = 64u32;
        let height = 48u32;
        let clean = ImageBuffer::from_fn(width, height, |x, y| {
            let value = 0.15 + x as f32 / width as f32 * 0.5 + y as f32 / height as f32 * 0.12;
            Rgb([value * 1.1, value, value * 0.9])
        });
        let mut clone = spot(vec![[0.5, 0.5]], 0.16);
        clone.mode = DustSpotMode::Clone;
        clone.feather = 0.0;
        clone.opacity = 1.0;
        clone.source_offset = [-0.1, 0.0];
        let spots = [clone.clone()];
        let mut sequential = clean.clone();
        let applied = apply_dust_spots_f32(&mut sequential, &spots);
        assert!(!applied.is_empty());
        let empty_rect = DustPixelRect {
            x: 0,
            y: 0,
            width: 0,
            height: 0,
        };
        for x in 28..37u32 {
            let source_x = x as f32 + clone.source_offset[0] * width as f32;
            let expected =
                sample_bilinear_patch_or_clean(&clean, empty_rect, &clean, [0, 0], source_x, 24.0);
            let actual = sequential.get_pixel(x, 24).0;
            for channel in 0..3 {
                assert!(
                    (actual[channel] - expected[channel]).abs() <= 1.0e-5,
                    "self-overlapping clone fed back its own scan at ({x}, 24) channel {channel}: actual={} expected={}",
                    actual[channel],
                    expected[channel]
                );
            }
        }
        let dirty_rects = dust_spots_dirty_rects(width, height, &[], &spots);
        assert_eq!(dirty_rects.len(), 1);
        let rendered = render_dirty_rects_f32(&clean, &spots, &dirty_rects);
        assert_f32_images_close(&rendered, &sequential, 1.0e-5, "self-overlapping clone f32");

        let clean_u16 = image_to_u16(&clean);
        let mut sequential_u16 = clean_u16.clone();
        apply_dust_spots_u16(&mut sequential_u16, &spots);
        let source_x = 32.0 + clone.source_offset[0] * width as f32;
        let expected =
            sample_bilinear_patch_or_clean(&clean, empty_rect, &clean, [0, 0], source_x, 24.0);
        let expected_u16 = quantize_unit_to_u16(expected);
        let actual_u16 = sequential_u16.get_pixel(32, 24).0;
        for channel in 0..3 {
            assert!(
                (actual_u16[channel] as i32 - expected_u16[channel] as i32).abs() <= 1,
                "u16 self-overlapping clone fed back its scan at (32, 24) channel {channel}: actual={} expected={}",
                actual_u16[channel],
                expected_u16[channel]
            );
        }
    }

    #[test]
    fn edited_previous_clone_opacity_invalidates_dependent_later_clone_f32_and_u16() {
        let (clean, first, second) = clone_dependency_scene();
        let mut edited = first.clone();
        edited.opacity = 0.4;
        let previous = [first, second.clone()];
        let next = [edited, second.clone()];
        let rect_a = dust_spot_affected_rect(clean.width(), clean.height(), &next[0]);
        let rect_b = dust_spot_affected_rect(clean.width(), clean.height(), &second);
        assert!(!rect_a.intersects(rect_b));

        let mut previous_full = clean.clone();
        apply_dust_spots_f32(&mut previous_full, &previous);
        let mut next_full = clean.clone();
        apply_dust_spots_f32(&mut next_full, &next);
        let previous_center = luma(previous_full.get_pixel(60, 40).0);
        let next_center = luma(next_full.get_pixel(60, 40).0);
        assert!(
            (previous_center - next_center).abs() > 0.2,
            "editing A opacity must change B: previous={previous_center} next={next_center}"
        );
        assert!(
            (next_center - 0.44).abs() < 0.02,
            "B must pick up A's 0.4-opacity clone result: next={next_center}"
        );

        let dirty_f32 = assert_dirty_update_matches_full_f32(
            &clean,
            &previous,
            &next,
            "edited clone opacity f32",
        );
        assert_eq!(dirty_f32.len(), 2, "dirty={dirty_f32:?}");
        assert!(dirty_f32.contains(&rect_a));
        assert!(dirty_f32.contains(&rect_b));

        let clean_u16 = image_to_u16(&clean);
        let dirty_u16 = assert_dirty_update_matches_full_u16(
            &clean_u16,
            &previous,
            &next,
            "edited clone opacity u16",
        );
        assert_eq!(dirty_u16.len(), 2, "dirty={dirty_u16:?}");
        assert!(dirty_u16.contains(&rect_a));
        assert!(dirty_u16.contains(&rect_b));
        let mut full_u16 = clean_u16.clone();
        apply_dust_spots_u16(&mut full_u16, &next);
        let expected_center = quantize_unit_to_u16([0.44; 3]);
        let actual_center = full_u16.get_pixel(60, 40).0;
        for channel in 0..3 {
            assert!(
                (actual_center[channel] as i32 - expected_center[channel] as i32).abs() <= 1,
                "u16 B center did not follow A opacity edit: actual={} expected={}",
                actual_center[channel],
                expected_center[channel]
            );
        }
    }

    #[test]
    fn deleted_or_restored_previous_clone_invalidates_dependent_later_clone_f32_and_u16() {
        let (clean, first, second) = clone_dependency_scene();
        let rect_a = dust_spot_affected_rect(clean.width(), clean.height(), &first);
        let rect_b = dust_spot_affected_rect(clean.width(), clean.height(), &second);
        assert!(!rect_a.intersects(rect_b));

        let previous = [first.clone(), second.clone()];
        let next = [second.clone()];
        let mut previous_full = clean.clone();
        apply_dust_spots_f32(&mut previous_full, &previous);
        let mut next_full = clean.clone();
        apply_dust_spots_f32(&mut next_full, &next);
        assert!(
            (luma(previous_full.get_pixel(60, 40).0) - luma(next_full.get_pixel(60, 40).0)).abs()
                > 0.4,
            "deleting A must change B's clone source"
        );
        assert!(
            (luma(next_full.get_pixel(60, 40).0) - 0.2).abs() < 0.02,
            "without A, B must read the original dark A target"
        );

        let dirty_f32 =
            assert_dirty_update_matches_full_f32(&clean, &previous, &next, "deleted clone f32");
        assert_eq!(dirty_f32.len(), 2, "dirty={dirty_f32:?}");
        assert!(dirty_f32.contains(&rect_a));
        assert!(dirty_f32.contains(&rect_b));

        let clean_u16 = image_to_u16(&clean);
        let dirty_u16 =
            assert_dirty_update_matches_full_u16(&clean_u16, &previous, &next, "deleted clone u16");
        assert_eq!(dirty_u16.len(), 2, "dirty={dirty_u16:?}");
        assert!(dirty_u16.contains(&rect_a));
        assert!(dirty_u16.contains(&rect_b));

        // Undo the deletion: A is inserted back before B.
        let undone_previous = [second.clone()];
        let undone_next = [first.clone(), second.clone()];
        let undo_dirty_f32 = assert_dirty_update_matches_full_f32(
            &clean,
            &undone_previous,
            &undone_next,
            "restored clone f32",
        );
        assert_eq!(undo_dirty_f32.len(), 2, "dirty={undo_dirty_f32:?}");
        assert!(undo_dirty_f32.contains(&rect_a));
        assert!(undo_dirty_f32.contains(&rect_b));
        let undo_dirty_u16 = assert_dirty_update_matches_full_u16(
            &clean_u16,
            &undone_previous,
            &undone_next,
            "restored clone u16",
        );
        assert_eq!(undo_dirty_u16.len(), 2, "dirty={undo_dirty_u16:?}");
        assert!(undo_dirty_u16.contains(&rect_a));
        assert!(undo_dirty_u16.contains(&rect_b));
    }

    #[test]
    fn edited_previous_manual_heal_invalidates_dependent_later_manual_heal() {
        let width = 120u32;
        let height = 80u32;
        let background = 0.2f32;
        let radius_pixels = 0.08f32 * height as f32;
        let mut clean = ImageBuffer::from_pixel(width, height, Rgb([background; 3]));
        for y in 0..height {
            for x in 0..width {
                let distance = (x as f32 + 0.5 - 60.0).hypot(y as f32 + 0.5 - 40.0);
                if distance <= radius_pixels {
                    let value = if (x + y) % 2 == 0 { 0.35 } else { 0.05 };
                    clean.put_pixel(x, y, Rgb([value; 3]));
                }
            }
        }
        let mut first = spot(vec![[0.2, 0.5]], 0.08);
        first.id = "manual-dependency-a".to_string();
        first.mode = DustSpotMode::Heal;
        first.feather = 0.0;
        first.opacity = 1.0;
        first.source_offset = [0.3, 0.0];
        let mut second = spot(vec![[0.5, 0.5]], 0.08);
        second.id = "manual-dependency-b".to_string();
        second.mode = DustSpotMode::Heal;
        second.feather = 0.0;
        second.opacity = 1.0;
        second.source_offset = [-0.3, 0.0];
        let previous = [first.clone(), second.clone()];
        let mut edited = first.clone();
        edited.opacity = 0.4;
        let next = [edited, second.clone()];
        let rect_a = dust_spot_affected_rect(width, height, &first);
        let rect_b = dust_spot_affected_rect(width, height, &second);
        assert!(!rect_a.intersects(rect_b));

        let mut previous_full = clean.clone();
        apply_dust_spots_f32(&mut previous_full, &previous);
        let mut next_full = clean.clone();
        apply_dust_spots_f32(&mut next_full, &next);
        let previous_center = luma(previous_full.get_pixel(60, 40).0);
        let next_center = luma(next_full.get_pixel(60, 40).0);
        assert!(
            (previous_center - next_center).abs() > 0.02,
            "editing A must change B through the manual-heal source: previous={previous_center} next={next_center}"
        );

        let dirty_f32 = assert_dirty_update_matches_full_f32(
            &clean,
            &previous,
            &next,
            "edited manual heal f32",
        );
        assert_eq!(dirty_f32.len(), 2, "dirty={dirty_f32:?}");
        assert!(dirty_f32.contains(&rect_a));
        assert!(dirty_f32.contains(&rect_b));

        let clean_u16 = image_to_u16(&clean);
        let dirty_u16 = assert_dirty_update_matches_full_u16(
            &clean_u16,
            &previous,
            &next,
            "edited manual heal u16",
        );
        assert_eq!(dirty_u16.len(), 2, "dirty={dirty_u16:?}");
        assert!(dirty_u16.contains(&rect_a));
        assert!(dirty_u16.contains(&rect_b));
    }

    #[test]
    fn edited_previous_content_aware_heal_invalidates_roi_dependent_later_heal() {
        let width = 180u32;
        let height = 120u32;
        let clean = textured_image(width, height);
        let mut first = spot(vec![[52.0 / width as f32, 0.5]], 0.05);
        first.id = "content-aware-dependency-a".to_string();
        first.mode = DustSpotMode::Heal;
        first.feather = 0.6;
        first.opacity = 1.0;
        first.source_offset = [0.0, 0.0];
        let mut second = spot(vec![[100.0 / width as f32, 0.5]], 0.05);
        second.id = "content-aware-dependency-b".to_string();
        second.mode = DustSpotMode::Heal;
        second.feather = 0.6;
        second.opacity = 1.0;
        second.source_offset = [0.0, 0.0];
        let previous = [first.clone(), second.clone()];
        let mut edited = first.clone();
        edited.opacity = 0.4;
        let next = [edited, second.clone()];
        let rect_a = dust_spot_affected_rect(width, height, &first);
        let rect_b = dust_spot_affected_rect(width, height, &second);
        assert!(
            !rect_a.intersects(rect_b),
            "the two targets must stay disjoint so only the ROI dependency can include B"
        );

        let dirty_f32 = assert_dirty_update_matches_full_f32(
            &clean,
            &previous,
            &next,
            "edited content-aware heal f32",
        );
        assert_eq!(dirty_f32.len(), 2, "dirty={dirty_f32:?}");
        assert!(dirty_f32.contains(&rect_a));
        assert!(dirty_f32.contains(&rect_b));

        let clean_u16 = image_to_u16(&clean);
        let dirty_u16 = assert_dirty_update_matches_full_u16(
            &clean_u16,
            &previous,
            &next,
            "edited content-aware heal u16",
        );
        assert_eq!(dirty_u16.len(), 2, "dirty={dirty_u16:?}");
        assert!(dirty_u16.contains(&rect_a));
        assert!(dirty_u16.contains(&rect_b));
    }

    #[test]
    fn chained_clone_dependencies_propagate_across_edits_and_deletions() {
        let width = 160u32;
        let height = 80u32;
        let clean = textured_image(width, height);
        let make_clone = |id: &str, x: f32, source_offset: [f32; 2]| {
            let mut value = spot(vec![[x / width as f32, 0.5]], 0.08);
            value.id = id.to_string();
            value.mode = DustSpotMode::Clone;
            value.feather = 0.0;
            value.opacity = 1.0;
            value.source_offset = source_offset;
            value
        };
        let first = make_clone("chain-a", 20.0, [0.2, 0.0]);
        let second = make_clone("chain-b", 60.0, [-0.25, 0.0]);
        let third = make_clone("chain-c", 100.0, [-0.25, 0.0]);
        let rect_a = dust_spot_affected_rect(width, height, &first);
        let rect_b = dust_spot_affected_rect(width, height, &second);
        let rect_c = dust_spot_affected_rect(width, height, &third);
        assert!(!rect_a.intersects(rect_b));
        assert!(!rect_b.intersects(rect_c));
        assert!(!rect_a.intersects(rect_c));

        let previous = [first.clone(), second.clone(), third.clone()];
        let mut edited = first.clone();
        edited.opacity = 0.4;
        let next = [edited, second.clone(), third.clone()];
        let mut previous_full = clean.clone();
        apply_dust_spots_f32(&mut previous_full, &previous);
        let mut next_full = clean.clone();
        apply_dust_spots_f32(&mut next_full, &next);
        for (name, rect) in [("A", rect_a), ("B", rect_b), ("C", rect_c)] {
            assert!(
                region_max_difference(&previous_full, &next_full, rect) > 1.0e-4,
                "editing A must propagate to {name}"
            );
        }
        let dirty_f32 = assert_dirty_update_matches_full_f32(
            &clean,
            &previous,
            &next,
            "edited clone chain f32",
        );
        assert_eq!(dirty_f32.len(), 3, "dirty={dirty_f32:?}");
        assert!(dirty_f32.contains(&rect_a));
        assert!(dirty_f32.contains(&rect_b));
        assert!(dirty_f32.contains(&rect_c));
        let clean_u16 = image_to_u16(&clean);
        let dirty_u16 = assert_dirty_update_matches_full_u16(
            &clean_u16,
            &previous,
            &next,
            "edited clone chain u16",
        );
        assert_eq!(dirty_u16.len(), 3, "dirty={dirty_u16:?}");
        assert!(dirty_u16.contains(&rect_a));
        assert!(dirty_u16.contains(&rect_b));
        assert!(dirty_u16.contains(&rect_c));

        // Deleting A shifts B to next[0]; B and then C must still propagate.
        let deleted_next = [second.clone(), third.clone()];
        let mut deleted_full = clean.clone();
        apply_dust_spots_f32(&mut deleted_full, &deleted_next);
        for (name, rect) in [("B", rect_b), ("C", rect_c)] {
            assert!(
                region_max_difference(&previous_full, &deleted_full, rect) > 1.0e-4,
                "deleting A must change {name}"
            );
        }
        let dirty_deleted_f32 = assert_dirty_update_matches_full_f32(
            &clean,
            &previous,
            &deleted_next,
            "deleted clone chain f32",
        );
        assert_eq!(dirty_deleted_f32.len(), 3, "dirty={dirty_deleted_f32:?}");
        assert!(dirty_deleted_f32.contains(&rect_a));
        assert!(dirty_deleted_f32.contains(&rect_b));
        assert!(dirty_deleted_f32.contains(&rect_c));
        let dirty_deleted_u16 = assert_dirty_update_matches_full_u16(
            &clean_u16,
            &previous,
            &deleted_next,
            "deleted clone chain u16",
        );
        assert_eq!(dirty_deleted_u16.len(), 3, "dirty={dirty_deleted_u16:?}");
        assert!(dirty_deleted_u16.contains(&rect_a));
        assert!(dirty_deleted_u16.contains(&rect_b));
        assert!(dirty_deleted_u16.contains(&rect_c));
    }

    #[test]
    fn dirty_rects_stay_target_only_and_skip_unrelated_spots() {
        let width = 200u32;
        let height = 120u32;
        let clean = textured_image(width, height);
        let mut first = spot(vec![[0.15, 0.2]], 0.05);
        first.id = "dirty-scope-a".to_string();
        first.mode = DustSpotMode::Clone;
        first.feather = 0.3;
        first.opacity = 1.0;
        first.source_offset = [0.1, 0.0];
        let mut second = spot(vec![[0.8, 0.8]], 0.05);
        second.id = "dirty-scope-unrelated".to_string();
        second.mode = DustSpotMode::Clone;
        second.feather = 0.3;
        second.opacity = 1.0;
        second.source_offset = [0.05, 0.05];
        let previous = [first.clone(), second.clone()];
        let mut edited = first.clone();
        edited.opacity = 0.4;
        let next = [edited.clone(), second.clone()];
        let rect_a = dust_spot_affected_rect(width, height, &edited);
        let rect_u = dust_spot_affected_rect(width, height, &second);
        assert!(!rect_a.intersects(rect_u));
        let dirty = dust_spots_dirty_rects(width, height, &previous, &next);
        assert_eq!(dirty, vec![rect_a], "unrelated spot must not be dirtied");
        assert_eq!(
            dirty[0].width as u64 * dirty[0].height as u64,
            rect_a.width as u64 * rect_a.height as u64,
            "dirty rect must stay the target rect without expanding to source regions"
        );
        assert_f32_images_close(
            &{
                let mut incremental = clean.clone();
                apply_dust_spots_f32(&mut incremental, &previous);
                apply_dust_spots_f32_region(&mut incremental, &clean, &next, dirty[0]);
                incremental
            },
            &{
                let mut full = clean.clone();
                apply_dust_spots_f32(&mut full, &next);
                full
            },
            1.0e-5,
            "unrelated spot scope",
        );
    }
}
