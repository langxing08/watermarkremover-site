// The site's payment routes, served by the same Worker that serves the pages.
// worker.mjs imports the router in ./api.mjs, which dispatches /api/pay/* here.
//
// Provider: Waffo. Requests are signed RSA-SHA256 the same way the store setup
// command in .shipsite/plan/owner-accounts.md signs them:
//   signature = RSA-SHA256("POST\n" + path + "\n" + timestamp + "\n" + base64(sha256(body)))
// The preview charges with the PAYMENT_TEST_* keys (test mode), production with
// PAYMENT_* (live mode) — the mode is picked by the environment, never by which
// key happens to be present.
//
// Routes:
//   GET  /api/pay/status   -> keysBound / mode / project / products (json)
//   GET  /api/pay/plan     -> the pricing contract's tiers (json)
//   GET  /api/pay/checkout -> 302 to the provider's hosted checkout page
//   POST /api/pay/webhook  -> verified, deduped, idempotent grant

import { createSign, createHash } from "node:crypto";
import { verifyWebhook } from "@waffo/pancake-ts";
import {
  json,
  htmlPage,
  wantJson,
  randomHex,
  waffoCredentials,
  normalizePlan,
  planPeriodMeta,
  tierCatalogue,
  applyPurchase,
} from "./util.mjs";
import { sessionFrom } from "./auth.mjs";

const WAFFO_API = "https://api.waffo.ai";

// Webhook events that mean money was taken for a subscription period.
const GRANTING_EVENTS = new Set([
  "order.completed",
  "checkout.completed",
  "subscription.activated",
  "subscription.payment_succeeded",
  "subscription.renewed",
  "subscription.recovered",
]);

function projectId(env) {
  return env.SHIPSITE_PROJECT_ID || "";
}

function storeId(env) {
  return env.WAFFO_STORE_ID || "";
}

/* ---------- signed Waffo calls ---------- */

async function sha256Base64(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  let bin = "";
  for (const byte of new Uint8Array(digest)) bin += String.fromCharCode(byte);
  return btoa(bin);
}

// One signed call to the Waffo API. Returns answer.data, throws on an error.
async function waffo(env, path, payload, idempotencyKey) {
  const { merchantId, apiKey } = waffoCredentials(env);
  if (!merchantId || !apiKey) throw new Error("payment_keys_missing");
  const body = JSON.stringify(payload);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const digest = await sha256Base64(body);
  const pem = String(apiKey).replace(/\\n/g, "\n").trim();
  const signature = createSign("RSA-SHA256")
    .update(`POST\n${path}\n${timestamp}\n${digest}`)
    .sign(pem, "base64");
  const headers = {
    "content-type": "application/json",
    "x-merchant-id": merchantId,
    "x-timestamp": timestamp,
    "x-signature": signature,
  };
  if (idempotencyKey) headers["x-idempotency-key"] = idempotencyKey;
  const response = await fetch(WAFFO_API + path, { method: "POST", headers, body });
  const answer = await response.json().catch(() => ({}));
  if (!response.ok || (Array.isArray(answer.errors) && answer.errors.length)) {
    throw new Error("waffo_" + response.status + ":" + JSON.stringify(answer.errors || answer.error || "").slice(0, 200));
  }
  return answer.data || {};
}

// The store's subscription products, resolved from their shipsite_* metadata
// tags, cached briefly per store so a pricing page render costs one call.
let productCache = { at: 0, store: "", test: null, map: null };
const PRODUCT_CACHE_MS = 5 * 60 * 1000;

async function productsForStore(env) {
  const { test } = waffoCredentials(env);
  const store = storeId(env);
  if (!store) return null;
  if (productCache.map && productCache.store === store && productCache.test === test &&
      Date.now() - productCache.at < PRODUCT_CACHE_MS) {
    return productCache.map;
  }
  const project = projectId(env);
  const data = await waffo(env, "/v1/graphql", {
    query: `query($id: String!){ store(id: $id){ subscriptionProducts { id status name billingPeriod metadata } } }`,
    variables: { id: store },
  });
  const products = data?.store?.subscriptionProducts;
  if (!Array.isArray(products)) return null;
  const map = {};
  for (const product of products) {
    if (product.status !== "active") continue;
    let meta = product.metadata;
    if (typeof meta === "string") {
      try { meta = JSON.parse(meta); } catch { continue; }
    }
    if (!meta || meta.shipsite_project_id !== project) continue;
    map[meta.shipsite_tier_id] = { id: product.id, name: product.name, billingPeriod: product.billingPeriod, metadata: meta };
  }
  productCache = { at: Date.now(), store, test, map };
  return map;
}

/* ---------- helpers ---------- */

function fail(request, status, error, detail, heading) {
  if (wantJson(request)) return json({ error, detail }, status);
  return htmlPage({
    title: "Checkout unavailable",
    heading: heading || "Checkout is not available right now",
    body: `<p>${htmlEscape(detail)}</p><p><a href="/pricing/">Back to pricing</a></p>`,
    status,
  });
}

function htmlEscape(text) {
  return String(text).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}

function modeOf(env) {
  return waffoCredentials(env).test ? "test" : "live";
}

/* ---------- routes ---------- */

export async function handlePayRequest(request, env, path) {
  if (path === "/api/pay/status" || path === "/api/pay/status/") return statusRoute(request, env);
  if (path === "/api/pay/plan" || path === "/api/pay/plan/") return planRoute(request, env);
  if (path === "/api/pay/checkout" || path === "/api/pay/checkout/") return checkoutRoute(request, env);
  if (path === "/api/pay/webhook" || path === "/api/pay/webhook/") return webhookRoute(request, env);
  return fail(request, 404, "not_found", `no payment route for ${path}`, "Not found");
}

async function statusRoute(request, env) {
  const creds = waffoCredentials(env);
  const project = projectId(env);
  const mode = modeOf(env);
  let products = null;
  if (creds.configured) {
    try {
      const map = await productsForStore(env);
      products = map ? Object.fromEntries(Object.entries(map).map(([tier, p]) => [tier, p.id])) : null;
    } catch (error) {
      console.error(`pay_status_products: ${error?.message ?? error}`);
    }
  }
  const ready = Boolean(creds.configured && products && Object.keys(products).length > 0);
  return json(
    {
      ok: true,
      ready,
      keysBound: creds.configured,
      mode,
      project: project || null,
      store: storeId(env) || null,
      products,
    },
    200,
    { "X-Shipsite-Checkout": "inline-v1" },
  );
}

async function planRoute(request, env) {
  const url = new URL(request.url);
  const wanted = normalizePlan(url.searchParams.get("plan"));
  const plans = tierCatalogue().filter((tier) => !wanted || tier.plan === wanted);
  return json({ ok: true, mode: modeOf(env), plans });
}

async function checkoutRoute(request, env) {
  if (request.method !== "GET" && request.method !== "POST") {
    return fail(request, 405, "method_not_allowed", "GET or POST required");
  }
  const url = new URL(request.url);
  let plan = url.searchParams.get("plan");
  if (!plan && request.method === "POST") {
    try { plan = (await request.json())?.plan; } catch { /* handled below */ }
  }
  const planId = normalizePlan(plan);
  if (!planId) {
    return fail(request, 400, "invalid_plan", "the checkout needs a plan the pricing contract sells (?plan=pro, pro-annual, studio or studio-annual)");
  }
  const meta = planPeriodMeta(planId);
  const creds = waffoCredentials(env);
  if (!creds.configured) {
    return fail(request, 503, "payment_keys_missing", "online checkout is not connected yet; the free tools keep working");
  }
  let products;
  try {
    products = await productsForStore(env);
  } catch (error) {
    console.error(`pay_checkout_products: ${error?.message ?? error}`);
    products = null;
  }
  const product = products?.[planId];
  if (!product) {
    return fail(request, 503, "product_missing", "this plan is not sellable right now; try again shortly");
  }

  // The buyer or guest this checkout belongs to; the grant rides on it.
  const session = await sessionFrom(env, request);
  const userId = session?.user?.id ?? `guest_${(await (await import("./util.mjs")).visitorKey(request)).slice(4)}`;

  const orderId = `ord_${randomHex(12)}`;
  const origin = url.origin;
  const orderMeta = {
    plan: planId,
    tier: meta.tier,
    billing_period: meta.billing_period,
    price_usd: meta.price_usd,
    currency: "USD",
    mode: modeOf(env),
    store: storeId(env),
    project: projectId(env),
    success_path: "/pricing/?checkout=return",
  };

  let result;
  try {
    result = await waffo(
      env,
      "/v1/actions/checkout/create-session",
      {
        productId: product.id,
        currency: "USD",
        successUrl: origin + orderMeta.success_path,
        metadata: {
          shipsite_project_id: projectId(env),
          shipsite_tier_id: planId,
          order_id: orderId,
        },
        orderMerchantExternalId: orderId,
      },
      orderId,
    );
  } catch (error) {
    console.error(`pay_checkout_create: ${error?.message ?? error}`);
    return fail(request, 502, "checkout_failed", "the payment page could not be opened; try again");
  }
  const checkoutUrl = result?.checkoutUrl || result?.url;
  const sessionId = result?.sessionId || result?.id || null;
  if (!checkoutUrl) {
    console.error("pay_checkout_no_url:" + JSON.stringify(result).slice(0, 200));
    return fail(request, 502, "checkout_failed", "the payment page could not be opened; try again");
  }

  // The pending order is persisted before the visitor leaves for the hosted
  // page, so the webhook has something to match and grant against.
  if (env.DB) {
    const now = new Date().toISOString();
    try {
      await env.DB.prepare(
        "INSERT INTO orders (id, user_id, provider_ref, status, meta, created_at, updated_at) VALUES (?1, ?2, ?3, 'pending', ?4, ?5, ?5)"
      ).bind(orderId, userId, sessionId, JSON.stringify(orderMeta), now).run();
    } catch (error) {
      console.error(`pay_checkout_order: ${error?.message ?? error}`);
    }
  }

  if (wantJson(request)) {
    return json({ ok: true, redirect: checkoutUrl, orderId }, 200, { "Cache-Control": "private, no-store" });
  }
  return new Response(null, {
    status: 302,
    headers: { location: checkoutUrl, "cache-control": "private, no-store" },
  });
}

async function webhookRoute(request, env) {
  if (request.method !== "POST") return fail(request, 405, "method_not_allowed", "POST required");
  const raw = await request.text();
  let event;
  try {
    event = verifyWebhook(raw, request.headers.get("x-waffo-signature"));
  } catch (error) {
    console.error(`pay_webhook_verify: ${error?.message ?? error}`);
    return json({ error: "invalid_signature" }, 400);
  }
  const type = event?.type ?? event?.event ?? "";
  const data = event?.data ?? {};
  if (!GRANTING_EVENTS.has(type)) {
    // Unrelated notification (refunds, cancellations, disputes, domain changes):
    // acknowledged without side effects.
    return json({ ok: true, ignored: type || "unknown" });
  }

  const meta = data.productMetadata ?? {};
  const project = typeof meta.shipsite_project_id === "string" ? meta.shipsite_tier_id && meta : meta;
  if (meta.shipsite_project_id !== projectId(env)) {
    return json({ ok: true, ignored: "other_project" });
  }
  const planId = normalizePlan(meta.shipsite_tier_id ?? "");
  const expected = planPeriodMeta(planId ?? "");
  if (!planId || !expected) return json({ ok: true, ignored: "unknown_tier" });

  const externalId = data.orderMerchantExternalId;
  if (!externalId || !env.DB) return json({ ok: true, ignored: "no_order_reference" });

  const orderRow = await env.DB.prepare(
    "SELECT id, user_id, status, meta FROM orders WHERE json_extract(meta, '$.order_id') = ?1 LIMIT 1"
  ).bind(externalId).first();
  if (!orderRow) return json({ ok: true, ignored: "unknown_order" });

  let orderMeta = {};
  try { orderMeta = JSON.parse(orderRow.meta || "{}"); } catch { /* tolerated */ }
  if (orderMeta.project !== projectId(env) || orderMeta.store !== storeId(env) || orderMeta.mode !== modeOf(env)) {
    console.error(`pay_webhook_mismatch:${orderRow.id}: ${JSON.stringify(orderMeta).slice(0, 200)}`);
    return json({ ok: true, ignored: "order_mismatch" });
  }

  // Every binding must match: tier, period and the settled amount (the Pro
  // monthly intro offer makes the first charge $6 instead of $12).
  const charged = Number(data.chargedAmount ?? data.amount ?? NaN);
  const introUsd = planId === "pro" ? 6 : null;
  const amountOk = Number.isFinite(charged) &&
    (Math.abs(charged - expected.price_usd) < 0.01 || (introUsd !== null && Math.abs(charged - introUsd) < 0.01));
  if (!amountOk || (orderMeta.plan && orderMeta.plan !== planId)) {
    console.error(`pay_webhook_amount:${orderRow.id}: charged=${charged} expected=${expected.price_usd}`);
    return json({ ok: true, ignored: "amount_mismatch" });
  }

  // Atomic idempotent claim: only the first callback for a pending order grants.
  const now = new Date().toISOString();
  const claim = await env.DB.prepare(
    "UPDATE orders SET status = 'granting', updated_at = ?2 WHERE id = ?1 AND status = 'pending'"
  ).bind(orderRow.id, now).run();
  if (!claim.meta.changes) return json({ ok: true, deduped: true });

  try {
    const granted = await applyPurchase(env, orderRow.user_id, planId, {
      paymentRef: data.paymentId || data.orderId || null,
      subscriptionRef: data.subscriptionId || data.orderId || null,
      customerRef: data.customerId || data.buyerEmail || null,
      amountUsd: charged,
      test: modeOf(env) === "test",
    });
    await env.DB.prepare("UPDATE orders SET status = 'paid', updated_at = ?2 WHERE id = ?1").bind(orderRow.id, now).run();
    return json({ ok: true, granted });
  } catch (error) {
    console.error(`pay_webhook_grant: ${error?.message ?? error}`);
    await env.DB.prepare("UPDATE orders SET status = 'pending', updated_at = ?2 WHERE id = ?1").bind(orderRow.id, new Date().toISOString()).run();
    return json({ error: "grant_failed" }, 500);
  }
}
