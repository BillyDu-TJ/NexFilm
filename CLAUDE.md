# CLAUDE.md

请先完整阅读并严格遵守根目录的 [AGENTS.md](AGENTS.md)（跨工具唯一总纲）。

快速入口：
- **核心铁律与历史回归台账**：[docs/spec/core-invariants.md](docs/spec/core-invariants.md)
- **当前生效管线与模块契约**：[docs/spec/pipeline-contract.md](docs/spec/pipeline-contract.md)
- **角色分工剧本与审计标准**：[docs/workflow/roles.md](docs/workflow/roles.md)
- **文档模板**：[docs/workflow/templates/](docs/workflow/templates/)
- **发版清理规范**：[docs/workflow/release-hygiene.md](docs/workflow/release-hygiene.md)

硬性红线（重申）：
1. `test_picture/` 绝对只读；输出一律写入 `target/` 或本地 gitignored `.visual-baselines/`。
2. 默认忽略 `docs/versions/` 历史归档，除非用户明确要求考古。
3. 未经用户明确许可，严禁合并到 `main` 或执行 `git push`。
4. 严禁把 `test_picture/`、Chrome 或 Python 依赖引入 `.github/workflows/release.yml`。
