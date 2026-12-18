use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::Path;

/// Fixed numerical contract for capture-domain correction. Epsilon is never
/// used to turn an invalid sample or denominator into a valid measurement.
pub(crate) const DENSITY_EPSILON: f32 = 1.0e-6;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum CfaPattern {
    Bayer { filters: u32 },
    XTrans,
    Unknown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[repr(u8)]
#[serde(rename_all = "snake_case")]
pub(crate) enum QualityFlag {
    InvalidDenominator,
    NegativeSample,
    SaturatedSample,
    SaturatedReference,
    OutOfRange,
    BadPixel,
    MissingReference,
    MissingMetadata,
    GeometryMismatch,
    ExposureMismatch,
    IsoMismatch,
    LightMismatch,
    CameraMismatch,
    CfaMismatch,
    DemosaicInsufficientNeighbors,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(transparent)]
pub(crate) struct QualityFlags(u16);

impl QualityFlags {
    fn bit(flag: QualityFlag) -> u16 {
        1u16 << flag as u8
    }

    pub(crate) fn contains(&self, flag: &QualityFlag) -> bool {
        self.0 & Self::bit(*flag) != 0
    }

    fn insert(&mut self, flag: QualityFlag) {
        self.0 |= Self::bit(flag);
    }

    pub(crate) fn iter(self) -> impl Iterator<Item = QualityFlag> {
        const FLAGS: [QualityFlag; 15] = [
            QualityFlag::InvalidDenominator,
            QualityFlag::NegativeSample,
            QualityFlag::SaturatedSample,
            QualityFlag::SaturatedReference,
            QualityFlag::OutOfRange,
            QualityFlag::BadPixel,
            QualityFlag::MissingReference,
            QualityFlag::MissingMetadata,
            QualityFlag::GeometryMismatch,
            QualityFlag::ExposureMismatch,
            QualityFlag::IsoMismatch,
            QualityFlag::LightMismatch,
            QualityFlag::CameraMismatch,
            QualityFlag::CfaMismatch,
            QualityFlag::DemosaicInsufficientNeighbors,
        ];
        FLAGS.into_iter().filter(move |flag| self.contains(flag))
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct QualityMask {
    pub(crate) valid: Vec<bool>,
    pub(crate) flags: Vec<QualityFlags>,
}

impl QualityMask {
    pub(crate) fn new(len: usize) -> Self {
        Self {
            valid: vec![true; len],
            flags: vec![QualityFlags::default(); len],
        }
    }

    pub(crate) fn invalidate(&mut self, index: usize, flag: QualityFlag) {
        if let Some(valid) = self.valid.get_mut(index) {
            *valid = false;
        }
        if let Some(flags) = self.flags.get_mut(index) {
            flags.insert(flag);
        }
    }

    /// Record a diagnostic condition without discarding the sample. Saturated
    /// highlights remain usable pixels: they are clipped to the sensor's white
    /// level, not treated as missing data.
    pub(crate) fn mark_flag(&mut self, index: usize, flag: QualityFlag) {
        if let Some(flags) = self.flags.get_mut(index) {
            flags.insert(flag);
        }
    }

    pub(crate) fn summary(&self) -> QualitySummary {
        let mut summary = QualitySummary {
            total_samples: self.valid.len(),
            valid_samples: self.valid.iter().filter(|valid| **valid).count(),
            ..QualitySummary::default()
        };
        for flags in &self.flags {
            for flag in flags.iter() {
                match flag {
                    QualityFlag::InvalidDenominator => summary.invalid_denominator += 1,
                    QualityFlag::NegativeSample => summary.negative_samples += 1,
                    QualityFlag::SaturatedSample | QualityFlag::SaturatedReference => {
                        summary.saturated_samples += 1
                    }
                    QualityFlag::BadPixel => summary.bad_pixels += 1,
                    QualityFlag::MissingReference => summary.missing_reference += 1,
                    QualityFlag::OutOfRange => summary.out_of_range += 1,
                    _ => summary.reference_mismatch += 1,
                }
            }
        }
        summary
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct QualitySummary {
    pub(crate) total_samples: usize,
    pub(crate) valid_samples: usize,
    pub(crate) invalid_denominator: usize,
    pub(crate) negative_samples: usize,
    pub(crate) saturated_samples: usize,
    pub(crate) bad_pixels: usize,
    pub(crate) missing_reference: usize,
    pub(crate) out_of_range: usize,
    pub(crate) reference_mismatch: usize,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub(crate) struct CaptureDiagnostics {
    pub(crate) quality: QualitySummary,
    pub(crate) valid_min: Option<f32>,
    pub(crate) valid_max: Option<f32>,
    pub(crate) valid_mean: Option<f32>,
}

#[inline]
pub(crate) fn bayer_raw_channel(filters: u32, row: i32, col: i32) -> usize {
    ((filters >> ((((row << 1) & 14) | (col & 1)) << 1)) & 3) as usize
}

#[inline]
pub(crate) fn bayer_rgb_channel(filters: u32, row: i32, col: i32) -> usize {
    match bayer_raw_channel(filters, row, col) {
        0 => 0,
        2 => 2,
        _ => 1,
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct CaptureConditions {
    pub(crate) light_source_id: Option<String>,
    pub(crate) geometry_fingerprint: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub(crate) struct RawMetadata {
    pub(crate) cfa: CfaPattern,
    pub(crate) active_area: [u32; 4],
    pub(crate) raw_pitch_bytes: u32,
    pub(crate) black_level: [f32; 4],
    pub(crate) white_level: [f32; 4],
    /// LibRaw optical-black rectangles as [top, left, bottom, right].
    pub(crate) masked_areas: Vec<[u32; 4]>,
    /// Explicit bad/masked raw-sample indices supplied by Capture validation.
    pub(crate) masked_pixels: Vec<u32>,
    pub(crate) orientation: u16,
    pub(crate) iso: Option<f32>,
    pub(crate) exposure_seconds: Option<f32>,
    pub(crate) camera_id: String,
    /// Which implementation unpacked this mosaic: `DECODER_SOURCE_LIBRAW` for
    /// the primary source, `DECODER_SOURCE_RAWLER` for the auxiliary fallback.
    #[serde(default)]
    pub(crate) decoder_source: String,
    /// Version of the implementation named by `decoder_source` (e.g. LibRaw
    /// "0.21.3" or the pinned rawler release). Frames inside one calibration
    /// set must agree on the whole decoder id, not just the version.
    #[serde(default)]
    pub(crate) decoder_version: String,
    #[serde(default)]
    pub(crate) capture_conditions: CaptureConditions,
}

pub(crate) const DECODER_SOURCE_LIBRAW: &str = "libraw";
pub(crate) const DECODER_SOURCE_RAWLER: &str = "rawler";

impl RawMetadata {
    /// The decoder identity a calibration payload stores and re-checks. A set
    /// of dark/open/sample frames only compares when every frame was unpacked
    /// by the same decoder at the same version.
    pub(crate) fn decoder_id(&self) -> String {
        format!("{} {}", self.decoder_source, self.decoder_version)
    }
}

impl Default for RawMetadata {
    fn default() -> Self {
        Self {
            cfa: CfaPattern::Unknown,
            active_area: [0; 4],
            raw_pitch_bytes: 0,
            black_level: [0.0; 4],
            white_level: [65535.0; 4],
            masked_areas: Vec::new(),
            masked_pixels: Vec::new(),
            orientation: 0,
            iso: None,
            exposure_seconds: None,
            camera_id: String::new(),
            decoder_source: String::new(),
            decoder_version: String::new(),
            capture_conditions: CaptureConditions::default(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub(crate) struct RawMosaic {
    pub(crate) width: u32,
    pub(crate) height: u32,
    pub(crate) samples: Vec<u16>,
    pub(crate) metadata: RawMetadata,
}

pub(crate) fn normalized_raw_metadata_digest(metadata: &RawMetadata) -> Result<String, String> {
    let mut normalized = metadata.clone();
    // These fields are session inputs, not claims embedded into each mosaic.
    normalized.capture_conditions = CaptureConditions::default();
    let bytes = serde_json::to_vec(&normalized)
        .map_err(|error| format!("Failed to normalize RAW metadata: {error}"))?;
    Ok(format!("{:x}", Sha256::digest(bytes)))
}

pub(crate) fn raw_geometry_fingerprint(mosaic: &RawMosaic) -> Result<String, String> {
    let geometry = (
        mosaic.width,
        mosaic.height,
        mosaic.metadata.active_area,
        mosaic.metadata.raw_pitch_bytes,
        mosaic.metadata.cfa,
        mosaic.metadata.orientation,
    );
    let bytes = serde_json::to_vec(&geometry)
        .map_err(|error| format!("Failed to normalize RAW geometry: {error}"))?;
    Ok(format!("{:x}", Sha256::digest(bytes)))
}

/// Linear camera-space RGB estimate used before ProPhoto conversion. This is
/// not Capture Corrected transmission and must not be labelled as density.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct CameraRgbEstimate {
    pub(crate) width: u32,
    pub(crate) height: u32,
    pub(crate) pixels: Vec<f32>,
    pub(crate) camera_to_srgb: [f32; 9],
    pub(crate) label: &'static str,
}

/// Fixed-demosaic Camera Native RGB. No white balance, output color matrix, or
/// display-space conversion has been applied.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub(crate) struct CameraNativeTransmissionRgbF32 {
    pub(crate) width: u32,
    pub(crate) height: u32,
    pub(crate) pixels: Vec<f32>,
    pub(crate) quality: QualityMask,
}

/// Linear positive transmission input for density math. The quality mask is
/// part of the value so invalid samples cannot be silently consumed.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub(crate) struct RelativeTransmissionRgbF32 {
    pub(crate) width: u32,
    pub(crate) height: u32,
    pub(crate) transmission: Vec<f32>,
    pub(crate) quality: QualityMask,
    pub(crate) diagnostics: CaptureDiagnostics,
    /// Phase-1 deliberately uses an identity Capture Separation placeholder;
    /// this does not claim calibrated Status M or physical film density.
    pub(crate) capture_separation: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub(crate) struct CorrectedCfaF32 {
    pub(crate) width: u32,
    pub(crate) height: u32,
    pub(crate) samples: Vec<f32>,
    pub(crate) metadata: RawMetadata,
    pub(crate) quality: QualityMask,
    pub(crate) diagnostics: CaptureDiagnostics,
}

/// (sample - dark) / (open - dark), performed in the capture domain.
pub(crate) fn capture_transmission(
    sample: f32,
    dark: f32,
    open: f32,
    white: f32,
) -> (f32, Vec<QualityFlag>) {
    let mut flags = Vec::new();
    if !sample.is_finite() || !dark.is_finite() || !open.is_finite() {
        flags.push(QualityFlag::NegativeSample);
        return (f32::NAN, flags);
    }
    if sample < dark {
        flags.push(QualityFlag::NegativeSample);
    }
    if sample >= white {
        flags.push(QualityFlag::SaturatedSample);
    }
    if open >= white {
        flags.push(QualityFlag::SaturatedReference);
    }
    let denominator = open - dark;
    if denominator <= DENSITY_EPSILON || !denominator.is_finite() {
        flags.push(QualityFlag::InvalidDenominator);
        return (f32::NAN, flags);
    }
    let transmission = (sample - dark) / denominator;
    if !transmission.is_finite() || transmission <= 0.0 {
        flags.push(QualityFlag::NegativeSample);
    }
    if transmission > 1.0 + DENSITY_EPSILON {
        flags.push(QualityFlag::OutOfRange);
    }
    (transmission, flags)
}

/// Validate that a reference frame is geometrically and exposure compatible.
pub(crate) fn validate_reference_compatibility(
    sample: &RawMetadata,
    reference: &RawMetadata,
) -> Result<(), Vec<QualityFlag>> {
    let mut flags = Vec::new();
    if sample.active_area != reference.active_area {
        flags.push(QualityFlag::GeometryMismatch);
    }
    if sample.cfa != reference.cfa {
        flags.push(QualityFlag::CfaMismatch);
    }
    if !sample.camera_id.is_empty()
        && !reference.camera_id.is_empty()
        && sample.camera_id != reference.camera_id
    {
        flags.push(QualityFlag::CameraMismatch);
    }
    match (sample.iso, reference.iso) {
        (Some(a), Some(b)) if (a - b).abs() > 0.5 => flags.push(QualityFlag::IsoMismatch),
        (None, _) | (_, None) => flags.push(QualityFlag::MissingMetadata),
        _ => {}
    }
    match (sample.exposure_seconds, reference.exposure_seconds) {
        (Some(a), Some(b)) if (a - b).abs() > (a.abs().max(b.abs()) * 0.01).max(1.0e-6) => {
            flags.push(QualityFlag::ExposureMismatch)
        }
        (None, _) | (_, None) => flags.push(QualityFlag::MissingMetadata),
        _ => {}
    }
    // Light and fixture geometry are calibration-session inputs. They must not
    // be copied into every RawMosaic merely to make this comparison pass.
    flags.sort_unstable_by_key(|flag| *flag as u8);
    flags.dedup();
    if flags.is_empty() {
        Ok(())
    } else {
        Err(flags)
    }
}

/// Fixed, reproducible bilinear Bayer demosaic. No camera white balance or
/// camera-to-sRGB matrix is applied here.
pub(crate) fn demosaic_bayer_fixed(
    corrected: &CorrectedCfaF32,
) -> Result<CameraNativeTransmissionRgbF32, String> {
    let CfaPattern::Bayer { filters } = corrected.metadata.cfa else {
        return Err("Measured CFA demosaic requires a Bayer CFA".to_string());
    };
    let expected = (corrected.width as usize).saturating_mul(corrected.height as usize);
    if corrected.samples.len() != expected || corrected.quality.valid.len() != expected {
        return Err("Raw mosaic and quality mask dimensions do not match".to_string());
    }
    let [left, top, active_width, active_height] = corrected.metadata.active_area;
    if active_width == 0
        || active_height == 0
        || left.saturating_add(active_width) > corrected.width
        || top.saturating_add(active_height) > corrected.height
    {
        return Err("Raw active area is outside the unpacked mosaic".to_string());
    }
    let output_len = active_width as usize * active_height as usize;
    let mut pixels = vec![f32::NAN; output_len * 3];
    let mut output_quality = QualityMask::new(output_len);
    for output_y in 0..active_height as usize {
        for output_x in 0..active_width as usize {
            let x = left as usize + output_x;
            let y = top as usize + output_y;
            let input_index = y * corrected.width as usize + x;
            let output_index = output_y * active_width as usize + output_x;
            let out = output_index * 3;
            if !corrected.quality.valid[input_index] {
                for flag in corrected.quality.flags[input_index].iter() {
                    output_quality.invalidate(output_index, flag);
                }
                continue;
            }
            let mut sums = [0.0f32; 3];
            let mut counts = [0u32; 3];
            for dy in -1i32..=1 {
                for dx in -1i32..=1 {
                    let nx = x as i32 + dx;
                    let ny = y as i32 + dy;
                    if nx < left as i32
                        || ny < top as i32
                        || nx >= left.saturating_add(active_width) as i32
                        || ny >= top.saturating_add(active_height) as i32
                    {
                        continue;
                    }
                    let n = ny as usize * corrected.width as usize + nx as usize;
                    if !corrected.quality.valid[n] {
                        continue;
                    }
                    // CFA phase is anchored in full raw coordinates. Active
                    // area offsets therefore intentionally affect the phase.
                    let c = bayer_rgb_channel(filters, ny, nx);
                    sums[c] += corrected.samples[n];
                    counts[c] += 1;
                }
            }
            if counts.iter().all(|count| *count > 0) {
                for c in 0..3 {
                    pixels[out + c] = sums[c] / counts[c] as f32;
                }
            } else {
                output_quality.invalidate(output_index, QualityFlag::DemosaicInsufficientNeighbors);
            }
        }
    }
    Ok(CameraNativeTransmissionRgbF32 {
        width: active_width,
        height: active_height,
        pixels,
        quality: output_quality,
    })
}

/// Apply dark/open-gate capture correction to CFA samples. Invalid, saturated,
/// bad-pixel and missing-reference samples remain masked instead of receiving
/// an epsilon replacement.
pub(crate) fn correct_cfa_capture(
    mosaic: &RawMosaic,
    dark: Option<&RawMosaic>,
    open: Option<&RawMosaic>,
    bad_pixels: &[usize],
) -> Result<CorrectedCfaF32, String> {
    let expected = (mosaic.width as usize).saturating_mul(mosaic.height as usize);
    if mosaic.samples.len() != expected {
        return Err("Raw mosaic sample count mismatch".to_string());
    }
    let mut quality = QualityMask::new(expected);
    let mut corrected = vec![f32::NAN; expected];
    let Some(dark) = dark else {
        for i in 0..expected {
            quality.invalidate(i, QualityFlag::MissingReference);
        }
        return Ok(corrected_capture(mosaic, corrected, quality));
    };
    let Some(open) = open else {
        for i in 0..expected {
            quality.invalidate(i, QualityFlag::MissingReference);
        }
        return Ok(corrected_capture(mosaic, corrected, quality));
    };
    for reference in [dark, open] {
        if reference.width != mosaic.width
            || reference.height != mosaic.height
            || reference.samples.len() != expected
        {
            for i in 0..expected {
                quality.invalidate(i, QualityFlag::GeometryMismatch);
            }
            return Ok(corrected_capture(mosaic, corrected, quality));
        }
        if let Err(flags) = validate_reference_compatibility(&mosaic.metadata, &reference.metadata)
        {
            for i in 0..expected {
                for flag in &flags {
                    quality.invalidate(i, *flag);
                }
            }
        }
    }
    for area in &mosaic.metadata.masked_areas {
        let [top, left, bottom, right] = *area;
        for y in top.min(mosaic.height)..bottom.min(mosaic.height) {
            for x in left.min(mosaic.width)..right.min(mosaic.width) {
                quality.invalidate(
                    y as usize * mosaic.width as usize + x as usize,
                    QualityFlag::BadPixel,
                );
            }
        }
    }
    for index in mosaic
        .metadata
        .masked_pixels
        .iter()
        .map(|index| *index as usize)
        .chain(bad_pixels.iter().copied())
    {
        quality.invalidate(index, QualityFlag::BadPixel);
    }
    for i in 0..expected {
        let channel = match mosaic.metadata.cfa {
            CfaPattern::Bayer { filters } => bayer_raw_channel(
                filters,
                (i / mosaic.width as usize) as i32,
                (i % mosaic.width as usize) as i32,
            ),
            _ => 0,
        };
        let (value, flags) = capture_transmission(
            mosaic.samples[i] as f32,
            dark.samples[i] as f32,
            open.samples[i] as f32,
            mosaic.metadata.white_level[channel.min(3)],
        );
        for flag in flags {
            quality.invalidate(i, flag);
        }
        if quality.valid[i] {
            corrected[i] = value;
        }
    }
    Ok(corrected_capture(mosaic, corrected, quality))
}

pub(crate) fn corrected_capture(
    mosaic: &RawMosaic,
    samples: Vec<f32>,
    quality: QualityMask,
) -> CorrectedCfaF32 {
    let mut min = f32::INFINITY;
    let mut max = f32::NEG_INFINITY;
    let mut sum = 0.0f64;
    let mut count = 0usize;
    for (value, valid) in samples.iter().zip(&quality.valid) {
        if *valid && value.is_finite() {
            min = min.min(*value);
            max = max.max(*value);
            sum += *value as f64;
            count += 1;
        }
    }
    let diagnostics = CaptureDiagnostics {
        quality: quality.summary(),
        valid_min: (count > 0).then_some(min),
        valid_max: (count > 0).then_some(max),
        valid_mean: (count > 0).then_some((sum / count as f64) as f32),
    };
    CorrectedCfaF32 {
        width: mosaic.width,
        height: mosaic.height,
        samples,
        metadata: mosaic.metadata.clone(),
        quality,
        diagnostics,
    }
}

/// Phase-1 Measured input. Capture correction and fixed demosaic are real;
/// Capture Separation remains an explicit identity placeholder and therefore
/// does not claim physical density calibration.
pub(crate) fn orient_camera_native(
    source: CameraNativeTransmissionRgbF32,
    orientation: u16,
) -> CameraNativeTransmissionRgbF32 {
    if !matches!(orientation, 3 | 5 | 6) {
        return source;
    }
    let (target_width, target_height) = if matches!(orientation, 5 | 6) {
        (source.height, source.width)
    } else {
        (source.width, source.height)
    };
    let mut pixels = vec![f32::NAN; target_width as usize * target_height as usize * 3];
    let mut quality = QualityMask::new(target_width as usize * target_height as usize);
    for target_y in 0..target_height {
        for target_x in 0..target_width {
            let (source_x, source_y) = match orientation {
                3 => (source.width - 1 - target_x, source.height - 1 - target_y),
                // LibRaw flip 5/6 are 90-degree counter-clockwise/clockwise.
                5 => (source.width - 1 - target_y, target_x),
                6 => (target_y, source.height - 1 - target_x),
                _ => unreachable!(),
            };
            let source_index = source_y as usize * source.width as usize + source_x as usize;
            let target_index = target_y as usize * target_width as usize + target_x as usize;
            pixels[target_index * 3..target_index * 3 + 3]
                .copy_from_slice(&source.pixels[source_index * 3..source_index * 3 + 3]);
            quality.valid[target_index] = source.quality.valid[source_index];
            quality.flags[target_index] = source.quality.flags[source_index].clone();
        }
    }
    CameraNativeTransmissionRgbF32 {
        width: target_width,
        height: target_height,
        pixels,
        quality,
    }
}

/// Map a TIFF Orientation (0x0112) value onto LibRaw's `flip` bitmask exactly
/// the way LibRaw does (`t_flip = "50132467"[orientation & 7] - '0'`,
/// metadata/tiff.cpp): 1→0, 2→1, 3→3, 4→2, 5→4, 6→6, 7→7, 8→5. The rawler
/// fallback has to feed `orient_camera_native` the same codes the LibRaw path
/// would have produced for the same file, or portrait captures would come out
/// rotated differently depending on which backend decoded them.
pub(crate) fn libraw_flip_from_tiff_orientation(orientation: u16) -> u16 {
    const MAP: &[u8; 8] = b"50132467";
    (MAP[(orientation & 7) as usize] - b'0') as u16
}

pub(crate) fn tiff_orientation_from_libraw_flip(flip: u16) -> u16 {
    const MAP: [u16; 8] = [1, 2, 4, 3, 5, 8, 6, 7];
    MAP[(flip & 7) as usize]
}

pub(crate) fn decode_capture_corrected_input(
    mosaic: &RawMosaic,
    dark: Option<&RawMosaic>,
    open: Option<&RawMosaic>,
    bad_pixels: &[usize],
) -> Result<RelativeTransmissionRgbF32, String> {
    let corrected = correct_cfa_capture(mosaic, dark, open, bad_pixels)?;
    let diagnostics = corrected.diagnostics.clone();
    let camera_native = orient_camera_native(
        demosaic_bayer_fixed(&corrected)?,
        mosaic.metadata.orientation,
    );
    Ok(RelativeTransmissionRgbF32 {
        width: camera_native.width,
        height: camera_native.height,
        transmission: camera_native.pixels,
        quality: camera_native.quality,
        diagnostics,
        capture_separation: "identity_camera_native_transmission_v2_experimental".to_string(),
    })
}

/// Compatibility backend: LibRaw dcraw_process remains responsible for camera
/// WB and demosaic (with the dual-source dispatch layered on top: M1 matrix
/// backfill and, when LibRaw cannot unpack at all, the rawler pixel
/// fallback). Its output is a Camera RGB estimate used only to build the
/// Smart Auto ProPhoto Estimate path.
pub(crate) fn decode_smart_auto_rgb_with_policy<P: AsRef<Path>>(
    path: P,
    options: &DecodeOptions,
    white_balance: WhiteBalancePolicy,
) -> Result<CameraRgbEstimate, String> {
    // Smart Auto runs the normalized-as-shot balance so the film mask keeps its
    // headroom instead of being clipped into the transport ceiling.
    let decoded = extract_camera_rgb_with_policy(path, options, white_balance)
        .map_err(|error| error.to_string())?;
    let colors = decoded.colors as usize;
    if colors < 3 {
        return Err(format!("LibRaw Smart Auto output has {colors} channels"));
    }
    let bytes_per_sample = match decoded.bits {
        8 => 1,
        16 => 2,
        bits => return Err(format!("Unsupported LibRaw Smart Auto bit depth: {bits}")),
    };
    let pixel_stride = colors * bytes_per_sample;
    let expected = decoded.width as usize * decoded.height as usize * pixel_stride;
    if decoded.data.len() < expected {
        return Err("LibRaw Smart Auto output is truncated".to_string());
    }
    let mut pixels = Vec::with_capacity(decoded.width as usize * decoded.height as usize * 3);
    for pixel in decoded.data[..expected].chunks_exact(pixel_stride) {
        for channel in 0..3 {
            let offset = channel * bytes_per_sample;
            let value = if bytes_per_sample == 1 {
                pixel[offset] as f32 / 255.0
            } else {
                u16::from_ne_bytes([pixel[offset], pixel[offset + 1]]) as f32 / 65535.0
            };
            pixels.push(value);
        }
    }
    Ok(CameraRgbEstimate {
        width: decoded.width as u32,
        height: decoded.height as u32,
        pixels,
        camera_to_srgb: decoded.camera_to_srgb,
        label: "Smart Auto / ProPhoto Estimate source",
    })
}

/// How the decode stage should choose the per-channel white-balance gains.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum WhiteBalancePolicy {
    /// Honour `DecodeOptions::use_camera_wb`, i.e. LibRaw's as-shot multipliers
    /// or its fixed daylight fallback. Kept for the A/B diagnostics.
    #[allow(dead_code)]
    FromOptions,
    /// Keep the camera's as-shot *ratio* but scale every channel so the
    /// strongest one is unity. Per-channel gains cancel in the base-relative
    /// density domain, so this preserves the colour while guaranteeing that
    /// decoding can only attenuate: no channel is pushed into the 16-bit
    /// ceiling, which is what clipped the highlights of film negatives.
    NormalizedAsShot,
}

/// The multipliers LibRaw resolved for a file, before any policy is applied.
/// Currently read by the manual white-balance diagnostics; the same values are
/// what a future processing report will surface to explain a decode.
#[allow(dead_code)]
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct RawWhiteBalance {
    /// The camera's as-shot balance, i.e. its AsShotNeutral, when the file
    /// records one.
    pub(crate) as_shot: Option<[f32; 4]>,
    /// The fixed daylight balance LibRaw falls back to when as-shot white
    /// balance is switched off. This is not "no white balance".
    pub(crate) daylight: [f32; 4],
}

/// Turn LibRaw's as-shot multipliers into a ratio whose strongest channel is
/// exactly one. `None` means the metadata is unusable and the caller should fall
/// back to an identity balance, i.e. a true "no white balance" decode.
/// True when LibRaw resolved no camera→sRGB colour matrix for a file.
///
/// LibRaw initialises `rgb_cam` to the identity and only overwrites it from its
/// per-camera tables (or an embedded DNG matrix). A camera that the bundled
/// LibRaw does not know — every model added after its release, e.g. the
/// Hasselblad X2D or Nikon ZR on the bundled 0.21.3 — therefore decodes with
/// the identity: the pixels stay sensor-native while every downstream stage
/// treats them as sRGB, which is exactly what renders as a colour cast once
/// inverted.
pub(crate) fn camera_matrix_missing(camera_to_srgb: [f32; 9]) -> bool {
    let identity = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0];
    camera_to_srgb
        .iter()
        .zip(identity)
        .all(|(value, expected)| (value - expected).abs() <= 1.0e-4)
}

pub(crate) fn normalized_as_shot_gains(cam_mul: [f32; 4]) -> Option<[f32; 4]> {
    let channels = [cam_mul[0], cam_mul[1], cam_mul[2]];
    if channels
        .iter()
        .any(|value| !value.is_finite() || *value <= 0.0)
    {
        return None;
    }
    let maximum = channels.iter().copied().fold(0.0f32, f32::max);
    (maximum > 0.0).then(|| {
        // The fourth slot is the second green site on a Bayer sensor. It has to
        // follow the first green, otherwise the two green sites are scaled
        // differently and the demosaic produces a colour cast from noise.
        let second_green = if cam_mul[3].is_finite() && cam_mul[3] > 0.0 {
            cam_mul[3]
        } else {
            cam_mul[1]
        };
        [
            channels[0] / maximum,
            channels[1] / maximum,
            channels[2] / maximum,
            second_green / maximum,
        ]
    })
}

/// Everything a DNG re-wrap of the source scan needs beyond the mosaic itself.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct RawContainerSource {
    pub(crate) mosaic: RawMosaic,
    /// `ColorMatrix1` rows: XYZ (D65) to the camera's R, G and B planes.
    pub(crate) xyz_to_camera: Option<[[f32; 3]; 3]>,
    /// As-shot neutral in camera coordinates.
    pub(crate) as_shot_neutral: Option<[f32; 3]>,
    pub(crate) make: String,
    pub(crate) model: String,
}

/// Split LibRaw's `"Make|Model"` camera identifier.
pub(crate) fn split_camera_id(camera_id: &str) -> (String, String) {
    match camera_id.split_once('|') {
        Some((make, model)) => (make.trim().to_string(), model.trim().to_string()),
        None => (camera_id.trim().to_string(), String::new()),
    }
}

/// Convert LibRaw's four-channel as-shot multipliers into the positive neutral a
/// DNG stores: the colour, in camera coordinates, that has to come out grey.
///
/// The two quantities are reciprocals of each other. A multiplier says how much
/// a channel has to be raised to make the neutral grey; `AsShotNeutral` names
/// the neutral itself, so a channel that needs a large multiplier carries a
/// small neutral value. Writing the multipliers straight into the tag inverts
/// the white balance of every re-wrapped file, which is exactly what a reader
/// such as LibRaw will then report back.
pub(crate) fn normalized_as_shot_neutral(as_shot: [f32; 4]) -> Option<[f32; 3]> {
    let green = as_shot[1];
    if !green.is_finite() || green <= 0.0 {
        return None;
    }
    let multipliers = [as_shot[0] / green, 1.0, as_shot[2] / green];
    if multipliers
        .iter()
        .any(|channel| !channel.is_finite() || *channel <= 0.0 || *channel > 64.0)
    {
        return None;
    }
    let neutral = [1.0 / multipliers[0], 1.0, 1.0 / multipliers[2]];
    if neutral
        .iter()
        .any(|channel| !channel.is_finite() || *channel <= 0.0 || *channel > 64.0)
    {
        return None;
    }
    Some(neutral)
}

/// Resolve LibRaw's `cam_xyz` (XYZ to camera) into the first three DNG colour
/// planes. `None` means LibRaw resolved no usable camera matrix.
pub(crate) fn color_matrix_from_cam_xyz(cam_xyz: [[f32; 3]; 4]) -> Option<[[f32; 3]; 3]> {
    let rows = [cam_xyz[0], cam_xyz[1], cam_xyz[2]];
    let usable = rows.iter().flatten().all(|value| value.is_finite())
        && rows
            .iter()
            .any(|row| row.iter().any(|value| value.abs() > 1.0e-6));
    usable.then_some(rows)
}

/// The XYZ(D65) → linear-sRGB primaries LibRaw itself uses
/// (`LibRaw_constants::xyz_rgb`, tables/colorconst.cpp). The dual-source matrix
/// conversion has to apply exactly this matrix so a backfilled camera→sRGB is
/// interchangeable with the one LibRaw would have computed.
pub(crate) const LIBRAW_XYZ_TO_SRGB: [[f32; 3]; 3] = [
    [0.4124564, 0.3575761, 0.1804375],
    [0.2126729, 0.7151522, 0.0721750],
    [0.0193339, 0.1191920, 0.9503041],
];

/// Dense 3×3 inverse. `None` marks a singular or non-finite input: a colour
/// matrix that cannot be inverted cannot back any conversion.
pub(crate) fn invert_3x3(matrix: &[[f32; 3]; 3]) -> Option<[[f32; 3]; 3]> {
    let [a, b, c, d, e, f, g, h, i] = [
        matrix[0][0],
        matrix[0][1],
        matrix[0][2],
        matrix[1][0],
        matrix[1][1],
        matrix[1][2],
        matrix[2][0],
        matrix[2][1],
        matrix[2][2],
    ];
    let determinant = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
    if !determinant.is_finite() || determinant.abs() <= 1.0e-9 {
        return None;
    }
    let scale = 1.0 / determinant;
    let inverse = [
        [
            (e * i - f * h) * scale,
            (c * h - b * i) * scale,
            (b * f - c * e) * scale,
        ],
        [
            (f * g - d * i) * scale,
            (a * i - c * g) * scale,
            (c * d - a * f) * scale,
        ],
        [
            (d * h - e * g) * scale,
            (b * g - a * h) * scale,
            (a * e - b * d) * scale,
        ],
    ];
    inverse
        .iter()
        .flatten()
        .all(|value| value.is_finite())
        .then_some(inverse)
}

/// Reproduce LibRaw's `cam_xyz_coeff` (utils/utils_dcraw.cpp): convert a camera
/// XYZ→RGB matrix into the camera→sRGB matrix LibRaw would have installed.
///
/// The three steps are verbatim LibRaw semantics — multiply by its XYZ→sRGB
/// primaries, normalise every row so the camera neutral maps to sRGB white
/// (this is where LibRaw's `pre_mul` comes from), then invert the transpose.
/// `None` marks a matrix that is singular, non-finite, or has a non-positive
/// row sum, i.e. unusable as a colour characterisation.
pub(crate) fn camera_to_srgb_from_xyz_to_cam(xyz_to_cam: &[[f32; 3]; 3]) -> Option<[f32; 9]> {
    let mut cam_rgb = [[0.0f32; 3]; 3];
    for (row, xyz_row) in cam_rgb.iter_mut().zip(xyz_to_cam) {
        for (column, cell) in row.iter_mut().enumerate() {
            *cell = xyz_row
                .iter()
                .zip(LIBRAW_XYZ_TO_SRGB.iter())
                .map(|(xyz, srgb)| xyz * srgb[column])
                .sum();
        }
        let sum: f32 = row.iter().sum();
        if !sum.is_finite() || sum <= 1.0e-5 {
            return None;
        }
        for cell in row.iter_mut() {
            *cell /= sum;
        }
    }
    let inverse = invert_3x3(&cam_rgb)?;
    // LibRaw writes rgb_cam[i][j] = inverse[j][i] — but its `pseudoinverse`
    // (utils_dcraw.cpp) already returns the transposed inverse
    // (`out[i][j] = Σ work[j][k+3]·in[i][k]`), so the two transposes cancel
    // and the installed camera→sRGB is plain inv(cam_rgb): rows indexed by
    // output colour, each row summing to one, exactly the layout
    // `apply_linear_matrix` multiplies with. Verified element-for-element
    // against a real LibRaw decode in the sample-backed tests below.
    let mut camera_to_srgb = [0.0f32; 9];
    for row in 0..3 {
        for column in 0..3 {
            camera_to_srgb[row * 3 + column] = inverse[row][column];
        }
    }
    Some(camera_to_srgb)
}

/// Reshape rawler's flat `color_matrix` (row-major, camera channel × XYZ) into
/// the 3×3 used by the LibRaw-compatible conversion. DNG-style tables carry
/// nine coefficients; rawler's `xyz_to_cam` form may pad to twelve (four
/// camera channels), of which the first nine are the RGB planes.
pub(crate) fn xyz_to_cam_3x3_from_flat(flat: &[f32]) -> Option<[[f32; 3]; 3]> {
    let usable = matches!(flat.len(), 9 | 12) && flat[..9].iter().all(|value| value.is_finite());
    if !usable {
        return None;
    }
    let mut matrix = [[0.0f32; 3]; 3];
    for (index, value) in flat[..9].iter().enumerate() {
        matrix[index / 3][index % 3] = *value;
    }
    // An all-zero table means "no characterisation for this illuminant".
    let empty = matrix.iter().flatten().all(|value| value.abs() <= 1.0e-6);
    (!empty).then_some(matrix)
}

/// Reject a converted matrix that cannot describe a real camera response. A
/// colour matrix may be large or small, but its rows cannot be degenerate.
/// This is the runtime half of the cross-validation threshold: a rawler table
/// that survives it is trusted, anything else keeps the LibRaw identity and
/// the existing diagnostics.
pub(crate) fn camera_matrix_plausible(camera_to_srgb: [f32; 9]) -> bool {
    camera_to_srgb
        .iter()
        .all(|value| value.is_finite() && value.abs() <= 8.0)
        && camera_to_srgb
            .chunks_exact(3)
            .map(|row| row.iter().sum::<f32>())
            .all(|sum| sum.abs() > 0.05)
}

/// Where the camera→sRGB matrix of a decode came from. The dual-source plan
/// requires every matrix substitution to stay observable.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum CameraMatrixSource {
    /// The LibRaw camera table (or a DNG-embedded matrix it resolved).
    LibRaw,
    /// Backfilled from the rawler camera database because LibRaw resolved the
    /// identity. Carries the illuminant the rawler table was indexed by.
    RawlerFallback(String),
    /// No characterisation from either backend: the decode stays sensor-native
    /// behind the identity matrix (the documented colour-cast condition).
    Unresolved,
}

impl CameraMatrixSource {
    pub(crate) fn label(&self) -> String {
        match self {
            CameraMatrixSource::LibRaw => {
                format!("{} {}", DECODER_SOURCE_LIBRAW, RawProcessor::version())
            }
            CameraMatrixSource::RawlerFallback(illuminant) => format!(
                "{} {} ({})",
                DECODER_SOURCE_RAWLER,
                crate::rawler_backend::RAWLER_VERSION,
                illuminant
            ),
            CameraMatrixSource::Unresolved => "none (sensor-native)".to_string(),
        }
    }
}

/// Camera-space RGB produced by LibRaw's WB + demosaic stages (dcraw_process),
/// with the output-gamut matrix deliberately left out: the caller applies
/// `camera_to_srgb` in f32 so signed results are not clipped to unsigned
/// 16-bit. On the rawler pixel-fallback path the same contract is rebuilt by
/// the shared demosaic chain.
#[derive(Debug, Clone)]
pub(crate) struct CameraRgbData {
    pub(crate) width: u16,
    pub(crate) height: u16,
    pub(crate) colors: u16,
    pub(crate) bits: u16,
    pub(crate) data: Vec<u8>,
    /// Matrix used for camera RGB → linear sRGB.
    pub(crate) camera_to_srgb: [f32; 9],
    /// Which implementation resolved the matrix above.
    pub(crate) camera_to_srgb_source: CameraMatrixSource,
}

#[cfg(not(target_os = "macos"))]
mod non_macos {
    use super::{
        CameraMatrixSource, CameraRgbData, CaptureConditions, CfaPattern, RawMetadata, RawMosaic,
        DECODER_SOURCE_LIBRAW,
    };
    pub(crate) use rawlib::{DecodeOptions, ImageFormat, RawProcessor};
    use std::ffi::CStr;
    #[cfg(not(windows))]
    use std::ffi::CString;
    use std::os::raw::{c_char, c_int, c_uchar, c_ushort};
    use std::path::Path;

    enum LibRawData {}

    #[repr(C)]
    struct LibRawProcessedImage {
        image_type: c_int,
        height: c_ushort,
        width: c_ushort,
        colors: c_ushort,
        bits: c_ushort,
        data_size: u32,
        data: [c_uchar; 1],
    }

    #[repr(C)]
    struct NexFilmRawMosaicInfo {
        raw_width: u32,
        raw_height: u32,
        active_left: u32,
        active_top: u32,
        active_width: u32,
        active_height: u32,
        raw_pitch: u32,
        filters: u32,
        cfa_kind: u32,
        orientation: u32,
        black_level: [f32; 4],
        white_level: [f32; 4],
        masked_areas: [[i32; 4]; 8],
        masked_area_count: u32,
        iso: f32,
        exposure_seconds: f32,
        camera_id: [c_char; 160],
        libraw_version: [c_char; 64],
    }

    #[repr(C)]
    struct NexFilmRawWhiteBalance {
        cam_mul: [f32; 4],
        pre_mul: [f32; 4],
        camera_wb_valid: i32,
    }

    impl NexFilmRawWhiteBalance {
        fn as_shot(&self) -> Option<[f32; 4]> {
            (self.camera_wb_valid != 0).then_some(self.cam_mul)
        }
    }

    impl Default for NexFilmRawMosaicInfo {
        fn default() -> Self {
            Self {
                raw_width: 0,
                raw_height: 0,
                active_left: 0,
                active_top: 0,
                active_width: 0,
                active_height: 0,
                raw_pitch: 0,
                filters: 0,
                cfa_kind: 0,
                orientation: 0,
                black_level: [0.0; 4],
                white_level: [0.0; 4],
                masked_areas: [[0; 4]; 8],
                masked_area_count: 0,
                iso: 0.0,
                exposure_seconds: 0.0,
                camera_id: [0; 160],
                libraw_version: [0; 64],
            }
        }
    }

    extern "C" {
        fn libraw_init(flags: c_int) -> *mut LibRawData;
        fn libraw_close(data: *mut LibRawData);
        #[cfg(not(windows))]
        fn libraw_open_file(data: *mut LibRawData, path: *const c_char) -> c_int;
        #[cfg(windows)]
        fn libraw_open_wfile(data: *mut LibRawData, path: *const u16) -> c_int;
        fn libraw_unpack(data: *mut LibRawData) -> c_int;
        fn libraw_dcraw_process(data: *mut LibRawData) -> c_int;
        fn libraw_dcraw_make_mem_image(
            data: *mut LibRawData,
            error: *mut c_int,
        ) -> *mut LibRawProcessedImage;
        fn libraw_dcraw_clear_mem(image: *mut LibRawProcessedImage);
        fn libraw_strerror(error: c_int) -> *const c_char;
        fn libraw_set_half_size(data: *mut LibRawData, value: c_int);
        fn libraw_set_use_camera_wb(data: *mut LibRawData, value: c_int);
        fn libraw_set_demosaic(data: *mut LibRawData, value: c_int);
        fn libraw_set_output_bps(data: *mut LibRawData, value: c_int);
        fn libraw_set_no_auto_bright(data: *mut LibRawData, value: c_int);
        fn libraw_set_output_color(data: *mut LibRawData, value: c_int);
        fn libraw_set_gamma(data: *mut LibRawData, index: c_int, value: f32);
        fn libraw_get_rgb_cam(data: *mut LibRawData, row: c_int, column: c_int) -> f32;
        fn libraw_get_iwidth(data: *mut LibRawData) -> c_int;
        fn libraw_get_iheight(data: *mut LibRawData) -> c_int;
        fn nexfilm_raw_orientation(data: *mut LibRawData) -> c_int;
        fn nexfilm_raw_mosaic_info(
            data: *mut LibRawData,
            output: *mut NexFilmRawMosaicInfo,
        ) -> c_int;
        fn nexfilm_copy_raw_mosaic(
            data: *mut LibRawData,
            output: *mut c_ushort,
            capacity: usize,
        ) -> c_int;
        fn nexfilm_raw_white_balance(
            data: *mut LibRawData,
            output: *mut NexFilmRawWhiteBalance,
        ) -> c_int;
        fn nexfilm_raw_color_matrix(data: *mut LibRawData, output: *mut [f32; 3]) -> c_int;
        fn nexfilm_raw_set_user_mul(
            data: *mut LibRawData,
            multipliers: *const f32,
            count: c_int,
        ) -> c_int;
    }

    struct Processor(*mut LibRawData);

    impl Drop for Processor {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe { libraw_close(self.0) };
            }
        }
    }

    fn error_message(code: c_int) -> String {
        unsafe {
            let message = libraw_strerror(code);
            if message.is_null() {
                format!("LibRaw error {code}")
            } else {
                format!(
                    "LibRaw error {code}: {}",
                    CStr::from_ptr(message).to_string_lossy()
                )
            }
        }
    }

    fn check(code: c_int) -> Result<(), String> {
        if code == 0 {
            Ok(())
        } else {
            Err(error_message(code))
        }
    }

    fn open_file(data: *mut LibRawData, path: &Path) -> Result<(), String> {
        #[cfg(windows)]
        {
            use std::os::windows::ffi::OsStrExt;
            let wide = path
                .as_os_str()
                .encode_wide()
                .chain(std::iter::once(0))
                .collect::<Vec<_>>();
            return check(unsafe { libraw_open_wfile(data, wide.as_ptr()) });
        }
        #[cfg(not(windows))]
        {
            let path = CString::new(path.to_string_lossy().as_bytes())
                .map_err(|error| format!("RAW path contains a null byte: {error}"))?;
            check(unsafe { libraw_open_file(data, path.as_ptr()) })
        }
    }

    fn fixed_c_string(buffer: &[c_char]) -> String {
        let end = buffer
            .iter()
            .position(|value| *value == 0)
            .unwrap_or(buffer.len());
        let bytes = buffer[..end]
            .iter()
            .map(|value| *value as u8)
            .collect::<Vec<_>>();
        String::from_utf8_lossy(&bytes).trim().to_string()
    }

    /// LibRaw owns recognition and unpacking. The NexFilm shim only copies the
    /// unpacked CFA buffer and metadata; dcraw_process is never called here.
    /// The dual-source dispatch layer wraps this; files LibRaw cannot unpack
    /// fall through to the rawler auxiliary source.
    pub(crate) fn libraw_decode_raw_mosaic<P: AsRef<Path>>(path: P) -> Result<RawMosaic, String> {
        let processor = Processor(unsafe { libraw_init(0) });
        if processor.0.is_null() {
            return Err("Failed to initialize LibRaw".to_string());
        }
        open_file(processor.0, path.as_ref())?;
        mosaic_from_processor(&processor)
    }

    pub(crate) fn raw_dimensions<P: AsRef<Path>>(path: P) -> Result<(u32, u32), String> {
        let processor = Processor(unsafe { libraw_init(0) });
        if processor.0.is_null() {
            return Err("Failed to initialize LibRaw".to_string());
        }
        open_file(processor.0, path.as_ref())?;
        let width = unsafe { libraw_get_iwidth(processor.0) };
        let height = unsafe { libraw_get_iheight(processor.0) };
        if width <= 0 || height <= 0 {
            return Err("LibRaw returned empty image dimensions".to_string());
        }
        Ok((width as u32, height as u32))
    }

    pub(crate) fn raw_orientation<P: AsRef<Path>>(path: P) -> Result<u16, String> {
        let processor = Processor(unsafe { libraw_init(0) });
        if processor.0.is_null() {
            return Err("Failed to initialize LibRaw".to_string());
        }
        open_file(processor.0, path.as_ref())?;
        let flip = unsafe { nexfilm_raw_orientation(processor.0) };
        if flip < 0 {
            return Err("LibRaw returned an invalid orientation".to_string());
        }
        Ok(super::tiff_orientation_from_libraw_flip(flip as u16))
    }

    /// Unpack one already-opened file and copy its CFA buffer.
    fn mosaic_from_processor(processor: &Processor) -> Result<RawMosaic, String> {
        check(unsafe { libraw_unpack(processor.0) })?;

        let mut info = NexFilmRawMosaicInfo::default();
        check(unsafe { nexfilm_raw_mosaic_info(processor.0, &mut info) })?;
        let sample_count = (info.raw_width as usize)
            .checked_mul(info.raw_height as usize)
            .ok_or_else(|| "LibRaw mosaic dimensions overflow".to_string())?;
        if sample_count == 0 {
            return Err("LibRaw returned an empty raw mosaic".to_string());
        }
        let mut samples = vec![0u16; sample_count];
        check(unsafe {
            nexfilm_copy_raw_mosaic(processor.0, samples.as_mut_ptr(), samples.len())
        })?;

        let cfa = match info.cfa_kind {
            1 => CfaPattern::Bayer {
                filters: info.filters,
            },
            2 => CfaPattern::XTrans,
            _ => CfaPattern::Unknown,
        };
        let masked_areas = info.masked_areas[..info.masked_area_count.min(8) as usize]
            .iter()
            .filter(|area| area.iter().all(|coordinate| *coordinate >= 0))
            .map(|area| area.map(|coordinate| coordinate as u32))
            .collect();
        Ok(RawMosaic {
            width: info.raw_width,
            height: info.raw_height,
            samples,
            metadata: RawMetadata {
                cfa,
                active_area: [
                    info.active_left,
                    info.active_top,
                    info.active_width,
                    info.active_height,
                ],
                raw_pitch_bytes: info.raw_pitch,
                black_level: info.black_level,
                white_level: info.white_level,
                masked_areas,
                masked_pixels: Vec::new(),
                orientation: info.orientation.min(u16::MAX as u32) as u16,
                iso: (info.iso > 0.0 && info.iso.is_finite()).then_some(info.iso),
                exposure_seconds: (info.exposure_seconds > 0.0
                    && info.exposure_seconds.is_finite())
                .then_some(info.exposure_seconds),
                camera_id: fixed_c_string(&info.camera_id),
                decoder_source: DECODER_SOURCE_LIBRAW.to_string(),
                decoder_version: fixed_c_string(&info.libraw_version),
                capture_conditions: CaptureConditions::default(),
            },
        })
    }

    /// The mosaic plus the camera colour metadata a DNG re-wrap needs. Both come
    /// from one LibRaw session, so exporting raw DNGs never unpacks a scan
    /// twice.
    pub(crate) fn libraw_read_raw_container_source<P: AsRef<Path>>(
        path: P,
    ) -> Result<super::RawContainerSource, String> {
        let processor = Processor(unsafe { libraw_init(0) });
        if processor.0.is_null() {
            return Err("Failed to initialize LibRaw".to_string());
        }
        open_file(processor.0, path.as_ref())?;
        let mosaic = mosaic_from_processor(&processor)?;
        let mut white_balance = NexFilmRawWhiteBalance {
            cam_mul: [0.0; 4],
            pre_mul: [0.0; 4],
            camera_wb_valid: 0,
        };
        let status = unsafe { nexfilm_raw_white_balance(processor.0, &mut white_balance) };
        if status != 0 {
            return Err(format!(
                "LibRaw white-balance metadata read failed ({status})"
            ));
        }
        let mut matrix = [[0.0f32; 3]; 4];
        let status = unsafe { nexfilm_raw_color_matrix(processor.0, matrix.as_mut_ptr()) };
        if status != 0 {
            return Err(format!("LibRaw colour matrix read failed ({status})"));
        }
        let (make, model) = super::split_camera_id(&mosaic.metadata.camera_id);
        Ok(super::RawContainerSource {
            mosaic,
            xyz_to_camera: super::color_matrix_from_cam_xyz(matrix),
            as_shot_neutral: white_balance
                .as_shot()
                .and_then(super::normalized_as_shot_neutral),
            make,
            model,
        })
    }

    /// Multipliers LibRaw resolved while opening the file. Exposed so reports
    /// and diagnostics can explain which balance a decode actually used.
    #[allow(dead_code)]
    pub(crate) fn read_white_balance<P: AsRef<Path>>(
        path: P,
    ) -> Result<super::RawWhiteBalance, String> {
        let processor = Processor(unsafe { libraw_init(0) });
        if processor.0.is_null() {
            return Err("Failed to initialize LibRaw".to_string());
        }
        open_file(processor.0, path.as_ref())?;
        check(unsafe { libraw_unpack(processor.0) })?;
        let mut white_balance = NexFilmRawWhiteBalance {
            cam_mul: [0.0; 4],
            pre_mul: [0.0; 4],
            camera_wb_valid: 0,
        };
        let status = unsafe { nexfilm_raw_white_balance(processor.0, &mut white_balance) };
        if status != 0 {
            return Err(format!(
                "LibRaw white-balance metadata read failed ({status})"
            ));
        }
        Ok(super::RawWhiteBalance {
            as_shot: white_balance.as_shot(),
            daylight: white_balance.pre_mul,
        })
    }

    /// Read LibRaw's as-shot multipliers and install a ratio whose strongest
    /// channel is unity. Decoding can then only attenuate, so the orange mask of
    /// a colour negative is never pushed into the 16-bit ceiling.
    fn apply_normalized_as_shot_white_balance(processor: &Processor) -> Result<(), String> {
        let mut white_balance = NexFilmRawWhiteBalance {
            cam_mul: [0.0; 4],
            pre_mul: [0.0; 4],
            camera_wb_valid: 0,
        };
        let status = unsafe { nexfilm_raw_white_balance(processor.0, &mut white_balance) };
        if status != 0 {
            return Err(format!(
                "LibRaw white-balance metadata read failed ({status})"
            ));
        }
        // Without usable as-shot metadata, fall back to an identity balance:
        // that is a true "no white balance" decode, not LibRaw's fixed daylight
        // fallback which silently re-scales the channels.
        let gains = white_balance
            .as_shot()
            .and_then(super::normalized_as_shot_gains)
            .unwrap_or([1.0; 4]);
        let status = unsafe { nexfilm_raw_set_user_mul(processor.0, gains.as_ptr(), 4) };
        if status != 0 {
            return Err(format!("LibRaw white-balance override failed ({status})"));
        }
        Ok(())
    }

    /// Decode after LibRaw's black-level, white-balance and demosaic stages,
    /// but before its output-gamut matrix. The latter is applied by the caller
    /// in f32 so signed matrix results are not clipped to unsigned 16-bit.
    pub(crate) fn libraw_extract_camera_rgb_with_policy<P: AsRef<Path>>(
        path: P,
        options: &DecodeOptions,
        white_balance: super::WhiteBalancePolicy,
    ) -> Result<CameraRgbData, String> {
        let processor = Processor(unsafe { libraw_init(0) });
        if processor.0.is_null() {
            return Err("Failed to initialize LibRaw".to_string());
        }
        open_file(processor.0, path.as_ref())?;
        unsafe {
            libraw_set_half_size(processor.0, i32::from(options.half_size));
            libraw_set_use_camera_wb(processor.0, i32::from(options.use_camera_wb));
            libraw_set_demosaic(processor.0, options.demosaic_quality);
            libraw_set_output_bps(processor.0, options.output_bps);
            libraw_set_no_auto_bright(processor.0, i32::from(options.no_auto_bright));
            libraw_set_output_color(processor.0, 0);
            if options.linear_gamma {
                libraw_set_gamma(processor.0, 0, 1.0);
                libraw_set_gamma(processor.0, 1, 1.0);
            }
        }
        check(unsafe { libraw_unpack(processor.0) })?;
        if white_balance == super::WhiteBalancePolicy::NormalizedAsShot {
            apply_normalized_as_shot_white_balance(&processor)?;
        }
        check(unsafe { libraw_dcraw_process(processor.0) })?;

        let mut camera_to_srgb = [0.0; 9];
        for row in 0..3 {
            for column in 0..3 {
                camera_to_srgb[row * 3 + column] =
                    unsafe { libraw_get_rgb_cam(processor.0, row as c_int, column as c_int) };
            }
        }

        let mut error = 0;
        let image = unsafe { libraw_dcraw_make_mem_image(processor.0, &mut error) };
        if image.is_null() {
            return Err(error_message(error));
        }
        let image_ref = unsafe { &*image };
        let result = CameraRgbData {
            width: image_ref.width,
            height: image_ref.height,
            colors: image_ref.colors,
            bits: image_ref.bits,
            data: unsafe {
                std::slice::from_raw_parts(image_ref.data.as_ptr(), image_ref.data_size as usize)
                    .to_vec()
            },
            camera_to_srgb,
            camera_to_srgb_source: CameraMatrixSource::LibRaw,
        };
        unsafe { libraw_dcraw_clear_mem(image) };
        Ok(result)
    }
}

#[cfg(not(target_os = "macos"))]
#[cfg_attr(not(test), allow(unused_imports))]
pub(crate) use non_macos::{
    libraw_decode_raw_mosaic, libraw_extract_camera_rgb_with_policy,
    libraw_read_raw_container_source, raw_dimensions, raw_orientation, read_white_balance,
    DecodeOptions, ImageFormat, RawProcessor,
};

#[cfg(target_os = "macos")]
mod macos {
    use super::{
        CameraMatrixSource, CameraRgbData, CaptureConditions, CfaPattern, RawMetadata, RawMosaic,
        DECODER_SOURCE_LIBRAW,
    };
    use rsraw_sys as ffi;
    use std::ffi::{CStr, CString};
    use std::fmt;
    use std::path::Path;

    #[derive(Debug, Clone)]
    pub(crate) struct RawError {
        code: i32,
        message: String,
    }

    impl fmt::Display for RawError {
        fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
            write!(formatter, "LibRaw error {}: {}", self.code, self.message)
        }
    }

    impl std::error::Error for RawError {}

    impl From<RawError> for String {
        fn from(error: RawError) -> Self {
            error.to_string()
        }
    }

    type Result<T> = std::result::Result<T, RawError>;

    #[derive(Debug, Clone)]
    pub(crate) struct ThumbnailData {
        pub(crate) format: ImageFormat,
        pub(crate) width: u16,
        pub(crate) height: u16,
        pub(crate) colors: u16,
        pub(crate) bits: u16,
        pub(crate) data: Vec<u8>,
    }

    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    pub(crate) enum ImageFormat {
        Jpeg,
        Bitmap,
        Unknown(i32),
    }

    impl ImageFormat {
        fn from_code(code: i32) -> Self {
            match code as u32 {
                ffi::LibRaw_image_formats_LIBRAW_IMAGE_JPEG => Self::Jpeg,
                ffi::LibRaw_image_formats_LIBRAW_IMAGE_BITMAP => Self::Bitmap,
                _ => Self::Unknown(code),
            }
        }
    }

    #[derive(Debug, Clone, Copy)]
    pub(crate) struct DecodeOptions {
        pub(crate) half_size: bool,
        pub(crate) demosaic_quality: i32,
        pub(crate) output_bps: i32,
        pub(crate) no_auto_bright: bool,
        pub(crate) output_color: i32,
        pub(crate) linear_gamma: bool,
        pub(crate) use_camera_wb: bool,
    }

    pub(crate) struct RawProcessor {
        data: *mut ffi::libraw_data_t,
    }

    impl RawProcessor {
        pub(crate) fn new() -> Result<Self> {
            let data =
                unsafe { ffi::libraw_init(ffi::LibRaw_constructor_flags_LIBRAW_OPTIONS_NONE) };
            if data.is_null() {
                return Err(RawError {
                    code: -1,
                    message: "Failed to initialize LibRaw".to_string(),
                });
            }
            Ok(Self { data })
        }

        pub(crate) fn open_file<P: AsRef<Path>>(&mut self, path: P) -> Result<()> {
            let path = path.as_ref();
            if !path.exists() {
                return Err(RawError {
                    code: -1,
                    message: format!("File does not exist: {}", path.display()),
                });
            }
            let path_text = path.to_str().ok_or_else(|| RawError {
                code: -1,
                message: format!("Invalid path encoding: {}", path.display()),
            })?;
            let c_path = CString::new(path_text).map_err(|error| RawError {
                code: -1,
                message: format!("Path contains a null byte: {error}"),
            })?;
            let status = unsafe { ffi::libraw_open_file(self.data, c_path.as_ptr()) };
            self.check(status)
        }

        pub(crate) fn unpack_thumb(&mut self) -> Result<()> {
            let status = unsafe { ffi::libraw_unpack_thumb(self.data) };
            self.check(status)
        }

        pub(crate) fn get_thumbnail(&self) -> Result<ThumbnailData> {
            let mut error_code = 0;
            let image = unsafe { ffi::libraw_dcraw_make_mem_thumb(self.data, &mut error_code) };
            self.copy_image(image, error_code)
        }

        pub(crate) fn extract_image_with_options<P: AsRef<Path>>(
            path: P,
            options: &DecodeOptions,
        ) -> Result<ThumbnailData> {
            let mut processor = Self::new()?;
            processor.open_file(path)?;
            processor.set_decode_options(options);
            let status = unsafe { ffi::libraw_unpack(processor.data) };
            processor.check(status)?;
            let status = unsafe { ffi::libraw_dcraw_process(processor.data) };
            processor.check(status)?;

            let mut error_code = 0;
            let image =
                unsafe { ffi::libraw_dcraw_make_mem_image(processor.data, &mut error_code) };
            processor.copy_image(image, error_code)
        }

        pub(crate) fn version() -> String {
            unsafe {
                let version = ffi::libraw_version();
                if version.is_null() {
                    return "unknown".to_string();
                }
                CStr::from_ptr(version).to_string_lossy().into_owned()
            }
        }

        fn set_decode_options(&mut self, options: &DecodeOptions) {
            unsafe {
                (*self.data).params.half_size = i32::from(options.half_size);
                (*self.data).params.use_camera_wb = i32::from(options.use_camera_wb);
                ffi::libraw_set_demosaic(self.data, options.demosaic_quality);
                ffi::libraw_set_output_bps(self.data, options.output_bps);
                ffi::libraw_set_no_auto_bright(self.data, i32::from(options.no_auto_bright));
                ffi::libraw_set_output_color(self.data, options.output_color);
                if options.linear_gamma {
                    ffi::libraw_set_gamma(self.data, 0, 1.0);
                    ffi::libraw_set_gamma(self.data, 1, 1.0);
                }
            }
        }

        fn copy_image(
            &self,
            image: *mut ffi::libraw_processed_image_t,
            error_code: i32,
        ) -> Result<ThumbnailData> {
            if image.is_null() {
                return Err(self.error(error_code));
            }
            let image_guard = ProcessedImageGuard(image);
            let image = unsafe { &*image_guard.0 };
            let data = unsafe {
                std::slice::from_raw_parts(image.data.as_ptr(), image.data_size as usize).to_vec()
            };
            Ok(ThumbnailData {
                format: ImageFormat::from_code(image.type_ as i32),
                width: image.width,
                height: image.height,
                colors: image.colors,
                bits: image.bits,
                data,
            })
        }

        fn check(&self, status: i32) -> Result<()> {
            if status == ffi::LibRaw_errors_LIBRAW_SUCCESS {
                Ok(())
            } else {
                Err(self.error(status))
            }
        }

        fn error(&self, code: i32) -> RawError {
            let message = unsafe {
                let message = ffi::libraw_strerror(code);
                if message.is_null() {
                    "Unknown LibRaw error".to_string()
                } else {
                    CStr::from_ptr(message).to_string_lossy().into_owned()
                }
            };
            RawError { code, message }
        }
    }

    /// Read the image dimensions LibRaw resolves during open, without unpacking
    /// the mosaic. Used to decide whether a Develop proxy can stay half-size.
    pub(crate) fn raw_dimensions<P: AsRef<Path>>(path: P) -> Result<(u32, u32)> {
        let mut processor = RawProcessor::new()?;
        processor.open_file(path)?;
        let width = unsafe { ffi::libraw_get_iwidth(processor.data) };
        let height = unsafe { ffi::libraw_get_iheight(processor.data) };
        if width <= 0 || height <= 0 {
            return Err(RawError {
                code: -1,
                message: "LibRaw returned empty image dimensions".to_string(),
            });
        }
        Ok((width as u32, height as u32))
    }

    pub(crate) fn raw_orientation<P: AsRef<Path>>(path: P) -> Result<u16, String> {
        use std::ffi::CString;
        let path = path.as_ref();
        let path_text = path
            .to_str()
            .ok_or_else(|| format!("Invalid RAW path encoding: {}", path.display()))?;
        let c_path = CString::new(path_text)
            .map_err(|error| format!("RAW path contains a null byte: {error}"))?;
        let data = unsafe { ffi::libraw_init(0) };
        if data.is_null() {
            return Err("Failed to initialize LibRaw".to_string());
        }
        let result = (|| {
            let status = unsafe { ffi::libraw_open_file(data, c_path.as_ptr()) };
            if status != 0 {
                return Err(format!("LibRaw could not open the RAW header ({status})"));
            }
            let flip = unsafe { (*data).sizes.flip };
            if flip < 0 {
                return Err("LibRaw returned an invalid orientation".to_string());
            }
            Ok(super::tiff_orientation_from_libraw_flip(flip as u16))
        })();
        unsafe { ffi::libraw_close(data) };
        result
    }

    /// Multipliers LibRaw resolved while opening the file; see the non-macOS
    /// counterpart for why this is exposed.
    #[allow(dead_code)]
    pub(crate) fn read_white_balance<P: AsRef<Path>>(path: P) -> Result<super::RawWhiteBalance> {
        let mut processor = RawProcessor::new()?;
        processor.open_file(path)?;
        let status = unsafe { ffi::libraw_unpack(processor.data) };
        processor.check(status)?;
        let (cam_mul, pre_mul) = unsafe {
            (
                [
                    (*processor.data).rawdata.color.cam_mul[0],
                    (*processor.data).rawdata.color.cam_mul[1],
                    (*processor.data).rawdata.color.cam_mul[2],
                    (*processor.data).rawdata.color.cam_mul[3],
                ],
                [
                    (*processor.data).rawdata.color.pre_mul[0],
                    (*processor.data).rawdata.color.pre_mul[1],
                    (*processor.data).rawdata.color.pre_mul[2],
                    (*processor.data).rawdata.color.pre_mul[3],
                ],
            )
        };
        let as_shot = (cam_mul[0] > 0.0 && cam_mul[1] > 0.0 && cam_mul[2] > 0.0).then_some(cam_mul);
        Ok(super::RawWhiteBalance {
            as_shot,
            daylight: pre_mul,
        })
    }

    /// The mosaic plus the camera colour metadata a DNG re-wrap needs. Both come
    /// from one LibRaw session, so exporting raw DNGs never unpacks a scan
    /// twice.
    pub(crate) fn libraw_read_raw_container_source<P: AsRef<Path>>(
        path: P,
    ) -> Result<super::RawContainerSource> {
        let mut processor = RawProcessor::new()?;
        processor.open_file(path)?;
        let status = unsafe { ffi::libraw_unpack(processor.data) };
        processor.check(status)?;
        let data = unsafe { &*processor.data };
        let mosaic = mosaic_from_data(data)?;
        let color = &data.rawdata.color;
        let cam_mul = [
            color.cam_mul[0],
            color.cam_mul[1],
            color.cam_mul[2],
            color.cam_mul[3],
        ];
        let as_shot = (cam_mul[0] > 0.0 && cam_mul[1] > 0.0 && cam_mul[2] > 0.0).then_some(cam_mul);
        let (make, model) = super::split_camera_id(&mosaic.metadata.camera_id);
        Ok(super::RawContainerSource {
            mosaic,
            xyz_to_camera: super::color_matrix_from_cam_xyz(color.cam_xyz),
            as_shot_neutral: as_shot.and_then(super::normalized_as_shot_neutral),
            make,
            model,
        })
    }

    /// Installs a white-balance ratio whose strongest channel is unity, using the
    /// as-shot multipliers LibRaw resolved while opening the file.
    fn apply_normalized_as_shot_white_balance(processor: &RawProcessor) -> Result<()> {
        let cam_mul = unsafe {
            [
                (*processor.data).rawdata.color.cam_mul[0],
                (*processor.data).rawdata.color.cam_mul[1],
                (*processor.data).rawdata.color.cam_mul[2],
                (*processor.data).rawdata.color.cam_mul[3],
            ]
        };
        let gains = super::normalized_as_shot_gains(cam_mul).unwrap_or([1.0; 4]);
        unsafe {
            for (index, value) in gains.iter().enumerate() {
                (*processor.data).params.user_mul[index] = *value;
            }
            (*processor.data).params.use_camera_wb = 0;
            (*processor.data).params.use_auto_wb = 0;
        }
        Ok(())
    }

    pub(crate) fn libraw_extract_camera_rgb_with_policy<P: AsRef<Path>>(
        path: P,
        options: &DecodeOptions,
        white_balance: super::WhiteBalancePolicy,
    ) -> Result<CameraRgbData> {
        let mut processor = RawProcessor::new()?;
        processor.open_file(path)?;
        let mut camera_options = *options;
        camera_options.output_color = 0;
        processor.set_decode_options(&camera_options);
        let status = unsafe { ffi::libraw_unpack(processor.data) };
        processor.check(status)?;
        if white_balance == super::WhiteBalancePolicy::NormalizedAsShot {
            apply_normalized_as_shot_white_balance(&processor)?;
        }
        let status = unsafe { ffi::libraw_dcraw_process(processor.data) };
        processor.check(status)?;

        let mut camera_to_srgb = [0.0; 9];
        for row in 0..3 {
            for column in 0..3 {
                camera_to_srgb[row * 3 + column] =
                    unsafe { ffi::libraw_get_rgb_cam(processor.data, row as i32, column as i32) };
            }
        }

        let mut error_code = 0;
        let image = unsafe { ffi::libraw_dcraw_make_mem_image(processor.data, &mut error_code) };
        let decoded = processor.copy_image(image, error_code)?;
        Ok(CameraRgbData {
            width: decoded.width,
            height: decoded.height,
            colors: decoded.colors,
            bits: decoded.bits,
            data: decoded.data,
            camera_to_srgb,
            camera_to_srgb_source: CameraMatrixSource::LibRaw,
        })
    }

    fn fixed_c_string(buffer: &[std::os::raw::c_char]) -> String {
        let end = buffer
            .iter()
            .position(|value| *value == 0)
            .unwrap_or(buffer.len());
        let bytes = buffer[..end]
            .iter()
            .map(|value| *value as u8)
            .collect::<Vec<_>>();
        String::from_utf8_lossy(&bytes).trim().to_string()
    }

    /// Read the CFA buffer exposed by `libraw_unpack`. This deliberately does
    /// not call `libraw_dcraw_process`, apply camera white balance, or use an
    /// output-color matrix. LibRaw remains responsible for file recognition
    /// and proprietary RAW decompression.
    pub(crate) fn libraw_decode_raw_mosaic<P: AsRef<Path>>(path: P) -> Result<RawMosaic> {
        let mut processor = RawProcessor::new()?;
        processor.open_file(path)?;
        let status = unsafe { ffi::libraw_unpack(processor.data) };
        processor.check(status)?;
        mosaic_from_data(unsafe { &*processor.data })
    }

    /// Copy the CFA buffer of an already unpacked LibRaw session.
    fn mosaic_from_data(data: &ffi::libraw_data_t) -> Result<RawMosaic> {
        let raw = &data.rawdata;
        if raw.raw_image.is_null() {
            return Err(RawError {
                code: -1,
                message: "LibRaw did not expose a single-plane CFA mosaic".to_string(),
            });
        }
        let width = u32::from(raw.sizes.raw_width);
        let height = u32::from(raw.sizes.raw_height);
        let sample_count = (width as usize)
            .checked_mul(height as usize)
            .ok_or_else(|| RawError {
                code: -1,
                message: "LibRaw mosaic dimensions overflow".to_string(),
            })?;
        let source_stride = raw.sizes.raw_pitch as usize / std::mem::size_of::<u16>();
        if sample_count == 0 || source_stride < width as usize {
            return Err(RawError {
                code: -1,
                message: "LibRaw returned invalid raw mosaic dimensions".to_string(),
            });
        }
        let mut samples = vec![0u16; sample_count];
        for row in 0..height as usize {
            let source = unsafe {
                std::slice::from_raw_parts(raw.raw_image.add(row * source_stride), width as usize)
            };
            samples[row * width as usize..(row + 1) * width as usize].copy_from_slice(source);
        }

        let identity = &raw.iparams;
        let color = &raw.color;
        let cfa = if identity.filters == ffi::LIBRAW_XTRANS {
            CfaPattern::XTrans
        } else if identity.filters != 0 {
            CfaPattern::Bayer {
                filters: identity.filters,
            }
        } else {
            CfaPattern::Unknown
        };
        let mut black_level = [0.0; 4];
        let mut white_level = [0.0; 4];
        for channel in 0..4 {
            black_level[channel] = color.black.saturating_add(color.cblack[channel]) as f32;
            white_level[channel] = if color.linear_max[channel] > 0 {
                color.linear_max[channel] as f32
            } else {
                color.maximum as f32
            };
        }
        let masked_areas = raw
            .sizes
            .mask
            .iter()
            .filter(|area| area.iter().any(|coordinate| *coordinate != 0))
            .filter(|area| area.iter().all(|coordinate| *coordinate >= 0))
            .map(|area| area.map(|coordinate| coordinate as u32))
            .collect();
        let make = if identity.normalized_make[0] != 0 {
            fixed_c_string(&identity.normalized_make)
        } else {
            fixed_c_string(&identity.make)
        };
        let model = if identity.normalized_model[0] != 0 {
            fixed_c_string(&identity.normalized_model)
        } else {
            fixed_c_string(&identity.model)
        };

        Ok(RawMosaic {
            width,
            height,
            samples,
            metadata: RawMetadata {
                cfa,
                active_area: [
                    u32::from(raw.sizes.left_margin),
                    u32::from(raw.sizes.top_margin),
                    u32::from(raw.sizes.width),
                    u32::from(raw.sizes.height),
                ],
                raw_pitch_bytes: raw.sizes.raw_pitch,
                black_level,
                white_level,
                masked_areas,
                masked_pixels: Vec::new(),
                orientation: raw.sizes.flip.max(0).min(u16::MAX as i32) as u16,
                iso: (data.other.iso_speed > 0.0 && data.other.iso_speed.is_finite())
                    .then_some(data.other.iso_speed),
                exposure_seconds: (data.other.shutter > 0.0 && data.other.shutter.is_finite())
                    .then_some(data.other.shutter),
                camera_id: format!("{make}|{model}"),
                decoder_source: DECODER_SOURCE_LIBRAW.to_string(),
                decoder_version: RawProcessor::version(),
                capture_conditions: CaptureConditions::default(),
            },
        })
    }

    impl Drop for RawProcessor {
        fn drop(&mut self) {
            if !self.data.is_null() {
                unsafe { ffi::libraw_close(self.data) };
            }
        }
    }

    unsafe impl Send for RawProcessor {}

    struct ProcessedImageGuard(*mut ffi::libraw_processed_image_t);

    impl Drop for ProcessedImageGuard {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe { ffi::libraw_dcraw_clear_mem(self.0) };
            }
        }
    }
}

#[cfg(target_os = "macos")]
#[cfg_attr(not(test), allow(unused_imports))]
pub(crate) use macos::{
    libraw_decode_raw_mosaic, libraw_extract_camera_rgb_with_policy,
    libraw_read_raw_container_source, raw_dimensions, raw_orientation, read_white_balance,
    DecodeOptions, ImageFormat, RawProcessor,
};

pub(crate) fn probe_raw_orientation<P: AsRef<Path>>(path: P) -> Result<u16, String> {
    raw_orientation(path)
}

// ---------------------------------------------------------------------------
// Dual-source dispatch (docs/raw-backend-dual-source-plan.md).
//
// LibRaw stays the primary source: every file it can decode keeps the exact
// same path as before, byte for byte. The rawler auxiliary source only enters
// on two trigger lines — an identity colour matrix (M1: borrow the matrix,
// keep LibRaw's pixels) and a LibRaw unpack failure (M2: decode the pixels
// with the shared fixed demosaic chain). Nikon HE/HE* files are undecodable
// in every open-source backend (patented intoPIX TicoRAW), so a failed Nikon
// decode is first checked for that compression and answered with conversion
// guidance instead of a generic error (M-HE). Every substitution is logged.
// ---------------------------------------------------------------------------

/// Answer a failed LibRaw decode with HE guidance when the file carries
/// Nikon's patented High Efficiency compression. `None` keeps the original
/// error untouched; the check reads only TIFF makernotes and never runs for a
/// file any backend decoded successfully.
fn nikon_he_failure(path: &Path, libraw_error: &str) -> Option<String> {
    crate::rawler_backend::nikon_high_efficiency_label(path)
        .map(|label| crate::rawler_backend::high_efficiency_error_message(label, libraw_error))
}

/// The mosaic entry point: LibRaw first, rawler pixels only when LibRaw
/// unpack fails outright.
pub(crate) fn decode_raw_mosaic<P: AsRef<Path>>(path: P) -> Result<RawMosaic, String> {
    let path = path.as_ref();
    let libraw_error = match libraw_decode_raw_mosaic(path) {
        Ok(mosaic) => return Ok(mosaic),
        Err(error) => error.to_string(),
    };
    if let Some(message) = nikon_he_failure(path, &libraw_error) {
        return Err(message);
    }
    match crate::rawler_backend::decode_mosaic(path) {
        Ok(mosaic) => {
            eprintln!(
                "[RAW Pipeline] LibRaw failed to decode {} ({libraw_error}); decoded pixels with {} {}.",
                path.display(),
                DECODER_SOURCE_RAWLER,
                crate::rawler_backend::RAWLER_VERSION
            );
            Ok(mosaic)
        }
        Err(rawler_error) => Err(format!(
            "LibRaw cannot decode {} ({libraw_error}) and the rawler fallback failed too: {rawler_error}",
            path.display()
        )),
    }
}

/// The camera-RGB entry point. M1 backfills an identity LibRaw matrix from the
/// rawler camera database (pixels untouched); M2 rebuilds the whole decode
/// from rawler pixels when LibRaw cannot unpack the file at all.
pub(crate) fn extract_camera_rgb_with_policy<P: AsRef<Path>>(
    path: P,
    options: &DecodeOptions,
    white_balance: WhiteBalancePolicy,
) -> Result<CameraRgbData, String> {
    let path = path.as_ref();
    let libraw_error = match libraw_extract_camera_rgb_with_policy(path, options, white_balance) {
        Ok(decoded) => {
            if camera_matrix_missing(decoded.camera_to_srgb) {
                let backfill = crate::rawler_backend::camera_to_srgb_fallback(path)
                    .ok()
                    .flatten()
                    .filter(|(matrix, _)| camera_matrix_plausible(*matrix));
                if let Some((matrix, illuminant)) = backfill {
                    eprintln!(
                        "[RAW Pipeline] LibRaw {} has no camera matrix for {}; backfilled from {} {} ({}).",
                        RawProcessor::version(),
                        path.display(),
                        DECODER_SOURCE_RAWLER,
                        crate::rawler_backend::RAWLER_VERSION,
                        illuminant
                    );
                    // The caller owns the replaced matrix from here on; the
                    // pixels LibRaw produced are not modified by M1.
                    return Ok(CameraRgbData {
                        camera_to_srgb: matrix,
                        camera_to_srgb_source: CameraMatrixSource::RawlerFallback(illuminant),
                        ..decoded
                    });
                }
                eprintln!(
                    "[RAW Pipeline] LibRaw {} has no camera matrix for {} and rawler offers no usable one; decoded sensor-native (expect a colour cast). Update the RAW backends to versions that support this camera.",
                    RawProcessor::version(),
                    path.display()
                );
            }
            return Ok(decoded);
        }
        Err(error) => error.to_string(),
    };
    if let Some(message) = nikon_he_failure(path, &libraw_error) {
        return Err(message);
    }
    match crate::rawler_backend::decode_camera_rgb(path, options.half_size) {
        Ok(decoded) => {
            eprintln!(
                "[RAW Pipeline] LibRaw failed to decode {} ({libraw_error}); decoded pixels with {} {}.",
                path.display(),
                DECODER_SOURCE_RAWLER,
                crate::rawler_backend::RAWLER_VERSION
            );
            Ok(decoded)
        }
        Err(rawler_error) => Err(format!(
            "LibRaw cannot decode {} ({libraw_error}); rawler fallback failed: {rawler_error}",
            path.display()
        )),
    }
}

/// The RAW DNG re-wrap source: LibRaw first, rawler when LibRaw fails.
pub(crate) fn read_raw_container_source<P: AsRef<Path>>(
    path: P,
) -> Result<RawContainerSource, String> {
    let path = path.as_ref();
    let libraw_error = match libraw_read_raw_container_source(path) {
        Ok(source) => return Ok(source),
        Err(error) => error.to_string(),
    };
    if let Some(message) = nikon_he_failure(path, &libraw_error) {
        return Err(message);
    }
    match crate::rawler_backend::read_container_source(path) {
        Ok(source) => {
            eprintln!(
                "[RAW Pipeline] LibRaw failed to read {} ({libraw_error}); re-wrapped from {} {}.",
                path.display(),
                DECODER_SOURCE_RAWLER,
                crate::rawler_backend::RAWLER_VERSION
            );
            Ok(source)
        }
        Err(rawler_error) => Err(format!(
            "LibRaw cannot decode {} ({libraw_error}) and the rawler fallback failed too: {rawler_error}",
            path.display()
        )),
    }
}

#[cfg(test)]
mod contract_tests {
    use super::*;

    /// LibRaw's own TIFF-orientation → flip table ("50132467"[o & 7]). The
    /// rawler fallback must feed orient_camera_native identical codes.
    #[test]
    fn tiff_orientation_maps_onto_libraw_flip_bitmask() {
        let expected = [
            (1u16, 0u16),
            (2, 1),
            (3, 3),
            (4, 2),
            (5, 4),
            (6, 6),
            (7, 7),
            (8, 5),
        ];
        for (orientation, flip) in expected {
            assert_eq!(libraw_flip_from_tiff_orientation(orientation), flip);
            assert_eq!(libraw_flip_from_tiff_orientation(orientation + 8), flip);
        }
        assert_eq!(libraw_flip_from_tiff_orientation(0), 5);
    }

    #[test]
    fn libraw_flip_round_trips_to_tiff_orientation() {
        for orientation in 1u16..=8 {
            let flip = libraw_flip_from_tiff_orientation(orientation);
            assert_eq!(tiff_orientation_from_libraw_flip(flip), orientation);
        }
    }

    #[test]
    fn camera_matrix_missing_detects_only_identity() {
        let identity = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0];
        assert!(camera_matrix_missing(identity));
        assert!(camera_matrix_missing([
            1.0 + 5.0e-5,
            0.0,
            0.0,
            0.0,
            1.0,
            0.0,
            0.0,
            0.0,
            1.0 - 5.0e-5
        ]));
        // A real camera matrix (even a fallback one LibRaw resolved) is present.
        assert!(!camera_matrix_missing([
            2.01237, -0.90486, -0.10751, -0.11960, 1.56399, -0.44439, 0.04016, -0.46075, 1.42059
        ]));
        assert!(!camera_matrix_missing([0.0; 9]));
    }

    #[test]
    fn normalized_as_shot_gains_only_attenuate() {
        // A Hasselblad CFV 100C style AsShotNeutral: the camera boosts green and
        // blue relative to red, so the ratio is kept but never amplified.
        let gains = normalized_as_shot_gains([0.83, 1.0, 1.54, 1.0]).unwrap();
        assert!((gains[2] - 1.0).abs() < 1.0e-6);
        assert!(gains[0] < gains[1] && gains[1] < gains[2]);
        assert!(gains.iter().all(|value| *value <= 1.0 && *value > 0.0));
        // The ratio between channels is what carries colour information.
        assert!((gains[0] / gains[2] - 0.83 / 1.54).abs() < 1.0e-6);
        // The second green site must follow the first, or the demosaic sees two
        // differently scaled greens.
        assert!((gains[1] - gains[3]).abs() < 1.0e-6);
        let split_green = normalized_as_shot_gains([3.32, 1.0, 1.54, 0.0]).unwrap();
        assert!((split_green[3] - split_green[1]).abs() < 1.0e-6);
        assert!(split_green.iter().all(|value| *value <= 1.0 + 1.0e-6));

        // Unusable metadata has to fall back to a true no-balance decode rather
        // than to LibRaw's fixed daylight multipliers.
        assert!(normalized_as_shot_gains([0.0, 0.0, 0.0, 0.0]).is_none());
        assert!(normalized_as_shot_gains([-1.0, 1.0, 1.0, 1.0]).is_none());
        assert!(normalized_as_shot_gains([f32::NAN, 1.0, 1.0, 1.0]).is_none());
    }

    /// `AsShotNeutral` names the neutral, not the multipliers that make it
    /// grey: the two are reciprocals, and a reader such as LibRaw inverts the
    /// tag again. Writing the multipliers straight into it flips the white
    /// balance of every re-wrapped capture.
    #[test]
    fn as_shot_neutral_is_the_reciprocal_of_the_multipliers() {
        // LibRaw orders the four multipliers R, G1, B, G2.
        let neutral = normalized_as_shot_neutral([2.0, 1.0, 1.5, 1.0]).unwrap();
        assert!((neutral[0] - 0.5).abs() < 1.0e-6, "{neutral:?}");
        assert!((neutral[1] - 1.0).abs() < 1.0e-6, "{neutral:?}");
        assert!((neutral[2] - 1.0 / 1.5).abs() < 1.0e-6, "{neutral:?}");
        // A camera that needs a blue boost stores a smaller blue neutral.
        let warm = normalized_as_shot_neutral([1.0, 1.0, 2.0, 1.0]).unwrap();
        assert!(warm[2] < 1.0 && (warm[0] - 1.0).abs() < 1.0e-6, "{warm:?}");
        // Unusable metadata still has to be refused rather than guessed.
        assert!(normalized_as_shot_neutral([0.0, 0.0, 0.0, 0.0]).is_none());
        assert!(normalized_as_shot_neutral([f32::NAN, 1.0, 1.0, 1.0]).is_none());
        assert!(normalized_as_shot_neutral([1.0e9, 1.0, 1.0, 1.0]).is_none());
        // A near-zero multiplier would invert into an unusable neutral.
        assert!(normalized_as_shot_neutral([1.0, 1.0, 1.0e-9, 1.0]).is_none());
    }

    fn metadata() -> RawMetadata {
        RawMetadata {
            cfa: CfaPattern::Bayer {
                filters: 0x94949494,
            },
            active_area: [0, 0, 4, 4],
            raw_pitch_bytes: 8,
            black_level: [100.0; 4],
            white_level: [4000.0; 4],
            masked_areas: Vec::new(),
            masked_pixels: Vec::new(),
            orientation: 0,
            iso: Some(100.0),
            exposure_seconds: Some(0.01),
            camera_id: "test|camera".to_string(),
            decoder_source: DECODER_SOURCE_LIBRAW.to_string(),
            decoder_version: "0.22-test".to_string(),
            capture_conditions: CaptureConditions {
                light_source_id: Some("light-a".to_string()),
                geometry_fingerprint: Some("geometry-a".to_string()),
            },
        }
    }

    fn mosaic(value: u16) -> RawMosaic {
        RawMosaic {
            width: 4,
            height: 4,
            samples: vec![value; 16],
            metadata: metadata(),
        }
    }

    #[test]
    fn raw_metadata_contract_contains_required_libraw_fields() {
        let metadata = metadata();
        assert!(matches!(metadata.cfa, CfaPattern::Bayer { .. }));
        assert_eq!(metadata.active_area, [0, 0, 4, 4]);
        assert_eq!(metadata.black_level, [100.0; 4]);
        assert_eq!(metadata.white_level, [4000.0; 4]);
        assert_eq!(metadata.raw_pitch_bytes, 8);
        assert_eq!(metadata.iso, Some(100.0));
        assert_eq!(metadata.exposure_seconds, Some(0.01));
        assert!(!metadata.camera_id.is_empty());
        assert_eq!(metadata.decoder_id(), "libraw 0.22-test");
    }

    /// Metadata persisted before the dual-source work carries the old
    /// `libraw_version` field. It must still deserialize (with empty decoder
    /// identity); the RAW_DECODE_VERSION bump, not serde, is what forces those
    /// payloads through re-verification.
    #[test]
    fn legacy_libraw_version_metadata_still_deserializes() {
        let legacy = r#"{
            "cfa": {"bayer": {"filters": 2492492436}},
            "active_area": [0, 0, 4, 4],
            "raw_pitch_bytes": 8,
            "black_level": [0.0, 0.0, 0.0, 0.0],
            "white_level": [65535.0, 65535.0, 65535.0, 65535.0],
            "masked_areas": [],
            "masked_pixels": [],
            "orientation": 0,
            "iso": null,
            "exposure_seconds": null,
            "camera_id": "test|camera",
            "libraw_version": "0.21.3",
            "capture_conditions": {"light_source_id": null, "geometry_fingerprint": null}
        }"#;
        let metadata: RawMetadata = serde_json::from_str(legacy).expect("legacy metadata");
        assert_eq!(metadata.decoder_source, "");
        assert_eq!(metadata.decoder_version, "");
        assert_eq!(metadata.decoder_id(), " ");
    }

    /// The camera→sRGB conversion must behave exactly like LibRaw's
    /// `cam_xyz_coeff`: row-normalised cam_rgb (white stays white), inverted
    /// transpose, and unusable tables rejected instead of guessed.
    #[test]
    fn camera_to_srgb_from_xyz_to_cam_matches_libraw_contract() {
        // A camera whose channels already carry linear sRGB (xyz_to_cam =
        // S⁻¹) decodes as the identity: camera RGB *is* sRGB here.
        let srgb_primaries_inverse =
            invert_3x3(&LIBRAW_XYZ_TO_SRGB).expect("sRGB primaries invertible");
        let identity = camera_to_srgb_from_xyz_to_cam(&srgb_primaries_inverse).expect("primaries");
        for (value, expected) in identity
            .iter()
            .zip([1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0])
        {
            assert!((value - expected).abs() < 1.0e-5, "{identity:?}");
        }

        // White preservation, LibRaw's exact contract: every row of cam_rgb
        // is normalised to sum one, so the inverse fixes (1,1,1) and the
        // installed matrix (plain inv(cam_rgb)) therefore sums every *output
        // row* to one — a camera-neutral renders as equal RGB.
        let xyz_to_cam = [
            [0.6862, -0.1302, -0.0544],
            [-0.5241, 1.3618, 0.1876],
            [-0.0935, 0.1887, 0.6722],
        ];
        let camera_to_srgb =
            camera_to_srgb_from_xyz_to_cam(&xyz_to_cam).expect("plausible camera matrix");
        for row in 0..3 {
            let sum: f32 = camera_to_srgb[row * 3..row * 3 + 3].iter().sum();
            assert!((sum - 1.0).abs() < 1.0e-4, "row {row} sums to {sum}");
        }
        assert!(camera_matrix_plausible(camera_to_srgb));

        // Round trip: inverting the result recovers the row-normalised
        // cam_rgb — xyz_to_cam · XYZ→sRGB, rows summed to one — LibRaw's
        // `cam_xyz_coeff` product.
        let mut cam_rgb = [[0.0f32; 3]; 3];
        for row in 0..3 {
            for column in 0..3 {
                cam_rgb[row][column] = (0..3)
                    .map(|k| xyz_to_cam[row][k] * LIBRAW_XYZ_TO_SRGB[k][column])
                    .sum();
            }
            let sum: f32 = cam_rgb[row].iter().sum();
            for cell in cam_rgb[row].iter_mut() {
                *cell /= sum;
            }
        }
        let recovered = invert_3x3(&[
            [camera_to_srgb[0], camera_to_srgb[1], camera_to_srgb[2]],
            [camera_to_srgb[3], camera_to_srgb[4], camera_to_srgb[5]],
            [camera_to_srgb[6], camera_to_srgb[7], camera_to_srgb[8]],
        ])
        .expect("invertible result");
        for row in 0..3 {
            for column in 0..3 {
                assert!(
                    (recovered[row][column] - cam_rgb[row][column]).abs() < 1.0e-4,
                    "recovered[{row}][{column}]"
                );
            }
        }

        // Degenerate tables are refused: singular, non-finite, non-positive
        // row sums, or all-zero (rawler's "no matrix" placeholder).
        assert!(camera_to_srgb_from_xyz_to_cam(&[[0.0; 3]; 3]).is_none());
        let mut singular = xyz_to_cam;
        singular[1] = singular[0];
        assert!(camera_to_srgb_from_xyz_to_cam(&singular).is_none());
        let mut nan = xyz_to_cam;
        nan[2][2] = f32::NAN;
        assert!(camera_to_srgb_from_xyz_to_cam(&nan).is_none());
        assert!(!camera_matrix_plausible([f32::NAN; 9]));
        assert!(!camera_matrix_plausible([100.0; 9]));
    }

    #[test]
    fn flat_color_matrix_reshapes_and_rejects_placeholders() {
        let nine = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9];
        let matrix = xyz_to_cam_3x3_from_flat(&nine).expect("nine coefficients");
        assert_eq!(matrix[0], [0.1, 0.2, 0.3]);
        assert_eq!(matrix[2], [0.7, 0.8, 0.9]);
        let twelve: Vec<f32> = nine.iter().copied().chain([0.1, 0.1, 0.1]).collect();
        assert!(xyz_to_cam_3x3_from_flat(&twelve).is_some());
        // rawler's "no matrix" placeholder and short/long tables are refused.
        assert!(xyz_to_cam_3x3_from_flat(&[0.0; 9]).is_none());
        assert!(xyz_to_cam_3x3_from_flat(&[0.1; 8]).is_none());
        assert!(xyz_to_cam_3x3_from_flat(&[0.1; 10]).is_none());
        let mut nan = nine;
        nan[4] = f32::NAN;
        assert!(xyz_to_cam_3x3_from_flat(&nan).is_none());
    }

    #[test]
    fn capture_ratio_is_not_clamped_or_epsilon_repaired() {
        let (value, flags) = capture_transmission(550.0, 100.0, 1000.0, 4000.0);
        assert!((value - 0.5).abs() < 1.0e-6);
        assert!(flags.is_empty());

        let (value, flags) = capture_transmission(50.0, 100.0, 1000.0, 4000.0);
        assert!(value < 0.0);
        assert!(flags.contains(&QualityFlag::NegativeSample));

        let (value, flags) = capture_transmission(500.0, 100.0, 100.0, 4000.0);
        assert!(value.is_nan());
        assert!(flags.contains(&QualityFlag::InvalidDenominator));

        let (_, flags) = capture_transmission(4000.0, 100.0, 1000.0, 4000.0);
        assert!(flags.contains(&QualityFlag::SaturatedSample));
        assert!(flags.contains(&QualityFlag::OutOfRange));
    }

    #[test]
    fn capture_correction_masks_bad_pixels_and_missing_references() {
        let sample = mosaic(550);
        let dark = mosaic(100);
        let open = mosaic(1000);
        let corrected = correct_cfa_capture(&sample, Some(&dark), Some(&open), &[5])
            .expect("capture correction");
        assert!((corrected.samples[0] - 0.5).abs() < 1.0e-6);
        assert!(!corrected.quality.valid[5]);
        assert!(corrected.quality.flags[5].contains(&QualityFlag::BadPixel));

        let missing =
            correct_cfa_capture(&sample, None, Some(&open), &[]).expect("missing reference mask");
        assert_eq!(missing.diagnostics.quality.valid_samples, 0);
        assert!(missing
            .quality
            .flags
            .iter()
            .all(|flags| flags.contains(&QualityFlag::MissingReference)));
    }

    #[test]
    fn reference_checks_cover_real_raw_exposure_iso_camera_and_geometry() {
        let sample = metadata();
        let mut reference = metadata();
        reference.iso = Some(200.0);
        reference.exposure_seconds = Some(0.02);
        reference.camera_id = "other|camera".to_string();
        reference.active_area = [0, 0, 3, 4];
        let flags = validate_reference_compatibility(&sample, &reference).unwrap_err();
        for expected in [
            QualityFlag::IsoMismatch,
            QualityFlag::ExposureMismatch,
            QualityFlag::CameraMismatch,
            QualityFlag::GeometryMismatch,
        ] {
            assert!(flags.contains(&expected), "missing {expected:?}");
        }
    }

    #[test]
    fn capture_corrected_contract_uses_fixed_camera_native_demosaic() {
        let sample = mosaic(550);
        let dark = mosaic(100);
        let open = mosaic(1000);
        let corrected = decode_capture_corrected_input(&sample, Some(&dark), Some(&open), &[])
            .expect("capture corrected input");
        assert_eq!((corrected.width, corrected.height), (4, 4));
        assert_eq!(
            corrected.capture_separation,
            "identity_camera_native_transmission_v2_experimental"
        );
        assert!(corrected.quality.valid.iter().all(|valid| *valid));
        assert!(corrected
            .transmission
            .iter()
            .all(|value| (*value - 0.5).abs() < 1.0e-6));
    }

    #[test]
    fn active_area_offset_preserves_full_raw_cfa_phase() {
        let filters = 0x94949494;
        let width = 6usize;
        let height = 6usize;
        let mut samples = Vec::with_capacity(width * height);
        for y in 0..height {
            for x in 0..width {
                samples.push(match bayer_rgb_channel(filters, y as i32, x as i32) {
                    0 => 0.2,
                    1 => 0.5,
                    _ => 0.8,
                });
            }
        }
        let mut shifted = metadata();
        shifted.active_area = [1, 1, 4, 4];
        shifted.cfa = CfaPattern::Bayer { filters };
        let corrected = CorrectedCfaF32 {
            width: width as u32,
            height: height as u32,
            samples,
            metadata: shifted,
            quality: QualityMask::new(width * height),
            diagnostics: CaptureDiagnostics::default(),
        };

        let demosaiced = demosaic_bayer_fixed(&corrected).expect("shifted active area");
        assert_eq!((demosaiced.width, demosaiced.height), (4, 4));
        assert!(demosaiced.quality.valid.iter().all(|valid| *valid));
        for pixel in demosaiced.pixels.chunks_exact(3) {
            assert!((pixel[0] - 0.2).abs() < 1.0e-6);
            assert!((pixel[1] - 0.5).abs() < 1.0e-6);
            assert!((pixel[2] - 0.8).abs() < 1.0e-6);
        }
    }

    #[test]
    fn libraw_orientation_rotates_pixels_quality_and_dimensions_together() {
        let mut quality = QualityMask::new(6);
        quality.invalidate(5, QualityFlag::BadPixel);
        let source = CameraNativeTransmissionRgbF32 {
            width: 2,
            height: 3,
            pixels: (0..6).flat_map(|value| [value as f32; 3]).collect(),
            quality,
        };

        let oriented = orient_camera_native(source, 6);
        assert_eq!((oriented.width, oriented.height), (3, 2));
        let values = oriented
            .pixels
            .chunks_exact(3)
            .map(|pixel| pixel[0] as u32)
            .collect::<Vec<_>>();
        assert_eq!(values, vec![4, 2, 0, 5, 3, 1]);
        assert!(!oriented.quality.valid[3]);
        assert!(oriented.quality.flags[3].contains(&QualityFlag::BadPixel));
    }

    #[test]
    fn four_channel_white_levels_drive_cfa_saturation_per_site() {
        let mut sample = mosaic(550);
        let mut dark = mosaic(100);
        let mut open = mosaic(1000);
        // 2x2 raw-channel pattern [0, 1; 3, 2], repeated by LibRaw's
        // filters encoding. This distinguishes the two green white levels.
        for mosaic in [&mut sample, &mut dark, &mut open] {
            mosaic.metadata.cfa = CfaPattern::Bayer {
                filters: 0xB4B4B4B4,
            };
        }
        sample.metadata.white_level = [4000.0, 1200.0, 4000.0, 500.0];
        let corrected = correct_cfa_capture(&sample, Some(&dark), Some(&open), &[])
            .expect("four-channel saturation");
        let filters = match sample.metadata.cfa {
            CfaPattern::Bayer { filters } => filters,
            _ => unreachable!(),
        };
        let channel_one = (0..16)
            .find(|index| bayer_raw_channel(filters, index / 4, index % 4) == 1)
            .unwrap() as usize;
        let channel_three = (0..16)
            .find(|index| bayer_raw_channel(filters, index / 4, index % 4) == 3)
            .unwrap() as usize;
        assert!(corrected.quality.valid[channel_one]);
        assert!(!corrected.quality.valid[channel_three]);
        assert!(corrected.quality.flags[channel_three].contains(&QualityFlag::SaturatedSample));
    }

    #[test]
    fn xtrans_remains_an_explicit_capture_corrected_fallback() {
        let mut sample = mosaic(550);
        let mut dark = mosaic(100);
        let mut open = mosaic(1000);
        for mosaic in [&mut sample, &mut dark, &mut open] {
            mosaic.metadata.cfa = CfaPattern::XTrans;
        }
        let error = decode_capture_corrected_input(&sample, Some(&dark), Some(&open), &[])
            .expect_err("X-Trans must not use the temporary Bayer demosaic");
        assert!(error.contains("Bayer"));
    }

    // ------------------------------------------------------------------
    // v1.2 decode matrix (docs/v1.2-decode-matrix.md). The harness runs each
    // sample through both dual-source entry points and records objective
    // numbers only — the curated table and the waiting-for-sample rows live
    // in the document.
    // ------------------------------------------------------------------

    struct MatrixSample {
        label: &'static str,
        relative_path: &'static str,
        provenance: &'static str,
    }

    /// The on-disk sample set. Rows whose files have not been provided yet
    /// (Nikon Z f HE/HE* from issue #6, Nikon Z f lossless, Hasselblad X2D
    /// 3FR) are NOT measured here — they stay waiting-for-sample entries in
    /// the document, and real files can be appended at run time through
    /// `NEXFILM_DECODE_MATRIX_EXTRA` (semicolon-separated paths). Never
    /// synthesize a stand-in for a missing model.
    const DECODE_MATRIX_SAMPLES: &[MatrixSample] = &[
        MatrixSample {
            label: "nikon-d810-lossless",
            relative_path: r"test_picture\尼康nef_raw\_DSC7333.NEF",
            provenance: "owner sample set (M2 cross-check camera)",
        },
        MatrixSample {
            label: "fuji-gfx50s-raf",
            relative_path: r"test_picture\富士raf\Capture One Catalog1942.raf",
            provenance: "owner sample set (C1 catalogue)",
        },
        MatrixSample {
            label: "fuji-raf-dscf0895",
            relative_path: r"test_picture\DSCF0895.RAF",
            provenance: "owner sample set",
        },
        MatrixSample {
            label: "fuji-raf-pfcs001",
            relative_path: r"test_picture\PFCS001.raf",
            provenance: "owner sample set",
        },
        MatrixSample {
            label: "hasselblad-cfv100c-fff",
            relative_path: r"test_picture\哈苏fff\任务 _0866.fff",
            provenance: "owner sample set (CFV 100C, same 100MP sensor family as X2D)",
        },
        MatrixSample {
            label: "hasselblad-fff-invertible",
            relative_path: r"test_picture\哈苏fff\1 001-可以反相.fff",
            provenance: "owner sample set (working counterpart of the not-invertible file)",
        },
        MatrixSample {
            label: "hasselblad-fff-not-invertible",
            relative_path: r"test_picture\哈苏fff\无法反相.fff",
            provenance: "owner-labelled failure sample 2026-06 (cannot invert)",
        },
        MatrixSample {
            label: "hasselblad-fff-image001",
            relative_path: r"test_picture\图像 001.fff",
            provenance: "owner sample set",
        },
        MatrixSample {
            label: "epson-v700-dng",
            relative_path: r"test_picture\爱普森dng\6400DPI\260714_PORTRA 400_V700_6400_raw0005.dng",
            provenance: "owner sample set (scanner DNG)",
        },
        MatrixSample {
            label: "plustek-8200i-dng",
            relative_path: r"test_picture\raw0029.dng",
            provenance: "owner sample set (scanner DNG)",
        },
    ];

    /// Models named by the matrix but not on disk yet; printed so every run
    /// shows the gap instead of silently omitting the rows.
    const DECODE_MATRIX_WAITING: &[(&str, &str)] = &[
        (
            "nikon-zf-he",
            "GitHub issue #6 (Z f HE* colour bars); sample not provided",
        ),
        (
            "nikon-zf-lossless",
            "roadmap §0.2 mandatory sample; not on disk",
        ),
        (
            "hasselblad-x2d-3fr",
            "roadmap §0.2 mandatory matrix-backfill case; not on disk",
        ),
    ];

    /// Objective banding detector over the decoded camera-RGB buffer. Issue
    /// #6's artefact is *colour* bars, so the detector works on the
    /// channel-differential step between adjacent row (or column) means: a
    /// luminance edge (horizon, frame gap on a photographed contact sheet)
    /// moves R, G and B together and cancels, while decode bars leave a large
    /// differential. A step is chromatic when it exceeds 20 × the profile's
    /// own p95 roughness plus a fixed floor of 2% of full scale; `banded`
    /// needs at least four such chromatic steps (a single step can be real
    /// scene content, a bar field has many). The numbers land in the JSON so
    /// the document can show the evidence, not just the flag.
    fn banding_report(width: usize, height: usize, samples: &[u16]) -> serde_json::Value {
        let mut row_sums = vec![[0f64; 3]; height];
        let mut col_sums = vec![[0f64; 3]; width];
        for (index, sample) in samples.chunks_exact(3).enumerate() {
            let row = &mut row_sums[index / width];
            let col = &mut col_sums[index % width];
            for channel in 0..3 {
                row[channel] += f64::from(sample[channel]);
                col[channel] += f64::from(sample[channel]);
            }
        }
        let row_means: Vec<[f64; 3]> = row_sums
            .iter()
            .map(|sums| sums.map(|value| value / width as f64))
            .collect();
        let col_means: Vec<[f64; 3]> = col_sums
            .iter()
            .map(|sums| sums.map(|value| value / height as f64))
            .collect();
        let chroma_step = |pair: &[[f64; 3]]| {
            let delta = [
                pair[1][0] - pair[0][0],
                pair[1][1] - pair[0][1],
                pair[1][2] - pair[0][2],
            ];
            (delta[0] - delta[1])
                .abs()
                .max((delta[1] - delta[2]).abs())
                .max((delta[0] - delta[2]).abs())
        };
        let axis = |means: &[[f64; 3]]| {
            let mut steps: Vec<f64> = means.windows(2).map(chroma_step).collect();
            let max = steps.iter().copied().fold(0.0f64, f64::max);
            steps.sort_by(f64::total_cmp);
            let p95 = steps
                .get((steps.len() as f64 * 0.95) as usize)
                .copied()
                .unwrap_or(0.0);
            let floor = 0.02 * f64::from(u16::MAX);
            let threshold = 20.0 * p95 + floor;
            let hits = steps.iter().filter(|step| **step > threshold).count();
            serde_json::json!({
                "max_chroma_step": max,
                "p95_chroma_step": p95,
                "threshold": threshold,
                "chromatic_steps": hits,
                "banded": hits >= 4,
            })
        };
        let halves = |means: &[[f64; 3]]| {
            let mean_of = |slice: &[[f64; 3]]| {
                let total = slice.iter().fold([0f64; 3], |acc, value| {
                    [acc[0] + value[0], acc[1] + value[1], acc[2] + value[2]]
                });
                total.map(|value| value / slice.len().max(1) as f64)
            };
            let (top, bottom) = means.split_at(means.len() / 2);
            let green_dominance = |means: [f64; 3]| means[1] / (means[0] + means[2]).max(1.0e-9);
            let top_mean = mean_of(top);
            let bottom_mean = mean_of(bottom);
            serde_json::json!({
                "top": top_mean,
                "bottom": bottom_mean,
                "top_green_over_red_blue": green_dominance(top_mean),
                "bottom_green_over_red_blue": green_dominance(bottom_mean),
            })
        };
        serde_json::json!({
            "rows": axis(&row_means),
            "cols": axis(&col_means),
            "row_halves": halves(&row_means),
        })
    }

    /// Manual decode-matrix diagnostic: every sample goes through the two
    /// dual-source entry points (`decode_raw_mosaic` for the mosaic
    /// metadata, `extract_camera_rgb_with_policy` for the developed camera
    /// RGB) and the raw numbers land in
    /// `target/diag-decode-matrix/matrix-<tag>.json`. `NEXFILM_DECODE_MATRIX_TAG`
    /// names the run (`before`/`after` around the LibRaw unification);
    /// `NEXFILM_DECODE_MATRIX_EXTRA` appends real files (semicolon-separated)
    /// when waiting-for-sample models are provided. The decode uses the
    /// production options at half size purely to bound memory — matrix
    /// values, black levels and success/failure do not depend on it.
    /// Since Phase 3.1 every row also carries the application route
    /// (`app_route`, from the production predicates) and, for non-RAW routes,
    /// the routed production decode verdict — the Flextight FFF rows succeed
    /// there even though the RAW backend cannot read them.
    #[test]
    #[ignore = "manual decode matrix diagnostic; reads local samples"]
    fn decode_matrix_diagnostic() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR"));
        let tag = std::env::var("NEXFILM_DECODE_MATRIX_TAG").unwrap_or_default();
        let tag = if tag.is_empty() {
            "run".to_string()
        } else {
            tag
        };
        let out_dir = root.join("target").join("diag-decode-matrix");
        std::fs::create_dir_all(&out_dir).unwrap();
        let options = DecodeOptions {
            half_size: true,
            demosaic_quality: 3,
            output_bps: 16,
            no_auto_bright: true,
            output_color: 0,
            linear_gamma: true,
            use_camera_wb: false,
        };

        let mut samples: Vec<(String, std::path::PathBuf, String)> = DECODE_MATRIX_SAMPLES
            .iter()
            .map(|sample| {
                (
                    sample.label.to_string(),
                    root.join(sample.relative_path),
                    sample.provenance.to_string(),
                )
            })
            .collect();
        if let Ok(extra) = std::env::var("NEXFILM_DECODE_MATRIX_EXTRA") {
            for path in extra.split(';').filter(|value| !value.is_empty()) {
                let label = std::path::Path::new(path)
                    .file_stem()
                    .map(|stem| stem.to_string_lossy().to_string())
                    .unwrap_or_else(|| "extra".to_string());
                samples.push((
                    format!("extra:{label}"),
                    std::path::PathBuf::from(path),
                    "NEXFILM_DECODE_MATRIX_EXTRA".to_string(),
                ));
            }
        }

        let mut rows = Vec::new();
        for (label, path, provenance) in &samples {
            if !path.is_file() {
                println!("[MATRIX] {label}: sample file missing, skipped");
                continue;
            }
            let mosaic = decode_raw_mosaic(path);
            let camera = extract_camera_rgb_with_policy(
                path,
                &options,
                WhiteBalancePolicy::NormalizedAsShot,
            );
            // Phase 3.1 correction: the RAW-backend verdicts above are the
            // dual-source measurement only. What the *application* does with
            // the file is decided by the production routing predicates
            // (`is_scanner_fff_tiff` → streaming TIFF decode, direct-image
            // extensions → image decode, everything else → RAW), so each row
            // also records that route, and non-RAW-routed samples are run
            // through the routed production entry for success/failure.
            let app_route =
                crate::commands::decode_route_for_diagnostic(path.to_string_lossy().as_ref());
            let routed_json = if app_route == "raw" {
                serde_json::json!({ "route": app_route, "measured_by": "raw-backend columns" })
            } else {
                let routed =
                    crate::commands::decode_routed_for_diagnostic(path.to_string_lossy().as_ref());
                match routed {
                    Ok((width, height)) => serde_json::json!({
                        "route": app_route,
                        "ok": true,
                        "width": width,
                        "height": height,
                    }),
                    Err(error) => serde_json::json!({
                        "route": app_route,
                        "ok": false,
                        "error": error,
                    }),
                }
            };
            let mosaic_json = match &mosaic {
                Ok(mosaic) => serde_json::json!({
                    "ok": true,
                    "camera_id": mosaic.metadata.camera_id,
                    "decoder": mosaic.metadata.decoder_id(),
                    "black_level": mosaic.metadata.black_level,
                    "white_level": mosaic.metadata.white_level,
                    "active_area": mosaic.metadata.active_area,
                }),
                Err(error) => serde_json::json!({ "ok": false, "error": error }),
            };
            // The pixel decoder identity: the mosaic and camera-RGB entry
            // points share the same LibRaw-unpack trigger, so a rawler mosaic
            // means the pixels came from the M2 fallback.
            let pixels_decoder = mosaic
                .as_ref()
                .map(|value| value.metadata.decoder_source.clone())
                .ok();
            let camera_json = match &camera {
                Ok(decoded) => {
                    let matrix_kind = match &decoded.camera_to_srgb_source {
                        CameraMatrixSource::LibRaw => "libraw".to_string(),
                        CameraMatrixSource::RawlerFallback(illuminant) => {
                            format!("rawler-fallback:{illuminant}")
                        }
                        CameraMatrixSource::Unresolved => "unresolved".to_string(),
                    };
                    serde_json::json!({
                        "ok": true,
                        "width": decoded.width,
                        "height": decoded.height,
                        "bits": decoded.bits,
                        "colors": decoded.colors,
                        "matrix": decoded.camera_to_srgb,
                        "matrix_source": matrix_kind,
                        "pixels_decoder": pixels_decoder,
                    })
                }
                Err(error) => serde_json::json!({ "ok": false, "error": error }),
            };
            let banding_json = camera.as_ref().ok().map(|decoded| {
                if decoded.colors == 3 && decoded.bits == 16 {
                    let samples: Vec<u16> = decoded
                        .data
                        .chunks_exact(2)
                        .map(|bytes| u16::from_le_bytes([bytes[0], bytes[1]]))
                        .collect();
                    banding_report(decoded.width as usize, decoded.height as usize, &samples)
                } else {
                    serde_json::json!({
                        "skipped": format!("unexpected output: {} channels at {} bits", decoded.colors, decoded.bits),
                    })
                }
            });
            let banded = banding_json
                .as_ref()
                .and_then(|value| value.get("rows"))
                .and_then(|value| value.get("banded"))
                .and_then(|value| value.as_bool())
                .or_else(|| {
                    banding_json
                        .as_ref()
                        .and_then(|value| value.get("cols"))
                        .and_then(|value| value.get("banded"))
                        .and_then(|value| value.as_bool())
                });
            println!(
                "[MATRIX] {label}: route={app_route} mosaic={} camera={} matrix={:?} banding={:?}",
                mosaic.is_ok(),
                camera.is_ok(),
                camera
                    .as_ref()
                    .map(|decoded| decoded.camera_to_srgb_source.label()),
                banded,
            );
            rows.push(serde_json::json!({
                "label": label,
                "path": path.to_string_lossy(),
                "provenance": provenance,
                "app_route": routed_json,
                "mosaic": mosaic_json,
                "camera": camera_json,
                "banding": banding_json,
            }));
        }
        for (label, reason) in DECODE_MATRIX_WAITING {
            println!("[MATRIX] {label}: waiting for sample ({reason})");
            rows.push(serde_json::json!({
                "label": label,
                "waiting_for_sample": reason,
            }));
        }
        let report = serde_json::json!({
            "tag": tag,
            "platform": std::env::consts::OS,
            "libraw_version": RawProcessor::version(),
            "rawler_version": crate::rawler_backend::RAWLER_VERSION,
            "rows": rows,
        });
        let out_path = out_dir.join(format!("matrix-{tag}.json"));
        std::fs::write(&out_path, serde_json::to_string_pretty(&report).unwrap()).unwrap();
        println!("[MATRIX] wrote {}", out_path.display());
    }
}
