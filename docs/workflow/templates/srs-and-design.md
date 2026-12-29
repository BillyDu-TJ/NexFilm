# <版本与主题名称> SRS 与技术设计稿

- **版本 / 目标基线**：`<base-branch> @ <commit-sha>`
- **流程级别**：`Tier A（完整 4 阶段）` / `Tier B（轻量 2 阶段）`
- **集成分支命名**：`<agent>/<version>-<slug>-integration`
- **状态**：`Draft` / `Approved` / `Implemented` / `Released`

---

## 1. 背景与目标

用 2–5 句话说明要解决的用户问题、验收后应看到的结果。

## 2. 明确的非目标（Non-Goals）

明确列出本次**不做**的事情，防止执行与审计范围蔓延：
- [ ] ...

## 3. 功能需求（SRS）

| 编号 | 需求描述 | 验收标准（可观测/可测试） | 优先级 |
| :--- | :--- | :--- | :--- |
| FR-1 | ... | ... | Must |
| FR-2 | ... | ... | Must |

## 4. 受影响的核心铁律与路径隔离

对照 [core-invariants.md](../../spec/core-invariants.md) 填写：

- **受影响铁律**：`INV-__`, `INV-__`
- **需确认隔离的路径**：
  - [ ] 正常扫片（`ProPhotoEstimate`）
  - [ ] 相机 RAW（`CameraNative`）
  - [ ] 异常扫片（`SourceNative` / `negative_unmix_matrix`）
  - [ ] 正片（`FilmPolarity::Positive`）
  - [ ] 黑白（`FilmMode::BW`）
  - [ ] 硬件校正（`CaptureCorrected`）
  - [ ] 历史兼容（`Legacy`）

## 5. 技术设计

### 5.1 数学域与数据流
说明变换发生在透射率域 / 光学密度域 / 正片输出域哪一域，以及 CPU（`src/`）与 WebGL（`ui/`）如何保持一致。

### 5.2 持久化与兼容性
是否涉及 SQLite schema、序列化字段、`DENSITY_WINDOW_RULE_VERSION` 或旧卷迁移？如何保证旧数据不回退？

### 5.3 UI / 交互 / i18n / 主题
- 可见控件入口（不得仅依赖隐式快捷键）
- 撤销/重置行为
- 中英文文案 key 与 1360px 默认窗口顶栏适配
- 明暗主题对比度

## 6. Test-First 测试契约（实施前必须先写）

| 层级 | 测试项 / 文件 | 覆盖需求 / 铁律 | 修复前是否应失败 |
| :--- | :--- | :--- | :--- |
| 单元/回归（离线） | ... | FR-1 / INV-__ | 是 |
| 契约脚本（离线） | `scripts/verify-*.cjs` | ... | 是 / 否 |
| 色彩视觉矩阵（本地） | `verify-visual-pipeline.cjs --baseline vX.Y.Z` 重点关注样本 | ... | 人工/阈值复核 |
| UI 视觉巡检（本地） | `verify-ui-visual.cjs` | ... | 人工/断言复核 |

> [!NOTE]
> 所有依赖 `test_picture/`、Chrome 或 Python 的测试必须留在本地（Rust 测试加 `#[ignore]`），严禁污染云端 CI。

## 7. 解耦 Phase 拆分（并行 Worktree 规划）

| Phase | 分支名 | 独占修改文件（避免合并冲突） | 依赖 | 交付物 |
| :--- | :--- | :--- | :--- | :--- |
| Phase 1 | `<agent>/<v>-<slug>-phase1` | ... | 无 | ... |
| Phase 2 | `<agent>/<v>-<slug>-phase2` | ... | 无 | ... |
| Phase 3 | `<agent>/<v>-<slug>-phase3` | ... | 无 | ... |

对应可分发 Prompt 见同目录下 `*-prompts.md`。
