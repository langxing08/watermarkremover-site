// The site's API routes, served by worker.mjs for every /api/* request.
//
// Sales are open again (owner's 12-20 Waffo ticket, reopened on orq_mwozgh):
// /api/pay/checkout sells the four paid tiers of site/lib/plans.ts through
// Waffo's hosted checkout and /api/pay/status reports the readiness (keys
// bound, products on sale) the pricing page consults. The sign-in and
// cloud-refine routes from the paid era stay removed — the free erase tool
// and metadata report need no account. The visitor-to-Waffo handoff is a
// small HTML page that forwards to the session URL, so this Worker still
// never answers with a redirect whose Location was computed at request time
// (the site's open-redirect rule). Products, the key pairs and the webhook
// registration are provisioned by the platform out of band; nothing here
// registers secrets or webhooks. What does land here is Waffo's fulfillment
// callback: POST /api/pay/webhook verifies each delivery's signature
// against this environment's public key (WAFFO_WEBHOOK_PROD_PUBLIC_KEY on
// production, WAFFO_WEBHOOK_TEST_PUBLIC_KEY on preview) and writes the paid
// receipt through upsertUser + applyPurchase. What also stays: the contact
// form and product analytics, both stored in D1 (binding DB). Nothing here
// talks to ShipSite.

import { activeTierOf, applyPurchase, ensureEventsTable, escapeHtml, htmlPage, json, normalizePlan, planPeriodMeta, randomHex, rateLimit, sessionFrom, upsertUser, visitorKey, waffoCredentials } from "./util.mjs";
// The site's canonical plan config — the same PLANS array the pricing page
// renders — so the readiness report names exactly the paid tiers the site
// sells, and a tier added there shows up here without a second edit.
import { PLANS } from "../site/lib/plans";

const DAY_MS = 24 * 60 * 60 * 1000;

// The failure vocabulary every /api answer exits through, mirroring
// CapabilityFailureReason in lib/capability-runtime.ts: an enumerable
// reason, a short user-readable message and whether a retry makes sense,
// carried alongside the legacy error code and detail existing callers
// already read (those stay byte-identical).
const FAILURE_REASONS = {
  "unsupported-format": { message: "That format isn't supported. Choose a PNG, JPEG, WebP or BMP photo (HEIC works too).", retryable: false },
  "too-large": { message: "This photo is larger than the browser can hold. Try a version under 80 MP.", retryable: false },
  timeout: { message: "The run took too long and was stopped. Retrying may get it through.", retryable: true },
  network: { message: "The connection dropped. Check the network, then retry.", retryable: true },
  "provider-error": { message: "A processing step failed on the provider side. Retrying usually clears it.", retryable: true },
  "model-load": { message: "The on-device model could not load. Retrying usually clears it.", retryable: true },
  "storage-unavailable": { message: "Storage wasn't ready, so the outcome could not be kept. Trying again usually works.", retryable: true },
  "invalid-input": { message: "Something in the input is missing or malformed.", retryable: false },
  "no-input": { message: "Add the input this tool needs, then run it again.", retryable: false },
  "rate-limited": { message: "Too many tries just now. Wait a little, then retry.", retryable: false },
  "not-found": { message: "Nothing answers at this address.", retryable: false },
  "method-not-allowed": { message: "This endpoint needs a different request method.", retryable: false },
  "db-missing": { message: "The database isn't connected yet.", retryable: false },
  "internal-error": { message: "Something failed on the server. Retrying usually works.", retryable: true },
  "payment-not-connected": { message: "Checkout isn't connected yet — the payment keys aren't bound for this environment. Please try again soon.", retryable: true },
  "webhook-not-configured": { message: "The payment webhook isn't configured for this environment yet.", retryable: false },
  "signature-invalid": { message: "The webhook delivery's signature could not be verified.", retryable: false },
  unknown: { message: "Something went wrong. Retrying may help.", retryable: true },
};

// Builds a failure answer: the structured reason/reasonKey/retryable fields
// are added, the legacy error code and detail are preserved verbatim.
function failureJson(reason, { status = 500, error, detail } = {}) {
  const known = Object.hasOwn(FAILURE_REASONS, reason) ? reason : "unknown";
  const meta = FAILURE_REASONS[known];
  return json(
    {
      error: error ?? known,
      reason: known,
      reasonKey: `failure.${known}`,
      retryable: meta.retryable,
      detail: detail ?? meta.message,
    },
    status,
  );
}

function dbMissing() {
  return failureJson("db-missing", { status: 503, error: "db_not_configured", detail: "the site's D1 database is not bound yet" });
}

export async function handleApiRequest(request, env, url) {
  const path = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, "") : url.pathname;
  try {
    switch (path) {
      case "/api/_site/contact": return await contactRoute(request, env);
      case "/api/_site/events": return await eventsRoute(request, env);
      case "/api/pay/status": return await payStatusRoute(request, env);
      case "/api/pay/entitlement": return await payEntitlementRoute(request, env);
      case "/api/pay/checkout": return await payCheckoutRoute(request, env, url);
      case "/api/pay/webhook": return await payWebhookRoute(request, env);
      default: return failureJson("not-found", { status: 404, error: "not_found", detail: `no route for ${path}` });
    }
  } catch (error) {
    console.error(`api_error:${path}: ${error?.stack ?? error}`);
    return failureJson("internal-error", { status: 500, error: "internal_error", detail: "the request failed; try again" });
  }
}

/* ---------- payment readiness ---------- */

// The sellable catalog: every enabled paid tier of the canonical plan config
// (site/lib/plans.ts) — pro, pro-annual, studio and studio-annual since the
// owner's 12-20 Waffo ticket reopened sales (orq_mwozgh). /api/pay/status
// reports exactly these ids — the platform provisions one Waffo product per
// id it sees here — and /api/pay/checkout sells exactly these, so the
// readiness report, the pricing buttons and checkout cannot drift apart.
function sellableProducts() {
  return PLANS.filter((plan) => plan.enabled && plan.id !== "free").map((plan) => plan.id);
}

// The Waffo host this checkout talks to. One endpoint serves test and
// production alike: which credential pair (waffoCredentials) authenticates
// decides the mode, so both environments share one client and one
// plan→product mapping.
const WAFFO_CHECKOUT_API = "https://api.waffo.com/v1";

// GET /api/pay/status — the payment readiness the pricing page consults
// before rendering any checkout link. Strictly read-only: it touches no
// database, no payment provider and no cookie, and it never starts or
// redirects into a checkout, so calling it cannot trigger
// /api/pay/checkout. With no payment secrets bound the answer is the
// honest ready=false below — always 200 JSON, never an error.
async function payStatusRoute(request, env) {
  if (request.method !== "GET") return failureJson("method-not-allowed", { status: 405, error: "method_not_allowed", detail: "GET required" });
  // The same secret pair the checkout itself would use: the TEST pair
  // on the preview worker, the production pair everywhere else
  // (SHIPSITE_ENVIRONMENT, wrangler.toml).
  const keysBound = Boolean(waffoCredentials(env).configured);
  const products = sellableProducts();
  return json({ ready: keysBound && products.length > 0, keysBound, products });
}

// GET /api/pay/entitlement — the visitor's own plan tier, the paid signal
// the tool runtime's paid_tool_first_use funnel step consults. The answer
// derives only from the visitor's own session (sessionFrom → plans →
// activeTierOf, the paid era's helpers): an anonymous visitor reads as
// "free", and nothing personal leaves the server — the response is the tier
// name alone. Strictly observational: no route gates on it, so no
// free-tier capability decision changes because of it.
async function payEntitlementRoute(request, env) {
  if (request.method !== "GET") return failureJson("method-not-allowed", { status: 405, error: "method_not_allowed", detail: "GET required" });
  const session = await sessionFrom(env, request);
  return json({ ok: true, tier: activeTierOf(session?.plan ?? null) });
}

/* ---------- checkout ---------- */

// The plan→product mapping, shared by test and production: a Waffo product
// id IS the plan id. The platform provisions exactly one product per id
// /api/pay/status lists (sellableProducts above), so the tier a visitor asks
// to buy is the product to charge — there is no per-environment table to
// drift.
function productIdForPlan(planId) {
  return sellableProducts().includes(planId) ? planId : null;
}

// Starts one Waffo hosted-checkout session. Test and production make the
// identical call — only the credential pair differs (waffoCredentials) — and
// both expect the same answer: a session URL on a Waffo host. A provider
// "product not found" is surfaced as its own outcome, because it means the
// platform's auto-provisioning hasn't created the product in this
// environment yet, never that the mapping above is wrong.
async function createWaffoCheckoutSession({ creds, productId, origin }) {
  let response;
  try {
    response = await fetch(`${WAFFO_CHECKOUT_API}/checkout/sessions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "authorization": `Bearer ${creds.apiKey}`,
        "x-waffo-merchant": creds.merchantId,
      },
      body: JSON.stringify({ product_id: productId, success_url: `${origin}/`, cancel_url: `${origin}/` }),
    });
  } catch (error) {
    console.error(`waffo_checkout_unreachable: ${error?.message ?? error}`);
    return { ok: false, outcome: "network" };
  }
  let payload = null;
  try { payload = await response.json(); } catch { /* handled below */ }
  if (!response.ok) {
    const code = String(payload?.error?.code ?? payload?.code ?? payload?.error ?? "").toLowerCase();
    if (code.includes("product_not_found")) return { ok: false, outcome: "product-not-found" };
    console.error(`waffo_checkout_rejected: status ${response.status} code ${code || "(none)"}`);
    return { ok: false, outcome: "provider-error" };
  }
  let checkoutUrl = null;
  try {
    const parsed = new URL(String(payload?.url ?? payload?.checkout_url ?? payload?.session?.url ?? ""));
    if (parsed.protocol === "https:" && (parsed.hostname === "waffo.com" || parsed.hostname.endsWith(".waffo.com"))) checkoutUrl = parsed.toString();
  } catch { /* stays null */ }
  if (!checkoutUrl) {
    console.error("waffo_checkout_without_url: the provider answered without a usable checkout URL");
    return { ok: false, outcome: "provider-error" };
  }
  return { ok: true, url: checkoutUrl };
}

// GET /api/pay/checkout?plan=<tier> — the pricing page's buy buttons land
// here. The plan parameter folds sample spellings (pro_monthly and friends)
// through normalizePlan, maps to its product through the one shared mapping
// and starts a Waffo hosted checkout with this environment's credential
// pair. No key is registered and no webhook is wired here: products, keys
// and the webhook registration are the platform's auto-provisioning. With
// the keys not yet bound the answer is the honest not-connected state below
// — never product_not_found, so an unbound environment cannot be mistaken
// for a missing product.
async function payCheckoutRoute(request, env, url) {
  if (request.method !== "GET") return failureJson("method-not-allowed", { status: 405, error: "method_not_allowed", detail: "GET required" });
  const planId = normalizePlan(url.searchParams.get("plan"));
  const productId = productIdForPlan(planId ?? "");
  if (!productId) {
    return failureJson("not-found", { status: 404, error: "product_not_found", detail: `no sellable product for plan "${url.searchParams.get("plan") ?? ""}"` });
  }
  const plan = PLANS.find((entry) => entry.id === planId);
  const creds = waffoCredentials(env);
  if (!creds.configured) {
    if (wantJson(request)) {
      return failureJson("payment-not-connected", { status: 503, error: "payment_not_connected", detail: `the ${creds.test ? "test" : "production"} payment keys are not bound for this environment yet` });
    }
    return htmlPage({
      title: "Checkout is waking up",
      heading: "Checkout isn't open quite yet",
      status: 503,
      body: `<p>The ${creds.test ? "test" : "live"} payment keys for this site are not connected yet, so <strong>${escapeHtml(plan?.name ?? planId)}</strong> can't start a checkout right now.</p>
<p>Nothing was ordered and nothing can be charged. Please try again soon.</p>
<p><a href="/">Back to the homepage</a></p>`,
    });
  }
  const session = await createWaffoCheckoutSession({ creds, productId, origin: url.origin });
  if (!session.ok) {
    if (session.outcome === "product-not-found") {
      return failureJson("not-found", { status: 404, error: "product_not_found", detail: `Waffo has no ${creds.test ? "test" : "production"} product for ${productId} yet — the platform hasn't provisioned it in this environment` });
    }
    if (session.outcome === "network") {
      return failureJson("network", { status: 504, error: "checkout_unreachable", detail: "the payment provider could not be reached; please try again" });
    }
    return failureJson("provider-error", { status: 502, error: "checkout_failed", detail: "the payment provider could not start this checkout; please try again" });
  }
  if (wantJson(request)) {
    return json({ ok: true, plan: planId, product_id: productId, test: creds.test, url: session.url });
  }
  // The visitor followed a pricing-page button: hand them to Waffo's hosted
  // checkout through a small forwarding page, not a computed 3xx Location —
  // the site's open-redirect rule keeps the Worker from ever answering with
  // a redirect target computed at request time.
  return htmlPage({
    title: `Checkout — ${plan?.name ?? planId}`,
    heading: `Taking you to checkout for ${plan?.name ?? planId}…`,
    body: `<p>${creds.test ? "This is a test checkout — no real money moves. " : ""}Waffo's secure checkout opens by itself; if it doesn't, use the button below.</p>
<p><a href="${escapeHtml(session.url)}">Continue to secure checkout</a></p>
<p><a href="/">Cancel and back to the homepage</a></p>
<script>location.replace(${JSON.stringify(session.url)});</script>`,
  });
}

/* ---------- webhook ---------- */

// Which Waffo webhook verification key applies — the same environment split
// waffoCredentials uses: the preview worker verifies test deliveries with
// WAFFO_WEBHOOK_TEST_PUBLIC_KEY, production the live one
// (WAFFO_WEBHOOK_PROD_PUBLIC_KEY, the name wrangler.toml already lists for
// the owner to bind). An unbound key is an honest 503 configuration state:
// nothing can be verified without it, so the route answers clearly instead
// of crashing or falling through to the 404 default.
function webhookKeys(env) {
  const test = env.SHIPSITE_ENVIRONMENT === "preview";
  const publicKey = test ? env.WAFFO_WEBHOOK_TEST_PUBLIC_KEY : env.WAFFO_WEBHOOK_PROD_PUBLIC_KEY;
  return {
    test,
    publicKey: typeof publicKey === "string" && publicKey.trim().length > 0 ? publicKey.trim() : null,
    keyName: test ? "WAFFO_WEBHOOK_TEST_PUBLIC_KEY" : "WAFFO_WEBHOOK_PROD_PUBLIC_KEY",
  };
}

// Waffo signs each delivery with the private half of the pair whose public
// half the owner binds: the signature covers the exact raw body bytes and
// arrives in the x-waffo-signature header. The PEM (or bare base64 DER)
// SPKI key is imported for both RSA paddings — PKCS#1 v1.5 first, PSS
// alongside — so either signing choice verifies.
async function importWaffoVerifyKeys(publicKeyPem) {
  const derBase64 = publicKeyPem
    .replace(/-----BEGIN [^-]+-----/, "")
    .replace(/-----END [^-]+-----/, "")
    .replace(/\s+/g, "");
  const der = Uint8Array.from(atob(derBase64), (ch) => ch.charCodeAt(0));
  return {
    pkcs1: await crypto.subtle.importKey("spki", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]),
    pss: await crypto.subtle.importKey("spki", der, { name: "RSA-PSS", hash: "SHA-256" }, false, ["verify"]),
  };
}

// The encodings the signature header might carry: base64 (optionally
// "v1="/"sha256="-prefixed, URL-safe alphabet tolerated, "t=…,v1=…" lists
// take the v1 part) and hex — every candidate is tried against both
// paddings before a delivery is called unverifiable.
function signatureCandidates(header) {
  let value = String(header ?? "").trim();
  if (value.includes(",")) {
    const parts = value.split(",").map((part) => part.trim()).filter(Boolean);
    value = parts.find((part) => /^(sha256|v1)=/i.test(part)) ?? parts[parts.length - 1] ?? "";
  }
  value = value.replace(/^(sha256|v1)=/i, "").trim();
  const out = [];
  try {
    const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const binary = Uint8Array.from(atob(padded), (ch) => ch.charCodeAt(0));
    if (binary.length > 0) out.push(binary);
  } catch { /* not base64 */ }
  if (/^[0-9a-f]+$/i.test(value) && value.length % 2 === 0) {
    const bytes = new Uint8Array(value.length / 2);
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Number.parseInt(value.slice(i * 2, i * 2 + 2), 16);
    out.push(bytes);
  }
  return out;
}

// The event names that mean money moved (payment success, subscription
// going active); anything else is acknowledged so Waffo's subscription
// keeps flowing, and dropped without touching D1.
const WAFFO_FULFILLMENT_EVENT_TYPES = new Set([
  "payment.succeeded", "payment.success", "payment.paid", "payment.completed", "charge.succeeded", "invoice.paid", "checkout.completed",
  "subscription.activated", "subscription.created", "subscription.resumed", "subscription.renewed",
]);

// True when this payment/subscription reference has already been fulfilled —
// the idempotency guard that makes Waffo's at-least-once deliveries safe: a
// replay is answered 2xx with duplicate:true and writes nothing. An orders
// table without the provider_payment column still dedupes through the
// provider_ref the receipt below writes.
async function alreadyPaidOrder(env, reference) {
  try {
    const row = await env.DB.prepare("SELECT id FROM orders WHERE status = 'paid' AND provider_payment = ?1 LIMIT 1").bind(reference).first();
    if (row?.id) return true;
  } catch (error) {
    console.error(`waffo_webhook_dedupe_fallback: ${error?.message ?? error}`);
  }
  try {
    const row = await env.DB.prepare("SELECT id FROM orders WHERE status = 'paid' AND provider_ref = ?1 LIMIT 1").bind(reference).first();
    return Boolean(row?.id);
  } catch (error) {
    console.error(`waffo_webhook_dedupe_failed: ${error?.message ?? error}`);
    return false;
  }
}

// The orders receipt the runbook's §6 queries reconcile against: a
// status='paid' row carrying the Waffo payment reference. applyPurchase only
// flips a receipt a pending checkout wrote first, and the current checkout
// route starts a Waffo session without writing one — so the verified
// delivery inserts the receipt itself. A database predating the provider_*
// columns keeps the references in meta JSON instead of losing the receipt,
// the same fallback pattern as the contact route.
async function insertPaidOrderReceipt(env, { userId, paymentRef, subscriptionRef, customerRef, productId, amountUsd, test }) {
  const now = new Date().toISOString();
  const meta = JSON.stringify({
    product: productId,
    ...(amountUsd !== undefined ? { amount_usd: amountUsd } : {}),
    ...(paymentRef ? { payment: paymentRef } : {}),
    ...(subscriptionRef ? { subscription: subscriptionRef } : {}),
    ...(customerRef ? { customer: customerRef } : {}),
    ...(test ? { test: true } : {}),
  });
  try {
    await env.DB.prepare(
      "INSERT INTO orders (id, user_id, provider_ref, provider_payment, provider_subscription, provider_customer, status, meta, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'paid', ?7, ?8, ?9)"
    )
      .bind(`ord_${randomHex(12)}`, userId, paymentRef, paymentRef, subscriptionRef, customerRef, meta, now, now)
      .run();
  } catch (error) {
    console.error(`orders_paid_receipt_fallback: ${error?.message ?? error}`);
    await env.DB.prepare(
      "INSERT INTO orders (id, user_id, provider_ref, status, meta, created_at, updated_at) VALUES (?1, ?2, ?3, 'paid', ?4, ?5, ?6)"
    )
      .bind(`ord_${randomHex(12)}`, userId, paymentRef, meta, now, now)
      .run();
  }
}

// POST /api/pay/webhook — Waffo's fulfillment callback, the receiving end
// the runbook (§3 P3 / §4 T3) has the owner point the Waffo dashboard at
// once the verification keys are bound. The checks run in order — method →
// configuration → signature → payload — so an unconfigured environment
// answers the honest 503 and nothing unsigned ever reaches event data. A
// verified delivery applies to D1 through the same upsertUser +
// applyPurchase pair that served the paid era: plans gains the bought
// tier/billing_period/renews_at (+31 days monthly, +365 yearly), the
// purchase and payment_success events are recorded, and orders gains the
// paid receipt with the provider payment reference — a replayed payment
// reference fulfills once.
// Every verified delivery is answered promptly and, on business failures
// (unknown product, no D1 binding, storage error), answered 2xx with the
// failure logged: Waffo's retry loop must never be triggered by one of our
// own incidents, and no internal error text ever reaches the caller.
async function payWebhookRoute(request, env) {
  if (request.method !== "POST") return failureJson("method-not-allowed", { status: 405, error: "method_not_allowed", detail: "POST required" });
  const keys = webhookKeys(env);
  if (!keys.publicKey) {
    return failureJson("webhook-not-configured", { status: 503, error: "webhook_not_configured", detail: `the ${keys.test ? "test" : "production"} webhook verification key (${keys.keyName}) is not bound for this environment yet` });
  }
  const rawBody = await request.arrayBuffer();
  let verifyKeys = null;
  try {
    verifyKeys = await importWaffoVerifyKeys(keys.publicKey);
  } catch (error) {
    console.error(`waffo_webhook_key_unusable: ${error?.message ?? error}`);
    return failureJson("webhook-not-configured", { status: 503, error: "webhook_key_unusable", detail: "the bound webhook verification key could not be parsed" });
  }
  let verified = false;
  try {
    for (const signature of signatureCandidates(request.headers.get("x-waffo-signature") ?? request.headers.get("x-signature") ?? "")) {
      if (await crypto.subtle.verify({ name: "RSASSA-PKCS1-v1_5" }, verifyKeys.pkcs1, signature, rawBody)) { verified = true; break; }
      if (await crypto.subtle.verify({ name: "RSA-PSS", saltLength: 32 }, verifyKeys.pss, signature, rawBody)) { verified = true; break; }
    }
  } catch (error) {
    console.error(`waffo_webhook_verify_error: ${error?.message ?? error}`);
  }
  if (!verified) {
    return failureJson("signature-invalid", { status: 401, error: "invalid_signature", detail: "the delivery's signature is missing or does not verify" });
  }
  let body = null;
  try { body = JSON.parse(new TextDecoder().decode(rawBody)); } catch { body = null; }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return failureJson("invalid-input", { status: 400, error: "invalid_payload", detail: "the verified webhook body is not a JSON object" });
  }
  const type = String(body.type ?? body.event ?? body.event_type ?? "").trim().toLowerCase().replace(/[\s_]+/g, ".");
  if (!WAFFO_FULFILLMENT_EVENT_TYPES.has(type)) {
    return json({ ok: true, ignored: true, type: type || null });
  }
  const data = [body.data, body.object, body].find((candidate) => candidate !== null && typeof candidate === "object" && !Array.isArray(candidate));
  const email = String(data.customer?.email ?? data.email ?? "").trim();
  const productId = String(data.product_id ?? data.product?.id ?? data.plan_id ?? data.plan ?? "").trim().toLowerCase();
  const paymentRef = String(data.payment_id ?? data.payment?.id ?? data.charge_id ?? data.transaction_id ?? "").trim() || null;
  const subscriptionRef = String(data.subscription_id ?? data.subscription?.id ?? "").trim() || null;
  const customerRef = String(data.customer_id ?? data.customer?.id ?? "").trim() || null;
  const amountUsd = typeof data.amount === "number" && Number.isFinite(data.amount) ? data.amount : undefined;
  const planMeta = productId ? planPeriodMeta(productId) : null;
  if (!planMeta || !email || !(paymentRef ?? subscriptionRef)) {
    console.error(`waffo_webhook_unfulfillable: ${type} without ${!planMeta ? `a sellable product (${productId || "none"})` : !email ? "a customer email" : "a payment reference"} — acknowledged, nothing written`);
    return json({ ok: true, applied: false, reason: "unfulfillable_event" });
  }
  if (!env.DB) {
    console.error(`waffo_webhook_without_db: verified ${type} for ${productId} arrived but this environment has no D1 binding — acknowledged, nothing written`);
    return json({ ok: true, applied: false, reason: "database_not_bound" });
  }
  const dedupeRef = paymentRef ?? subscriptionRef;
  try {
    if (await alreadyPaidOrder(env, dedupeRef)) {
      return json({ ok: true, applied: false, duplicate: true });
    }
    const userId = await upsertUser(env, { email, googleSub: null });
    const purchase = await applyPurchase(env, userId, productId, { paymentRef, subscriptionRef, customerRef, amountUsd, test: keys.test });
    // applyPurchase flips a receipt when the checkout wrote a pending one;
    // only when it did not does the verified delivery insert the paid
    // receipt itself, so both paths end at exactly one status='paid' row
    // carrying the payment reference.
    if (!(await alreadyPaidOrder(env, dedupeRef))) {
      await insertPaidOrderReceipt(env, { userId, paymentRef, subscriptionRef, customerRef, productId, amountUsd, test: keys.test });
    }
    return json({ ok: true, applied: true, duplicate: false, plan: productId, tier: purchase.tier, billing_period: purchase.billing_period, renews_at: purchase.renews_at, test: keys.test });
  } catch (error) {
    console.error(`waffo_webhook_fulfillment_failed: ${error?.message ?? error}`);
    return json({ ok: true, applied: false, reason: "fulfillment_failed" });
  }
}

/* ---------- contact form ---------- */

async function contactRoute(request, env) {
  if (!env.DB) return dbMissing();
  if (request.method !== "POST") return failureJson("method-not-allowed", { status: 405, error: "method_not_allowed", detail: "POST required" });
  // The rate-limit guard runs before the handler answers, so a store hiccup
  // here surfaced as a 500 handler_error (QA, deployed preview). The guard
  // is best-effort: if its store fails, the route still answers its
  // contract — validation below returns 400 JSON, the insert guard 503.
  let allowed = true;
  try {
    allowed = await rateLimit(env, "contact", await visitorKey(request), 5, 60 * 60 * 1000);
  } catch (error) {
    console.error(`rate_limit_store_failed:contact: ${error?.message ?? error}`);
  }
  if (!allowed) {
    return failureJson("rate-limited", { status: 429, error: "rate_limited", detail: "too many messages from one visitor this hour; try again later" });
  }
  let body = null;
  try { body = await request.json(); } catch { /* handled below */ }
  const name = String(body?.name ?? "").trim();
  const email = String(body?.email ?? "").trim();
  const message = String(body?.message ?? "").trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || message.length < 1 || message.length > 4000) {
    return failureJson("invalid-input", { status: 400, error: "invalid_input", detail: "an email address and a message of up to 4000 characters are required" });
  }
  // The page the form was submitted from (literal same-site path), so the
  // owner's inbox record says where the message came from.
  let formPath = "/";
  try {
    const referer = request.headers.get("referer");
    if (referer) {
      const refUrl = new URL(referer);
      if (refUrl.pathname.startsWith("/") && refUrl.pathname.length <= 200) formPath = refUrl.pathname;
    }
  } catch { /* keep "/" */ }
  let payloadText = "{}";
  try {
    payloadText = JSON.stringify({ name: name || null, email, message });
  } catch { /* keep {} */ }
  const createdAt = new Date().toISOString();
  try {
    // Full schema (migrations/0002): id "msg_" + hex, path and payload JSON.
    await env.DB.prepare("INSERT INTO shipsite_contact_messages (id, path, payload, email, message, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)")
      .bind(`msg_${randomHex(8)}`, formPath, payloadText, email, message, createdAt)
      .run();
  } catch (error) {
    // The live production table predates migrations/0002 (id INTEGER, email,
    // message, created_at only): store the message itself there rather than
    // losing it until the owner runs the migration.
    try {
      await env.DB.prepare("INSERT INTO shipsite_contact_messages (email, message, created_at) VALUES (?1, ?2, ?3)")
        .bind(email, message, createdAt)
        .run();
    } catch (fallbackError) {
      console.error(`contact_store_failed: ${fallbackError?.message ?? fallbackError} (after ${error?.message ?? error})`);
      return failureJson("storage-unavailable", { status: 503, error: "storage_unavailable", detail: "the message could not be stored; the site's database is not ready — nothing was lost, please try again" });
    }
  }
  return json({ ok: true });
}

/* ---------- product analytics ---------- */

async function eventsRoute(request, env) {
  // Graceful degradation when the environment has no D1 binding: a preview
  // deployment intentionally ships without DB (platform rule), so the
  // db_missing guard here answered 503 for every event, failed the check
  // that requires this route to answer 2xx/4xx (never an error status) and
  // held every deploy carrying this route. With no binding the event is
  // judged on the request alone — the same 405 (non-POST) and 400 (invalid
  // event name) answers as with a database — then dropped: nothing is
  // stored, nothing throws, and the existing success shape is returned.
  // Production, where the binding exists, runs the unchanged write path
  // below.
  if (!env.DB) {
    if (request.method !== "POST") return failureJson("method-not-allowed", { status: 405, error: "method_not_allowed", detail: "POST required" });
    let body = null;
    try { body = await request.json(); } catch { /* handled below */ }
    const name = String(body?.name ?? "");
    if (!/^[a-z][a-z0-9_]{1,39}$/.test(name)) {
      return failureJson("invalid-input", { status: 400, error: "invalid_event", detail: "event name must be snake_case, 2-40 characters" });
    }
    return json({ ok: true });
  }
  if (request.method !== "POST") return failureJson("method-not-allowed", { status: 405, error: "method_not_allowed", detail: "POST required" });
  if (!(await rateLimit(env, "events", await visitorKey(request), 300, 60 * 60 * 1000))) {
    return failureJson("rate-limited", { status: 429, error: "rate_limited", detail: "too many events from one visitor this hour" });
  }
  let body = null;
  try { body = await request.json(); } catch { /* handled below */ }
  const name = String(body?.name ?? "");
  if (!/^[a-z][a-z0-9_]{1,39}$/.test(name)) {
    return failureJson("invalid-input", { status: 400, error: "invalid_event", detail: "event name must be snake_case, 2-40 characters" });
  }
  let path = String(body?.path ?? "/");
  if (!path.startsWith("/") || path.length > 200) path = "/";
  let propsText = "{}";
  try {
    const props = body?.props;
    if (props && typeof props === "object" && !Array.isArray(props)) propsText = JSON.stringify(props);
  } catch { /* keep {} */ }
  if (propsText.length > 2000) propsText = "{}";
  try {
    await env.DB.prepare("INSERT INTO shipsite_events (id, name, path, props, occurred_at) VALUES (?1, ?2, ?3, ?4, ?5)")
      .bind(`evt_${randomHex(8)}`, name, path, propsText, new Date().toISOString())
      .run();
  } catch (error) {
    // A freshly provisioned database (the build check's clean-checkout local
    // D1, a brand-new environment) has no schema yet: create the events table
    // once and retry, so the page_view funnel records without depending on
    // out-of-band migration state.
    if (/no such table/i.test(String(error?.message ?? ""))) {
      try {
        await ensureEventsTable(env);
        await env.DB.prepare("INSERT INTO shipsite_events (id, name, path, props, occurred_at) VALUES (?1, ?2, ?3, ?4, ?5)")
          .bind(`evt_${randomHex(8)}`, name, path, propsText, new Date().toISOString())
          .run();
        return json({ ok: true });
      } catch (retryError) {
        console.error(`event_store_failed_after_schema: ${retryError?.message ?? retryError}`);
        return failureJson("storage-unavailable", { status: 503, error: "storage_unavailable", detail: "the event could not be stored; the site's database is not ready" });
      }
    }
    console.error(`event_store_failed: ${error?.message ?? error}`);
    return failureJson("storage-unavailable", { status: 503, error: "storage_unavailable", detail: "the event could not be stored; the site's database is not ready" });
  }
  // Occasional housekeeping: events older than 90 days are deleted, expired
  // sessions go with them. The sessions table only fills again if sign-in
  // returns with the owner's connected credentials.
  if (Math.random() < 0.05) {
    // Housekeeping is best-effort: a missing table must not fail the event
    // that was just stored.
    try {
      await env.DB.prepare("DELETE FROM shipsite_events WHERE occurred_at < ?1").bind(new Date(Date.now() - 90 * DAY_MS).toISOString()).run();
      await env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?1").bind(new Date().toISOString()).run();
    } catch { /* keep the ok answer */ }
  }
  return json({ ok: true });
}
