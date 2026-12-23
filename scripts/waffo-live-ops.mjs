#!/usr/bin/env node
// scripts/waffo-live-ops.mjs — operator tool for the Waffo LIVE store
// (task_de213fa2b00f48149304). The site code deliberately leaves two steps
// out of band (backend/api.mjs header): provisioning the sellable products
// and registering the webhook. This script IS that out-of-band step, for the
// platform or the owner, with no secret ever written into the repo:
//
//   PAYMENT_MERCHANT_ID=<live merchant id> PAYMENT_PRIVATE_KEY=<live API key> \
//     node scripts/waffo-live-ops.mjs [--dry-run] [--out docs/shipsite/changes/waffo-live-ops-receipt.json]
//
// What a run does, in order:
//   1. Cross-checks its product table against site/lib/plans.ts (the
//      pricing page's source of truth) and refuses to touch the store on
//      any drift — pro $12/mo (+ $6 first-month intro), pro-annual $120/yr,
//      studio $29/mo, studio-annual $290/yr.
//   2. For each product: fetch → create if absent → publish unless already
//      published. Idempotent: an "already exists" create and an "already
//      published" publish both count as done, so re-running never
//      duplicates a product. Prices are never rewritten silently — a store
//      price that differs from plans.ts is flagged in the receipt for a
//      dashboard fix (ids must never change, runbook §7).
//   3. Registers the live webhook at https://watermarkrm.com/api/pay/webhook
//      (the POST /api/pay/webhook receiving route in backend/api.mjs,
//      verified with WAFFO_WEBHOOK_PROD_PUBLIC_KEY) unless the same URL is
//      already registered, keeping the provider's answer as the
//      registration receipt for runbook §9.1.
//
// Intro fallback: if Waffo rejects the first-month intro offer, `pro` is
// created at the full $12/month and the terminal output and receipt say
// explicitly that Waffo does not support intro (the change's documented
// fallback; reconciling the site's "$6 first month" copy then needs the
// owner's call — frozen, preview-only).
//
// Blocked store: on `waffo_site_not_found` or 403 "Store not approved"
// (KYB) the run stops before any further mutation, prints the exact
// dashboard checklist (docs/shipsite/changes/waffo-live-runbook.md §9.2)
// and exits 2 — the change's documented manual fallback.
//
// Receipt: JSON written to docs/shipsite/changes/waffo-live-ops-receipt.json
// (--out overrides). It never contains the private key; its webhook.receipt
// field is the registration receipt the runbook §9.1 slot wants pasted.
// Exit codes: 0 ok · 1 error (missing keys, catalog drift, API failure) ·
// 2 blocked (store not found / not approved).
//
// Wire-format assumptions are kept in one place on purpose: auth is the
// same Bearer key + x-waffo-merchant pair the site's checkout uses
// (createWaffoCheckoutSession in backend/api.mjs); product fields mirror
// the conventions the runbook §2.1 audit recorded (interval "month"/"year",
// intro_offer.first_period_price); money is minor units (cents). If the
// live schema differs, adjust waffoRequest / productPayload / toMinorUnits
// — nothing else touches the wire.

import { readFile, writeFile } from "node:fs/promises";

const WAFFO_API_BASE = (process.env.WAFFO_API_BASE ?? "https://api.waffo.com/v1").replace(/\/+$/, "");
// The live receiving endpoint that ships in backend/api.mjs (payWebhookRoute).
const WEBHOOK_URL = (process.env.WAFFO_WEBHOOK_URL ?? "https://watermarkrm.com/api/pay/webhook").replace(/\/+$/, "");
const DEFAULT_RECEIPT_PATH = "docs/shipsite/changes/waffo-live-ops-receipt.json";

// Money on the wire is minor units (cents) — the payment-API convention. If
// a store receipt shows whole dollars instead, change only this line and
// re-run: existing products are flagged in the receipt, never re-priced.
const toMinorUnits = (usd) => Math.round(usd * 100);

// The four sellable products, exactly the enabled non-free tiers of
// site/lib/plans.ts. verifyCatalogMatchesPlans() re-reads that file at
// startup and fails the run if the two ever drift, so this table cannot
// silently diverge from the pricing page the visitor sees.
const CATALOG = [
  { id: "pro", name: "Pro", interval: "month", priceUsd: 12, introUsd: 6 },
  { id: "pro-annual", name: "Pro Annual", interval: "year", priceUsd: 120 },
  { id: "studio", name: "Studio", interval: "month", priceUsd: 29 },
  { id: "studio-annual", name: "Studio Annual", interval: "year", priceUsd: 290 },
];

// Event subscription for the webhook registration: the full fulfillment
// vocabulary backend/api.mjs understands (WAFFO_FULFILLMENT_EVENT_TYPES).
// Extra events are safe — the receiving route acknowledges and ignores
// anything that is not a money event.
const WEBHOOK_EVENTS = [
  "payment.succeeded", "payment.success", "payment.paid", "payment.completed", "charge.succeeded", "invoice.paid", "checkout.completed",
  "subscription.activated", "subscription.created", "subscription.resumed", "subscription.renewed",
];

// The note the change mandates when intro is rejected: only the full-price
// product exists, and the mismatch with the site's "$6 first month" copy is
// flagged for the owner's decision, never resolved silently.
const INTRO_UNSUPPORTED_NOTE =
  "Waffo 不支持 intro：已按 $12/月 原价创建发布，未加首月 $6。站内文案仍承诺「$6 first month」（首期将实收 $12），需站长决定：等 Waffo 支持 intro 后补，或授权改站内文案（plans.ts / pricing.json / paywall-copy.ts）——冻结令期间改动只到预览。";

/* ---------- catalog ↔ plans.ts gate ---------- */

// Reads site/lib/plans.ts next to this script and compares every CATALOG
// field against it (name, enabled, billing, month/year charge, intro).
// Returns null on match, a note when the file is unreadable (the run may
// then proceed on CATALOG alone; the receipt records the skipped check) and
// throws with a per-field diff on drift — plans.ts is the source of truth.
async function verifyCatalogMatchesPlans() {
  let source;
  try {
    source = await readFile(new URL("../site/lib/plans.ts", import.meta.url), "utf8");
  } catch {
    return "site/lib/plans.ts unreadable — catalog cross-check skipped (recorded in the receipt)";
  }
  const body = source.slice(Math.max(0, source.indexOf("export const PLANS")));
  const plans = new Map();
  for (const chunk of body.split(/(?=\n  \{)/)) {
    const id = chunk.match(/\bid:\s*"([^"]+)"/)?.[1];
    if (!id) continue;
    plans.set(id, {
      name: chunk.match(/\bname:\s*"([^"]+)"/)?.[1] ?? null,
      enabled: /\benabled:\s*true\b/.test(chunk),
      billing: chunk.match(/\bbilling:\s*"([^"]+)"/)?.[1] ?? null,
      pricePerMonthUsd: chunk.match(/\bpricePerMonthUsd:\s*(\d+)/)?.[1] ?? null,
      pricePerYearUsd: chunk.match(/\bpricePerYearUsd:\s*(\d+)/)?.[1] ?? null,
      introPriceFirstMonthUsd: chunk.match(/\bintroPriceFirstMonthUsd:\s*(\d+)/)?.[1] ?? null,
    });
  }
  const drift = [];
  for (const entry of CATALOG) {
    const plan = plans.get(entry.id);
    if (!plan) {
      drift.push(`${entry.id}: not found in plans.ts`);
      continue;
    }
    if (!plan.enabled) drift.push(`${entry.id}: disabled in plans.ts`);
    if (plan.name !== entry.name) drift.push(`${entry.id}: name "${plan.name}" ≠ catalog "${entry.name}"`);
    const expectedBilling = entry.interval === "year" ? "annual" : "monthly";
    if (plan.billing !== expectedBilling) drift.push(`${entry.id}: billing "${plan.billing}" ≠ "${expectedBilling}"`);
    // Monthly tiers charge pricePerMonthUsd; annual tiers charge
    // pricePerYearUsd (plans.ts keeps the tier's monthly list rate on annual
    // cards only for comparison lines — runbook §2.1).
    const charge = entry.interval === "year" ? plan.pricePerYearUsd : plan.pricePerMonthUsd;
    if (charge !== String(entry.priceUsd)) drift.push(`${entry.id}: charge ${charge} ≠ $${entry.priceUsd}/${entry.interval}`);
    const intro = plan.introPriceFirstMonthUsd ?? null;
    if (intro !== (entry.introUsd !== undefined ? String(entry.introUsd) : null)) {
      drift.push(`${entry.id}: intro ${intro ?? "none"} ≠ ${entry.introUsd ?? "none"}`);
    }
  }
  if (drift.length > 0) {
    throw new Error(`site/lib/plans.ts 与脚本商品目录不一致（以 plans.ts 为准，先对齐 CATALOG 再跑）：\n- ${drift.join("\n- ")}`);
  }
  return null;
}

/* ---------- Waffo client ---------- */

// One Waffo REST call with the same auth pair the site's checkout uses
// (createWaffoCheckoutSession in backend/api.mjs): Bearer API key plus the
// x-waffo-merchant store selector. Resolves { status, ok, payload } with the
// parsed JSON body (null for a non-JSON answer); network failures throw
// with kind "network".
async function waffoRequest(method, path, creds, body) {
  let response;
  try {
    response = await fetch(`${WAFFO_API_BASE}${path}`, {
      method,
      headers: {
        "content-type": "application/json",
        "authorization": `Bearer ${creds.apiKey}`,
        "x-waffo-merchant": creds.merchantId,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (error) {
    throw Object.assign(new Error(`Waffo API unreachable at ${WAFFO_API_BASE}: ${error?.message ?? error}`), { kind: "network" });
  }
  let payload = null;
  try { payload = await response.json(); } catch { /* empty or non-JSON body */ }
  return { status: response.status, ok: response.ok, payload };
}

// Short human-readable detail from an error payload, for messages/receipts.
function summarize(payload) {
  const code = payload?.error?.code ?? payload?.code ?? payload?.error;
  const message = payload?.error?.message ?? payload?.message;
  return [code, message].filter(Boolean).join(" ") || "(no detail)";
}

// Maps one failed call onto an enumerable kind. Order matters: the store
// blockers are matched before the generic not-found suffix, because
// `waffo_site_not_found` contains it.
function classifyFailure(result) {
  const code = String(result.payload?.error?.code ?? result.payload?.code ?? result.payload?.error ?? "").toLowerCase();
  const message = String(result.payload?.error?.message ?? result.payload?.message ?? "").toLowerCase();
  const blob = `${code} ${message}`;
  if (blob.includes("site_not_found") || blob.includes("site not found")) return "site-not-found";
  if (blob.includes("intro")) return "intro-unsupported";
  if (blob.includes("product_not_found") || blob.includes("not_found") || result.status === 404) return "not-found";
  if (result.status === 409 || blob.includes("already") || blob.includes("exist") || blob.includes("duplicate") || blob.includes("conflict")) return "already-exists";
  if (result.status === 403 || blob.includes("not approved") || blob.includes("kyb") || blob.includes("approv")) return "store-not-approved";
  return "error";
}

// The two store-level answers stop the whole run: nothing after them can
// succeed, and the change's documented fallback is the manual dashboard
// checklist (runbook §9.2).
class StoreBlockedError extends Error {
  constructor(kind, result) {
    super(kind === "site-not-found"
      ? `Waffo cannot resolve this merchant's store (waffo_site_not_found, status ${result.status}: ${summarize(result.payload)}) — the live store is not provisioned yet, or the key pair does not belong to PAYMENT_MERCHANT_ID`
      : `Waffo rejected the store as not approved (status ${result.status}: ${summarize(result.payload)}) — KYB review has not passed yet`);
    this.name = "StoreBlockedError";
    this.kind = kind;
    this.status = result.status;
  }
}

function fail(kind, result, context = "") {
  if (kind === "site-not-found" || kind === "store-not-approved") throw new StoreBlockedError(kind, result);
  const where = context ? ` [${context}]` : "";
  throw Object.assign(new Error(`Waffo call failed${where} (status ${result.status}, kind ${kind}): ${summarize(result.payload)}`), { kind });
}

/* ---------- products ---------- */

// The publish-product body, built only from the verified CATALOG entry.
// Field names mirror the conventions the runbook §2.1 audit recorded
// (interval "month"/"year", intro_offer.first_period_price); the price is
// minor units (cents). If the live schema differs, this is the one place to
// adjust.
function productPayload(entry, withIntro) {
  return {
    id: entry.id,
    name: entry.name,
    currency: "USD",
    interval: entry.interval,
    price: toMinorUnits(entry.priceUsd),
    ...(withIntro && entry.introUsd !== undefined ? { intro_offer: { first_period_price: toMinorUnits(entry.introUsd) } } : {}),
  };
}

// Create one product, handling the documented intro fallback: create with
// the intro offer first; when Waffo names "intro" in its rejection,
// re-create without it and report introSupported:false. An "already exists"
// answer is not an error — the product is simply already there.
async function createProduct(entry, creds) {
  const withIntro = await waffoRequest("POST", "/products", creds, productPayload(entry, true));
  if (withIntro.ok) return { created: true, introSupported: true };
  const kind = classifyFailure(withIntro);
  if (kind === "already-exists") return { created: false, alreadyExists: true, introSupported: null };
  if (kind === "intro-unsupported" && entry.introUsd !== undefined) {
    const withoutIntro = await waffoRequest("POST", "/products", creds, productPayload(entry, false));
    if (withoutIntro.ok) return { created: true, introSupported: false };
    fail(classifyFailure(withoutIntro), withoutIntro, `create ${entry.id} without intro`);
  }
  fail(kind, withIntro, `create ${entry.id}`);
}

// Fetch → create → publish one product, idempotently, and return its
// receipt row. Throws StoreBlockedError when the store itself is the
// problem; every other failure throws with its kind for the run's error path.
async function ensureProduct(entry, creds, { dryRun }) {
  const row = {
    id: entry.id,
    name: entry.name,
    price_usd: entry.priceUsd,
    interval: entry.interval,
    intro_usd: entry.introUsd ?? null,
    created: false,
    published: false,
    intro_supported: entry.introUsd !== undefined ? null : true,
    store_status: null,
    store_price: null,
    action: "",
    note: "",
  };

  // 1. Already in the store?
  const found = await waffoRequest("GET", `/products/${encodeURIComponent(entry.id)}`, creds);
  if (found.ok) {
    const data = found.payload?.data ?? found.payload ?? {};
    row.store_status = typeof data.status === "string" ? data.status.toLowerCase() : null;
    if (typeof data.price === "number") {
      row.store_price = data.price;
      if (data.price !== toMinorUnits(entry.priceUsd)) {
        row.note = data.price === entry.priceUsd
          ? `店内价格为整元 ${data.price}（脚本按分计价，预期 ${toMinorUnits(entry.priceUsd)}）——计价单位假设可能不符，核对后只调 toMinorUnits 再跑`
          : `店内价格 ${data.price} 与 plans.ts 基准 ${toMinorUnits(entry.priceUsd)}（分）不一致——在 Waffo 后台改价（勿改 id），见 runbook §7`;
      }
    }
    if (entry.introUsd !== undefined) {
      row.note = row.note
        ? `${row.note}；intro 是否生效未知（商品已存在）——以结账页实收核对首月 $6（runbook §3 P4.1）`
        : "intro 是否生效未知（商品已存在）——以结账页实收核对首月 $6（runbook §3 P4.1）";
    }
  } else {
    const kind = classifyFailure(found);
    if (kind !== "not-found") fail(kind, found, `fetch ${entry.id}`);
    // 2. Create it.
    if (dryRun) {
      row.action = "dry-run：将 POST /products 创建";
    } else {
      const outcome = await createProduct(entry, creds);
      if (outcome.alreadyExists) {
        row.action = "已存在（create 回 already-exists，按幂等处理）";
      } else {
        row.created = true;
        row.action = "已创建";
        row.intro_supported = outcome.introSupported;
        if (outcome.introSupported === false) row.note = INTRO_UNSUPPORTED_NOTE;
      }
    }
  }

  // 3. Ensure published, unless the store already says so (both spellings).
  const isPublished = row.store_status === "publish" || row.store_status === "published";
  if (isPublished) {
    row.published = true;
  } else if (dryRun) {
    row.action = `${row.action || "已存在"}；dry-run：将 POST /products/${entry.id}/publish`;
  } else {
    const published = await waffoRequest("POST", `/products/${encodeURIComponent(entry.id)}/publish`, creds, {});
    if (!published.ok && classifyFailure(published) !== "already-exists") fail(classifyFailure(published), published, `publish ${entry.id}`);
    row.published = true;
  }

  if (!row.note) {
    row.note = !row.published
      ? "dry-run：未做任何写操作"
      : row.created
        ? "新建并已发布"
        : row.store_status
          ? "已在店内且已发布——幂等跳过建品"
          : "已在店内，补发布完成";
  }
  return row;
}

/* ---------- webhook ---------- */

// Register the live webhook, idempotently: an existing registration for the
// same URL short-circuits, an "already exists" create counts as registered,
// and the provider's full answer is kept as the registration receipt. The
// receiving route (POST /api/pay/webhook in backend/api.mjs) ignores events
// outside its fulfillment vocabulary, so subscribing to the full set is safe.
async function ensureWebhook(creds, { dryRun }) {
  const row = { url: WEBHOOK_URL, events: [...WEBHOOK_EVENTS], registered: false, action: "", receipt: null, note: "" };
  const list = await waffoRequest("GET", "/webhooks", creds);
  if (list.ok) {
    const entries = Array.isArray(list.payload) ? list.payload : Array.isArray(list.payload?.data) ? list.payload.data : [];
    const hit = entries.find((item) => String(item?.url ?? item?.target_url ?? item?.endpoint ?? "").replace(/\/+$/, "") === WEBHOOK_URL);
    if (hit) {
      row.registered = true;
      row.action = "已注册（同 URL 命中，幂等跳过）";
      row.receipt = hit;
      row.note = "已有同 URL 注册，未重复创建";
      return row;
    }
  } else {
    const kind = classifyFailure(list);
    if (kind === "site-not-found" || kind === "store-not-approved") fail(kind, list, "list webhooks");
    if (kind !== "not-found") row.note = `预检 GET /webhooks 失败（status ${list.status}，kind ${kind}）——直接注册，靠 already-exists 幂等`;
  }
  if (dryRun) {
    row.action = "dry-run：将 POST /webhooks 注册";
    row.note = row.note || "dry-run：未做任何写操作";
    return row;
  }
  const created = await waffoRequest("POST", "/webhooks", creds, { url: WEBHOOK_URL, events: WEBHOOK_EVENTS });
  if (!created.ok) {
    const kind = classifyFailure(created);
    if (kind === "already-exists") {
      row.registered = true;
      row.action = "已注册（create 回 already-exists，按幂等处理）";
      return row;
    }
    fail(kind, created, "register webhook");
  }
  row.registered = true;
  row.action = "已注册（新建）";
  row.receipt = created.payload; // ← 注册回执：粘贴回 runbook §9.1 的回执位
  return row;
}

/* ---------- run ---------- */

async function writeReceipt(path, receipt) {
  try {
    await writeFile(path, `${JSON.stringify(receipt, null, 2)}\n`, "utf8");
  } catch (error) {
    console.error(`回执写入 ${path} 失败（${error?.message ?? error}）——完整回执如下，请手工保存：\n${JSON.stringify(receipt, null, 2)}`);
  }
}

// The dashboard rows, identical to runbook §9.2 — printed so the operator
// has them in hand when the API path is blocked (the change's documented
// manual fallback).
function printManualChecklist() {
  console.error(
    "\n受阻转人工 —— Waffo 后台清单（环境=live × 商品 × 状态；详见 docs/shipsite/changes/waffo-live-runbook.md §9.2）：\n" +
    "  pro            Pro            12 USD/月   month  intro 6 USD 首月（后台无 intro 字段则不填并注明）→ published\n" +
    "  pro-annual     Pro Annual     120 USD/年  year   — → published\n" +
    "  studio         Studio         29 USD/月   month  — → published\n" +
    "  studio-annual  Studio Annual  290 USD/年  year   — → published\n" +
    `  webhook        URL = ${WEBHOOK_URL}（事件 = 支付成功 + 订阅生效，全集见 runbook §3 P3）→ 已注册`
  );
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const outIndex = args.indexOf("--out");
  const receiptPath = outIndex >= 0 && args[outIndex + 1] && !args[outIndex + 1].startsWith("--") ? args[outIndex + 1] : DEFAULT_RECEIPT_PATH;

  // Keys come from the environment only — nothing is ever hard-coded here.
  const merchantId = (process.env.PAYMENT_MERCHANT_ID ?? "").trim();
  const apiKey = (process.env.PAYMENT_PRIVATE_KEY ?? "").trim();
  if (!merchantId || !apiKey) {
    console.error("缺少密钥：请以  PAYMENT_MERCHANT_ID=<live merchant id> PAYMENT_PRIVATE_KEY=<live API key> node scripts/waffo-live-ops.mjs  运行（密钥只从环境变量读取；--dry-run 只读预检）");
    process.exitCode = 1;
    return;
  }
  const creds = { merchantId, apiKey };

  const receipt = {
    script: "scripts/waffo-live-ops.mjs",
    task: "task_de213fa2b00f48149304",
    run_at: new Date().toISOString(),
    environment: "live",
    api_base: WAFFO_API_BASE,
    merchant_id: merchantId,
    webhook_url: WEBHOOK_URL,
    dry_run: dryRun,
    catalog_check: null,
    products: [],
    webhook: null,
    blocked: null,
    error: null,
  };

  // Gate: never touch the store while the catalog and plans.ts disagree.
  try {
    receipt.catalog_check = await verifyCatalogMatchesPlans();
    console.log(receipt.catalog_check === null ? "✓ 商品目录与 site/lib/plans.ts 一致" : `⚠ ${receipt.catalog_check}`);
  } catch (error) {
    receipt.catalog_check = { matched: false, detail: String(error?.message ?? error) };
    receipt.error = "catalog_drift";
    await writeReceipt(receiptPath, receipt);
    console.error(`已停止（未改动 Waffo 店）：${error?.message ?? error}`);
    process.exitCode = 1;
    return;
  }

  try {
    for (const entry of CATALOG) {
      const row = await ensureProduct(entry, creds, { dryRun });
      receipt.products.push(row);
      console.log(`✓ ${entry.id}: ${row.action || (row.published ? "已在店内且已发布" : "dry-run：无写操作")}${row.note ? ` — ${row.note}` : ""}`);
    }
    receipt.webhook = await ensureWebhook(creds, { dryRun });
    console.log(`✓ webhook ${WEBHOOK_URL}: ${receipt.webhook.action || (receipt.webhook.registered ? "已注册" : "dry-run：无写操作")}`);
    if (receipt.webhook.registered && !dryRun) {
      console.log("注册回执在收据文件的 webhook.receipt 字段——粘贴回 docs/shipsite/changes/waffo-live-runbook.md §9.1 的回执位。");
    }
  } catch (error) {
    if (error?.kind === "site-not-found" || error?.kind === "store-not-approved") {
      receipt.blocked = { reason: error.kind, status: error.status, message: error.message, runbook: "docs/shipsite/changes/waffo-live-runbook.md §9.2" };
      await writeReceipt(receiptPath, receipt);
      console.error(`\n受阻，停止后续写操作：${error.message}`);
      printManualChecklist();
      console.error(`已完成步骤保留在回执中（${receiptPath}）。请按清单在 Waffo 后台人工操作：site not found → 先回 runbook §3 P0（店铺开通/绑定）；403 Store not approved → KYB，如实标注「只差 KYB 过审」。`);
      process.exitCode = 2;
      return;
    }
    receipt.error = String(error?.message ?? error);
    await writeReceipt(receiptPath, receipt);
    console.error(`\n执行失败：${error?.message ?? error}（回执已写入 ${receiptPath}）`);
    process.exitCode = 1;
    return;
  }

  await writeReceipt(receiptPath, receipt);
  console.log(`\n${dryRun ? "dry-run 结束（未做任何写操作）" : "完成"}。回执：${receiptPath}`);
}

main().catch((error) => {
  console.error(error?.stack ?? error);
  process.exitCode = 1;
});
