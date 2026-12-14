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
    id: String,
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
                id: spot.id.clone(),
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
    let target = spot_bounds_pixels(width, height, spot, [0.0, 0.0]);
    if spot.source_offset[0].abs() < 1.0e-6 && spot.source_offset[1].abs() < 1.0e-6 {
        target
    } else {
        target.union(spot_bounds_pixels(width, height, spot, spot.source_offset))
    }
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
    if bounds.is_empty() || !bounds.intersects(patch_rect) {
        return;
    }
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

const CONTENT_PATCH_RADIUS: i32 = 2;
const CONTENT_PATCH_SIZE: usize = (CONTENT_PATCH_RADIUS * 2 + 1) as usize;
const CONTENT_GRADIENT_WEIGHT: f32 = 0.5;
const CONTENT_DISTANCE_WEIGHT: f32 = 1.0e-3;
const CONTENT_SPATIAL_WEIGHT_SUM: f32 = 9.16;
const CONTENT_SPATIAL_WEIGHTS: [f32; CONTENT_PATCH_SIZE * CONTENT_PATCH_SIZE] = [
    0.0773, 0.2019, 0.2780, 0.2019, 0.0773, 0.2019, 0.5273, 0.7261, 0.5273, 0.2019, 0.2780, 0.7261,
    1.0, 0.7261, 0.2780, 0.2019, 0.5273, 0.7261, 0.5273, 0.2019, 0.0773, 0.2019, 0.2780, 0.2019,
    0.0773,
];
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

#[derive(Clone)]
struct ContentLevel {
    width: usize,
    height: usize,
    data: Vec<[f32; 3]>,
    hole: Vec<bool>,
    source_penalty: Vec<f32>,
    source_gradient: Vec<[f32; 2]>,
    source_valid: Vec<bool>,
    source_centers: Vec<[i32; 2]>,
}

#[derive(Clone, Copy)]
struct ContentTarget {
    x: i32,
    y: i32,
    index: usize,
}

struct ContentPrng {
    state: u64,
}

impl ContentPrng {
    fn new(seed: u64) -> Self {
        Self {
            state: if seed == 0 {
                0x9e37_79b9_7f4a_7c15
            } else {
                seed
            },
        }
    }

    fn next_u32(&mut self) -> u32 {
        let mut value = self.state;
        value ^= value << 13;
        value ^= value >> 7;
        value ^= value << 17;
        self.state = value;
        (value >> 32) as u32
    }

    fn range(&mut self, minimum: i32, maximum: i32) -> i32 {
        if maximum <= minimum {
            return minimum;
        }
        minimum + (self.next_u32() as i64 % (maximum - minimum + 1) as i64) as i32
    }
}

fn content_seed(id: &str, level: usize, x: i32, y: i32) -> u64 {
    let mut hash = 0xcbf2_9ce4_8422_2325u64;
    for byte in id.as_bytes() {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    for value in [level as u64, x as u32 as u64, y as u32 as u64] {
        hash ^= value;
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    hash
}

fn content_luma(value: [f32; 3]) -> f32 {
    value[0] * 0.2126 + value[1] * 0.7152 + value[2] * 0.0722
}

fn content_gradient(data: &[[f32; 3]], width: usize, height: usize) -> Vec<[f32; 2]> {
    let mut gradient = vec![[0.0f32; 2]; data.len()];
    if width < 3 || height < 3 {
        return gradient;
    }
    for y in 0..height {
        for x in 0..width {
            let left = x.saturating_sub(1);
            let right = (x + 1).min(width - 1);
            let up = y.saturating_sub(1);
            let down = (y + 1).min(height - 1);
            let index = y * width + x;
            gradient[index] = [
                (content_luma(data[y * width + right]) - content_luma(data[y * width + left]))
                    * 0.5,
                (content_luma(data[down * width + x]) - content_luma(data[up * width + x])) * 0.5,
            ];
        }
    }
    gradient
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

fn content_downsample(parent: &ContentLevel) -> ContentLevel {
    let width = ((parent.width + 1) / 2).max(1);
    let height = ((parent.height + 1) / 2).max(1);
    let mut data = vec![[0.0f32; 3]; width * height];
    let mut hole = vec![false; width * height];
    let mut source_penalty = vec![0.0f32; width * height];
    for y in 0..height {
        for x in 0..width {
            let mut sum = [0.0f32; 3];
            let mut known = 0u32;
            let mut any_hole = false;
            let mut maximum_penalty = 0.0f32;
            for dy in 0..2 {
                for dx in 0..2 {
                    let sx = x * 2 + dx;
                    let sy = y * 2 + dy;
                    if sx >= parent.width || sy >= parent.height {
                        continue;
                    }
                    let source = sy * parent.width + sx;
                    any_hole |= parent.hole[source];
                    maximum_penalty = maximum_penalty.max(parent.source_penalty[source]);
                    if !parent.hole[source] {
                        for channel in 0..3 {
                            sum[channel] += parent.data[source][channel];
                        }
                        known += 1;
                    }
                }
            }
            let target = y * width + x;
            if known > 0 {
                for channel in 0..3 {
                    data[target][channel] = sum[channel] / known as f32;
                }
            }
            // Conservative dilation keeps every accepted source patch free of
            // even a fraction of the unknown mask at coarser scales.
            hole[target] = any_hole;
            source_penalty[target] = maximum_penalty;
        }
    }
    let source_gradient = content_gradient(&data, width, height);
    ContentLevel {
        width,
        height,
        data,
        hole,
        source_penalty,
        source_gradient,
        source_valid: vec![false; width * height],
        source_centers: Vec::new(),
    }
}

fn content_prepare_sources(level: &mut ContentLevel) {
    let width = level.width;
    let height = level.height;
    if width < CONTENT_PATCH_SIZE || height < CONTENT_PATCH_SIZE {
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
    for y in CONTENT_PATCH_RADIUS as usize..height - CONTENT_PATCH_RADIUS as usize {
        for x in CONTENT_PATCH_RADIUS as usize..width - CONTENT_PATCH_RADIUS as usize {
            let x0 = x - CONTENT_PATCH_RADIUS as usize;
            let y0 = y - CONTENT_PATCH_RADIUS as usize;
            let x1 = x + CONTENT_PATCH_RADIUS as usize + 1;
            let y1 = y + CONTENT_PATCH_RADIUS as usize + 1;
            if hole_count(x0, y0, x1, y1) == 0 {
                let index = y * width + x;
                level.source_valid[index] = true;
                level.source_centers.push([x as i32, y as i32]);
            }
        }
    }
}

fn content_targets(level: &ContentLevel) -> Vec<ContentTarget> {
    let width = level.width;
    let height = level.height;
    if width < CONTENT_PATCH_SIZE || height < CONTENT_PATCH_SIZE {
        return Vec::new();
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
    let mut targets = Vec::new();
    for y in CONTENT_PATCH_RADIUS as usize..height - CONTENT_PATCH_RADIUS as usize {
        for x in CONTENT_PATCH_RADIUS as usize..width - CONTENT_PATCH_RADIUS as usize {
            let x0 = x - CONTENT_PATCH_RADIUS as usize;
            let y0 = y - CONTENT_PATCH_RADIUS as usize;
            let x1 = x + CONTENT_PATCH_RADIUS as usize + 1;
            let y1 = y + CONTENT_PATCH_RADIUS as usize + 1;
            let count = integral[y1 * stride + x1] + integral[y0 * stride + x0]
                - integral[y0 * stride + x1]
                - integral[y1 * stride + x0];
            if count > 0 {
                targets.push(ContentTarget {
                    x: x as i32,
                    y: y as i32,
                    index: y * width + x,
                });
            }
        }
    }
    targets
}

fn content_has_strong_source_edge(level: &ContentLevel) -> bool {
    level
        .source_gradient
        .iter()
        .any(|gradient| gradient[0].abs() + gradient[1].abs() > 0.08)
}

fn content_block_distance(
    level: &ContentLevel,
    target_image: &[[f32; 3]],
    target: ContentTarget,
    source_x: i32,
    source_y: i32,
    target_gradient: &[[f32; 2]],
    best_distance: f32,
) -> f32 {
    if !level.source_valid[source_y as usize * level.width + source_x as usize] {
        return f32::INFINITY;
    }
    let search_radius = level.width.max(level.height).max(1) as f32;
    let offset_x = source_x - target.x;
    let offset_y = source_y - target.y;
    let mut distance = CONTENT_DISTANCE_WEIGHT * (offset_x * offset_x + offset_y * offset_y) as f32
        / (search_radius * search_radius);
    for dy in -CONTENT_PATCH_RADIUS..=CONTENT_PATCH_RADIUS {
        for dx in -CONTENT_PATCH_RADIUS..=CONTENT_PATCH_RADIUS {
            let tx = target.x + dx;
            let ty = target.y + dy;
            let sx = source_x + dx;
            let sy = source_y + dy;
            let target_index = ty as usize * level.width + tx as usize;
            let source_index = sy as usize * level.width + sx as usize;
            let spatial = CONTENT_SPATIAL_WEIGHTS[(dy + CONTENT_PATCH_RADIUS) as usize
                * CONTENT_PATCH_SIZE
                + (dx + CONTENT_PATCH_RADIUS) as usize];
            let target_weight = if level.hole[target_index] { 1.0 } else { 2.5 };
            let target_value = target_image[target_index];
            let source_value = level.data[source_index];
            let mut color = 0.0f32;
            for channel in 0..3 {
                let delta = target_value[channel] - source_value[channel];
                color += delta * delta;
            }
            let target_grad = target_gradient[target_index];
            let source_grad = level.source_gradient[source_index];
            let gradient = (target_grad[0] - source_grad[0]).powi(2)
                + (target_grad[1] - source_grad[1]).powi(2);
            distance += spatial
                * (color * target_weight
                    + gradient * CONTENT_GRADIENT_WEIGHT
                    + level.source_penalty[source_index]);
            if distance >= best_distance {
                return distance;
            }
        }
    }
    distance
}

fn content_propagate(
    level: &ContentLevel,
    target_image: &[[f32; 3]],
    targets: &[ContentTarget],
    active: &[bool],
    inherited_init: &[bool],
    nnf: &mut [[i32; 2]],
    distances: &mut [f32],
    target_gradient: &[[f32; 2]],
    strong_edge: bool,
    reverse: bool,
    seed: u64,
) {
    let width = level.width as i32;
    let height = level.height as i32;
    let iterate = |index: usize| -> usize {
        if reverse {
            targets.len() - 1 - index
        } else {
            index
        }
    };
    for order in 0..targets.len() {
        let target = targets[iterate(order)];
        let index = target.index;
        let mut best_offset = nnf[index];
        let mut best_distance = content_block_distance(
            level,
            target_image,
            target,
            target.x + best_offset[0],
            target.y + best_offset[1],
            target_gradient,
            f32::INFINITY,
        );
        let neighbors = if reverse {
            [[target.x + 1, target.y], [target.x, target.y + 1]]
        } else {
            [[target.x - 1, target.y], [target.x, target.y - 1]]
        };
        for [nx, ny] in neighbors {
            if nx < 0 || ny < 0 || nx >= width || ny >= height {
                continue;
            }
            let neighbor_index = ny as usize * level.width + nx as usize;
            if !active[neighbor_index] {
                continue;
            }
            let neighbor_offset = nnf[neighbor_index];
            let candidate_x = target.x + neighbor_offset[0];
            let candidate_y = target.y + neighbor_offset[1];
            let candidate_distance = content_block_distance(
                level,
                target_image,
                target,
                candidate_x,
                candidate_y,
                target_gradient,
                best_distance / 0.97,
            );
            if candidate_distance * 0.97 < best_distance {
                best_distance = candidate_distance;
                best_offset = [candidate_x - target.x, candidate_y - target.y];
            }
        }
        if !level.source_centers.is_empty() {
            let mut prng = ContentPrng::new(
                seed ^ (index as u64).wrapping_mul(0x9e37_79b9_7f4a_7c15)
                    ^ if reverse { 0xd1b5_4a32_d192_ed03 } else { 0 },
            );
            let search_cap = if inherited_init[index] { 16 } else { 64 };
            let mut radius = width.max(height).clamp(1, search_cap);
            while radius > 0 {
                if strong_edge {
                    // A long eave or frame edge can only be continued from a
                    // source farther along the same line. The local random
                    // search alone rarely proposes that jump.
                    for (candidate_x, candidate_y) in [
                        (target.x, target.y - radius),
                        (target.x, target.y + radius),
                        (target.x - radius, target.y),
                        (target.x + radius, target.y),
                    ] {
                        if candidate_x - CONTENT_PATCH_RADIUS < 0
                            || candidate_y - CONTENT_PATCH_RADIUS < 0
                            || candidate_x + CONTENT_PATCH_RADIUS >= width
                            || candidate_y + CONTENT_PATCH_RADIUS >= height
                        {
                            continue;
                        }
                        let candidate_distance = content_block_distance(
                            level,
                            target_image,
                            target,
                            candidate_x,
                            candidate_y,
                            target_gradient,
                            best_distance,
                        );
                        if candidate_distance < best_distance {
                            best_distance = candidate_distance;
                            best_offset = [candidate_x - target.x, candidate_y - target.y];
                        }
                    }
                }
                for _ in 0..1 {
                    let candidate_x = target.x + best_offset[0] + prng.range(-radius, radius);
                    let candidate_y = target.y + best_offset[1] + prng.range(-radius, radius);
                    if candidate_x - CONTENT_PATCH_RADIUS < 0
                        || candidate_y - CONTENT_PATCH_RADIUS < 0
                        || candidate_x + CONTENT_PATCH_RADIUS >= width
                        || candidate_y + CONTENT_PATCH_RADIUS >= height
                    {
                        continue;
                    }
                    let candidate_distance = content_block_distance(
                        level,
                        target_image,
                        target,
                        candidate_x,
                        candidate_y,
                        target_gradient,
                        best_distance,
                    );
                    if candidate_distance < best_distance {
                        best_distance = candidate_distance;
                        best_offset = [candidate_x - target.x, candidate_y - target.y];
                    }
                }
                radius /= 2;
            }
        }
        nnf[index] = best_offset;
        distances[index] = best_distance;
    }
}

fn content_vote(
    level: &ContentLevel,
    targets: &[ContentTarget],
    nnf: &[[i32; 2]],
    distances: &[f32],
    synth: &mut [[f32; 3]],
    sharp: bool,
) {
    let mut color_sum = vec![[0.0f64; 3]; synth.len()];
    let mut weight_sum = vec![0.0f64; synth.len()];
    let mut finite_distances: Vec<f32> = targets
        .iter()
        .filter_map(|target| {
            let distance = distances[target.index];
            distance.is_finite().then_some(distance)
        })
        .collect();
    let reference_distance = if finite_distances.is_empty() {
        1.0e-4
    } else {
        let index = finite_distances.len() / 4;
        *finite_distances
            .select_nth_unstable_by(index, f32::total_cmp)
            .1
    };
    // The 25th percentile tracks the local match scale without letting one
    // high-contrast outlier flatten a clean sky or underflow a textured edge.
    let per_sample_error = reference_distance.max(1.0e-7) / CONTENT_SPATIAL_WEIGHT_SUM;
    let sigma_squared = if sharp {
        (per_sample_error * 0.35).clamp(5.0e-3, 0.02)
    } else {
        (per_sample_error * 2.0).clamp(1.0e-2, 0.08)
    };
    for target in targets {
        let distance = distances[target.index];
        if !distance.is_finite() {
            continue;
        }
        let confidence =
            (-distance / CONTENT_SPATIAL_WEIGHT_SUM / (2.0 * sigma_squared)).exp() as f64;
        if confidence <= 1.0e-12 {
            continue;
        }
        let offset_x = nnf[target.index][0];
        let offset_y = nnf[target.index][1];
        for dy in -CONTENT_PATCH_RADIUS..=CONTENT_PATCH_RADIUS {
            for dx in -CONTENT_PATCH_RADIUS..=CONTENT_PATCH_RADIUS {
                let tx = target.x + dx;
                let ty = target.y + dy;
                let target_index = ty as usize * level.width + tx as usize;
                if !level.hole[target_index] {
                    continue;
                }
                let source_x = (target.x + offset_x + dx) as usize;
                let source_y = (target.y + offset_y + dy) as usize;
                let source_index = source_y * level.width + source_x;
                let spatial = CONTENT_SPATIAL_WEIGHTS[(dy + CONTENT_PATCH_RADIUS) as usize
                    * CONTENT_PATCH_SIZE
                    + (dx + CONTENT_PATCH_RADIUS) as usize] as f64;
                let weight = confidence * spatial;
                if sharp {
                    if weight > weight_sum[target_index] {
                        weight_sum[target_index] = weight;
                        for channel in 0..3 {
                            color_sum[target_index][channel] =
                                level.data[source_index][channel] as f64;
                        }
                    }
                } else {
                    for channel in 0..3 {
                        color_sum[target_index][channel] +=
                            level.data[source_index][channel] as f64 * weight;
                    }
                    weight_sum[target_index] += weight;
                }
            }
        }
    }
    for index in 0..synth.len() {
        if !level.hole[index] || weight_sum[index] <= 1.0e-9 {
            continue;
        }
        for channel in 0..3 {
            synth[index][channel] = if sharp {
                color_sum[index][channel] as f32
            } else {
                (color_sum[index][channel] / weight_sum[index]) as f32
            };
        }
    }
}

fn content_harmonic_fill(level: &ContentLevel, synth: &mut [[f32; 3]], iterations: usize) {
    let mut known_sum = [0.0f64; 3];
    let mut known_count = 0u64;
    for index in 0..level.data.len() {
        if !level.hole[index] {
            for channel in 0..3 {
                known_sum[channel] += level.data[index][channel] as f64;
            }
            known_count += 1;
        }
    }
    let mean = if known_count == 0 {
        [0.0f32; 3]
    } else {
        std::array::from_fn(|channel| (known_sum[channel] / known_count as f64) as f32)
    };
    for index in 0..synth.len() {
        if level.hole[index] {
            synth[index] = mean;
        }
    }
    let width = level.width;
    let height = level.height;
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
                            sum[channel] += synth[ny * width + nx][channel];
                        }
                        count += 1.0;
                    }
                    if count == 0.0 {
                        continue;
                    }
                    for channel in 0..3 {
                        let target = sum[channel] / count;
                        synth[index][channel] += 1.60 * (target - synth[index][channel]);
                    }
                }
            }
        }
    }
}

fn content_upsample(
    source: &[[f32; 3]],
    source_width: usize,
    source_height: usize,
    width: usize,
    height: usize,
) -> Vec<[f32; 3]> {
    let mut result = vec![[0.0f32; 3]; width * height];
    for y in 0..height {
        for x in 0..width {
            let sx = (x as f32 * 0.5).clamp(0.0, source_width.saturating_sub(1) as f32);
            let sy = (y as f32 * 0.5).clamp(0.0, source_height.saturating_sub(1) as f32);
            let x0 = sx.floor() as usize;
            let y0 = sy.floor() as usize;
            let x1 = (x0 + 1).min(source_width - 1);
            let y1 = (y0 + 1).min(source_height - 1);
            let tx = sx - x0 as f32;
            let ty = sy - y0 as f32;
            for channel in 0..3 {
                let top = source[y0 * source_width + x0][channel]
                    + (source[y0 * source_width + x1][channel]
                        - source[y0 * source_width + x0][channel])
                        * tx;
                let bottom = source[y1 * source_width + x0][channel]
                    + (source[y1 * source_width + x1][channel]
                        - source[y1 * source_width + x0][channel])
                        * tx;
                result[y * width + x][channel] = top + (bottom - top) * ty;
            }
        }
    }
    result
}

fn content_poisson_polish(level: &ContentLevel, synth: &mut [[f32; 3]]) {
    let width = level.width;
    let height = level.height;
    if width < 3 || height < 3 {
        return;
    }
    let mut laplacian = vec![[0.0f32; 3]; synth.len()];
    let mut red_indices = Vec::new();
    let mut black_indices = Vec::new();
    for y in 1..height - 1 {
        for x in 1..width - 1 {
            let index = y * width + x;
            if !level.hole[index] {
                continue;
            }
            if (x + y) % 2 == 0 {
                red_indices.push(index);
            } else {
                black_indices.push(index);
            }
            for channel in 0..3 {
                laplacian[index][channel] = synth[index - 1][channel]
                    + synth[index + 1][channel]
                    + synth[index - width][channel]
                    + synth[index + width][channel]
                    - 4.0 * synth[index][channel];
            }
        }
    }
    for _ in 0..35 {
        for indices in [&red_indices, &black_indices] {
            for &index in indices {
                for channel in 0..3 {
                    let target = (synth[index - 1][channel]
                        + synth[index + 1][channel]
                        + synth[index - width][channel]
                        + synth[index + width][channel]
                        - laplacian[index][channel])
                        * 0.25;
                    synth[index][channel] += 1.55 * (target - synth[index][channel]);
                }
            }
        }
    }
}

fn apply_content_aware_heal_spot(
    patch: &mut ImageBuffer<Rgb<f32>, Vec<f32>>,
    clean: &ImageBuffer<Rgb<f32>, Vec<f32>>,
    patch_rect: DustPixelRect,
    spot: &PreparedSpot,
) {
    let image_width = clean.width().max(1);
    let image_height = clean.height().max(1);
    let target_bounds = prepared_spot_bounds(image_width, image_height, spot);
    if target_bounds.is_empty() || !target_bounds.intersects(patch_rect) {
        return;
    }
    let margin = (spot.outer_radius * 3.5).clamp(28.0, 96.0).ceil() as u32;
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
                *clean.get_pixel(global_x, global_y)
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
    let mut levels = Vec::new();
    let source_gradient = content_gradient(&data, width, height);
    let mut base = ContentLevel {
        width,
        height,
        data,
        hole,
        source_penalty,
        source_gradient,
        source_valid: vec![false; count],
        source_centers: Vec::new(),
    };
    content_prepare_sources(&mut base);
    levels.push(base);
    let mut level_count = 1usize;
    let mut coarse_radius = spot.outer_radius;
    while level_count < 4 && coarse_radius > 6.0 {
        let next = content_downsample(levels.last().unwrap());
        coarse_radius *= 0.5;
        levels.push(next);
        level_count += 1;
    }
    for level in levels.iter_mut().skip(1) {
        content_prepare_sources(level);
    }

    let last_level = levels.len() - 1;
    let mut synth = levels[last_level].data.clone();
    content_harmonic_fill(&levels[last_level], &mut synth, 45);
    let mut level_synth = vec![[0.0f32; 3]; 0];
    let mut previous_nnf: Vec<[i32; 2]> = Vec::new();
    let mut previous_size = (0usize, 0usize);
    for level_index in (0..=last_level).rev() {
        let current_synth = if level_index == last_level {
            std::mem::take(&mut synth)
        } else {
            let parent = &levels[level_index + 1];
            let mut upsampled = content_upsample(
                &level_synth,
                parent.width,
                parent.height,
                levels[level_index].width,
                levels[level_index].height,
            );
            for index in 0..upsampled.len() {
                if !levels[level_index].hole[index] {
                    upsampled[index] = levels[level_index].data[index];
                }
            }
            upsampled
        };
        level_synth = current_synth;
        let level = &levels[level_index];
        let targets = content_targets(level);
        if targets.is_empty() || level.source_centers.is_empty() {
            previous_nnf.clear();
            previous_size = (0, 0);
            continue;
        }
        let mut active = vec![false; level.data.len()];
        for target in &targets {
            active[target.index] = true;
        }
        let mut nnf = vec![[0i32; 2]; level.data.len()];
        let mut distances = vec![f32::INFINITY; level.data.len()];
        let mut inherited_init = vec![false; level.data.len()];
        let initial_gradient = content_gradient(&level_synth, level.width, level.height);
        for target in &targets {
            let mut initialised = false;
            if !previous_nnf.is_empty() && previous_size.0 > 0 && previous_size.1 > 0 {
                let coarse_x = (target.x as usize / 2).min(previous_size.0.saturating_sub(1));
                let coarse_y = (target.y as usize / 2).min(previous_size.1.saturating_sub(1));
                let offset = previous_nnf[coarse_y * previous_size.0 + coarse_x];
                let source_x = target.x + offset[0] * 2;
                let source_y = target.y + offset[1] * 2;
                if source_x >= CONTENT_PATCH_RADIUS
                    && source_y >= CONTENT_PATCH_RADIUS
                    && source_x < level.width as i32 - CONTENT_PATCH_RADIUS
                    && source_y < level.height as i32 - CONTENT_PATCH_RADIUS
                    && level.source_valid[source_y as usize * level.width + source_x as usize]
                {
                    nnf[target.index] = [source_x - target.x, source_y - target.y];
                    inherited_init[target.index] = true;
                    initialised = true;
                }
            }
            if !initialised {
                let mut prng =
                    ContentPrng::new(content_seed(&spot.id, level_index, target.x, target.y));
                let mut best_source = level.source_centers[0];
                let mut best_distance = f32::INFINITY;
                for _ in 0..4 {
                    let source =
                        level.source_centers[prng.next_u32() as usize % level.source_centers.len()];
                    let distance = content_block_distance(
                        level,
                        &level_synth,
                        *target,
                        source[0],
                        source[1],
                        &initial_gradient,
                        best_distance,
                    );
                    if distance < best_distance {
                        best_distance = distance;
                        best_source = source;
                    }
                }
                nnf[target.index] = [best_source[0] - target.x, best_source[1] - target.y];
            }
        }
        let strong_edge = content_has_strong_source_edge(level);
        let iterations = if level_index == 0 {
            if strong_edge {
                3
            } else {
                2
            }
        } else if level_index == last_level {
            4
        } else {
            3
        };
        for iteration in 0..iterations {
            let target_gradient = content_gradient(&level_synth, level.width, level.height);
            let seed = content_seed(&spot.id, level_index + iteration * 17, 0, 0);
            content_propagate(
                level,
                &level_synth,
                &targets,
                &active,
                &inherited_init,
                &mut nnf,
                &mut distances,
                &target_gradient,
                strong_edge,
                false,
                seed,
            );
            content_propagate(
                level,
                &level_synth,
                &targets,
                &active,
                &inherited_init,
                &mut nnf,
                &mut distances,
                &target_gradient,
                strong_edge,
                true,
                seed,
            );
            let sharp = level_index == 0 && iteration + 1 == iterations;
            content_vote(level, &targets, &nnf, &distances, &mut level_synth, sharp);
        }
        if level_index == 0 {
            content_poisson_polish(level, &mut level_synth);
        }
        previous_nnf = nnf;
        previous_size = (level.width, level.height);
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
                std::array::from_fn(|channel| dust_exp(level_synth[index][channel]));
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
    clean: &ImageBuffer<Rgb<f32>, Vec<f32>>,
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
    clean: &ImageBuffer<Rgb<f32>, Vec<f32>>,
    clean_origin: [u32; 2],
    patch_rect: DustPixelRect,
    spot: &PreparedSpot,
) {
    let width = clean.width().max(1);
    let height = clean.height().max(1);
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
            fixed[index] = !inside[index]
                || global_x == 0
                || global_y == 0
                || global_x + 1 == width
                || global_y + 1 == height
                || x == 0
                || y == 0
                || x + 1 == bounds.width
                || y + 1 == bounds.height;
            if fixed[index] {
                let pixel = clean.get_pixel(global_x, global_y).0;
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
                    values[index] = dust_log(clean.get_pixel(global_x, global_y).0[channel]);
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
        let bounds = prepared_spot_bounds(clean.width(), clean.height(), spot);
        if !bounds.intersects(clipped) {
            continue;
        }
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
    fn push(&mut self, image: &ImageBuffer<Rgb<f32>, Vec<f32>>, x: u32, y: u32) {
        let width = image.width().max(1);
        let height = image.height().max(1);
        let value = luma(image.get_pixel(x, y).0);
        self.luma.push(value);
        self.chroma_red.push(image.get_pixel(x, y).0[0] - value);
        self.chroma_blue.push(image.get_pixel(x, y).0[2] - value);
        let left = luma(image.get_pixel(x.saturating_sub(1), y).0);
        let right = luma(image.get_pixel((x + 1).min(width - 1), y).0);
        let up = luma(image.get_pixel(x, y.saturating_sub(1)).0);
        let down = luma(image.get_pixel(x, (y + 1).min(height - 1)).0);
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

fn accumulate_patch_disc(
    accumulator: &mut DustSampleAccumulator,
    image: &ImageBuffer<Rgb<f32>, Vec<f32>>,
    center_x: f32,
    center_y: f32,
    radius: f32,
) -> bool {
    let width = image.width() as f32;
    let height = image.height() as f32;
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

fn candidate_patch_statistics(
    image: &ImageBuffer<Rgb<f32>, Vec<f32>>,
    points: &[[f32; 2]],
    radius_pixels: f32,
) -> Option<DustPatchStatistics> {
    let width = image.width();
    let height = image.height();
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

fn ring_patch_statistics(
    image: &ImageBuffer<Rgb<f32>, Vec<f32>>,
    points: &[[f32; 2]],
    inner_radius: f32,
    outer_radius: f32,
) -> Option<DustPatchStatistics> {
    let width = image.width().max(1);
    let height = image.height().max(1);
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
pub fn suggest_dust_source(image: &ImageBuffer<Rgb<f32>, Vec<f32>>, spot: &DustSpot) -> [f32; 2] {
    if image.width() < 4 || image.height() < 4 || spot.points.is_empty() {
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
        let clean_variance = local_luma_variance(&clean, center[0], center[1], 10.0, 20.0);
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
        eprintln!(
            "[dust benchmark] content-aware 4K radius=12: {single_ms:.2} ms rect={single_rect:?}; 200px stroke: {stroke_ms:.2} ms rect={stroke_rect:?}"
        );
        assert!(!single_patch.pixels().next().is_none());
        assert!(!stroke_patch.pixels().next().is_none());
        let (single_limit, stroke_limit) = if cfg!(debug_assertions) {
            (350.0, 900.0)
        } else {
            (10.0, 35.0)
        };
        assert!(
            single_ms < single_limit,
            "4K content-aware single point took {single_ms:.2} ms (limit {single_limit} ms)"
        );
        assert!(
            stroke_ms < stroke_limit,
            "4K content-aware 200 px stroke took {stroke_ms:.2} ms (limit {stroke_limit} ms)"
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

    #[test]
    fn zero_offset_heal_dirty_rect_is_only_the_target_mask() {
        let mut auto = spot(vec![[0.4, 0.5]], 0.05);
        auto.source_offset = [0.0, 0.0];
        let mut manual = auto.clone();
        manual.source_offset = [0.18, 0.0];
        let auto_rect = dust_spot_affected_rect(800, 600, &auto);
        let manual_rect = dust_spot_affected_rect(800, 600, &manual);
        assert!(auto_rect.width > 0 && auto_rect.height > 0);
        assert!(
            manual_rect.width > auto_rect.width,
            "a manual source offset must still expand the dirty rect: auto={auto_rect:?} manual={manual_rect:?}"
        );
    }
}
