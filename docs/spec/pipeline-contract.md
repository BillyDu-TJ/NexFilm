# NexFilm 工程管线与模块契约（v1.3 生效基线）

本文件是当前生效版本（`v1.3.x`）的精简工程契约。用户向的详细色彩科学讲解见 [docs/handbook/zh/03-color-science/](../handbook/zh/03-color-science/)；过往版本的演进草案已归档在 `docs/versions/`。

---

## 1. 三个数学域与处理顺序

CPU 渲染与导出（`src/pipeline.rs` / `src/commands.rs`）和 WebGL 实时着色器（`ui/main.js`）必须严格遵循以下顺序：

1. **透射率域（`log` 之前）**：
   - 输入解码归一化至正向线性信号（负片/正片透射率，或 `CaptureCorrected` 相对透射率）。
   - 严禁在此域放入光学密度域染料去串扰矩阵。
2. **光学密度域（`log` 之后）**：
   - `D_raw = -log10(max(T, epsilon))`
   - `D_net = D_raw - D_base`
   - 若为符合条件的异常 `SourceNative` 彩色负片，执行密度域染料去串扰：`delta' = C * delta`（函数：`apply_density_dye_unmix`，且与 WebGL `fsSource` 同源）。
   - `DENSITY_WINDOW_RULE_VERSION = 8` 用于约束密度窗口分析规则一致性；`auto_invert_roll` 派生新 mapping 时必须同步刷新 `negative_unmix_gamma`。
3. **正片与输出域**：
   - 密度映射（`d_min` / `d_max`、`channel_offsets`、Printer Lights）、正片还原至线性显示域。
   - 彩色负片显示端采用保色高光滚降（camera rolloff）。
   - 内置 23 款 33³ 分组 LUT（四面体插值）：**相纸/印片类 LUT 位于色调曲线之前**，并支持纸基白点与印片反差调节。
   - 色调曲线、美感滑块、锐化/颗粒、OETF、ICC 嵌入与 16-bit 量化导出。

---

## 2. 输入解码与 `WorkingBasis` 路径路由

| 路径 / `WorkingBasis` | 典型输入 | 处理契约 | 隔离要求 |
| :--- | :--- | :--- | :--- |
| `CameraNative` | Nikon NEF、Canon CR2、Sony ARW、Panasonic RW2 等相机 RAW | NormalizedAsShot Camera Native RGB（含 rawler 回退） | 不启用 `SourceNative` 染料去串扰 |
| `ProPhotoEstimate` | 带配置文件的 DNG / 扫描 TIFF / FFF 等 | 线性 ProPhoto 估计工作空间 | 常规彩色负片不触发异常去串扰 |
| `SourceNative` | 无 ICC / 弱橙罩等异常扫描负片（如乐凯异常件） | 保留源基色，仅符合资格的彩色负片启用 `negative_unmix_matrix` 与阻尼 `negative_unmix_gamma` | 与正常扫片、正片、黑白、`CameraNative`、`CaptureCorrected`、`LegacyV1` 严格隔离 |
| `CaptureCorrected` | 已验证 dark/open 的实验性硬件校正路径 | 相对透射率 + 质量掩码校验 | 不启用历史 Status M 与 `negative_unmix_matrix` |
| `LegacyV1` | 历史兼容旧卷 | 保留原有 `Status M` 估算逻辑 | 仅服务历史旧帧，不扩散到新路径 |

---

## 3. 核心业务流契约

### 3.1 导入与反相开关（Decode ≠ Develop）
- 导入阶段仅解码、提取元数据、生成原片缩略图与自动极性初判；**新负片默认 `inversion_enabled = false`**，未反相原片可直出预览、接触印样和导出。
- 触发 **Auto Invert / Auto Invert Roll** 后进入显影态（`inversion_enabled = true`）。
- 旧库迁移依据 `frame_has_display_endpoints` 逐帧判定，绝不把未显影历史负片强行标记为已反相。

### 3.2 正片（反转片）路径
- 导入自动识别明显彩色反转片并标为 `FilmPolarity::Positive`；按卷选择常见正片型号亦会联动。
- 正片跳过负片反相，直接走正向透射密度处理，并提供单张 **预处理** 与 **预处理整卷**（避开黑边、校正曝光与轻微色偏，滑块保持从 0 起调）。

### 3.3 虚拟子帧与非破坏编辑
- **长条自动拆帧**：`src/strip_split.rs` + `ui/strip-workbench.js` 生成共享母长条 `source_path` 的虚拟子帧（主键为独立 UUID `frame_id`），通过 `source_region` 局部高清读取；删除时引用计数归零才回收源文件；导出自动防撞名。
- **手动除尘与去划痕**：`src/dust_removal.rs` 以源帧/子帧未旋转归一化 UV 存储 `dust_spots`（Heal / Clone），预览、缩略图、16-bit 导出和接触印样同步生效。
- **片门自动框选**：`src/film_border.rs` + `tools/film_gate_eval/` 评估；标注导出严禁写入 `test_picture/`。

---

## 4. 模块职责索引

### Rust 后端（`src/`）
| 模块 | 职责 |
| :--- | :--- |
| `app_state.rs` | `EngineState`、`FilmItem`、`PipelineState`、`WorkingBasis`、`FilmPolarity`、`DENSITY_WINDOW_RULE_VERSION` |
| `pipeline.rs` | `FilmPipeline` 核心数学变换与 `apply_density_dye_unmix` |
| `core_math.rs` | 矩阵、密度亮度、去串扰矩阵合法性校验等纯数学函数 |
| `color_science.rs` | 色彩空间转换、ICC/OETF 与显示端高光滚降 |
| `raw_backend.rs` / `rawler_backend.rs` | LibRaw / rawler 双后端 RAW 解码 |
| `polarity_detect.rs` / `positive_preprocess.rs` | 自动正负片极性识别与正片预处理 |
| `strip_split.rs` / `source_region.rs` | 长条自动拆帧与虚拟子帧局部区域解码 |
| `film_border.rs` | 135/120 片门自动框选 |
| `dust_removal.rs` | 非破坏手动除尘/划痕修复 |
| `lut_catalog.rs` | 内置 23 款 33³ 分组 LUT 目录与四面体插值 |
| `batch_settings.rs` | 跨帧设置复制/粘贴（含跨极性防护） |
| `persistence.rs` | SQLite 持久化与版本迁移 |
| `commands.rs` | Tauri IPC 命令编排、代理/缩略图/导出渲染 |

### 前端（`ui/`）
| 模块 | 职责 |
| :--- | :--- |
| `main.js` | 视图状态机、WebGL 着色器与交互主控 |
| `strip-workbench.js` | 长条拆帧工作台 UI 与引导线交互 |
| `develop-interactions.js` | 显影画布缩放/平移/除尘手势队列 |
| `density-math.js` / `tone-curve.js` / `histogram-math.js` / `color-science.js` | 与后端对齐的前端数学与曲线 |
| `settings-copy.js` / `export-settings.js` / `contact-sheet.js` | 批量复制、导出命名模板、接触印样 |
| `i18n.js` | 中英文双语字典（由 `verify-i18n-contract.cjs` 校验） |
