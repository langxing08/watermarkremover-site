# Waffo 收款接通 runbook — production / preview 后台手工操作清单

> 任务 task_4943b21cb32c42c485f1 · 审计基准 commit `7ec56462d25b`（默认分支 head，与线上一致）· 2026-12-20
> 执行人：站长。每一步都带「状态」列（⬜ 待执行 / ✅ 完成 / ⚠️ 受阻），执行完打勾。
> 冻结令 `orq_m1lqsi` 照旧：本单**不改站内代码、不合并、不上线**，以下全部为平台/后台手工操作。
> 关联：站长 12-20 Waffo 工单（live 密钥、四商品、webhook、结账实测）；恢复销售单 orq_mwozgh（价格页四档按钮已上线实测可见）。
> 本单（task_de213fa2b00f48149304）：新增 `scripts/waffo-live-ops.mjs`（live 四商品建/发布 + webhook 注册，幂等、密钥走环境变量、intro 不支持时明确回退）与 §9 执行面/人工清单；站内代码零改动，冻结令 `orq_m1lqsi` 照旧。
> 本单（task_f3eff642dc974f6f960a · 基准 commit `2e9cb07bc041`）：站长 12-26 通报 Waffo 正式环境收款已开通（KYB 已过审、生产解锁）。新增 §10：环境（preview/production）×商品（四档）×状态（在卖/密钥绑定/webhook）对照表、沙箱测试卡回归的到账核对（**成功页≠到账**）与 prod 实测落点格式；基准处 `site/lib/plans.ts` 四档已逐字在卖（enabled=true，价目=content/pricing.json，核对见 §10.0），本单站内代码零改动。

## 0. 一页结论（先读这个）

1. **keysBound=false 的根因**：正式 Worker `shipsite-site-prj-5b5219ab0a0138730e4436e1-wat` 上从未绑定 `PAYMENT_MERCHANT_ID` 和 `PAYMENT_PRIVATE_KEY`。判定代码在 `backend/util.mjs` 的 `waffoCredentials()`：两个都非空才算已绑定；wrangler.toml preview 段注释原文即「None is connected yet」，正式段只列了密钥名。绑定即翻转，**无需改代码、无需重新部署**。
2. **Waffo 店铺读取 site not found 的根因**：Waffo 侧 live 店铺尚未开通/绑定到本站。checkout 建会话与平台读库存都用 `PAYMENT_MERCHANT_ID` 作请求头 `x-waffo-merchant` 定位店铺——店铺不存在，或密钥对与店铺不配套（混用别家的 merchant id + key），都会报 site not found。先做 §3 的 P0。
3. **product_not_found 的根因**：站点把 plan id 逐字当作 Waffo 商品 id（`pro` / `pro-annual` / `studio` / `studio-annual`，见 `backend/api.mjs` 的 `productIdForPlan()`，没有第二张映射表）；店里没有这几个 id 的**已发布（publish）**商品就报这个错。按 §3 P2 / §4 T2 建。
4. **商品目录核对结果**：`site/lib/plans.ts`（PLANS，站点唯一目录）＝ `backend/util.mjs` 的 `tierCatalogue()` / `planPeriodMeta()` ＝ `content/pricing.json` schema offers，四商品的 id/名称/价格/计费**完全一致，无漂移**。`lib/site-config.json` 里**没有** `demandCatalog` 字段——工单所说 demandCatalog 即 plans.ts 及其 util.mjs 镜像；`/api/pay/status` 返回的 `products` 就是平台建商品的依据清单（`sellableProducts()` = PLANS 中 enabled 且非 free 的 id）。
5. **接通 keysBound、建商品、开结账页不需要任何站内代码改动**——本单零补丁，默认分支未动。唯一遗留：webhook 履约接收端不在仓库代码内（`/api/pay/webhook` 现在会 404），见 §3 P3 与 §5。

## 1. 审计链路（代码事实，供对照）

### 1.1 /api/pay/status 的 keysBound 从哪来
- 路由 `backend/api.mjs payStatusRoute()`：`keysBound = Boolean(waffoCredentials(env).configured)`；`ready = keysBound && products.length > 0`。只读、无 DB、无 provider 调用，永远 200 JSON。
- `waffoCredentials()`（backend/util.mjs）：`SHIPSITE_ENVIRONMENT === "preview"` 时读 `PAYMENT_TEST_MERCHANT_ID` + `PAYMENT_TEST_PRIVATE_KEY`；否则（production）读 `PAYMENT_MERCHANT_ID` + `PAYMENT_PRIVATE_KEY`。
- 注意：`products` 来自本地 PLANS，与 Waffo 店无关——`ready:true` 只说明「密钥已绑 + 代码里有四个可卖档」，**不代表商品已在 Waffo 建好**；商品命中要等真实结账才验证。

### 1.2 checkout 建会话的完整路径
定价页按钮 → `GET /api/pay/checkout?plan=<id>` → `normalizePlan` 折叠拼写（`pro_monthly`、`pro_yearly` 等也认）→ `productIdForPlan`：**product id = plan id** → `waffoCredentials` 取本环境密钥：
- 未绑定 → 503 `payment_not_connected`（浏览器看到 HTML 页「Checkout isn't open quite yet」）——不会误报 product_not_found；
- 已绑定 → `POST https://api.waffo.com/v1/checkout/sessions`，请求头 `authorization: Bearer <key>` 与 `x-waffo-merchant: <merchant id>`，请求体 `{ product_id, success_url: <站点根>, cancel_url: <站点根> }`；
- Waffo 回 product_not_found → 404（detail 形如「Waffo has no production product for pro yet」）；回其它错误 → 502（Worker 日志 `waffo_checkout_rejected` 带错误码，KYB 403 在这里看）；回 URL 必须是 https 且 `waffo.com` / `*.waffo.com` 域（开放重定向防护），否则按 502 处理；
- 浏览器访客经一个小 HTML 转发页自动跳 Waffo hosted checkout（站点 Worker 从不回发请求时计算出的 3xx Location）。

### 1.3 报错 ↔ 根因 ↔ 操作 对照
| 报错 | 出现处 | 根因 | 回哪一步 |
|---|---|---|---|
| `keysBound:false` | /api/pay/status | 本环境两个支付 secret 没绑 | §3 P1 / §4 T1 |
| `site not found` | 平台读 Waffo 库存 / 建会话 | live 店铺未开通或未与 merchant id 绑定 | §3 P0 |
| `product_not_found` | 建会话（keys 已绑后） | 店内缺该 id 的已发布商品 | §3 P2 / §4 T2 |
| 502 + 日志错误码含 403/KYB | 建会话 | 店铺 KYB 未过审 | §3 P4.4：如实报告「只差 KYB 过审」 |

## 2. 商品目录一致性核对（工单所指 demandCatalog vs plans）

### 2.1 四商品对照（审计于 commit 7ec56462d25b）
| plan id | plans.ts PLANS | util.mjs tierCatalogue() | util.mjs planPeriodMeta() | pricing.json offers | 一致性 |
|---|---|---|---|---|---|
| `pro` | 名 Pro，$12/月，首月 $6（introPriceFirstMonthUsd=6） | month / $12 + intro_offer{first_period_price, $6} | month / $12 | $12 | ✅ |
| `pro-annual` | 名 Pro Annual，$120/年 | year / $120（≈$10/月） | year / $120 | $120 | ✅ |
| `studio` | 名 Studio，$29/月 | month / $29 | month / $29 | $29 | ✅ |
| `studio-annual` | 名 Studio Annual，$290/年 | year / $290（≈$24.17/月） | year / $290 | $290 | ✅ |

说明：plans.ts 年付卡上的 `pricePerMonthUsd`（12/29）是「该档月付牌价」，供对比与省额行计算；年实收以 `pricePerYearUsd`（120/290）为准，util.mjs 两处与 pricing.json 记的都是年实收——这不是漂移。

### 2.2 结论与两个备注
- **无不一致**，不需要为目录改代码。Waffo 商品名建议逐字用站内显示名（Pro / Pro Annual / Studio / Studio Annual），结账页才与定价页对得上。
- `lib/site-config.json` **没有** `demandCatalog` 字段（审计确认）；目录唯一来源是 `site/lib/plans.ts`，`/api/pay/status.products` 即平台建商品的依据。
- **intro 回退**：若 Waffo publish-product 不支持首月优惠字段，`pro` 按 $12/月 原价创建发布，并在状态列与给站长的回执写明「Waffo 不支持 intro」。此时站内「$6 first month」文案与实收 $12 不符（按钮承诺 $6、首期实收 $12），需站长二选一：等 Waffo/平台支持 intro 再补，或授权改站内文案（`site/lib/plans.ts` + `content/pricing.json` + `site/lib/paywall-copy.ts`）——属代码改动，冻结令期间只到预览。

## 3. production 操作清单（正式站 watermarkrm.com）

正式 Worker：`shipsite-site-prj-5b5219ab0a0138730e4436e1-wat`（wrangler.toml `[env.production]`；域名 watermarkrm.com / www.watermarkrm.com）。密钥值一律取自站长 12-20 Waffo 工单回执的 **live** 配套签发。命令在仓库根目录（有 wrangler.toml 处）执行；若该托管 Worker 不在站长可直接 wrangler 的账号里，则同名同值由平台在工单内代执行，状态列照常打勾。

### P0 · Waffo live 店铺开通与绑定 —— 状态：⬜（当前店铺读取报 site not found）
- [ ] P0.1 在 Waffo 后台/工单确认 live 店铺已为本站开通，绑定域名 `watermarkrm.com`；取配套签发的 live merchant id、live API key、webhook 验签公钥——三者必须同店配套，混用别家的必报 not found。
- [ ] P0.2 验收：平台侧再读店铺不再报 site not found；把 KYB 状态记录在案（KYB 未过审不挡 P1/P2，只挡 P4 实测，见 P4.4）。

### P1 · 密钥绑定（wrangler secret put）—— 状态：⬜ 全部未绑（12-20 实测 keysBound=false）
| 步骤 | 命令 | 值的来源 | 验收 | 状态 |
|---|---|---|---|---|
| P1.1 | `npx wrangler secret put PAYMENT_MERCHANT_ID --env production` | Waffo live merchant id（P0.1） | secret 列表出现该键 | ⬜ |
| P1.2 | `npx wrangler secret put PAYMENT_PRIVATE_KEY --env production` | Waffo live API key（P0.1） | secret 列表出现该键 | ⬜ |
| P1.3 | `npx wrangler secret put WAFFO_WEBHOOK_PROD_PUBLIC_KEY --env production` | Waffo webhook 验签公钥（P0.1，P3 用） | secret 列表出现该键 | ⬜ |
| P1.4 | `curl -sS https://watermarkrm.com/api/pay/status` | — | 返回下方「期望值」，keysBound 翻 true | ⬜ |

P1.4 期望值（逐字）：
```json
{"ready":true,"keysBound":true,"products":["pro","pro-annual","studio","studio-annual"]}
```
说明：`wrangler secret put` 对已部署 Worker 立即生成新版本生效，`/api/pay/status` 是无状态读取，绑定后立刻翻转，无需重新部署。本单**不需要**动 `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`（登录路由已移除）与 `REPLICATE_API_TOKEN`（云端精修，结账链路不读）——wrangler.toml 注释里列了它们，但收款接通不依赖。

### P2 · Waffo live 店四商品创建并发布（publish-product）—— 状态：⬜ 全部未创建
四个都建在 **live 店**；`product_id` 必须逐字等于 plan id（含连字符，不要加前后缀）；发布状态必须 publish（草稿不能结账）。字段名以 Waffo publish-product 表单/工单回执为准，下表为语义参数：

| 步骤 | product_id（逐字） | 商品名 | 计费类型 | 价格 | 首月 intro | 状态 |
|---|---|---|---|---|---|---|
| P2.1 | `pro` | Pro | 订阅 · 月付（interval=month） | 12 USD/月 | 6 USD 首月（仅新客第一期，之后 $12/月）。**若 Waffo 无 intro 字段：不填，按 $12/月 创建，并在回执写明「Waffo 不支持 intro」** | ⬜ |
| P2.2 | `pro-annual` | Pro Annual | 订阅 · 年付（interval=year） | 120 USD/年 | — | ⬜ |
| P2.3 | `studio` | Studio | 订阅 · 月付 | 29 USD/月 | — | ⬜ |
| P2.4 | `studio-annual` | Studio Annual | 订阅 · 年付 | 290 USD/年 | — | ⬜ |

验收：四商品在店内均为 published。以后改价**不要改 id**——站点按 id 找商品，没有映射表可改。

### P3 · webhook 注册与验签 —— 状态：⬜ 待注册（接收端已在库内）
- 验签公钥 secret：`WAFFO_WEBHOOK_PROD_PUBLIC_KEY`（P1.3）。未绑定时 `POST /api/pay/webhook` 会如实回 503 `webhook_not_configured`，先绑（P1.3）再注册。
- 注册 URL：`https://watermarkrm.com/api/pay/webhook` —— 接收端已在仓库内：上一单合并的 `backend/api.mjs` `payWebhookRoute`（验签 → upsertUser + applyPurchase 写 D1）。本节早先「先向平台确认接收端、`/api/pay/webhook` 会 404」的整段警告**作废**；线上 serving 以合并部署为准。
- 事件订阅：至少含「支付成功 / 订阅生效」；脚本按 `backend/api.mjs` 识别的全集订阅（payment.succeeded / payment.success / payment.paid / payment.completed / charge.succeeded / invoice.paid / checkout.completed / subscription.activated / created / resumed / renewed），多余事件被接收端 2xx 忽略，安全。
- 注册方式二选一：**首选**跑 `scripts/waffo-live-ops.mjs`（幂等、自动保存注册回执，见 §9.1）；或在 Waffo 后台按 §9.2 手工填同一 URL。
- [ ] P3.1 注册 webhook（URL = 上行），注册后把回执 JSON 粘贴进 §9.1 的回执位。
- [ ] P3.2 验收：Waffo 后台发送 test event → 接收端应答 2xx → §6 查询 D1 orders 出现/更新 paid 行。

### P4 · live 结账实测与验收判定 —— 状态：⬜ 未开始
| 步骤 | 操作 | 判定（不过即不打勾） | 状态 |
|---|---|---|---|
| P4.1 | 开 https://watermarkrm.com/pricing/ 逐个点四个按钮（`/api/pay/checkout?plan=pro`、`?plan=pro-annual`、`?plan=studio`、`?plan=studio-annual`；按钮文案 Get Pro — $6 first month / Get Pro Annual / Get Studio / Get Studio Annual） | 每个都经转发页自动进 waffo.com 结账页；商品名/价格/计费与 §3 P2 表一致；不出现「Checkout isn't open quite yet」（=keys 没绑）、不出现 product_not_found（=商品缺） | ⬜ |
| P4.2 | 全流程付款：建议用最便宜一档 `pro`（首月 $6）真实付款走完一次（Waffo live 若支持测试卡则用测试卡），支付成功返回站点 | 支付成功页正常；P3 通了则 §6 查询 orders 出现 status='paid'、plans 行 tier/billing_period 正确 | ⬜ |
| P4.3 | 退款按 /refund-policy/ 办理 | 退款成功，留痕 | ⬜ |
| P4.4 | KYB 检查点：若建会话/打开结账页被 403 拦、Worker 日志 `waffo_checkout_rejected` 指向 KYB 未过审 | **如实报告「只差 KYB 过审」，不算失败**；Waffo 后台过审后从 P4.1 重测 | ⬜ |

## 4. preview 操作清单（测试环境）

预览 Worker：`shipsite-site-prj-5b5219ab0a0138730e4436e1-wat-preview`（wrangler.toml `[env.preview]`）；host `https://prj-5b5219ab0a0138730e4436e1-wat.shipsite-preview.dev`；D1 `watermark-db-staging`（`a453257a-06ba-4dbf-9ca1-1be73f2bd9d7`）。密钥值用工单回执的 **test** 配套签发。

### T1 · 密钥绑定 —— 状态：⬜ 全部未绑（wrangler.toml 注释原文 None is connected yet）
| 步骤 | 命令 | 验收 | 状态 |
|---|---|---|---|
| T1.1 | `npx wrangler secret put PAYMENT_TEST_MERCHANT_ID --env preview` | secret 列表出现 | ⬜ |
| T1.2 | `npx wrangler secret put PAYMENT_TEST_PRIVATE_KEY --env preview` | secret 列表出现 | ⬜ |
| T1.3 | `curl -sS https://prj-5b5219ab0a0138730e4436e1-wat.shipsite-preview.dev/api/pay/status` | `ready:true`、`keysBound:true`、products 四个（与 §3 P1.4 期望值相同） | ⬜ |

### T2 · test 店四商品 —— 状态：⬜ 未核对
- 在 Waffo **test 店**（test merchant 下）建与 §3 P2 完全相同 id/名称/价格/计费的四商品，发布状态 publish（测试结账不产生真实扣款）；若平台 test 店已自动建，逐项核对后打勾。
- [ ] T2.1 四商品在 test 店核对/创建并发布。
- 验收：预览点购买不再 product_not_found（与 T4.1 一并验证）。

### T3 · 测试回调 —— 状态：⬜ 待绑定
- 接收端缺口已消除：`POST /api/pay/webhook` 已在仓库内（上一单合并）；preview 验签密钥名以 `backend/api.mjs` `webhookKeys()` 为准、逐字为 `WAFFO_WEBHOOK_TEST_PUBLIC_KEY`：`npx wrangler secret put WAFFO_WEBHOOK_TEST_PUBLIC_KEY --env preview`。未绑定时该路由如实回 503，不影响结账本身。
- test webhook 注册 URL 与 §3 P3 同形、换成 preview host：`https://prj-5b5219ab0a0138730e4436e1-wat.shipsite-preview.dev/api/pay/webhook`（`scripts/waffo-live-ops.mjs` 只管 live 店，test 店注册在 Waffo 后台按本行 URL 手工填）。

### T4 · 测试购买全流程 —— 状态：⬜ 未开始
| 步骤 | 操作 | 判定 | 状态 |
|---|---|---|---|
| T4.1 | 预览 pricing 页点四个购买按钮 | 转发页注明「This is a test checkout — no real money moves」，自动进 Waffo test 结账页，商品命中（无 product_not_found） | ⬜ |
| T4.2 | Waffo 测试卡付款走完 | 无报错、正常返回站点 | ⬜ |
| T4.3 | §6 预览 D1 查询 + 回站核权益 | orders 出现本笔 paid 回执行（`provider_payment` 有值、meta 带 `"test":true`）且 plans 权益行 tier/billing_period 与所购一致；回站成功页不作到账依据——**成功页≠到账**，逐步核 §10.2 | ⬜ |

## 5. 代码侧结论（冻结令 orq_m1lqsi 遵守声明）
1. **本单零代码改动**：keysBound（secret 绑定）、四商品（Waffo 后台）、webhook 注册（平台侧）、结账路由（已在线）都不需要改仓库；审计未发现四商品定义漂移，不存在「必须改代码才能接通」的情形——因此没有做任何补丁，默认分支与线上一致（`7ec56462d25b`）。
2. 已知遗留（属「支付成功后的履约闭环」，不是「接通结账」，需站长发话后另开代码任务）：
   - ~~webhook 履约接收端不在仓库内~~ **已消除（上一单合并）**：`POST /api/pay/webhook` 已落在 `backend/api.mjs`（`payWebhookRoute`：验签 `WAFFO_WEBHOOK_PROD_PUBLIC_KEY` / `WAFFO_WEBHOOK_TEST_PUBLIC_KEY` → upsertUser + applyPurchase 写 D1），本文早先「会 404」的描述作废。本单（task_de213fa2b00f48149304）补的是运维面：新增 `scripts/waffo-live-ops.mjs`（live 建品/发布 + webhook 注册，幂等、密钥走环境变量、不改价），不改任何站内行为。
   - intro 不受支持时的文案回退（§2.2）同样属代码改动，同一冻结约束。
3. 仓库当前**没有 /orders 页面**（付费时代的账号/订单面已随登录路由一并移除，site-config routes 无此路由）；「/orders 留下站点回执」以 D1 `orders` 表 `status='paid'` 行为准（§6 命令），或按平台如另提供的订单面板查看。

## 6. 回执核对命令（D1）
```bash
# 正式（watermark-db-production，4b8a0786-e652-4beb-9765-0e1569ba159b）
npx wrangler d1 execute DB --env production --remote --command 'SELECT * FROM orders ORDER BY updated_at DESC LIMIT 5;'
npx wrangler d1 execute DB --env production --remote --command 'SELECT * FROM plans ORDER BY updated_at DESC LIMIT 5;'

# 预览（watermark-db-staging，a453257a-06ba-4dbf-9ca1-1be73f2bd9d7）
npx wrangler d1 execute DB --env preview --remote --command 'SELECT * FROM orders ORDER BY updated_at DESC LIMIT 5;'
npx wrangler d1 execute DB --env preview --remote --command 'SELECT * FROM plans ORDER BY updated_at DESC LIMIT 5;'
```
判定：orders 出现本次购买行且 `status='paid'`（`provider_payment` 有值）；plans 行 tier / billing_period 与所购一致；`renews_at` ≈ 购买日 +31 天（月付）/ +365 天（年付）。

## 7. 实测报错速查
| 现象 | 含义 | 回哪步 |
|---|---|---|
| /api/pay/status `keysBound:false` | secret 未绑 | §3 P1 / §4 T1 |
| 结账 503「Checkout isn't open quite yet」 | 同上 | 同上 |
| 结账 404 `product_not_found` | 店内缺该 id 的已发布商品 | §3 P2 / §4 T2 |
| 店铺读取 `site not found` | live 店铺未开通/绑定 | §3 P0 |
| 结账 502，日志 `waffo_checkout_rejected` 含 403/KYB | KYB 未过审 | 如实报告「只差 KYB 过审」，不判失败 |
| 结账 504 | Waffo 不可达 | 稍后重试 |
| 结账页开了但价格/名称不对 | 商品参数与 §3 P2 表不符 | 在 Waffo 后台改商品参数（勿改 id） |

## 8. 接线核对与部署后验证（task_1c3ca2f59d2c47b887e1 · 基准 commit `b28c70053d31`）

### 8.1 接线审计结论（代码事实，零代码改动）
- `backend/util.mjs waffoCredentials()`：`SHIPSITE_ENVIRONMENT === "preview"` → 读 `PAYMENT_TEST_MERCHANT_ID` + `PAYMENT_TEST_PRIVATE_KEY`；其余（production）→ 读 `PAYMENT_MERCHANT_ID` + `PAYMENT_PRIVATE_KEY`。两环境的读取名与 wrangler.toml 注释列出的 secret 名逐字一致，无占位符、无交叉误绑。
- `backend/api.mjs payStatusRoute()`：`keysBound = Boolean(waffoCredentials(env).configured)`——两个 secret 都非空即 `configured=true`，`ready = keysBound && products.length > 0`。该路由只读 env，无 DB、无 provider 调用，密钥绑定后立即返回 keysBound=true。
- `worker.mjs` 不直接读任何支付密钥，所有 /api/* 经 `handleApiRequest` 进入 api.mjs。`wrangler.toml` 的 `[vars]` 只放非敏感的 `NEXT_PUBLIC_SITE_URL` / `SHIPSITE_ENVIRONMENT`（后者正是 waffoCredentials 的环境开关）；支付密钥按 Workers 约定走 `wrangler secret put`，不写入 toml 明文——secret 不在 toml 里不是漏配。
- 因此接线本身无缺陷：正式站 keysBound=false 是「live secret 尚未 put 到正式 Worker」的运维缺口（§3 P1），绑定即翻转。本单只把 wrangler.toml 两段注释更新为如实指向本节与 §3 P1 / §4 T1（移除过时的「None is connected yet」声明），不改任何代码与配置值。
- 未宣称已部署或已验证线上：以下命令由站长/平台在合并部署后执行。

### 8.2 部署后验证命令
```bash
# 正式 Worker secret 清单：应出现 PAYMENT_MERCHANT_ID 与 PAYMENT_PRIVATE_KEY
# （P1.3 后再加 WAFFO_WEBHOOK_PROD_PUBLIC_KEY；GOOGLE_* / REPLICATE_* 与收款链路无关）
npx wrangler secret list --env production

# 预览 Worker secret 清单：应出现 PAYMENT_TEST_MERCHANT_ID 与 PAYMENT_TEST_PRIVATE_KEY
npx wrangler secret list --env preview

# /api/pay/status 期望输出（正式，P1 绑定后，逐字）：
curl -sS https://watermarkrm.com/api/pay/status
# {"ready":true,"keysBound":true,"products":["pro","pro-annual","studio","studio-annual"]}

# /api/pay/status 期望输出（预览，T1 绑定后，同一期望值）：
curl -sS https://prj-5b5219ab0a0138730e4436e1-wat.shipsite-preview.dev/api/pay/status
```

判定：secret list 出现对应两键且 /api/pay/status 返回上述 JSON，即接线完成。`wrangler secret put` 对已部署 Worker 立即生成新版本生效，无需另行部署。若 secret list 已有两键而 keysBound 仍为 false，才属接线/环境标签问题，回报平台复查。

## 9. live 四商品建品/发布与 webhook 注册（task_de213fa2b00f48149304 · 基准 commit `d23c63d027e3`）

上一单合并后生产仍未接通：正式站 `/api/pay/status` 报 keysBound=false、平台读 Waffo 库存报 `waffo_site_not_found`、四商品未创建。本节是本单的执行与回执面——绑密钥（§3 P1）、建品、注册 webhook 全是平台/后台操作，**不改任何站内代码**，冻结令 `orq_m1lqsi` 照旧。

### 9.1 首选路径：运行 `scripts/waffo-live-ops.mjs`（幂等，自动保存注册回执）
- 密钥只从环境变量读（`PAYMENT_MERCHANT_ID` / `PAYMENT_PRIVATE_KEY`，即 §3 P1.1/P1.2 绑定的同名 live 配套），脚本内不落任何密钥值；脚本只写回执文件与终端输出，不改仓库其它文件（回执 JSON 默认写 `docs/shipsite/changes/waffo-live-ops-receipt.json`，`--out` 可改路径）：

```bash
# 先只读预检（验证密钥/店铺可达、报告四商品现状，不做任何写操作）：
PAYMENT_MERCHANT_ID=… PAYMENT_PRIVATE_KEY=… node scripts/waffo-live-ops.mjs --dry-run
# 真跑（建/发布四商品 + 注册 webhook）：
PAYMENT_MERCHANT_ID=… PAYMENT_PRIVATE_KEY=… node scripts/waffo-live-ops.mjs
```

- 行为约定：启动时先与 `site/lib/plans.ts` 比对四商品（名称/价格/计费/intro），不一致即拒跑（以 plans.ts 为准）；先查后建，create 回 already-exists、publish 回 already-published 一律按已完成处理——**重复运行不重复建品**；价格不一致只在回执标注、后台改价勿改 id（§7），绝不静默改价。
- intro 回退：若 Waffo 拒绝首月优惠字段，`pro` 按 $12/月 原价创建发布，终端与回执都写明「Waffo 不支持 intro」（衔接 §2.2 的文案二选一；冻结令期间相关改动只到预览）。
- 退出码：0 成功 · 1 出错（缺密钥/目录漂移/API 失败）· 2 受阻（`waffo_site_not_found` / 403 Store not approved → 转 §9.2；site not found 先回 §3 P0）。
- **webhook 注册回执位（站长执行后回填）**——回执 = 收据文件的 `webhook.receipt` 字段，粘贴于此：⬜ 待回填

```json
（脚本成功注册后，把 docs/shipsite/changes/waffo-live-ops-receipt.json 的 webhook 段粘贴到这里）
```

### 9.2 人工清单（环境 = live × 商品 × 状态）—— 脚本受阻或站长选后台操作时逐行执行
| 环境 | product_id（逐字） | 商品名 | 价格 | 计费周期 | 首月 intro | 目标状态 | 当前状态 |
|---|---|---|---|---|---|---|---|
| live | `pro` | Pro | 12 USD/月 | month | 6 USD 首月；后台无 intro 字段则不填、按 $12/月 建并在工单注明「Waffo 不支持 intro」 | published | ⬜ |
| live | `pro-annual` | Pro Annual | 120 USD/年 | year | — | published | ⬜ |
| live | `studio` | Studio | 29 USD/月 | month | — | published | ⬜ |
| live | `studio-annual` | Studio Annual | 290 USD/年 | year | — | published | ⬜ |
| live | webhook 注册 | — | — | — | — | URL = `https://watermarkrm.com/api/pay/webhook`，事件 = 支付成功 + 订阅生效（全集见 §3 P3）；回执贴 §9.1 回执位 | ⬜ |

执行注意（与 §3 一致）：product_id 逐字等于 plan id（含连字符，勿加前后缀）；发布状态必须 publish（草稿不能结账）；读店报 site not found 先做 §3 P0；被 403 Store not approved 挡住属 KYB——其余各项就位后如实标注「只差 KYB 过审」，过审后从 §3 P4.1 重测；改价只改参数、勿改 id（§7）。

## 10. 环境×商品×状态对照表与沙箱回归（task_f3eff642dc974f6f960a · 基准 commit `2e9cb07bc041`）

站长 12-26 通报（经 ZCode 转达）：Waffo 正式环境收款已成功开通（KYB 已过审、生产解锁），此前因 KYB 停在 needs_owner 的生产开通与上架工单继续执行。本节把 §3/§4/§9 的操作面收拢为一张 环境×商品×状态 对照表（含「在卖 / 密钥绑定 / webhook」三个状态字段），并补入沙箱测试卡回归的到账核对步骤——回站成功页不作到账依据（**成功页≠到账**），以 D1 回执与权益行为准。

### 10.0 站内接线与目录核对（本基准 `2e9cb07bc041` 的代码事实，零改动）
- **目录**：`site/lib/plans.ts` PLANS 的 `pro` / `pro-annual` / `studio` / `studio-annual` 四档全部 `enabled: true`、checkout href 逐字 `/api/pay/checkout?plan=<id>`；价格与 `content/pricing.json` offers 一一对应（pro $12/月＋首月 $6、pro-annual $120/年、studio $29/月、studio-annual $290/年），权益与 `backend/util.mjs` 的 `tierCatalogue()` / `planPeriodMeta()` 一致（300/300/1000/1000 cloud refinings，batch 10/10/50/50）。`sellableProducts()`（backend/api.mjs）即由该 PLANS 过滤 enabled 非 free 得出——正式版价格合约已在卖且仅在卖这四档。**`nothing_for_sale` 指向 Waffo live 店内无在卖商品（§10.1「在卖」列全待核对），不是站内目录缺档**。
- **接线**：`backend/util.mjs waffoCredentials()` production（非 preview）读 `PAYMENT_MERCHANT_ID` + `PAYMENT_PRIVATE_KEY`；`backend/api.mjs webhookKeys()` production 读 `WAFFO_WEBHOOK_PROD_PUBLIC_KEY`——与 §3 P1 三条命令、`scripts/waffo-live-ops.mjs` 的环境变量名逐字一致；test 键（`PAYMENT_TEST_*` / `WAFFO_WEBHOOK_TEST_PUBLIC_KEY`）只出现在 preview 路径与 §4 T1/T3，未泄漏进生产路径。
- **访客落点**：未登录访客点任一购买按钮 → `/api/pay/checkout?plan=<id>` 经转发页自动进 Waffo 托管收银台；站点按开放重定向红线从不回计算出的 3xx Location（§1.2；构建检查 verify-served-no-location-writes 强制），通报中的「302/303」以最终落点在 waffo.com 收银台为准。开通前的 503「Checkout isn't open quite yet」（密钥未绑）/ 404 product_not_found（商品缺）都不是内部错误，按 §1.3/§7 回对应步骤。

### 10.1 环境 × 商品 × 状态对照表（核销后照此抄给站长）
| 环境 | product_id | 商品名 | 价格 / 计费 | 在卖（published） | 密钥绑定 | webhook |
|---|---|---|---|---|---|---|
| production | `pro` | Pro | 12 USD/月，首月 6 USD | ⬜ §3 P2.1 / §9 | ⬜ P1.1/P1.2 | ⬜ P1.3 + P3 |
| production | `pro-annual` | Pro Annual | 120 USD/年 | ⬜ §3 P2.2 / §9 | ⬜ 同上 | ⬜ 同上 |
| production | `studio` | Studio | 29 USD/月 | ⬜ §3 P2.3 / §9 | ⬜ 同上 | ⬜ 同上 |
| production | `studio-annual` | Studio Annual | 290 USD/年 | ⬜ §3 P2.4 / §9 | ⬜ 同上 | ⬜ 同上 |
| preview（test） | `pro` | Pro | 12 USD/月，首月 6 USD | ⬜ §4 T2 | ⬜ T1.1/T1.2（test 对） | ⬜ T1.3 + T3 |
| preview（test） | `pro-annual` | Pro Annual | 120 USD/年 | ⬜ §4 T2 | ⬜ 同上 | ⬜ 同上 |
| preview（test） | `studio` | Studio | 29 USD/月 | ⬜ §4 T2 | ⬜ 同上 | ⬜ 同上 |
| preview（test） | `studio-annual` | Studio Annual | 290 USD/年 | ⬜ §4 T2 | ⬜ 同上 | ⬜ 同上 |

填表口径（逐格打勾的判据，不接受口头「应该好了」）：
- **在卖** = 该 id 在对应店内存在且 published（production=live 店，preview=test 店）；四档缺一补一，店里多出的其它商品按站长 12-26 指示下架/删除；product_id 逐字等于 plan id（勿加前后缀），改价勿改 id（§7）；价格/计费与 §2.1 逐字一致。
- **密钥绑定** = 对应环境 `/api/pay/status` 返回 keysBound:true（期望 JSON 见 §3 P1.4 / §4 T1.3；production = `PAYMENT_MERCHANT_ID`/`PAYMENT_PRIVATE_KEY`，preview = `PAYMENT_TEST_*` 对）。
- **webhook** = 对应环境已注册接收 URL 且 test event 收到 2xx（production `https://watermarkrm.com/api/pay/webhook`，验签键 `WAFFO_WEBHOOK_PROD_PUBLIC_KEY`，§3 P3.2；preview 同形 preview-host URL，验签键 `WAFFO_WEBHOOK_TEST_PUBLIC_KEY`，§4 T3.3）。

### 10.2 沙箱（preview/test）回归：测试卡购买 → 回站 → 到账核对
1. 按 §4 T1–T3 就绪后，preview 定价页点 `Get Pro — $6 first month`（最便宜一档）用 Waffo 测试卡走完支付（按钮与结账页逐步判定见 §4 T4.1–T4.2）。
2. 支付完成回站：浏览器落回站点只证明结账链路通；**成功页≠到账**，到此为止什么都不算数，继续第 3、4 步。
3. `/orders` 回执核验：仓库没有 /orders 页面（§5.3），站点回执以 §6 预览 D1 查询为准——orders 出现本笔 `status='paid'` 行，`provider_payment` 有值、meta 带 `"test":true`。
4. 权益发放核验：同一查询里 plans 行 tier=`pro`、billing_period=`month`、`renews_at`≈购买日+31 天，且该行 user_id 对应下单邮箱的 users 行（upsertUser）；orders 回执 + plans 权益行两者齐备才算「发放到位」。幂等复验（可选）：同一支付引用重放 webhook，接收端应答 2xx `{"ok":true,"applied":false,"duplicate":true}` 且 orders 仍只有一行 paid（backend/api.mjs 去重护栏）。
5. 其余三档（pro-annual / studio / studio-annual）各点一次按钮确认结账页商品命中（§4 T4.1），不必逐档实付；production 完成开通后按 §3 P4 再实测一次。

### 10.3 prod 实测落点（完成后报站长）
报告 = ① §10.1 表核销后的抄送；② 未登录访客实测 `https://watermarkrm.com/api/pay/checkout?plan=pro`（其余三档同法）的落点：期望经转发页自动进 waffo.com 托管收银台，商品名/价/计费与 §10.1 一致；③ §10.2 沙箱回执行（orders id / payment ref / plans renews_at）。任何一格未过：报错 ↔ 根因 ↔ 回哪步见 §1.3 / §7，对应格不得打勾。
