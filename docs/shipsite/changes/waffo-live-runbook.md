# Waffo 收款接通 runbook — production / preview 后台手工操作清单

> 任务 task_4943b21cb32c42c485f1 · 审计基准 commit `7ec56462d25b`（默认分支 head，与线上一致）· 2026-12-20
> 执行人：站长。每一步都带「状态」列（⬜ 待执行 / ✅ 完成 / ⚠️ 受阻），执行完打勾。
> 冻结令 `orq_m1lqsi` 照旧：本单**不改站内代码、不合并、不上线**，以下全部为平台/后台手工操作。
> 关联：站长 12-20 Waffo 工单（live 密钥、四商品、webhook、结账实测）；恢复销售单 orq_mwozgh（价格页四档按钮已上线实测可见）。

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

### P3 · webhook 注册与验签 —— 状态：⚠️ 待平台确认接收端后再注册
- 验签公钥 secret：`WAFFO_WEBHOOK_PROD_PUBLIC_KEY`（P1.3）。
- 注册 URL：⚠️ **先向平台确认履约接收端**。当前仓库代码没有任何 webhook 接收路由——`backend/api.mjs` 只有 contact / events / pay/status / pay/checkout 四组路由，`/api/pay/webhook` 现在会 404；api.mjs 头注释声明「商品、密钥对、webhook 注册由平台 out-of-band 提供」。平台确认接收端 URL 且能写本站 D1（orders/plans 表）之后，再在 Waffo 后台注册；**平台确认前不要把 webhook 指到站点域名**。若平台确认接收端不在平台侧，按 §5 第 2 条开代码任务（冻结令期间等站长发话）。
- [ ] P3.1 注册 webhook（URL = 平台确认的接收端），事件订阅至少含「支付成功 / 订阅生效」。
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

### T3 · 测试回调 —— 状态：⬜ 待平台确认
- wrangler.toml 只给正式列了 `WAFFO_WEBHOOK_PROD_PUBLIC_KEY`，preview 段没有对应密钥名；若 Waffo test 回调也要验签，先向平台要密钥名（形如 `WAFFO_WEBHOOK_TEST_PUBLIC_KEY`）再绑。接收端缺口与 §3 P3 相同。

### T4 · 测试购买全流程 —— 状态：⬜ 未开始
| 步骤 | 操作 | 判定 | 状态 |
|---|---|---|---|
| T4.1 | 预览 pricing 页点四个购买按钮 | 转发页注明「This is a test checkout — no real money moves」，自动进 Waffo test 结账页，商品命中（无 product_not_found） | ⬜ |
| T4.2 | Waffo 测试卡付款走完 | 无报错、正常返回站点 | ⬜ |
| T4.3 | §6 预览 D1 查询 | orders 出现 paid 回执行（依赖 T3/平台接收端，与 §3 P3 同一缺口） | ⬜ |

## 5. 代码侧结论（冻结令 orq_m1lqsi 遵守声明）
1. **本单零代码改动**：keysBound（secret 绑定）、四商品（Waffo 后台）、webhook 注册（平台侧）、结账路由（已在线）都不需要改仓库；审计未发现四商品定义漂移，不存在「必须改代码才能接通」的情形——因此没有做任何补丁，默认分支与线上一致（`7ec56462d25b`）。
2. 已知遗留（属「支付成功后的履约闭环」，不是「接通结账」，需站长发话后另开代码任务）：
   - webhook 履约接收端不在仓库内：`POST /api/pay/webhook` 现在会 404；`backend/util.mjs` 的 `applyPurchase` / `upsertUser`（写 plans 授权、orders 回执、purchase 事件）已备好但没有任何路由调用。若平台确认履约接收端不在平台侧，需在 `backend/api.mjs` 增加 `POST /api/pay/webhook`（验签 `WAFFO_WEBHOOK_PROD_PUBLIC_KEY` → 解析 Waffo 事件 → upsertUser + applyPurchase 写 D1）。涉及真实收款履约与 Waffo 事件/验签规范，冻结令期间不动；届时也**只推预览、不合并**。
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
