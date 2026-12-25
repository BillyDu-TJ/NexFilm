use base64::{engine::general_purpose, Engine as _};
use image::{ImageBuffer, Rgb};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::VecDeque;
use std::sync::RwLock;

use crate::raw_backend::QualityMask;

pub use crate::dust_removal::{
    DustPixelRect, DustProxyEncoding, DustSpot, DustSpotKind, DustSpotMode, DustSpotSource,
    DustWorkingProxy,
};

/// v1.1 keeps a compact display proxy plus an f32 ProPhoto Estimate proxy for the
/// active working set, so the cache is deliberately smaller than v1.0.
/// Exceeding this triggers physical drop of the oldest proxy data.
pub const MAX_PROXY_CACHE: usize = 2;
pub(crate) const MAX_PARENT_DECODE_CACHE_BYTES: usize = 512 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CachedParentDecodeKey {
    pub(crate) normalized_file_path: String,
    pub(crate) contract_tag: String,
    pub(crate) scanner_profile_id: Option<String>,
    pub(crate) decode_mode: String,
    pub(crate) use_compat_proxy: bool,
}

#[derive(Clone)]
pub(crate) enum CachedParentDecodePayload {
    Parent(crate::commands::PreparedProxy),
    Subframes {
        target_long_edge: u32,
        frames: std::collections::HashMap<String, crate::commands::PreparedProxy>,
    },
}

#[derive(Clone)]
pub struct CachedParentDecode {
    pub(crate) key: CachedParentDecodeKey,
    pub(crate) estimated_bytes: usize,
    pub(crate) payload: CachedParentDecodePayload,
}
pub const CALIBRATION_PROFILE_SCHEMA_VERSION: u32 = 2;
pub const CALIBRATION_PROFILE_PAYLOAD_VERSION: u32 = 2;
pub const CAPTURE_CORRECTION_ALGORITHM_VERSION: &str = "cfa_dark_open_v2";
pub const CAPTURE_DEMOSAIC_ALGORITHM_VERSION: &str = "fixed_bilinear_bayer_oriented_v2";
pub const DENSITY_ANCHOR_ALGORITHM_VERSION: &str = "density_anchor_v2";

/// Rules the frame-wise display window is derived with. Bumped when a change
/// makes previously persisted endpoints wrong, so frames analysed by an older
/// release are re-derived once instead of rendering the retired result.
///
/// 3: the content window keeps each channel's own co-sited endpoints again
/// instead of collapsing them onto one shared scale, so endpoints derived by
/// rule 2 (shared origin and span, plus a per-channel span response) have to be
/// re-derived.
///
/// 4: camera RAWs decoded by LibRaw run the density stage in camera-native RGB
/// instead of a gamut-compressed ProPhoto estimate, so their film base and
/// endpoints are in a different channel basis and have to be re-derived.
///
/// 5: the film-base gate no longer rejects physically valid high-density
/// bases caused by underexposure, so frames analysed under rule 4 have to be
/// re-derived before their base can be trusted again.
///
/// 6: a trusted base now anchors the post-subtraction black point instead of
/// being cancelled by the content 2% endpoint. Frames without a trusted base
/// preserve each channel's own low endpoint and share only the contrast span,
/// so every persisted frame-wise window has to be derived once more.
///
/// 7: raster scans move to `WorkingBasis::SourceNative` with co-sited
/// achromatic endpoints and optional pre-log crosstalk unmixing, so persisted
/// raster windows have to be derived once more.
///
/// 8: abnormal raster frames move dye unmixing from the linear transmission
/// domain into the optical-density domain and add bounded midtone H-D power
/// alignment, so frames analysed under rule 7 have to be derived once more.
pub const DENSITY_WINDOW_RULE_VERSION: u32 = 8;

fn default_calibration_profile_payload_version() -> u32 {
    CALIBRATION_PROFILE_PAYLOAD_VERSION
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum DataDomain {
    LegacyLinearSrgb,
    ProPhotoEstimate,
    RawMosaic,
    CorrectedCfa,
    #[serde(alias = "camera_native_rgb")]
    CameraNativeTransmissionRgb,
    #[serde(alias = "density_input_rgb")]
    RelativeTransmissionRgb,
    Density,
    PositiveProPhotoRgb,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CalibrationLevel {
    SmartAuto,
    CaptureCorrectedExperimental,
    CaptureCharacterized,
    DensityCalibrated,
    ScannerInputEstimate,
    ScannerInputCharacterized,
    #[serde(alias = "calibrated")]
    Calibrated,
    #[serde(alias = "spectral")]
    Spectral,
}

impl Default for CalibrationLevel {
    fn default() -> Self {
        Self::SmartAuto
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CalibrationReferenceKind {
    /// Retained only so a damaged/future reference row cannot prevent other
    /// Profiles from loading. The UI never creates this value.
    Unknown,
    DarkFrame,
    OpenGate,
    FlatField,
    TransmissionTarget,
    FilmBase,
    FullExposure,
    SpectralCapture,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CalibrationReference {
    pub reference_id: String,
    pub kind: CalibrationReferenceKind,
    pub file_path: String,
    pub file_name: String,
    #[serde(default)]
    pub file_size: u64,
    #[serde(default)]
    pub modified_at: Option<i64>,
    pub added_at: i64,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CalibrationCapability {
    CaptureCorrected,
    MeasuredDensity,
    SpectralCapture,
    FilmReconstruction,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CalibrationValidationStatus {
    NotValidated,
    Passed,
    Failed,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CalibrationPayloadIssuer {
    LegacyUnverified,
    BackendCalibrationSession,
}

impl Default for CalibrationPayloadIssuer {
    fn default() -> Self {
        Self::LegacyUnverified
    }
}

impl Default for CalibrationValidationStatus {
    fn default() -> Self {
        Self::NotValidated
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CalibrationReferenceSummary {
    pub reference_id: String,
    pub kind: CalibrationReferenceKind,
    /// Content digest produced by the calibration session. A path alone is
    /// never sufficient provenance for a verified Capture payload.
    pub content_digest: String,
    pub raw_metadata_digest: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CaptureCalibrationParameters {
    pub correction_algorithm: String,
    pub demosaic_algorithm: String,
    pub epsilon: f32,
    pub light_source_id: String,
    pub geometry_fingerprint: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct CalibrationQualityMaskSummary {
    pub total_samples: u64,
    pub valid_samples: u64,
    pub invalid_denominator: u64,
    pub negative_samples: u64,
    pub saturated_samples: u64,
    pub bad_pixels: u64,
    pub out_of_range: u64,
    /// CFA sample indices excluded by the verified Capture calibration.
    #[serde(default)]
    pub bad_pixel_indices: Vec<u32>,
    /// Digest of `mask_artifact`. Legacy payloads that contain only the old
    /// digest are deliberately not considered verified.
    #[serde(default, alias = "mask_digest")]
    pub mask_artifact_digest: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CalibrationQualityMaskArtifact {
    pub encoding: String,
    pub sample_count: u64,
    pub data_base64: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CalibrationValidRange {
    pub minimum_transmission: [f32; 3],
    pub maximum_transmission: [f32; 3],
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct CalibrationValidationReport {
    #[serde(default)]
    pub status: CalibrationValidationStatus,
    pub checked_at: Option<i64>,
    #[serde(default)]
    pub checks: Vec<String>,
    #[serde(default)]
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CalibrationProfilePayload {
    #[serde(default = "default_calibration_profile_payload_version")]
    pub payload_version: u32,
    #[serde(default)]
    pub issuer: CalibrationPayloadIssuer,
    #[serde(default)]
    pub calibration_session_id: Option<String>,
    #[serde(default)]
    pub payload_digest: String,
    #[serde(default)]
    pub hardware_fingerprint: String,
    #[serde(default)]
    pub raw_decode_version: Option<i64>,
    #[serde(default)]
    pub libraw_version: String,
    #[serde(default)]
    pub reference_frames: Vec<CalibrationReferenceSummary>,
    #[serde(default)]
    pub capture_parameters: Option<CaptureCalibrationParameters>,
    #[serde(default)]
    pub quality_mask: Option<CalibrationQualityMaskSummary>,
    #[serde(default)]
    pub mask_artifact: Option<CalibrationQualityMaskArtifact>,
    #[serde(default)]
    pub valid_range: Option<CalibrationValidRange>,
    #[serde(default)]
    pub capabilities: Vec<CalibrationCapability>,
    #[serde(default)]
    pub validation_report: Option<CalibrationValidationReport>,
    /// Optional user-measurement-backed pre-log Capture Separation fit.
    /// Absence means the profile only provides capture normalization.
    #[serde(default)]
    pub fit_model: Option<crate::calibration_fit::CalibrationFitModel>,
    /// Normalized source measurements used to produce `fit_model`. Keeping the
    /// artifact with the coefficients makes the fit auditable and lets the
    /// loader reject a model whose measurement digest no longer matches.
    #[serde(default)]
    pub fit_measurements: Option<crate::calibration_fit::CalibrationMeasurementSet>,
}

impl Default for CalibrationProfilePayload {
    fn default() -> Self {
        Self {
            payload_version: CALIBRATION_PROFILE_PAYLOAD_VERSION,
            issuer: CalibrationPayloadIssuer::LegacyUnverified,
            calibration_session_id: None,
            payload_digest: String::new(),
            hardware_fingerprint: String::new(),
            raw_decode_version: None,
            libraw_version: String::new(),
            reference_frames: Vec::new(),
            capture_parameters: None,
            quality_mask: None,
            mask_artifact: None,
            valid_range: None,
            capabilities: Vec::new(),
            validation_report: None,
            fit_model: None,
            fit_measurements: None,
        }
    }
}

impl CalibrationProfilePayload {
    pub fn canonical_digest(&self) -> Result<String, String> {
        let mut canonical = self.clone();
        canonical.payload_digest.clear();
        let bytes = serde_json::to_vec(&canonical)
            .map_err(|error| format!("Failed to serialize calibration payload: {error}"))?;
        Ok(format!("{:x}", Sha256::digest(bytes)))
    }

    /// Validate the independently usable dark/open Capture payload. A
    /// Characterized fit is checked separately so a bad fit can downgrade to
    /// Capture Corrected without discarding the verified capture correction.
    pub fn capture_validation_error(
        &self,
        current_raw_decode_version: i64,
    ) -> Option<&'static str> {
        if self.payload_version != CALIBRATION_PROFILE_PAYLOAD_VERSION {
            return Some("capture_payload_version_unsupported");
        }
        if self.issuer != CalibrationPayloadIssuer::BackendCalibrationSession
            || self
                .calibration_session_id
                .as_deref()
                .is_none_or(str::is_empty)
            || self.payload_digest.trim().is_empty()
        {
            return Some("capture_payload_not_backend_issued");
        }
        if self.canonical_digest().ok().as_deref() != Some(self.payload_digest.as_str()) {
            return Some("capture_payload_digest_mismatch");
        }
        if !self
            .capabilities
            .contains(&CalibrationCapability::CaptureCorrected)
        {
            return Some("capture_capability_missing");
        }
        if self.validation_report.as_ref().map(|report| report.status)
            != Some(CalibrationValidationStatus::Passed)
        {
            return Some("capture_validation_not_passed");
        }
        if self.hardware_fingerprint.trim().is_empty() {
            return Some("capture_hardware_fingerprint_missing");
        }
        if self.libraw_version.trim().is_empty() {
            return Some("capture_libraw_version_missing");
        }
        if self.raw_decode_version != Some(current_raw_decode_version) {
            return Some("capture_raw_decode_version_mismatch");
        }
        let Some(parameters) = &self.capture_parameters else {
            return Some("capture_parameters_missing");
        };
        if parameters.correction_algorithm != CAPTURE_CORRECTION_ALGORITHM_VERSION
            || parameters.demosaic_algorithm != CAPTURE_DEMOSAIC_ALGORITHM_VERSION
            || !parameters.epsilon.is_finite()
            || (parameters.epsilon - 1.0e-6).abs() > f32::EPSILON
            || parameters.light_source_id.trim().is_empty()
            || parameters.geometry_fingerprint.trim().is_empty()
        {
            return Some("capture_parameters_invalid");
        }
        let required_reference = |kind| {
            self.reference_frames.iter().any(|reference| {
                reference.kind == kind
                    && !reference.content_digest.trim().is_empty()
                    && !reference.raw_metadata_digest.trim().is_empty()
            })
        };
        if !required_reference(CalibrationReferenceKind::DarkFrame)
            || !required_reference(CalibrationReferenceKind::OpenGate)
        {
            return Some("capture_reference_summary_incomplete");
        }
        let Some(quality) = &self.quality_mask else {
            return Some("capture_quality_mask_missing");
        };
        if quality.total_samples == 0
            || quality.valid_samples == 0
            || quality.valid_samples > quality.total_samples
            || quality.mask_artifact_digest.trim().is_empty()
            || quality
                .bad_pixel_indices
                .iter()
                .any(|index| u64::from(*index) >= quality.total_samples)
        {
            return Some("capture_quality_mask_invalid");
        }
        let Some(mask) = &self.mask_artifact else {
            return Some("capture_quality_mask_artifact_missing");
        };
        if mask.encoding != "invalid_bitset_le_v1"
            || mask.sample_count != quality.total_samples
            || mask.data_base64.trim().is_empty()
        {
            return Some("capture_quality_mask_artifact_invalid");
        }
        let Ok(mask_bytes) = general_purpose::STANDARD.decode(&mask.data_base64) else {
            return Some("capture_quality_mask_artifact_invalid");
        };
        if mask_bytes.len() != quality.total_samples.div_ceil(8) as usize
            || format!("{:x}", Sha256::digest(&mask_bytes)) != quality.mask_artifact_digest
        {
            return Some("capture_quality_mask_digest_mismatch");
        }
        let Some(range) = &self.valid_range else {
            return Some("capture_valid_range_missing");
        };
        if range
            .minimum_transmission
            .iter()
            .zip(range.maximum_transmission)
            .any(|(minimum, maximum)| {
                !minimum.is_finite()
                    || !maximum.is_finite()
                    || *minimum <= 0.0
                    || maximum <= *minimum
            })
        {
            return Some("capture_valid_range_invalid");
        }
        None
    }

    pub fn capture_is_verified(&self, current_raw_decode_version: i64) -> bool {
        self.capture_validation_error(current_raw_decode_version)
            .is_none()
    }

    pub fn fit_validation_error(&self) -> Option<&'static str> {
        let Some(model) = &self.fit_model else {
            return None;
        };
        let Some(measurements) = &self.fit_measurements else {
            return Some("capture_fit_measurements_missing");
        };
        if measurements.validate().is_err()
            || crate::calibration_fit::measurement_digest(measurements)
                .ok()
                .as_deref()
                != Some(model.measurement_digest.as_str())
        {
            return Some("capture_fit_measurements_invalid");
        }
        if model.source_domain
            != crate::calibration_fit::ReferenceDomain::CameraNativeTransmissionRgb
            || model.target_domain != crate::calibration_fit::ReferenceDomain::TransmissionRgb
            || model.pipeline_order != "capture_correction->capture_separation->log10"
            || model.measurement_digest.trim().is_empty()
            || model.matrix.iter().flatten().any(|v| !v.is_finite())
            || model.offset.iter().any(|v| !v.is_finite())
            || model.diagnostics.rank < 3
            || !model.diagnostics.condition_number.is_finite()
            || model.diagnostics.condition_number > 1.0e5
            || model.diagnostics.training_patch_count < 4
            || model.diagnostics.validation_patch_count == 0
            || !model.diagnostics.training_rmse.is_finite()
            || !model.diagnostics.validation_rmse.is_finite()
            || model.diagnostics.validation_rmse > 0.08
            || model
                .diagnostics
                .channel_rmse
                .iter()
                .any(|v| !v.is_finite())
            || !crate::calibration_fit::preserves_positive_unit_transmission(model)
        {
            return Some("capture_fit_model_invalid");
        }
        None
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CalibrationConfigProfile {
    pub profile_id: String,
    pub schema_version: u32,
    pub name: String,
    pub created_at: i64,
    pub updated_at: i64,
    #[serde(default)]
    pub camera: String,
    #[serde(default)]
    pub light_source: String,
    #[serde(default)]
    pub lens: String,
    #[serde(default)]
    pub calibration_level: CalibrationLevel,
    #[serde(default)]
    pub notes: String,
    #[serde(default)]
    pub references: Vec<CalibrationReference>,
    #[serde(default)]
    pub payload: CalibrationProfilePayload,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CalibrationProfileAvailability {
    Available,
    NeedsAttention,
    Unsupported,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CalibrationProfileView {
    pub profile: CalibrationConfigProfile,
    pub availability: CalibrationProfileAvailability,
    #[serde(default)]
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RollCalibrationFormat {
    Film135,
    Film120,
    Loose,
    Other,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RollFrameStatus {
    Set,
    NotSet,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RollBaseStatus {
    Sampled,
    Estimated,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RollDmaxStatus {
    FullExposure,
    FilmProfile,
    Unknown,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RollCalibrationMode {
    Configured,
    SmartAuto,
    Legacy,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RollToneStatus {
    Preserve,
    FullTone,
    Mixed,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct RollCalibrationStatus {
    pub roll_id: String,
    pub format: RollCalibrationFormat,
    pub requested_profile_id: Option<String>,
    pub resolved_profile_id: Option<String>,
    pub profile_name: Option<String>,
    pub fallback_to_smart_auto: bool,
    pub frame: RollFrameStatus,
    pub base: RollBaseStatus,
    pub dmax: RollDmaxStatus,
    pub calibration: RollCalibrationMode,
    pub tone: RollToneStatus,
    #[serde(default)]
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ProcessingContract {
    /// Exact v1.0.2 compatibility path: linear-sRGB transport, gamut
    /// compression, u16 proxy, and the historical density matrix.
    LegacyV1,
    /// v1.1 display estimate in linear ProPhoto RGB. This path deliberately
    /// does not claim Status M or measured density calibration.
    SmartAutoProPhotoV11,
    /// v1.1 ProPhoto estimate with a roll-level film-base reference.
    RollBaseProPhotoV11,
    /// v1.1 ProPhoto estimate with roll-level film-base and full-exposure
    /// references. These anchors define the fixed roll density coordinate and
    /// display mapping; frame content never changes the endpoint mapping.
    RollAnchoredProPhotoV11,
    /// Capture-domain dark/open correction followed by fixed demosaic and an
    /// identity transform to relative transmission. This is not measured
    /// density and does not imply Status M validation.
    #[serde(alias = "measured_v11")]
    CaptureCorrectedV11,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum PipelineStageStatus {
    Used,
    Default,
    Unavailable,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct PipelineStageRecord {
    pub stage: String,
    pub input_domain: DataDomain,
    pub output_domain: DataDomain,
    pub status: PipelineStageStatus,
    pub detail: String,
}

/// Working primaries the decoded pixels are expressed in. The input class may
/// choose this value; it never chooses the density maths that consumes it.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum InputPrimaries {
    Srgb,
    DisplayP3,
    AdobeRgb1998,
    Rec2020,
    ProPhotoRgb,
    Aces2065,
    AcesCg,
    /// Three-channel camera data that has not been mapped to a known space.
    CameraNative,
    /// Scanner RGB described by the device identification or a bound Profile.
    ScannerDevice,
    Unknown,
}

/// Encoding curve of the decoded samples, before they are linearised.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum InputTransferCurve {
    Linear,
    Srgb,
    Gamma18,
    Gamma20,
    Gamma22,
    /// Curve recorded by the scanner container or Input Profile.
    ScannerDevice,
    /// Raw sensor samples; the RAW decoder owns the transfer function.
    CameraRaw,
    Unknown,
}

/// Whether the samples are proportional to film transmission or already
/// rendered for display by the capture device.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum InputReference {
    LinearTransmission,
    DisplayReferred,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum InputDomainSource {
    EmbeddedIcc,
    ScannerInputProfile,
    ScannerContainerRecord,
    RawMetadata,
    DeviceIdentification,
    /// No declaration was available; the file was read as sRGB.
    FallbackSrgb,
    /// No decoded input-domain record is available yet.
    #[serde(other)]
    Unknown,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum InputDomainConfidence {
    /// The file states the domain in a form we can act on (ICC, container record).
    Verified,
    /// The domain follows from documented device behaviour rather than the file.
    Declared,
    /// The domain had to be assumed.
    Estimated,
}

/// Explicit, per-frame record of the input domain. Every input class resolves
/// one of these before the shared density stage, so a suffix, an import mode or
/// a wrong provenance guess can only change this record and the conversion that
/// produced it - never the density maths, neutralisation or display mapping.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct InputDomainRecord {
    pub primaries: InputPrimaries,
    pub transfer: InputTransferCurve,
    pub reference: InputReference,
    /// Black/white normalisation contract the samples were decoded with.
    pub normalization: String,
    pub source: InputDomainSource,
    pub confidence: InputDomainConfidence,
    /// True when the domain had to be assumed rather than read from the file.
    pub estimated: bool,
    #[serde(default)]
    pub detail: String,
}

impl Default for InputDomainRecord {
    fn default() -> Self {
        // Priority 5 of the input-domain order: fall back to sRGB and say so.
        Self {
            primaries: InputPrimaries::Srgb,
            transfer: InputTransferCurve::Srgb,
            reference: InputReference::DisplayReferred,
            normalization: "full_range_unit".to_string(),
            source: InputDomainSource::FallbackSrgb,
            confidence: InputDomainConfidence::Estimated,
            estimated: true,
            detail: String::new(),
        }
    }
}

impl InputDomainRecord {
    pub fn label(&self) -> String {
        format!(
            "{:?}/{:?}/{:?}/{:?}",
            self.primaries, self.transfer, self.reference, self.source
        )
    }

    pub fn is_estimated(&self) -> bool {
        self.estimated || self.confidence == InputDomainConfidence::Estimated
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct PipelineProcessingReport {
    #[serde(default)]
    pub stages: Vec<PipelineStageRecord>,
    #[serde(default)]
    pub fallback_reasons: Vec<String>,
    #[serde(default)]
    pub base_source: String,
    #[serde(default)]
    pub base_confidence: String,
    #[serde(default)]
    pub excluded_open_light_pixels: usize,
    #[serde(default)]
    pub excluded_saturated_pixels: usize,
    #[serde(default)]
    pub excluded_invalid_pixels: usize,
    #[serde(default)]
    pub tone_mapping_mode: String,
    #[serde(default)]
    pub uses_physical_anchors: bool,
    #[serde(default)]
    pub analysis_data_domain: String,
    #[serde(default)]
    pub render_route: String,
    #[serde(default)]
    pub fallback_reason: String,
    /// Input-domain resolution for this frame's pixels. Persisted with the
    /// frame and surfaced in the technical report.
    #[serde(default)]
    pub input_domain: InputDomainRecord,
    /// Version of the display-window rules this frame's endpoints were derived
    /// with. A frame analysed by an older release holds a window that was built
    /// with the retired rules (per-channel content offsets), so its endpoints
    /// have to be derived once more instead of rendering the old cast.
    /// Zero means "older than any recorded rule", which is what a frame
    /// persisted before this field existed deserializes to.
    #[serde(default)]
    pub analysis_window_rule: u32,
    /// Fingerprint of the analysis geometry used for this frame's base and
    /// display-window measurements. An empty value marks a record written
    /// before geometry tracking existed, so the next analysis re-measures it.
    #[serde(default)]
    pub analysis_geometry_fingerprint: String,
    /// Version of the analysis-geometry coverage this record was measured
    /// with. Records written before Capture Corrected and complete Rolls were
    /// included deserialize to zero and are re-measured once.
    #[serde(default)]
    pub analysis_geometry_rule: u32,
    /// Row-major camera RGB -> linear sRGB matrix of this frame's working
    /// buffer. `Some` means the density stage ran in camera-native RGB (a
    /// LibRaw camera RAW), so the normalized positive is mapped to display
    /// with this matrix. `None` is the ProPhoto estimate every other input
    /// uses, and what a frame persisted before this field existed reads as.
    #[serde(default)]
    pub camera_to_display: Option<[f32; 9]>,
    /// Row-major source-native linear RGB -> linear sRGB matrix when the
    /// frame's density stage ran in `WorkingBasis::SourceNative` (includes
    /// Identity for sRGB). `None` for CameraNative (which uses
    /// `camera_to_display`) and legacy ProPhoto records.
    #[serde(default)]
    pub working_to_display: Option<[f32; 9]>,
    /// Row-major optical-density lower-triangular dye unmixing matrix
    /// `C = [1, 0, 0, k_gr, 1, 0, k_br, 0, 1]`.
    /// `None` on all healthy negatives, CameraNative RAWs, B&W, and positive
    /// frames.
    #[serde(default)]
    pub negative_unmix_matrix: Option<[f32; 9]>,
    /// Per-channel midtone H-D power exponent `[g_r, g_g, g_b]` applied to
    /// normalized `[0, 1]` density ONLY when `negative_unmix_matrix` is active
    /// on an abnormal `SourceNative` color negative. `None` on all healthy
    /// negatives, CameraNative RAWs, B&W, and positive frames.
    #[serde(default)]
    pub negative_unmix_gamma: Option<[f32; 3]>,
}

impl PipelineProcessingReport {
    pub fn smart_auto() -> Self {
        Self {
            stages: vec![PipelineStageRecord {
                stage: "raw_decode".to_string(),
                input_domain: DataDomain::RawMosaic,
                output_domain: DataDomain::ProPhotoEstimate,
                status: PipelineStageStatus::Used,
                detail: "libraw_dcraw_process_camera_wb_to_prophoto_estimate".to_string(),
            }],
            fallback_reasons: Vec::new(),
            base_source: "unresolved".to_string(),
            base_confidence: "low".to_string(),
            excluded_open_light_pixels: 0,
            excluded_saturated_pixels: 0,
            excluded_invalid_pixels: 0,
            tone_mapping_mode: "preserve_tone".to_string(),
            uses_physical_anchors: false,
            analysis_data_domain: "linear_prophoto_estimate".to_string(),
            render_route: "FilmAreaSmartAuto".to_string(),
            fallback_reason: String::new(),
            input_domain: InputDomainRecord::default(),
            analysis_window_rule: DENSITY_WINDOW_RULE_VERSION,
            analysis_geometry_fingerprint: String::new(),
            analysis_geometry_rule: 0,
            camera_to_display: None,
            working_to_display: None,
            negative_unmix_matrix: None,
            negative_unmix_gamma: None,
        }
    }

    pub fn capture_corrected(flat_used: bool) -> Self {
        Self {
            stages: vec![
                PipelineStageRecord {
                    stage: "raw_unpack".to_string(),
                    input_domain: DataDomain::RawMosaic,
                    output_domain: DataDomain::RawMosaic,
                    status: PipelineStageStatus::Used,
                    detail: "libraw_unpack_without_dcraw_process".to_string(),
                },
                PipelineStageRecord {
                    stage: "capture_correction".to_string(),
                    input_domain: DataDomain::RawMosaic,
                    output_domain: DataDomain::CorrectedCfa,
                    status: PipelineStageStatus::Used,
                    detail: CAPTURE_CORRECTION_ALGORITHM_VERSION.to_string(),
                },
                PipelineStageRecord {
                    stage: "fixed_demosaic".to_string(),
                    input_domain: DataDomain::CorrectedCfa,
                    output_domain: DataDomain::CameraNativeTransmissionRgb,
                    status: PipelineStageStatus::Used,
                    detail: CAPTURE_DEMOSAIC_ALGORITHM_VERSION.to_string(),
                },
                PipelineStageRecord {
                    stage: "capture_separation".to_string(),
                    input_domain: DataDomain::CameraNativeTransmissionRgb,
                    output_domain: DataDomain::RelativeTransmissionRgb,
                    status: PipelineStageStatus::Default,
                    detail: "identity_relative_transmission_no_density_claim".to_string(),
                },
                PipelineStageRecord {
                    stage: "flat_field".to_string(),
                    input_domain: DataDomain::CorrectedCfa,
                    output_domain: DataDomain::CorrectedCfa,
                    status: if flat_used {
                        PipelineStageStatus::Default
                    } else {
                        PipelineStageStatus::Unavailable
                    },
                    detail: if flat_used {
                        "stored_not_applied_pending_independent_definition".to_string()
                    } else {
                        "optional_flat_not_available".to_string()
                    },
                },
            ],
            ..Self::smart_auto()
        }
    }

    pub fn smart_auto_fallback(reason: impl Into<String>) -> Self {
        let mut report = Self::smart_auto();
        report.fallback_reasons.push(reason.into());
        report
    }
}

impl Default for ProcessingContract {
    fn default() -> Self {
        Self::LegacyV1
    }
}

impl ProcessingContract {
    pub fn input_domain(self) -> DataDomain {
        match self {
            Self::LegacyV1 => DataDomain::LegacyLinearSrgb,
            Self::CaptureCorrectedV11 => DataDomain::RelativeTransmissionRgb,
            Self::SmartAutoProPhotoV11
            | Self::RollBaseProPhotoV11
            | Self::RollAnchoredProPhotoV11 => DataDomain::ProPhotoEstimate,
        }
    }

    pub fn backend_label(self) -> &'static str {
        match self {
            Self::LegacyV1 => "LegacyV1",
            Self::CaptureCorrectedV11 => {
                "Capture Corrected / Relative Transmission RGB (experimental)"
            }
            Self::SmartAutoProPhotoV11
            | Self::RollBaseProPhotoV11
            | Self::RollAnchoredProPhotoV11 => "Smart Auto / ProPhoto Estimate",
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum DensityAnchorSource {
    SampledFilmBase,
    SampledFullExposure,
    EstimatedFromContent,
    LegacyEstimate,
    MeasuredProfile,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum DensityAnchorScope {
    Frame,
    Roll,
    Profile,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum DensityAnchorConfidence {
    Estimated,
    UserSampled,
    Verified,
}

/// Channel basis of the Smart Auto working buffer a density was measured in.
/// Densities taken in one basis cannot be subtracted from another.
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum WorkingBasis {
    /// Linear ProPhoto estimate: scans, TIFF, JPEG, DNG, and every camera RAW
    /// analysed before camera RAWs moved to camera-native RGB.
    #[default]
    ProPhotoEstimate,
    /// LibRaw camera RGB with no camera matrix or gamut compression before the
    /// log.
    CameraNative,
    /// Source-native linear primaries for decoded raster scans (sRGB, Display P3,
    /// Adobe RGB, Rec.2020, LinearRaw DNG, scanner FFF, etc.). Avoids the
    /// non-commutative ProPhoto log-domain sandwich; `working_to_display`
    /// carries the source -> linear sRGB matrix (Identity for sRGB).
    SourceNative,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct DensityAnchorProvenance {
    pub input_domain: DataDomain,
    #[serde(default)]
    pub calibration_profile_id: Option<String>,
    #[serde(default)]
    pub calibration_payload_digest: Option<String>,
    #[serde(default)]
    pub raw_decode_version: Option<i64>,
    pub algorithm_version: String,
    #[serde(default)]
    pub legacy: bool,
    /// Basis of the Smart Auto working buffer the anchor was sampled from.
    /// Anchors persisted before the field existed were all sampled from a
    /// ProPhoto estimate, which is what the default records.
    #[serde(default)]
    pub working_basis: WorkingBasis,
}

impl Default for DensityAnchorProvenance {
    fn default() -> Self {
        Self {
            input_domain: DataDomain::ProPhotoEstimate,
            calibration_profile_id: None,
            calibration_payload_digest: None,
            raw_decode_version: None,
            algorithm_version: "legacy_unknown".to_string(),
            legacy: true,
            working_basis: WorkingBasis::ProPhotoEstimate,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct DensityAnchor {
    /// Raw channel density before film-base subtraction.
    pub density: [f32; 3],
    pub source: DensityAnchorSource,
    pub scope: DensityAnchorScope,
    pub confidence: DensityAnchorConfidence,
    #[serde(default)]
    pub reference_id: Option<String>,
    /// Missing provenance in legacy JSON deserializes to an explicitly
    /// unverified ProPhoto Estimate record. It is retained for history but can
    /// never be promoted by deserialization.
    #[serde(default)]
    pub provenance: DensityAnchorProvenance,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct DensityAnchors {
    #[serde(default)]
    pub d_min_base: Option<DensityAnchor>,
    #[serde(default)]
    pub d_max_full_exposure: Option<DensityAnchor>,
    /// Replaced or domain-incompatible records retained for provenance and
    /// audit. Resolution never promotes these back into active endpoints.
    #[serde(default)]
    pub retained_records: Vec<DensityAnchor>,
    /// Fraction of the `base -> fully exposed leader` span that this Roll's own
    /// photographs actually reach. A leader is the film's maximum density and
    /// always sits above the scene highlights, so the display white point has
    /// to be placed from content rather than from the leader alone. One value
    /// per Roll keeps every frame on the same fixed mapping.
    #[serde(default)]
    pub highlight_fraction: Option<f32>,
    /// The Roll's own frames the film base and the fully exposed leader were
    /// sampled from.
    ///
    /// They are calibration objects rather than photographs. The frame that
    /// carries the leader is the film at its maximum density, so letting it
    /// take part in the Roll's white point puts that white point back onto the
    /// leader and under-exposes every other frame; letting it develop would
    /// invent a photograph that the user never took.
    #[serde(default)]
    pub sampled_frame_paths: Vec<String>,
    /// Stable ids of the calibrated frames. Virtual subframes share one source
    /// path, so the id is the identity that isolates one sampled sibling from
    /// every other frame in the same file. Older databases leave this empty
    /// and fall back to `sampled_frame_paths`.
    #[serde(default)]
    pub sampled_frame_ids: Vec<String>,
}

impl DensityAnchors {
    pub fn has_base(&self) -> bool {
        self.d_min_base.is_some()
    }

    pub fn has_roll_base(&self) -> bool {
        self.d_min_base
            .as_ref()
            .is_some_and(|anchor| anchor.scope == DensityAnchorScope::Roll)
    }

    pub fn has_roll_full_exposure(&self) -> bool {
        self.d_max_full_exposure
            .as_ref()
            .is_some_and(|anchor| anchor.scope == DensityAnchorScope::Roll)
    }

    pub fn is_fully_anchored(&self) -> bool {
        self.has_roll_base() && self.has_roll_full_exposure()
    }

    /// True when `path` is one of the frames this Roll was calibrated from.
    pub fn is_sampled_frame(&self, path: &str) -> bool {
        let target = normalize_frame_path(path);
        self.sampled_frame_paths
            .iter()
            .any(|sampled| normalize_frame_path(sampled) == target)
    }

    /// True when this exact frame was sampled. When frame ids are recorded they
    /// are authoritative; only legacy anchor records fall back to paths.
    pub fn is_sampled_frame_id(&self, frame_id: &str, path: &str) -> bool {
        if !self.sampled_frame_ids.is_empty() {
            return self
                .sampled_frame_ids
                .iter()
                .any(|sampled| sampled == frame_id);
        }
        self.is_sampled_frame(path)
    }

    pub fn prophoto_contract(&self) -> ProcessingContract {
        if self.is_fully_anchored() {
            ProcessingContract::RollAnchoredProPhotoV11
        } else if self.has_roll_base() {
            ProcessingContract::RollBaseProPhotoV11
        } else {
            ProcessingContract::SmartAutoProPhotoV11
        }
    }
}

/// Frame paths arrive from the file system, the workspace database and the
/// front end, so they are compared with one separator and one case.
pub(crate) fn normalize_frame_path(path: &str) -> String {
    path.replace('\\', "/").to_lowercase()
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ContentRangeScope {
    FilmArea,
    FullFrame,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ContentRange {
    pub low: [f32; 3],
    pub high: [f32; 3],
    pub source_scope: ContentRangeScope,
    /// A stable algorithm identifier, not a user-facing label.
    pub percentile_method: String,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RenderMode {
    PreserveTone,
    FullTone,
    /// Fixed roll-level mapping derived only from valid D-min/D-max anchors.
    RollAnchored,
}

impl Default for RenderMode {
    fn default() -> Self {
        Self::PreserveTone
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct RenderMapping {
    pub mode: RenderMode,
    pub density_low: [f32; 3],
    pub density_high: [f32; 3],
    pub exposure: f32,
    pub gamma: f32,
    pub channel_offsets: [f32; 3],
}

impl Default for RenderMapping {
    fn default() -> Self {
        Self {
            mode: RenderMode::PreserveTone,
            density_low: [0.1; 3],
            density_high: [2.0; 3],
            exposure: 0.0,
            gamma: 1.0,
            channel_offsets: [0.0; 3],
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct PipelineState {
    #[serde(default)]
    pub contract: ProcessingContract,
    #[serde(default)]
    pub density_anchors: DensityAnchors,
    #[serde(default)]
    pub content_range: Option<ContentRange>,
    #[serde(default)]
    pub render_mapping: RenderMapping,
    #[serde(default)]
    pub processing_report: PipelineProcessingReport,
}

impl Default for PipelineState {
    fn default() -> Self {
        Self {
            contract: ProcessingContract::LegacyV1,
            density_anchors: DensityAnchors::default(),
            content_range: None,
            render_mapping: RenderMapping::default(),
            processing_report: PipelineProcessingReport::default(),
        }
    }
}

impl PipelineState {
    pub fn smart_auto() -> Self {
        Self {
            contract: ProcessingContract::SmartAutoProPhotoV11,
            processing_report: PipelineProcessingReport::smart_auto(),
            ..Self::default()
        }
    }

    pub fn from_roll_anchors(anchors: DensityAnchors) -> Self {
        let mut report = PipelineProcessingReport::smart_auto();
        let prophoto_estimate = anchors
            .d_min_base
            .as_ref()
            .is_some_and(|anchor| anchor.provenance.input_domain == DataDomain::ProPhotoEstimate);
        report.base_source = if anchors.has_roll_base() {
            if prophoto_estimate {
                "roll_anchor_prophoto_estimate".to_string()
            } else {
                "roll_anchor_relative_transmission".to_string()
            }
        } else {
            "unresolved".to_string()
        };
        report.base_confidence = if anchors.has_roll_base() {
            if prophoto_estimate {
                "estimated".to_string()
            } else {
                "user_sampled".to_string()
            }
        } else {
            "low".to_string()
        };
        report.uses_physical_anchors = anchors.has_roll_base() && !prophoto_estimate;
        Self {
            contract: anchors.prophoto_contract(),
            density_anchors: anchors,
            processing_report: report,
            ..Self::default()
        }
    }

    pub fn capture_corrected(anchors: DensityAnchors, flat_used: bool) -> Self {
        Self {
            contract: ProcessingContract::CaptureCorrectedV11,
            density_anchors: anchors,
            processing_report: PipelineProcessingReport::capture_corrected(flat_used),
            ..Self::default()
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub enum FilmMode {
    Color,
    BW,
}

/// Physical polarity of the photographed film. A negative must be inverted by
/// the density stage; a slide/reversal frame is displayed directly and never
/// receives the orange-mask inversion.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum FilmPolarity {
    #[default]
    Negative,
    Positive,
}

/// Input domain expected by a LUT file. Display sRGB is the v1.3 default;
/// Cineon Log is encoded from display sRGB immediately before the lookup.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum LutDomain {
    #[default]
    DisplaySrgb,
    CineonLog,
}

impl FilmPolarity {
    pub fn is_positive(self) -> bool {
        self == Self::Positive
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Negative => "negative",
            Self::Positive => "positive",
        }
    }
}

impl std::str::FromStr for FilmPolarity {
    type Err = ();

    fn from_str(value: &str) -> Result<Self, Self::Err> {
        match value.trim().to_ascii_lowercase().as_str() {
            "negative" => Ok(Self::Negative),
            "positive" => Ok(Self::Positive),
            _ => Err(()),
        }
    }
}

/// A normalized region inside a source scan. Phase 1 persists the shape so the
/// virtual-subframe engine can start using it without a second schema change.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
pub struct SourceRegion {
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
    #[serde(default)]
    pub angle_degrees: f32,
    #[serde(default)]
    pub parent_frame_id: Option<String>,
    #[serde(default)]
    pub frame_index: Option<u32>,
}

impl Default for FilmMode {
    fn default() -> Self {
        FilmMode::Color
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
pub struct DensityParams {
    pub d_min: [f32; 3],
    pub d_max: [f32; 3],
    /// Manual Master D-Min/D-Max trim from the Develop panel. The value is a
    /// scalar shift applied to the endpoints the active route derived, so a
    /// frame can be adjusted without rewriting the Roll's density anchors.
    #[serde(default)]
    pub d_min_offset: f32,
    #[serde(default)]
    pub d_max_offset: f32,
    pub gamma: f32,
}

impl Default for DensityParams {
    fn default() -> Self {
        Self {
            d_min: [0.1, 0.1, 0.1],
            d_max: [2.0, 2.0, 2.0],
            d_min_offset: 0.0,
            d_max_offset: 0.0,
            gamma: 1.0,
        }
    }
}

impl DensityParams {
    pub fn for_polarity(polarity: FilmPolarity) -> Self {
        let mut density = Self::default();
        density.reset_for_polarity(polarity);
        density
    }

    pub fn reset_for_polarity(&mut self, polarity: FilmPolarity) {
        if polarity.is_positive() {
            self.d_min = [0.0, 0.0, 0.0];
            self.d_max = [3.0, 3.0, 3.0];
        } else {
            self.d_min = [0.1, 0.1, 0.1];
            self.d_max = [2.0, 2.0, 2.0];
        }
        self.d_min_offset = 0.0;
        self.d_max_offset = 0.0;
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct PositivePreprocessParams {
    pub enabled: bool,
    /// Per-channel linear optical black / D-Max flare floor subtracted before
    /// exposure and white balance, bounded to [0.0, 0.035].
    #[serde(default)]
    pub black_floor: [f32; 3],
    /// Conservative linear-light colour-cast neutralisation gain. Geometric
    /// mean is normalised to 1.0 and each channel is bounded to [0.82, 1.22].
    pub wb_gain: [f32; 3],
    /// Single-stage linear exposure calibration in EV stops, bounded to [-0.5, 1.0].
    pub exposure_ev: f32,
    /// D-Max shadow-protection lift strength in [0.0, 1.0].
    pub shadow_lift: f32,
    /// Soft S-shaped highlight shoulder strength in [0.0, 1.0].
    pub highlight_rolloff: f32,
}

impl Default for PositivePreprocessParams {
    fn default() -> Self {
        Self {
            enabled: false,
            black_floor: [0.0; 3],
            wb_gain: [1.0; 3],
            exposure_ev: 0.0,
            shadow_lift: 0.0,
            highlight_rolloff: 0.0,
        }
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
pub struct ExposureParams {
    pub exposure: f32,
    pub exp_r: f32,
    pub exp_g: f32,
    pub exp_b: f32,
}

impl Default for ExposureParams {
    fn default() -> Self {
        Self {
            exposure: 0.0,
            exp_r: 0.0,
            exp_g: 0.0,
            exp_b: 0.0,
        }
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
pub struct ToneParams {
    pub highlights: f32,
    pub shadows: f32,
    #[serde(default)]
    pub contrast: f32,
    #[serde(default)]
    pub saturation: f32,
    #[serde(default)]
    pub temperature: f32,
    #[serde(default)]
    #[serde(alias = "hue")]
    pub tint: f32,
}

impl Default for ToneParams {
    fn default() -> Self {
        Self {
            highlights: 0.0,
            shadows: 0.0,
            contrast: 0.0,
            saturation: 0.0,
            temperature: 0.0,
            tint: 0.0,
        }
    }
}

/// A point curve is stored as its control points in input/output display
/// coordinates. Both endpoints always exist: their output may move, which is how
/// a lifted black point or a pulled-down white point is expressed.
pub fn default_tone_curve() -> Vec<[f32; 2]> {
    vec![[0.0, 0.0], [1.0, 1.0]]
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
pub struct CurveParams {
    #[serde(default = "default_tone_curve")]
    pub curve_rgb: Vec<[f32; 2]>,
    #[serde(default = "default_tone_curve")]
    pub curve_red: Vec<[f32; 2]>,
    #[serde(default = "default_tone_curve")]
    pub curve_green: Vec<[f32; 2]>,
    #[serde(default = "default_tone_curve")]
    pub curve_blue: Vec<[f32; 2]>,
}

impl Default for CurveParams {
    fn default() -> Self {
        Self {
            curve_rgb: default_tone_curve(),
            curve_red: default_tone_curve(),
            curve_green: default_tone_curve(),
            curve_blue: default_tone_curve(),
        }
    }
}

fn default_sharpening_radius() -> f32 {
    1.0
}

fn default_sharpening_detail() -> f32 {
    25.0
}

/// The Develop "Detail" module: sharpening plus the local-contrast trio. Every
/// control is neutral at rest, so a stored frame from an older version renders
/// exactly as it did before this module existed.
#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
pub struct DetailParams {
    #[serde(default)]
    pub sharpening_amount: f32,
    #[serde(default = "default_sharpening_radius")]
    pub sharpening_radius: f32,
    #[serde(default = "default_sharpening_detail")]
    pub sharpening_detail: f32,
    #[serde(default)]
    pub sharpening_masking: f32,
    #[serde(default)]
    pub texture: f32,
    #[serde(default)]
    pub clarity: f32,
    #[serde(default)]
    pub dehaze: f32,
}

impl Default for DetailParams {
    fn default() -> Self {
        Self {
            sharpening_amount: 0.0,
            sharpening_radius: default_sharpening_radius(),
            sharpening_detail: default_sharpening_detail(),
            sharpening_masking: 0.0,
            texture: 0.0,
            clarity: 0.0,
            dehaze: 0.0,
        }
    }
}

impl DetailParams {
    pub fn is_neutral(&self) -> bool {
        self.sharpening_amount <= 0.0
            && self.texture.abs() < 1e-4
            && self.clarity.abs() < 1e-4
            && self.dehaze.abs() < 1e-4
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
pub struct SprocketParams {
    pub sprocket_uv: Option<Vec<f32>>,
    pub sprocket_tolerance: Option<f32>,
    pub sprocket_feather: Option<f32>,
    #[serde(default)]
    pub sprocket_target_color: Option<Vec<f32>>,
    #[serde(default)]
    pub sprocket_target_color_version: Option<u32>,
}

impl Default for SprocketParams {
    fn default() -> Self {
        Self {
            sprocket_uv: None,
            sprocket_tolerance: None,
            sprocket_feather: None,
            sprocket_target_color: None,
            sprocket_target_color_version: None,
        }
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
pub struct LutParams {
    #[serde(default)]
    pub lut_path: Option<String>,
    /// Stable catalog id such as `builtin:cinema-print/kodak-2383-d60`.
    #[serde(default)]
    pub lut_id: Option<String>,
    #[serde(default = "default_lut_opacity")]
    pub lut_opacity: f32,
    #[serde(default)]
    pub lut_domain: LutDomain,
    #[serde(default)]
    pub print_paper_tint: f32,
    #[serde(default)]
    pub print_contrast: f32,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
pub struct RawDecodeParams {
    #[serde(default = "default_working_colorspace")]
    pub working_colorspace: String,
}

fn default_working_colorspace() -> String {
    "linear-srgb".to_string()
}

impl Default for RawDecodeParams {
    fn default() -> Self {
        Self {
            working_colorspace: default_working_colorspace(),
        }
    }
}

fn default_lut_opacity() -> f32 {
    1.0
}

fn default_inversion_enabled() -> bool {
    // Persisted v1.2 edits had no explicit switch and were already rendered as
    // positives. New imports overwrite this to false before the first save.
    true
}

impl Default for LutParams {
    fn default() -> Self {
        Self {
            lut_path: None,
            lut_id: None,
            lut_opacity: 1.0,
            lut_domain: LutDomain::DisplaySrgb,
            print_paper_tint: 0.0,
            print_contrast: 0.0,
        }
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
pub struct TuningParams {
    pub film_mode: FilmMode,
    /// Polarity of this logical frame. It is copied from the Roll on import and
    /// can be overridden per frame without changing the source pixels.
    #[serde(default)]
    pub film_polarity: FilmPolarity,
    /// Explicit non-destructive inversion switch. Positive frames never run the
    /// negative inversion, regardless of this flag.
    #[serde(default = "default_inversion_enabled")]
    pub inversion_enabled: bool,
    /// Normalized crop into the shared source scan. Multiple virtual frames may
    /// point at one file while keeping independent edit state.
    #[serde(default)]
    pub source_region: Option<SourceRegion>,
    /// Non-destructive manual dust/scratch repairs in source UV space. The
    /// durable copy lives in `image_states.dust_spots`; keeping it on the
    /// tuning payload lets undo/history and the front-end render together
    /// without a second state channel.
    #[serde(default)]
    pub dust_spots: Vec<DustSpot>,
    #[serde(flatten)]
    pub density: DensityParams,
    #[serde(default)]
    pub positive_preprocess: PositivePreprocessParams,
    #[serde(flatten)]
    pub exposure: ExposureParams,
    #[serde(flatten)]
    pub tone: ToneParams,
    #[serde(flatten)]
    pub curve: CurveParams,
    #[serde(flatten)]
    pub detail: DetailParams,
    #[serde(flatten)]
    pub sprocket: SprocketParams,
    #[serde(flatten)]
    pub lut: LutParams,
    #[serde(flatten)]
    pub raw_decode: RawDecodeParams,
}

impl Default for TuningParams {
    fn default() -> Self {
        Self {
            film_mode: FilmMode::Color,
            film_polarity: FilmPolarity::Negative,
            inversion_enabled: default_inversion_enabled(),
            source_region: None,
            dust_spots: Vec::new(),
            density: DensityParams::default(),
            positive_preprocess: PositivePreprocessParams::default(),
            exposure: ExposureParams::default(),
            tone: ToneParams::default(),
            curve: CurveParams::default(),
            detail: DetailParams::default(),
            sprocket: SprocketParams::default(),
            lut: LutParams::default(),
            raw_decode: RawDecodeParams::default(),
        }
    }
}

impl TuningParams {
    pub fn for_polarity(polarity: FilmPolarity) -> Self {
        let mut params = Self::default();
        params.reset_density_for_polarity(polarity);
        params
    }

    /// Switch the physical medium while leaving per-frame source geometry and
    /// dust repairs untouched. The new medium must not inherit the old
    /// medium's density window.
    pub fn reset_density_for_polarity(&mut self, polarity: FilmPolarity) {
        self.film_polarity = polarity;
        self.density.reset_for_polarity(polarity);
        self.positive_preprocess = PositivePreprocessParams::default();
        self.inversion_enabled = false;
    }
}

/// True when a frame carries the display endpoints a negative is rendered with.
///
/// A film base alone is not a developed frame: Batch Apply installs one so the
/// next decode can measure it, but the endpoints stay untouched until the user
/// runs Auto Invert (or pastes inversion settings). Legacy migration uses this
/// exact predicate to keep undeveloped negatives undeveloped.
pub fn frame_has_display_endpoints(params: &TuningParams) -> bool {
    const PLACEHOLDER_D_MIN: f32 = 0.1;
    const PLACEHOLDER_D_MAX: f32 = 2.0;
    const TOLERANCE: f32 = 1.0e-4;
    let placeholder_min = params
        .density
        .d_min
        .iter()
        .all(|value| (value - PLACEHOLDER_D_MIN).abs() < TOLERANCE);
    let placeholder_max = params
        .density
        .d_max
        .iter()
        .all(|value| (value - PLACEHOLDER_D_MAX).abs() < TOLERANCE);
    !(placeholder_min && placeholder_max)
}

/// A positive is always display-ready; a negative needs an explicit inversion.
pub fn frame_is_developed(params: &TuningParams) -> bool {
    params.film_polarity.is_positive()
        || (params.inversion_enabled && frame_has_display_endpoints(params))
}

#[cfg(test)]
mod tuning_params_tests {
    use super::{FilmMode, FilmPolarity, PositivePreprocessParams, SourceRegion, TuningParams};

    #[test]
    fn polarity_reset_uses_safe_density_defaults_and_preserves_repairs() {
        let positive = TuningParams::for_polarity(FilmPolarity::Positive);
        assert_eq!(positive.density.d_min, [0.0; 3]);
        assert_eq!(positive.density.d_max, [3.0; 3]);
        assert!(!positive.inversion_enabled);
        assert_eq!(
            positive.positive_preprocess,
            PositivePreprocessParams::default()
        );

        let mut params = TuningParams::default();
        let source = SourceRegion {
            x: 0.1,
            y: 0.2,
            width: 0.7,
            height: 0.6,
            angle_degrees: 0.0,
            parent_frame_id: Some("parent".to_string()),
            frame_index: Some(3),
        };
        params.source_region = Some(source.clone());
        params.dust_spots = vec![serde_json::from_str(
            r#"{"id":"keep-me","kind":"spot","mode":"heal","points":[[0.2,0.3]],"radius":0.01}"#,
        )
        .unwrap()];
        params.film_mode = FilmMode::BW;
        params.inversion_enabled = true;
        params.density.d_min = [0.25, 0.30, 0.35];
        params.density.d_max = [1.7, 1.8, 1.9];
        params.density.d_min_offset = 0.1;
        params.density.d_max_offset = -0.1;

        params.reset_density_for_polarity(FilmPolarity::Positive);
        assert_eq!(params.film_polarity, FilmPolarity::Positive);
        assert_eq!(params.density.d_min, [0.0; 3]);
        assert_eq!(params.density.d_max, [3.0; 3]);
        assert_eq!(params.density.d_min_offset, 0.0);
        assert_eq!(params.density.d_max_offset, 0.0);
        assert!(!params.inversion_enabled);
        assert_eq!(params.film_mode, FilmMode::BW);
        assert_eq!(params.dust_spots.len(), 1);
        assert_eq!(params.source_region, Some(source));

        params.positive_preprocess = PositivePreprocessParams {
            enabled: true,
            black_floor: [0.002, 0.004, 0.012],
            wb_gain: [1.05, 0.98, 0.97],
            exposure_ev: 0.4,
            shadow_lift: 0.3,
            highlight_rolloff: 0.4,
        };
        params.density.d_min = [0.2, 0.3, 0.4];
        params.density.d_max = [2.2, 2.3, 2.4];
        params.reset_density_for_polarity(FilmPolarity::Negative);
        assert_eq!(params.film_polarity, FilmPolarity::Negative);
        assert_eq!(params.density.d_min, [0.1; 3]);
        assert_eq!(params.density.d_max, [2.0; 3]);
        assert!(!params.inversion_enabled);
        assert_eq!(params.dust_spots.len(), 1);
        assert!(params.source_region.is_some());
        assert_eq!(
            params.positive_preprocess,
            PositivePreprocessParams::default()
        );
    }

    #[test]
    fn legacy_tuning_json_defaults_positive_preprocess() {
        let mut legacy = serde_json::to_value(TuningParams::default()).unwrap();
        legacy
            .as_object_mut()
            .unwrap()
            .remove("positive_preprocess");
        let params: TuningParams = serde_json::from_value(legacy).unwrap();
        assert_eq!(
            params.positive_preprocess,
            PositivePreprocessParams::default()
        );
    }

    #[test]
    fn legacy_positive_preprocess_json_defaults_black_floor() {
        let legacy = serde_json::json!({
            "enabled": true,
            "wb_gain": [1.05, 0.98, 0.97],
            "exposure_ev": 0.4,
            "shadow_lift": 0.3,
            "highlight_rolloff": 0.4
        });
        let params: PositivePreprocessParams = serde_json::from_value(legacy).unwrap();
        assert_eq!(params.black_floor, [0.0; 3]);
        assert!(params.enabled);
        assert_eq!(params.wb_gain, [1.05, 0.98, 0.97]);
        assert_eq!(params.exposure_ev, 0.4);
        assert_eq!(params.shadow_lift, 0.3);
        assert_eq!(params.highlight_rolloff, 0.4);
    }

    #[test]
    fn legacy_tuning_json_defaults_new_post_gamma_controls() {
        let mut legacy = serde_json::to_value(TuningParams::default()).unwrap();
        let object = legacy.as_object_mut().unwrap();
        object.remove("contrast");
        object.remove("saturation");
        object.remove("temperature");
        object.remove("tint");

        let params: TuningParams = serde_json::from_value(legacy).unwrap();
        assert_eq!(params.tone.contrast, 0.0);
        assert_eq!(params.tone.saturation, 0.0);
        assert_eq!(params.tone.temperature, 0.0);
        assert_eq!(params.tone.tint, 0.0);
    }

    #[test]
    fn legacy_hue_field_loads_as_tint() {
        let mut legacy = serde_json::to_value(TuningParams::default()).unwrap();
        let object = legacy.as_object_mut().unwrap();
        object.remove("tint");
        object.insert("hue".to_string(), serde_json::json!(0.25));

        let params: TuningParams = serde_json::from_value(legacy).unwrap();
        assert_eq!(params.tone.tint, 0.25);
    }

    #[test]
    fn legacy_tuning_json_defaults_the_curve_and_detail_modules() {
        let mut legacy = serde_json::to_value(TuningParams::default()).unwrap();
        let object = legacy.as_object_mut().unwrap();
        for key in [
            "curve_rgb",
            "curve_red",
            "curve_green",
            "curve_blue",
            "sharpening_amount",
            "sharpening_radius",
            "sharpening_detail",
            "sharpening_masking",
            "texture",
            "clarity",
            "dehaze",
        ] {
            object.remove(key);
        }

        let params: TuningParams = serde_json::from_value(legacy).unwrap();
        assert_eq!(params.curve, crate::app_state::CurveParams::default());
        assert_eq!(params.detail, crate::app_state::DetailParams::default());
        assert!(params.detail.is_neutral());
        assert_eq!(params.curve.curve_rgb, vec![[0.0, 0.0], [1.0, 1.0]]);
    }

    #[test]
    fn develop_curve_and_detail_fields_round_trip_under_their_wire_names() {
        // The frontend writes these exact keys; a rename here would silently
        // drop the user's curve and Detail work on the way to the database.
        let edits = serde_json::json!({
            "curve_rgb": [[0.0, 0.0], [0.5, 0.4], [1.0, 1.0]],
            "curve_red": [[0.0, 0.1], [1.0, 1.0]],
            "curve_green": [[0.0, 0.0], [1.0, 1.0]],
            "curve_blue": [[0.0, 0.0], [1.0, 0.9]],
            "sharpening_amount": 70.0,
            "sharpening_radius": 1.4,
            "sharpening_detail": 30.0,
            "sharpening_masking": 20.0,
            "texture": 12.0,
            "clarity": -8.0,
            "dehaze": 25.0,
        });
        let mut value = serde_json::to_value(TuningParams::default()).unwrap();
        let object = value.as_object_mut().unwrap();
        for (key, field) in edits.as_object().unwrap() {
            object.insert(key.clone(), field.clone());
        }

        let params: TuningParams = serde_json::from_value(value).unwrap();
        assert_eq!(params.curve.curve_rgb.len(), 3);
        assert_eq!(params.curve.curve_red, vec![[0.0, 0.1], [1.0, 1.0]]);
        assert_eq!(params.curve.curve_blue, vec![[0.0, 0.0], [1.0, 0.9]]);
        assert_eq!(params.detail.sharpening_amount, 70.0);
        assert_eq!(params.detail.sharpening_radius, 1.4);
        assert_eq!(params.detail.sharpening_detail, 30.0);
        assert_eq!(params.detail.sharpening_masking, 20.0);
        assert_eq!(params.detail.texture, 12.0);
        assert_eq!(params.detail.clarity, -8.0);
        assert_eq!(params.detail.dehaze, 25.0);
        assert!(!params.detail.is_neutral());

        let serialized = serde_json::to_value(&params).unwrap();
        // f32 storage rounds the decimal control points, so the check is that
        // every field still travels under the key the frontend writes.
        for key in [
            "curve_rgb",
            "curve_red",
            "curve_green",
            "curve_blue",
            "sharpening_amount",
            "sharpening_radius",
            "sharpening_detail",
            "sharpening_masking",
            "texture",
            "clarity",
            "dehaze",
        ] {
            assert!(
                serialized.get(key).is_some(),
                "missing {key} after serialization"
            );
        }
        assert_eq!(serialized["curve_rgb"].as_array().unwrap().len(), 3);
        let blue_endpoint = serialized["curve_blue"][1][1].as_f64().unwrap();
        assert!(
            (blue_endpoint - 0.9).abs() < 1e-6,
            "the blue endpoint must survive the round trip, got {blue_endpoint}"
        );
    }
}

#[cfg(test)]
mod pipeline_processing_report_tests {
    use super::{PipelineProcessingReport, WorkingBasis, DENSITY_WINDOW_RULE_VERSION};

    #[test]
    fn legacy_processing_report_json_defaults_new_transport_fields_to_none() {
        let mut legacy = serde_json::to_value(PipelineProcessingReport::smart_auto()).unwrap();
        let object = legacy.as_object_mut().unwrap();
        assert!(object.remove("working_to_display").is_some());
        assert!(object.remove("negative_unmix_matrix").is_some());
        assert!(object.remove("negative_unmix_gamma").is_some());

        let report: PipelineProcessingReport = serde_json::from_value(legacy).unwrap();
        assert_eq!(report.working_to_display, None);
        assert_eq!(report.negative_unmix_matrix, None);
        assert_eq!(report.negative_unmix_gamma, None);
        assert_eq!(report.analysis_window_rule, DENSITY_WINDOW_RULE_VERSION);
    }

    #[test]
    fn smart_auto_report_initializes_transport_fields_and_uses_rule_version_8() {
        assert_eq!(DENSITY_WINDOW_RULE_VERSION, 8);
        let report = PipelineProcessingReport::smart_auto();
        assert_eq!(report.working_to_display, None);
        assert_eq!(report.negative_unmix_matrix, None);
        assert_eq!(report.negative_unmix_gamma, None);
    }

    #[test]
    fn source_native_working_basis_round_trips_with_snake_case_name() {
        let serialized = serde_json::to_value(WorkingBasis::SourceNative).unwrap();
        assert_eq!(serialized, serde_json::json!("source_native"));
        let restored: WorkingBasis = serde_json::from_value(serialized).unwrap();
        assert_eq!(restored, WorkingBasis::SourceNative);
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct BaseColor {
    pub base_r: u16,
    pub base_g: u16,
    pub base_b: u16,
}

impl Default for BaseColor {
    fn default() -> Self {
        Self {
            base_r: 32768,
            base_g: 32768,
            base_b: 32768,
        }
    }
}

#[derive(Clone)]
pub struct FilmItem {
    pub id: String,
    pub roll_id: String,
    pub file_path: String,
    /// Import-stage preview. Develop rendering must never overwrite it.
    pub embedded_thumbnail_base64: String,
    /// Last rendered positive preview, if this frame has been developed.
    pub rendered_thumbnail_base64: Option<String>,
    pub original_proxy: Option<ImageBuffer<Rgb<u16>, Vec<u16>>>,
    pub proxy_image: Option<ImageBuffer<Rgb<u16>, Vec<u16>>>,
    /// Linear ProPhoto RGB estimate retained as f32 for Smart Auto contracts.
    /// It is not Camera Native Transmission RGB or measured density. LegacyV1
    /// leaves this empty and continues to use the u16 proxy above.
    pub prophoto_estimate_proxy: Option<ImageBuffer<Rgb<f32>, Vec<f32>>>,
    /// Capture-corrected relative transmission, distinct from ProPhoto
    /// Estimate. It is present only while the active contract is
    /// CaptureCorrectedV11.
    pub(crate) relative_transmission_proxy: Option<ImageBuffer<Rgb<f32>, Vec<f32>>>,
    /// Quality state for relative transmission. Invalid samples are never
    /// promoted into density math by epsilon substitution.
    pub(crate) relative_transmission_quality: Option<QualityMask>,
    pub pristine_proxy: Option<ImageBuffer<Rgb<f32>, Vec<f32>>>,
    pub base_color: BaseColor,
    /// Ephemeral result of the last capability resolution. The persisted
    /// `pipeline_state` keeps the user's request and all anchor records.
    pub runtime_pipeline_state: Option<PipelineState>,
    /// Provenance attached to frame anchors computed from the current input.
    pub runtime_density_provenance: Option<DensityAnchorProvenance>,
    /// Resolver cache key. Capability recovery invalidates fallback proxies.
    pub runtime_pipeline_key: Option<String>,
    /// Film base measured on this frame's own pixels. Scanner exposure and
    /// white balance drift from frame to frame, so roll anchors alone leave a
    /// colour cast after mask removal. `None` falls back to the roll anchor.
    pub runtime_frame_base: Option<[f32; 3]>,
    /// Fraction of the roll density span that this frame's brightest scene
    /// content occupies. A fully exposed leader is the film's maximum density,
    /// which sits above the scene highlights, so using the whole span pushes
    /// every photograph towards black.
    pub runtime_frame_highlight: Option<f32>,
    pub pipeline_state: PipelineState,
    pub params: TuningParams,
    pub geom: GeometryState,
    pub is_loose: bool,
    /// Ephemeral membership in the current Library/Develop working session.
    /// Persisted archive records always restore with this set to false.
    pub in_library: bool,
}

impl FilmItem {
    pub fn effective_pipeline_state(&self) -> &PipelineState {
        self.runtime_pipeline_state
            .as_ref()
            .unwrap_or(&self.pipeline_state)
    }

    pub fn preferred_thumbnail(&self) -> &str {
        self.rendered_thumbnail_base64
            .as_deref()
            .filter(|thumbnail| !thumbnail.is_empty())
            .unwrap_or(&self.embedded_thumbnail_base64)
    }

    pub fn thumbnail_kind(&self) -> &'static str {
        if self
            .rendered_thumbnail_base64
            .as_deref()
            .is_some_and(|thumbnail| !thumbnail.is_empty())
        {
            "rendered"
        } else {
            "embedded"
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct GeometryState {
    pub crop_rect: CropRect,
    pub angle: f32,
    #[serde(default)]
    pub perspective_vertical: f32,
    #[serde(default)]
    pub perspective_horizontal: f32,
    #[serde(default)]
    pub perspective_aspect: f32,
    #[serde(default)]
    pub lens_distortion: f32,
    #[serde(default = "default_perspective_scale")]
    pub perspective_scale: f32,
    #[serde(default)]
    pub constrain_crop: bool,
    pub flip_h: bool,
    pub flip_v: bool,
    pub rotate_90_count: i32,
    #[serde(default)]
    pub calibration_points: Option<[[f32; 2]; 4]>,
    #[serde(default)]
    pub calibration_confirmed: bool,
}

impl Default for GeometryState {
    fn default() -> Self {
        GeometryState {
            crop_rect: CropRect::default(),
            angle: 0.0,
            perspective_vertical: 0.0,
            perspective_horizontal: 0.0,
            perspective_aspect: 0.0,
            lens_distortion: 0.0,
            perspective_scale: default_perspective_scale(),
            constrain_crop: false,
            flip_h: false,
            flip_v: false,
            rotate_90_count: 0,
            calibration_points: None,
            calibration_confirmed: false,
        }
    }
}

fn default_perspective_scale() -> f32 {
    1.0
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CropRect {
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
}

impl Default for CropRect {
    fn default() -> Self {
        CropRect {
            x: 0.0,
            y: 0.0,
            width: 1.0,
            height: 1.0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AutoAlignResult {
    pub crop_rect: CropRect,
    pub angle: f32,
}

#[derive(Debug, Clone, Serialize)]
pub struct FilmstripItem {
    pub id: String,
    pub roll_id: String,
    pub file_path: String,
    pub source_region: Option<SourceRegion>,
    pub rotate_90_count: i32,
    pub film_polarity: FilmPolarity,
    pub inversion_enabled: bool,
    /// Preferred thumbnail retained for compatibility with the current UI.
    pub thumbnail_base64: String,
    pub embedded_thumbnail_base64: String,
    pub rendered_thumbnail_base64: Option<String>,
    pub thumbnail_kind: String,
    pub base_analyzed: bool,
    pub state_available: bool,
    pub file_missing: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Roll {
    pub roll_id: String,
    pub date: String,
    pub format: String, // "135" or "120"
    pub film_stock: String,
    pub camera: String,
    /// Free-form note supplied at import time. Same film stock may be shot on
    /// several rolls, so this is the place to tell them apart.
    #[serde(default)]
    pub notes: String,
    pub image_paths: Vec<String>,
    /// Stable logical frame ids in the same order as `image_paths`. Phase 1
    /// keeps a 1:1 source/frame relationship but already uses the final key.
    #[serde(default)]
    pub frame_ids: Vec<String>,
    /// Default polarity inherited by frames imported into this Roll.
    #[serde(default)]
    pub film_polarity: FilmPolarity,
    #[serde(default)]
    pub density_anchors: DensityAnchors,
    /// `None` is the explicit Smart Auto choice. Existing rolls deserialize
    /// to it without being changed by the application's last-used selection.
    #[serde(default)]
    pub calibration_profile_id: Option<String>,
    /// Optional scanner input profile applied to scanner-originated RGB input.
    #[serde(default)]
    pub scanner_profile_id: Option<String>,
}

pub struct EngineState {
    pub items: dashmap::DashMap<String, std::sync::Arc<std::sync::RwLock<FilmItem>>>,
    /// Monotonic per-image edit epochs used to reject stale asynchronous writes.
    pub development_generations:
        dashmap::DashMap<String, std::sync::Arc<std::sync::atomic::AtomicU64>>,
    /// Cooperative cancellation flags for roll-level Auto Invert workers.
    pub roll_batch_cancellations:
        dashmap::DashMap<String, std::sync::Arc<std::sync::atomic::AtomicBool>>,
    pub film_border_cache: dashmap::DashMap<String, crate::film_border::FilmBorderDetection>,
    pub item_order: RwLock<Vec<String>>,
    pub active_id: RwLock<Option<String>>,
    pub rolls: RwLock<Vec<Roll>>,
    /// Serializes roll snapshot mutations across async commands and the import
    /// reconciliation worker without holding the synchronous roll RwLock over I/O.
    pub roll_mutation: tokio::sync::Mutex<()>,
    /// LRU order of images whose high-res proxy data is loaded in memory.
    /// Front = oldest, back = newest. Capacity enforced at MAX_PROXY_CACHE.
    pub proxy_loaded_order: RwLock<VecDeque<String>>,
    /// Clean, un-dusted source proxies used to recompute dust dirty rectangles.
    /// Kept separate from the source texture so removing a repair can always
    /// restore the original pixels.
    pub dust_work_proxies:
        dashmap::DashMap<String, std::sync::Arc<RwLock<Option<DustWorkingProxy>>>>,
    /// One-slot bounded parent decode cache shared by sibling virtual subframes
    /// of the same source file. Only populated when `source_region` is present
    /// and the source cannot use the uncompressed-TIFF ROI streaming fast path.
    pub strip_parent_decode_cache: RwLock<Option<std::sync::Arc<CachedParentDecode>>>,
    /// Non-extreme-aspect strip candidates keyed by frame id. The stored value
    /// carries a thumbnail/path fingerprint so reimports self-invalidate even
    /// if an explicit cache cleanup is missed.
    pub strip_candidate_cache: dashmap::DashMap<String, (u64, bool)>,
}

impl EngineState {
    pub fn new() -> Self {
        EngineState {
            items: dashmap::DashMap::new(),
            development_generations: dashmap::DashMap::new(),
            roll_batch_cancellations: dashmap::DashMap::new(),
            film_border_cache: dashmap::DashMap::new(),
            item_order: RwLock::new(Vec::new()),
            active_id: RwLock::new(None),
            rolls: RwLock::new(Vec::new()),
            roll_mutation: tokio::sync::Mutex::new(()),
            proxy_loaded_order: RwLock::new(VecDeque::new()),
            dust_work_proxies: dashmap::DashMap::new(),
            strip_parent_decode_cache: RwLock::new(None),
            strip_candidate_cache: dashmap::DashMap::new(),
        }
    }
}
