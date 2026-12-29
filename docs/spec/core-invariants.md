# NexFilm 核心工程铁律与历史回归台账（Core Invariants）

本文件是 NexFilm 的长期不可退化规约（SPEC）。所有新功能设计、BUG 修复和独立审计必须逐条核对以下铁律。

---

## 1. 核心铁律清单

### INV-01：图库多图展示与状态持久化
- **规约**：导入 N 张图片后，图库网格（`#library-grid`）在 Windows 与 macOS 上必须渲染 N 张独立、互不重叠的卡片；重开应用后卷、帧顺序、子帧归属与缩略图必须完整恢复。
- **典型验证**：`scripts/verify-library-grid-layout.cjs`、`scripts/verify-library-management-contract.cjs`、`scripts/verify-ui-visual.cjs`。

### INV-02：反相与介质极性状态不回退
- **规约**：
  - 导入只解码、不隐式自动反相（`inversion_enabled = false`）；只有用户显式执行 Auto Invert / 反相开关后才进入显影态。
  - 一旦负片已反相显影或正片已预处理，在切帧、重启、调滑块、裁切/除尘、批量复制粘贴或导出后，**绝不得静默回退为未反相原片或误反转正片**。
  - **Negative / Positive / B&W** 三态必须严格隔离，并支持 Undo/Redo。
- **典型验证**：`scripts/verify-polarity-contract.cjs`、`ui/polarity-mode.test.js`、`ui/film-stock-polarity.test.js`、`ui/positive-preprocess.test.js`。

### INV-03：预览与导出一致性及全效果传递
- **规约**：WebGL 实时画布、图库缩略图与 CPU 16-bit 导出必须使用同一套持久化管线参数与数学公式。导出、缩略图或接触印样不得丢失除尘修复、几何旋转/裁切、LUT、正片预处理、`negative_unmix_matrix` 与 `negative_unmix_gamma`，也不得出现显著色偏（如画布正常但导出发黄）。
- **典型验证**：`scripts/verify-density-contract.cjs`、`scripts/verify-lut-parity.cjs`、`scripts/verify-webgl-shaders.cjs`、`scripts/verify-visual-pipeline.cjs`（本地真实素材对比矩阵）。

### INV-04：三数学域边界与多路径严格隔离
- **规约**：
  - 严格区分三个数学域：① **透射率域**（`log` 之前：暗场/平场/相机通道分离）、② **光学密度域**（`log` 之后：`D_net = D_raw - D_base` 与密度域染料去串扰 `delta' = C * delta`）、③ **正片与输出域**（高光滚降、四面体 33³ LUT、色调曲线、OETF/ICC）。严禁跨域搬运 3×3 矩阵。
  - 严格隔离各处理路径：`ProPhotoEstimate` 正常扫描、`CameraNative` 相机翻拍、异常 `SourceNative`（仅符合条件者启用去串扰与阻尼中灰 gamma）、`Positive` 正片、`BW` 黑白、`CaptureCorrected` 硬件校正、`LegacyV1` 历史兼容。修复单一路径时绝不得波及其他路径。
- **典型验证**：`src/pipeline.rs` 与 `src/commands.rs` 单元测试、`scripts/verify-density-contract.cjs`、`scripts/verify-visual-pipeline.cjs`（覆盖 11 类真实素材）。

### INV-05：非破坏编辑与可发现交互
- **规约**：
  - 永不覆写源图片文件（长条拆帧采用虚拟子帧 + 可选另存新文件；除尘与几何参数均为非破坏元数据）。
  - 删除共享同一源文件的虚拟子帧时，仅当引用计数归零才允许移入回收站。
  - 所有主要功能必须有清晰可见的 UI 控件入口，禁止仅依赖隐式快捷键；默认桌面窗口（1360×860）下中英文顶栏按钮均不得水平溢出；关键操作支持撤销/重置。
- **典型验证**：`ui/ui-maintenance.test.js`、`scripts/verify-i18n-contract.cjs`、`scripts/verify-strip-split-contract.cjs`、`scripts/verify-ui-visual.cjs`。

### INV-06：隐私保护与 `test_picture/` 绝对只读
- **规约**：`test_picture/` 及其子目录严格只读；任何测试渲染、诊断输出一律写入 `target/` 或本地 gitignored `.visual-baselines/`。严禁将私有测试图、样本文件名或本地用户数据库（`nexfilm_user.db*`、`rolls.json`）提交到 GitHub。
- **典型验证**：`AGENTS.md` 硬约束、`src/commands.rs` 导出路径防护、`.gitignore` 规则。

### INV-07：云端 CI 离线稳定性
- **规约**：`.github/workflows/release.yml` 必须保持 100% 离线、确定性、零外部依赖（不得依赖 `test_picture/`、本地 Chrome 或 Python）。所有读取真实素材的 Rust 测试必须标注 `#[ignore]`，或仅在显式本地命令下触发。
- **典型验证**：`node scripts/verify-all.cjs`（与云端 CI 同源的纯离线门禁）。

---

## 2. 防复发棘轮规则（Bug-to-Invariant Ratchet）

每次修复实质性 BUG 时，必须同时完成两件事，缺一不可：
1. **自动化回归测试**：先补一个在修复前会失败、修复后会通过的测试（离线单测/契约测试优先；涉视觉效果时补充或标注 `verify-visual-pipeline.cjs` 样本断言）。
2. **台账登记**：若该故障属于此前未覆盖的失败模式，在下表追加一行记录（注明版本、现象、根因摘要、对应铁律与防复发测试）。

---

## 3. 历史重大回归台账（v1.1 – v1.3）

| 发现版本 | 故障现象 | 根因摘要 | 对应铁律 | 防复发防线 |
| :--- | :--- | :--- | :--- | :--- |
| v1.1 | 画布正常但导出图片明显发黄 | 导出与画布使用不同解码/色彩空间契约 | INV-03 / INV-04 | `verify-density-contract.cjs`、`verify-visual-pipeline.cjs` |
| v1.2 | 未显影负片/正片在导出与接触印样中被强制反相 | CPU 渲染路径未校验 `inversion_enabled` 与 `film_polarity` | INV-02 | `verify-polarity-contract.cjs`、`ui/polarity-mode.test.js` |
| v1.2.2 | 已调色负片/切帧后偶尔显示回退或参数失配 | 规则版本号与分析窗口/几何指纹未同步刷新 | INV-02 / INV-03 | `DENSITY_WINDOW_RULE_VERSION = 8` 门控与单测 |
| v1.3 | 异常乐凯扫片蓝通道崩塌、红裙过曝溢色、暗部绿裁剪 hack 副作用 | 去串扰误放在对数前透射率域，且全图克隆与硬裁剪破坏正常路径 | INV-04 | `pipeline.rs` 密度域 `apply_density_dye_unmix` + `verify-visual-pipeline.cjs` 异常样本监控 |
| v1.3 | 白平衡吸管在负片点中性灰反而偏色、在正片上失效 | 正负片白平衡解析逆计算未与新密度域/去串扰链路同步 | INV-03 / INV-04 | `src/commands.rs` WB/unmix 回归测试、`ui/positive-preprocess.test.js` |
| v1.3 | macOS 导入多张照片后图库叠在一起只显示 1 张 | 图库网格布局规则跨平台表现异常 | INV-01 | `verify-library-grid-layout.cjs`、`verify-ui-visual.cjs` |
| v1.3 | 默认窗口英文界面顶栏按钮溢出 | 英文按钮文案较长且 1101–1500px 断点未收敛间距/字号 | INV-05 | `ui/ui-maintenance.test.js`、`verify-ui-visual.cjs` |
| v1.3 | 除尘放大时连点误触发重置缩放 | 除尘手势与画布双击缩放事件未互斥 | INV-05 | `ui/dust-gesture-queue.test.js`、`ui/develop-interactions.test.js` |
