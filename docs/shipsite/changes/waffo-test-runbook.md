# Waffo 测试环境接通 runbook — preview 密钥绑定 · test 店四商品 · 测试卡全流程

> 任务 task_303e7524a1ff41e9bfea · 审计基准 commit `b28c70053d31`（默认分支 head）· 2026-12-20
> 执行人：站长。配套脚本 `scripts/waffo-test-ops.mjs`（幂等、零依赖、密钥只走环境变量）。
> 冻结令照旧：本单**零站内代码改动**——只新增本 runbook 与该运维脚本，页面/结账组件/backend/wrangler.toml 一律未动。
> 关联：正式环境（live 密钥、live 店四商品、正式结账实测）见 `docs/shipsite/changes/waffo-live-runbook.md`，本单只管 preview/test 半张。

## 0. 一页结论（先读这个）

1. 测试环境与正式完全同构：`/api/pay/status`、`/api/pay/checkout`、`/api/pay/webhook` 是同一份代码（backend/api.mjs），只是预览 Worker（`SHIPSITE_ENVIRONMENT=preview`）读 **test** 密钥对 `PAYMENT_TEST_MERCHANT_ID` + `PAYMENT_TEST_PRIVATE_KEY`（backend/util.mjs `waffoCredentials`）。接通测试环境 = 绑 3 个 secret（§1）+ test 店四商品（§2）+ 注册 test webhook（§3）+ 测试卡实测（§4），**不需要任何站内代码改动**。
2. 与 live runbook 的一处差异：webhook 接收端**已在仓库代码内**——基准 `b28c70053d31` 的 backend/api.mjs 已含 `POST /api/pay/webhook`（验签读 `WAFFO_WEBHOOK_TEST_PUBLIC_KEY`；未绑时如实回 503 `webhook_not_configured`）。live runbook §3 P3「接收端不在仓库」写于该路由合并之前，测试环境以本单为准。所以顺序固定：**先绑密钥（§1）→ 再注册 webhook（§3）→ 再发 test event**，顺序反了接收端会先吃 503。
3. 商品 id = plan id 逐字（backend/api.mjs `productIdForPlan`，无第二张映射表）：`pro` / `pro-annual` / `studio` / `studio-annual`；test 价目与定价页一致（§2.2 表）；测试结账不产生真实扣款。
4. 脚本幂等：可反复运行直到回执全 ok/skip；每步先读后写，已建好的商品跳过不改，绝不重建、绝不改 id。先 `--dry-run` 看清将发出的请求再实跑。

## 1. T1 · preview 密钥绑定（站长执行）—— 状态：⬜ 全部未绑（wrangler.toml preview 段注释原文 None is connected yet）

| 步骤 | 命令（仓库根目录执行） | 值的来源 | 验收 | 状态 |
|---|---|---|---|---|
| T1.1 | `npx wrangler secret put PAYMENT_TEST_MERCHANT_ID --env preview` | Waffo **test** merchant id（与 live 同一张 12-20 工单回执的 test 配套签发；别用 live 的） | secret 列表出现该键 | ⬜ |
| T1.2 | `npx wrangler secret put PAYMENT_TEST_PRIVATE_KEY --env preview` | Waffo **test** API key（与 T1.1 同店配套） | secret 列表出现该键 | ⬜ |
| T1.3 | `npx wrangler secret put WAFFO_WEBHOOK_TEST_PUBLIC_KEY --env preview` | Waffo test webhook 验签公钥（§3 注册前必须先绑，否则接收端 503） | secret 列表出现该键 | ⬜ |
| T1.4 | `curl -sS https://prj-5b5219ab0a0138730e4436e1-wat.shipsite-preview.dev/api/pay/status` | — | 返回下方「期望值」，keysBound 翻 true | ⬜ |

T1.4 期望值（逐字）：

```json
{"ready":true,"keysBound":true,"products":["pro","pro-annual","studio","studio-annual"]}
```

说明：

- `wrangler secret put` 对已部署 Worker 立即生效，`/api/pay/status` 是无状态读取，绑完即翻转，**无需重新部署**。
- 若该托管 Worker 不在站长可直接 wrangler 的账号里，同名同值由平台在工单内代执行，状态列照常打勾。
- wrangler.toml preview 段的密钥名注释没列 `WAFFO_WEBHOOK_TEST_PUBLIC_KEY`（注释写于 webhook 路由合并前）；以 backend/api.mjs 代码为准绑定（T1.3）。
- live 段的 `PAYMENT_MERCHANT_ID` / `PAYMENT_PRIVATE_KEY` 与本节无关，别绑错环境。

## 2. T2 · test 店四商品创建并发布 —— 状态：⬜

### 2.1 首选：跑脚本（幂等，实跑已包含 §3 的 webhook 注册）

推荐不进 shell 历史的输参方式：

```bash
read -rsp 'test merchant id: ' PAYMENT_TEST_MERCHANT_ID; echo
read -rsp 'test API key:     ' PAYMENT_TEST_PRIVATE_KEY; echo
export PAYMENT_TEST_MERCHANT_ID PAYMENT_TEST_PRIVATE_KEY

node scripts/waffo-test-ops.mjs --dry-run   # 先看将发出的请求，不实发
node scripts/waffo-test-ops.mjs             # 实跑；可反复运行直到回执全 ok/skip
```

（也可单行 `PAYMENT_TEST_MERCHANT_ID=… PAYMENT_TEST_PRIVATE_KEY=… node scripts/waffo-test-ops.mjs`；密钥只走环境变量，脚本不落盘、不打印。）

回执每行含义：`ok` = 这步刚做完 · `skip` = 早已就绪（幂等跳过）· `fail` = 按行内说明手工处理后再跑 · `info` = 只读旁证（预览 /api/pay/status）。脚本会核对已存在商品的名称/计费/价格，不一致报 `exists but differs` —— 去 Waffo 后台改参数，**永远不改 id**。

若 Waffo 拒绝 intro 字段，脚本自动退回「不带 intro」创建并在回执标 `created WITHOUT intro`（见 §2.3）。若接口路径/字段名与工单回执不符，脚本会带 HTTP 状态与错误码大声失败（不会半建）：按报错改脚本里的 `productPayload()`（字段名只集中在这一个函数），或直接走 §2.2 手工清单。

### 2.2 兜底：Waffo 后台手工清单（平台接口读不到 test 库存时，照此逐行建）

四个都建在 **test 店**（test merchant 下）；`product_id` 逐字等于 plan id（含连字符，不加前后缀）；发布状态必须 **publish**（草稿不能结账）：

| product_id（逐字） | 商品名 | 计费类型 | 价格 | 首月 intro | 目标状态 | 当前状态 |
|---|---|---|---|---|---|---|
| `pro` | Pro | 订阅 · 月付（interval=month） | 12 USD/月 | 6 USD 首月（仅新客第一期）。**若 Waffo 无 intro 字段：不填，按 12 USD/月 建，并在回执写明「Waffo 不支持 intro」** | published | ⬜ |
| `pro-annual` | Pro Annual | 订阅 · 年付（interval=year） | 120 USD/年 | — | published | ⬜ |
| `studio` | Studio | 订阅 · 月付 | 29 USD/月 | — | published | ⬜ |
| `studio-annual` | Studio Annual | 订阅 · 年付 | 290 USD/年 | — | published | ⬜ |

规则与 live runbook §3 P2 相同：以后改价**不要改 id**（站点按 id 找商品，没有映射表可改）。

### 2.3 intro 备注与文案一致性

若 test 店只能按 $12/月 建（无 intro），站内 pro 按钮文案仍是「$6 first month」——测试环境无真实扣款，但口径要与正式店一致：要么等 Waffo/平台支持 intro 再补，要么由站长授权改文案（`site/lib/plans.ts` + `content/pricing.json` + `site/lib/paywall-copy.ts`）。**属站内代码改动，冻结令期间只到预览、等站长发话。**

## 3. T3 · test webhook 注册 —— 状态：⬜

前置：T1.3 已绑（未绑时接收端对一切交付回 503 `webhook_not_configured`，注册了也过不了验签）。§2.1 实跑已含本步（回执 `webhook (test)` 行为 ok/skip 即可打勾）；手工注册用同一参数：

| 步骤 | 操作 | 验收 | 状态 |
|---|---|---|---|
| T3.1 | 在 Waffo 后台为 **test** 店注册 webhook，URL = `https://prj-5b5219ab0a0138730e4436e1-wat.shipsite-preview.dev/api/pay/webhook`（仓库内已有该接收路由，backend/api.mjs；验签头 `x-waffo-signature`，读 `WAFFO_WEBHOOK_TEST_PUBLIC_KEY`） | 后台显示 webhook 已建、指向该 URL | ⬜ |
| T3.2 | 事件订阅至少含「支付成功 / 订阅生效」。接收端认的事件名（backend/api.mjs `WAFFO_FULFILLMENT_EVENT_TYPES`）：payment.succeeded / payment.success / payment.paid / payment.completed / charge.succeeded / invoice.paid / checkout.completed / subscription.activated / subscription.created / subscription.resumed / subscription.renewed。脚本默认订阅 `payment.succeeded, subscription.activated, subscription.renewed`（环境变量 `WAFFO_TEST_WEBHOOK_EVENTS` 可覆盖） | 订阅保存成功 | ⬜ |
| T3.3 | Waffo 后台发送 test event | 接收端应答 2xx（未命中履约事件名也回 2xx `ignored`，属正常）；§5 查预览 D1 出现/更新 paid 行（meta 带 `"test":true`） | ⬜ |

## 4. T4 · 测试卡购买全流程（站长执行步骤与期望结果）—— 状态：⬜ 未开始

| 步骤 | 操作 | 期望结果（不过即不打勾） | 状态 |
|---|---|---|---|
| T4.1 | 开预览定价页 `https://prj-5b5219ab0a0138730e4436e1-wat.shipsite-preview.dev/pricing/`，依次点四个按钮（Get Pro — $6 first month / Get Pro Annual / Get Studio / Get Studio Annual） | 每次都见转发页注明「This is a test checkout — no real money moves」并自动进 Waffo **test** 结账页；商品名/价/计费与 §2.2 表逐项一致；不出现「Checkout isn't open quite yet」（=§1 未做）也不出现 product_not_found（=§2 未做） | ⬜ |
| T4.2 | 用 Waffo 测试卡对最便宜一档 `pro`（首月 $6）走完支付并返回站点 | 支付成功、正常返回站点，全程无真实扣款 | ⬜ |
| T4.3 | 用 §5 命令查预览 D1 | orders 出现一行 `status='paid'`、meta 带 `"test":true` 且 `provider_payment` 有值；plans 行 tier='pro'、billing_period='month'、`renews_at`≈购买日+31 天 | ⬜ |
| T4.4 | 幂等重放检查（可选）：让同一支付引用的 webhook 再交付一次 | 接收端应答 2xx `{"ok":true,"applied":false,"duplicate":true}`，orders 仍只有一行 paid（backend/api.mjs 去重护栏） | ⬜ |
| T4.5 | KYB 检查点：若结账 502 且 Worker 日志 `waffo_checkout_rejected` 含 403/KYB | **如实标注「只差 KYB 过审」，不算失败**；test 店过审后从 T4.1 重测 | ⬜ |

### 报错速查（test 环境）

| 现象 | 含义 | 回哪步 |
|---|---|---|
| `/api/pay/status` `keysBound:false`；结账 503「Checkout isn't open quite yet」 | test 密钥未绑 | §1 T1.1/T1.2 |
| 结账 404 `product_not_found` | test 店缺该 id 的已发布商品 | §2 |
| webhook 503 `webhook_not_configured` | `WAFFO_WEBHOOK_TEST_PUBLIC_KEY` 未绑 | §1 T1.3 |
| webhook 401 `invalid_signature` | 交付未过验签（公钥不配套/非本店） | §1 T1.3 |
| 店铺读取 `site not found` | test 店未开通或未与 test merchant id 绑定 | Waffo 工单开 test 店（live runbook §3 P0 的 test 版） |
| 结账 502，日志含 403/KYB | KYB 未过审 | T4.5，如实标注 |
| 结账 504 | Waffo 不可达 | 稍后重试 |
| 结账页开了但价格/名称不对 | 商品参数与 §2.2 不符 | Waffo 后台改参数（勿改 id） |

## 5. 回执核对命令（预览 D1 watermark-db-staging，`a453257a-06ba-4dbf-9ca1-1be73f2bd9d7`）

```bash
npx wrangler d1 execute DB --env preview --remote --command 'SELECT * FROM orders ORDER BY updated_at DESC LIMIT 5;'
npx wrangler d1 execute DB --env preview --remote --command 'SELECT * FROM plans ORDER BY updated_at DESC LIMIT 5;'
```

判定：orders 的 paid 行 `provider_payment` 有值且 meta.test=true；plans 行 tier / billing_period 与所购一致；`renews_at`≈购买日 +31 天（月付）/ +365 天（年付）。webhook 履约写库只依赖 §1/§3（接收端已在仓库内，本环境无需再等平台确认）。

## 6. 环境 × 商品 × 状态总表（回执口径，照此抄给站长）

| 环境 | product_id | 名称 | 计费 | 价格 | 首月 intro | 目标状态 | 当前状态 |
|---|---|---|---|---|---|---|---|
| test（preview） | `pro` | Pro | 订阅·月付 | 12 USD/月 | 6 USD 首月 | published | ⬜ |
| test（preview） | `pro-annual` | Pro Annual | 订阅·年付 | 120 USD/年 | — | published | ⬜ |
| test（preview） | `studio` | Studio | 订阅·月付 | 29 USD/月 | — | published | ⬜ |
| test（preview） | `studio-annual` | Studio Annual | 订阅·年付 | 290 USD/年 | — | published | ⬜ |
| live（正式） | 同 id/名/价（同 §2.2 表） | — | — | — | — | published | ⬜ 见 waffo-live-runbook.md §3 P2 |

说明：本表是「平台接口始终读不到 Waffo 库存」时手工操作清单的 **test 半张**；live 半张在 `waffo-live-runbook.md` §3 P2，两处拼起来即完整的环境×商品×状态清单。

## 7. 本单代码边界（冻结令遵守声明）

- 只新增两个文件：`scripts/waffo-test-ops.mjs`（独立运维脚本，零依赖、不 import 站内代码）与本 runbook；站点页面、结账组件、backend、worker、wrangler.toml 一律未动，默认分支站点行为零变化。
- 脚本密钥只走环境变量（`PAYMENT_TEST_MERCHANT_ID` / `PAYMENT_TEST_PRIVATE_KEY`），不读不写任何文件、不打印；仓库内不落任何密钥值。
- 实际的 secret 绑定、test 店操作、webhook 注册与测试卡购买由站长/平台按本 runbook 执行；本单不宣称这些已完成。
