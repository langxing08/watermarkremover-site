#!/usr/bin/env node
// Waffo TEST-store operations for watermarkrm.com's preview environment.
//
// Idempotent by design: every step reads before it writes and skips work that
// is already done, so the script can be re-run until every receipt line reads
// ok or skip — nothing done is redone, nothing half-done gets duplicated.
// It performs exactly the two provider-side jobs the checkout path
// (backend/api.mjs) needs from the test environment:
//   1. create and publish the four sellable products in the Waffo TEST store
//      — the product id IS the plan id (productIdForPlan in backend/api.mjs,
//      there is no second mapping), prices mirrored from site/lib/plans.ts,
//      the same numbers the pricing page shows;
//   2. register the test webhook pointing at the preview worker's
//      POST /api/pay/webhook receiver (that route verifies deliveries with
//      WAFFO_WEBHOOK_TEST_PUBLIC_KEY — bind it first, test runbook §1/§3;
//      its accepted event vocabulary is WAFFO_FULFILLMENT_EVENT_TYPES there).
//
// Credentials come from the environment ONLY — PAYMENT_TEST_MERCHANT_ID and
// PAYMENT_TEST_PRIVATE_KEY, the same TEST pair the preview worker is given
// via `wrangler secret put … --env preview`. They are never read from or
// written to a file, and never printed, not even masked: diagnostics carry
// HTTP statuses and provider error codes, never request headers. The script
// only ever addresses the store that TEST pair points at — nothing here
// touches the live store, and test checkouts move no real money.
//
// Usage (repo root, Node ≥ 22, no dependencies — plain global fetch):
//   PAYMENT_TEST_MERCHANT_ID=… PAYMENT_TEST_PRIVATE_KEY=… \
//     node scripts/waffo-test-ops.mjs --dry-run    # print the calls, send none
//   PAYMENT_TEST_MERCHANT_ID=… PAYMENT_TEST_PRIVATE_KEY=… \
//     node scripts/waffo-test-ops.mjs              # apply — safe to re-run
//
// Optional environment overrides:
//   WAFFO_API_BASE            default https://api.waffo.com/v1
//   WAFFO_TEST_WEBHOOK_URL    default the preview worker's /api/pay/webhook
//   WAFFO_TEST_WEBHOOK_EVENTS comma-separated; default payment.succeeded,
//                             subscription.activated, subscription.renewed
//
// Exit codes: 0 every receipt line ok/skip · 1 missing credentials ·
// 2 at least one step failed (do the named manual step, then re-run).

const DEFAULT_API_BASE = "https://api.waffo.com/v1";
const DEFAULT_WEBHOOK_URL = "https://prj-5b5219ab0a0138730e4436e1-wat.shipsite-preview.dev/api/pay/webhook";
const DEFAULT_WEBHOOK_EVENTS = ["payment.succeeded", "subscription.activated", "subscription.renewed"];

// Mirrors site/lib/plans.ts (PLANS: enabled && id !== "free") — the same four
// ids /api/pay/status reports and /api/pay/checkout sells, at the same prices
// the pricing page shows. Audited equal to backend/util.mjs (tierCatalogue /
// planPeriodMeta) and content/pricing.json at base b28c7005. If plans.ts ever
// changes, change these lines to match BEFORE running: the Waffo product id
// is the plan id verbatim (hyphens included) and must never be renamed once
// created — price and name changes happen on the same id, here or in the
// dashboard. introFirstPeriodUsd is best-effort: when the provider rejects
// the intro field, the script retries once without it and says so on the
// receipt (the change's documented fallback: no intro → create at $12/mo).
const TEST_PRODUCTS = [
  { id: "pro", name: "Pro", interval: "month", priceUsd: 12, introFirstPeriodUsd: 6 },
  { id: "pro-annual", name: "Pro Annual", interval: "year", priceUsd: 120 },
  { id: "studio", name: "Studio", interval: "month", priceUsd: 29 },
  { id: "studio-annual", name: "Studio Annual", interval: "year", priceUsd: 290 },
];

const dryRun = process.argv.includes("--dry-run");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function readCredentials() {
  if (process.env.PAYMENT_MERCHANT_ID || process.env.PAYMENT_PRIVATE_KEY) {
    console.log("note: PAYMENT_MERCHANT_ID / PAYMENT_PRIVATE_KEY (the live pair's names) are set but ignored — this script only ever uses the TEST pair.");
  }
  const merchantId = (process.env.PAYMENT_TEST_MERCHANT_ID ?? "").trim();
  const apiKey = (process.env.PAYMENT_TEST_PRIVATE_KEY ?? "").trim();
  if (!merchantId || !apiKey) {
    console.error([
      "error: both PAYMENT_TEST_MERCHANT_ID and PAYMENT_TEST_PRIVATE_KEY must be set in the environment for this run.",
      "  The script reads credentials from the environment only — never from a file — and never prints them.",
      "",
      "  The same two values belong in the preview worker's secrets (owner, once per key; test runbook §1):",
      "    npx wrangler secret put PAYMENT_TEST_MERCHANT_ID --env preview",
      "    npx wrangler secret put PAYMENT_TEST_PRIVATE_KEY --env preview",
      "",
      "  Then run this script (repo root):",
      "    PAYMENT_TEST_MERCHANT_ID=… PAYMENT_TEST_PRIVATE_KEY=… node scripts/waffo-test-ops.mjs --dry-run",
    ].join("\n"));
    process.exit(1);
  }
  return { merchantId, apiKey };
}

// The create-product body, in exactly one place. Field names follow the
// snake_case vocabulary of the one Waffo call this repo already makes
// (checkout sessions send product_id / success_url / cancel_url —
// backend/api.mjs) and the owner's Waffo ticket's publish-product form:
// a subscription billed per `interval`, `price` in whole USD dollars,
// optional `intro_offer.first_period_price` for the first-period discount.
// If the dashboard's form names or units differ, adjust THIS function only —
// existence checks, publishing and the receipt are field-agnostic, and a
// mismatch fails loudly with the provider's error code (never a silent
// half-create). `--dry-run` prints every body before anything is sent.
function productPayload(product, { withIntro }) {
  const body = {
    product_id: product.id,
    name: product.name,
    type: "subscription",
    interval: product.interval,
    currency: "USD",
    price: product.priceUsd,
  };
  if (withIntro && product.introFirstPeriodUsd !== undefined) {
    body.intro_offer = { first_period_price: product.introFirstPeriodUsd };
  }
  return body;
}

// One Waffo API call. Request headers (the key among them) are never logged:
// on failure the caller sees the HTTP status and the provider's error
// code/detail only. One silent retry covers a network hiccup, a 429 or a
// 5xx; everything else fails that step loudly.
async function waffo(env, method, path, body) {
  const url = `${env.apiBase}${path}`;
  if (dryRun) {
    console.log(`[dry-run] ${method.padEnd(5)} ${url}${body ? `\n[dry-run]       body=${JSON.stringify(body)}` : ""}`);
    return { status: 200, ok: true, payload: {} };
  }
  let last = { status: 0, ok: false, payload: null };
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    let response;
    try {
      response = await fetch(url, {
        method,
        headers: {
          "content-type": "application/json",
          "authorization": `Bearer ${env.apiKey}`,
          "x-waffo-merchant": env.merchantId,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (error) {
      last = { status: 0, ok: false, payload: null, network: String(error?.message ?? error) };
      if (attempt < 2) { await sleep(2000); continue; }
      return last;
    }
    let payload = null;
    try { payload = await response.json(); } catch { /* non-JSON body stays null */ }
    last = { status: response.status, ok: response.status >= 200 && response.status < 300, payload };
    const transient = response.status === 429 || response.status >= 500;
    if (last.ok || !transient || attempt === 2) return last;
    await sleep(2000);
  }
  return last;
}

function errorCode(result) {
  const code = result.payload?.error?.code ?? result.payload?.code ?? result.payload?.error;
  return typeof code === "string" ? code.toLowerCase() : "";
}

function errorDetail(result) {
  if (result.network) return `network: ${result.network}`;
  const payload = result.payload;
  const detail = payload?.error?.message ?? payload?.message ?? payload?.detail ?? payload?.error;
  if (typeof detail === "string" && detail.length > 0) return detail.length > 160 ? `${detail.slice(0, 157)}…` : detail;
  if (payload && typeof payload === "object") {
    const text = JSON.stringify(payload);
    return text.length > 160 ? `${text.slice(0, 157)}…` : text;
  }
  return "(no body)";
}

// Tolerates the common list envelopes (a bare array, or data / products /
// items / results / webhooks): the script only needs id, name, interval,
// price and status off each item, and reports whatever it cannot read rather
// than guessing.
function listOf(payload) {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === "object") {
    for (const key of ["data", "products", "items", "results", "webhooks"]) {
      if (Array.isArray(payload[key])) return payload[key];
    }
  }
  return [];
}

function itemProductId(item) {
  return String(item.id ?? item.product_id ?? "").trim();
}

function isPublished(item) {
  const status = String(item.status ?? item.state ?? "").toLowerCase();
  if (status) return ["published", "active", "live"].includes(status);
  return item.published === true;
}

function observedInterval(item) {
  return String(item.interval ?? item.billing_interval ?? item.billing?.interval ?? item.plan?.interval ?? "").toLowerCase();
}

// → { usd } when the item exposes a confidently-USD (or cent-denominated)
// price, { raw } when a price field exists but its unit is unclear, null
// when there is no price field at all.
function observedPrice(item) {
  for (const key of ["price_usd", "priceUsd", "unit_price_usd"]) {
    const value = item[key];
    if (typeof value === "number" && Number.isFinite(value)) return { usd: value };
  }
  for (const key of ["unit_amount", "amount_cents", "price_cents"]) {
    const value = item[key];
    if (typeof value === "number" && Number.isFinite(value)) return { usd: value / 100 };
  }
  for (const key of ["price", "amount"]) {
    const value = item[key];
    if (typeof value === "number" && Number.isFinite(value)) return { raw: value };
  }
  return null;
}

function describeProduct(product) {
  const price = `$${product.priceUsd}/${product.interval === "year" ? "yr" : "mo"}`;
  const intro = product.introFirstPeriodUsd !== undefined ? ` · intro $${product.introFirstPeriodUsd} first period` : "";
  return `${product.name} · ${price}${intro}`;
}

async function publishProduct(env, productId) {
  const result = await waffo(env, "POST", `/products/${encodeURIComponent(productId)}/publish`, {});
  if (result.ok) return { ok: true };
  if (result.status === 404 || result.status === 405) {
    return { ok: false, manual: "no publish route on the API — set the product to published in the Waffo dashboard" };
  }
  return { ok: false, detail: `HTTP ${result.status} ${errorDetail(result)}` };
}

// One product, to its target state: created with the runbook's fields and
// published. Existing-and-correct products are skipped untouched; an
// existing product that differs is reported for a dashboard fix — ids are
// never renamed and existing products are never recreated (the site looks
// products up by id verbatim, so a rename or duplicate would break checkout).
async function ensureProduct(env, product, existing) {
  const found = Array.isArray(existing) ? existing.find((item) => itemProductId(item) === product.id) : undefined;
  if (found) {
    const problems = [];
    const checks = [];
    if (typeof found.name === "string" && found.name !== product.name) problems.push(`name "${found.name}" (want "${product.name}")`);
    const interval = observedInterval(found);
    if (interval && interval !== product.interval) problems.push(`interval "${interval}" (want "${product.interval}")`);
    const price = observedPrice(found);
    if (price?.usd !== undefined && Math.abs(price.usd - product.priceUsd) > 0.005) problems.push(`price $${price.usd} (want $${product.priceUsd})`);
    else if (price?.raw !== undefined) checks.push(`price field reads ${price.raw}, want $${product.priceUsd} — confirm its unit in the dashboard`);
    if (problems.length) return { status: "fail", detail: `exists but differs — fix in the Waffo dashboard (never change the id): ${problems.join("; ")}` };
    const suffix = checks.length > 0 ? `; ${checks.join("; ")}` : "";
    if (!isPublished(found)) {
      const published = await publishProduct(env, product.id);
      if (published.ok) return { status: "ok", detail: `existed unpublished → published now${suffix}` };
      return { status: "fail", detail: `existed unpublished and publish did not complete: ${published.detail ?? published.manual}${suffix}` };
    }
    return { status: "skip", detail: `already created and published${suffix}` };
  }
  // Not (or not certainly) present: create with the intro offer; on a 4xx
  // validation rejection retry once without intro and mark the receipt —
  // the documented fallback when Waffo has no intro field. A provider
  // "already exists" answer counts as present and goes straight to publish.
  let created = await waffo(env, "POST", "/products", productPayload(product, { withIntro: true }));
  let introNote = "";
  if (!created.ok && product.introFirstPeriodUsd !== undefined && created.status >= 400 && created.status < 500) {
    created = await waffo(env, "POST", "/products", productPayload(product, { withIntro: false }));
    introNote = " — created WITHOUT intro: the provider rejected the intro field; reconcile the $6-first-month promise (runbook §2.3)";
  }
  if (!created.ok) {
    const code = errorCode(created);
    if (code.includes("exist") || code.includes("duplicate") || code.includes("already")) {
      const published = await publishProduct(env, product.id);
      return published.ok
        ? { status: "ok", detail: "already existed (provider said so) → published" }
        : { status: "fail", detail: `already existed; publish did not complete: ${published.detail ?? published.manual}` };
    }
    return { status: "fail", detail: `create failed: HTTP ${created.status} ${errorDetail(created)}` };
  }
  const published = await publishProduct(env, product.id);
  if (published.ok) return { status: "ok", detail: `created and published${introNote}` };
  return { status: "fail", detail: `created but publish did not complete: ${published.detail ?? published.manual}${introNote}` };
}

// The test webhook, to its target state: registered once, pointing at the
// preview worker's receiver. Re-running skips when the URL is already
// listed; a provider duplicate answer counts as registered too.
async function ensureWebhook(env, url, events) {
  const list = await waffo(env, "GET", "/webhooks");
  if (list.ok) {
    const match = listOf(list.payload).find((item) => String(item.url ?? item.endpoint ?? item.target_url ?? "").trim() === url);
    if (match) return { status: "skip", detail: `already registered (id ${String(match.id ?? "unknown")})` };
  }
  const created = await waffo(env, "POST", "/webhooks", { url, events, description: "watermarkrm.com preview (Waffo TEST) fulfillment → POST /api/pay/webhook" });
  if (created.ok) {
    const id = String(created.payload?.id ?? created.payload?.webhook?.id ?? "new");
    return { status: "ok", detail: `registered (id ${id}) for events: ${events.join(", ")}` };
  }
  const code = errorCode(created);
  if (code.includes("exist") || code.includes("duplicate") || code.includes("already")) {
    return { status: "skip", detail: "already registered (provider reported a duplicate)" };
  }
  if (created.status === 404 || created.status === 405) {
    return { status: "fail", detail: `no webhook route on the API — register manually in the Waffo dashboard: URL ${url} · events ${events.join(", ")}` };
  }
  return { status: "fail", detail: `HTTP ${created.status} ${errorDetail(created)}` };
}

// Advisory, never fatal and credential-free: the preview worker's public
// readiness report, so the receipt shows the whole environment in one place.
// keysBound:true there means the owner's §1 secret puts are live; it does
// NOT mean the products exist — that is what the lines above are for.
async function previewStatusAdvisory(url) {
  try {
    const response = await fetch(url, { headers: { accept: "application/json" } });
    const body = (await response.text()).trim();
    return `HTTP ${response.status} ${body.length > 200 ? `${body.slice(0, 197)}…` : body}`;
  } catch (error) {
    return `unreachable: ${String(error?.message ?? error)}`;
  }
}

// --- main -----------------------------------------------------------------

const config = readCredentials();
const env = {
  ...config,
  apiBase: (process.env.WAFFO_API_BASE ?? DEFAULT_API_BASE).replace(/\/+$/, ""),
  webhookUrl: (process.env.WAFFO_TEST_WEBHOOK_URL ?? DEFAULT_WEBHOOK_URL).trim(),
  webhookEvents: (process.env.WAFFO_TEST_WEBHOOK_EVENTS ?? DEFAULT_WEBHOOK_EVENTS.join(","))
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean),
};
if (env.webhookEvents.length === 0) env.webhookEvents = [...DEFAULT_WEBHOOK_EVENTS];

console.log(`waffo-test-ops — Waffo TEST store · credentials from PAYMENT_TEST_MERCHANT_ID / PAYMENT_TEST_PRIVATE_KEY (environment only) · ${dryRun ? "DRY RUN: no request is sent" : "apply"}`);
if (process.env.WAFFO_API_BASE) console.log(`note: API base overridden to ${env.apiBase}`);
if (env.webhookUrl !== DEFAULT_WEBHOOK_URL) console.log(`note: webhook URL overridden to ${env.webhookUrl}`);

const receipt = [];
let failures = 0;

// 1 · the four products ----------------------------------------------------
const list = await waffo(env, "GET", "/products?limit=100");
const existing = list.ok ? listOf(list.payload) : null;
if (!list.ok && !dryRun) {
  console.log(`note: could not list existing products (HTTP ${list.status} ${errorDetail(list)}) — creating per product; a provider "already exists" answer counts as present and goes straight to publish`);
}
for (const product of TEST_PRODUCTS) {
  const outcome = await ensureProduct(env, product, existing);
  if (outcome.status === "fail") failures += 1;
  receipt.push({ step: `product ${product.id}`, target: describeProduct(product), status: outcome.status, detail: outcome.detail });
}

// 2 · the test webhook -----------------------------------------------------
const webhookOutcome = await ensureWebhook(env, env.webhookUrl, env.webhookEvents);
if (webhookOutcome.status === "fail") failures += 1;
receipt.push({ step: "webhook (test)", target: env.webhookUrl, status: webhookOutcome.status, detail: webhookOutcome.detail });

// 3 · advisory: the preview worker's own readiness report (no credentials) --
const previewOrigin = (() => {
  try { return new URL(env.webhookUrl).origin; } catch { return ""; }
})();
if (previewOrigin) {
  const observed = await previewStatusAdvisory(`${previewOrigin}/api/pay/status`);
  receipt.push({ step: "preview pay/status", target: "advisory", status: "info", detail: observed });
}

// receipt ------------------------------------------------------------------
console.log("\n== receipt · Waffo TEST (preview) ==");
const stepWidth = Math.max(...receipt.map((row) => row.step.length), 12);
const statusWidth = Math.max(...receipt.map((row) => row.status.length), 6);
for (const row of receipt) {
  console.log(`${row.step.padEnd(stepWidth)}  ${row.status.padEnd(statusWidth)}  ${row.detail}`);
}
console.log(`\n${failures === 0 ? "all steps ok/skip — the TEST store is ready for the runbook §4 walkthrough" : `${failures} step(s) failed — do the named manual step, then re-run (the script is idempotent)`}`);
console.log("runbook: docs/shipsite/changes/waffo-test-runbook.md");
process.exit(failures === 0 ? 0 : 2);
