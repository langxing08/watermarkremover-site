# 首页可点元素交互检查（对比样张三项复查 · R3 可交互项）

- Change：对比图修复上线后正式站三项肉眼复查（水印居中 / clean copy 清晰 / 可点元素可交互）
- Task：task_eb5cfb8714ea49678d2d — 扩充首页可点元素交互检查脚本
- 基准提交：dec5b4d85895fd01c2881a7a1c434790f4537b95
- 交付物：`checks/verify-live.mjs` 新增 `--home-affordances` 离线遍历模式（本轮唯一代码改动；live 套件行为不变）

## 本单三项复查的分工与状态

| # | 复查项 | 载体 | 状态 |
| --- | --- | --- | --- |
| R1 | 原样张水印位于图片正中 | 浏览器/正式站肉眼实测（平台浏览器通道恢复后执行） | 待回填 |
| R2 | clean copy 清晰、无模糊伪影 | 同上 | 待回填 |
| R3 | 首页带可点击暗示的元素均可交互 | 本轮新增的确定性离线脚本（可复跑）+ 上线后正式站抽查 | 脚本已落库；运行记录见文末标记区间，由每次运行整表重写 |

本文件落盘时不伪造任何未执行的实测：R1/R2 与正式站抽查由部署后的真实访问回填（与 click-affordance-home.md §7、coop-coep-thirdparty-audit.md §5 同一约定）；R3 的脚本运行记录由 `--home-affordances` 每次执行写入文末区间。

## R3 检查协议（确定性离线遍历）

命令（任意目录执行均可，dist 与报告路径按仓库根解析；先 `npm run build` 产出 dist）：

```bash
node checks/verify-live.mjs --home-affordances
```

- 离线：只读 `dist/index.html` 与同一 dist 内的全部 CSS（`_next/static/css` 递归 + 页面 stylesheet 声明），纯 Node 运行——不启动浏览器、不访问网络、不依赖部署环境；`SHIPSITE_DIST=/path/to/dist` 可指定其它产物目录。
- 暗示口径：`a`、`button`、`role=button`、其余原生交互标签（summary / label / input / select / textarea）、`cursor:pointer`（内联 style 或 dist CSS 规则命中，含 `:hover` 态与后代选择器近似，宁多勿漏）。
- 判定口径：
  - `a[href]`：站内链接必须在本 dist 内存在对应文件（`x/` → `x/index.html`；无斜杠的 `x` 依次尝试 `x`、`x/index.html`、`x.html`）；`#fragment` 必须有同名 id；`mailto:` / `tel:` / 外链记为离线不可达的外部目标（只记录、不判死链；线上死链由 verify-live 既有 failed-request 监控兜底）。
  - 其余原生交互标签：原生可交互；`label[for]` 的目标 id 必须在页面上存在。
  - 非原生元素（如 `.hero-title-action`、`.case-action`）：React 处理器不会出现在导出 HTML 里，由脚本内 KNOWN_BOUND 注册表对照——脚本回读 `components/native/HomePage.tsx` 验证绑定标记仍在，源码丢失绑定即判失败。
- 退出码：任一死链接或「有暗示无行为」条目 → 非零退出；全部可交互且至少枚举到一条暗示元素 → 0；一条暗示都枚举不到也判失败（dist HTML 异常不静默通过）。
- 输出：stdout 的 `HOME_AFFORDANCES {...}` 汇总行（与 `VERIFY_LIVE {...}` 同风格）+ 文末区间的完整清单表与结论；表由每次运行整表重写，协议部分保留。

## 运行记录

<!-- HOME_AFFORDANCES:RUN:START -->
（尚无运行记录：脚本尚未执行；下次 `node checks/verify-live.mjs --home-affordances` 将整表替换本区间）
<!-- HOME_AFFORDANCES:RUN:END -->
