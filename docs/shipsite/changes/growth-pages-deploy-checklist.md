# 增长三页部署核对清单（教程页 + Instagram/Etsy 场景页）

核对基准提交：970e1e4326b398614c28e9c2d9c0af27c92d8897 · 日期：2026-12-12 · 任务：task_32a1e4d92122440eb395

背景：上一单已在仓库修好三个增长页并标记发布，但正式站 Cloudflare Worker 仍在跑 2026-12-10 的旧版本，三页实测 404。本单核对仓库快照中的发布状态与入口链接（结论：均一致、未回退，无需改动任何内容文件），并固定部署后的逐页实测清单。本单不执行部署、不声称已部署。

## 1. 发布状态与 canonical 路由核对（仓库快照，全部通过）

| 页面 | content JSON | canonical | updatedAt | 注册组件（components/native/registry.tsx） | 结论 |
| --- | --- | --- | --- | --- | --- |
| 教程页 | content/how-to-remove-watermark-from-photo.json | /how-to-remove-watermark-from-photo/ | 2026-12-11 | GuidePage | 一致，未回退 |
| Instagram 场景页 | content/remove-watermark-for-instagram.json | /remove-watermark-for-instagram/ | 2026-12-12 | EraseVariantPage | 一致，未回退 |
| Etsy 场景页 | content/remove-watermark-for-etsy.json | /remove-watermark-for-etsy/ | 2026-12-12 | EraseVariantPage | 一致，未回退 |
| 批量页 | content/remove-watermark-bulk.json | /remove-watermark-bulk/ | 2026-12-08 | GuidePage | 未回退（六步批量流程、FAQ、schema 完整） |

发布判定口径：本仓库无独立 published 字段，发布状态 = content JSON 存在且规范（content-loader 能读入、h1 合法）+ 路由在 registry 注册 + 出现在 sitemap 路由来源中。三条路由在 registry 中均已注册；sitemap 由 app/sitemap.ts 从 lib/site-config.json 的 routes 生成（该文件不在本轮快照读取范围内，若需逐一确认 sitemap 条目可补读，registry 与 content 文件已覆盖 404 路由缺口判定）。

## 2. 首页入口链接核对（content/home.json，全部在位）

| 指向 | 所在位置 | 锚文本 |
| --- | --- | --- |
| /how-to-remove-watermark-from-photo/ | heroText 末句 | "How to remove a watermark from a photo" |
| /remove-watermark-bulk/ | heroText 末句 | "bulk watermark removal workflow" |
| /remove-watermark-for-etsy/ | use-cases 区块 "Marks on your own product photos" 条目 | "remove watermark for Etsy" |
| /remove-watermark-for-instagram/ | use-cases 区块 "Traces left by AI images" 条目 | "Remove watermark for Instagram" |

## 3. 部署后逐页实测清单（由本轮运行时构建部署后逐项勾验，不在本单执行）

- [ ] A1：GET https://watermarkrm.com/how-to-remove-watermark-from-photo/ 返回 200，页面渲染 h1 "How to remove watermark from photo"、四节正文与 FAQ 完整。
- [ ] A2：GET https://watermarkrm.com/remove-watermark-for-instagram/ 返回 200，页面渲染 h1 "Remove Watermark for Instagram"、三步流程与 5 条 FAQ 完整。
- [ ] A3：GET https://watermarkrm.com/remove-watermark-for-etsy/ 返回 200，页面渲染 h1 "Remove Watermark for Etsy"、三步流程与 5 条 FAQ 完整。
- [ ] B1：GET https://watermarkrm.com/ 返回 200；首页上的四条入口链接（§2 表）逐条可点击打开，分别落到 A1/A2/A3 与批量页。
- [ ] B2：GET https://watermarkrm.com/remove-watermark-bulk/ 复测仍为 200，内容未回退（批量六步与 FAQ 在位）。
- [ ] B3：首页复测仍为 200，工具与既有转化入口未受本次部署影响。
- [ ] C1：/sitemap.xml 含三条新路由（可选核对项；registry 已覆盖路由缺口判定）。

说明：checks/verify-live.mjs 会遍历 site-config 声明的全部路由做 200/h1/溢出检查，故 CI 通过即覆盖 A1–B2 的路由可达部分；A1–A3 的「内容完整」以页面 h1 与正文渲染为准，由部署预览后的真实访问回填。本清单为核对记录，不代表任何实测已执行。
