# 实验 exp___2026-12-11 — 工具失败运行修复（结果率）

登记日期：2026-12-11 · 读数日期：**2026-12-18** · 风险：低

## 假设

漏斗实测：近一周 13 次去水印工具启动只有 9 次得到结果（结果率 69.2%，失败率 30.8%）。没拿到结果的访客不会进入付费漏斗——这是当前最大的转化损失。假设：失败运行在原地明确给出失败原因（图片格式 / 尺寸 / 超时等短站点码）并提供一键重试，对偶发失败自动重试一次后，结果率可接近 100%（≥90%），失败率降到 10% 以下。

## 事件名（与前端埋点约定一致，见 lib/analytics.ts）

- `task_start` — 工具启动（props.task）。分母。
- `task_complete` — 结果运行（props.task）。分子；结果率 = task_complete / task_start。
- `task_error` — 失败运行，props.reason 为短站点码（如 `format`、`size`、`timeout`），绝不写原始错误文本。自动重试成功后仍以 task_complete 收尾；重试后仍失败记一次 task_error。
- `tool_job` — 一次工具作业的收尾，props.next ∈ play | download | adjust | **retry** | another | leave；失败作业的 reportToolJob 带 reason。重试点击率 = next:"retry" 的 tool_job / task_error。

## 口径

- **结果率**：task_complete 运行数 / task_start 启动数，目标 ≥ 90%（理想接近 100%）。
- **失败率**：1 − 结果率，目标 < 10%（当前 30.8%）。
- **失败原因分布**：task_error 按 props.reason 分组计数。
- **重试点击率**：tool_job（next:"retry"）/ task_error。
- **付费时刻曝光影响**：读数日对比实验前后（该 cohort 的）付费时刻曝光量与后续 task_complete → 付费时刻的推进，注意此为观察性对比，不做因果断言。

## 读数计划（2026-12-18）

1. 结果率与失败率是否达标（≥90% / <10%）。
2. 失败原因分布：哪类原因占多数，是否需要继续修管线（格式/尺寸/超时分类与自动重试已在管线侧落地）。
3. 重试点击率：失败访客是否真的用了重试。
4. 付费时刻曝光量有无上升。

未达标则按失败原因分布继续收敛管线，不撤本次失败态 UI。
