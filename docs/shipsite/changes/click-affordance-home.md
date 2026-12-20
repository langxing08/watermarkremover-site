# 可点击暗示 ↔ 点击行为 全量对照表 · 首页/共享部分（死点击根治）

- **Change**: 死点击根治：全站可点击暗示逐元素排查（对照表+双验证）
- **Task**: task_53415c9c24024c95ab22 — 审计并修复首页/共享样式死点击暗示（含对照表首页部分）
- **基准提交**: 2442a4738f34496f378a5f9e34a3118d1f917eec（= 默认分支当前 head）
- **审计文件**: app/globals.css、components/Layout.tsx、components/site/SiteChrome.tsx、components/native/HomePage.tsx、components/native/HomeToolCard.tsx、components/native/HomeSampleCompare.tsx、app/layout.tsx、lib/ui-strings.ts；另**只读核对** components/native/home-tool.css（首页卡片样式，本任务不可写，逐条核对均无需改动）。
- **行号口径**: 表中行号为基准提交 2442a4738f34 的行号；本次唯一代码改动是删除 app/globals.css L382 的 `.result .after { cursor: pointer; }` 并原位留下注释，其后行号整体 −1。

## 0. 口径
「可点击暗示」＝ `cursor:pointer`、`:hover` 视觉变化、`text-decoration` 下划线、`box-shadow` 悬浮投影、`role=button`、非原生交互元素上的 `tabIndex`。原生 `a[href]` / `button` / `summary` / `input` / `label[for]` 自带指针语义，绑定真实行为即记 **bind（已对应）**；带暗示而无任何处理器记 **remove**。

## 1. 结论
| 发现 | 处置 | 状态 |
|---|---|---|
| `.result .after` 带 pointer、无处理器（结果区清洁副本图仅展示，对比由 compare row 真实控件完成） | remove | ✅ 本次已删（globals.css 基准 L382，原位留防回归注释） |
| hero 大标题、用例整卡的点击暗示（pointer + tabIndex + focus 描边） | bind | ✅ 基准源码已绑定（HomePage.tsx scrollToTool + Enter/Space 键盘孪生），本次逐项核验，无需改码 |
| 其余全部暗示 | bind | ✅ 一一对应真实控件/链接（见 §2–§4） |

修复后：app/globals.css 与首页/共享组件中**不存在**无对应点击行为的 pointer / hover / 阴影 / 下划线暗示。

## 2. app/globals.css（共享样式，全量暗示条目）

| # | 选择器 | 基准行号 | 视觉暗示 | 承载元素（组件） | 当前行为 | 处置 |
|---|---|---|---|---|---|---|
| 1 | `.skip-link` | 68–73, 575–581 | :focus-visible 滑入 | 跳转链接（SiteChrome L84） | 锚点跳 #main | bind |
| 2 | `.site-nav a` | 82–84 | hover 变色（L83） | 顶部导航链接（SiteChrome L93–99） | href 导航 | bind |
| 3 | `.menu-btn` | 86–93 | pointer + hover | 移动菜单开关 `<summary>`（SiteChrome L102–110） | 原生 details 开合 + onToggle + Esc 关闭 | bind |
| 4 | `.mobile-panel` | 94–99 | box-shadow 投影 | 已展开菜单面板容器 | 非点击暗示（面板高程），不计死点击 | 保留（记录） |
| 5 | `.mobile-panel a` | 100–102 | hover 底色/变色（L101） | 移动菜单链接（SiteChrome L111–122） | 导航并收起菜单 | bind |
| 6 | `.btn-primary` | 104–105 | hover 提亮 / active 压暗 | 上传按钮、结果区操作、hero CTA、Try this sample 等主按钮 | 真实 button onClick / `<a href>` | bind |
| 7 | `.fineprint a` | 108 | 下划线 | 页脚 mailto（SiteChrome L156） | mailto | bind |
| 8 | `.dropzone` | 146–149, 228–230 | pointer + hover 底色 + dragover | eraser 空态上传框（HomeToolCard openPicker L35 → 隐藏 input，经 onPickShared L50 传入） | 打开文件选择器 | bind |
| 9 | `.dropzone .choose` | 153, 249–254, 619 | pointer | Choose a photo 按钮 | 打开同一选择器 | bind |
| 10 | `.examples .thumb` | 191–193 | pointer + focus 描边 | 示例 chips `<button>` | 装载样例进编辑器 | bind |
| 11 | `.linklike`（工具段） | 265–273 | pointer + 下划线 + hover | eraser 文本按钮（Auto-detect / Undo 等） | button onClick | bind |
| 12 | `.seg` | 274–281 | pointer + hover + :active | 笔刷/矩形/橡皮、计费切换 | button onClick（aria-pressed） | bind |
| 13 | `.seg:disabled`、`.btn-primary:disabled` | 281–282 | not-allowed | 禁用控件 | 禁用语义（正确，非死点击） | bind |
| 14 | `.result .after` | 382 | **pointer，无处理器** | 结果区清洁副本图（仅展示） | 无 | **remove（本次修复）** |
| 15 | `.choose-quiet` | 413–419 | pointer + hover | metadata 页上传按钮 | 打开选择器并读取报告 | bind |
| 16 | `.body-md a` | 430–431 | 下划线 + hover | 正文 markdown 链接（首页 sections、guide 页） | href 导航 | bind |
| 17 | `.faq-item summary` | 440–447 | pointer + hover 底色 | 首页 FAQ `<summary>`（HomePage L214–215） | 原生 details 开合 | bind |
| 18 | `.btn-outline` | 457–463 | hover 边框/底色 | hero CTA、prints 样例按钮、套餐按钮等 | href / onClick | bind |
| 19 | `.checkout-quiet a` | 544–545 | 下划线 + hover | 退款政策链接 | href | bind |
| 20 | `.linklike`（checkout 段二次定义） | 551–552 | 下划线 + hover | 取消订阅 / 登出文本按钮 | button onClick | bind |
| 21 | `.report-link` | 618 | 下划线 | 结果区 → metadata 报告链接 | href | bind |
| 22 | `.toolcard .dropzone` | 645–647 | hover 底色/边框 + dragover | 同 #8 | 打开选择器 | bind |
| 23 | `.site-footer a` | 211–212 | hover 变色 | 页脚链接（SiteChrome L146–150） | href 导航 | bind |
| 24 | `.meta-strip a` / `.cloud-line a` / `.dtable a` / `.hero-rest a` | 164 / 403 / 503 / 662 | 链接待遇 | 正文、表格内链接 | href | bind |
| 25 | `.more-tools-link` | 701–705 | 下划线 + hover | Open metadata check 链接 | href | bind |
| 26 | `.cleared-note a` | 712–713 | 下划线 + hover | Check it → 交接链接 | href | bind |
| 27 | `.header-cta` | 85（564/585 仅显示规则） | 无暗示（text-decoration:none，且该元素当前未被任何组件渲染） | — | 无（样式残留，无死点击风险） | 记录，不动 |

## 3. 首页/共享组件

**components/native/HomePage.tsx**

| 元素 | 基准行号 | 视觉暗示 | 当前行为 | 处置 |
|---|---|---|---|---|
| h1 `.hero-title-action`（首页大标题） | 107–114（处理器 62–91） | tabIndex=0 + pointer（home-tool.css L67–69）+ focus 描边 | onClick / Enter / Space → 平滑滚动到 #tool（HomeToolCard 根节点 id=tool，L41） | bind（已绑定，本次核验） |
| `.case.case-action` 用例卡 | 174–180（处理器 73–91） | tabIndex=0 + pointer（home-tool.css L74–76）+ focus 描边 | onClick / Enter / Space → 滚动到 #tool；卡内真实链接/控件（closest a/button/summary/input/label）豁免滚动 | bind |
| caseMedia 图注出处链接 | 39–41 | 原生链接 | 外链 Wikimedia Commons（CC BY-SA 出处） | bind |
| hero CTA `.cta-row a` | 125–131 | `.btn-primary` / `.btn-outline` hover | href 导航 | bind |
| `.meta-entry a` | 137–139 | 原生链接 + home-tool.css 下划线/hover | 前往 /remove-metadata-from-photo/ | bind |
| FAQ `<summary>` | 214–215 | 原生 summary 指针（globals #17 hover） | details 开合 | bind |
| closing CTA | 238–240 | `.btn-primary` hover | href 导航 | bind |
| 用例卡内联 SVG（无图卡） | 189–195 | 无（aria-hidden 装饰图标） | — | 无暗示 |
| lede / free-line / hero-rest / Md 正文 | — | 无 pointer/hover（正文内链接除外，见 §2 #16/#24） | — | 无暗示 |

**components/site/SiteChrome.tsx**

| 元素 | 行号 | 视觉暗示 | 当前行为 | 处置 |
|---|---|---|---|---|
| skip-link | 84 | :focus-visible 滑入 | #main | bind |
| brand | 85–92 | 原生链接 | 回首页 | bind |
| 顶部导航 a | 93–99 | hover（globals #2） | 导航 | bind |
| menu `<summary>` | 102–110 | pointer（globals #3） | 开合抽屉 + Esc | bind |
| 移动菜单 a | 111–122 | hover（globals #5） | 导航并收起 | bind |
| **页脚组标题 h3** | 144 | **无** pointer / hover / 下划线（globals L209 仅字号/颜色） | 纯标题 | 无暗示，核实通过 |
| 页脚链接 a | 146–150 | hover（globals #23） | 导航 | bind |
| mailto a | 154–158 | 下划线（globals #7） | mailto | bind |
| MaskGlyph 图标 | 22–29 | 无（aria-hidden） | 装饰 | 无暗示 |

**components/native/HomeToolCard.tsx** — 无暗示元素：根节点承载 #tool 滚动锚点（L41）；上传框行为由 onPickShared（L50）→ openPicker（L35）真实绑定；`.sr-file` 隐藏 input（L53 起）为原生控件。

**components/native/HomeSampleCompare.tsx**

| 元素 | 行号 | 视觉暗示 | 当前行为 | 处置 |
|---|---|---|---|---|
| Try this sample | 52–59 | `.btn-primary` hover | 派发 shipsite:erase-sample 并平滑滚动到工具 | bind |
| Try the prints sample | 60–67 | `.btn-outline` hover | 同上（prints 样例） | bind |
| 对比大图 figure / CompareSlider | 34–42 | 容器无 pointer/hover/阴影；拖杆为真实拖拽控件（其样式在 tool-loop.css，属工具区任务范围） | 拖动对比 | bind（容器无暗示） |

**components/Layout.tsx** — `.ss-*` 设计原语无 cursor / :hover / 下划线 / 阴影；Section、Points、Cards、Closing 均纯展示或包裹真实 CTA。无条目。
**app/layout.tsx** — 仅 html lang、metadata 与分析标签，无渲染暗示元素。
**lib/ui-strings.ts** — 纯文案（如 Check it →）；由真实链接承载（§2 #26），文案本身不产生暗示。

## 4. home-tool.css（只读核对；本任务不可写，逐条核对均无需改动）

| 选择器 | 行号 | 视觉暗示 | 当前行为 | 处置 |
|---|---|---|---|---|
| `.meta-entry a` | 39–45 | 下划线 + hover | 真实链接（HomePage L137–139） | bind |
| `.photo-credit a` | 56–59 | 下划线 | 真实出处链接 | bind |
| `.hero-title-action` | 67–73 | pointer + focus 描边 | HomePage h1 滚动行为（已绑定） | bind |
| `.case-action` | 74–80 | pointer + focus 描边 | HomePage 用例卡滚动行为（已绑定） | bind |

## 5. Change 点名元素逐项核实
- **示例图**：首页大对比图容器 `.home-compare` 无 pointer/hover/阴影，对比由真实拖杆与两个真实按钮完成；示例 chips `.examples .thumb` 是真实 button。→ 无死暗示。
- **徽章**：`.plan-flag`（Recommended）、`.plan-soon`（Coming soon）无 pointer/hover/下划线。→ 无暗示。
- **图标**：MaskGlyph、`.more-tools-icon`、用例卡内联 SVG、`.dropzone .mask`（pointer-events:none）均装饰性。→ 无暗示。
- **页脚组标题**：`.site-footer h3` 无任何暗示样式。→ 无暗示，无需移除。
- **role=button**：审计范围内 0 处。
- **tabIndex**：仅 2 处（hero h1、用例卡），均带 Enter/Space 键盘孪生并绑定滚动。→ 已对应。

## 6. 本次修复

| 文件 | 基准位置 | 修复 |
|---|---|---|
| app/globals.css | L382 | 删除 `.result .after { cursor: pointer; }`，原位留下防回归注释（结果图仅展示，对比由 compare row 真实控件完成；本表不允许存在无行为的点击暗示） |

## 7. 验证状态（双验证）
1. **静态遍历（✅ 本次完成）**：按 §0 口径对上列文件逐属性扫描（含组件内联样式与 Layout 的 LAYOUT_CSS），并与渲染端处理器逐一比对，产出本表。命令示例：
```bash
grep -nE 'cursor:\s*pointer|:hover|text-decoration:\s*underline|box-shadow|role=.button.|tabIndex' app/globals.css components/Layout.tsx components/site/SiteChrome.tsx components/native/HomePage.tsx components/native/HomeToolCard.tsx components/native/HomeSampleCompare.tsx components/native/home-tool.css
```
2. **浏览器脚本遍历（⏳ 待浏览器恢复后由 Change 层补做）**：遍历 `document.querySelectorAll('*')`，凡 computed `cursor === 'pointer'` 或带 hover/下划线暗示的元素，必须命中真实交互（`closest('a,button,summary,[role=button],label[for],input,select,textarea')` 或已绑定事件），否则判失败；并附截图肉眼复查。
3. **线上实测（新版质检自动上线后）**：在 watermarkrm.com 实测首页大标题点击/回车平滑滚动到工具区，并按本表逐条抽查。
