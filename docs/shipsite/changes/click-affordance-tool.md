# 可点击暗示对照表 — 工具区（click-affordance audit · tool area）

- Change：死点击根治：全站可点击暗示逐元素排查（对照表+双验证）
- Task：审计并修复工具区样式与内联样式死点击暗示（含对照表工具区部分）
- 基准：pinned base `2442a4738f34496f378a5f9e34a3118d1f917eec`
- 审计范围（本任务边界）：`components/native/home-tool.css`、`tool-loop.css`、`recipe-styles.ts`、`VariantToolPage.tsx`、`WatermarkEraser.tsx`、`CompareSlider.tsx`、`MetadataReport.tsx`、`PricingPage.tsx`、`BillingToggle.tsx`；另只读核对了命中工具区元素的 `app/globals.css` 规则与 `components/PageRenderer.tsx`（后者无暗示规则，只渲染 head/配方链接）。`HomeToolCard.tsx` 不在本任务读写边界（归并行首页/共享任务），其内部暗示由首页对照表覆盖；本表经 `home-tool.css` 覆盖该卡的样式面。
- 暗示口径：`cursor:pointer` 及别名（`ew-resize`/`crosshair`/`not-allowed`）、`:hover` 变化、下划线、悬浮阴影、`role=button|slider`、`tabIndex`。
- 方法：静态遍历上述文件的全部选择器与内联 style，逐元素给「暗示→行为→处置」结论。浏览器恢复后的脚本遍历（computed cursor vs 实际行为）与截图肉眼复查、上线后 watermarkrm.com 实测见文末清单——**待执行，本表不冒充已完成**。首页/共享部分见并行任务的对照表文件。

## 结论速览

1. **修复 1 处死点击（本任务唯一代码修复）**：独立元数据工具页 `/remove-metadata-from-photo/` 的空态 dropzone。原为 `<div class="dropzone small">`：带 `.dropzone` 的 `cursor:pointer` 与 hover 背景（`app/globals.css`；`.dropzone:hover{background:#2d333e}` 在 `recipe-styles.ts`），却只有 `onDrop/onDragOver`、没有任何点击处理器——点上去什么都不发生。已改为与橡皮擦空态相同的 `<label htmlFor={pickerId}>` 模式（`MetadataReport.tsx`），与卡底隐藏 file input 关联：点击框内任意处即打开同一个文件选择器；拖放行为保留。
2. **`.result .after` 的处置结论（Change 点名的已知问题）：移除 `cursor:pointer`。** 该规则在 `app/globals.css`（`.result .after { cursor: pointer; }`），不在本任务可写边界内（与并行首页/共享任务文件互不重叠），由该任务执行移除。依据：WatermarkEraser 完成态的 `<figure class="after loop-figure">` 自身没有 onClick；图像区域的真实交互是内部的 CompareSlider（`.compare-frame` 已是 `ew-resize` + 指针拖拽 + `role=slider` 手柄），figcaption/figure 边缘此前显示 pointer 却无行为。验证点：移除后 figcaption 处 computed cursor 应为 `default`，图像区为 `ew-resize` 且拖拽有效。
3. 其余全部带暗示元素逐项核对均已有真实点击行为（下表），本任务范围内的三个样式文件（home-tool.css / tool-loop.css / recipe-styles.ts）无需删改任何暗示样式。

## 对照表（元素 → 视觉暗示 → 点击行为 → 处置）

### A. recipe-styles.ts（全站配方，命中工具区的选择器）

| # | 选择器/元素 | 视觉暗示 | 点击行为 | 处置 |
|---|---|---|---|---|
| A1 | `.btn-primary`（工具主按钮；变体/定价 CTA `<a href>`） | `cursor:pointer`；`:hover` 变色；`:active` 变深 | 按钮 onClick（startRun / startMetaRun / export / retry / startRefine / cancelRefine）；CTA 真实 href | 保留（真实） |
| A2 | `.btn-primary[aria-disabled=true]` | `cursor:not-allowed` + 半透明 | 无（诚实禁用态） | 保留 |
| A3 | `.btn-quiet`（取消等待、导出 JPG） | `cursor:pointer`；`:hover` 边框/变色 | onClick cancelRefine / exportBlob("image/jpeg") | 保留 |
| A4 | `.dropzone` + `.dropzone:hover` | 虚线框 + hover 背景 | 橡皮擦空态 = `<label htmlFor>`（真实）；元数据空态本次同改为 label（见 C1） | 样式保留；行为补齐 |
| A5 | `[role=slider]:focus-visible` | 焦点环 | CompareSlider 手柄（拖拽 + 键盘） | 保留 |

### B. tool-loop.css

| # | 选择器/元素 | 视觉暗示 | 点击行为 | 处置 |
|---|---|---|---|---|
| B1 | `.toolcard .more-options summary` | `cursor:pointer` | `<details>` 原生开合（内含 Fix more 按钮、/pricing/ 链接） | 保留 |
| B2 | `.compare-frame` | `cursor:ew-resize` | onPointerDown/Move/Up 拖动分割线（鼠标+触摸，`pan-y` 保留纵向滚动）；单击即把分割线移到点击处 | 保留 |
| B3 | `.compare-handle` | `ew-resize` + 静态 box-shadow（非 hover 变化） | `role=slider`、`tabIndex=0`、onKeyDown（←→↑↓/Home/End）+ 拖拽 | 保留 |
| B4 | `.compare-badge` | 无暗示（`pointer-events:none` 静态标签） | — | 保留 |

### C. MetadataReport.tsx（独立元数据工具页 + 宿主模式）

| # | 元素 | 视觉暗示 | 点击行为 | 处置 |
|---|---|---|---|---|
| C1 | 独立页空态 dropzone（`phase==="empty" && !hosted`） | **曾死点击**：`cursor:pointer` + hover 背景，仅拖放、无点击 | **本次修复**：改为 `<label htmlFor={pickerId}>`，点击开选择器；onDrop 保留 | 修复（行为补齐） |
| C2 | `.linklike`（Change photo ×2） | pointer + 下划线 + hover | onClick 开共享/自身选择器 | 保留 |
| C3 | 示例图 `.thumb` 按钮 | pointer | onClick loadReportExample（重载样例重跑） | 保留 |
| C4 | 主按钮 / 导出按钮（btn-primary/btn-outline） | pointer | onClick startMetaRun / doExport | 保留 |
| C5 | `.example-credit`、报告行、状态行 | 无暗示（纯文本） | — | N/A |

### D. WatermarkEraser.tsx（首页卡与变体页共用）

| # | 元素 | 视觉暗示 | 点击行为 | 处置 |
|---|---|---|---|---|
| D1 | 空态 dropzone `<label htmlFor={pickerId}>`（内含主按钮） | pointer + hover 背景；`.empty-wrap .dropzone:focus-within` 环 | label→隐藏 input：框内任意处/按钮都开同一选择器；onDrop | 保留（真实） |
| D2 | 绘制 `<canvas>` | 内联 `cursor:crosshair`（仅 editing 相位渲染） | onPointerDown/Move/Up 画掩码（画笔/矩形/橡皮） | 保留 |
| D3 | `.linklike`（换图 / 自动检测 / 对比切换 / Fix more） | pointer + 下划线 + hover | 均有 onClick；对比切换带 aria-pressed | 保留 |
| D4 | `.seg` 工具组 + undo/clear | pointer + hover 边框 | onClick；`role=radio` aria-checked | 保留 |
| D5 | 示例图 `.thumb` 按钮 | pointer | onClick loadExample | 保留 |
| D6 | `.cleared-note a`（Check it →） | 下划线 + hover | href + onClick：IndexedDB 交接后跳转；修饰键走浏览器默认 | 保留 |
| D7 | refine 提供/取消按钮、失败卡重试 | pointer（btn-outline/btn-quiet） | onClick startRefine / cancelRefine / retryRun | 保留 |
| D8 | 进度面板 / meta-strip / 状态行 | 无暗示（纯状态展示） | — | N/A |
| D9 | `shipsite:erase-sample` 事件监听 | （供首页样例块按钮调用） | 收到事件即 loadExample | 行为真实 |

### E. CompareSlider.tsx

已并入 B2–B4；首页样例块（HomeSampleCompare）与结果图共用同一组件，行为相同。

### F. VariantToolPage.tsx（变体工具页壳）

| # | 元素 | 视觉暗示 | 点击行为 | 处置 |
|---|---|---|---|---|
| F1 | CTA `.btn-primary` / `.btn-outline` `<a href>` | pointer + hover | 真实导航 | 保留 |
| F2 | FAQ `<details class="faq-item"><summary>` | pointer + hover 背景 | 原生开合 | 保留 |
| F3 | `.hero-tool` 挂载的 WatermarkEraser / MetadataReport | 见 C/D | 同上 | 同上 |

### G. PricingPage.tsx / BillingToggle.tsx

| # | 元素 | 视觉暗示 | 点击行为 | 处置 |
|---|---|---|---|---|
| G1 | Free 卡 CTA `<a class="btn-primary" href>` | pointer + hover | 真实导航 | 保留 |
| G2 | `.plan-soon`（Pro/Studio "Coming soon"） | 边框药丸徽章；无 cursor/hover/下划线 → 无点击暗示 | 无（诚实的暂不可购标记） | 保留 |
| G3 | 月/年 `.seg` 按钮（BillingToggle） | pointer + aria-pressed | onClick setPeriod 切换两套价目 | 保留 |
| G4 | FAQ summary / 对比表 `.dtable` | summary pointer（真实开合）；表格无暗示 | 原生开合 | 保留 |

### H. home-tool.css（文件归本任务；其中首页行为绑定在首页任务的文件里）

| # | 选择器 | 视觉暗示 | 点击行为 | 处置 |
|---|---|---|---|---|
| H1 | `.meta-entry a` | 下划线 + hover 变色 | 真实 `<a href>` → /remove-metadata-from-photo/（HomeToolCard 渲染） | 保留 |
| H2 | `.photo-credit a` | 下划线 | 真实 CC BY-SA 署名链接 | 保留 |
| H3 | `.hero-title-action` | pointer + :focus-visible 环 | HomePage.tsx 绑定 click/Enter/Space 平滑滚动到 #tool（首页任务文件；本文件注释即契约） | 保留 |
| H4 | `.case-action` | pointer + :focus-visible 环 | 用例卡点击滚动到 #tool（同上） | 保留 |

### I. app/globals.css 命中工具区的规则（只读核对；文件归并行首页/共享任务）

| # | 选择器 | 暗示 | 结论 |
|---|---|---|---|
| I1 | `.result .after { cursor:pointer }` | pointer 覆盖 figcaption/figure 边缘（无行为区） | **处置结论：移除该行**（见结论速览 2）；由并行任务执行，本表留验证点 |
| I2 | `.dropzone{cursor:pointer}`、`.toolcard .dropzone:hover`、`.empty-wrap .dropzone:focus-within` | pointer / hover / focus 环 | C1 修复后两处用法均真实；保留 |
| I3 | `.dropzone .choose`（两处定义）、`.choose-quiet` | pointer | 当前没有任何组件渲染这些类 → 死 CSS 而非死点击；本任务不动（避免与他任务冲突），备查 |
| I4 | `.linklike` / `.seg` / `.examples .thumb` / `.faq-item summary` | pointer / 下划线 / hover | 全部对应真实控件（见上） |
| I5 | `.menu-btn` / `.site-nav a` / `.mobile-panel a` / `.site-footer a` / `.brand` | pointer / hover | 页头页脚（首页/共享任务范围）→ 均为真实按钮/链接 |

## 双验证（待浏览器恢复与上线后执行）

1. 脚本遍历：全元素 `getComputedStyle(el).cursor` ∈ {pointer, ew-resize, crosshair, not-allowed} 者，逐一断言其是原生可交互元素（a[href]/button/summary/label[for]/input）、或有真实 click/pointer 处理器（对照本表源码）、或为诚实禁用态；`:hover`/下划线/阴影规则的宿主元素逐一落回本表。
2. 截图肉眼复查：`/remove-metadata-from-photo/`、任一变体工具页、`/pricing/` 的空态/编辑态/完成态截图，确认无「看似可点、点了没动」的元素。
3. watermarkrm.com 实测清单（上线后）：① 元数据页空态 dropzone 单击框内任意处 → 文件选择器打开（本次修复项）；② 橡皮擦完成态 figcaption 处光标不再是 pointer、图像上 ew-resize 且拖动分割线有效、手柄方向键可用（I1 移除后复验）；③ more options 开合、示例图点击重跑、Check it → 跳元数据页并自动出报告、月/年切换、FAQ 开合、CTA 导航；④ 首页大标题点击滚动到工具区（首页任务条目，列此供全表合验）。
