use std::env;
use std::fs::File;
use std::io::{BufWriter, Write};
use std::process;
use std::time::Instant;

use image::{DynamicImage, GenericImageView};
use serde::{Deserialize, Serialize};

use film_gate_eval::{
    detect_film_border_with_options, film_border_candidates, film_border_ranked_quads,
    DetectionConfidence, FilmGatePolarity,
};

#[derive(Debug, Deserialize)]
struct Manifest {
    items: Vec<ManifestItem>,
}

#[derive(Debug, Deserialize)]
struct ManifestItem {
    id: String,
    image: String,
    #[serde(default)]
    label: Option<Vec<[f32; 2]>>,
    #[serde(default)]
    roll_format: Option<String>,
    #[serde(default)]
    polarity: Option<String>,
    #[serde(default)]
    invert: bool,
}

#[derive(Debug, Serialize)]
struct Record {
    id: String,
    status: String,
    confidence: Option<&'static str>,
    points: Option<[[f32; 2]; 4]>,
    label: Option<Vec<[f32; 2]>>,
    width: Option<u32>,
    height: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    roll_format: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    polarity: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    iou: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    usable: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    duration_ms: Option<f64>,
    /// With `--candidates`: the format-prior box, its corner probabilities and
    /// the gradient search result.
    #[serde(skip_serializing_if = "Option::is_none")]
    gate: Option<[[f32; 2]; 4]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    gate_corners: Option<[f32; 4]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    gradient: Option<[[f32; 2]; 4]>,
    /// With `--candidates`: every ranked box, best first.
    #[serde(skip_serializing_if = "Option::is_none")]
    ranked: Option<Vec<[[f32; 2]; 4]>>,
}

fn usage() -> String {
    "usage: film_gate_eval --manifest <path.json> --out <path.jsonl> [--limit N] [--bench] [--candidates] [--report <path.json>]"
        .to_string()
}

struct Args {
    manifest: String,
    out: String,
    report: Option<String>,
    limit: Option<usize>,
    bench: bool,
    candidates: bool,
}

fn parse_args() -> Result<Args, String> {
    let args: Vec<String> = env::args().skip(1).collect();
    let mut manifest = None;
    let mut out = None;
    let mut report = None;
    let mut limit = None;
    let mut bench = false;
    let mut candidates = false;

    let mut index = 0;
    while index < args.len() {
        let arg = args[index].as_str();
        let mut take_value = |name: &str| -> Result<String, String> {
            index += 1;
            args.get(index)
                .cloned()
                .ok_or_else(|| format!("missing value for {name}\n{}", usage()))
        };
        match arg {
            "--manifest" => manifest = Some(take_value("--manifest")?),
            "--out" => out = Some(take_value("--out")?),
            "--report" => report = Some(take_value("--report")?),
            "--limit" => {
                let value = take_value("--limit")?;
                let parsed = value
                    .parse::<usize>()
                    .map_err(|_| format!("invalid --limit value: {value}"))?;
                limit = Some(parsed);
            }
            "--bench" => bench = true,
            "--candidates" => candidates = true,
            "-h" | "--help" => {
                println!("{}", usage());
                process::exit(0);
            }
            other => return Err(format!("unknown argument: {other}\n{}", usage())),
        }
        index += 1;
    }

    Ok(Args {
        manifest: manifest.ok_or_else(|| format!("--manifest is required\n{}", usage()))?,
        out: out.ok_or_else(|| format!("--out is required\n{}", usage()))?,
        report,
        limit,
        bench,
        candidates,
    })
}

fn polarity_from_name(name: Option<&str>) -> Option<FilmGatePolarity> {
    match name?.trim().to_ascii_lowercase().as_str() {
        "positive" | "pos" => Some(FilmGatePolarity::Positive),
        "negative" | "neg" => Some(FilmGatePolarity::Negative),
        _ => None,
    }
}

fn invert_image(image: &DynamicImage) -> DynamicImage {
    let mut rgb = image.to_rgb8();
    image::imageops::invert(&mut rgb);
    DynamicImage::ImageRgb8(rgb)
}

fn signed_area(points: &[[f64; 2]]) -> f64 {
    points
        .iter()
        .zip(points.iter().cycle().skip(1))
        .take(points.len())
        .map(|(left, right)| left[0] * right[1] - right[0] * left[1])
        .sum::<f64>()
        * 0.5
}

fn polygon_area(points: &[[f64; 2]]) -> f64 {
    if points.len() < 3 {
        return 0.0;
    }
    signed_area(points).abs()
}

fn oriented_polygon(points: &[[f64; 2]]) -> Vec<[f64; 2]> {
    let mut polygon = points.to_vec();
    if signed_area(&polygon) < 0.0 {
        polygon.reverse();
    }
    polygon
}

fn inside(point: [f64; 2], start: [f64; 2], end: [f64; 2]) -> bool {
    (end[0] - start[0]) * (point[1] - start[1]) - (end[1] - start[1]) * (point[0] - start[0])
        >= -1.0e-12
}

fn line_intersection(
    start: [f64; 2],
    end: [f64; 2],
    edge_start: [f64; 2],
    edge_end: [f64; 2],
) -> [f64; 2] {
    let sx = end[0] - start[0];
    let sy = end[1] - start[1];
    let ex = edge_end[0] - edge_start[0];
    let ey = edge_end[1] - edge_start[1];
    let denominator = sx * ey - sy * ex;
    if denominator.abs() < 1.0e-12 {
        return start;
    }
    let dx = edge_start[0] - start[0];
    let dy = edge_start[1] - start[1];
    let t = (dx * ey - dy * ex) / denominator;
    [start[0] + sx * t, start[1] + sy * t]
}

fn clip_polygon(subject: &[[f64; 2]], clip: &[[f64; 2]]) -> Vec<[f64; 2]> {
    let mut output = subject.to_vec();
    for index in 0..clip.len() {
        let edge_start = clip[index];
        let edge_end = clip[(index + 1) % clip.len()];
        let input = output;
        output = Vec::new();
        if input.is_empty() {
            break;
        }
        let mut previous = *input.last().unwrap();
        let mut previous_inside = inside(previous, edge_start, edge_end);
        for current in input {
            let current_inside = inside(current, edge_start, edge_end);
            if current_inside {
                if !previous_inside {
                    output.push(line_intersection(previous, current, edge_start, edge_end));
                }
                output.push(current);
            } else if previous_inside {
                output.push(line_intersection(previous, current, edge_start, edge_end));
            }
            previous = current;
            previous_inside = current_inside;
        }
    }
    output
}

fn quad_iou(left: &[[f32; 2]; 4], right: &[[f32; 2]; 4]) -> f64 {
    let left = oriented_polygon(&left.map(|point| [point[0] as f64, point[1] as f64]));
    let right = oriented_polygon(&right.map(|point| [point[0] as f64, point[1] as f64]));
    let left_area = polygon_area(&left);
    let right_area = polygon_area(&right);
    if left_area <= 0.0 || right_area <= 0.0 {
        return 0.0;
    }
    let intersection = polygon_area(&clip_polygon(&left, &right));
    let union = left_area + right_area - intersection;
    if union <= 0.0 {
        0.0
    } else {
        (intersection / union).clamp(0.0, 1.0)
    }
}

fn corner_error(left: &[[f32; 2]; 4], right: &[[f32; 2]; 4]) -> f64 {
    left.iter()
        .zip(right)
        .map(|(left, right)| ((left[0] - right[0]) as f64).hypot((left[1] - right[1]) as f64))
        .sum::<f64>()
        / 4.0
}

fn percentile(values: &mut [f64], q: f64) -> f64 {
    if values.is_empty() {
        return 0.0;
    }
    values.sort_by(|a, b| a.total_cmp(b));
    values[((values.len() as f64 - 1.0) * q).round() as usize]
}

fn main() {
    let args = match parse_args() {
        Ok(value) => value,
        Err(message) => {
            eprintln!("{message}");
            process::exit(2);
        }
    };

    let manifest_text = match std::fs::read_to_string(&args.manifest) {
        Ok(text) => text,
        Err(error) => {
            eprintln!("failed to read manifest {}: {error}", args.manifest);
            process::exit(1);
        }
    };
    let manifest: Manifest = match serde_json::from_str(&manifest_text) {
        Ok(manifest) => manifest,
        Err(error) => {
            eprintln!("failed to parse manifest {}: {error}", args.manifest);
            process::exit(1);
        }
    };

    let out_file = match File::create(&args.out) {
        Ok(file) => file,
        Err(error) => {
            eprintln!("failed to create output {}: {error}", args.out);
            process::exit(1);
        }
    };
    let mut writer = BufWriter::new(out_file);

    let mut processed = 0usize;
    let mut high = 0usize;
    let mut failed = 0usize;
    let mut durations: Vec<f64> = Vec::new();
    let mut ious: Vec<f64> = Vec::new();
    let mut corner_errors: Vec<f64> = Vec::new();
    let mut usable_count = 0usize;
    let mut high_errors = 0usize;
    let mut high_labelled = 0usize;

    for item in manifest.items.iter() {
        if let Some(limit) = args.limit {
            if processed >= limit {
                break;
            }
        }

        let record = match image::open(&item.image) {
            Ok(source) => {
                let (width, height) = source.dimensions();
                let polarity = polarity_from_name(item.polarity.as_deref());
                let detection_source = if item.invert {
                    invert_image(&source)
                } else {
                    source
                };
                let started = Instant::now();
                let detection = detect_film_border_with_options(
                    &detection_source,
                    item.roll_format.as_deref(),
                    polarity,
                    None,
                );
                if args.bench {
                    let elapsed = started.elapsed().as_secs_f64() * 1000.0;
                    durations.push(elapsed);
                }
                let confidence = match detection.confidence {
                    DetectionConfidence::High => {
                        high += 1;
                        "high"
                    }
                    DetectionConfidence::Low => "low",
                };
                let label = item.label.clone();
                let (iou, usable) = match label.as_deref().and_then(|points| {
                    let array: [[f32; 2]; 4] = points.try_into().ok()?;
                    Some(array)
                }) {
                    Some(label_quad) => {
                        let iou = quad_iou(&detection.points, &label_quad);
                        let usable = iou >= 0.95;
                        ious.push(iou);
                        corner_errors.push(corner_error(&detection.points, &label_quad));
                        if usable {
                            usable_count += 1;
                        }
                        if detection.confidence == DetectionConfidence::High {
                            high_labelled += 1;
                            if !usable {
                                high_errors += 1;
                            }
                        }
                        (Some(iou), Some(usable))
                    }
                    None => (None, None),
                };
                let (gate, gate_corners, gradient) = if args.candidates {
                    let (gate, gradient) = film_border_candidates(&detection_source);
                    (
                        gate.map(|gate| gate.0),
                        gate.map(|gate| gate.1),
                        Some(gradient.points),
                    )
                } else {
                    (None, None, None)
                };
                let duration_ms = args
                    .bench
                    .then(|| durations.last().copied().unwrap_or_default());
                Record {
                    id: item.id.clone(),
                    status: detection.status.to_string(),
                    confidence: Some(confidence),
                    points: Some(detection.points),
                    label,
                    width: Some(width),
                    height: Some(height),
                    error: None,
                    roll_format: item.roll_format.clone(),
                    polarity: item.polarity.clone(),
                    iou,
                    usable,
                    duration_ms,
                    gate,
                    gate_corners,
                    gradient,
                    ranked: args
                        .candidates
                        .then(|| film_border_ranked_quads(&detection_source)),
                }
            }
            Err(error) => {
                failed += 1;
                Record {
                    id: item.id.clone(),
                    status: "error".to_string(),
                    confidence: None,
                    points: None,
                    label: item.label.clone(),
                    width: None,
                    height: None,
                    error: Some(format!("{error}")),
                    roll_format: item.roll_format.clone(),
                    polarity: item.polarity.clone(),
                    iou: None,
                    usable: None,
                    duration_ms: None,
                    gate: None,
                    gate_corners: None,
                    gradient: None,
                    ranked: None,
                }
            }
        };

        match serde_json::to_string(&record) {
            Ok(line) => {
                if writeln!(writer, "{line}").is_err() {
                    eprintln!("failed to write to {}", args.out);
                    process::exit(1);
                }
            }
            Err(error) => {
                eprintln!("failed to serialize record {}: {error}", item.id);
                process::exit(1);
            }
        }
        processed += 1;
    }

    if writer.flush().is_err() {
        eprintln!("failed to flush {}", args.out);
        process::exit(1);
    }

    let labelled = ious.len();
    let mean_iou = if ious.is_empty() {
        0.0
    } else {
        ious.iter().sum::<f64>() / labelled as f64
    };
    let mean_corner_error = if corner_errors.is_empty() {
        0.0
    } else {
        corner_errors.iter().sum::<f64>() / corner_errors.len() as f64
    };
    let mut timing = durations.clone();
    let timing_report = serde_json::json!({
        "count": timing.len(),
        "median_ms": percentile(&mut timing, 0.5),
        "p95_ms": percentile(&mut timing, 0.95),
        "max_ms": timing.iter().copied().fold(0.0f64, f64::max),
        "mean_ms": if timing.is_empty() { 0.0 } else { timing.iter().sum::<f64>() / timing.len() as f64 },
    });
    let summary = serde_json::json!({
        "items": processed,
        "labelled": labelled,
        "failed": failed,
        "high_confidence": high,
        "high_confidence_labelled": high_labelled,
        "high_confidence_errors": high_errors,
        "high_confidence_error_rate": if high_labelled == 0 { 0.0 } else { high_errors as f64 / high_labelled as f64 },
        "usable_iou_0_95": usable_count,
        "usable_rate": if labelled == 0 { 0.0 } else { usable_count as f64 / labelled as f64 },
        "mean_iou": mean_iou,
        "mean_corner_error": mean_corner_error,
        "timing": timing_report,
    });

    if let Some(report_path) = &args.report {
        if let Err(error) = std::fs::write(
            report_path,
            serde_json::to_vec_pretty(&summary).unwrap_or_default(),
        ) {
            eprintln!("failed to write report {report_path}: {error}");
            process::exit(1);
        }
    }

    eprintln!(
        "film_gate_eval: processed {processed} items, {high} high confidence, {failed} failed -> {}",
        args.out
    );
    if labelled > 0 {
        eprintln!(
            "film_gate_eval: labelled {labelled}, usable(IoU>=0.95) {usable_count} ({:.1}%), mean IoU {mean_iou:.4}, mean corner error {mean_corner_error:.4}, High errors {high_errors}/{high_labelled}",
            usable_count as f64 / labelled as f64 * 100.0
        );
    }
    if args.bench && !durations.is_empty() {
        let mut sorted = durations.clone();
        sorted.sort_by(|a, b| a.total_cmp(b));
        let pick = |q: f64| sorted[((sorted.len() as f64 - 1.0) * q).round() as usize];
        let total: f64 = sorted.iter().sum();
        eprintln!(
            "detect_film_border: median {:.1} ms, p95 {:.1} ms, max {:.1} ms, mean {:.1} ms",
            pick(0.5),
            pick(0.95),
            sorted[sorted.len() - 1],
            total / sorted.len() as f64
        );
    }
}
