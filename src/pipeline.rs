use crate::core_math::{
    apply_matrix_3x3, density_luma, is_valid_unmix_matrix, status_m_crosstalk_matrix,
};
use nalgebra::{Matrix3, Vector3};

use crate::app_state::{BaseColor, FilmMode, PipelineState, ProcessingContract};

/// Film inversion pipeline. LegacyV1 retains the historical Status M estimate;
/// newer contracts operate in their declared input domain without claiming a
/// physical density calibration that the capture profile has not supplied.
/// 实现了无状态函数式调用，兼容 Rayon 跨线程高并发处理。
pub struct FilmPipeline {
    /// 核心去串扰矩阵 (Status M)
    crosstalk_matrix: Matrix3<f32>,
    /// 透射率 <= 0 时钳制为一个极小的正数 (Epsilon)
    epsilon: f32,
    /// 片基密度 (D_min) 的对数值，用于扣除橙色色罩
    base_density: Vector3<f32>,
    /// 密度域白平衡与曝光偏移补偿
    exposure_offset: Vector3<f32>,
    /// 色彩模式 (Color / B&W)
    mode: FilmMode,
    contract: ProcessingContract,
    /// Optional optical-density dye-unmix matrix for abnormal SourceNative color negatives.
    density_unmix: Option<[f32; 9]>,
}

impl Default for FilmPipeline {
    fn default() -> Self {
        Self::new([65535, 65535, 65535], [0.0, 0.0, 0.0], FilmMode::Color)
    }
}

impl FilmPipeline {
    /// 完整构建 Pipeline
    pub fn new(base_rgb: [u16; 3], exp_offset: [f32; 3], mode: FilmMode) -> Self {
        let epsilon = 1e-6_f32;

        // 解析基础透射率 (T_base)
        let t_r = (base_rgb[0] as f32 / 65535.0).max(epsilon);
        let t_g = (base_rgb[1] as f32 / 65535.0).max(epsilon);
        let t_b = (base_rgb[2] as f32 / 65535.0).max(epsilon);

        let base_density = Vector3::new(-t_r.log10(), -t_g.log10(), -t_b.log10());

        Self {
            crosstalk_matrix: status_m_crosstalk_matrix(),
            epsilon,
            base_density,
            exposure_offset: Vector3::new(exp_offset[0], exp_offset[1], exp_offset[2]),
            mode,
            contract: ProcessingContract::LegacyV1,
            density_unmix: None,
        }
    }

    /// v1.1 non-Legacy path. Smart Auto receives a ProPhoto Estimate while
    /// Capture Corrected receives quality-checked relative transmission. Neither path adds
    /// the historical empirical Status M matrix.
    pub fn new_prophoto(
        base_density: [f32; 3],
        exp_offset: [f32; 3],
        mode: FilmMode,
        contract: ProcessingContract,
    ) -> Self {
        debug_assert!(contract != ProcessingContract::LegacyV1);
        Self {
            crosstalk_matrix: Matrix3::identity(),
            epsilon: 1e-6_f32,
            base_density: Vector3::new(base_density[0], base_density[1], base_density[2]),
            exposure_offset: Vector3::new(exp_offset[0], exp_offset[1], exp_offset[2]),
            mode,
            contract,
            density_unmix: None,
        }
    }

    pub fn from_state(
        state: &PipelineState,
        base_color: &BaseColor,
        exp_offset: [f32; 3],
        mode: FilmMode,
    ) -> Self {
        if state.contract == ProcessingContract::LegacyV1 {
            return Self::new(
                [base_color.base_r, base_color.base_g, base_color.base_b],
                exp_offset,
                mode,
            );
        }
        let base_density = state
            .density_anchors
            .d_min_base
            .as_ref()
            .map(|anchor| anchor.density)
            .unwrap_or_else(|| {
                // A loose or unanchored Smart Auto frame has no physical anchor
                // but does carry a per-frame film-base estimate, and that
                // estimate is its neutral reference. Anything without one keeps
                // the zero reference.
                frame_base_density(state, base_color).unwrap_or([0.0; 3])
            });
        let density_unmix = if state.contract != ProcessingContract::CaptureCorrectedV11
            && mode == FilmMode::Color
            && state.processing_report.camera_to_display.is_none()
        {
            state
                .processing_report
                .negative_unmix_matrix
                .filter(|matrix| is_valid_unmix_matrix(*matrix))
        } else {
            None
        };
        Self::new_prophoto(base_density, exp_offset, mode, state.contract)
            .with_density_unmix(density_unmix)
    }

    pub fn contract(&self) -> ProcessingContract {
        self.contract
    }

    pub fn with_density_unmix(mut self, unmix: Option<[f32; 9]>) -> Self {
        self.density_unmix = unmix;
        self
    }

    /// 第一性原理线性处理管线 - Phase 3 白平衡与曝光偏移
    ///
    /// # Parameters
    /// * `linear_rgb` - 线性透射率数组 [R, G, B]
    ///
    /// 提取出物理染料浓度 (纯净密度图)
    #[inline]
    pub fn compute_true_density(&self, linear_rgb: &[f32; 3]) -> [f32; 3] {
        let t_r = linear_rgb[0].max(self.epsilon);
        let t_g = linear_rgb[1].max(self.epsilon);
        let t_b = linear_rgb[2].max(self.epsilon);

        let d_raw = Vector3::new(-t_r.log10(), -t_g.log10(), -t_b.log10());

        // Match the WebGL shader: base subtraction is allowed to produce
        // negative density and is normalized later by D-min/D-max.
        let delta_d = d_raw - self.base_density;

        match self.mode {
            FilmMode::Color => {
                if self.contract == ProcessingContract::LegacyV1 {
                    let true_density_vec = self.crosstalk_matrix * delta_d;
                    [true_density_vec.x, true_density_vec.y, true_density_vec.z]
                } else {
                    apply_density_dye_unmix([delta_d.x, delta_d.y, delta_d.z], self.density_unmix)
                }
            }
            FilmMode::BW => {
                // Monochrome density is measured in the fixed linear-sRGB
                // capture domain with green-heavy luminance weighting.
                let gray_density = density_luma([delta_d.x, delta_d.y, delta_d.z]);
                [gray_density, gray_density, gray_density]
            }
        }
    }

    /// Consume a relative-transmission sample only when its capture-quality
    /// mask says it is valid. Unlike the compatibility method above, this
    /// entry point never turns zero, negative, NaN, or saturated/masked input
    /// into an apparently valid density using epsilon.
    #[inline]
    pub fn compute_relative_density(
        &self,
        relative_transmission_rgb: &[f32; 3],
        quality_valid: bool,
    ) -> Option<[f32; 3]> {
        if self.contract != ProcessingContract::CaptureCorrectedV11
            || !quality_valid
            || relative_transmission_rgb
                .iter()
                .any(|value| !value.is_finite() || *value <= 0.0)
        {
            return None;
        }
        Some(self.compute_true_density(relative_transmission_rgb))
    }

    /// 应用曝光偏移并防止负密度
    #[inline]
    pub fn apply_exposure(&self, true_density: &[f32; 3]) -> [f32; 3] {
        match self.mode {
            FilmMode::Color => {
                let final_r = true_density[0] + self.exposure_offset.x;
                let final_g = true_density[1] + self.exposure_offset.y;
                let final_b = true_density[2] + self.exposure_offset.z;
                [final_r, final_g, final_b]
            }
            FilmMode::BW => {
                // 黑白模式下旁路偏色设置，仅应用基础曝光补偿（取第一通道偏移量或者忽略偏色）
                let final_gray = true_density[0] + self.exposure_offset.x;
                [final_gray, final_gray, final_gray]
            }
        }
    }

    /// 一步执行完整管线
    #[inline]
    pub fn process_pixel(&self, linear_rgb: &[f32; 3]) -> [f32; 3] {
        let true_density = self.compute_true_density(linear_rgb);
        self.apply_exposure(&true_density)
    }
}

/// Apply the optional optical-density dye-unmix matrix to a density delta.
/// `None` is a bit-exact identity; non-finite matrix products become zero.
#[inline]
pub fn apply_density_dye_unmix(density_delta: [f32; 3], unmix: Option<[f32; 9]>) -> [f32; 3] {
    let Some(matrix) = unmix else {
        return density_delta;
    };
    apply_matrix_3x3(density_delta, matrix).map(|value| if value.is_finite() { value } else { 0.0 })
}

/// Compatibility bridge retained until the Phase 2 caller switches to
/// density-domain unmixing.
#[doc(hidden)]
#[inline]
pub fn apply_negative_unmix(linear_rgb: [f32; 3], unmix: Option<[f32; 9]>) -> [f32; 3] {
    let Some(matrix) = unmix else {
        return linear_rgb;
    };
    apply_matrix_3x3(linear_rgb, matrix).map(|value| {
        if value.is_finite() {
            value.max(1.0e-6)
        } else {
            1.0e-6
        }
    })
}

#[inline]
fn density_from_u16(value: u16) -> f32 {
    -(value as f32 / 65535.0).max(1e-6).log10()
}

/// Per-channel film-base density carried by a persisted `BaseColor` estimate.
pub(crate) fn base_density_from_base_color(base_color: &BaseColor) -> [f32; 3] {
    [
        density_from_u16(base_color.base_r),
        density_from_u16(base_color.base_g),
        density_from_u16(base_color.base_b),
    ]
}

/// The per-frame film-base density this state should subtract, when it has a
/// trusted one. Retired compatibility records keep their own Status M maths.
pub(crate) fn frame_base_density(
    state: &PipelineState,
    base_color: &BaseColor,
) -> Option<[f32; 3]> {
    if state.contract == ProcessingContract::LegacyV1
        || state.density_anchors.d_min_base.is_some()
        || state.processing_report.analysis_data_domain == "legacy_linear_srgb"
        || *base_color == BaseColor::default()
    {
        return None;
    }
    let source = state.processing_report.base_source.as_str();
    if !base_source_is_trusted(source) {
        return None;
    }
    Some(base_density_from_base_color(base_color))
}

/// Recorded when a frame carries a film base that was measured on another
/// frame of the same Roll instead of on its own pixels.
pub(crate) const INHERITED_FILM_BASE_SOURCE: &str = "inherited_film_base";
/// Complete Roll measurement failed on the current Film Area. The frame
/// deliberately renders with the Roll anchor (zero frame-base offset).
pub(crate) const COMPLETE_ROLL_ANCHOR_FALLBACK_SOURCE: &str = "complete_roll_anchor_fallback";
/// A measured-looking candidate that failed the base quality gate. It is kept
/// as a source marker for the technical report, never as a render base.
pub(crate) const INVALID_FILM_BASE_SOURCE: &str = "invalid_film_base";
/// No trusted base exists. The density window keeps each content channel's own
/// low endpoint instead of subtracting an invented neutral reference.
pub(crate) const CONTENT_FALLBACK_SOURCE: &str = "content_fallback";

pub(crate) fn base_source_is_trusted(source: &str) -> bool {
    !matches!(
        source,
        "" | "unresolved"
            | "content_estimate"
            | "compatibility_fallback"
            | "missing_film_base_reference"
            | INHERITED_FILM_BASE_SOURCE
            | CONTENT_FALLBACK_SOURCE
            | INVALID_FILM_BASE_SOURCE
            | COMPLETE_ROLL_ANCHOR_FALLBACK_SOURCE
    )
}

/// True when a persisted base belongs to the frame that stores it.
///
/// The marker has to be read together with the value: a frame that was reset,
/// or written before its analysis finished, can still hold the default
/// half-white colour, which is not a measurement of anything.
pub(crate) fn base_is_frame_measurement(source: &str, base_color: &BaseColor) -> bool {
    if *base_color == BaseColor::default() {
        return false;
    }
    source != INHERITED_FILM_BASE_SOURCE && base_source_is_trusted(source)
}

#[cfg(test)]
mod tests {
    use super::{apply_density_dye_unmix, FilmPipeline};
    use crate::app_state::{
        BaseColor, DensityAnchor, DensityAnchorConfidence, DensityAnchorScope, DensityAnchorSource,
        DensityAnchors, FilmMode, PipelineState, ProcessingContract,
    };
    use crate::raw_backend::{
        correct_cfa_capture, demosaic_bayer_fixed, CaptureConditions, CfaPattern, RawMetadata,
        RawMosaic,
    };

    fn synthetic_raw(value: u16) -> RawMosaic {
        RawMosaic {
            width: 4,
            height: 4,
            samples: vec![value; 16],
            metadata: RawMetadata {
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
                camera_id: "pipeline-test-camera".to_string(),
                decoder_source: crate::raw_backend::DECODER_SOURCE_LIBRAW.to_string(),
                decoder_version: "test".to_string(),
                capture_conditions: CaptureConditions::default(),
            },
        }
    }

    #[test]
    fn capture_samples_produce_relative_transmission_density_and_anchored_state() {
        let sample = synthetic_raw(550);
        let dark = synthetic_raw(100);
        let open = synthetic_raw(1000);
        let corrected = correct_cfa_capture(&sample, Some(&dark), Some(&open), &[]);
        let camera_native = demosaic_bayer_fixed(&corrected.expect("capture correction"))
            .expect("fixed Bayer demosaic");
        let transmission = [
            camera_native.pixels[0],
            camera_native.pixels[1],
            camera_native.pixels[2],
        ];
        assert!(transmission
            .iter()
            .all(|value| (*value - 0.5).abs() < 1.0e-6));

        let anchors = DensityAnchors {
            d_min_base: Some(DensityAnchor {
                density: [0.1; 3],
                source: DensityAnchorSource::SampledFilmBase,
                scope: DensityAnchorScope::Roll,
                confidence: DensityAnchorConfidence::UserSampled,
                reference_id: Some("roll-a:base".to_string()),
                provenance: Default::default(),
            }),
            d_max_full_exposure: Some(DensityAnchor {
                density: [1.2; 3],
                source: DensityAnchorSource::SampledFullExposure,
                scope: DensityAnchorScope::Roll,
                confidence: DensityAnchorConfidence::UserSampled,
                reference_id: Some("roll-a:leader".to_string()),
                provenance: Default::default(),
            }),
            retained_records: Vec::new(),
            highlight_fraction: None,
            sampled_frame_paths: Vec::new(),
            sampled_frame_ids: Vec::new(),
        };
        assert!(anchors.is_fully_anchored());
        let state = PipelineState::capture_corrected(anchors, false);
        let pipeline =
            FilmPipeline::from_state(&state, &BaseColor::default(), [0.0; 3], FilmMode::Color);
        let density = pipeline
            .compute_relative_density(&transmission, camera_native.quality.valid[0])
            .expect("valid relative transmission");
        let expected = -0.5f32.log10() - 0.1;
        assert!(density
            .iter()
            .all(|value| (*value - expected).abs() < 1.0e-6));
    }

    #[test]
    fn monochrome_density_uses_green_heavy_capture_luminance() {
        let pipeline = FilmPipeline::new([u16::MAX; 3], [0.0; 3], FilmMode::BW);
        let density = pipeline.compute_true_density(&[1.0, 0.1, 1.0]);
        assert!((density[0] - 0.7152).abs() < 1e-4);
        assert_eq!(density[0], density[1]);
        assert_eq!(density[1], density[2]);
    }

    #[test]
    fn prophoto_contract_does_not_apply_status_m() {
        let pipeline = FilmPipeline::new_prophoto(
            [0.1, 0.2, 0.3],
            [0.0; 3],
            FilmMode::Color,
            ProcessingContract::SmartAutoProPhotoV11,
        );
        let density = pipeline.compute_true_density(&[0.2, 0.2, 0.2]);
        let expected = -0.2f32.log10();
        assert!((density[0] - (expected - 0.1)).abs() < 1e-6);
        assert!((density[1] - (expected - 0.2)).abs() < 1e-6);
        assert!((density[2] - (expected - 0.3)).abs() < 1e-6);
    }

    #[test]
    fn legacy_contract_retains_the_historical_status_m_result() {
        let pipeline = FilmPipeline::new([u16::MAX; 3], [0.0; 3], FilmMode::Color);
        let input = [0.5f32, 0.25, 0.125];
        let raw_density =
            nalgebra::Vector3::new(-input[0].log10(), -input[1].log10(), -input[2].log10());
        let expected = crate::core_math::status_m_crosstalk_matrix() * raw_density;
        let actual = pipeline.compute_true_density(&input);
        assert!((actual[0] - expected.x).abs() < 1.0e-6);
        assert!((actual[1] - expected.y).abs() < 1.0e-6);
        assert!((actual[2] - expected.z).abs() < 1.0e-6);
    }

    #[test]
    fn state_uses_roll_base_anchor_for_prophoto_density() {
        let mut state = PipelineState::smart_auto();
        state.density_anchors = DensityAnchors {
            d_min_base: Some(crate::app_state::DensityAnchor {
                density: [0.11, 0.22, 0.33],
                source: crate::app_state::DensityAnchorSource::SampledFilmBase,
                scope: crate::app_state::DensityAnchorScope::Roll,
                confidence: crate::app_state::DensityAnchorConfidence::UserSampled,
                reference_id: None,
                provenance: Default::default(),
            }),
            d_max_full_exposure: None,
            retained_records: Vec::new(),
            highlight_fraction: None,
            sampled_frame_paths: Vec::new(),
            sampled_frame_ids: Vec::new(),
        };
        state.contract = ProcessingContract::RollBaseProPhotoV11;
        let pipeline =
            FilmPipeline::from_state(&state, &BaseColor::default(), [0.0; 3], FilmMode::Color);
        let density = pipeline.compute_true_density(&[0.5, 0.5, 0.5]);
        assert!((density[0] - (-0.5f32.log10() - 0.11)).abs() < 1e-6);
    }

    #[test]
    fn smart_auto_frame_estimate_is_the_render_base() {
        // A loose frame has no physical anchor, but the per-frame film-base
        // estimate is its neutral reference: subtracting it per channel is what
        // removes the mask. Aligning on the content instead cancelled
        // scene-wide colour and gave colour-dominant scenes an opposite cast.
        let mut state = PipelineState::smart_auto();
        state.processing_report.base_source = "detected_film_base".to_string();
        let base_color = BaseColor {
            base_r: 10000,
            base_g: 20000,
            base_b: 30000,
        };
        let pipeline = FilmPipeline::from_state(&state, &base_color, [0.0; 3], FilmMode::Color);
        let density = pipeline.compute_true_density(&[0.5, 0.5, 0.5]);
        for (channel, value) in density.iter().enumerate() {
            let expected = -0.5f32.log10()
                - crate::pipeline::base_density_from_base_color(&base_color)[channel];
            assert!((*value - expected).abs() < 1e-6, "{channel}: {density:?}");
        }
        // The estimate still never becomes a persisted physical anchor.
        assert!(state.density_anchors.d_min_base.is_none());

        // Without a trusted estimate the render keeps the zero reference.
        state.processing_report.base_source = "unresolved".to_string();
        let pipeline = FilmPipeline::from_state(&state, &base_color, [0.0; 3], FilmMode::Color);
        let density = pipeline.compute_true_density(&[0.5, 0.5, 0.5]);
        let expected = -0.5f32.log10();
        assert!(density.iter().all(|value| (*value - expected).abs() < 1e-6));
    }

    #[test]
    fn content_estimate_is_not_a_trusted_base_source() {
        // Old records keep their original provenance string, but it is a
        // content-derived candidate rather than a film-base measurement.
        assert!(!crate::pipeline::base_source_is_trusted("content_estimate"));
    }

    #[test]
    fn relative_density_rejects_invalid_input_without_epsilon_repair() {
        let pipeline = FilmPipeline::new_prophoto(
            [0.0; 3],
            [0.0; 3],
            FilmMode::Color,
            ProcessingContract::CaptureCorrectedV11,
        );
        assert_eq!(
            pipeline.compute_relative_density(&[0.5, 0.25, 0.125], true),
            Some([0.30103, 0.60206, 0.90309])
        );
        assert_eq!(
            pipeline.compute_relative_density(&[0.5, 0.0, 0.125], true),
            None
        );
        assert_eq!(
            pipeline.compute_relative_density(&[0.5, 0.25, 0.125], false),
            None
        );
    }

    #[test]
    fn prophoto_estimate_clamps_invalid_transport_without_nan() {
        let pipeline = FilmPipeline::new_prophoto(
            [0.0; 3],
            [0.0; 3],
            FilmMode::Color,
            ProcessingContract::SmartAutoProPhotoV11,
        );
        let density = pipeline.compute_true_density(&[-1.0, 2.0, f32::NAN]);
        assert!(density.iter().all(|value| value.is_finite()));
    }

    #[test]
    fn density_dye_unmix_none_is_bit_identical() {
        for input in [
            [0.0, -0.0, 0.25],
            [f32::NAN, f32::INFINITY, f32::NEG_INFINITY],
            [0.05, 0.4, 0.9],
        ] {
            let output = apply_density_dye_unmix(input, None);
            assert_eq!(output.map(f32::to_bits), input.map(f32::to_bits));
        }
    }

    #[test]
    fn density_dye_unmix_applies_matrix_and_zeroes_non_finite_products() {
        let unmix = [1.0, 0.0, 0.0, 0.16, 1.0, 0.0, 0.22, 0.08, 1.0];
        let output = apply_density_dye_unmix([1.0, -0.5, 0.25], Some(unmix));
        for (actual, expected) in output.into_iter().zip([1.0_f32, -0.34, 0.43]) {
            assert!((actual - expected).abs() < 1e-6, "{output:?}");
        }
        assert_eq!(
            apply_density_dye_unmix([f32::NAN, f32::INFINITY, f32::NEG_INFINITY], Some(unmix)),
            [0.0; 3]
        );
        assert_eq!(apply_density_dye_unmix([0.0; 3], Some(unmix)), [0.0; 3]);
    }

    const DENSITY_UNMIX: [f32; 9] = [1.0, 0.0, 0.0, 0.16, 1.0, 0.0, 0.22, 0.08, 1.0];

    fn state_with_unmix(matrix: Option<[f32; 9]>) -> PipelineState {
        let mut state = PipelineState::smart_auto();
        state.processing_report.negative_unmix_matrix = matrix;
        state
    }

    #[test]
    fn from_state_gates_density_unmix_by_contract_mode_and_camera_display() {
        let input = [0.5_f32, 0.25, 0.125];
        let raw_density = [-input[0].log10(), -input[1].log10(), -input[2].log10()];

        let mut legacy = PipelineState::default();
        legacy.processing_report.negative_unmix_matrix = Some(DENSITY_UNMIX);
        let legacy_base = BaseColor {
            base_r: u16::MAX,
            base_g: u16::MAX,
            base_b: u16::MAX,
        };
        let legacy_pipeline =
            FilmPipeline::from_state(&legacy, &legacy_base, [0.0; 3], FilmMode::Color);
        let legacy_actual = legacy_pipeline.compute_true_density(&input);
        let legacy_expected =
            crate::core_math::status_m_crosstalk_matrix() * nalgebra::Vector3::from(raw_density);
        for (actual, expected) in
            legacy_actual
                .into_iter()
                .zip([legacy_expected.x, legacy_expected.y, legacy_expected.z])
        {
            assert!((actual - expected).abs() < 1e-6);
        }

        let bw_pipeline = FilmPipeline::from_state(
            &state_with_unmix(Some(DENSITY_UNMIX)),
            &BaseColor::default(),
            [0.0; 3],
            FilmMode::BW,
        );
        let bw_actual = bw_pipeline.compute_true_density(&input);
        let gray = crate::core_math::density_luma(raw_density);
        assert_eq!(bw_actual, [gray; 3]);

        let mut capture_corrected = state_with_unmix(Some(DENSITY_UNMIX));
        capture_corrected.contract = ProcessingContract::CaptureCorrectedV11;
        let capture_pipeline = FilmPipeline::from_state(
            &capture_corrected,
            &BaseColor::default(),
            [0.0; 3],
            FilmMode::Color,
        );
        assert!(capture_pipeline
            .compute_true_density(&input)
            .into_iter()
            .zip(raw_density)
            .all(|(actual, expected)| (actual - expected).abs() < 1e-6));

        let mut camera = state_with_unmix(Some(DENSITY_UNMIX));
        camera.processing_report.camera_to_display = Some(crate::core_math::IDENTITY_MATRIX_3X3);
        let camera_pipeline =
            FilmPipeline::from_state(&camera, &BaseColor::default(), [0.0; 3], FilmMode::Color);
        assert!(camera_pipeline
            .compute_true_density(&input)
            .into_iter()
            .zip(raw_density)
            .all(|(actual, expected)| (actual - expected).abs() < 1e-6));

        let invalid = [1.0, 0.0, 0.0, 0.22, 0.78, 0.0, 0.18, 0.12, 0.70];
        let invalid_pipeline = FilmPipeline::from_state(
            &state_with_unmix(Some(invalid)),
            &BaseColor::default(),
            [0.0; 3],
            FilmMode::Color,
        );
        assert!(invalid_pipeline
            .compute_true_density(&input)
            .into_iter()
            .zip(raw_density)
            .all(|(actual, expected)| (actual - expected).abs() < 1e-6));
    }

    #[test]
    fn modern_color_density_unmix_is_linear_and_preserves_zero_delta() {
        let zero_pipeline = FilmPipeline::new_prophoto(
            [0.0; 3],
            [0.0; 3],
            FilmMode::Color,
            ProcessingContract::SmartAutoProPhotoV11,
        )
        .with_density_unmix(Some(DENSITY_UNMIX));
        assert_eq!(
            zero_pipeline.compute_true_density(&[1.0, 1.0, 1.0]),
            [0.0; 3]
        );

        let base = [0.15_f32, 0.35, 0.55];
        let input = [0.6_f32, 0.3, 0.2];
        let pipeline = FilmPipeline::new_prophoto(
            base,
            [0.0; 3],
            FilmMode::Color,
            ProcessingContract::SmartAutoProPhotoV11,
        )
        .with_density_unmix(Some(DENSITY_UNMIX));
        let actual = pipeline.compute_true_density(&input);
        let raw_density = [-input[0].log10(), -input[1].log10(), -input[2].log10()];
        let mapped_raw = crate::core_math::apply_matrix_3x3(raw_density, DENSITY_UNMIX);
        let mapped_base = crate::core_math::apply_matrix_3x3(base, DENSITY_UNMIX);
        for channel in 0..3 {
            let expected = mapped_raw[channel] - mapped_base[channel];
            assert!(
                (actual[channel] - expected).abs() < 1e-6,
                "channel {channel}: actual {actual:?}, expected {expected}"
            );
        }
    }
}
