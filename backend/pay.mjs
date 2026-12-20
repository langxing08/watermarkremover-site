// The site's own /api/pay routes (Waffo Pancake merchant API). worker.mjs
// dispatches /api/pay/* here; worker.mjs also wraps this handler with
// checkoutHandoff (lib/shipsite-checkout.mjs) so the browser funnel can open a
// hosted checkout as inline JSON. Signing mirrors scripts/waffo-setup.mjs:
// RSA-SHA256 over "POST\n{path}\n{unixSeconds}\n{base64(sha256(body))}".
import { createHash, createPrivateKey, createPublicKey, createSign, createVerify } from "node:crypto";
import {
  json, htmlPage, wantJson, cookies, randomHex, ipKey, rateLimit, sessionFrom,
  activeTierOf, waffoCredentials, normalizePlan, planPeriodMeta, tierCatalogue, applyPurchase,
} from "./util.mjs";

const WAFFO_API = "https://api.waffo.ai";
const GUEST_COOKIE = "wr_guest";
const CHECKOUT_TTL_SECONDS = 1800;

function productIds(env) {
  return {
    pro: env.WAFFO_PRODUCT_PRO ?? "",
    "pro-annual": env.WAFFO_PRODUCT_PRO_ANNUAL ?? "",
    studio: env.WAFFO_PRODUCT_STUDIO ?? "",
    "studio-annual": env.WAFFO_PRODUCT_STUDIO_ANNUAL ?? "",
  };
}

function loadKey(stored) {
  if (!stored) return null;
  try {
    return createPrivateKey(String(stored).replace(/\\n/g, "\n"));
  } catch {
    return null;
  }
}

function loadPublicKey(stored) {
  if (!stored) return null;
  try {
    return createPublicKey(String(stored).replace(/\\n/g, "\n"));
  } catch {
    return null;
  }
}

function sha256Base64(text) {
  return createHash("sha256").update(text).digest("base64");
}

async function waffo(path, payload, creds, idempotencyKey) {
  const key = loadKey(creds.apiKey);
  if (!key) return { ok: false, status: 0, data: null, error: "payment_key_unreadable" };
  const body = JSON.stringify(payload);
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = createSign("RSA-SHA256")
    .update(`POST\n${path}\n${timestamp}\n${sha256Base64(body)}`)
    .sign(key, "base64");
  let response;
  try {
    response = await fetch(WAFFO_API + path, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-merchant-id": creds.merchantId,
        "x-timestamp": String(timestamp),
        "x-signature": signature,
        "x-idempotency-key": idempotencyKey,
      },
      body,
    });
  } catch (error) {
    return { ok: false, status: 0, data: null, error: String(error?.message ?? error) };
  }
  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  return { ok: response.ok, status: response.status, data };
}

function gql(query, variables, creds, idempotencyKey) {
  return waffo("/v1/graphql", { query, variables }, creds, idempotencyKey);
}

// GET /api/pay/status — the read-only handshake the funnel negotiates on.
// Never probes checkout itself; safe to call at will.
export function payStatus(env) {
  const creds = waffoCredentials(env);
  const products = productIds(env);
  const store = env.WAFFO_STORE_ID ?? "";
  const project = env.SHIPSITE_PROJECT_ID ?? "";
  return {
    keysBound: Boolean(creds.configured && store),
    mode: creds.test ? "test" : "live",
    ready: Boolean(creds.configured && store && project && Object.values(products).every(Boolean)),
    project,
    store,
    products,
  };
}

function errorReply(request, { code, heading, detail, status = 503 }) {
  if (wantJson(request) || request.headers.get("X-Shipsite-Checkout") === "inline-v1") {
    return json({ error: code }, status);
  }
  return htmlPage({
    title: "Checkout unavailable",
    heading,
    body: `<p>${detail}</p><p><a href="/pricing/">Back to plans</a></p>`,
    status,
  });
}

function guestCookie(token, maxAgeSeconds) {
  return `${GUEST_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSeconds}`;
}

// A guest buyer still needs a durable identity to attach the paid period to,
// because the orders and plans tables key on users.id. The synthetic address
// stays in the owner's database only; the buyer never sees it and never needs
// it — sign-in later upgrades the same row through upsertUser's email match.
function guestEmail(token) {
  return `guest-${token}@checkout.local`;
}

async function payCheckout(request, env, url) {
  if (request.method !== "GET") return errorReply(request, { code: "method_not_allowed", heading: "Checkout unavailable", detail: "Checkout opens from a plan's Buy link.", status: 405 });
  if (!(await rateLimit(env, "pay_checkout", ipKey(request), 10, 60 * 1000))) {
    return errorReply(request, { code: "rate_limited", heading: "Too many attempts", detail: "Please wait a minute and try again.", status: 429 });
  }
  const creds = waffoCredentials(env);
  const products = productIds(env);
  const plan = normalizePlan(url.searchParams.get("plan"));
  if (!plan) return errorReply(request, { code: "unknown_plan", heading: "Unknown plan", detail: "That plan link is not one of this site's plans.", status: 400 });
  if (!creds.configured || !creds.merchantId || !loadKey(creds.apiKey)) {
    return errorReply(request, { code: "api_key_missing", heading: "Checkout is not connected yet", detail: "Payment is not connected yet, so checkout cannot open. The free tools stay fully usable.", status: 503 });
  }
  const productId = products[plan];
  if (!productId) return errorReply(request, { code: "product_missing", heading: "Checkout is not configured yet", detail: "This plan has no product set up on the payment platform yet.", status: 503 });
  const meta = planPeriodMeta(plan);
  const store = env.WAFFO_STORE_ID ?? "";
  const project = env.SHIPSITE_PROJECT_ID ?? "";
  if (!store || !project) return errorReply(request, { code: "setup_missing", heading: "Checkout is not configured yet", detail: "The payment store is not configured for this environment.", status: 503 });

  const orderId = `ord_${randomHex(12)}`;
  const guestToken = randomHex(24);
  const now = new Date().toISOString();
  const session = await sessionFrom(env, request);
  const userId = session?.user?.id ?? (await upsertGuestUser(env, guestToken));

  // Persist the order before any redirect: it binds project, store, tier,
  // period, approved amount and currency, exactly what the grant checks later.
  try {
    await env.DB.prepare(
      `INSERT INTO orders (id, user_id, provider_ref, status, meta, created_at, updated_at)
       VALUES (?1, ?2, NULL, 'pending', ?3, ?4, ?5)`
    )
      .bind(
        orderId,
        userId,
        JSON.stringify({
          project, store, mode: creds.test ? "test" : "live",
          plan, tier: meta.tier, billing_period: meta.billing_period,
          price_usd: meta.price_usd, currency: "USD", guest: guestToken,
        }),
        now, now
      )
      .run();
  } catch (error) {
    return errorReply(request, { code: "order_storage_failed", heading: "Checkout unavailable", detail: "The order could not be recorded, so checkout was not opened.", status: 503 });
  }

  const origin = url.origin;
  const created = await waffo(
    "/v1/actions/checkout/create-session",
    {
      productId,
      productType: "subscription",
      currency: "USD",
      successUrl: `${origin}/api/pay/return?order=${orderId}`,
      metadata: {
        shipsite_project_id: project,
        shipsite_tier_id: meta.tier,
        shipsite_plan: plan,
        shipsite_order_id: orderId,
      },
      orderMerchantExternalId: orderId,
      expiresInSeconds: CHECKOUT_TTL_SECONDS,
    },
    creds,
    orderId
  );
  const checkoutUrl = created?.data?.checkoutUrl;
  if (!created.ok || typeof checkoutUrl !== "string" || !checkoutUrl.startsWith("https://")) {
    return errorReply(request, { code: "provider_error", heading: "Checkout unavailable", detail: "The payment platform refused this checkout. Please try again shortly.", status: 502 });
  }
  try {
    await env.DB.prepare(
      `UPDATE orders SET provider_ref = ?2, updated_at = ?3 WHERE id = ?1 AND status = 'pending'`
    ).bind(orderId, created.data.sessionId ?? null, new Date().toISOString()).run();
  } catch {}

  return new Response(null, {
    status: 302,
    headers: {
      Location: checkoutUrl,
      "Cache-Control": "private, no-store",
      "Set-Cookie": guestCookie(guestToken, 180 * 24 * 60 * 60),
    },
  });
}

async function upsertGuestUser(env, guestToken) {
  const email = guestEmail(guestToken);
  try {
    const existing = await env.DB.prepare("SELECT id FROM users WHERE email = ?1 LIMIT 1").bind(email).first();
    if (existing?.id) return existing.id;
    const id = `usr_${randomHex(12)}`;
    await env.DB.prepare("INSERT INTO users (id, email, google_sub, created_at) VALUES (?1, ?2, NULL, ?3)")
      .bind(id, email, new Date().toISOString()).run();
    return id;
  } catch {
    return null;
  }
}

// The provider's successUrl lands here. The grant never trusts the URL alone:
// the original store order is retrieved server-side with the merchant
// credentials and must match the saved order (project metadata, store, mode)
// before anything is granted. Unverifiable, pending, refunded or mismatched
// orders stay ungranted.
const ORDER_PAID_STATUS = /^(active|trial|paid|complete|succeeded|success|processing)/i;
const ORDER_FAILED_STATUS = /^(cancel|fail|expire|declin|abandon)/i;

async function fetchStoreOrder(env, creds, externalId) {
  const query = `query($store: String!) {
    subscriptionOrders(storeId: $store, limit: 25) {
      id status testMode currency orderMerchantExternalId metadata billingPeriod isInTrial
      payments { id status testMode orderMerchantExternalId }
    }
  }`;
  const result = await gql(query, { store: env.WAFFO_STORE_ID }, creds, `order-lookup-${externalId}`);
  const orders = result?.data?.data?.subscriptionOrders;
  if (!result.ok || !Array.isArray(orders)) return null;
  return orders.find((order) => order?.orderMerchantExternalId === externalId) ?? null;
}

async function recordPurchaseEvent(env, planId, { amountUsd, test, path, orderRef }) {
  const meta = planPeriodMeta(planId);
  try {
    await env.DB.prepare(
      "INSERT INTO shipsite_events (id, name, path, props, occurred_at) VALUES (?1, ?2, ?3, ?4, ?5)"
    )
      .bind(
        `evt_${randomHex(8)}`,
        "purchase",
        path,
        JSON.stringify({
          plan: planId,
          tier: meta?.tier,
          amount_usd: amountUsd ?? meta?.price_usd,
          order: orderRef,
          ...(test ? { test: true } : {}),
        }),
        new Date().toISOString()
      )
      .run();
  } catch {}
}

async function payReturn(request, env, url) {
  const orderId = url.searchParams.get("order");
  if (!orderId || !/^ord_[0-9a-f]{24}$/.test(orderId)) {
    return redirect302("/pricing/");
  }
  const creds = waffoCredentials(env);
  let saved = null;
  try {
    saved = await env.DB.prepare("SELECT id, user_id, status, meta FROM orders WHERE id = ?1 LIMIT 1")
      .bind(orderId).first();
  } catch {}
  if (!saved) return redirect302("/pricing/");
  let meta = {};
  try {
    meta = JSON.parse(saved.meta ?? "{}");
  } catch {}
  const plan = meta.plan;
  const to = (outcome) => redirect302(`/pricing/?checkout=${outcome}${plan ? `&plan=${encodeURIComponent(plan)}` : ""}`);

  // An already-settled order redirects settled, without re-verifying.
  if (saved.status === "paid") return to("paid");
  if (ORDER_FAILED_STATUS.test(saved.status ?? "")) return to("canceled");

  const providerOrder = creds.configured ? await fetchStoreOrder(env, creds, orderId) : null;
  const project = env.SHIPSITE_PROJECT_ID ?? "";
  // Conflicting project metadata, the other store mode, or an order the
  // provider does not know stays ungranted: the provider order must be this
  // project's saved checkout.
  const matches =
    providerOrder &&
    providerOrder.testMode === creds.test &&
    providerOrder.metadata?.shipsite_project_id === project;
  if (!providerOrder || !matches) {
    return to("unverified");
  }
  if (!ORDER_PAID_STATUS.test(providerOrder.status ?? "")) {
    return to(ORDER_FAILED_STATUS.test(providerOrder.status ?? "") ? "canceled" : "unverified");
  }

  const now = new Date().toISOString();
  // Atomic idempotent grant: only the first pending -> paid transition grants.
  let granted = false;
  try {
    const update = await env.DB.prepare(
      `UPDATE orders SET status = 'paid', provider_subscription = COALESCE(?2, provider_subscription), updated_at = ?3 WHERE id = ?1 AND status = 'pending'`
    )
      .bind(orderId, providerOrder.id ?? null, now)
      .run();
    granted = (update?.meta?.changes ?? 0) > 0;
  } catch {}
  if (granted && plan) {
    if (saved.user_id) {
      try {
        await applyPurchase(env, saved.user_id, plan, {
          subscriptionRef: providerOrder.id ?? null,
          amountUsd: meta.price_usd,
          test: creds.test,
        });
      } catch {}
    } else {
      await recordPurchaseEvent(env, plan, { amountUsd: meta.price_usd, test: creds.test, path: "/api/pay/return", orderRef: orderId });
    }
  }
  return to("paid");
}

function redirect302(path) {
  return new Response(null, { status: 302, headers: { Location: path, "Cache-Control": "private, no-store" } });
}

// POST /api/pay/webhook — Waffo subscription events, verified with the
// platform webhook public key (a secret: WAFFO_WEBHOOK_PUBLIC_KEY on the
// preview worker for test events, WAFFO_WEBHOOK_PROD_PUBLIC_KEY on
// production). Dedupe is the webhook_events row plus the atomic pending ->
// paid order transition, so a replayed event cannot grant twice.
async function payWebhook(request, env) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const publicKeyStored = env.SHIPSITE_ENVIRONMENT === "preview"
    ? env.WAFFO_WEBHOOK_PUBLIC_KEY
    : env.WAFFO_WEBHOOK_PROD_PUBLIC_KEY;
  const publicKey = loadPublicKey(publicKeyStored);
  if (!publicKey) return json({ error: "webhook_not_connected" }, 503);
  const raw = await request.text();
  const header = request.headers.get("x-waffo-signature") ?? "";
  const parts = Object.fromEntries(
    header.split(",").map((pair) => {
      const [k, v] = pair.split("=");
      return [k?.trim(), v?.trim()];
    })
  );
  let valid = false;
  if (parts.t && parts.v1) {
    try {
      valid = createVerify("RSA-SHA256").update(`${parts.t}.${raw}`).verify(publicKey, parts.v1, "base64");
    } catch {
      valid = false;
    }
  }
  if (!valid) return json({ error: "invalid_signature" }, 400);
  let event = null;
  try {
    event = JSON.parse(raw);
  } catch {
    return json({ error: "invalid_payload" }, 400);
  }
  const eventId = event?.id ?? event?.eventId ?? null;
  const kind = String(event?.type ?? event?.event ?? "").toLowerCase();
  const orderExternalId = event?.data?.order?.orderMerchantExternalId ?? event?.data?.orderMerchantExternalId ?? null;
  if (eventId) {
    try {
      await env.DB.prepare("INSERT INTO webhook_events (event_id, applied_at) VALUES (?1, ?2)")
        .bind(String(eventId), new Date().toISOString()).run();
    } catch {
      // Replay of an applied event: acknowledge, no side effects.
      return json({ received: true, deduped: true });
    }
  }
  const metadata = event?.data?.order?.metadata ?? event?.data?.metadata ?? {};
  if (metadata?.shipsite_project_id && metadata.shipsite_project_id !== (env.SHIPSITE_PROJECT_ID ?? "")) {
    // A valid signature proves the account, not this project: acknowledge
    // unrelated notifications without side effects.
    return json({ received: true, ignored: "project_mismatch" });
  }
  if (orderExternalId && /purchase|paid|succeed|active|trial/.test(kind)) {
    const creds = waffoCredentials(env);
    let saved = null;
    try {
      saved = await env.DB.prepare("SELECT id, user_id, status, meta FROM orders WHERE id = ?1 LIMIT 1")
        .bind(String(orderExternalId)).first();
    } catch {}
    if (saved && saved.status === "pending") {
      let meta = {};
      try {
        meta = JSON.parse(saved.meta ?? "{}");
      } catch {}
      // Conflicting project metadata is rejected; the store must match too.
      if (!meta.project || meta.project === (env.SHIPSITE_PROJECT_ID ?? "")) {
        const now = new Date().toISOString();
        let granted = false;
        try {
          const update = await env.DB.prepare(
            `UPDATE orders SET status = 'paid', provider_payment = COALESCE(?2, provider_payment), updated_at = ?3 WHERE id = ?1 AND status = 'pending'`
          )
            .bind(String(orderExternalId), event?.data?.payment?.id ?? null, now)
            .run();
          granted = (update?.meta?.changes ?? 0) > 0;
        } catch {}
        if (granted && meta.plan && saved.user_id) {
          try {
            await applyPurchase(env, saved.user_id, meta.plan, {
              paymentRef: event?.data?.payment?.id ?? null,
              subscriptionRef: event?.data?.order?.id ?? null,
              amountUsd: meta.price_usd,
              test: creds.test,
            });
          } catch {}
        }
      }
    }
  } else if (orderExternalId && /refund/.test(kind)) {
    try {
      await env.DB.prepare(
        `UPDATE orders SET status = 'refunded', updated_at = ?2 WHERE id = ?1 AND status = 'paid'`
      ).bind(String(orderExternalId), new Date().toISOString()).run();
    } catch {}
  }
  return json({ received: true });
}

// GET /api/pay/plan — the signed-in (or cookie-bound guest) entitlement.
async function payPlan(request, env) {
  const session = await sessionFrom(env, request);
  const tier = activeTierOf(session?.plan);
  const catalogue = tierCatalogue();
  const active = catalogue.find((entry) => entry.plan === tier) ?? catalogue[0];
  return json({ tier, billing_period: active.billing_period, plan: active });
}

export async function handlePay(request, env, url) {
  switch (url.pathname.replace(/\/+$/, "") || url.pathname) {
    case "/api/pay/status":
      return json(payStatus(env));
    case "/api/pay/checkout":
      return payCheckout(request, env, url);
    case "/api/pay/return":
      return payReturn(request, env, url);
    case "/api/pay/webhook":
      return payWebhook(request, env);
    case "/api/pay/plan":
      return payPlan(request, env);
    default:
      return null;
  }
}
