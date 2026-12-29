# NexFilm 文档导航

为避免上下文污染和目录熵增，`docs/` 按“长期真值 vs 流程规范 vs 用户手册 vs 历史归档”严格分区：

| 目录 | 定位 | Agent 默认读取策略 |
| :--- | :--- | :--- |
| [spec/](spec/) | **长期受保护的工程规约（SPEC）**：核心铁律 `core-invariants.md`、管线契约 `pipeline-contract.md`、RAW 支持清单、下载镜像说明 | **必读** |
| [workflow/](workflow/) | **工程流程与角色剧本**：4 角色分工、P0–P3 审计标准、SRS/Phase/审计模板、发版清理清单 | **按角色必读** |
| [handbook/](handbook/) | **双语用户手册与色彩科学长文**（与官网及 `verify-handbook-sync.cjs` 强绑定，路径严禁移动） | 仅涉用户文档/色彩原理时读取 |
| [assets/](assets/) | README 与文档引用图片（路径严禁移动） | 按需 |
| `versions/` | **历代版本归档**（`v1.1/`、`v1.2/`、`v1.3/`）：已发版本的计划书、Phase Prompts 与问题排查记录 | **默认忽略**，仅在明确要求考古时读取 |
