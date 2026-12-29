# 项目级安全约束

## `test_picture/` 绝对只读

`test_picture/` 及其所有子目录和文件是本项目唯一保留的真实测试素材，保护级别高于本文件之外的一切清理、同步、构建和调试约定。

- 禁止删除、移动、重命名、覆盖、截断、清空或以任何方式修改其中的文件。
- 禁止对 `test_picture/` 或其父目录执行 `git clean`、递归删除、目录镜像、同步删除或任何可能级联修改它的命令。
- 禁止在临时 worktree、baseline、备份目录或任何其它位置创建指向 `test_picture/` 的 junction、symlink、hardlink 或挂载点。读取素材时必须直接使用只读绝对路径；所有测试输出必须写入 `target/`。
- 禁止把 `test_picture/` 作为工作树清理、构建产物清理、目录同步或“恢复默认状态”的目标。
- 任何写入 `test_picture/` 的操作都必须先获得用户明确许可；没有明确许可时，该目录只能读取。
- 执行任何可能递归遍历目录、清理临时工作树或同步文件的命令前，必须先确认目标路径不包含 `test_picture/`，也不包含指向它的 reparse point。无法确认时停止操作并询问用户。

---

# NexFilm 跨工具工程总纲（AGENTS.md）

本文件是 Codex、Antigravity、Claude Code 等所有 AI 编程工具的**唯一总纲**。更细的角色剧本、模板和发版清理流程位于 [docs/workflow/](docs/workflow/)。

## 1. 必读上下文与文档边界

修改核心逻辑、色彩管线、状态持久化或 UI 之前，必须先核对：

- [docs/spec/core-invariants.md](docs/spec/core-invariants.md)：不可退化的核心工程铁律与历史回归台账（`INV-01` ~ `INV-07`）。
- [docs/spec/pipeline-contract.md](docs/spec/pipeline-contract.md)：当前生效版本的色彩管线与模块契约。
- [docs/workflow/roles.md](docs/workflow/roles.md)：4 角色分工、Worktree 约定、P0–P3 审计标准。

文档保护与上下文降噪规则：

- **默认忽略 `docs/versions/`**：那是已发版本的历史归档，除非用户明确要求考古或核对某版历史背景，否则不要读取其中文件以免污染上下文。
- **严禁破坏 `docs/handbook/` 与 `docs/assets/`**：双语手册路径与官网和 `scripts/verify-handbook-sync.cjs` 强绑定；变更用户功能或手册时保持 `zh/` 与 `en/` 严格对称。
- **保护本地用户数据**：禁止触碰 `nexfilm_user.db`、`nexfilm_user.db-shm`、`nexfilm_user.db-wal`、`rolls.json` 及 `.visual-baselines/`。

## 2. 分级流程与角色预设

用户可在任意 AI 工具中直接点名角色（例如“按架构师角色执行”、“按主工程角色执行”、“按审计员角色执行”），对应剧本见 [docs/workflow/roles.md](docs/workflow/roles.md)。

### Tier A — 完整 4 阶段流程（重大功能、色彩管线变更、跨模块改造）

1. **Architect（需求与架构设计）**：将自然语言需求转为标准化 SRS + 设计方案 + 测试契约 + 按文件所有权解耦的 Phase Prompts，落盘到 `docs/versions/vX.Y/`（模板见 [docs/workflow/templates/](docs/workflow/templates/)）。
2. **Lead Engineer（主工程编排）**：
   - 先落盘**会失败的复现/契约测试**（Test-First）。
   - 为各 Phase 在 `../NegativeConverter-wt/<slug>-phase<n>` 创建独立 git worktree 并行派发子 Agent。
   - 整合至集成分支 `<agent>/<version>-<slug>-integration`，跑通 `node scripts/verify-all.cjs` 及相关的本地视觉/UI 回归脚本。
3. **Independent Auditor（独立审计）**：
   - 依据 SRS、`docs/spec/core-invariants.md`、测试日志与渲染对比矩阵大图做证据驱动审查（模板见 [docs/workflow/templates/audit-report.md](docs/workflow/templates/audit-report.md)）。
   - **仅因 P0–P2 阻塞问题打回**；严禁因 P3 风格或超范围重构阻塞。最多自动修复迭代 2 轮，仍未闭环则上报人工决策。
4. **Human Visual & Interactive Gate（人工验收）**：停留在集成分支并附上视觉矩阵与验收要点，等用户人工确认。

### Tier B — 轻量 2 阶段流程（单模块 BUG 修复、小型 UI 微调）

1. 先补可复现的失败测试（若属新故障类别，同步在 `docs/spec/core-invariants.md` 登记）。
2. 实施最小修复 → 跑通 `node scripts/verify-all.cjs`（涉色彩/解码/导出跑色彩视觉矩阵，涉 `ui/` 跑 UI 巡检）→ 简明 P0–P2 自审 → 停在当前分支待人工确认。

## 3. Git 与分支硬边界

- **未经用户明确确认，严禁合并到 `main`（或版本主发布分支）。**
- **未经用户明确确认，严禁执行 `git push`。**
- 禁止把无关改动混入同一提交；禁止擅自自动提交覆盖用户未确认的工作区改动。
- 并行子任务一律放在仓库外的独立 worktree 目录 `../NegativeConverter-wt/`，不得在仓库内嵌套 worktree。

## 4. 验证门禁与防复发棘轮（Bug-to-Invariant Ratchet）

- **防复发棘轮**：每次修复 BUG 必须同步补齐修复前会失败、修复后通过的自动化回归测试；若是新故障类别，必须在 `docs/spec/core-invariants.md` 追加条目或回归台账记录。
- **本地验证命令**：
  - 离线 CI 同源门禁（必跑）：`node scripts/verify-all.cjs`
  - 色彩视觉对比矩阵（涉色彩/解码/导出/正负片极性时必跑）：`node scripts/verify-visual-pipeline.cjs --baseline v1.3.0`
  - UI 视觉与布局巡检（涉 `ui/` 时必跑）：`node scripts/verify-ui-visual.cjs`
- **云端 CI 零污染红线**：严禁修改 `.github/workflows/release.yml` 引入对 `test_picture/`、本地 Chrome 或 Python 的依赖；所有读取 `test_picture/` 的 Rust 测试必须标记 `#[ignore]`，确保云端 `cargo test --locked --lib` 纯离线稳定通过。
- **隐私红线**：`/.visual-baselines/` 仅存本地（已 gitignore），严禁把 `test_picture/` 渲染图或私有素材文件名提交到 GitHub。
- **交互原则**：主要操作必须提供清晰可见的 UI 控件与撤销/重置路径，切忌仅依赖隐式快捷键。
