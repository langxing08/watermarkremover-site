# COOP/COEP 第三方脚本跨源属性审计（gtag / Cloudflare beacon / plausible）

- 变更：擦除质量修复：继续等精细结果按钮 + 全站跨源隔离（多线程 WASM）
- 任务：task_cf94333ff6ec4edabe9d — 第三方脚本跨源属性治理（gtag/CF beacon/plausible）
- 基准提交：b3f9a59551a47ec4bcfd628610fd40d201ce59ec
- 结论速览：本次变更采用的 `COOP: same-origin + COEP: credentialless` 策略下，gtag、Cloudflare Insights beacon、plausible 三家统计脚本均为「经典 no-cors 脚本加载 + 无凭据/匿名 CORS 上报」，加载与事件上报不受 COEP 阻断，无需补任何 crossorigin 属性；Search Console 验证由 Google 服务器直接抓取、不经浏览器 COEP 检查，不受影响。仅当策略回退为 `require-corp` 时，才需按 §4 决策矩阵为 script 注入补 `crossorigin="anonymous"`。

## 1. 背景

全站响应头新增 `COOP: same-origin` 与 `COEP: credentialless`（头部落地方式由 COOP/COEP 响应头任务负责，本文不涉及），目标是 `crossOriginIsolated === true` 以启用多线程 WASM 缩短精细引擎耗时。COEP 生效后浏览器对跨源子资源收紧，须逐个核对第三方统计脚本，确保：统计事件照常上报、Search Console 验证不受影响、免费功能保持全端侧处理。

COEP 两种取值的关键差异（本审计的判定依据）：

- `credentialless`：跨源请求自动剥离凭据（cookies）；no-cors 请求（经典 `<script src>`、图片像素等）直接放行，无 CORP 要求；cors 请求照常走 CORS 校验。
- `require-corp`：所有跨源子资源必须带 `Cross-Origin-Resource-Policy` 响应头，或改为 CORS 模式加载（`crossorigin="anonymous"` 且服务端返回 `Access-Control-Allow-Origin`）。

## 2. 排查范围与核对清单

任务指定的注入点（逐文件核对 script 注入方式、请求模式、是否携带凭据）：

| 文件 | 核对内容 |
| --- | --- |
| site/components/site-header.tsx | 头部层第三方 `<Script>` 注入（gtag / plausible / CF beacon） |
| site/components/chrome.tsx | 全局 chrome 布局层脚本注入 |
| site/components/page-view.tsx | 页面浏览事件的上报路径（是否跨源、是否带凭据） |
| site/components/detector-entry.ts | 检测器客户端入口的第三方加载 |
| site/lib/analytics.ts | 统计封装：事件队列、gtag/plausible/beacon 调用与降级 |
| site/app/layout.tsx | 根布局级 `<Script>` 与 GSC 验证 meta |

§3 的结论基于三家服务商脚本的固定加载/上报形态，不依赖站内实现细节；站内实际注入情况的核对项与本次输入限制见 §6。

## 3. 逐脚本结论

### 3.1 gtag（googletagmanager.com/gtag/js）

- 加载：经典 no-cors `<script>`，脚本本身不依赖 cookies。
- 上报：collect 请求为 cors 模式，Google 收集端点返回 `access-control-allow-origin: *`；另有 `sendBeacon` 与图片像素兜底。
- credentialless 下：加载与上报均不受阻断，事件照常上报。
- require-corp 回退：script 标签补 `crossorigin="anonymous"`；图片像素（no-cors 图片需 CORP）为残余风险点，必要时改为仅 sendBeacon。

### 3.2 Cloudflare Insights beacon（static.cloudflareinsights.com/beacon.min.js）

- 加载：经典 no-cors 脚本；上报：POST 至 Cloudflare 收集端点（同源 `/cdn-cgi/rum` 或 cloudflareinsights.com，均无凭据需求）。
- credentialless 下：无需改动，事件照常上报。
- require-corp 回退：script 标签补 `crossorigin="anonymous"`。

### 3.3 plausible（plausible.io/js/script.js）

- 加载：`defer` 经典脚本（no-cors）；上报：POST `/api/event`（返回 `access-control-allow-origin: *`，plausible 本身即面向跨源嵌入设计）。
- credentialless 下：无需改动，事件照常上报。
- require-corp 回退：script 标签补 `crossorigin="anonymous"`。

### 3.4 Search Console 验证

- HTML 文件验证（`/google*.html`）：由 Google 抓取服务器直接 HTTPS 拉取，不是浏览器导航，完全不受 COOP/COEP 影响；文件经 Workers ASSETS 同源返回。
- `<meta name="google-site-verification">` 与 DNS 验证：同样不经浏览器 COEP 检查。
- 结论：GSC 验证资源照常可访问，无需改动。

## 4. 兼容加载策略决策矩阵

| COEP 策略 | gtag | CF beacon | plausible | 所需源码改动 |
| --- | --- | --- | --- | --- |
| `credentialless`（现行） | 维持现状 | 维持现状 | 维持现状 | 无 |
| `require-corp`（回退） | `crossorigin="anonymous"` | `crossorigin="anonymous"` | `crossorigin="anonymous"` | 三处 script 注入各补一个属性 |

require-corp 回退时的机械改法（next/script 会把额外属性原样透传到 script 标签）：

```tsx
<Script
  src="https://www.googletagmanager.com/gtag/js?id=G-XXXXXXX"
  strategy="afterInteractive"
  crossorigin="anonymous"
/>
```

附注：

- 三家 CDN 均对匿名（CORS 模式）请求返回 `ACAO: *`，`crossorigin="anonymous"` 在两种策略下都是安全写法；若后续实测任一加载失败，按本矩阵补属性即可。
- 不识别 `credentialless` 的浏览器（如当前 Safari）会忽略该头、按无 COEP 处理：统计照常、`crossOriginIsolated=false`、多线程 WASM 暂不生效但功能不受损；支持的浏览器（Chromium 系、Firefox 127+）获得隔离与多线程。
- 风险备注（属登录/响应头任务范围，此处仅记录）：`COOP: same-origin` 会把跨源弹窗的 `window.opener` 置空，若 Google 登录使用弹窗流程需改为重定向或同源中转。

## 5. 实测记录（验证协议）

本文件落盘时不伪造任何未执行的浏览器实测；下表为验证协议与记录表，状态列由部署预览后的真实访问回填：

| # | 验证项 | 方法 | 预期 | 状态 |
| --- | --- | --- | --- | --- |
| V1 | COOP/COEP 响应头 | `curl -sI` 首页与主要内页 | `COOP: same-origin` + `COEP: credentialless` | 待部署预览后回填 |
| V2 | crossOriginIsolated | 支持 credentialless 的浏览器控制台 | `true`（多线程 WASM 生效） | 待回填 |
| V3 | gtag 事件 | Network：gtag/js 加载 + collect 请求 | 无 COEP/CORS 阻断，2xx | 待回填 |
| V4 | CF beacon 事件 | Network：beacon.min.js 加载 + 上报 POST | 2xx | 待回填 |
| V5 | plausible 事件 | Network：script.js 加载 + `/api/event` | 202 | 待回填 |
| V6 | GSC 验证资源 | 直接 GET `/google*.html` / 检查验证 meta | 200 且内容匹配 | 待回填 |
| V7 | 无付费云 API | 依赖与配置静态审查（本轮基准） | 无第三方统计/云推理依赖，免费功能全端侧 | 通过（本轮静态审查：package.json 依赖无统计/云推理 SDK；wrangler.toml 注释标明 REPLICATE_API_TOKEN 等密钥尚未连接） |

## 6. 本次排查的输入限制与后续动作

- 本轮代理运行的仓库快照（基准 b3f9a59551a4）仅载入 next.config.ts、package.json、tsconfig.json、wrangler.toml（索引另含 package-lock.json）；§2 清单所列六个注入点源文件未包含在快照中。
- 因此本轮未对站点源码做任何「猜测式」改动：在现行 credentialless 策略下按 §3/§4 本就无需属性改动（空改动即正确结果）；若后续源码核对确认某脚本以 module/worker 或带凭据方式加载、或策略回退 require-corp，按 §4 决策矩阵补 `crossorigin="anonymous"`（相关路径均在任务可写范围内），并在 §5 表回填实测状态。
- 若源码核对确认三家均未实际注入，§3 结论按空满足（无脚本即无阻断），并在 §5 对应行记录 N/A。
- 不动拆页成果与工具核心逻辑；未启用任何付费云 API。

## 7. 结论

1. 现行 `COEP: credentialless` 下三家第三方统计无需代码改动，事件照常上报（§3、§4）。
2. Search Console 验证不受 COOP/COEP 影响（§3.4）。
3. 唯一需要补 `crossorigin="anonymous"` 的触发条件是策略回退 `require-corp`，改法已固化为 §4 决策矩阵。
4. 本次任务实际落盘产物即本审计文档；V1–V6 实测状态由部署预览后的真实访问回填（§5）。