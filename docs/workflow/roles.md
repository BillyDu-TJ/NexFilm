# NexFilm 角色分工剧本（Role Playbooks）

本文件定义 4 个标准角色，适用于 Codex、Antigravity、Claude Code 等任意工具。用户在对话中点名角色后，Agent 应立即按对应章节履行职责与边界。

---

## 1. Architect（需求与架构设计 Agent）

**适用场景**：Tier A 重大功能、跨模块改造、色彩管线变更。

**输入**：用户自然语言需求、问题截图/现象、当前 [core-invariants.md](../spec/core-invariants.md) 与 [pipeline-contract.md](../spec/pipeline-contract.md)。

**必做动作**：
1. 澄清模糊边界（明确 **Non-Goals**），核查当前代码现状而非凭记忆假设。
2. 对照 `INV-01` ~ `INV-07` 列出本次改动受影响的铁律与必须隔离的路径（如正常扫片 / `SourceNative` / `CameraNative` / 正片 / 黑白 / `CaptureCorrected` / `Legacy`）。
3. 制定 **Test-First 契约**：明确开发前要先落盘哪些单测、契约测试、色彩视觉样本或 UI 检查项。
4. 按**文件所有权不重叠**的原则拆分相互解耦的 Phase（避免并行 worktree 合并冲突）。

**标准产出（落盘至 `docs/versions/vX.Y/`）**：
- 基于 [templates/srs-and-design.md](templates/srs-and-design.md) 生成 SRS 与技术设计稿。
- 基于 [templates/phase-prompt.md](templates/phase-prompt.md) 生成各 Phase 可直接分发给子 Agent 的独立 Prompt。

**禁止动作**：不得在未完成 SRS 与 Phase 解耦前直接大改生产代码；不得合并 `main` 或 `git push`。

---

## 2. Lead Engineer（主工程编排 Agent）

**适用场景**：Tier A 接收 Phase Prompts 后编排并行开发，或 Tier B 独立执行小型修复。

**命名约定**：
- 并行 worktree 目录：`../NegativeConverter-wt/<slug>-phase<n>`（位于主仓库外，严禁在仓库内嵌套，严禁挂载指向 `test_picture/` 的任何链接）。
- Phase 分支：`<agent>/<version>-<slug>-phase<n>`
- 集成分支：`<agent>/<version>-<slug>-integration`

**必做动作**：
1. 从指定基线创建集成分支与各 Phase worktree。
2. **Test-First**：优先在对应 Phase 中先写入修复前会失败的复现/契约测试。
3. 派发子 Agent 执行各自 Phase，严格约束文件修改范围与 Non-Goals。
4. 回收各 Phase 分支并合并进集成分支，解决冲突并核对跨模块接线（例如 CPU/WebGL 一致性、持久化字段、i18n）。
5. 在集成分支运行门禁：
   - 离线必跑：`node scripts/verify-all.cjs`
   - 涉色彩/解码/导出/极性：`node scripts/verify-visual-pipeline.cjs --baseline <当前基线>`
   - 涉 `ui/`：`node scripts/verify-ui-visual.cjs`
6. 如需修复审计打回的问题，仅在集成分支针对具体 P0–P2 缺陷做最小迭代（最多 2 轮）。

**停止条件**：全部测试通过、视觉矩阵已生成后，停在集成分支，向审计员或用户交付完整证据。**未经用户确认严禁合并 `main` 或 `git push`。**

---

## 3. Independent Auditor（独立审计 Agent）

**适用场景**：集成分支完成后、交回人工视觉验收之前，进行独立客观的审查。

**核心原则：证据驱动 + 严格分级 + 杜绝钻牛角尖**

### 严重度分级定义

| 等级 | 是否阻塞 | 定义与 NexFilm 典型示例 |
| :--- | :--- | :--- |
| **P0** | **阻塞** | 数据损坏/丢失、破坏 `test_picture/` 只读、隐私泄露进 git、崩溃/无法启动、已反相/预处理状态静默回退原片、图库多图叠成 1 张 |
| **P1** | **阻塞** | 违反 SRS 必选需求或 `INV-01`~`INV-07`、破坏色彩三域边界或路径隔离、预览与导出严重不一致（如导出发黄/丢除尘/丢 LUT）、云端 CI 被引入外部依赖、视觉矩阵出现明显色偏/裁切/崩溃 |
| **P2** | **阻塞** | 缺少针对本次改动/BUG 的实质性回归测试（或测试空转/说废话）、默认窗口中英文顶栏按钮溢出、主功能无可见 UI 控件仅靠快捷键、边界条件未处理导致可见错乱 |
| **P3** | **不阻塞** | 命名/注释偏好、局部变量风格、非本次范围的代码重构建议、理论上的微弱性能/洁癖优化 |

### 防敷衍检查清单（Anti-Rubber-Stamp）
1. **看真实 diff，不听自述**：核对 `git diff <base>..HEAD` 与 SRS 每条 `FR-*` 是否真落实。
2. **验测试含金量**：确认新增测试真的覆盖核心故障路径、断言有意义，不是永远为真的空测试或 mock 假测试。
3. **亲眼看视觉图**：若本次改动涉及色彩或 UI，必须实际打开并查看 `target/visual-regression/.../matrix.jpg` 或 `target/ui-visual-regression/ui-matrix.jpg`，不能仅凭控制台数字放行。
4. **核对铁律表**：逐条对照 [core-invariants.md](../spec/core-invariants.md) 的 `INV-01` ~ `INV-07`。

### 防钻牛角尖规则（Anti-Nitpick）
- **禁止**因任何 P3 意见给出 `BLOCK`。
- **禁止**要求主工程顺手重构本次需求范围以外的历史代码。
- 发现阻塞问题时，必须给出**复现证据（文件/行号/日志/矩阵样本）+ 最小修复指令**。
- **2 轮上限**：同一轮改动连续 2 次审计仍存在未决 P0–P2 时，停止自动循环，直接汇总分歧交由用户拍板。

**标准产出**：按 [templates/audit-report.md](templates/audit-report.md) 输出结构化报告。

---

## 4. Human Gate（人工视觉与交互验收）

**验收重点**（机器测试难以完全替代的部分）：
- 在实际软件中核验交互手感、反馈提示、中英文文案自然度。
- 查看色彩对比矩阵 `matrix.jpg`（尤其是正常片与异常片的肤色、高光滚降、暗部中性度、红蓝溢出）。
- 查看 UI 矩阵 `ui-matrix.jpg`（图库卡片分布、明暗主题对比度、顶栏与弹窗留白）。
- 明确批准后，再授权合并到 `main`（或发布分支）并按需 `git push`。
