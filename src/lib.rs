pub mod app_state;
pub mod batch_settings;
pub mod calibration_fit;
pub mod capability_resolver;
pub mod color_science;
pub mod commands;
pub mod core_math;
pub(crate) mod dng_opcode;
pub(crate) mod dng_writer;
pub mod dust_removal;
pub mod film_border;
pub mod geometry;
pub mod io_processor;
pub mod lut_catalog;
pub mod persistence;
pub mod pipeline;
pub mod polarity_detect;
pub mod positive_preprocess;
pub(crate) mod raw_backend;
pub(crate) mod rawler_backend;
pub mod scanner_profile;
pub mod source_region;
pub mod strip_split;
pub mod updater;

#[cfg(test)]
mod tests {
    use super::pipeline::FilmPipeline;

    #[test]
    fn test_film_pipeline_basic_run() {
        // 初始化管线
        let pipeline = FilmPipeline::default();

        // 假设的 RGB 线性透射率 T (如提示词中提供的 0.1, 0.2, 0.05)
        let input_linear_rgb = [0.1, 0.2, 0.05];

        // 执行 Step A-C 的线性处理流
        let output_density = pipeline.process_pixel(&input_linear_rgb);

        println!("======================================");
        println!("==   NexFilm Engine Phase 1 Test    ==");
        println!("======================================");
        println!("> Input Linear RGB (T)   : {:?}", input_linear_rgb);
        println!("> Output True Density    : {:?}", output_density);
        println!("======================================");

        // 基础验证，确保矩阵数学运算不产生 NaN
        assert!(!output_density[0].is_nan(), "R density is NaN");
        assert!(!output_density[1].is_nan(), "G density is NaN");
        assert!(!output_density[2].is_nan(), "B density is NaN");
    }
}
