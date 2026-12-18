use image::{DynamicImage, GenericImageView, GrayImage, RgbImage};
use imageproc::contours::find_contours_with_threshold;
use imageproc::contrast::{otsu_level, threshold};
use imageproc::edges::canny;
use imageproc::filter::gaussian_blur_f32;
use imageproc::geometry::{approximate_polygon_dp, arc_length};
use imageproc::gradients::{horizontal_sobel, vertical_sobel};
use imageproc::point::Point;
use serde::Serialize;

const MIN_AREA_RATIO: f64 = 0.025;
const MAX_AREA_RATIO: f64 = 0.98;
const MAX_SIDE_RATIO: f64 = 6.0;
const MAX_DIAGONAL_RATIO: f64 = 3.0;
const MIN_GRADIENT_PROMINENCE: f64 = 1.22;
const MIN_GATE_ASPECT_SCORE: f64 = 0.95;
const MAX_PROJECTION_CANDIDATES: usize = 8;
const OUTER_REBATE_MIN_FRACTION: f64 = 0.08;
const MAX_ANALYSIS_EDGE: u32 = 640;
const WORKING_EDGE: u32 = 1024;
const AUTO_LONG_EDGE_INSET: f32 = 0.02;
const AUTO_SHORT_EDGE_INSET: f32 = 0.01;
const STANDARD_FRAME_ASPECTS: [f64; 6] =
    [3.0 / 2.0, 1.0, 4.0 / 3.0, 6.0 / 7.0, 6.0 / 9.0, 65.0 / 24.0];
const ASPECT_SCORE_SIGMA: f64 = 0.20;
const ROLL_PRIOR_WINDOW: f32 = 0.05;
const ROLL_PRIOR_INSET: f32 = 0.01;
const SOURCE_PRIOR_INSET: f32 = 0.01;

/// Gate refinement: how far inward (as a fraction of the edge's own span) a
/// rebate walk may travel before it is declared a misdetection.
const REFINE_MAX_INSET_FRACTION: f32 = 0.20;
/// The zone between the film edge and the gate that the walk may cross before
/// the base-like run has to start. Dense edge lines sit directly inside a
/// film-boundary quad and must not stop the walk on their own.
const REFINE_SKIP_LIMIT_FRACTION: f32 = 0.06;
/// A rebate run shorter than this fraction of the span is picture content that
/// happens to be uniform, not film base, so the edge keeps its original line.
const REFINE_MIN_RUN_FRACTION: f32 = 0.008;
/// Median per-channel colour distance (0-255) below which a line still reads
/// as the same base-like material as the boundary band. Rebate-to-picture
/// transitions are gradual, so this sits below the mid-transition distance;
/// the render-side clip tolerates a few pixels of residue.
const REFINE_MATCH_MAX_DISTANCE: f32 = 8.0;
/// Consecutive mismatching samples that end a matching run. Small enough to
/// keep the gate's own frame line inside the area, large enough to survive
/// thin rebate markings such as edge print.
const REFINE_RUN_BREAK_SAMPLES: u32 = 3;
/// Sample positions along the edge are kept away from the corners, where the
/// neighbouring sides' rebate mixes into the measurement.
const REFINE_EDGE_SPAN_TRIM: f32 = 0.08;

#[derive(Clone, Copy)]
struct FittedLine {
    /// Dependent coordinate = slope * independent coordinate + intercept.
    slope: f64,
    intercept: f64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum DetectionConfidence {
    High,
    Low,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct FilmBorderDetection {
    /// Normalized [top-left, top-right, bottom-right, bottom-left] coordinates.
    pub points: [[f32; 2]; 4],
    pub confidence: DetectionConfidence,
    pub status: &'static str,
}

#[derive(Clone, Debug, PartialEq)]
pub struct FilmAreaPrior {
    /// Median of the samples, normalized like a detected film area.
    pub points: [[f32; 2]; 4],
    pub sample_count: usize,
    /// A source-file containment prior is already inside every known selection
    /// for that file, so detection must not expand back out of it.
    pub safe_envelope: bool,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct FilmAreaPriorSample {
    pub points: [[f32; 2]; 4],
    pub confirmed: bool,
    pub confidence: DetectionConfidence,
}

/// Polarity of the scanned film. The frame-area networks were trained on
/// negative film (a dense picture inside a lighter rebate). Positive
/// (reversal/slide) film is the photographic inverse: the picture is bright
/// and the clear rebate is dark. Routing positive inputs through the same
/// negative-domain pipeline after a photometric inversion keeps both domains
/// on one geometry and one set of weights.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FilmGatePolarity {
    Negative,
    Positive,
}

impl FilmGatePolarity {
    pub fn is_positive(self) -> bool {
        matches!(self, Self::Positive)
    }
}

/// Geometry and search tolerances for the film-area detector.
///
/// These are deliberately independent of one camera holder. The 135 strip
/// height prior is derived from the measured sprocket pitch and hole-row
/// distance instead of a fixed holder ratio, and every search margin can be
/// overridden by callers that target unusual scanners or holders.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct FilmGateTuning {
    /// working image long edge used by the gate and strip searches
    pub gate_working_edge: u32,
    /// block size of the coarse step-search plane
    pub gate_block: usize,
    /// half-width of the bright-outside/dark-inside step operator
    pub gate_step_width: usize,
    /// maximum luma contribution of one step sample
    pub gate_step_cap: f32,
    /// picture width range as a share of the working image width
    pub gate_min_width: f64,
    pub gate_max_width: f64,
    /// relative aspect tolerance around each film-format prior
    pub gate_aspect_tolerance: f64,
    /// minimum picture height as a share of the working image height
    pub gate_min_height_ratio: f64,
    /// ranked picture boxes kept for verifier / scorer evaluation
    pub gate_ranked_boxes: usize,
    /// number of best-ranked boxes allowed to pass the corner verifier
    pub gate_verified_boxes: usize,
    /// smallest luma step that can snap a box side onto the picture edge
    pub gate_snap_min_step: f32,
    /// 135 hole pitches spanning the standard 24 mm picture height
    pub sprocket_pitches_per_picture: f64,
    /// minimum regular hole count along one sprocket line
    pub sprocket_min_holes: usize,
    /// relative pitch tolerance while finding a regular hole train
    pub sprocket_pitch_tolerance: f32,
    /// minimum luma contrast between the hole light and the film between holes
    pub sprocket_min_contrast: f32,
    /// minimum hole-row depth as a share of one pitch
    pub sprocket_min_row_depth: f32,
    /// minimum separation of the two sprocket rows as a share of image width
    pub strip_min_row_gap: f64,
    /// relative width tolerance of the 1-D side network's pair search
    pub strip_width_tolerance: f64,
    /// how far a long side may snap from its physical prior, in row gaps
    pub strip_snap_radius: f64,
    /// relative window around the measured strip picture-height prior
    pub strip_height_ratio_tolerance: f64,
    /// fallback height share when the sprocket pitch cannot be measured
    pub strip_default_height_ratio: f64,
    /// radius of the local-contrast normalizer on the working plane; 0 disables
    pub local_contrast_radius: usize,
    /// blend factor of the local-contrast normalizer, in [0, 1]
    pub local_contrast_strength: f32,
}

impl Default for FilmGateTuning {
    fn default() -> Self {
        Self {
            gate_working_edge: 640,
            gate_block: 4,
            gate_step_width: 2,
            gate_step_cap: 24.0,
            gate_min_width: 0.32,
            gate_max_width: 0.97,
            gate_aspect_tolerance: 0.06,
            gate_min_height_ratio: 0.22,
            gate_ranked_boxes: 12,
            gate_verified_boxes: 2,
            gate_snap_min_step: 3.0,
            // Physical 135 specification: a 24 mm picture spans 24 / 4.75
            // perforation pitches. The holder itself is not encoded here.
            sprocket_pitches_per_picture: 24.0 / 4.75,
            sprocket_min_holes: 4,
            sprocket_pitch_tolerance: 0.22,
            sprocket_min_contrast: 20.0,
            sprocket_min_row_depth: 0.35,
            strip_min_row_gap: 0.38,
            strip_width_tolerance: 0.04,
            strip_snap_radius: 0.07,
            strip_height_ratio_tolerance: 0.08,
            strip_default_height_ratio: 0.86,
            local_contrast_radius: 24,
            local_contrast_strength: 0.35,
        }
    }
}

impl FilmBorderDetection {
    pub fn fallback() -> Self {
        fallback_frame(16, 16, None)
    }

    fn fallback_for_frame(width: u32, height: u32, roll_format: Option<&str>) -> Self {
        fallback_frame(width, height, roll_format)
    }
}

fn fallback_frame(width: u32, height: u32, roll_format: Option<&str>) -> FilmBorderDetection {
    let recorded_aspect = roll_format.and_then(expected_frame_aspect);
    let frame_aspect = recorded_aspect
        .map(|aspect| {
            let aspect = aspect as f32;
            if width >= height {
                aspect.max(1.0 / aspect)
            } else {
                aspect.min(1.0 / aspect)
            }
        })
        .unwrap_or(1.5);
    let (frame_width, frame_height) = if frame_aspect >= 1.0 {
        (0.8, 0.8 / frame_aspect)
    } else {
        (0.8 * frame_aspect, 0.8)
    };
    let left = (1.0 - frame_width) * 0.5;
    let top = (1.0 - frame_height) * 0.5;
    let right = left + frame_width;
    let bottom = top + frame_height;
    FilmBorderDetection {
        points: [[left, top], [right, top], [right, bottom], [left, bottom]],
        confidence: DetectionConfidence::Low,
        status: "fallback_safe",
    }
}

/// Detect a film gate from a cached thumbnail. This function never opens the
/// source image and therefore cannot trigger a RAW decode.
pub fn detect_film_border(thumbnail: &DynamicImage) -> FilmBorderDetection {
    detect_film_border_with_options(thumbnail, None, None, None)
}

/// Detect a film gate with an optional Roll format hint. The format only
/// changes candidate weighting and confidence; an unusual but visually strong
/// candidate is never discarded.
pub fn detect_film_border_with_format(
    thumbnail: &DynamicImage,
    roll_format: Option<&str>,
) -> FilmBorderDetection {
    detect_film_border_with_options(thumbnail, roll_format, None, None)
}

/// Detect with an explicit polarity. Callers that already resolved the frame
/// or Roll polarity avoid the automatic border/centre estimate.
pub fn detect_film_border_with_polarity(
    thumbnail: &DynamicImage,
    roll_format: Option<&str>,
    polarity: FilmGatePolarity,
) -> FilmBorderDetection {
    detect_film_border_with_options(thumbnail, roll_format, Some(polarity), None)
}

/// Detect with explicit polarity and custom geometry/search tuning.
pub fn detect_film_border_with_options(
    thumbnail: &DynamicImage,
    roll_format: Option<&str>,
    polarity: Option<FilmGatePolarity>,
    tuning: Option<&FilmGateTuning>,
) -> FilmBorderDetection {
    let tuning = tuning.copied().unwrap_or_default();
    let (width, height) = thumbnail.dimensions();
    if width < 16 || height < 16 {
        return FilmBorderDetection::fallback_for_frame(width, height, roll_format);
    }
    match polarity {
        Some(polarity) => detect_film_border_in_polarity(thumbnail, roll_format, polarity, &tuning),
        None => {
            let (estimated, strong) = estimate_film_gate_polarity(thumbnail);
            let first = detect_film_border_in_polarity(thumbnail, roll_format, estimated, &tuning);
            if strong && first.confidence == DetectionConfidence::High {
                return first;
            }
            let other_polarity = match estimated {
                FilmGatePolarity::Negative => FilmGatePolarity::Positive,
                FilmGatePolarity::Positive => FilmGatePolarity::Negative,
            };
            let second =
                detect_film_border_in_polarity(thumbnail, roll_format, other_polarity, &tuning);
            choose_polarity_detection(first, second, strong.then_some(estimated))
        }
    }
}

fn detect_film_border_in_polarity(
    thumbnail: &DynamicImage,
    roll_format: Option<&str>,
    polarity: FilmGatePolarity,
    tuning: &FilmGateTuning,
) -> FilmBorderDetection {
    let (width, height) = thumbnail.dimensions();
    if width < 16 || height < 16 {
        return FilmBorderDetection::fallback_for_frame(width, height, roll_format);
    }
    let working = gate_working_rgb(thumbnail, tuning);
    let original_luma = working.as_ref().map(working_luma);
    let rows = original_luma
        .as_ref()
        .map(|luma| sprocket_rows(luma, tuning))
        .unwrap_or_default();

    // A 135 strip's picture comes from its sprocket rows. Unless the corner
    // verifier vouches for it, a High from the generic search below goes first.
    let strip = working.as_ref().and_then(|working| {
        detect_strip_picture_with_parts(working, &rows, roll_format, polarity, tuning)
    });
    if let Some(detection) = &strip {
        if detection.confidence == DetectionConfidence::High {
            return detection.clone();
        }
    }

    // Format-prior box search with the lightweight corner verifier. It is
    // trusted only when all four corners are verified; otherwise the gradient
    // search gets its turn.
    let gate = working.as_ref().and_then(|working| {
        detect_gate_box_with_parts(
            working,
            original_luma.as_ref()?,
            &rows,
            roll_format,
            polarity,
            tuning,
        )
    });
    if let Some((gate, true)) = &gate {
        return gate_detection(gate, DetectionConfidence::High);
    }

    let working_gray = if working
        .as_ref()
        .is_some_and(|working| working.width().max(working.height()) <= tuning.gate_working_edge)
    {
        // Small embedded previews keep their native analysis scale; upscaling
        // is only needed by the 640-edge gate search weights.
        Some(analysis_grayscale(thumbnail))
    } else {
        working
            .as_ref()
            .map(|working| DynamicImage::ImageRgb8(working.clone()).to_luma8())
    };
    let gradient = match working_gray.as_ref() {
        Some(gray) => detect_gradient_border_from_gray(gray, roll_format, polarity, thumbnail),
        None => detect_gradient_border(thumbnail, roll_format, polarity),
    };
    if gradient.confidence == DetectionConfidence::High
        && (gradient_is_verified_with_working(
            working.as_ref(),
            thumbnail,
            &gradient,
            polarity,
            tuning,
        ) || match working_gray.as_ref() {
            Some(gray) => surround_is_uniform_from_gray(gray, &gradient),
            None => surround_is_uniform(thumbnail, &gradient),
        })
    {
        return gradient;
    }
    if let Some(detection) = strip {
        return detection;
    }
    if let Some((gate, _)) = &gate {
        return gate_detection(gate, DetectionConfidence::Low);
    }
    FilmBorderDetection {
        confidence: DetectionConfidence::Low,
        ..gradient
    }
}

fn detect_gradient_border(
    thumbnail: &DynamicImage,
    roll_format: Option<&str>,
    polarity: FilmGatePolarity,
) -> FilmBorderDetection {
    let gray = analysis_grayscale(thumbnail);
    detect_gradient_border_from_gray(&gray, roll_format, polarity, thumbnail)
}

fn detect_gradient_border_from_gray(
    gray: &GrayImage,
    roll_format: Option<&str>,
    polarity: FilmGatePolarity,
    thumbnail: &DynamicImage,
) -> FilmBorderDetection {
    let preferred_aspect = roll_format.and_then(expected_frame_aspect);
    let (width, height) = gray.dimensions();
    // The gradient and contour searches expect a dense picture on a brighter
    // base. A positive frame is inverted here, after the geometry/scale is
    // fixed, so its returned coordinates remain in the original frame.
    let inverted;
    let gray = if polarity.is_positive() {
        inverted = GrayImage::from_fn(width, height, |x, y| {
            let pixel = gray.get_pixel(x, y).0[0];
            image::Luma([255u8.saturating_sub(pixel)])
        });
        &inverted
    } else {
        gray
    };
    let blurred = gaussian_blur_f32(gray, 1.4);

    // Film gates are often not closed contours after thresholding: sprocket
    // holes and image texture break or join their edges. Locate the four long
    // gate edges from robust Sobel projections first, then fit each edge.
    if let Some(points) = detect_from_gradient_projections(&blurred, preferred_aspect) {
        let aspect_score = candidate_aspect_score(&points, preferred_aspect);
        // The gradient fit follows the strongest long edges. The rebate walk
        // was less stable than this candidate on camera negatives, so keep it
        // for the contour fallback rather than moving an already-good quad.
        return detected_result(
            points,
            width,
            height,
            "detected_gradient",
            aspect_score,
            true,
        );
    }

    let binary = threshold(&blurred, otsu_level(&blurred));
    let otsu_edges = canny(&binary, 25.0, 75.0);
    let grayscale_edges = canny(&blurred, 18.0, 58.0);

    let best = find_best_quad(&grayscale_edges, width, height, preferred_aspect)
        .into_iter()
        .chain(find_best_quad(&otsu_edges, width, height, preferred_aspect))
        .max_by(|left, right| left.1.total_cmp(&right.1));

    let Some((points, _, aspect_score)) = best else {
        return FilmBorderDetection::fallback_for_frame(width, height, roll_format);
    };

    let refined = if polarity.is_positive() {
        let inverted = invert_dynamic_rgb(thumbnail);
        refine_to_gate(&inverted, points, width, height)
    } else {
        refine_to_gate(thumbnail, points, width, height)
    };
    detected_result(
        refined,
        width,
        height,
        "detected_contour",
        aspect_score,
        true,
    )
}

/// Detect a frame with a Roll-level spatial prior. This is intended for batch
/// and import workers; an interactive one-off detection must keep using
/// `detect_film_border_with_format`.
pub fn detect_film_border_with_prior(
    thumbnail: &DynamicImage,
    roll_format: Option<&str>,
    prior: Option<&FilmAreaPrior>,
) -> FilmBorderDetection {
    detect_film_border_with_prior_and_polarity(thumbnail, roll_format, None, prior)
}

/// Roll-prior detection with an explicit polarity hint (used by import,
/// batch workers and Auto Area where the frame polarity is already known).
pub fn detect_film_border_with_prior_and_polarity(
    thumbnail: &DynamicImage,
    roll_format: Option<&str>,
    polarity: Option<FilmGatePolarity>,
    prior: Option<&FilmAreaPrior>,
) -> FilmBorderDetection {
    let detection = detect_film_border_with_options(thumbnail, roll_format, polarity, None);
    let Some(prior) = prior else {
        return detection;
    };
    apply_roll_prior(detection, prior)
}

/// Build a Roll prior only when its source frames agree. Confirmed frames win;
/// without one, three mutually consistent High detections are required.
pub fn film_area_prior_from_samples(samples: &[FilmAreaPriorSample]) -> Option<FilmAreaPrior> {
    let confirmed = samples
        .iter()
        .filter(|sample| sample.confirmed)
        .copied()
        .collect::<Vec<_>>();
    let highs = samples
        .iter()
        .filter(|sample| !sample.confirmed && sample.confidence == DetectionConfidence::High)
        .copied()
        .collect::<Vec<_>>();
    let source = if !confirmed.is_empty() {
        confirmed
    } else if highs.len() >= 3 {
        highs
    } else {
        return None;
    };

    let cluster = consistent_prior_cluster(&source)?;
    let points = median_prior_points(&cluster);
    Some(FilmAreaPrior {
        points,
        sample_count: cluster.len(),
        safe_envelope: false,
    })
}

/// Build a conservative area contained by every confirmed selection. This is
/// used when one scanner file has been imported more than once with different
/// sub-frame choices: the common area is the only range that is guaranteed not
/// to include light panel or rebate for any of them.
pub fn film_area_prior_from_common_area(samples: &[FilmAreaPriorSample]) -> Option<FilmAreaPrior> {
    let confirmed = samples
        .iter()
        .filter(|sample| sample.confirmed)
        .copied()
        .collect::<Vec<_>>();
    if confirmed.is_empty() {
        return None;
    }

    let left = confirmed
        .iter()
        .map(|sample| {
            sample
                .points
                .iter()
                .map(|point| point[0])
                .fold(f32::INFINITY, f32::min)
        })
        .fold(f32::NEG_INFINITY, f32::max);
    let right = confirmed
        .iter()
        .map(|sample| {
            sample
                .points
                .iter()
                .map(|point| point[0])
                .fold(f32::NEG_INFINITY, f32::max)
        })
        .fold(f32::INFINITY, f32::min);
    let top = confirmed
        .iter()
        .map(|sample| {
            sample
                .points
                .iter()
                .map(|point| point[1])
                .fold(f32::INFINITY, f32::min)
        })
        .fold(f32::NEG_INFINITY, f32::max);
    let bottom = confirmed
        .iter()
        .map(|sample| {
            sample
                .points
                .iter()
                .map(|point| point[1])
                .fold(f32::NEG_INFINITY, f32::max)
        })
        .fold(f32::INFINITY, f32::min);
    if !(left < right && top < bottom) {
        return None;
    }

    let center = [(left + right) * 0.5, (top + bottom) * 0.5];
    let mut scale = 1.0f32;
    for _ in 0..40 {
        let candidate = [
            [
                center[0] + (left - center[0]) * scale,
                center[1] + (top - center[1]) * scale,
            ],
            [
                center[0] + (right - center[0]) * scale,
                center[1] + (top - center[1]) * scale,
            ],
            [
                center[0] + (right - center[0]) * scale,
                center[1] + (bottom - center[1]) * scale,
            ],
            [
                center[0] + (left - center[0]) * scale,
                center[1] + (bottom - center[1]) * scale,
            ],
        ];
        if polygon_area_f32(&candidate) >= MIN_AREA_RATIO as f32
            && candidate.iter().all(|point| {
                confirmed
                    .iter()
                    .all(|sample| point_in_convex_quad(*point, &sample.points))
            })
        {
            return Some(FilmAreaPrior {
                points: candidate,
                sample_count: confirmed.len(),
                safe_envelope: true,
            });
        }
        scale *= 0.9;
    }
    None
}

fn point_in_convex_quad(point: [f32; 2], quad: &[[f32; 2]; 4]) -> bool {
    let sign = polygon_area_f32(quad).is_sign_positive();
    (0..4).all(|index| {
        let start = quad[index];
        let end = quad[(index + 1) % 4];
        let cross = (end[0] - start[0]) * (point[1] - start[1])
            - (end[1] - start[1]) * (point[0] - start[0]);
        if sign {
            cross >= -1.0e-6
        } else {
            cross <= 1.0e-6
        }
    })
}

fn consistent_prior_cluster(samples: &[FilmAreaPriorSample]) -> Option<Vec<FilmAreaPriorSample>> {
    if samples.is_empty() {
        return None;
    }
    if samples.len() < 3 {
        let points = median_prior_points(samples);
        let consistent = samples.iter().all(|sample| {
            sample
                .points
                .iter()
                .flatten()
                .zip(points.iter().flatten())
                .all(|(actual, prior)| (actual - prior).abs() <= ROLL_PRIOR_WINDOW)
        });
        return consistent.then(|| samples.to_vec());
    }

    let mut best = Vec::new();
    for seed in samples {
        let cluster = samples
            .iter()
            .filter(|sample| {
                sample
                    .points
                    .iter()
                    .flatten()
                    .zip(seed.points.iter().flatten())
                    .all(|(actual, expected)| (actual - expected).abs() <= ROLL_PRIOR_WINDOW)
            })
            .copied()
            .collect::<Vec<_>>();
        if cluster.len() > best.len() {
            best = cluster;
        }
    }
    if best.len() < 3 {
        return None;
    }
    let points = median_prior_points(&best);
    best.iter()
        .all(|sample| {
            sample
                .points
                .iter()
                .flatten()
                .zip(points.iter().flatten())
                .all(|(actual, prior)| (actual - prior).abs() <= ROLL_PRIOR_WINDOW)
        })
        .then_some(best)
}

fn median_prior_points(samples: &[FilmAreaPriorSample]) -> [[f32; 2]; 4] {
    std::array::from_fn(|corner| {
        std::array::from_fn(|axis| {
            let mut values = samples
                .iter()
                .map(|sample| sample.points[corner][axis])
                .collect::<Vec<_>>();
            values.sort_by(f32::total_cmp);
            values[values.len() / 2]
        })
    })
}

fn apply_roll_prior(detection: FilmBorderDetection, prior: &FilmAreaPrior) -> FilmBorderDetection {
    if prior.safe_envelope {
        return FilmBorderDetection {
            points: inset_points(prior.points, SOURCE_PRIOR_INSET),
            confidence: DetectionConfidence::Low,
            status: "source_prior_safe",
        };
    }
    let inside_window = detection.confidence == DetectionConfidence::High
        && !detection.status.contains("fallback")
        && detection
            .points
            .iter()
            .flatten()
            .zip(prior.points.iter().flatten())
            .all(|(actual, expected)| (actual - expected).abs() <= ROLL_PRIOR_WINDOW);

    if inside_window {
        return FilmBorderDetection {
            points: detection.points,
            confidence: DetectionConfidence::High,
            status: "detected_roll_prior",
        };
    }

    FilmBorderDetection {
        points: inset_points(prior.points, ROLL_PRIOR_INSET),
        confidence: DetectionConfidence::Low,
        status: "prior_inherited",
    }
}

/// Walk each detected edge inward from the film boundary to the actual frame
/// gate.
///
/// A gradient detector reliably finds the film-body boundary — the border
/// between dense film and an open light panel is the strongest line in any
/// scan — but the gate sits one rebate band further in, and a quad left on the
/// boundary keeps the rebate inside the area. After inversion the rebate
/// renders as dark or white bands around the picture and its densities widen
/// the analysis window until the frame looks flat.
///
/// The rebate is uniform film base, so the walk measures the median colour
/// distance between lines parallel to the edge and the boundary band's own
/// colour, and stops the edge at the first sustained deviation: the gate.
/// Everything is sampled from the colour thumbnail; no RAW decode happens.
fn refine_to_gate(
    thumbnail: &DynamicImage,
    points: [Point<i32>; 4],
    analysis_width: u32,
    analysis_height: u32,
) -> [Point<i32>; 4] {
    let Some(rgb) = working_rgb(thumbnail) else {
        return points;
    };

    // Detection runs on the 640-edge analysis image, while the rebate walk uses
    // the fixed 1024-edge colour image. Convert into the walk's coordinate space
    // and back so a high-resolution preview cannot scale the result twice.
    let scale_x = rgb.width() as f32 / analysis_width.max(1) as f32;
    let scale_y = rgb.height() as f32 / analysis_height.max(1) as f32;
    let corners: [[f32; 2]; 4] =
        points.map(|point| [point.x as f32 * scale_x, point.y as f32 * scale_y]);
    // Per-edge inward insets. A genuine rebate band surrounds the picture on
    // every side, so a trustworthy refinement trims at least three edges; one
    // or two trims mean the walk found a uniform picture border and must not
    // be applied.
    let edges: [Option<f32>; 4] = std::array::from_fn(|index| {
        let a = corners[index];
        let b = corners[(index + 1) % 4];
        let opposite = corners[(index + 2) % 4];
        edge_gate_inset(&rgb, a, b, opposite)
    });
    if edges.iter().filter(|inset| inset.is_some()).count() < 3 {
        return points;
    }

    // Rebuild the corners from the refined edge lines: each new corner is the
    // intersection of its two adjacent edges, so tilted quads stay consistent.
    let mut refined_edge_lines: [Option<([f32; 2], [f32; 2])>; 4] = [None; 4];
    for index in 0..4 {
        let Some(inset) = edges[index] else { continue };
        let a = corners[index];
        let b = corners[(index + 1) % 4];
        let opposite = corners[(index + 2) % 4];
        let edge = [b[0] - a[0], b[1] - a[1]];
        let edge_length = (edge[0] * edge[0] + edge[1] * edge[1]).sqrt();
        if edge_length < 8.0 {
            continue;
        }
        let along = [edge[0] / edge_length, edge[1] / edge_length];
        let inward = inward_normal(a, b, opposite);
        refined_edge_lines[index] =
            Some(([a[0] + inward[0] * inset, a[1] + inward[1] * inset], along));
    }
    let mut result = corners;
    for index in 0..4 {
        let previous = refined_edge_lines[(index + 3) % 4];
        let current = refined_edge_lines[index];
        let corner = match (previous, current) {
            (Some((point_a, direction_a)), Some((point_b, direction_b))) => {
                intersect_lines_f32(point_a, direction_a, point_b, direction_b)
                    .unwrap_or(corners[index])
            }
            (Some((point, direction)), None) | (None, Some((point, direction))) => {
                project_onto_line(corners[index], point, direction)
            }
            (None, None) => corners[index],
        };
        result[index] = corner;
    }

    let (width, height) = rgb.dimensions();
    let clamped: [[f32; 2]; 4] = result.map(|[x, y]| {
        [
            x.clamp(0.0, width.saturating_sub(1) as f32),
            y.clamp(0.0, height.saturating_sub(1) as f32),
        ]
    });
    let area = polygon_area_f32(&clamped);
    let image_area = (width as f32) * (height as f32);
    if area / image_area.max(1.0) < MIN_AREA_RATIO as f32 {
        // A walk that collapsed the quad found picture structure it cannot
        // reason about; keep the detected boundary instead.
        return points;
    }

    clamped.map(|[x, y]| Point::new((x / scale_x).round() as i32, (y / scale_y).round() as i32))
}

/// Inward inset of one edge to its frame gate, or `None` when the walk finds no
/// rebate band behind the edge.
fn edge_gate_inset(
    rgb: &image::RgbImage,
    a: [f32; 2],
    b: [f32; 2],
    opposite: [f32; 2],
) -> Option<f32> {
    let edge = [b[0] - a[0], b[1] - a[1]];
    let edge_length = (edge[0] * edge[0] + edge[1] * edge[1]).sqrt();
    if edge_length < 8.0 {
        return None;
    }
    let inward = inward_normal(a, b, opposite);

    let max_inset = edge_length * REFINE_MAX_INSET_FRACTION;
    let skip_limit = edge_length * REFINE_SKIP_LIMIT_FRACTION;
    let min_run = (edge_length * REFINE_MIN_RUN_FRACTION).max(2.0);
    let profile = colour_profile(rgb, a, b, inward, edge_length, 0.0, max_inset);

    // The rebate reads as whatever material sits a few pixels inside the
    // detected boundary: past the dense film-edge line, before the gate.
    let anchor_start = (max_inset * 0.02).max(2.0);
    let anchor_end = (max_inset * 0.06).max(6.0);
    let mut reference = [0.0f32; 3];
    {
        let mut count = 0usize;
        for &(offset, colour, _) in profile.iter() {
            if offset >= anchor_start && offset <= anchor_end {
                for channel in 0..3 {
                    reference[channel] += colour[channel];
                }
                count += 1;
            }
        }
        if count == 0 {
            return None;
        }
        reference = reference.map(|value| value / count as f32);
    }
    let distance_to_reference = |colour: [f32; 3]| -> f32 {
        (0..3)
            .map(|channel| (colour[channel] - reference[channel]).abs())
            .sum::<f32>()
            / 3.0
    };

    // Walk inward from the boundary. Tolerate the initial dense edge line, then
    // follow the base-like run and end it at the gate.
    let mut run_start: Option<f32> = None;
    let mut last_match: Option<f32> = None;
    let mut mismatch_streak = 0u32;
    for &(offset, colour, _) in profile.iter() {
        let matching = distance_to_reference(colour) <= REFINE_MATCH_MAX_DISTANCE;
        if run_start.is_none() {
            if matching {
                run_start = Some(offset);
                last_match = Some(offset);
                mismatch_streak = 0;
            } else if offset > skip_limit {
                // No rebate band behind this edge: the detection either sits on
                // the gate already or found content the walk cannot classify.
                return None;
            }
            continue;
        }
        if matching {
            mismatch_streak = 0;
            last_match = Some(offset);
        } else {
            mismatch_streak += 1;
            if mismatch_streak >= REFINE_RUN_BREAK_SAMPLES {
                break;
            }
        }
    }

    let (start, end) = (run_start?, last_match?);
    // A run that reaches the end of the search never found the gate line. That
    // is the shape of a uniform picture interior (a white polygon, a clear
    // sky), not of a rebate bounded by a frame gate, so the edge keeps its
    // detected line.
    if end >= max_inset - 2.0 {
        return None;
    }
    (end - start >= min_run).then_some(end)
}

fn inward_normal(a: [f32; 2], b: [f32; 2], opposite: [f32; 2]) -> [f32; 2] {
    let edge = [b[0] - a[0], b[1] - a[1]];
    let length = (edge[0] * edge[0] + edge[1] * edge[1]).sqrt().max(1.0);
    let along = [edge[0] / length, edge[1] / length];
    let midpoint = [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5];
    let to_opposite = [opposite[0] - midpoint[0], opposite[1] - midpoint[1]];
    let positive = [-along[1], along[0]];
    let negative = [along[1], -along[0]];
    let dot = |normal: [f32; 2]| normal[0] * to_opposite[0] + normal[1] * to_opposite[1];
    if dot(positive) >= dot(negative) {
        positive
    } else {
        negative
    }
}

fn intersect_lines_f32(
    point_a: [f32; 2],
    direction_a: [f32; 2],
    point_b: [f32; 2],
    direction_b: [f32; 2],
) -> Option<[f32; 2]> {
    let denominator = direction_a[0] * direction_b[1] - direction_a[1] * direction_b[0];
    if denominator.abs() < 1.0e-6 {
        return None;
    }
    let delta = [point_b[0] - point_a[0], point_b[1] - point_a[1]];
    let t = (delta[0] * direction_b[1] - delta[1] * direction_b[0]) / denominator;
    Some([
        point_a[0] + direction_a[0] * t,
        point_a[1] + direction_a[1] * t,
    ])
}

fn project_onto_line(point: [f32; 2], line_point: [f32; 2], direction: [f32; 2]) -> [f32; 2] {
    let delta = [point[0] - line_point[0], point[1] - line_point[1]];
    let t = delta[0] * direction[0] + delta[1] * direction[1];
    [
        line_point[0] + direction[0] * t,
        line_point[1] + direction[1] * t,
    ]
}

/// Sample lines parallel to one edge at increasing inward offsets. For each
/// offset the median colour and that line's own colour spread are reported;
/// medians reject sprocket holes and edge print markings.
fn colour_profile(
    rgb: &image::RgbImage,
    a: [f32; 2],
    b: [f32; 2],
    inward: [f32; 2],
    edge_length: f32,
    start_offset: f32,
    max_offset: f32,
) -> Vec<(f32, [f32; 3], f32)> {
    let (width, height) = rgb.dimensions();
    let sample_count = ((edge_length * 0.15) as usize).clamp(24, 96);
    let mut offsets = Vec::new();
    let mut offset = start_offset;
    while offset <= max_offset {
        offsets.push(offset);
        offset += 1.0;
    }

    let mut buffers = vec![Vec::with_capacity(sample_count); offsets.len()];
    for sample in 0..sample_count {
        let t = REFINE_EDGE_SPAN_TRIM
            + (1.0 - 2.0 * REFINE_EDGE_SPAN_TRIM) * (sample as f32 / (sample_count - 1) as f32);
        let base = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        for (index, &o) in offsets.iter().enumerate() {
            let point = [base[0] + inward[0] * o, base[1] + inward[1] * o];
            if point[0] < 0.0
                || point[1] < 0.0
                || point[0] >= width as f32
                || point[1] >= height as f32
            {
                continue;
            }
            if let Some(colour) = sample_bilinear(rgb, point[0], point[1]) {
                buffers[index].push(colour);
            }
        }
    }

    let mut profile = Vec::with_capacity(offsets.len());
    for (index, buffer) in buffers.into_iter().enumerate() {
        if buffer.len() < sample_count / 3 {
            continue;
        }
        let median = |mut values: Vec<f32>| -> f32 {
            let middle = values.len() / 2;
            values.select_nth_unstable_by_key(middle, |value| value.to_bits());
            values[middle]
        };
        let channels = std::array::from_fn(|channel| {
            median(buffer.iter().map(|colour| colour[channel]).collect())
        });
        let spread = median(
            buffer
                .iter()
                .map(|colour| {
                    (0..3)
                        .map(|channel| (colour[channel] - channels[channel]).abs())
                        .sum::<f32>()
                        / 3.0
                })
                .collect(),
        );
        profile.push((offsets[index], channels, spread));
    }
    profile
}

fn sample_bilinear(rgb: &image::RgbImage, x: f32, y: f32) -> Option<[f32; 3]> {
    let (width, height) = rgb.dimensions();
    if x < 0.0 || y < 0.0 || x >= width as f32 || y >= height as f32 {
        return None;
    }
    let x0 = x.floor() as u32;
    let y0 = y.floor() as u32;
    let x1 = (x0 + 1).min(width - 1);
    let y1 = (y0 + 1).min(height - 1);
    let fx = x - x0 as f32;
    let fy = y - y0 as f32;
    let get = |px: u32, py: u32| -> [f32; 3] {
        let pixel = rgb.get_pixel(px, py).0;
        [pixel[0] as f32, pixel[1] as f32, pixel[2] as f32]
    };
    let top: [f32; 3] = std::array::from_fn(|channel| {
        get(x0, y0)[channel] * (1.0 - fx) + get(x1, y0)[channel] * fx
    });
    let bottom: [f32; 3] = std::array::from_fn(|channel| {
        get(x0, y1)[channel] * (1.0 - fx) + get(x1, y1)[channel] * fx
    });
    Some(std::array::from_fn(|channel| {
        top[channel] * (1.0 - fy) + bottom[channel] * fy
    }))
}

fn working_rgb(thumbnail: &DynamicImage) -> Option<image::RgbImage> {
    let (width, height) = thumbnail.dimensions();
    let longest = width.max(height);
    if longest < 16 {
        return None;
    }
    if longest > WORKING_EDGE {
        let scale = WORKING_EDGE as f64 / longest as f64;
        let target_width = ((width as f64 * scale).round() as u32).max(16);
        let target_height = ((height as f64 * scale).round() as u32).max(16);
        Some(downsample_rgb_box(
            &thumbnail.to_rgb8(),
            target_width,
            target_height,
        ))
    } else {
        Some(thumbnail.to_rgb8())
    }
}

fn polygon_area_f32(points: &[[f32; 2]; 4]) -> f32 {
    let mut twice_area = 0.0f32;
    for index in 0..4 {
        let left = points[index];
        let right = points[(index + 1) % 4];
        twice_area += left[0] * right[1] - right[0] * left[1];
    }
    twice_area.abs() / 2.0
}

fn analysis_grayscale(thumbnail: &DynamicImage) -> GrayImage {
    let source = thumbnail.to_luma8();
    let (width, height) = thumbnail.dimensions();
    let longest_edge = width.max(height);
    if longest_edge <= MAX_ANALYSIS_EDGE {
        return source;
    }

    let scale = MAX_ANALYSIS_EDGE as f64 / longest_edge as f64;
    let analysis_width = (width as f64 * scale).round().max(16.0) as u32;
    let analysis_height = (height as f64 * scale).round().max(16.0) as u32;
    let mut gray = GrayImage::new(analysis_width, analysis_height);
    let mut sums = vec![0u64; analysis_width as usize];
    for y in 0..analysis_height {
        let source_y0 = y * height / analysis_height;
        let source_y1 = ((y + 1) * height / analysis_height)
            .max(source_y0 + 1)
            .min(height);
        sums.fill(0);
        for x in 0..analysis_width {
            let source_x0 = x * width / analysis_width;
            let source_x1 = ((x + 1) * width / analysis_width)
                .max(source_x0 + 1)
                .min(width);
            for source_y in source_y0..source_y1 {
                for source_x in source_x0..source_x1 {
                    sums[x as usize] += u64::from(source.get_pixel(source_x, source_y)[0]);
                }
            }
        }
        for x in 0..analysis_width {
            let source_x0 = x * width / analysis_width;
            let source_x1 = ((x + 1) * width / analysis_width)
                .max(source_x0 + 1)
                .min(width);
            let count = u64::from(source_y1 - source_y0) * u64::from(source_x1 - source_x0);
            gray.put_pixel(x, y, image::Luma([(sums[x as usize] / count) as u8]));
        }
    }
    gray
}

fn find_best_quad(
    edges: &image::GrayImage,
    width: u32,
    height: u32,
    preferred_aspect: Option<f64>,
) -> Option<([Point<i32>; 4], f64, f64)> {
    let mut best: Option<([Point<i32>; 4], f64, f64)> = None;
    let mut contours = find_contours_with_threshold::<i32>(edges, 0);
    contours.sort_by(|left, right| right.points.len().cmp(&left.points.len()));
    for contour in contours.into_iter().take(64) {
        if contour.points.len() < 12 {
            continue;
        }

        let perimeter = arc_length(&contour.points, true);
        if perimeter <= 0.0 {
            continue;
        }

        let mut quad = None;
        for epsilon_ratio in [0.01, 0.015, 0.02, 0.025, 0.03, 0.04, 0.05] {
            let polygon =
                approximate_polygon_dp(&contour.points, (perimeter * epsilon_ratio).max(1.0), true);
            if polygon.len() == 4 {
                quad = Some([polygon[0], polygon[1], polygon[2], polygon[3]]);
                break;
            }
        }

        let Some(points) = quad.map(order_quad) else {
            continue;
        };
        let area = polygon_area(&points);
        if !validate_quad(&points, width, height, area) {
            continue;
        }
        let aspect_score = candidate_aspect_score(&points, preferred_aspect);
        let score = area * (0.82 + 0.30 * aspect_score);
        if best
            .as_ref()
            .is_none_or(|(_, best_score, _)| score > *best_score)
        {
            best = Some((points, score, aspect_score));
        }
    }

    best
}

fn detect_from_gradient_projections(
    gray: &image::GrayImage,
    preferred_aspect: Option<f64>,
) -> Option<[Point<i32>; 4]> {
    let (width, height) = gray.dimensions();
    if width < 32 || height < 32 {
        return None;
    }

    let x_gradient = horizontal_sobel(gray);
    let y_gradient = vertical_sobel(gray);
    let left_projection = gradient_projection_x(&x_gradient, height, -1);
    let right_projection = gradient_projection_x(&x_gradient, height, 1);
    let top_projection = gradient_projection_y(&y_gradient, width, -1);
    let bottom_projection = gradient_projection_y(&y_gradient, width, 1);

    // Search almost the entire opposing halves. Small gates can sit well inside
    // the old fixed bands, while a cropped scan may place an edge near a side.
    let (left_x, left_peak, left_prominence) = strongest_projection(&left_projection, 0.015, 0.49)?;
    let (right_x, right_peak, right_prominence) =
        strongest_projection(&right_projection, 0.51, 0.985)?;
    let (top_y, top_peak, top_prominence) = strongest_projection(&top_projection, 0.015, 0.49)?;
    let (bottom_y, bottom_peak, bottom_prominence) =
        strongest_projection(&bottom_projection, 0.51, 0.985)?;

    let prominences = [
        left_prominence,
        right_prominence,
        top_prominence,
        bottom_prominence,
    ];
    let mean_prominence = prominences.iter().sum::<f64>() / prominences.len() as f64;
    let strong_edges = prominences
        .iter()
        .filter(|prominence| **prominence >= MIN_GRADIENT_PROMINENCE)
        .count();
    // A single missing edge can still be a genuine scan, but accepting three
    // arbitrary peaks makes subject edges look like the film gate and corrupts
    // the analysis bounds. Require all four gate edges for the automatic path;
    // otherwise fall back to manual framing.
    if strong_edges < 4 || mean_prominence < MIN_GRADIENT_PROMINENCE {
        return None;
    }

    let vertical_radius = (width as f64 * 0.035).round().max(3.0) as i32;
    let horizontal_radius = (height as f64 * 0.035).round().max(3.0) as i32;
    let fit_quad = |left_x: i32,
                    right_x: i32,
                    top_y: i32,
                    bottom_y: i32,
                    left_peak: f64,
                    right_peak: f64,
                    top_peak: f64,
                    bottom_peak: f64| {
        let left = fit_vertical_edge(
            &x_gradient,
            left_x,
            top_y,
            bottom_y,
            vertical_radius,
            left_peak,
            -1,
        );
        let right = fit_vertical_edge(
            &x_gradient,
            right_x,
            top_y,
            bottom_y,
            vertical_radius,
            right_peak,
            1,
        );
        let top = fit_horizontal_edge(
            &y_gradient,
            top_y,
            left_x,
            right_x,
            horizontal_radius,
            top_peak,
            -1,
        );
        let bottom = fit_horizontal_edge(
            &y_gradient,
            bottom_y,
            left_x,
            right_x,
            horizontal_radius,
            bottom_peak,
            1,
        );
        let points = [
            intersect_lines(left, top)?,
            intersect_lines(right, top)?,
            intersect_lines(right, bottom)?,
            intersect_lines(left, bottom)?,
        ];
        let area = polygon_area(&points);
        validate_quad(&points, width, height, area).then_some(points)
    };

    let strongest = fit_quad(
        left_x,
        right_x,
        top_y,
        bottom_y,
        left_peak,
        right_peak,
        top_peak,
        bottom_peak,
    );
    if strongest.is_some_and(|points| {
        candidate_aspect_score(&points, preferred_aspect) >= MIN_GATE_ASPECT_SCORE
    }) {
        return strongest;
    }

    // The absolute gradient maximum can be the film's outer edge or the row of
    // sprocket holes above the picture. Those edges are often stronger than
    // the frame line, but they produce a visibly wrong quad. Move an edge that
    // landed in the outermost 3% inward to the nearest substantial projection
    // peak instead; left/right stay on their original projection.
    let outer_margin = (height as f64 * 0.03).max(1.0) as i32;
    let minimum_rebate = (height as f64 * OUTER_REBATE_MIN_FRACTION).max(1.0) as i32;
    let has_three_two_prior = preferred_aspect.is_some_and(|aspect| (aspect - 1.5).abs() < 0.01);
    if width <= height && !has_three_two_prior {
        return strongest;
    }
    let top_is_outer = top_y <= outer_margin;
    let bottom_is_outer = bottom_y >= height as i32 - outer_margin;
    if !top_is_outer && !bottom_is_outer {
        return strongest;
    }
    let top_options = if top_is_outer {
        let mut candidates = projection_candidates(&top_projection, 0.015, 0.49)
            .into_iter()
            .filter(|(index, peak, _)| *index >= top_y + minimum_rebate && *peak >= top_peak * 0.5)
            .collect::<Vec<_>>();
        candidates.sort_by_key(|(index, _, _)| *index);
        candidates
    } else {
        vec![(top_y, top_peak, top_prominence)]
    };
    let bottom_options = if bottom_is_outer {
        let mut candidates = projection_candidates(&bottom_projection, 0.51, 0.985)
            .into_iter()
            .filter(|(index, peak, _)| {
                *index <= bottom_y - minimum_rebate && *peak >= bottom_peak * 0.5
            })
            .collect::<Vec<_>>();
        candidates.sort_by_key(|(index, _, _)| std::cmp::Reverse(*index));
        candidates
    } else {
        vec![(bottom_y, bottom_peak, bottom_prominence)]
    };
    let mut combinations = Vec::new();
    for &(candidate_top, candidate_top_peak, _) in &top_options {
        for &(candidate_bottom, candidate_bottom_peak, _) in &bottom_options {
            combinations.push((
                candidate_top,
                candidate_bottom,
                candidate_top_peak,
                candidate_bottom_peak,
                (candidate_top - top_y).max(0) + (bottom_y - candidate_bottom).max(0),
            ));
        }
    }
    combinations.sort_by_key(|(_, _, _, _, movement)| *movement);
    for (candidate_top, candidate_bottom, candidate_top_peak, candidate_bottom_peak, _) in
        combinations
    {
        let Some(points) = fit_quad(
            left_x,
            right_x,
            candidate_top,
            candidate_bottom,
            left_peak,
            right_peak,
            candidate_top_peak,
            candidate_bottom_peak,
        ) else {
            continue;
        };
        if candidate_aspect_score(&points, preferred_aspect) >= MIN_GATE_ASPECT_SCORE {
            return Some(points);
        }
    }
    strongest
}

fn gradient_projection_x(
    gradient: &image::ImageBuffer<image::Luma<i16>, Vec<i16>>,
    height: u32,
    polarity: i32,
) -> Vec<f64> {
    let start_y = (height as f64 * 0.08).round() as u32;
    let end_y = (height as f64 * 0.92).round() as u32;
    let values = (0..gradient.width())
        .map(|x| {
            let mut samples = (start_y..end_y)
                .map(|y| (gradient.get_pixel(x, y)[0] as f64 * polarity as f64).max(0.0))
                .collect::<Vec<_>>();
            upper_projection_quantile(&mut samples)
        })
        .collect::<Vec<_>>();
    smooth_projection(&values, (gradient.width() / 128).max(1) as usize)
}

fn gradient_projection_y(
    gradient: &image::ImageBuffer<image::Luma<i16>, Vec<i16>>,
    width: u32,
    polarity: i32,
) -> Vec<f64> {
    let start_x = (width as f64 * 0.08).round() as u32;
    let end_x = (width as f64 * 0.92).round() as u32;
    let values = (0..gradient.height())
        .map(|y| {
            let mut samples = (start_x..end_x)
                .map(|x| (gradient.get_pixel(x, y)[0] as f64 * polarity as f64).max(0.0))
                .collect::<Vec<_>>();
            upper_projection_quantile(&mut samples)
        })
        .collect::<Vec<_>>();
    smooth_projection(&values, (gradient.height() / 128).max(1) as usize)
}

fn upper_projection_quantile(samples: &mut [f64]) -> f64 {
    if samples.is_empty() {
        return 0.0;
    }
    let index = ((samples.len() - 1) as f64 * 0.8).round() as usize;
    samples.select_nth_unstable_by(index, |left, right| left.total_cmp(right));
    samples[index]
}

fn smooth_projection(values: &[f64], radius: usize) -> Vec<f64> {
    let mut prefix = Vec::with_capacity(values.len() + 1);
    prefix.push(0.0);
    for value in values {
        prefix.push(prefix.last().copied().unwrap_or_default() + value);
    }
    (0..values.len())
        .map(|index| {
            let start = index.saturating_sub(radius);
            let end = (index + radius + 1).min(values.len());
            (prefix[end] - prefix[start]) / (end - start).max(1) as f64
        })
        .collect()
}

fn strongest_projection(
    values: &[f64],
    start_ratio: f64,
    end_ratio: f64,
) -> Option<(i32, f64, f64)> {
    let start = (values.len() as f64 * start_ratio).floor() as usize;
    let end = ((values.len() as f64 * end_ratio).ceil() as usize).min(values.len());
    if end <= start + 2 {
        return None;
    }

    let (relative_index, peak) = values[start..end]
        .iter()
        .copied()
        .enumerate()
        .max_by(|left, right| left.1.total_cmp(&right.1))?;
    let mut baseline = values[start..end].to_vec();
    let baseline = median_f64(&mut baseline);
    let prominence = (peak + 1.0) / (baseline + 1.0);
    (peak >= 6.0).then_some(((start + relative_index) as i32, peak, prominence))
}

fn projection_candidates(values: &[f64], start_ratio: f64, end_ratio: f64) -> Vec<(i32, f64, f64)> {
    let start = (values.len() as f64 * start_ratio).floor() as usize;
    let end = ((values.len() as f64 * end_ratio).ceil() as usize).min(values.len());
    if end <= start + 2 {
        return Vec::new();
    }

    let mut baseline = values[start..end].to_vec();
    let baseline = median_f64(&mut baseline);
    let mut candidates = (start + 1..end - 1)
        .filter(|index| {
            values[*index] >= 6.0
                && values[*index] >= values[*index - 1]
                && values[*index] > values[*index + 1]
        })
        .map(|index| {
            let peak = values[index];
            (index as i32, peak, (peak + 1.0) / (baseline + 1.0))
        })
        .collect::<Vec<_>>();
    candidates.sort_by(|left, right| right.1.total_cmp(&left.1));
    candidates.truncate(MAX_PROJECTION_CANDIDATES);
    candidates
}

fn median_f64(samples: &mut [f64]) -> f64 {
    if samples.is_empty() {
        return 0.0;
    }
    let middle = samples.len() / 2;
    samples.select_nth_unstable_by(middle, |left, right| left.total_cmp(right));
    samples[middle]
}

fn fit_vertical_edge(
    gradient: &image::ImageBuffer<image::Luma<i16>, Vec<i16>>,
    base_x: i32,
    start_y: i32,
    end_y: i32,
    radius: i32,
    peak: f64,
    polarity: i32,
) -> FittedLine {
    let samples = (start_y.max(1)..end_y.min(gradient.height() as i32 - 1))
        .step_by(2)
        .filter_map(|y| {
            strongest_local_x(gradient, base_x, y, radius, polarity)
                .filter(|(_, strength)| *strength >= peak * 0.32)
                .map(|(x, strength)| (y as f64, x as f64, strength))
        })
        .collect::<Vec<_>>();
    fit_line(&samples, base_x as f64)
}

fn fit_horizontal_edge(
    gradient: &image::ImageBuffer<image::Luma<i16>, Vec<i16>>,
    base_y: i32,
    start_x: i32,
    end_x: i32,
    radius: i32,
    peak: f64,
    polarity: i32,
) -> FittedLine {
    let samples = (start_x.max(1)..end_x.min(gradient.width() as i32 - 1))
        .step_by(2)
        .filter_map(|x| {
            strongest_local_y(gradient, x, base_y, radius, polarity)
                .filter(|(_, strength)| *strength >= peak * 0.32)
                .map(|(y, strength)| (x as f64, y as f64, strength))
        })
        .collect::<Vec<_>>();
    fit_line(&samples, base_y as f64)
}

fn strongest_local_x(
    gradient: &image::ImageBuffer<image::Luma<i16>, Vec<i16>>,
    center_x: i32,
    y: i32,
    radius: i32,
    polarity: i32,
) -> Option<(i32, f64)> {
    ((center_x - radius).max(1)..=(center_x + radius).min(gradient.width() as i32 - 2))
        .map(|x| {
            (
                x,
                (gradient.get_pixel(x as u32, y as u32)[0] as f64 * polarity as f64).max(0.0),
            )
        })
        .max_by(|left, right| left.1.total_cmp(&right.1))
}

fn strongest_local_y(
    gradient: &image::ImageBuffer<image::Luma<i16>, Vec<i16>>,
    x: i32,
    center_y: i32,
    radius: i32,
    polarity: i32,
) -> Option<(i32, f64)> {
    ((center_y - radius).max(1)..=(center_y + radius).min(gradient.height() as i32 - 2))
        .map(|y| {
            (
                y,
                (gradient.get_pixel(x as u32, y as u32)[0] as f64 * polarity as f64).max(0.0),
            )
        })
        .max_by(|left, right| left.1.total_cmp(&right.1))
}

fn fit_line(samples: &[(f64, f64, f64)], fallback_intercept: f64) -> FittedLine {
    if samples.len() < 8 {
        return FittedLine {
            slope: 0.0,
            intercept: fallback_intercept,
        };
    }

    let weight_sum = samples.iter().map(|sample| sample.2).sum::<f64>();
    let mean_x = samples
        .iter()
        .map(|sample| sample.0 * sample.2)
        .sum::<f64>()
        / weight_sum;
    let mean_y = samples
        .iter()
        .map(|sample| sample.1 * sample.2)
        .sum::<f64>()
        / weight_sum;
    let variance = samples
        .iter()
        .map(|sample| sample.2 * (sample.0 - mean_x).powi(2))
        .sum::<f64>();
    if variance <= f64::EPSILON {
        return FittedLine {
            slope: 0.0,
            intercept: fallback_intercept,
        };
    }

    let covariance = samples
        .iter()
        .map(|sample| sample.2 * (sample.0 - mean_x) * (sample.1 - mean_y))
        .sum::<f64>();
    let slope = (covariance / variance).clamp(-0.25, 0.25);
    FittedLine {
        slope,
        intercept: mean_y - slope * mean_x,
    }
}

fn intersect_lines(vertical: FittedLine, horizontal: FittedLine) -> Option<Point<i32>> {
    let denominator = 1.0 - vertical.slope * horizontal.slope;
    if denominator.abs() < 0.2 {
        return None;
    }
    let x = (vertical.slope * horizontal.intercept + vertical.intercept) / denominator;
    let y = horizontal.slope * x + horizontal.intercept;
    (x.is_finite() && y.is_finite()).then_some(Point::new(x.round() as i32, y.round() as i32))
}

fn detected_result(
    points: [Point<i32>; 4],
    width: u32,
    height: u32,
    status: &'static str,
    aspect_score: f64,
    inset_automatic: bool,
) -> FilmBorderDetection {
    let width_scale = (width.saturating_sub(1)).max(1) as f32;
    let height_scale = (height.saturating_sub(1)).max(1) as f32;
    let mut normalized = points.map(|point| {
        [
            (point.x as f32 / width_scale).clamp(0.0, 1.0),
            (point.y as f32 / height_scale).clamp(0.0, 1.0),
        ]
    });
    if inset_automatic {
        normalized = inset_automatic_points(normalized, width_scale, height_scale);
    }
    FilmBorderDetection {
        points: normalized,
        confidence: if aspect_score >= 0.35 {
            DetectionConfidence::High
        } else {
            DetectionConfidence::Low
        },
        status,
    }
}

fn inset_automatic_points(
    points: [[f32; 2]; 4],
    width_scale: f32,
    height_scale: f32,
) -> [[f32; 2]; 4] {
    let pixels = points.map(|point| [point[0] * width_scale, point[1] * height_scale]);
    let horizontal_span = ((pixels[0][0] - pixels[1][0]).hypot(pixels[0][1] - pixels[1][1])
        + (pixels[3][0] - pixels[2][0]).hypot(pixels[3][1] - pixels[2][1]))
        * 0.5;
    let vertical_span = ((pixels[1][0] - pixels[2][0]).hypot(pixels[1][1] - pixels[2][1])
        + (pixels[0][0] - pixels[3][0]).hypot(pixels[0][1] - pixels[3][1]))
        * 0.5;
    // Near-square detections stay on the historical landscape treatment; a
    // one-pixel difference must not flip 135 full-frame and panoramic scans
    // between the two inset axes.
    if horizontal_span * 1.05 >= vertical_span {
        // Keep the accepted landscape geometry byte-identical to 3.2.1:
        // horizontal edges move 2% and vertical edges move 1% of the image.
        let center = points.iter().fold([0.0f32; 2], |sum, point| {
            [sum[0] + point[0], sum[1] + point[1]]
        });
        let center = [center[0] * 0.25, center[1] * 0.25];
        let scale_x = 1.0 - 2.0 * AUTO_SHORT_EDGE_INSET;
        let scale_y = 1.0 - 2.0 * AUTO_LONG_EDGE_INSET;
        return points.map(|point| {
            [
                center[0] + (point[0] - center[0]) * scale_x,
                center[1] + (point[1] - center[1]) * scale_y,
            ]
        });
    }
    inset_automatic_pixels(pixels).map(|point| {
        [
            (point[0] / width_scale).clamp(0.0, 1.0),
            (point[1] / height_scale).clamp(0.0, 1.0),
        ]
    })
}

fn inset_automatic_pixels(points: [[f32; 2]; 4]) -> [[f32; 2]; 4] {
    let center = points.iter().fold([0.0f32; 2], |sum, point| {
        [sum[0] + point[0], sum[1] + point[1]]
    });
    let center = [center[0] * 0.25, center[1] * 0.25];
    let edge_lengths = [0, 1, 2, 3].map(|index| {
        let start = points[index];
        let end = points[(index + 1) % 4];
        (end[0] - start[0]).hypot(end[1] - start[1])
    });
    let horizontal_span = (edge_lengths[0] + edge_lengths[2]) * 0.5;
    let vertical_span = (edge_lengths[1] + edge_lengths[3]) * 0.5;
    let long_edges_horizontal = horizontal_span >= vertical_span;
    let long_span = horizontal_span.max(vertical_span).max(1.0e-6);
    let short_span = horizontal_span.min(vertical_span).max(1.0e-6);
    let long_edge_offset = AUTO_LONG_EDGE_INSET * short_span;
    let short_edge_offset = AUTO_SHORT_EDGE_INSET * long_span;

    let mut lines = [([0.0f32; 2], [0.0f32; 2]); 4];
    for index in 0..4 {
        let start = points[index];
        let end = points[(index + 1) % 4];
        let direction = [end[0] - start[0], end[1] - start[1]];
        let length = direction[0].hypot(direction[1]).max(1.0e-6);
        let mut normal = [-direction[1] / length, direction[0] / length];
        let midpoint = [(start[0] + end[0]) * 0.5, (start[1] + end[1]) * 0.5];
        let inward = [center[0] - midpoint[0], center[1] - midpoint[1]];
        if normal[0] * inward[0] + normal[1] * inward[1] < 0.0 {
            normal = [-normal[0], -normal[1]];
        }
        let is_long_edge = if long_edges_horizontal {
            matches!(index, 0 | 2)
        } else {
            matches!(index, 1 | 3)
        };
        let offset = if is_long_edge {
            long_edge_offset
        } else {
            short_edge_offset
        };
        lines[index] = (
            [start[0] + normal[0] * offset, start[1] + normal[1] * offset],
            direction,
        );
    }

    [0, 1, 2, 3].map(|index| {
        let previous = lines[(index + 3) % 4];
        let current = lines[index];
        line_intersection(previous, current).unwrap_or(points[index])
    })
}

fn line_intersection(
    first: ([f32; 2], [f32; 2]),
    second: ([f32; 2], [f32; 2]),
) -> Option<[f32; 2]> {
    let (start, direction) = first;
    let (other_start, other_direction) = second;
    let denominator = direction[0] * other_direction[1] - direction[1] * other_direction[0];
    if denominator.abs() <= 1.0e-9 {
        return None;
    }
    let delta = [other_start[0] - start[0], other_start[1] - start[1]];
    let distance = (delta[0] * other_direction[1] - delta[1] * other_direction[0]) / denominator;
    let point = [
        start[0] + direction[0] * distance,
        start[1] + direction[1] * distance,
    ];
    point.iter().all(|value| value.is_finite()).then_some(point)
}

fn inset_points(points: [[f32; 2]; 4], inset: f32) -> [[f32; 2]; 4] {
    let center = points.iter().fold([0.0f32; 2], |sum, point| {
        [sum[0] + point[0], sum[1] + point[1]]
    });
    let center = [center[0] * 0.25, center[1] * 0.25];
    let scale = 1.0 - 2.0 * inset;
    points.map(|point| {
        [
            center[0] + (point[0] - center[0]) * scale,
            center[1] + (point[1] - center[1]) * scale,
        ]
    })
}

fn expected_frame_aspect(roll_format: &str) -> Option<f64> {
    let normalized = roll_format.trim().to_ascii_lowercase();
    if normalized.contains("half-frame") || normalized.contains("half frame") {
        return Some(4.0 / 3.0);
    }
    if normalized.contains("xpan") {
        return Some(65.0 / 24.0);
    }
    if normalized == "135" || normalized.starts_with("135 ") || normalized.starts_with("35mm") {
        return Some(3.0 / 2.0);
    }
    if normalized.contains("6x4.5") || normalized.contains("645") {
        return Some(4.0 / 3.0);
    }
    if normalized.contains("6x6") {
        return Some(1.0);
    }
    if normalized.contains("6x7") {
        return Some(6.0 / 7.0);
    }
    if normalized.contains("6x9") {
        return Some(6.0 / 9.0);
    }
    if normalized.contains("6x12") {
        return Some(6.0 / 12.0);
    }
    if normalized.contains("6x17") {
        return Some(6.0 / 17.0);
    }
    if normalized.contains("4x5") {
        return Some(4.0 / 5.0);
    }
    if normalized.contains("5x7") {
        return Some(5.0 / 7.0);
    }
    if normalized.contains("8x10") {
        return Some(8.0 / 10.0);
    }
    None
}

fn candidate_aspect_score(points: &[Point<i32>; 4], preferred_aspect: Option<f64>) -> f64 {
    let corners = points.map(|point| [point.x as f64, point.y as f64]);
    let side =
        |left: [f64; 2], right: [f64; 2]| (right[0] - left[0]).hypot(right[1] - left[1]).max(1.0);
    let horizontal = (side(corners[0], corners[1]) + side(corners[3], corners[2])) * 0.5;
    let vertical = (side(corners[0], corners[3]) + side(corners[1], corners[2])) * 0.5;
    let actual = (horizontal / vertical).max(1.0 / 50.0);
    let standard = STANDARD_FRAME_ASPECTS
        .iter()
        .map(|expected| aspect_match_score(actual, *expected))
        .fold(0.0, f64::max);
    let Some(preferred) = preferred_aspect else {
        return standard;
    };
    let preferred = aspect_match_score(actual, preferred);
    0.68 * preferred + 0.32 * standard
}

fn aspect_match_score(actual: f64, expected: f64) -> f64 {
    let actual = if actual < 1.0 {
        1.0 / actual.max(1.0e-6)
    } else {
        actual
    };
    let expected = if expected < 1.0 {
        1.0 / expected.max(1.0e-6)
    } else {
        expected
    };
    let distance = (actual / expected).ln() / ASPECT_SCORE_SIGMA;
    (-distance * distance).exp()
}

fn order_quad(points: [Point<i32>; 4]) -> [Point<i32>; 4] {
    let center_x = points.iter().map(|point| point.x as f64).sum::<f64>() / 4.0;
    let center_y = points.iter().map(|point| point.y as f64).sum::<f64>() / 4.0;
    let mut ordered = points;
    ordered.sort_by(|left, right| {
        let left_angle = (left.y as f64 - center_y).atan2(left.x as f64 - center_x);
        let right_angle = (right.y as f64 - center_y).atan2(right.x as f64 - center_x);
        left_angle.total_cmp(&right_angle)
    });

    let top_left = ordered
        .iter()
        .enumerate()
        .min_by_key(|(_, point)| point.x + point.y)
        .map(|(index, _)| index)
        .unwrap_or(0);
    std::array::from_fn(|index| ordered[(top_left + index) % 4])
}

fn polygon_area(points: &[Point<i32>; 4]) -> f64 {
    let twice_area = points
        .iter()
        .zip(points.iter().cycle().skip(1))
        .take(4)
        .map(|(left, right)| left.x as i64 * right.y as i64 - right.x as i64 * left.y as i64)
        .sum::<i64>();
    twice_area.unsigned_abs() as f64 / 2.0
}

fn distance(left: Point<i32>, right: Point<i32>) -> f64 {
    let dx = (right.x - left.x) as f64;
    let dy = (right.y - left.y) as f64;
    dx.hypot(dy)
}

fn validate_quad(points: &[Point<i32>; 4], width: u32, height: u32, area: f64) -> bool {
    if points.iter().any(|point| {
        point.x < 0 || point.y < 0 || point.x >= width as i32 || point.y >= height as i32
    }) {
        return false;
    }

    let image_area = width as f64 * height as f64;
    let area_ratio = area / image_area.max(1.0);
    if !(MIN_AREA_RATIO..=MAX_AREA_RATIO).contains(&area_ratio) {
        return false;
    }

    let sides = [
        distance(points[0], points[1]),
        distance(points[1], points[2]),
        distance(points[2], points[3]),
        distance(points[3], points[0]),
    ];
    let min_side = sides.iter().copied().fold(f64::INFINITY, f64::min);
    let max_side = sides.iter().copied().fold(0.0_f64, f64::max);
    if min_side < width.min(height) as f64 * 0.04 || max_side / min_side > MAX_SIDE_RATIO {
        return false;
    }

    let diagonal_a = distance(points[0], points[2]);
    let diagonal_b = distance(points[1], points[3]);
    let diagonal_ratio = diagonal_a.max(diagonal_b) / diagonal_a.min(diagonal_b).max(1.0);
    diagonal_ratio <= MAX_DIAGONAL_RATIO
}

// ---------------------------------------------------------------------------
// Lightweight picture-area detection: format-prior box search + small corner
// verifier + box scorer + 135 sprocket-row path with a 1-D side network.
//
// The network weights are generated by tools/film_gate_model/export.py. All
// forward passes are plain Rust; the main app keeps zero deep-learning
// dependencies.

const GATE_CANDIDATES_PER_SIZE: usize = 3;
const GATE_CANDIDATE_SPACING: usize = 6;
const GATE_DUPLICATE_DISTANCE: usize = 4;
const GATE_AREA_WEIGHT: f32 = 0.8;
const GATE_EDGE_TRIM: f64 = 0.1;
const GATE_SNAP_SAMPLES: usize = 28;
const GATE_SNAP_BOX: i32 = 3;
const GATE_MIN_SCORE: f32 = 1.0;
const VERIFIER_PATCH: usize = 48;
const VERIFIER_THRESHOLD: f32 = 0.3;
const GRADIENT_VERIFIER_THRESHOLD: f32 = 0.99;
const SURROUND_MARGIN: f32 = 0.01;
const SURROUND_RING: f32 = 0.035;
const SURROUND_MIN_AREA: f32 = 0.02;
const SURROUND_MAX_DEVIATION: i32 = 10;
const SURROUND_MIN_MATCH: f32 = 0.95;
const BOX_SCORER_CELL: usize = 16;
const BOX_SCORER_RANK_COST: f32 = 1.0;

/// Feature channels of a strip profile.
pub const STRIP_CHANNELS: usize = 8;
/// Hidden channels, kernel and dilations of the side network.
const STRIP_WIDTH: usize = 16;
const STRIP_KERNEL: usize = 5;
const STRIP_DILATIONS: [usize; 8] = [1, 2, 4, 8, 16, 32, 64, 1];
const STRIP_BAND_INSET: f64 = 0.25;
const STRIP_SPAN_TRIM: f64 = 0.15;
const STRIP_HOLE_QUANTILE: f64 = 0.3;
const STRIP_SNAP_WINDOW: usize = 3;

#[derive(Clone)]
struct LumaPlane {
    width: usize,
    height: usize,
    data: Vec<f32>,
}

impl LumaPlane {
    fn at(&self, x: usize, y: usize) -> f32 {
        self.data[y * self.width + x]
    }

    fn bilinear(&self, x: f64, y: f64) -> f64 {
        let x = x.clamp(0.0, self.width as f64 - 1.001);
        let y = y.clamp(0.0, self.height as f64 - 1.001);
        let x0 = x.floor() as usize;
        let y0 = y.floor() as usize;
        let fx = x - x0 as f64;
        let fy = y - y0 as f64;
        self.at(x0, y0) as f64 * (1.0 - fx) * (1.0 - fy)
            + self.at(x0 + 1, y0) as f64 * fx * (1.0 - fy)
            + self.at(x0, y0 + 1) as f64 * (1.0 - fx) * fy
            + self.at(x0 + 1, y0 + 1) as f64 * fx * fy
    }
}

fn working_luma(working: &RgbImage) -> LumaPlane {
    let (width, height) = working.dimensions();
    LumaPlane {
        width: width as usize,
        height: height as usize,
        data: working
            .pixels()
            .map(|pixel| (pixel[0] as f32 + pixel[1] as f32 + pixel[2] as f32) / 3.0)
            .collect(),
    }
}

/// Local contrast normalization for the step-search plane. It removes uneven
/// light-box / lens falloff and maps both low-contrast negative bases and
/// high-contrast positive borders onto a comparable 0..255 working range.
fn normalize_local_contrast(plane: &LumaPlane, tuning: &FilmGateTuning) -> LumaPlane {
    let radius = tuning.local_contrast_radius;
    let strength = tuning.local_contrast_strength.clamp(0.0, 1.0);
    if radius == 0 || strength <= 0.0 {
        return plane.clone();
    }
    let (width, height) = (plane.width, plane.height);
    let stride = width + 1;
    let mut sums = vec![0.0f64; stride * (height + 1)];
    let mut squares = vec![0.0f64; stride * (height + 1)];
    for y in 0..height {
        let mut row_sum = 0.0f64;
        let mut row_squares = 0.0f64;
        for x in 0..width {
            let value = plane.at(x, y) as f64;
            row_sum += value;
            row_squares += value * value;
            sums[(y + 1) * stride + x + 1] = sums[y * stride + x + 1] + row_sum;
            squares[(y + 1) * stride + x + 1] = squares[y * stride + x + 1] + row_squares;
        }
    }
    let mut data = vec![0.0f32; width * height];
    let strength_f64 = strength as f64;
    for y in 0..height {
        let y0 = y.saturating_sub(radius);
        let y1 = (y + radius + 1).min(height);
        for x in 0..width {
            let x0 = x.saturating_sub(radius);
            let x1 = (x + radius + 1).min(width);
            let area = ((y1 - y0) * (x1 - x0)) as f64;
            let sum = sums[y1 * stride + x1] - sums[y0 * stride + x1] - sums[y1 * stride + x0]
                + sums[y0 * stride + x0];
            let sum_squares =
                squares[y1 * stride + x1] - squares[y0 * stride + x1] - squares[y1 * stride + x0]
                    + squares[y0 * stride + x0];
            let mean = sum / area;
            let variance = (sum_squares / area - mean * mean).max(0.0);
            let spread = variance.sqrt();
            let value = plane.at(x, y) as f64;
            let normalized = 128.0 + 64.0 * (value - mean) / (spread + 32.0);
            let blended = value * (1.0 - strength_f64) + normalized * strength_f64;
            data[y * width + x] = blended.clamp(0.0, 255.0) as f32;
        }
    }
    LumaPlane {
        width,
        height,
        data,
    }
}

fn estimate_film_gate_polarity(thumbnail: &DynamicImage) -> (FilmGatePolarity, bool) {
    let gray = analysis_grayscale(thumbnail);
    let (width, height) = gray.dimensions();
    if width < 16 || height < 16 {
        return (FilmGatePolarity::Negative, false);
    }
    let border_x = ((width as f64 * 0.06).ceil() as u32).clamp(2, width / 4);
    let border_y = ((height as f64 * 0.06).ceil() as u32).clamp(2, height / 4);
    let mut border = Vec::new();
    let mut centre = Vec::new();
    for y in 0..height {
        for x in 0..width {
            let value = gray.get_pixel(x, y).0[0] as f32;
            if x < border_x || x >= width - border_x || y < border_y || y >= height - border_y {
                border.push(value);
            }
            if x >= width * 28 / 100
                && x < width * 72 / 100
                && y >= height * 28 / 100
                && y < height * 72 / 100
            {
                centre.push(value);
            }
        }
    }
    let median = |mut values: Vec<f32>| -> f32 {
        if values.is_empty() {
            return 0.0;
        }
        values.sort_unstable_by(f32::total_cmp);
        values[values.len() / 2]
    };
    let difference = median(border) - median(centre);
    // Negative film: the clear/orange base around the picture is brighter than
    // the dense picture. Positive/reversal film is the inverse.
    if difference > 14.0 {
        (FilmGatePolarity::Negative, difference > 24.0)
    } else if difference < -14.0 {
        (FilmGatePolarity::Positive, difference < -24.0)
    } else {
        (FilmGatePolarity::Negative, false)
    }
}

fn detection_quality_rank(detection: &FilmBorderDetection) -> (u8, u8) {
    let confidence = u8::from(detection.confidence == DetectionConfidence::High) + 1;
    let status = match detection.status {
        "detected_strip" => 4,
        "detected_gate" => 3,
        "detected_gradient" => 2,
        "detected_contour" => 1,
        _ => 0,
    };
    (confidence, status)
}

fn choose_polarity_detection(
    first: FilmBorderDetection,
    second: FilmBorderDetection,
    _preferred: Option<FilmGatePolarity>,
) -> FilmBorderDetection {
    if detection_quality_rank(&second) > detection_quality_rank(&first) {
        second
    } else {
        first
    }
}

fn gate_working_rgb(thumbnail: &DynamicImage, tuning: &FilmGateTuning) -> Option<image::RgbImage> {
    let (width, height) = thumbnail.dimensions();
    let longest = width.max(height);
    if longest < 64 {
        return None;
    }
    let target = tuning.gate_working_edge.max(64);
    let rgb = thumbnail.to_rgb8();
    if longest == target {
        return Some(rgb);
    }
    let scale = target as f64 / longest as f64;
    let target_width = ((width as f64 * scale).round() as u32).max(1);
    let target_height = ((height as f64 * scale).round() as u32).max(1);
    if longest > target {
        Some(downsample_rgb_box(&rgb, target_width, target_height))
    } else {
        Some(upsample_rgb_nearest(&rgb, target_width, target_height))
    }
}

fn downsample_rgb_box(source: &RgbImage, target_width: u32, target_height: u32) -> RgbImage {
    let (source_width, source_height) = (source.width() as u64, source.height() as u64);
    let mut output = RgbImage::new(target_width, target_height);
    for y in 0..target_height {
        let y0 = y as u64 * source_height / target_height as u64;
        let y1 = (((y as u64 + 1) * source_height + target_height as u64 - 1)
            / target_height as u64)
            .clamp(y0 + 1, source_height);
        for x in 0..target_width {
            let x0 = x as u64 * source_width / target_width as u64;
            let x1 = (((x as u64 + 1) * source_width + target_width as u64 - 1)
                / target_width as u64)
                .clamp(x0 + 1, source_width);
            let mut sum = [0u64; 3];
            for sy in y0..y1 {
                for sx in x0..x1 {
                    let pixel = source.get_pixel(sx as u32, sy as u32);
                    for channel in 0..3 {
                        sum[channel] += u64::from(pixel[channel]);
                    }
                }
            }
            let count = (x1 - x0) * (y1 - y0);
            output.put_pixel(
                x,
                y,
                image::Rgb([
                    (sum[0] / count) as u8,
                    (sum[1] / count) as u8,
                    (sum[2] / count) as u8,
                ]),
            );
        }
    }
    output
}

fn upsample_rgb_nearest(source: &RgbImage, target_width: u32, target_height: u32) -> RgbImage {
    let (source_width, source_height) = (source.width() as u64, source.height() as u64);
    let mut output = RgbImage::new(target_width, target_height);
    for y in 0..target_height {
        let sy = ((y as u64 * source_height) / target_height as u64)
            .min(source_height.saturating_sub(1)) as u32;
        for x in 0..target_width {
            let sx = ((x as u64 * source_width) / target_width as u64)
                .min(source_width.saturating_sub(1)) as u32;
            output.put_pixel(x, y, *source.get_pixel(sx, sy));
        }
    }
    output
}

fn invert_dynamic_rgb(thumbnail: &DynamicImage) -> DynamicImage {
    let rgb = thumbnail.to_rgb8();
    DynamicImage::ImageRgb8(image::RgbImage::from_fn(
        rgb.width(),
        rgb.height(),
        |x, y| {
            let pixel = rgb.get_pixel(x, y).0;
            image::Rgb([
                255u8.saturating_sub(pixel[0]),
                255u8.saturating_sub(pixel[1]),
                255u8.saturating_sub(pixel[2]),
            ])
        },
    ))
}

fn gradient_is_verified_with_working(
    working: Option<&RgbImage>,
    _thumbnail: &DynamicImage,
    detection: &FilmBorderDetection,
    _polarity: FilmGatePolarity,
    _tuning: &FilmGateTuning,
) -> bool {
    let Some(working) = working else {
        return false;
    };
    let (width, height) = working.dimensions();
    let quad = detection.points.map(|point| {
        [
            point[0] as f64 * width as f64,
            point[1] as f64 * height as f64,
        ]
    });
    gate_quad_is_sane(&quad, width as f64, height as f64)
        && [false, true].iter().any(|&inverted| {
            verify_corners_with_polarity(&working, &quad, inverted)
                .iter()
                .all(|probability| *probability >= GRADIENT_VERIFIER_THRESHOLD)
        })
}

/// A quad with one plain tone in a ring just outside it needs no verifier: a
/// masked scan, a mounted frame or a strip whose rebate runs all the way round.
/// A quad on a line inside the picture has picture in its ring.
fn surround_is_uniform(thumbnail: &DynamicImage, detection: &FilmBorderDetection) -> bool {
    let gray = analysis_grayscale(thumbnail);
    surround_is_uniform_from_gray(&gray, detection)
}

fn surround_is_uniform_from_gray(gray: &GrayImage, detection: &FilmBorderDetection) -> bool {
    let (width, height) = gray.dimensions();
    let short = width.min(height) as f32;
    let (inner, outer) = (SURROUND_MARGIN * short, SURROUND_RING * short);
    let bound = |axis: usize, size: u32, pick_max: bool| {
        let values = detection.points.map(|point| point[axis] * size as f32);
        if pick_max {
            values.iter().fold(f32::MIN, |a, b| a.max(*b))
        } else {
            values.iter().fold(f32::MAX, |a, b| a.min(*b))
        }
    };
    let (left, right) = (bound(0, width, false), bound(0, width, true));
    let (top, bottom) = (bound(1, height, false), bound(1, height, true));

    let mut surround: Vec<u8> = gray
        .enumerate_pixels()
        .filter(|(x, y, _)| {
            let (x, y) = (*x as f32, *y as f32);
            let outside_inner =
                x < left - inner || x > right + inner || y < top - inner || y > bottom + inner;
            let inside_outer =
                x >= left - outer && x <= right + outer && y >= top - outer && y <= bottom + outer;
            outside_inner && inside_outer
        })
        .map(|(_, _, pixel)| pixel[0])
        .collect();
    if (surround.len() as f32) < SURROUND_MIN_AREA * (width * height) as f32 {
        return false;
    }
    surround.sort_unstable();
    let median = surround[surround.len() / 2] as i32;
    let matching = surround
        .iter()
        .filter(|value| (**value as i32 - median).abs() <= SURROUND_MAX_DEVIATION)
        .count();
    matching as f32 >= SURROUND_MIN_MATCH * surround.len() as f32
}

/// The candidates behind a detection, for the evaluation harness: the
/// format-prior box with its corner probabilities, and the gradient search.
#[allow(dead_code)]
#[doc(hidden)]
pub fn film_border_candidates(
    thumbnail: &DynamicImage,
) -> (Option<([[f32; 2]; 4], [f32; 4])>, FilmBorderDetection) {
    let tuning = FilmGateTuning::default();
    let gate = gate_working_rgb(thumbnail, &tuning).and_then(|working| {
        let (gate, _) = detect_gate_box(thumbnail, None, FilmGatePolarity::Negative, &tuning)?;
        let probabilities = verify_corners(&working, &gate.quad);
        Some((
            gate_detection(&gate, DetectionConfidence::Low).points,
            probabilities,
        ))
    });
    (
        gate,
        detect_gradient_border(thumbnail, None, FilmGatePolarity::Negative),
    )
}

struct GateBox {
    quad: [[f64; 2]; 4],
    working_width: u32,
    working_height: u32,
}

struct GateSearch {
    luma: LumaPlane,
    coarse_width: usize,
    coarse_height: usize,
    ranked: Vec<GateCandidate>,
    polarity: FilmGatePolarity,
    tuning: FilmGateTuning,
}

#[derive(Clone, Copy)]
struct GateCandidate {
    score: f32,
    x: usize,
    y: usize,
    width: usize,
    height: usize,
}

fn gate_aspect_priors(roll_format: Option<&str>, tuning: &FilmGateTuning) -> Vec<(f64, f64)> {
    if let Some(preferred) = roll_format.and_then(expected_frame_aspect) {
        // A known Roll format gives one dynamic prior instead of searching
        // every film format: faster and far less prone to picking a generic
        // picture-internal rectangle.
        let aspect = preferred.max(1.0 / preferred.max(1.0e-6));
        return vec![(aspect, tuning.gate_aspect_tolerance)];
    }
    vec![
        (1.0, tuning.gate_aspect_tolerance * 0.5),
        (1.25, tuning.gate_aspect_tolerance * 1.25),
        (1.5, tuning.gate_aspect_tolerance),
    ]
}

fn format_box_sizes(
    width: usize,
    height: usize,
    roll_format: Option<&str>,
    tuning: &FilmGateTuning,
) -> Vec<(usize, usize)> {
    let mut sizes = std::collections::BTreeSet::new();
    let min_width = (tuning.gate_min_width * width as f64).floor().max(1.0) as usize;
    let max_width = (tuning.gate_max_width * width as f64).ceil() as usize;
    if max_width < min_width {
        return Vec::new();
    }
    for (aspect, tolerance) in gate_aspect_priors(roll_format, tuning) {
        let square = (aspect - 1.0).abs() < 0.005;
        let tolerances: Vec<f64> = if square {
            vec![-tolerance * 0.5, 0.0, tolerance * 0.5]
        } else {
            vec![-tolerance, 0.0, tolerance]
        };
        for landscape in [true, false] {
            if square && !landscape {
                continue;
            }
            for box_width in min_width..=max_width {
                for relative in &tolerances {
                    let ratio = aspect * (1.0 + relative);
                    let box_height = if landscape {
                        box_width as f64 / ratio
                    } else {
                        box_width as f64 * ratio
                    }
                    .round() as usize;
                    if box_height as f64 >= tuning.gate_min_height_ratio * height as f64
                        && box_height + 2 <= height
                        && box_width + 2 <= width
                    {
                        sizes.insert((box_width, box_height));
                    }
                }
            }
        }
    }
    sizes.into_iter().collect()
}

/// Bright-outside / dark-inside step maps for the four sides of a box,
/// accumulated along the side so that any side segment is two lookups.
struct StepSums {
    width: usize,
    left: Vec<f32>,
    right: Vec<f32>,
    top: Vec<f32>,
    bottom: Vec<f32>,
}

fn step_sums(plane: &LumaPlane, step_width: usize, step_cap: f32) -> StepSums {
    let (width, height) = (plane.width, plane.height);
    let k = step_width.max(1);
    let mut left = vec![0.0f32; (height + 1) * width];
    let mut right = vec![0.0f32; (height + 1) * width];
    let mut top = vec![0.0f32; height * (width + 1)];
    let mut bottom = vec![0.0f32; height * (width + 1)];

    let mut row_steps = vec![(0.0f32, 0.0f32); width * height];
    for y in 0..height {
        let mut prefix = vec![0.0f32; width + 1];
        for x in 0..width {
            prefix[x + 1] = prefix[x] + plane.at(x, y);
        }
        for x in k..=width.saturating_sub(k) {
            let outside = (prefix[x] - prefix[x - k]) / k as f32;
            let inside = (prefix[x + k] - prefix[x]) / k as f32;
            row_steps[y * width + x] = (
                (outside - inside).clamp(0.0, step_cap),
                (inside - outside).clamp(0.0, step_cap),
            );
        }
    }
    for y in 0..height {
        for x in 0..width {
            let (l, r) = row_steps[y * width + x];
            left[(y + 1) * width + x] = left[y * width + x] + l;
            right[(y + 1) * width + x] = right[y * width + x] + r;
        }
    }

    let mut column_steps = vec![(0.0f32, 0.0f32); width * height];
    for x in 0..width {
        let mut prefix = vec![0.0f32; height + 1];
        for y in 0..height {
            prefix[y + 1] = prefix[y] + plane.at(x, y);
        }
        for y in k..=height.saturating_sub(k) {
            let outside = (prefix[y] - prefix[y - k]) / k as f32;
            let inside = (prefix[y + k] - prefix[y]) / k as f32;
            column_steps[y * width + x] = (
                (outside - inside).clamp(0.0, step_cap),
                (inside - outside).clamp(0.0, step_cap),
            );
        }
    }
    for y in 0..height {
        for x in 0..width {
            let (t, b) = column_steps[y * width + x];
            top[y * (width + 1) + x + 1] = top[y * (width + 1) + x] + t;
            bottom[y * (width + 1) + x + 1] = bottom[y * (width + 1) + x] + b;
        }
    }

    StepSums {
        width,
        left,
        right,
        top,
        bottom,
    }
}

fn format_box_candidates(
    plane: &LumaPlane,
    roll_format: Option<&str>,
    stride: usize,
    tuning: &FilmGateTuning,
) -> Vec<GateCandidate> {
    let sums = step_sums(plane, tuning.gate_step_width, tuning.gate_step_cap);
    let (width, height) = (plane.width, plane.height);
    let column = |values: &Vec<f32>, row: usize, x: usize| values[row * width + x];
    let row_sum = |values: &Vec<f32>, y: usize, x: usize| values[y * (sums.width + 1) + x];

    let mut candidates = Vec::new();
    for (box_width, box_height) in format_box_sizes(width, height, roll_format, tuning) {
        let trim_y = (GATE_EDGE_TRIM * box_height as f64) as usize;
        let trim_x = (GATE_EDGE_TRIM * box_width as f64) as usize;
        if box_height <= 2 * trim_y || box_width <= 2 * trim_x {
            continue;
        }
        let span_y = (box_height - 2 * trim_y) as f32;
        let span_x = (box_width - 2 * trim_x) as f32;
        let mut best_of_size: Vec<GateCandidate> = Vec::with_capacity(GATE_CANDIDATES_PER_SIZE + 1);
        for y in (1..height.saturating_sub(box_height)).step_by(stride.max(1)) {
            for x in (1..width.saturating_sub(box_width)).step_by(stride.max(1)) {
                let left = (column(&sums.left, y + box_height - trim_y, x)
                    - column(&sums.left, y + trim_y, x))
                    / span_y;
                let right = (column(&sums.right, y + box_height - trim_y, x + box_width)
                    - column(&sums.right, y + trim_y, x + box_width))
                    / span_y;
                let top = (row_sum(&sums.top, y, x + box_width - trim_x)
                    - row_sum(&sums.top, y, x + trim_x))
                    / span_x;
                let bottom = (row_sum(&sums.bottom, y + box_height, x + box_width - trim_x)
                    - row_sum(&sums.bottom, y + box_height, x + trim_x))
                    / span_x;
                let score =
                    left.min(right).min(top.min(bottom)) + 0.25 * (left + right + top + bottom);
                if score < GATE_MIN_SCORE {
                    continue;
                }
                let candidate = GateCandidate {
                    score,
                    x,
                    y,
                    width: box_width,
                    height: box_height,
                };
                keep_best_placements(&mut best_of_size, candidate);
            }
        }
        candidates.extend(best_of_size);
    }
    candidates
}

fn keep_best_placements(best: &mut Vec<GateCandidate>, candidate: GateCandidate) {
    if let Some(near) = best.iter_mut().find(|other| {
        other.x.abs_diff(candidate.x) + other.y.abs_diff(candidate.y) <= GATE_CANDIDATE_SPACING
    }) {
        if candidate.score > near.score {
            *near = candidate;
        }
        return;
    }
    best.push(candidate);
    if best.len() > GATE_CANDIDATES_PER_SIZE {
        let weakest = best
            .iter()
            .enumerate()
            .min_by(|a, b| a.1.score.total_cmp(&b.1.score))
            .map_or(0, |(index, _)| index);
        best.swap_remove(weakest);
    }
}

fn rank_candidates(
    image_width: usize,
    image_height: usize,
    candidates: Vec<GateCandidate>,
    count: usize,
    tuning: &FilmGateTuning,
) -> Vec<GateCandidate> {
    let image_area = (image_width * image_height) as f32;
    let mut scored: Vec<(f32, GateCandidate)> = candidates
        .into_iter()
        .map(|candidate| {
            let area = (candidate.width * candidate.height) as f32 / image_area;
            (
                candidate.score / (1.5 * tuning.gate_step_cap) + GATE_AREA_WEIGHT * area,
                candidate,
            )
        })
        .collect();
    scored.sort_by(|a, b| b.0.total_cmp(&a.0));
    let mut ranked: Vec<GateCandidate> = Vec::new();
    for (_, candidate) in scored {
        let duplicate = ranked.iter().any(|other| {
            other.x.abs_diff(candidate.x) <= GATE_DUPLICATE_DISTANCE
                && other.y.abs_diff(candidate.y) <= GATE_DUPLICATE_DISTANCE
                && (other.x + other.width).abs_diff(candidate.x + candidate.width)
                    <= GATE_DUPLICATE_DISTANCE
                && (other.y + other.height).abs_diff(candidate.y + candidate.height)
                    <= GATE_DUPLICATE_DISTANCE
        });
        if !duplicate {
            ranked.push(candidate);
            if ranked.len() >= count {
                break;
            }
        }
    }
    ranked
}

fn snap_quad_to_steps(
    plane: &LumaPlane,
    quad: [[f64; 2]; 4],
    radius: f64,
    tuning: &FilmGateTuning,
) -> Option<[[f64; 2]; 4]> {
    let radius = radius as i32;
    let centre = [
        quad.iter().map(|point| point[0]).sum::<f64>() / 4.0,
        quad.iter().map(|point| point[1]).sum::<f64>() / 4.0,
    ];
    let mut lines = [([0.0f64; 2], [0.0f64; 2]); 4];
    for side in 0..4 {
        let start = quad[side];
        let end = quad[(side + 1) % 4];
        let direction = [end[0] - start[0], end[1] - start[1]];
        let length = direction[0].hypot(direction[1]);
        if length < 4.0 {
            return None;
        }
        let unit = [direction[0] / length, direction[1] / length];
        let mut normal = [-unit[1], unit[0]];
        let middle = [start[0] + direction[0] / 2.0, start[1] + direction[1] / 2.0];
        if (centre[0] - middle[0]) * normal[0] + (centre[1] - middle[1]) * normal[1] < 0.0 {
            normal = [-normal[0], -normal[1]];
        }

        let offsets: Vec<i32> = (-radius - GATE_SNAP_BOX..=radius + GATE_SNAP_BOX).collect();
        let mut found: Vec<(f64, f64)> = Vec::new();
        for sample in 0..GATE_SNAP_SAMPLES {
            let t = 0.1 + 0.8 * sample as f64 / (GATE_SNAP_SAMPLES - 1) as f64;
            let base = [start[0] + t * direction[0], start[1] + t * direction[1]];
            let profile: Vec<f64> = offsets
                .iter()
                .map(|&offset| {
                    [-3.0, -1.5, 0.0, 1.5, 3.0]
                        .iter()
                        .map(|tangent| {
                            plane.bilinear(
                                base[0] + tangent * unit[0] + offset as f64 * normal[0],
                                base[1] + tangent * unit[1] + offset as f64 * normal[1],
                            )
                        })
                        .sum::<f64>()
                        / 5.0
                })
                .collect();
            let window = GATE_SNAP_BOX as usize;
            let mut best: Option<(f64, i32)> = None;
            for index in window..offsets.len() - window {
                if offsets[index].abs() > radius {
                    continue;
                }
                let outside = profile[index - window..index].iter().sum::<f64>() / window as f64;
                let inside =
                    profile[index + 1..index + 1 + window].iter().sum::<f64>() / window as f64;
                let step = outside - inside;
                if best.is_none_or(|current| step > current.0) {
                    best = Some((step, offsets[index]));
                }
            }
            if let Some((step, offset)) = best {
                if step >= tuning.gate_snap_min_step as f64 {
                    found.push((t * length, offset as f64));
                }
            }
        }

        let (slope, intercept) = if found.len() < 4 {
            (0.0, -0.5)
        } else {
            robust_line(&found)
        };
        let near = intercept + 0.5;
        let far = slope * length + intercept + 0.5;
        let a = [start[0] + near * normal[0], start[1] + near * normal[1]];
        let b = [end[0] + far * normal[0], end[1] + far * normal[1]];
        lines[side] = (a, [b[0] - a[0], b[1] - a[1]]);
    }

    let mut corners = [[0.0f64; 2]; 4];
    for corner in 0..4 {
        let (p1, d1) = lines[(corner + 3) % 4];
        let (p2, d2) = lines[corner];
        let det = d1[0] * -d2[1] - -d2[0] * d1[1];
        if det.abs() < 1e-9 {
            return None;
        }
        let rx = p2[0] - p1[0];
        let ry = p2[1] - p1[1];
        let t = (rx * -d2[1] - -d2[0] * ry) / det;
        corners[corner] = [p1[0] + t * d1[0], p1[1] + t * d1[1]];
    }
    Some(corners)
}

fn robust_line(samples: &[(f64, f64)]) -> (f64, f64) {
    let fit = |keep: &[bool]| -> (f64, f64) {
        let chosen: Vec<&(f64, f64)> = samples
            .iter()
            .zip(keep)
            .filter(|(_, keep)| **keep)
            .map(|(sample, _)| sample)
            .collect();
        let count = chosen.len() as f64;
        if count <= 0.0 {
            return (0.0, 0.0);
        }
        let mean_x = chosen.iter().map(|sample| sample.0).sum::<f64>() / count;
        let mean_y = chosen.iter().map(|sample| sample.1).sum::<f64>() / count;
        let sxx = chosen
            .iter()
            .map(|sample| (sample.0 - mean_x).powi(2))
            .sum::<f64>();
        let sxy = chosen
            .iter()
            .map(|sample| (sample.0 - mean_x) * (sample.1 - mean_y))
            .sum::<f64>();
        let slope = if sxx > 0.0 { sxy / sxx } else { 0.0 };
        (slope, mean_y - slope * mean_x)
    };

    let mut keep = vec![true; samples.len()];
    for _ in 0..3 {
        let (slope, intercept) = fit(&keep);
        let residuals: Vec<f64> = samples
            .iter()
            .map(|sample| sample.1 - (slope * sample.0 + intercept))
            .collect();
        let mut kept: Vec<f64> = residuals
            .iter()
            .zip(&keep)
            .filter(|(_, keep)| **keep)
            .map(|(residual, _)| residual.abs())
            .collect();
        let deviation = median_f64(&mut kept) + 0.5;
        let limit = (2.5 * deviation).max(1.5);
        let next: Vec<bool> = residuals
            .iter()
            .map(|residual| residual.abs() <= limit)
            .collect();
        if next.iter().filter(|keep| **keep).count() < 4 {
            keep = vec![true; samples.len()];
            break;
        }
        keep = next;
    }
    fit(&keep)
}

fn gate_quad_is_sane(quad: &[[f64; 2]; 4], width: f64, height: f64) -> bool {
    if quad.iter().any(|point| {
        point[0] < -1.0 || point[1] < -1.0 || point[0] > width + 1.0 || point[1] > height + 1.0
    }) {
        return false;
    }
    (0..4).all(|corner| {
        let a = quad[corner];
        let b = quad[(corner + 1) % 4];
        let c = quad[(corner + 2) % 4];
        (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) > 0.0
    })
}

fn gate_detection(gate: &GateBox, confidence: DetectionConfidence) -> FilmBorderDetection {
    let width = gate.working_width as f64;
    let height = gate.working_height as f64;
    FilmBorderDetection {
        points: gate.quad.map(|point| {
            [
                ((point[0] / width) as f32).clamp(0.0, 1.0),
                ((point[1] / height) as f32).clamp(0.0, 1.0),
            ]
        }),
        confidence,
        status: "detected_gate",
    }
}

impl GateSearch {
    fn new(
        working: &RgbImage,
        count: usize,
        roll_format: Option<&str>,
        polarity: FilmGatePolarity,
        tuning: &FilmGateTuning,
    ) -> Option<Self> {
        let original = working_luma(working);
        let rows = sprocket_rows(&original, tuning);
        Self::new_with_parts(&original, &rows, count, roll_format, polarity, tuning)
    }

    fn new_with_parts(
        original: &LumaPlane,
        rows: &[SprocketRow],
        count: usize,
        roll_format: Option<&str>,
        polarity: FilmGatePolarity,
        tuning: &FilmGateTuning,
    ) -> Option<Self> {
        let step_plane = if polarity.is_positive() {
            LumaPlane {
                width: original.width,
                height: original.height,
                data: original.data.iter().map(|value| 255.0 - value).collect(),
            }
        } else {
            original.clone()
        };
        let step_plane = normalize_local_contrast(&step_plane, tuning);
        let block = tuning.gate_block.max(1);
        let coarse = block_mean(&step_plane, block);
        if coarse.width < 32 || coarse.height < 24 {
            return None;
        }
        let stride = if roll_format.and_then(expected_frame_aspect).is_some() {
            1
        } else {
            3
        };
        let mut candidates = format_box_candidates(&coarse, roll_format, stride, tuning);
        if !rows.is_empty() {
            let clear: Vec<GateCandidate> = candidates
                .iter()
                .copied()
                .filter(|candidate| clear_of_sprockets(candidate, rows, block as f64))
                .collect();
            if !clear.is_empty() {
                candidates = clear;
            }
        }
        let ranked = rank_candidates(coarse.width, coarse.height, candidates, count, tuning);
        Some(Self {
            luma: step_plane,
            coarse_width: coarse.width,
            coarse_height: coarse.height,
            ranked,
            polarity,
            tuning: *tuning,
        })
    }

    fn snapped(&self, candidate: &GateCandidate) -> Option<[[f64; 2]; 4]> {
        let scale = self.tuning.gate_block.max(1) as f64;
        let (left, top) = (candidate.x as f64 * scale, candidate.y as f64 * scale);
        let (right, bottom) = (
            (candidate.x + candidate.width) as f64 * scale,
            (candidate.y + candidate.height) as f64 * scale,
        );
        snap_quad_to_steps(
            &self.luma,
            [[left, top], [right, top], [right, bottom], [left, bottom]],
            scale * 2.0 + 3.0,
            &self.tuning,
        )
        .filter(|quad| gate_quad_is_sane(quad, self.luma.width as f64, self.luma.height as f64))
    }

    fn offered(&self) -> &[GateCandidate] {
        &self.ranked[..self.ranked.len().min(self.tuning.gate_ranked_boxes)]
    }

    fn preferences(&self, working: &RgbImage) -> Vec<f32> {
        let boxes = self.offered();
        let geometry: Vec<[f32; 3]> = boxes
            .iter()
            .map(|candidate| {
                [
                    (candidate.width as f32 / candidate.height as f32)
                        .ln()
                        .abs(),
                    (candidate.width * candidate.height) as f32
                        / (self.coarse_width * self.coarse_height) as f32,
                    candidate.score / (1.5 * self.tuning.gate_step_cap),
                ]
            })
            .collect();
        let regions: Vec<[f32; 4]> = boxes
            .iter()
            .map(|candidate| {
                let scale = self.tuning.gate_block.max(1) as f32;
                [
                    candidate.x as f32 * scale,
                    candidate.y as f32 * scale,
                    (candidate.x + candidate.width) as f32 * scale,
                    (candidate.y + candidate.height) as f32 * scale,
                ]
            })
            .collect();
        box_scorer_preference(working, &regions, &geometry, self.polarity.is_positive())
    }
}

fn detect_gate_box(
    thumbnail: &DynamicImage,
    roll_format: Option<&str>,
    polarity: FilmGatePolarity,
    tuning: &FilmGateTuning,
) -> Option<(GateBox, bool)> {
    let working = gate_working_rgb(thumbnail, tuning)?;
    let original = working_luma(&working);
    let rows = sprocket_rows(&original, tuning);
    detect_gate_box_with_parts(&working, &original, &rows, roll_format, polarity, tuning)
}

fn detect_gate_box_with_parts(
    working: &RgbImage,
    original: &LumaPlane,
    rows: &[SprocketRow],
    roll_format: Option<&str>,
    polarity: FilmGatePolarity,
    tuning: &FilmGateTuning,
) -> Option<(GateBox, bool)> {
    let (width, height) = working.dimensions();
    let search = GateSearch::new_with_parts(
        original,
        rows,
        tuning.gate_ranked_boxes,
        roll_format,
        polarity,
        tuning,
    )?;
    let snapped: Vec<_> = search
        .offered()
        .iter()
        .map(|candidate| search.snapped(candidate))
        .collect();
    let quads: Vec<_> = snapped.iter().flatten().copied().collect();
    let verified = quads
        .iter()
        .take(tuning.gate_verified_boxes)
        .find(|quad| {
            verify_corners_with_polarity(working, quad, polarity.is_positive())
                .iter()
                .all(|probability| *probability >= VERIFIER_THRESHOLD)
        })
        .copied();
    let accepted = verified.is_some();
    let quad = match verified {
        Some(quad) => quad,
        None => scored_choice(&search.preferences(working), &snapped)?,
    };
    Some((
        GateBox {
            quad,
            working_width: width,
            working_height: height,
        },
        accepted,
    ))
}

#[allow(dead_code)]
fn first_verified(
    quads: &[[[f64; 2]; 4]],
    accepts: impl Fn(&[[f64; 2]; 4]) -> bool,
) -> Option<&[[f64; 2]; 4]> {
    quads.iter().take(2).find(|quad| accepts(quad))
}

fn scored_choice(preference: &[f32], quads: &[Option<[[f64; 2]; 4]>]) -> Option<[[f64; 2]; 4]> {
    let mut order: Vec<usize> = (0..preference.len()).collect();
    order.sort_by(|a, b| preference[*b].total_cmp(&preference[*a]));
    let chosen = order.into_iter().find_map(|index| quads[index])?;
    let near = |quad: &[[f64; 2]; 4]| {
        (0..4).all(|corner| {
            let (a, b) = (quad[corner], chosen[corner]);
            (a[0] - b[0]).hypot(a[1] - b[1]) <= BOX_SCORER_CELL as f64
        })
    };
    quads.iter().flatten().copied().find(near)
}

fn ranked_gate_quads(
    working: &RgbImage,
    roll_format: Option<&str>,
    polarity: FilmGatePolarity,
    tuning: &FilmGateTuning,
) -> Vec<[[f64; 2]; 4]> {
    GateSearch::new(
        working,
        tuning.gate_ranked_boxes,
        roll_format,
        polarity,
        tuning,
    )
    .map_or_else(Vec::new, |search| {
        search
            .offered()
            .iter()
            .filter_map(|candidate| search.snapped(candidate))
            .collect()
    })
}

fn block_mean(plane: &LumaPlane, block: usize) -> LumaPlane {
    let block = block.max(1);
    let width = plane.width / block;
    let height = plane.height / block;
    let mut data = vec![0.0f32; width * height];
    for y in 0..height {
        for x in 0..width {
            let mut sum = 0.0f32;
            for dy in 0..block {
                for dx in 0..block {
                    sum += plane.at(x * block + dx, y * block + dy);
                }
            }
            data[y * width + x] = sum / (block * block) as f32;
        }
    }
    LumaPlane {
        width,
        height,
        data,
    }
}

#[derive(Clone, Copy)]
struct SprocketRow {
    along_x: bool,
    centre: f64,
    pitch: Option<f64>,
}

fn sprocket_rows(luma: &LumaPlane, tuning: &FilmGateTuning) -> Vec<SprocketRow> {
    let min_pitch =
        0.25 * luma.width.min(luma.height) as f64 / tuning.sprocket_pitches_per_picture.max(1.0);
    let mut rows = Vec::new();
    let mut histogram = [0u32; 256];
    for along_x in [true, false] {
        let (lines, length) = if along_x {
            (luma.height, luma.width)
        } else {
            (luma.width, luma.height)
        };
        let mut profile = vec![0.0f32; length];
        let mut pitches = vec![None; lines];
        for (line, value) in pitches.iter_mut().enumerate() {
            if along_x {
                let base = line * luma.width;
                profile.copy_from_slice(&luma.data[base..base + length]);
            } else {
                for (index, sample) in profile.iter_mut().enumerate() {
                    *sample = luma.data[index * luma.width + line];
                }
            }
            *value = hole_pitch(&profile, &mut histogram, tuning)
                .filter(|pitch| *pitch as f64 >= min_pitch);
        }
        let mut line = 0;
        while line < lines {
            let Some(pitch) = pitches[line] else {
                line += 1;
                continue;
            };
            let start = line;
            while line < lines
                && pitches[line].is_some_and(|other| (other - pitch).abs() <= 0.05 * pitch)
            {
                line += 1;
            }
            if (line - start) as f32 >= tuning.sprocket_min_row_depth * pitch {
                let mut run_pitches: Vec<f32> = pitches[start..line]
                    .iter()
                    .filter_map(|value| *value)
                    .collect();
                let median_pitch = if run_pitches.is_empty() {
                    pitch as f64
                } else {
                    run_pitches.sort_unstable_by(f32::total_cmp);
                    run_pitches[run_pitches.len() / 2] as f64
                };
                rows.push(SprocketRow {
                    along_x,
                    centre: (start + line) as f64 / 2.0,
                    pitch: Some(median_pitch),
                });
            }
        }
    }
    rows
}

fn hole_pitch(profile: &[f32], histogram: &mut [u32; 256], tuning: &FilmGateTuning) -> Option<f32> {
    if profile.is_empty() {
        return None;
    }
    histogram.fill(0);
    for value in profile {
        histogram[value.clamp(0.0, 255.0) as usize] += 1;
    }
    let quantile = |q: f64| -> f32 {
        let target = ((profile.len() - 1) as f64 * q).round() as u32;
        let mut seen = 0u32;
        for (value, count) in histogram.iter().enumerate() {
            seen += *count;
            if seen > target {
                return value as f32;
            }
        }
        255.0
    };
    let low = quantile(0.25);
    let high = quantile(0.9);
    if high - low < tuning.sprocket_min_contrast {
        return None;
    }
    let threshold = (low + high) / 2.0;
    let mut runs: Vec<(f32, f32)> = Vec::new();
    let mut start = None;
    for (index, value) in profile.iter().enumerate() {
        match (start, *value > threshold) {
            (None, true) => start = Some(index),
            (Some(first), false) => {
                if first > 0 {
                    runs.push(((first + index) as f32 / 2.0, (index - first) as f32));
                }
                start = None;
            }
            _ => {}
        }
    }
    if runs.len() < tuning.sprocket_min_holes {
        return None;
    }
    let mut gaps: Vec<f32> = runs.windows(2).map(|pair| pair[1].0 - pair[0].0).collect();
    let mut widths: Vec<f32> = runs.iter().map(|run| run.1).collect();
    gaps.sort_unstable_by(f32::total_cmp);
    widths.sort_unstable_by(f32::total_cmp);
    let pitch = gaps[gaps.len() / 2];
    let regular = gaps
        .iter()
        .filter(|gap| (**gap - pitch).abs() <= tuning.sprocket_pitch_tolerance * pitch)
        .count();
    let duty = widths[widths.len() / 2] / pitch;
    (regular + 1 >= tuning.sprocket_min_holes
        && pitch <= 0.2 * profile.len() as f32
        && (0.2..=0.7).contains(&duty))
    .then_some(pitch)
}

fn clear_of_sprockets(candidate: &GateCandidate, rows: &[SprocketRow], scale: f64) -> bool {
    rows.iter().all(|row| {
        let (start, size) = if row.along_x {
            (candidate.y, candidate.height)
        } else {
            (candidate.x, candidate.width)
        };
        let (near, far) = (start as f64 * scale, (start + size) as f64 * scale);
        row.centre <= near || row.centre >= far
    })
}

fn strip_aspect_priors(roll_format: Option<&str>) -> Vec<(f64, f32)> {
    let normalize = |value: &str| value.trim().to_ascii_lowercase();
    let Some(format) = roll_format.map(normalize) else {
        return vec![(1.5, 1.0), (0.75, 0.6), (1.0, 0.4)];
    };
    if format.is_empty() || format == "loose" || format == "loose import" || format == "other" {
        return vec![(1.5, 1.0), (0.75, 0.6), (1.0, 0.4)];
    }
    if format.contains("120")
        || format.contains("6x")
        || format.contains("4x5")
        || format.contains("5x7")
        || format.contains("8x10")
        || format.contains("aps")
    {
        return Vec::new();
    }
    if format.contains("half-frame") || format.contains("half frame") {
        return vec![(0.75, 1.0), (1.5, 0.3)];
    }
    if format.contains("xpan") {
        return vec![(65.0 / 24.0, 1.0), (1.5, 0.4)];
    }
    if format == "135"
        || format.starts_with("135 ")
        || format.starts_with("35mm")
        || format.starts_with("35 mm")
    {
        return vec![(1.5, 1.0), (0.75, 0.5)];
    }
    vec![(1.5, 1.0), (0.75, 0.6), (1.0, 0.4)]
}

#[doc(hidden)]
pub struct StripView {
    pub transposed: bool,
    pub along: usize,
    pub across: usize,
    pub near: f64,
    pub far: f64,
    pitch: Option<f64>,
    rgb: Vec<[f32; 3]>,
}

impl StripView {
    fn new(
        working: &RgbImage,
        rows: &[SprocketRow],
        invert_color: bool,
        tuning: &FilmGateTuning,
    ) -> Option<Self> {
        let (width, height) = (working.width() as usize, working.height() as usize);
        let along_x = [true, false]
            .into_iter()
            .find(|axis| rows.iter().filter(|row| row.along_x == *axis).count() >= 2)?;
        let axis_rows: Vec<&SprocketRow> =
            rows.iter().filter(|row| row.along_x == along_x).collect();
        let near = axis_rows
            .iter()
            .map(|row| row.centre)
            .fold(f64::MAX, f64::min);
        let far = axis_rows
            .iter()
            .map(|row| row.centre)
            .fold(f64::MIN, f64::max);
        let (along, across) = if along_x {
            (width, height)
        } else {
            (height, width)
        };
        if far - near < tuning.strip_min_row_gap * across as f64 {
            return None;
        }
        let mut pitches: Vec<f64> = axis_rows.iter().filter_map(|row| row.pitch).collect();
        pitches.sort_by(|a, b| a.total_cmp(b));
        let pitch = if pitches.is_empty() {
            None
        } else {
            Some(pitches[pitches.len() / 2])
        };
        let mut rgb = vec![[0.0f32; 3]; along * across];
        for (x, y, pixel) in working.enumerate_pixels() {
            let (a, c) = if along_x {
                (x as usize, y as usize)
            } else {
                (y as usize, x as usize)
            };
            rgb[c * along + a] = if invert_color {
                [
                    255.0 - pixel[0] as f32,
                    255.0 - pixel[1] as f32,
                    255.0 - pixel[2] as f32,
                ]
            } else {
                [pixel[0] as f32, pixel[1] as f32, pixel[2] as f32]
            };
        }
        Some(Self {
            transposed: !along_x,
            along,
            across,
            near,
            far,
            pitch,
            rgb,
        })
    }

    fn row_gap(&self) -> f64 {
        self.far - self.near
    }

    #[doc(hidden)]
    pub fn along_profile(&self) -> Vec<f32> {
        let inset = STRIP_BAND_INSET * self.row_gap();
        let (low, high) = (
            ((self.near + inset).round().max(0.0) as usize).min(self.across.saturating_sub(1)),
            ((self.far - inset).round().max(0.0) as usize).clamp(1, self.across),
        );
        if high <= low {
            return vec![0.0f32; STRIP_CHANNELS * self.along];
        }
        let centre = self.along as f64 / 2.0;
        self.profile(true, low, high, centre)
    }

    fn across_luma(&self, start: f64, end: f64) -> Vec<f64> {
        let trim = STRIP_SPAN_TRIM * (end - start);
        let low = ((start + trim).round().max(0.0) as usize).min(self.along - 1);
        let high = ((end - trim).round().max(0.0) as usize).clamp(low + 1, self.along);
        let mut row = Vec::with_capacity(high - low);
        (0..self.across)
            .map(|position| {
                row.clear();
                row.extend(
                    self.rgb[position * self.along + low..position * self.along + high]
                        .iter()
                        .map(|pixel| (pixel[0] + pixel[1] + pixel[2]) / 3.0),
                );
                let at = (STRIP_HOLE_QUANTILE * row.len() as f64) as usize;
                *row.select_nth_unstable_by(at, f32::total_cmp).1 as f64
            })
            .collect()
    }

    fn profile(&self, along_axis: bool, low: usize, high: usize, centre: f64) -> Vec<f32> {
        let length = if along_axis { self.along } else { self.across };
        let middle = (low + high) / 2;
        let mut sums = vec![[0.0f64; 6]; length];
        for other in low..high {
            for (position, sum) in sums.iter_mut().enumerate() {
                let pixel = if along_axis {
                    self.rgb[other * self.along + position]
                } else {
                    self.rgb[position * self.along + other]
                };
                let luma = (pixel[0] + pixel[1] + pixel[2]) as f64 / 3.0;
                sum[0] += pixel[0] as f64;
                sum[1] += pixel[1] as f64;
                sum[2] += pixel[2] as f64;
                sum[if other < middle { 3 } else { 4 }] += luma;
                sum[5] += luma * luma;
            }
        }
        let count = (high - low) as f64;
        let (first, second) = ((middle - low).max(1) as f64, (high - middle).max(1) as f64);
        let mut log_luma: Vec<f64> = sums
            .iter()
            .map(|sum| (1.0 + (sum[3] + sum[4]) / count).ln())
            .collect();
        let reference = median_f64(&mut log_luma);
        let gap = self.row_gap();
        let mut features = vec![0.0f32; STRIP_CHANNELS * length];
        for (position, sum) in sums.iter().enumerate() {
            let mean = (sum[3] + sum[4]) / count;
            let spread = (sum[5] / count - mean * mean).max(0.0).sqrt() / (mean + 8.0);
            let values = [
                (1.0 + sum[0] / count).ln() - reference,
                (1.0 + sum[1] / count).ln() - reference,
                (1.0 + sum[2] / count).ln() - reference,
                (1.0 + sum[3] / first).ln() - reference,
                (1.0 + sum[4] / second).ln() - reference,
                spread,
                (position as f64 - centre) / gap,
                gap / length as f64,
            ];
            for (channel, value) in values.iter().enumerate() {
                features[channel * length + position] = *value as f32;
            }
        }
        features
    }

    fn quad(&self, start: f64, end: f64, top: f64, bottom: f64) -> [[f64; 2]; 4] {
        let corners = [[start, top], [end, top], [end, bottom], [start, bottom]];
        if self.transposed {
            [corners[0], corners[3], corners[2], corners[1]].map(|[a, c]| [c, a])
        } else {
            corners
        }
    }
}

fn strip_view_with_polarity(
    working: &RgbImage,
    polarity: FilmGatePolarity,
    tuning: &FilmGateTuning,
) -> Option<StripView> {
    let original = working_luma(working);
    let rows = sprocket_rows(&original, tuning);
    StripView::new(working, &rows, polarity.is_positive(), tuning)
}

fn strip_picture(
    view: &StripView,
    roll_format: Option<&str>,
    tuning: &FilmGateTuning,
) -> Option<[[f64; 2]; 4]> {
    let gap = view.row_gap();
    let middle = (view.near + view.far) / 2.0;
    let aspects = strip_aspect_priors(roll_format);
    if aspects.is_empty() || gap <= 1.0 {
        return None;
    }
    let measured_ratio = strip_measured_height_ratio(view, tuning);
    let height_ratios = [
        measured_ratio,
        (measured_ratio * (1.0 - tuning.strip_height_ratio_tolerance)).clamp(0.5, 1.2),
        (measured_ratio * (1.0 + tuning.strip_height_ratio_tolerance)).clamp(0.5, 1.2),
    ];
    let logits = strip_side_logits(&view.along_profile(), &STRIP_ALONG_W, &STRIP_ALONG_B);
    let span = (
        view.along as f64 / 2.0 - gap / 2.0,
        view.along as f64 / 2.0 + gap / 2.0,
    );
    let across_profile = view.across_luma(span.0, span.1);
    let radius = tuning.strip_snap_radius * gap;
    let mut best: Option<(f64, f64, f32, f64, f64)> = None;
    for &(aspect, weight) in &aspects {
        for &height_ratio in &height_ratios {
            let height = height_ratio * gap;
            let top = snap_to_step(&across_profile, middle - height / 2.0, radius, true);
            let bottom = snap_to_step(&across_profile, middle + height / 2.0, radius, false);
            let step = top.1.min(bottom.1);
            if step < tuning.gate_snap_min_step as f64 {
                continue;
            }
            let weighted = step * weight as f64;
            if best.is_none_or(|current| weighted > current.2 as f64) {
                best = Some((height_ratio, aspect, weighted as f32, top.0, bottom.0));
            }
        }
    }
    let (height_ratio, aspect, _, snap_top, snap_bottom) = best?;
    let width = aspect * height_ratio * gap;
    let min_width = width * (1.0 - tuning.strip_width_tolerance);
    let max_width = width * (1.0 + tuning.strip_width_tolerance);
    let (start, end, _) = best_side_pair(&logits, min_width, max_width)?;
    let (top, bottom) = if height_ratio < 0.98 {
        let top_snap = snap_to_step(&across_profile, snap_top, radius, true);
        let bottom_snap = snap_to_step(&across_profile, snap_bottom, radius, false);
        (
            if top_snap.1 >= tuning.gate_snap_min_step as f64 {
                top_snap.0
            } else {
                snap_top
            },
            if bottom_snap.1 >= tuning.gate_snap_min_step as f64 {
                bottom_snap.0
            } else {
                snap_bottom
            },
        )
    } else {
        let profile = view.across_luma(start, end);
        (
            snap_to_step(&profile, snap_top, radius, true).0,
            snap_to_step(&profile, snap_bottom, radius, false).0,
        )
    };
    Some(view.quad(start, end, top, bottom))
}

fn strip_measured_height_ratio(view: &StripView, tuning: &FilmGateTuning) -> f64 {
    let gap = view.row_gap().max(1.0);
    view.pitch
        .map(|pitch| tuning.sprocket_pitches_per_picture * pitch / gap)
        .unwrap_or(tuning.strip_default_height_ratio)
        .clamp(0.55, 1.15)
}

fn detect_strip_picture_with_parts(
    working: &RgbImage,
    rows: &[SprocketRow],
    roll_format: Option<&str>,
    polarity: FilmGatePolarity,
    tuning: &FilmGateTuning,
) -> Option<FilmBorderDetection> {
    if strip_aspect_priors(roll_format).is_empty() {
        return None;
    }
    let view = StripView::new(working, rows, polarity.is_positive(), tuning)?;
    let quad = strip_picture(&view, roll_format, tuning)?;
    let (width, height) = working.dimensions();
    if !gate_quad_is_sane(&quad, width as f64, height as f64) {
        return None;
    }
    let accepted = verify_corners_with_polarity(working, &quad, polarity.is_positive())
        .iter()
        .all(|probability| *probability >= VERIFIER_THRESHOLD);
    let gate = GateBox {
        quad,
        working_width: width,
        working_height: height,
    };
    let confidence = if accepted {
        DetectionConfidence::High
    } else {
        DetectionConfidence::Low
    };
    Some(FilmBorderDetection {
        status: "detected_strip",
        ..gate_detection(&gate, confidence)
    })
}

#[doc(hidden)]
pub fn film_border_strip_view(thumbnail: &DynamicImage) -> Option<StripView> {
    let tuning = FilmGateTuning::default();
    strip_view_with_polarity(
        &gate_working_rgb(thumbnail, &tuning)?,
        FilmGatePolarity::Negative,
        &tuning,
    )
}

#[doc(hidden)]
pub fn strip_side_logits(features: &[f32], weights: &[f32], biases: &[f32]) -> Vec<f32> {
    let length = features.len() / STRIP_CHANNELS;
    let mut input = features.to_vec();
    let mut channels = STRIP_CHANNELS;
    let (mut weight_at, mut bias_at) = (0, 0);
    for (layer, dilation) in STRIP_DILATIONS.iter().enumerate() {
        let last = layer + 1 == STRIP_DILATIONS.len();
        let outputs = if last { 2 } else { STRIP_WIDTH };
        let layer_weights = &weights[weight_at..weight_at + outputs * channels * STRIP_KERNEL];
        input = conv1d(
            &input,
            channels,
            length,
            *dilation,
            layer_weights,
            &biases[bias_at..bias_at + outputs],
            !last,
        );
        weight_at += outputs * channels * STRIP_KERNEL;
        bias_at += outputs;
        channels = outputs;
    }
    input
}

fn conv1d(
    input: &[f32],
    channels: usize,
    length: usize,
    dilation: usize,
    weights: &[f32],
    bias: &[f32],
    relu: bool,
) -> Vec<f32> {
    let half = (STRIP_KERNEL / 2 * dilation) as isize;
    let mut output = vec![0.0f32; bias.len() * length];
    for (out, row) in output.chunks_exact_mut(length).enumerate() {
        row.fill(bias[out]);
        for channel in 0..channels {
            let source = &input[channel * length..(channel + 1) * length];
            for tap in 0..STRIP_KERNEL {
                let weight = weights[(out * channels + channel) * STRIP_KERNEL + tap];
                let shift = tap as isize * dilation as isize - half;
                let start = (-shift).max(0) as usize;
                let end = (length as isize - shift).clamp(0, length as isize) as usize;
                for position in start..end {
                    row[position] += weight * source[(position as isize + shift) as usize];
                }
            }
        }
        if relu {
            row.iter_mut().for_each(|value| *value = value.max(0.0));
        }
    }
    output
}

fn best_side_pair(logits: &[f32], min: f64, max: f64) -> Option<(f64, f64, f32)> {
    let length = logits.len() / 2;
    if length == 0 {
        return None;
    }
    let log_softmax = |row: &[f32]| {
        let peak = row.iter().fold(f32::MIN, |a, b| a.max(*b));
        let total = peak
            + row
                .iter()
                .map(|value| (value - peak).exp())
                .sum::<f32>()
                .ln();
        row.iter().map(|value| value - total).collect::<Vec<f32>>()
    };
    let (first, second) = (
        log_softmax(&logits[..length]),
        log_softmax(&logits[length..]),
    );
    let (min, max) = (min.ceil().max(1.0) as usize, max.floor().max(1.0) as usize);
    if max < min {
        return None;
    }
    let mut best: Option<(usize, usize, f32)> = None;
    for start in 0..length {
        for end in start + min..(start + max + 1).min(length) {
            let score = first[start] + second[end];
            if best.is_none_or(|current| score > current.2) {
                best = Some((start, end, score));
            }
        }
    }
    let (start, end, score) = best?;
    let refine = |row: &[f32], at: usize| {
        if at == 0 || at + 1 >= row.len() {
            return at as f64;
        }
        let (a, b, c) = (row[at - 1] as f64, row[at] as f64, row[at + 1] as f64);
        let curvature = a - 2.0 * b + c;
        if curvature >= 0.0 {
            return at as f64;
        }
        at as f64 + (0.5 * (a - c) / curvature).clamp(-0.5, 0.5)
    };
    Some((refine(&first, start), refine(&second, end), score))
}

fn snap_to_step(profile: &[f64], position: f64, radius: f64, outside_first: bool) -> (f64, f64) {
    let window = STRIP_SNAP_WINDOW;
    if profile.len() <= 2 * window {
        return (position, f64::MIN);
    }
    let low = ((position - radius).round().max(window as f64) as usize).min(profile.len());
    let high =
        ((position + radius).round().max(0.0) as usize).min(profile.len().saturating_sub(window));
    if low > high {
        return (position, f64::MIN);
    }
    let mean = |from: usize, to: usize| profile[from..to].iter().sum::<f64>() / (to - from) as f64;
    let mut best = (position, f64::MIN);
    for at in low..=high {
        if at < window || at + window > profile.len() {
            continue;
        }
        let (before, after) = (mean(at - window, at), mean(at, at + window));
        let step = if outside_first {
            before - after
        } else {
            after - before
        };
        if step > best.1 {
            best = (at as f64, step);
        }
    }
    best
}

#[doc(hidden)]
pub fn strip_side_logits_along(features: &[f32]) -> Vec<f32> {
    strip_side_logits(features, &STRIP_ALONG_W, &STRIP_ALONG_B)
}

/// Every ranked box as normalised points, for building training negatives.
pub fn film_border_ranked_quads(thumbnail: &DynamicImage) -> Vec<[[f32; 2]; 4]> {
    let tuning = FilmGateTuning::default();
    let Some(working) = gate_working_rgb(thumbnail, &tuning) else {
        return Vec::new();
    };
    let (width, height) = working.dimensions();
    ranked_gate_quads(&working, None, FilmGatePolarity::Negative, &tuning)
        .iter()
        .map(|quad| {
            quad.map(|point| {
                [
                    (point[0] / width as f64) as f32,
                    (point[1] / height as f64) as f32,
                ]
            })
        })
        .collect()
}

/// The first `count` ranked boxes before snapping, as coarse
/// `[x, y, width, height]` with their step score, each with its snapped quad
/// in normalised points when sane; and the box scorer's preference for the
/// boxes offered to the verifier.
#[doc(hidden)]
pub fn film_border_box_pool(
    thumbnail: &DynamicImage,
    count: usize,
) -> (Vec<([usize; 4], f32, Option<[[f32; 2]; 4]>)>, Vec<f32>) {
    let tuning = FilmGateTuning::default();
    let Some(working) = gate_working_rgb(thumbnail, &tuning) else {
        return (Vec::new(), Vec::new());
    };
    let (width, height) = working.dimensions();
    let Some(search) = GateSearch::new(
        &working,
        count.max(tuning.gate_ranked_boxes),
        None,
        FilmGatePolarity::Negative,
        &tuning,
    ) else {
        return (Vec::new(), Vec::new());
    };
    let boxes = search.ranked[..search.ranked.len().min(count)]
        .iter()
        .map(|candidate| {
            let quad = search.snapped(candidate).map(|quad| {
                quad.map(|point| {
                    [
                        (point[0] / width as f64) as f32,
                        (point[1] / height as f64) as f32,
                    ]
                })
            });
            (
                [candidate.x, candidate.y, candidate.width, candidate.height],
                candidate.score,
                quad,
            )
        })
        .collect();
    (boxes, search.preferences(&working))
}

include!("film_border_verifier_weights.rs");

/// Probability per corner [TL, TR, BR, BL] that it sits on the picture corner.
fn verify_corners(image: &image::RgbImage, quad: &[[f64; 2]; 4]) -> [f32; 4] {
    verify_corners_with_polarity(image, quad, false)
}

fn verify_corners_with_polarity(
    image: &image::RgbImage,
    quad: &[[f64; 2]; 4],
    inverted: bool,
) -> [f32; 4] {
    let mut out = [0.0f32; 4];
    for corner in 0..4 {
        let mut patch = verifier_patch(image, quad, corner);
        if inverted {
            let colour = 3 * VERIFIER_PATCH * VERIFIER_PATCH;
            patch[..colour]
                .iter_mut()
                .for_each(|value| *value = -*value);
        }
        out[corner] = verifier_forward(&patch);
    }
    out
}

fn verifier_patch(image: &image::RgbImage, quad: &[[f64; 2]; 4], corner: usize) -> Vec<f32> {
    let size = VERIFIER_PATCH;
    let (width, height) = image.dimensions();
    let half = (size / 2) as i64;
    let origin_x = quad[corner][0].floor() as i64 - half;
    let origin_y = quad[corner][1].floor() as i64 - half;

    let mut rgb = vec![0.0f32; 3 * size * size];
    let mut inside = vec![false; size * size];
    for row in 0..size {
        let y = (origin_y + row as i64).clamp(0, height as i64 - 1) as u32;
        for col in 0..size {
            let x = (origin_x + col as i64).clamp(0, width as i64 - 1) as u32;
            let pixel = image.get_pixel(x, y);
            for channel in 0..3 {
                rgb[channel * size * size + row * size + col] = pixel[channel] as f32;
            }
            let gx = (origin_x + col as i64) as f64 + 0.5;
            let gy = (origin_y + row as i64) as f64 + 0.5;
            inside[row * size + col] = (0..4).all(|side| {
                let p = quad[side];
                let q = quad[(side + 1) % 4];
                (q[0] - p[0]) * (gy - p[1]) - (q[1] - p[1]) * (gx - p[0]) >= 0.0
            });
        }
    }
    let outside = inside.iter().filter(|inside| !**inside).count();
    if outside > 0 {
        let base: Vec<f64> = (0..3)
            .map(|channel| {
                let plane = &rgb[channel * size * size..(channel + 1) * size * size];
                let sum = plane
                    .iter()
                    .zip(&inside)
                    .filter(|(_, inside)| !**inside)
                    .map(|(value, _)| *value as f64)
                    .sum::<f64>();
                (sum / outside as f64).max(1.0)
            })
            .collect();
        let grey = base.iter().sum::<f64>() / 3.0;
        for channel in 0..3 {
            let gain = (grey / base[channel]) as f32;
            rgb[channel * size * size..(channel + 1) * size * size]
                .iter_mut()
                .for_each(|value| *value *= gain);
        }
    }
    let count = rgb.len() as f64;
    let mean = rgb.iter().map(|value| *value as f64).sum::<f64>() / count;
    let variance = rgb
        .iter()
        .map(|value| (*value as f64 - mean).powi(2))
        .sum::<f64>()
        / count;
    let spread = (variance.sqrt() + 8.0) as f32;
    let mean = mean as f32;

    let mut input = vec![0.0f32; 4 * size * size];
    for row in 0..size {
        for col in 0..size {
            let source_row = if corner >= 2 { size - 1 - row } else { row };
            let source_col = if corner == 1 || corner == 2 {
                size - 1 - col
            } else {
                col
            };
            for channel in 0..3 {
                input[channel * size * size + row * size + col] =
                    (rgb[channel * size * size + source_row * size + source_col] - mean) / spread;
            }
            input[3 * size * size + row * size + col] = if inside[source_row * size + source_col] {
                1.0
            } else {
                0.0
            };
        }
    }
    input
}

fn verifier_forward(input: &[f32]) -> f32 {
    let size = VERIFIER_PATCH;
    let layer1 = conv3x3_relu_pool(input, 4, size, &VERIFIER_C1_W, &VERIFIER_C1_B);
    let layer2 = conv3x3_relu_pool(&layer1, 8, size / 2, &VERIFIER_C2_W, &VERIFIER_C2_B);
    let layer3 = conv3x3_relu_pool(&layer2, 16, size / 4, &VERIFIER_C3_W, &VERIFIER_C3_B);
    let logit = layer3
        .iter()
        .zip(VERIFIER_FC_W.iter())
        .map(|(value, weight)| value * weight)
        .sum::<f32>()
        + VERIFIER_FC_B;
    1.0 / (1.0 + (-logit).exp())
}

fn conv3x3_relu_pool(
    input: &[f32],
    channels: usize,
    size: usize,
    weights: &[f32],
    bias: &[f32],
) -> Vec<f32> {
    let outputs = bias.len();
    let mut convolved = vec![0.0f32; outputs * size * size];
    for (output, plane) in convolved.chunks_exact_mut(size * size).enumerate() {
        plane.fill(bias[output]);
        for channel in 0..channels {
            let source = &input[channel * size * size..(channel + 1) * size * size];
            for ky in 0..3usize {
                for kx in 0..3usize {
                    let weight = weights[((output * channels + channel) * 3 + ky) * 3 + kx];
                    let row_start = 1usize.saturating_sub(ky);
                    let row_end = (size + 1 - ky).min(size);
                    let col_start = 1usize.saturating_sub(kx);
                    let col_end = (size + 1 - kx).min(size);
                    for row in row_start..row_end {
                        let y = row + ky - 1;
                        let target = &mut plane[row * size + col_start..row * size + col_end];
                        let from = &source[y * size + col_start + kx - 1..];
                        for (value, sample) in target.iter_mut().zip(from) {
                            *value += weight * sample;
                        }
                    }
                }
            }
        }
        plane.iter_mut().for_each(|value| *value = value.max(0.0));
    }
    let pooled_size = size / 2;
    let mut pooled = vec![0.0f32; outputs * pooled_size * pooled_size];
    for output in 0..outputs {
        for row in 0..pooled_size {
            for col in 0..pooled_size {
                let at = |y: usize, x: usize| convolved[output * size * size + y * size + x];
                pooled[output * pooled_size * pooled_size + row * pooled_size + col] =
                    at(2 * row, 2 * col)
                        .max(at(2 * row, 2 * col + 1))
                        .max(at(2 * row + 1, 2 * col))
                        .max(at(2 * row + 1, 2 * col + 1));
            }
        }
    }
    pooled
}

fn box_scorer_preference(
    working: &image::RgbImage,
    regions: &[[f32; 4]],
    geometry: &[[f32; 3]],
    inverted: bool,
) -> Vec<f32> {
    let width = BOX_SCORER_WIDTH;
    let image = box_scorer_image(working, inverted);
    let (rows, cols) = (
        working.height() as usize / BOX_SCORER_CELL,
        working.width() as usize / BOX_SCORER_CELL,
    );
    let (half_rows, half_cols) = (rows / 2, cols / 2);
    let masks: Vec<Vec<f32>> = regions
        .iter()
        .map(|region| box_coverage(region, (BOX_SCORER_CELL * 2) as f32, half_rows, half_cols))
        .collect();
    let mut preference = vec![0.0f32; regions.len()];
    for model in 0..BOX_SCORER_MODELS {
        let slice =
            |weights: &'static [f32], size: usize| &weights[model * size..(model + 1) * size];
        let first = max_pool2(
            &conv3x3_relu(
                &image,
                3,
                rows,
                cols,
                slice(&BOX_SCORER_C1_W, width * 27),
                slice(&BOX_SCORER_C1_B, width),
                true,
            ),
            width,
            rows,
            cols,
        );
        let channels = 2 * width;
        let shared = channels_last(
            &conv3x3_relu(
                &first,
                width,
                half_rows,
                half_cols,
                slice(&BOX_SCORER_C2_W, channels * width * 9),
                slice(&BOX_SCORER_C2_B, channels),
                false,
            ),
            channels,
        );
        let mask_taps = taps_last(slice(&BOX_SCORER_C2_MASK_W, channels * 9), channels, 1);
        let third_taps = taps_last(
            slice(&BOX_SCORER_C3_W, channels * channels * 9),
            channels,
            channels,
        );
        let fourth_taps = taps_last(
            slice(&BOX_SCORER_C4_W, channels * channels * 9),
            channels,
            channels,
        );
        let logits: Vec<f32> = masks
            .iter()
            .zip(geometry)
            .map(|(mask, geometry)| {
                let mut second = shared.clone();
                conv3x3_add_channels_last(&mut second, mask, half_rows, half_cols, 1, &mask_taps);
                second.iter_mut().for_each(|value| *value = value.max(0.0));
                let (rows, cols) = (half_rows / 2, half_cols / 2);
                let second = max_pool2_channels_last(&second, channels, half_rows, half_cols);
                let mut third = bias_map(slice(&BOX_SCORER_C3_B, channels), rows * cols);
                conv3x3_add_channels_last(&mut third, &second, rows, cols, channels, &third_taps);
                third.iter_mut().for_each(|value| *value = value.max(0.0));
                let mut fourth = bias_map(slice(&BOX_SCORER_C4_B, channels), rows * cols);
                conv3x3_add_channels_last(&mut fourth, &third, rows, cols, channels, &fourth_taps);
                fourth.iter_mut().for_each(|value| *value = value.max(0.0));
                let mut peak = vec![f32::MIN; channels];
                let mut mean = vec![0.0f32; channels];
                for pixel in fourth.chunks_exact(channels) {
                    for channel in 0..channels {
                        peak[channel] = peak[channel].max(pixel[channel]);
                        mean[channel] += pixel[channel] / (rows * cols) as f32;
                    }
                }
                let mut features = peak;
                features.extend(mean);
                features.extend_from_slice(geometry);
                let inputs = features.len();
                let hidden_weights = slice(&BOX_SCORER_FC1_W, BOX_SCORER_HIDDEN * inputs);
                let hidden_bias = slice(&BOX_SCORER_FC1_B, BOX_SCORER_HIDDEN);
                let output_weights = slice(&BOX_SCORER_FC2_W, BOX_SCORER_HIDDEN);
                (0..BOX_SCORER_HIDDEN)
                    .map(|unit| {
                        let row = &hidden_weights[unit * inputs..(unit + 1) * inputs];
                        let value = row.iter().zip(&features).map(|(w, x)| w * x).sum::<f32>()
                            + hidden_bias[unit];
                        value.max(0.0) * output_weights[unit]
                    })
                    .sum::<f32>()
                    + BOX_SCORER_FC2_B[model]
            })
            .collect();
        let peak = logits.iter().fold(f32::MIN, |a, b| a.max(*b));
        let log_total = peak
            + logits
                .iter()
                .map(|logit| (logit - peak).exp())
                .sum::<f32>()
                .ln();
        for (value, logit) in preference.iter_mut().zip(&logits) {
            *value += (logit - log_total) / BOX_SCORER_MODELS as f32;
        }
    }
    for (rank, value) in preference.iter_mut().enumerate() {
        *value -= BOX_SCORER_RANK_COST * rank as f32;
    }
    preference
}

fn box_scorer_image(working: &image::RgbImage, inverted: bool) -> Vec<f32> {
    let cell = BOX_SCORER_CELL;
    let (rows, cols) = (
        working.height() as usize / cell,
        working.width() as usize / cell,
    );
    let mut image = vec![0.0f32; 3 * rows * cols];
    for row in 0..rows {
        for col in 0..cols {
            let mut sum = [0.0f32; 3];
            for y in row * cell..(row + 1) * cell {
                for x in col * cell..(col + 1) * cell {
                    let pixel = working.get_pixel(x as u32, y as u32);
                    for channel in 0..3 {
                        sum[channel] += pixel[channel] as f32;
                    }
                }
            }
            for channel in 0..3 {
                image[channel * rows * cols + row * cols + col] =
                    sum[channel] / (cell * cell) as f32;
            }
        }
    }
    let count = image.len() as f64;
    let mean = image.iter().map(|value| *value as f64).sum::<f64>() / count;
    let variance = image
        .iter()
        .map(|value| (*value as f64 - mean).powi(2))
        .sum::<f64>()
        / count;
    let (mean, spread) = (mean as f32, (variance.sqrt() + 8.0) as f32);
    let sign = if inverted { -1.0 } else { 1.0 };
    image
        .iter_mut()
        .for_each(|value| *value = (*value - mean) / spread * sign);
    image
}

fn box_coverage(region: &[f32; 4], cell: f32, rows: usize, cols: usize) -> Vec<f32> {
    let overlap = |index: usize, low: f32, high: f32| {
        ((index as f32 + 1.0).min(high / cell) - (index as f32).max(low / cell)).clamp(0.0, 1.0)
    };
    let mut mask = vec![0.0f32; rows * cols];
    for row in 0..rows {
        let vertical = overlap(row, region[1], region[3]);
        for col in 0..cols {
            mask[row * cols + col] = vertical * overlap(col, region[0], region[2]);
        }
    }
    mask
}

fn conv3x3_relu(
    input: &[f32],
    channels: usize,
    rows: usize,
    cols: usize,
    weights: &[f32],
    bias: &[f32],
    relu: bool,
) -> Vec<f32> {
    let plane_size = rows * cols;
    let mut output = vec![0.0f32; bias.len() * plane_size];
    for (out, plane) in output.chunks_exact_mut(plane_size).enumerate() {
        plane.fill(bias[out]);
        for channel in 0..channels {
            let source = &input[channel * plane_size..(channel + 1) * plane_size];
            for ky in 0..3usize {
                for kx in 0..3usize {
                    let weight = weights[((out * channels + channel) * 3 + ky) * 3 + kx];
                    let (col_start, col_end) =
                        (1usize.saturating_sub(kx), (cols + 1 - kx).min(cols));
                    for row in 1usize.saturating_sub(ky)..(rows + 1 - ky).min(rows) {
                        let y = row + ky - 1;
                        let target = &mut plane[row * cols + col_start..row * cols + col_end];
                        let from = &source[y * cols + col_start + kx - 1..];
                        for (value, sample) in target.iter_mut().zip(from) {
                            *value += weight * sample;
                        }
                    }
                }
            }
        }
        if relu {
            plane.iter_mut().for_each(|value| *value = value.max(0.0));
        }
    }
    output
}

fn max_pool2(input: &[f32], channels: usize, rows: usize, cols: usize) -> Vec<f32> {
    let (pooled_rows, pooled_cols) = (rows / 2, cols / 2);
    let mut pooled = vec![0.0f32; channels * pooled_rows * pooled_cols];
    for channel in 0..channels {
        let at = |y: usize, x: usize| input[channel * rows * cols + y * cols + x];
        for row in 0..pooled_rows {
            for col in 0..pooled_cols {
                pooled[(channel * pooled_rows + row) * pooled_cols + col] = at(2 * row, 2 * col)
                    .max(at(2 * row, 2 * col + 1))
                    .max(at(2 * row + 1, 2 * col))
                    .max(at(2 * row + 1, 2 * col + 1));
            }
        }
    }
    pooled
}

fn channels_last(input: &[f32], channels: usize) -> Vec<f32> {
    let plane = input.len() / channels;
    let mut output = vec![0.0f32; input.len()];
    for channel in 0..channels {
        for index in 0..plane {
            output[index * channels + channel] = input[channel * plane + index];
        }
    }
    output
}

fn taps_last(weights: &[f32], outputs: usize, inputs: usize) -> Vec<f32> {
    let mut taps = vec![0.0f32; weights.len()];
    for output in 0..outputs {
        for input in 0..inputs {
            for tap in 0..9 {
                taps[(tap * inputs + input) * outputs + output] =
                    weights[(output * inputs + input) * 9 + tap];
            }
        }
    }
    taps
}

fn bias_map(bias: &[f32], pixels: usize) -> Vec<f32> {
    bias.iter()
        .copied()
        .cycle()
        .take(bias.len() * pixels)
        .collect()
}

fn conv3x3_add_channels_last(
    output: &mut [f32],
    input: &[f32],
    rows: usize,
    cols: usize,
    inputs: usize,
    taps: &[f32],
) {
    let outputs = output.len() / (rows * cols);
    for row in 0..rows {
        for col in 0..cols {
            let target =
                &mut output[(row * cols + col) * outputs..(row * cols + col + 1) * outputs];
            for ky in 0..3 {
                let Some(y) = (row + ky).checked_sub(1).filter(|y| *y < rows) else {
                    continue;
                };
                for kx in 0..3 {
                    let Some(x) = (col + kx).checked_sub(1).filter(|x| *x < cols) else {
                        continue;
                    };
                    let source = &input[(y * cols + x) * inputs..(y * cols + x + 1) * inputs];
                    let tap = &taps
                        [(ky * 3 + kx) * inputs * outputs..(ky * 3 + kx + 1) * inputs * outputs];
                    for (value, weights) in source.iter().zip(tap.chunks_exact(outputs)) {
                        if *value == 0.0 {
                            continue;
                        }
                        for (sum, weight) in target.iter_mut().zip(weights) {
                            *sum += value * weight;
                        }
                    }
                }
            }
        }
    }
}

fn max_pool2_channels_last(input: &[f32], channels: usize, rows: usize, cols: usize) -> Vec<f32> {
    let (pooled_rows, pooled_cols) = (rows / 2, cols / 2);
    let mut pooled = vec![f32::MIN; pooled_rows * pooled_cols * channels];
    for row in 0..pooled_rows * 2 {
        for col in 0..pooled_cols * 2 {
            let source = &input[(row * cols + col) * channels..(row * cols + col + 1) * channels];
            let at = ((row / 2) * pooled_cols + col / 2) * channels;
            for (value, sample) in pooled[at..at + channels].iter_mut().zip(source) {
                *value = value.max(*sample);
            }
        }
    }
    pooled
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::imageops::FilterType;
    use image::{DynamicImage, GrayImage, Luma};
    use imageproc::drawing::{draw_filled_rect_mut, draw_polygon_mut};
    use imageproc::rect::Rect;

    fn textured_film_strip() -> GrayImage {
        let mut image = GrayImage::from_pixel(320, 210, Luma([178]));
        draw_filled_rect_mut(&mut image, Rect::at(48, 38).of_size(226, 136), Luma([62]));

        for x in (22..300).step_by(30) {
            draw_filled_rect_mut(&mut image, Rect::at(x, 9).of_size(14, 19), Luma([235]));
            draw_filled_rect_mut(&mut image, Rect::at(x, 182).of_size(14, 19), Luma([235]));
        }
        for y in (52..168).step_by(16) {
            draw_filled_rect_mut(&mut image, Rect::at(70, y).of_size(175, 4), Luma([90]));
        }
        image
    }

    fn sprocket_bordered_strip() -> image::RgbImage {
        let mut image = image::RgbImage::from_pixel(420, 340, image::Rgb([180, 180, 180]));
        draw_filled_rect_mut(
            &mut image,
            Rect::at(0, 0).of_size(420, 10),
            image::Rgb([255, 255, 255]),
        );
        draw_filled_rect_mut(
            &mut image,
            Rect::at(0, 330).of_size(420, 10),
            image::Rgb([255, 255, 255]),
        );
        draw_filled_rect_mut(
            &mut image,
            Rect::at(20, 10).of_size(380, 320),
            image::Rgb([175, 175, 175]),
        );
        for x in (35..390).step_by(35) {
            draw_filled_rect_mut(
                &mut image,
                Rect::at(x, 15).of_size(16, 20),
                image::Rgb([225, 225, 225]),
            );
            draw_filled_rect_mut(
                &mut image,
                Rect::at(x, 300).of_size(16, 20),
                image::Rgb([225, 225, 225]),
            );
        }
        draw_filled_rect_mut(
            &mut image,
            Rect::at(60, 60).of_size(300, 200),
            image::Rgb([130, 130, 130]),
        );
        for y in (70..250).step_by(14) {
            draw_filled_rect_mut(
                &mut image,
                Rect::at(75, y).of_size(270, 3),
                image::Rgb([150, 150, 150]),
            );
        }
        image
    }

    #[test]
    fn blank_thumbnail_falls_back_to_a_centered_safe_frame() {
        let image = DynamicImage::ImageLuma8(GrayImage::from_pixel(320, 200, Luma([16])));
        let result = detect_film_border(&image);

        assert_eq!(result.confidence, DetectionConfidence::Low);
        assert_eq!(result.status, "fallback_safe");
        assert_eq!(result.points, FilmBorderDetection::fallback().points);
    }

    #[test]
    fn fallback_uses_the_roll_aspect_and_keeps_an_80_percent_center() {
        let square = FilmBorderDetection::fallback_for_frame(600, 600, Some("120 (6x6)"));
        assert_eq!(square.status, "fallback_safe");
        assert!((square.points[0][0] - 0.1).abs() < 1.0e-5);
        assert!((square.points[0][1] - 0.1).abs() < 1.0e-5);
        assert!((square.points[2][0] - 0.9).abs() < 1.0e-5);
        assert!((square.points[2][1] - 0.9).abs() < 1.0e-5);

        let portrait = FilmBorderDetection::fallback_for_frame(400, 600, Some("120 (6x7)"));
        assert!((portrait.points[0][0] - 0.15714286).abs() < 1.0e-5);
        assert!((portrait.points[0][1] - 0.1).abs() < 1.0e-5);
        assert!((portrait.points[2][0] - 0.84285714).abs() < 1.0e-5);
        assert!((portrait.points[2][1] - 0.9).abs() < 1.0e-5);
    }

    #[test]
    fn detects_a_small_centered_gate() {
        let mut image = GrayImage::from_pixel(400, 260, Luma([184]));
        draw_filled_rect_mut(&mut image, Rect::at(154, 88).of_size(92, 84), Luma([58]));
        for y in (96..168).step_by(10) {
            draw_filled_rect_mut(&mut image, Rect::at(166, y).of_size(66, 3), Luma([86]));
        }

        let result = detect_film_border(&DynamicImage::ImageLuma8(image));

        assert_eq!(result.confidence, DetectionConfidence::High);
        assert!((result.points[0][0] - 154.0 / 399.0).abs() < 0.04);
        assert!((result.points[0][1] - 88.0 / 259.0).abs() < 0.04);
        assert!((result.points[2][0] - 246.0 / 399.0).abs() < 0.04);
        assert!((result.points[2][1] - 172.0 / 259.0).abs() < 0.04);
    }

    #[test]
    fn detects_a_clear_quadrilateral() {
        let mut image = GrayImage::from_pixel(400, 260, Luma([8]));
        let polygon = [
            Point::new(42, 35),
            Point::new(355, 28),
            Point::new(370, 224),
            Point::new(32, 232),
        ];
        draw_polygon_mut(&mut image, &polygon, Luma([240]));

        let result = detect_film_border(&DynamicImage::ImageLuma8(image));

        assert_eq!(result.confidence, DetectionConfidence::High);
        assert!(result.points[0][0] < 0.2);
        assert!(result.points[0][1] < 0.2);
        assert!(result.points[2][0] > 0.8);
        assert!(result.points[2][1] > 0.8);
    }

    #[test]
    fn detects_inner_gate_in_a_textured_film_strip() {
        let result = detect_film_border(&DynamicImage::ImageLuma8(textured_film_strip()));

        assert_eq!(result.confidence, DetectionConfidence::High);
        assert_eq!(result.status, "detected_gradient");
        assert!((result.points[0][0] - 48.0 / 319.0).abs() < 0.03);
        assert!((result.points[0][1] - 38.0 / 209.0).abs() < 0.03);
        assert!((result.points[2][0] - 274.0 / 319.0).abs() < 0.03);
        assert!((result.points[2][1] - 174.0 / 209.0).abs() < 0.03);
    }

    #[test]
    fn sprocket_strip_outer_edge_does_not_steal_the_gate_edges() {
        let result = detect_film_border_with_format(
            &DynamicImage::ImageRgb8(sprocket_bordered_strip()),
            Some("135"),
        );

        assert_eq!(result.confidence, DetectionConfidence::High);
        assert!(
            matches!(
                result.status,
                "detected_gate" | "detected_strip" | "detected_gradient"
            ),
            "unexpected detector status: {}",
            result.status
        );
        let top = (result.points[0][1] + result.points[1][1]) * 0.5;
        let bottom = (result.points[2][1] + result.points[3][1]) * 0.5;
        assert!(
            (0.14..0.25).contains(&top),
            "top edge stayed on the outer sprocket strip: {top}"
        );
        assert!(
            (0.70..0.82).contains(&bottom),
            "bottom edge stayed on the outer sprocket strip: {bottom}"
        );
    }

    #[test]
    fn large_preview_keeps_gate_accuracy_after_analysis_downsampling() {
        let large =
            image::imageops::resize(&textured_film_strip(), 1600, 1050, FilterType::Nearest);
        let dynamic = DynamicImage::ImageLuma8(large);
        let analysis = analysis_grayscale(&dynamic);

        assert_eq!(analysis.dimensions(), (640, 420));

        let result = detect_film_border(&dynamic);
        assert_eq!(result.confidence, DetectionConfidence::High);
        assert_eq!(result.status, "detected_gradient");
        assert!((result.points[0][0] - 48.0 / 319.0).abs() < 0.03);
        assert!((result.points[0][1] - 38.0 / 209.0).abs() < 0.03);
        assert!((result.points[2][0] - 274.0 / 319.0).abs() < 0.03);
        assert!((result.points[2][1] - 174.0 / 209.0).abs() < 0.03);
    }

    #[test]
    fn analysis_downsampling_averages_source_area_instead_of_point_sampling() {
        let mut image = GrayImage::from_pixel(1280, 640, Luma([0]));
        for y in 0..640 {
            for x in (0..1280).step_by(2) {
                image.put_pixel(x, y, Luma([255]));
            }
        }

        let analysis = analysis_grayscale(&DynamicImage::ImageLuma8(image));

        assert_eq!(analysis.dimensions(), (640, 320));
        assert!(analysis
            .pixels()
            .all(|pixel| (pixel[0] as i32 - 128).abs() <= 1));
    }

    #[test]
    fn roll_formats_map_to_the_standard_frame_prior() {
        assert_eq!(expected_frame_aspect("135"), Some(3.0 / 2.0));
        assert_eq!(expected_frame_aspect("135 Half-frame"), Some(4.0 / 3.0));
        assert_eq!(expected_frame_aspect("120 (6x6)"), Some(1.0));
        assert_eq!(expected_frame_aspect("120 (6x7)"), Some(6.0 / 7.0));
        assert_eq!(expected_frame_aspect("120 (6x9)"), Some(6.0 / 9.0));
        assert_eq!(expected_frame_aspect("XPan"), Some(65.0 / 24.0));
        assert_eq!(expected_frame_aspect("APS"), None);
    }

    #[test]
    fn aspect_prior_weights_candidates_without_rejecting_unusual_frames() {
        let three_by_two = [
            Point::new(0, 0),
            Point::new(300, 0),
            Point::new(300, 200),
            Point::new(0, 200),
        ];
        let square = [
            Point::new(0, 0),
            Point::new(200, 0),
            Point::new(200, 200),
            Point::new(0, 200),
        ];

        let square_as_three_by_two = candidate_aspect_score(&square, Some(3.0 / 2.0));
        let square_as_square = candidate_aspect_score(&square, Some(1.0));
        assert!(square_as_square > square_as_three_by_two);
        assert!(square_as_three_by_two > 0.0);
        assert!(candidate_aspect_score(&three_by_two, Some(3.0 / 2.0)) > 0.98);
    }

    #[test]
    fn automatic_detection_uses_separate_horizontal_and_vertical_insets() {
        let points = [
            Point::new(0, 0),
            Point::new(99, 0),
            Point::new(99, 99),
            Point::new(0, 99),
        ];

        let result = detected_result(points, 100, 100, "synthetic", 1.0, true);

        let expected = [[0.01, 0.02], [0.99, 0.02], [0.99, 0.98], [0.01, 0.98]];
        for (point, expected) in result.points.iter().zip(expected) {
            assert!((point[0] - expected[0]).abs() < 1.0e-5);
            assert!((point[1] - expected[1]).abs() < 1.0e-5);
        }
    }

    #[test]
    fn automatic_detection_insets_a_portrait_frame_by_its_own_long_edge() {
        let points = [
            Point::new(0, 0),
            Point::new(49, 0),
            Point::new(49, 99),
            Point::new(0, 99),
        ];

        let result = detected_result(points, 50, 100, "synthetic", 1.0, true);

        let expected = [[0.02, 0.01], [0.98, 0.01], [0.98, 0.99], [0.02, 0.99]];
        for (point, expected) in result.points.iter().zip(expected) {
            assert!((point[0] - expected[0]).abs() < 1.0e-5);
            assert!((point[1] - expected[1]).abs() < 1.0e-5);
        }
    }

    #[test]
    fn automatic_detection_insets_rotated_long_edges_toward_the_center() {
        const HALF_LONG: f32 = 0.40;
        const HALF_SHORT: f32 = 0.20;
        let angle = 30.0f32.to_radians();
        let along = [angle.cos(), angle.sin()];
        let across = [-angle.sin(), angle.cos()];
        let point = |along_scale: f32, across_scale: f32| {
            [
                0.5 + along[0] * HALF_LONG * along_scale + across[0] * HALF_SHORT * across_scale,
                0.5 + along[1] * HALF_LONG * along_scale + across[1] * HALF_SHORT * across_scale,
            ]
        };
        let points = [
            point(-1.0, -1.0),
            point(1.0, -1.0),
            point(1.0, 1.0),
            point(-1.0, 1.0),
        ];
        let result = inset_automatic_pixels(points);
        for inset in result {
            let offset = [inset[0] - 0.5, inset[1] - 0.5];
            let along_offset = offset[0] * along[0] + offset[1] * along[1];
            let across_offset = offset[0] * across[0] + offset[1] * across[1];
            assert!((along_offset.abs() - 0.392).abs() < 1.0e-5);
            assert!((across_offset.abs() - 0.192).abs() < 1.0e-5);
        }
    }

    fn prior_sample(points: [[f32; 2]; 4], confirmed: bool) -> FilmAreaPriorSample {
        FilmAreaPriorSample {
            points,
            confirmed,
            confidence: DetectionConfidence::High,
        }
    }

    #[test]
    fn roll_prior_requires_three_high_results_without_a_confirmed_frame() {
        let points = [[0.1, 0.1], [0.9, 0.1], [0.9, 0.9], [0.1, 0.9]];
        assert!(film_area_prior_from_samples(&[
            prior_sample(points, false),
            prior_sample(points, false),
        ])
        .is_none());

        let prior = film_area_prior_from_samples(&[
            prior_sample(points, false),
            prior_sample(points, false),
            prior_sample(points, false),
        ])
        .expect("three consistent High results form a prior");
        assert_eq!(prior.points, points);
        assert_eq!(prior.sample_count, 3);
    }

    #[test]
    fn one_confirmed_frame_is_enough_but_disagreement_disables_the_prior() {
        let points = [[0.1, 0.1], [0.9, 0.1], [0.9, 0.9], [0.1, 0.9]];
        assert!(film_area_prior_from_samples(&[prior_sample(points, true)]).is_some());

        let shifted = [[0.2, 0.1], [1.0, 0.1], [1.0, 0.9], [0.2, 0.9]];
        assert!(film_area_prior_from_samples(&[
            prior_sample(points, true),
            prior_sample(shifted, true),
        ])
        .is_none());
    }

    #[test]
    fn a_dominant_confirmed_cluster_ignores_one_outlier() {
        let points = [[0.1, 0.1], [0.9, 0.1], [0.9, 0.9], [0.1, 0.9]];
        let shifted = [[0.2, 0.1], [1.0, 0.1], [1.0, 0.9], [0.2, 0.9]];

        let prior = film_area_prior_from_samples(&[
            prior_sample(points, true),
            prior_sample(points, true),
            prior_sample(points, true),
            prior_sample(shifted, true),
        ])
        .expect("three agreeing confirmations form a prior");
        assert_eq!(prior.points, points);
        assert_eq!(prior.sample_count, 3);
    }

    #[test]
    fn source_common_area_is_contained_by_every_confirmed_selection() {
        let full = [[0.05, 0.0], [0.96, 0.0], [0.96, 1.0], [0.05, 1.0]];
        let right_half = [[0.45, 0.04], [0.95, 0.04], [0.95, 0.95], [0.45, 0.95]];
        let prior = film_area_prior_from_common_area(&[
            prior_sample(full, true),
            prior_sample(right_half, true),
        ])
        .expect("overlapping confirmed selections have a common area");

        assert!(prior.safe_envelope);
        assert_eq!(prior.sample_count, 2);
        assert!(prior
            .points
            .iter()
            .all(|point| point_in_convex_quad(*point, &full)));
        assert!(prior
            .points
            .iter()
            .all(|point| point_in_convex_quad(*point, &right_half)));

        let applied = apply_roll_prior(
            FilmBorderDetection {
                points: right_half,
                confidence: DetectionConfidence::High,
                status: "detected_gradient",
            },
            &prior,
        );
        assert_eq!(applied.status, "source_prior_safe");
        assert_eq!(applied.confidence, DetectionConfidence::Low);
    }

    #[test]
    fn disjoint_source_confirmations_do_not_form_a_common_area() {
        let left = [[0.0, 0.0], [0.4, 0.0], [0.4, 1.0], [0.0, 1.0]];
        let right = [[0.6, 0.0], [1.0, 0.0], [1.0, 1.0], [0.6, 1.0]];
        assert!(film_area_prior_from_common_area(&[
            prior_sample(left, true),
            prior_sample(right, true),
        ])
        .is_none());
    }

    #[test]
    fn roll_prior_uses_consistent_detection_and_insets_the_median_fallback() {
        let prior = FilmAreaPrior {
            points: [[0.1, 0.1], [0.9, 0.1], [0.9, 0.9], [0.1, 0.9]],
            sample_count: 3,
            safe_envelope: false,
        };
        let local = FilmBorderDetection {
            points: [[0.125, 0.1], [0.9, 0.1], [0.9, 0.9], [0.1, 0.9]],
            confidence: DetectionConfidence::High,
            status: "detected_gradient",
        };
        let adopted = apply_roll_prior(local.clone(), &prior);
        assert_eq!(adopted.status, "detected_roll_prior");
        assert_eq!(adopted.confidence, DetectionConfidence::High);
        assert_eq!(adopted.points, local.points);

        let failed = FilmBorderDetection::fallback();
        let inherited = apply_roll_prior(failed, &prior);
        assert_eq!(inherited.confidence, DetectionConfidence::Low);
        assert_eq!(inherited.status, "prior_inherited");
        assert_eq!(
            inherited.points,
            inset_points(prior.points, ROLL_PRIOR_INSET)
        );
    }

    /// A synthetic scan: open light panel outside the film body, a uniform
    /// pale rebate band inside the film edge, and textured picture content
    /// inside the gate. The gradient detector lands on the film-body boundary;
    /// the gate refinement has to walk each edge in to the rebate's end.
    fn boundary_scan_thumbnail() -> DynamicImage {
        let mut image = image::RgbImage::from_pixel(400, 260, image::Rgb([244, 244, 244]));
        // Film body: rebate from (40, 30) to (360, 230).
        draw_filled_rect_mut(
            &mut image,
            Rect::at(40, 30).of_size(320, 200),
            image::Rgb([212, 172, 132]),
        );
        // Picture gate: textured content from (60, 50) to (340, 210).
        for y in 50..210 {
            for x in 60..340 {
                let value = ((x * 5 + y * 9) % 97) as u8;
                image.put_pixel(
                    x,
                    y,
                    image::Rgb([40 + value, 60 + value / 2, 80 + value / 3]),
                );
            }
        }
        DynamicImage::ImageRgb8(image)
    }

    #[test]
    fn refinement_walks_edges_in_to_the_frame_gate() {
        let thumbnail = boundary_scan_thumbnail();
        let boundary = [
            Point::new(40, 30),
            Point::new(359, 30),
            Point::new(359, 229),
            Point::new(40, 229),
        ];

        let refined = refine_to_gate(&thumbnail, boundary, 400, 260);

        // The gate sits 20 px inside the film boundary on every side.
        let expected_corners = [
            Point::new(60, 50),
            Point::new(339, 50),
            Point::new(339, 209),
            Point::new(60, 209),
        ];
        for (corner, expected) in refined.iter().zip(expected_corners.iter()) {
            assert!(
                (corner.x - expected.x).abs() <= 3 && (corner.y - expected.y).abs() <= 3,
                "corner {corner:?} vs {expected:?}"
            );
        }
    }

    #[test]
    fn refinement_keeps_a_quad_that_already_sits_on_a_uniform_picture() {
        // The gate is flush with the detected quad, and the picture interior is
        // one uniform colour: there is no rebate band to walk through, so every
        // edge must keep its detected line.
        let mut image = image::RgbImage::from_pixel(400, 260, image::Rgb([244, 244, 244]));
        draw_filled_rect_mut(
            &mut image,
            Rect::at(60, 50).of_size(280, 160),
            image::Rgb([190, 150, 120]),
        );
        let thumbnail = DynamicImage::ImageRgb8(image);
        let gate = [
            Point::new(60, 50),
            Point::new(339, 50),
            Point::new(339, 209),
            Point::new(60, 209),
        ];

        let refined = refine_to_gate(&thumbnail, gate, 400, 260);

        assert_eq!(refined, gate);
    }

    #[test]
    fn rejects_extreme_perspective() {
        let points = [
            Point::new(10, 10),
            Point::new(390, 10),
            Point::new(210, 30),
            Point::new(190, 30),
        ];
        assert!(!validate_quad(&points, 400, 260, polygon_area(&points)));
    }

    #[test]
    fn positive_polarity_detects_a_bright_picture_on_a_dark_base() {
        let mut image = GrayImage::from_pixel(400, 260, Luma([42]));
        draw_filled_rect_mut(&mut image, Rect::at(70, 50).of_size(260, 160), Luma([205]));
        for y in (62..198).step_by(14) {
            draw_filled_rect_mut(&mut image, Rect::at(88, y).of_size(224, 4), Luma([150]));
        }
        let thumbnail = DynamicImage::ImageLuma8(image);

        let (estimated, strong) = estimate_film_gate_polarity(&thumbnail);
        assert_eq!(estimated, FilmGatePolarity::Positive);
        assert!(strong);

        let result = detect_film_border_with_polarity(&thumbnail, None, FilmGatePolarity::Positive);
        assert_eq!(result.confidence, DetectionConfidence::High);
        assert!((result.points[0][0] - 70.0 / 399.0).abs() < 0.06);
        assert!((result.points[0][1] - 50.0 / 259.0).abs() < 0.06);
        assert!((result.points[2][0] - 330.0 / 399.0).abs() < 0.06);
        assert!((result.points[2][1] - 210.0 / 259.0).abs() < 0.06);

        let automatic = detect_film_border(&thumbnail);
        assert_eq!(automatic.confidence, DetectionConfidence::High);
        assert!(matches!(
            automatic.status,
            "detected_gate" | "detected_strip" | "detected_gradient"
        ));
    }

    #[test]
    fn strip_height_prior_tracks_sprocket_pitch_and_tuning() {
        let view = StripView {
            transposed: false,
            along: 1,
            across: 1,
            near: 40.0,
            far: 378.0,
            pitch: Some(57.0),
            rgb: vec![[0.0; 3]],
        };
        let tuning = FilmGateTuning::default();
        let measured = strip_measured_height_ratio(&view, &tuning);
        let expected = (24.0 / 4.75) * 57.0 / 338.0;
        assert!((measured - expected).abs() < 1.0e-6);

        let mut custom = tuning;
        custom.sprocket_pitches_per_picture = 4.0;
        let custom_ratio = strip_measured_height_ratio(&view, &custom);
        assert!((custom_ratio - 4.0 * 57.0 / 338.0).abs() < 1.0e-6);

        let priors_135 = gate_aspect_priors(Some("135"), &tuning);
        assert_eq!(priors_135.len(), 1);
        assert!((priors_135[0].0 - 1.5).abs() < 1.0e-6);
        let priors_6x6 = gate_aspect_priors(Some("120 (6x6)"), &tuning);
        assert_eq!(priors_6x6.len(), 1);
        assert!((priors_6x6[0].0 - 1.0).abs() < 1.0e-6);
        assert!(gate_aspect_priors(Some("Loose"), &tuning).len() >= 3);
    }

    #[test]
    fn box_scorer_inverts_positive_picture_polarity() {
        let mut working = image::RgbImage::from_pixel(64, 64, image::Rgb([40, 40, 40]));
        draw_filled_rect_mut(
            &mut working,
            Rect::at(16, 16).of_size(32, 32),
            image::Rgb([200, 190, 180]),
        );
        let normal = box_scorer_image(&working, false);
        let inverted = box_scorer_image(&working, true);
        assert_eq!(normal.len(), inverted.len());
        let worst = normal
            .iter()
            .zip(&inverted)
            .map(|(left, right)| (left + right).abs())
            .fold(0.0f32, f32::max);
        assert!(
            worst < 1.0e-4,
            "positive polarity must negate normalized cells: {worst}"
        );
    }
}
