# 独立审计报告 — <版本与主题名称>

- **审查对象**：`<integration-branch> @ <commit-sha>`
- **对照基线**：`<base-branch> @ <base-sha>`
- **对应 SRS**：`<docs/versions/vX.Y/...>`
- **审计轮次**：`第 1 轮` / `第 2 轮（上限）`
- **最终结论**：`PASS（可交人工验收）` / `BLOCK（需按 P0–P2 修复）` / `ESCALATE（已达 2 轮上限，上报人工）`

---

## 1. 核验证据清单

- [ ] 已检查真实 `git diff <base>..HEAD` 与 SRS `FR-*` 逐条对应
- [ ] 已检查新增测试是否真实有效（非空转断言）
- [ ] 离线回归命令：`node scripts/verify-all.cjs` → `<结果/通过数>`
- [ ] 色彩视觉矩阵（若适用）：已亲自打开 `<target/visual-regression/.../matrix.jpg>`，结论：`<摘要>`
- [ ] UI 视觉巡检（若适用）：已亲自打开 `<target/ui-visual-regression/ui-matrix.jpg>`，结论：`<摘要>`

## 2. 核心铁律逐项核对

| 铁律 | 状态 | 证据 / 备注 |
| :--- | :--- | :--- |
| INV-01 图库多图显示与持久化 | PASS / FAIL / N/A | ... |
| INV-02 反相与极性状态不回退 | PASS / FAIL / N/A | ... |
| INV-03 预览与导出一致及效果传递 | PASS / FAIL / N/A | ... |
| INV-04 三数学域边界与路径隔离 | PASS / FAIL / N/A | ... |
| INV-05 非破坏编辑与可发现交互 | PASS / FAIL / N/A | ... |
| INV-06 隐私与 `test_picture/` 只读 | PASS / FAIL / N/A | ... |
| INV-07 云端 CI 离线稳定性 | PASS / FAIL / N/A | ... |

## 3. 阻塞性发现（仅 P0 / P1 / P2）

> 没有则写“无阻塞问题”。

### [P0/P1/P2] <简短标题>
- **位置**：`file:line`
- **违反条款**：`FR-__` / `INV-__`
- **复现与证据**：...
- **最小修复要求**：...

## 4. 非阻塞观察（P3 Notes）

> 以下内容仅作备忘，**不得**作为打回依据。
- ...

## 5. 针对性修复 Prompt（仅 BLOCK 时填写）

若结论为 `BLOCK`，在此附一段可直接交给主工程 Agent 执行的最小修复 Prompt，只覆盖第 3 节列出的 P0–P2 问题。
