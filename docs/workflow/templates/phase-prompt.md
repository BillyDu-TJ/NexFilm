# Phase <N> 执行 Prompt — <简短标题>

你作为执行子 Agent，请在独立 worktree 中完成以下唯一职责范围的任务。完成后停在当前分支并按末尾格式汇报，**严禁合并 `main` 或执行 `git push`**。

## 1. 基线与工作目录
- **基线分支/提交**：`<base-branch> @ <commit-sha>`
- **工作分支**：`<agent>/<version>-<slug>-phase<N>`
- **Worktree 路径**：`../NegativeConverter-wt/<slug>-phase<N>`

## 2. 独占修改范围（严禁越界）
只允许修改以下文件：
- `<path/to/file1>`
- `<path/to/file2>`

如需修改列表之外的文件，停下来在汇报中说明原因，由主工程 Agent 协调。

## 3. 任务目标与具体要求
1. ...
2. ...

## 4. 明确的非目标（Non-Goals）
- 不顺手重构无关代码或修改文档归档。
- 不修改 `.github/workflows/release.yml` 引入外部依赖。
- 绝对不写入 `test_picture/`（只读绝对路径读取；输出一律写 `target/`）。

## 5. 必守核心铁律
- `INV-__`：...
- `INV-__`：...

## 6. Test-First 要求
先编写以下会失败的测试并确认失败现象，再进行最小实现使其通过：
1. ...

## 7. 必跑本地验证命令
```powershell
node scripts/verify-all.cjs
# 如涉及色彩/解码/导出/极性：
# node scripts/verify-visual-pipeline.cjs --baseline v1.3.0
# 如涉及 UI：
# node scripts/verify-ui-visual.cjs
```

## 8. 交付汇报格式
- **改动摘要**（按文件列出）
- **Test-First 证据**（修复前失败 → 修复后通过）
- **验证命令输出摘要**（真实执行结果，禁止编造）
- **未决风险或跨 Phase 接线提醒**
- **当前分支与 commit / 脏状态说明**
