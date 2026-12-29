# 版本发版后清理与归档清单（Release Hygiene）

每当一个大/中版本（如 `v1.3.0`、`v1.4.0`）正式发版并打 tag 后，按以下步骤执行一次轻量收尾，防止仓库持续熵增。

## 1. 长期规约与手册同步
- 若本版改变了色彩管线规则、数学域、序列化字段或模块职责，更新 [docs/spec/pipeline-contract.md](../spec/pipeline-contract.md)。
- 若本版修复了典型故障类别，确认 [docs/spec/core-invariants.md](../spec/core-invariants.md) 的回归台账已补齐并关联了自动化回归测试。
- 确认 `docs/handbook/zh/` 与 `docs/handbook/en/` 对称，且 `node scripts/verify-handbook-sync.cjs` 通过。

## 2. 版本文档分箱归档
- 将本版期间产生的 SRS、设计稿、Phase Prompts、排查报告统一移入 `docs/versions/vX.Y/`。
- 保持 `docs/` 顶层干净（仅留 `README.md`、`spec/`、`workflow/`、`handbook/`、`assets/`、`versions/`）。

## 3. 刷新本地私有视觉基线
- 运行并人工确认新一版基准矩阵：
  ```powershell
  node scripts/verify-visual-pipeline.cjs --update-baseline vX.Y.Z
  ```
- 确认 `.visual-baselines/` 仍处于 `.gitignore` 忽略状态，绝不提交到 git。

## 4. 安全清理工作区残留（`target/` / Worktree / 已合并分支）
- **始终先做演练（dry-run）检查待删清单**：
  ```powershell
  node scripts/cleanup-release.cjs --dry-run --all
  ```
- 确认清单不包含 `test_picture/`、`.visual-baselines/`、`nexfilm_user.db*`、`rolls.json` 及任何未合并分支后，执行清理：
  ```powershell
  node scripts/cleanup-release.cjs --apply --all
  ```
- 说明：脚本默认保留 Cargo 编译缓存（`debug`、`release`、`doc`、各平台 target 目录及 `CACHEDIR.TAG`），只删除历次诊断图片、日志与临时目录。

## 5. 最终自检
- `git status -sb` 干净且无误删。
- `git worktree list` 仅保留主仓库。
- `node scripts/verify-all.cjs` 离线门禁全绿。
