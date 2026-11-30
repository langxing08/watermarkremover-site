// The site's API routes, served by worker.mjs for every /api/* request.
// Sessions, plans, orders and metered use live in D1 (binding DB). The only
// hosts these routes talk to are the ones the plan chose: Google sign-in
// (accounts.google.com), Waffo (the owner's payment platform) and Replicate
// (under the owner's REPLICATE_API_TOKEN). Nothing here talks to ShipSite.

import {
  json, htmlPage, wantJson, randomHex, sha256Hex, ipKey, visitorKey, monthKey,
  rateLimit, sessionFrom, activeTierOf, upsertUser, createSession,
  sessionCookie, clearedSessionCookie, waffoCredentials, tierCatalogue,
  normalizePlan, planPeriodMeta, applyPurchase,
} from "./util.mjs";

const DAY_MS = 24 * 60 * 60 * 1000;

function originOf(request) {
  const url = new URL(request.url);
  const proto = request.headers.get("x-forwarded-proto") ?? url.protocol.replace(":", "");
  return `${proto}://${url.host}`;
}

function redirect(location) {
  return new Response(null, { status: 302, headers: { location, "cache-control": "no-store" } });
}

function dbMissing() {
  return json({ error: "db_not_configured", detail: "the site's D1 database is not bound yet" }, 503);
}

// The account and pricing panels poll /api/auth/me and /api/pay/plan on every
// load; a session-store hiccup there must answer a stable 503 JSON with a
// stable error code, never surface as a 500 handler_error.
async function sessionOrStorageError(env, request) {
  try {
    return { session: await sessionFrom(env, request) };
  } catch (error) {
    console.error(`session_lookup_failed: ${error?.message ?? error}`);
    return { failure: json({ error: "storage_unavailable", detail: "the session store did not answer; try again in a moment" }, 503) };
  }
}

export async function handleApiRequest(request, env, url) {
  const path = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, "") : url.pathname;
  try {
    switch (path) {
      case "/api/_site/contact": return await contactRoute(request, env);
      case "/api/_site/events": return await eventsRoute(request, env);
      case "/api/auth/me": return await meRoute(request, env);
      case "/api/auth/google/start": return await googleStartRoute(request, env, url);
      case "/api/auth/google/callback": return await googleCallbackRoute(request, env, url);
      case "/api/auth/logout": return await logoutRoute(request, env);
      case "/api/pay/plan": return await planRoute(request, env);
      case "/api/pay/checkout": return await checkoutRoute(request, env, url);
      case "/api/pay/return": return await payReturnRoute(request, env, url);
      case "/api/pay/webhook": return await webhookRoute(request, env);
      case "/api/pay/portal": return await portalRoute(request, env);
      case "/api/refine": return await refineRoute(request, env);
      default: return json({ error: "not_found", detail: `no route for ${path}` }, 404);
    }
  } catch (error) {
    console.error(`api_error:${path}: ${error?.stack ?? error}`);
    return json({ error: "internal_error", detail: "the request failed; try again" }, 500);
  }
}

/* ---------- contact form ---------- */

async function contactRoute(request, env) {
  if (!env.DB) return dbMissing();
  if (request.method !== "POST") return json({ error: "method_not_allowed", detail: "POST required" }, 405);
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
    return json({ error: "rate_limited", detail: "too many messages from one visitor this hour; try again later" }, 429);
  }
  let body = null;
  try { body = await request.json(); } catch { /* handled below */ }
  const email = String(body?.email ?? "").trim();
  const message = String(body?.message ?? "").trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || message.length < 1 || message.length > 4000) {
    return json({ error: "invalid_input", detail: "an email address and a message of up to 4000 characters are required" }, 400);
  }
  try {
    await env.DB.prepare("INSERT INTO shipsite_contact_messages (email, message, created_at) VALUES (?1, ?2, ?3)")
      .bind(email, message, new Date().toISOString())
      .run();
  } catch (error) {
    console.error(`contact_store_failed: ${error?.message ?? error}`);
    return json({ error: "storage_unavailable", detail: "the message could not be stored; the site's database is not ready — nothing was lost, please try again" }, 503);
  }
  return json({ ok: true });
}

/* ---------- product analytics ---------- */

async function eventsRoute(request, env) {
  if (!env.DB) return dbMissing();
  if (request.method !== "POST") return json({ error: "method_not_allowed", detail: "POST required" }, 405);
  if (!(await rateLimit(env, "events", await visitorKey(request), 300, 60 * 60 * 1000))) {
    return json({ error: "rate_limited", detail: "too many events from one visitor this hour" }, 429);
  }
  let body = null;
  try { body = await request.json(); } catch { /* handled below */ }
  const name = String(body?.name ?? "");
  if (!/^[a-z][a-z0-9_]{1,39}$/.test(name)) {
    return json({ error: "invalid_event", detail: "event name must be snake_case, 2-40 characters" }, 400);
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
    console.error(`event_store_failed: ${error?.message ?? error}`);
    return json({ error: "storage_unavailable", detail: "the event could not be stored; the site's database is not ready" }, 503);
  }
  // Occasional housekeeping: events older than 90 days are deleted, expired
  // sessions and unused sign-in states go with them.
  if (Math.random() < 0.05) {
    // Housekeeping is best-effort: a missing table must not fail the event
    // that was just stored.
    try {
      const now = new Date().toISOString();
      await env.DB.prepare("DELETE FROM shipsite_events WHERE occurred_at < ?1").bind(new Date(Date.now() - 90 * DAY_MS).toISOString()).run();
      await env.DB.prepare("DELETE FROM oauth_states WHERE created_at < ?1").bind(new Date(Date.now() - DAY_MS).toISOString()).run();
      await env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?1").bind(now).run();
    } catch { /* keep the ok answer */ }
  }
  return json({ ok: true });
}

/* ---------- Google sign-in ---------- */

async function meRoute(request, env) {
  if (!env.DB) return dbMissing();
  const lookup = await sessionOrStorageError(env, request);
  if (lookup.failure) return lookup.failure;
  const session = lookup.session;
  if (!session) return json({ signed_in: false, tier: "free" });
  const tier = activeTierOf(session.plan);
  return json({
    signed_in: true,
    email: session.user.email,
    tier,
    billing_period: tier === "free" ? "none" : session.plan?.billing_period ?? "none",
    renews_at: tier === "free" ? null : session.plan?.renews_at ?? null,
  });
}

async function googleStartRoute(request, env, url) {
  if (!env.DB) return dbMissing();
  if (!(await rateLimit(env, "signin", ipKey(request), 10, 60_000))) {
    return json({ error: "rate_limited", detail: "too many sign-in attempts; wait a minute" }, 429);
  }
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
    const payload = { error: "google_auth_not_configured", detail: "owner has not added GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET yet" };
    return wantJson(request)
      ? json(payload, 503)
      : htmlPage({
          status: 503,
          title: "Sign-in isn't set up yet",
          heading: "Sign-in isn't set up yet",
          body: `<p>Google sign-in is not connected on this site yet (<code>google_auth_not_configured</code>) — connecting it is the site owner's step, not something you did.</p>
<p>You don't need an account for the main job: <a href="/">the on-device watermark eraser runs free without signing in</a>.</p>`,
        });
  }
  const state = randomHex(24);
  const rawReturn = url.searchParams.get("return_to") ?? "/account/";
  const returnTo = rawReturn.startsWith("/") && !rawReturn.startsWith("//") ? rawReturn : "/account/";
  await env.DB.prepare("INSERT INTO oauth_states (state, return_to, created_at) VALUES (?1, ?2, ?3)")
    .bind(state, returnTo, new Date().toISOString())
    .run();
  const redirectUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  redirectUrl.searchParams.set("response_type", "code");
  redirectUrl.searchParams.set("client_id", env.GOOGLE_CLIENT_ID);
  redirectUrl.searchParams.set("redirect_uri", `${originOf(request)}/api/auth/google/callback`);
  redirectUrl.searchParams.set("scope", "openid email profile");
  redirectUrl.searchParams.set("state", state);
  redirectUrl.searchParams.set("prompt", "select_account");
  if (wantJson(request)) return json({ redirect: redirectUrl.toString() });
  return redirect(redirectUrl.toString());
}

// JWT payload decode without verification: the id_token comes straight from
// Google's token endpoint over TLS in the same request it was minted for.
function decodeIdToken(idToken) {
  try {
    const part = String(idToken).split(".")[1] ?? "";
    const normalized = part.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
    const text = atob(padded);
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(text, (ch) => ch.charCodeAt(0))));
  } catch {
    return null;
  }
}

async function googleCallbackRoute(request, env, url) {
  if (!env.DB) return dbMissing();
  const browser = !wantJson(request);
  if (!env.GOOGLE_CLIENT_SECRET) {
    const payload = { error: "google_not_connected", detail: "owner has not added GOOGLE_CLIENT_SECRET yet" };
    return wantJson(request)
      ? json(payload, 503)
      : htmlPage({
          status: 503,
          title: "Sign-in isn't set up yet",
          heading: "Sign-in isn't set up yet",
          body: `<p>Google sign-in is not connected on this site yet (<code>google_not_connected</code>). <a href="/">The on-device eraser needs no account.</a></p>`,
        });
  }
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const fail = (payload, status = 400) =>
    browser ? redirect("/account/?signin=error") : json(payload, status);
  if (!code || !state) return fail({ error: "invalid_state", detail: "missing code or state" });
  const row = await env.DB.prepare("SELECT return_to FROM oauth_states WHERE state = ?1").bind(state).first();
  await env.DB.prepare("DELETE FROM oauth_states WHERE state = ?1").bind(state).run();
  if (!row) return fail({ error: "invalid_state", detail: "unknown or already-used sign-in state" });
  let tokens = null;
  try {
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: env.GOOGLE_CLIENT_ID,
        client_secret: env.GOOGLE_CLIENT_SECRET,
        redirect_uri: `${originOf(request)}/api/auth/google/callback`,
        grant_type: "authorization_code",
      }),
    });
    if (tokenRes.ok) tokens = await tokenRes.json();
  } catch {
    tokens = null;
  }
  const claims = tokens ? decodeIdToken(tokens.id_token) : null;
  const email = claims?.email;
  const googleSub = claims?.sub;
  if (!email || !googleSub) {
    return fail({ error: "exchange_failed", detail: "Google sign-in did not return an email; try again" });
  }
  const userId = await upsertUser(env, { email, googleSub });
  const token = await createSession(env, userId);
  return new Response(null, {
    status: 302,
    headers: { location: row.return_to || "/account/", "cache-control": "no-store", "set-cookie": sessionCookie(token) },
  });
}

async function logoutRoute(request, env) {
  if (!env.DB) return dbMissing();
  const session = await sessionFrom(env, request);
  if (session) {
    await env.DB.prepare("DELETE FROM sessions WHERE token = ?1").bind(session.token).run();
  }
  return json({ ok: true }, 200, { "set-cookie": clearedSessionCookie() });
}

/* ---------- plans and entitlements ---------- */

async function usageUsed(env, userId) {
  const row = await env.DB.prepare("SELECT used FROM usage_counters WHERE subject = ?1 AND period = ?2")
    .bind(userId, monthKey())
    .first();
  return row?.used ?? 0;
}

function catalogueRowFor(tier, billingPeriod) {
  const catalogue = tierCatalogue();
  if (tier === "free") return catalogue[0];
  const planId = billingPeriod === "year" ? `${tier}-annual` : tier;
  return catalogue.find((p) => p.plan === planId) ?? catalogue.find((p) => p.plan === tier) ?? catalogue[0];
}

async function planRoute(request, env) {
  if (!env.DB) return dbMissing();
  const catalogue = tierCatalogue();
  const waffo = waffoCredentials(env);
  const lookup = await sessionOrStorageError(env, request);
  if (lookup.failure) return lookup.failure;
  const session = lookup.session;
  if (!session) {
    return json({
      tier: "free",
      billing_period: "none",
      cloud_refine_limit: catalogue[0].cloud_refine_limit,
      cloud_refine_remaining: 0,
      plans: catalogue,
      offers: [],
      checkout_available: waffo.configured,
    });
  }
  const tier = activeTierOf(session.plan);
  const row = catalogueRowFor(tier, session.plan?.billing_period);
  const used = tier === "free" ? 0 : await usageUsed(env, session.user.id);
  return json({
    tier,
    billing_period: session.plan?.billing_period ?? "none",
    cloud_refine_limit: row.cloud_refine_limit,
    cloud_refine_remaining: Math.max(0, row.cloud_refine_limit - used),
    plans: catalogue,
    offers: [], // the intro offer has no server-wide end date, so no offer window is advertised
    checkout_available: waffo.configured,
  });
}

/* ---------- Waffo checkout, portal and webhook ---------- */

// Endpoint paths follow docs.waffo.ai (the Pancake API). None of this runs
// before the owner's PAYMENT_* keys exist — and the site config keeps sales
// paused until then — so verify the paths against the live docs as part of
// connecting the owner's account.
const WAFFO_API_BASE = "https://api.waffo.ai/v1";

function waffoHeaders(waffo) {
  return { authorization: `Bearer ${waffo.apiKey}`, "x-merchant-id": waffo.merchantId, "content-type": "application/json" };
}

// The Waffo helpers report upstream failures as Error("waffo_<call>_<status>")
// (or "waffo_<call>_malformed", which carries no status). The routes turn
// that into a real answer — stable error code plus the provider's own HTTP
// status — instead of letting the throw become a 500 handler_error.
function upstreamStatusOf(error) {
  const match = String(error?.message ?? "").match(/_(\d{3})\b/);
  return match ? Number(match[1]) : null;
}

async function waffoCreateCheckout(env, waffo, { planId, priceUsd, email, origin, landing }) {
  const res = await fetch(`${WAFFO_API_BASE}/checkouts`, {
    method: "POST",
    headers: waffoHeaders(waffo),
    body: JSON.stringify({
      amount: Math.round(priceUsd * 100),
      currency: "USD",
      description: `WatermarkRemover ${planId}`,
      client_reference_id: email,
      success_url: `${origin}/api/pay/return?ref={CHECKOUT_ID}`,
      cancel_url: `${origin}/pricing/?checkout=cancelled`,
      metadata: { plan: planId, shipsite_project_id: env.SHIPSITE_PROJECT_ID ?? "", landing },
    }),
  });
  if (!res.ok) throw new Error(`waffo_checkout_${res.status}`);
  const data = await res.json();
  const url = data?.url ?? data?.checkout_url;
  const ref = data?.id ?? data?.checkout_id;
  if (typeof url !== "string" || typeof ref !== "string") throw new Error("waffo_checkout_malformed");
  return { url, ref };
}

async function waffoGetOrder(env, waffo, ref) {
  const res = await fetch(`${WAFFO_API_BASE}/orders/${encodeURIComponent(ref)}`, {
    headers: { authorization: `Bearer ${waffo.apiKey}`, "x-merchant-id": waffo.merchantId },
  });
  if (!res.ok) throw new Error(`waffo_order_${res.status}`);
  return res.json();
}

async function waffoCreatePortal(env, waffo, session, origin) {
  const res = await fetch(`${WAFFO_API_BASE}/billing_portal_sessions`, {
    method: "POST",
    headers: waffoHeaders(waffo),
    body: JSON.stringify({
      customer_email: session.user.email,
      return_url: `${origin}/account/`,
    }),
  });
  if (!res.ok) throw new Error(`waffo_portal_${res.status}`);
  const data = await res.json();
  const url = data?.url ?? data?.portal_url;
  if (typeof url !== "string") throw new Error("waffo_portal_malformed");
  return url;
}

const waffoNotConnectedPage = () =>
  htmlPage({
    status: 503,
    title: "The payment provider isn't connected yet",
    heading: "Checkout isn't open yet",
    body: `<p>The plans on the <a href="/pricing/">pricing page</a> describe what each tier includes, but nothing is sold yet (<code>waffo_not_connected</code>): the site owner hasn't connected the payment provider, so no charge can happen.</p>
<p>The on-device eraser stays free and needs no account.</p>`,
  });

async function checkoutRoute(request, env, url) {
  if (!env.DB) return dbMissing();
  if (!(await rateLimit(env, "checkout", ipKey(request), 10, 60_000))) {
    return json({ error: "rate_limited", detail: "too many checkout attempts; wait a minute" }, 429);
  }
  const browser = !wantJson(request);
  const planId = normalizePlan(url.searchParams.get("plan"));
  if (!planId || planId === "free") {
    const payload = { error: "invalid_plan", detail: "plan must be one of pro, pro-annual, studio, studio-annual" };
    return browser
      ? htmlPage({
          status: 400,
          title: "Unknown plan",
          heading: "That plan isn't offered",
          body: `<p>The plans this site sells are Pro and Studio — see the <a href="/pricing/">pricing page</a>.</p>`,
        })
      : json(payload, 400);
  }
  const waffo = waffoCredentials(env);
  if (!waffo.configured) {
    const payload = { error: "waffo_not_connected", detail: "the site's payment provider is not connected yet" };
    return browser ? waffoNotConnectedPage() : json(payload, 503);
  }
  const session = await sessionFrom(env, request);
  if (!session) {
    const query = url.searchParams.toString();
    const signIn = `/api/auth/google/start?return_to=${encodeURIComponent(`${url.pathname}${query ? `?${query}` : ""}`)}`;
    return browser
      ? redirect(signIn)
      : json({ error: "auth_required", detail: "sign in first; you come straight back to checkout", redirect: signIn }, 401);
  }
  const tier = activeTierOf(session.plan);
  if (tier !== "free") {
    return browser
      ? redirect("/account/")
      : json({ error: "already_subscribed", detail: "an active plan exists; manage it from your account", redirect: "/api/pay/portal" }, 409);
  }
  const meta = planPeriodMeta(planId);
  const landing = url.searchParams.get("landing") ?? "/pricing/";
  let checkout;
  try {
    checkout = await waffoCreateCheckout(env, waffo, {
      planId,
      priceUsd: meta.price_usd,
      email: session.user.email,
      origin: originOf(request),
      landing,
    });
  } catch (error) {
    const providerStatus = upstreamStatusOf(error);
    console.error(`checkout_upstream_failed: ${error?.message ?? error}`);
    return browser
      ? htmlPage({ status: 502, title: "Checkout didn't open", heading: "Checkout didn't open", body: `<p>The payment provider did not open checkout just now${providerStatus ? ` (status ${providerStatus})` : ""}. Nothing was charged — you can retry from the <a href="/pricing/">pricing page</a>.</p>` })
      : json({ error: "checkout_failed", provider: "waffo", provider_status: providerStatus, detail: "the payment provider refused the checkout; nothing was charged" }, 502);
  }
  await env.DB.prepare("INSERT INTO orders (id, user_id, provider_ref, status, meta, created_at, updated_at) VALUES (?1, ?2, ?3, 'pending', ?4, ?5, ?5)")
    .bind(
      `ord_${randomHex(12)}`,
      session.user.id,
      checkout.ref,
      JSON.stringify({ plan: planId, amount_usd: meta.price_usd, landing, test: waffo.test }),
      new Date().toISOString()
    )
    .run();
  return browser ? redirect(checkout.url) : json({ url: checkout.url });
}

async function payReturnRoute(request, env, url) {
  if (!env.DB) return dbMissing();
  const browser = !wantJson(request);
  const ref = url.searchParams.get("ref");
  const waffo = waffoCredentials(env);
  if (!waffo.configured) {
    const payload = { error: "waffo_not_connected", detail: "the site's payment provider is not connected yet" };
    return browser ? waffoNotConnectedPage() : json(payload, 503);
  }
  if (!ref) {
    return browser
      ? redirect("/account/")
      : json({ error: "unknown_ref", detail: "no order reference was given" }, 400);
  }
  const order = await env.DB.prepare("SELECT * FROM orders WHERE provider_ref = ?1 OR id = ?1 LIMIT 1").bind(ref).first();
  if (!order) {
    return browser
      ? redirect("/account/")
      : json({ error: "unknown_ref", detail: "no order matches this reference" }, 400);
  }
  let remote = null;
  try { remote = await waffoGetOrder(env, waffo, ref); } catch { remote = null; }
  const paid = Boolean(
    remote && (remote.status === "paid" || remote.status === "succeeded" || remote.payment_status === "paid")
  );
  if (paid && order.status !== "paid") {
    const meta = safeOrderMeta(order);
    await applyPurchase(env, order.user_id, meta.plan ?? "", {
      paymentRef: remote?.payment_id,
      subscriptionRef: remote?.subscription_id,
      customerRef: remote?.customer_id,
      amountUsd: meta.amount_usd,
      test: waffo.test,
    });
  }
  return browser
    ? redirect("/account/")
    : json({ ok: true, order_status: paid ? "paid" : String(remote?.status ?? order.status) });
}

// Order meta is written by this API as JSON, but a truncated row or a
// hand-edited one must not take the payment return or a signed webhook down:
// parse defensively — the route answers, it never throws.
function safeOrderMeta(order) {
  try {
    return JSON.parse(order?.meta ?? "{}") ?? {};
  } catch {
    return {};
  }
}

function base64ToBytes(b64) {
  const normalized = String(b64).replace(/-/g, "+").replace(/_/g, "/").replace(/-----BEGIN PUBLIC KEY-----|-----END PUBLIC KEY-----|\s+/g, "");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  const text = atob(padded);
  return Uint8Array.from(text, (ch) => ch.charCodeAt(0));
}

// X-Waffo-Signature: t=<unix seconds>,v1=<rsa-sha256 of "t.body">
async function verifyWaffoSignature(publicKeyPem, header, rawBody) {
  try {
    const parts = {};
    for (const piece of String(header).split(",")) {
      const idx = piece.indexOf("=");
      if (idx > 0) parts[piece.slice(0, idx).trim()] = piece.slice(idx + 1).trim();
    }
    const timestamp = parts["t"];
    const signature = parts["v1"];
    if (!timestamp || !signature) return false;
    const key = await crypto.subtle.importKey(
      "spki",
      base64ToBytes(publicKeyPem),
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"]
    );
    const data = new TextEncoder().encode(`${timestamp}.${rawBody}`);
    return await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, base64ToBytes(signature), data);
  } catch {
    return false;
  }
}

async function findOrderForEvent(env, data) {
  const refs = [data?.order_id, data?.checkout_id, data?.payment_id, data?.client_reference_id].filter(
    (v) => typeof v === "string" && v.length > 0
  );
  for (const ref of refs) {
    const row = await env.DB.prepare("SELECT * FROM orders WHERE provider_ref = ?1 OR id = ?1 LIMIT 1").bind(ref).first();
    if (row) return row;
  }
  const sub = typeof data?.subscription_id === "string" ? data.subscription_id : null;
  if (sub) {
    const row = await env.DB.prepare("SELECT * FROM orders WHERE provider_subscription = ?1 LIMIT 1").bind(sub).first();
    if (row) return row;
  }
  const cust = typeof data?.customer_id === "string" ? data.customer_id : null;
  if (cust) {
    return (
      (await env.DB.prepare("SELECT * FROM orders WHERE provider_customer = ?1 AND status = 'paid' ORDER BY updated_at DESC LIMIT 1").bind(cust).first()) ?? null
    );
  }
  return null;
}

async function webhookRoute(request, env) {
  if (!env.DB) return dbMissing();
  if (request.method !== "POST") return json({ error: "method_not_allowed", detail: "POST required" }, 405);
  const rawBody = await request.text();
  const waffo = waffoCredentials(env);
  const publicKey = waffo.test ? env.WAFFO_WEBHOOK_TEST_PUBLIC_KEY : env.WAFFO_WEBHOOK_PROD_PUBLIC_KEY;
  if (!publicKey) {
    return json({ error: "waffo_not_connected", detail: "webhook verification key not set (WAFFO_WEBHOOK_*_PUBLIC_KEY)" }, 503);
  }
  if (!(await verifyWaffoSignature(publicKey, request.headers.get("x-waffo-signature") ?? "", rawBody))) {
    return json({ error: "invalid_signature", detail: "the webhook signature did not verify" }, 400);
  }
  let event = null;
  try { event = JSON.parse(rawBody); } catch { event = null; }
  const eventId = String(event?.id ?? event?.event_id ?? "");
  if (!event || !eventId) return json({ error: "invalid_payload", detail: "body must be a JSON event with an id" }, 400);
  try {
    await env.DB.prepare("INSERT INTO webhook_events (event_id, applied_at) VALUES (?1, ?2)").bind(eventId, new Date().toISOString()).run();
  } catch {
    return json({ ok: true, duplicate: true });
  }
  const type = String(event?.type ?? "");
  const data = event?.data && typeof event.data === "object" ? event.data : {};
  const now = new Date().toISOString();
  const order = await findOrderForEvent(env, data);
  if (order && (type.includes("refund"))) {
    await env.DB.prepare("UPDATE orders SET status = 'refunded', updated_at = ?2 WHERE id = ?1").bind(order.id, now).run();
    // A refund ends the entitlement now; activeTierOf drops the visitor to free.
    await env.DB.prepare("UPDATE plans SET tier = 'free', billing_period = 'none', renews_at = ?2, updated_at = ?2 WHERE user_id = ?1")
      .bind(order.user_id, now)
      .run();
    const meta = safeOrderMeta(order);
    await env.DB.prepare("INSERT INTO shipsite_events (id, name, path, props, occurred_at) VALUES (?1, ?2, ?3, ?4, ?5)")
      .bind(`evt_${randomHex(8)}`, "purchase_refunded", "/api/pay/webhook", JSON.stringify({ plan: meta.plan, amount_usd: data.amount_usd ?? meta.amount_usd }), now)
      .run();
  } else if (order && (type.includes("paid") || type.includes("renewed") || type.includes("subscription_activated"))) {
    const meta = safeOrderMeta(order);
    await applyPurchase(env, order.user_id, meta.plan ?? "", {
      paymentRef: data.payment_id,
      subscriptionRef: data.subscription_id,
      customerRef: data.customer_id,
      amountUsd: data.amount_usd ?? meta.amount_usd,
      test: waffo.test,
    });
    await env.DB.prepare("UPDATE orders SET status = 'paid', updated_at = ?2 WHERE id = ?1").bind(order.id, now).run();
  } else if (order && type.includes("cancel")) {
    // Keep the entitlement until the paid period ends; activeTierOf handles the fall to free.
    await env.DB.prepare("UPDATE orders SET status = 'canceled', updated_at = ?2 WHERE id = ?1").bind(order.id, now).run();
  }
  return json({ ok: true });
}

async function portalRoute(request, env) {
  if (!env.DB) return dbMissing();
  const browser = !wantJson(request);
  const waffo = waffoCredentials(env);
  if (!waffo.configured) {
    const payload = { error: "waffo_not_connected", detail: "the billing portal opens once the payment provider is connected" };
    return browser
      ? htmlPage({
          status: 503,
          title: "The billing portal isn't available yet",
          heading: "The billing portal isn't available yet",
          body: `<p>Plan management opens when the site owner connects the payment provider (<code>waffo_not_connected</code>). Nothing renews today, so there is nothing to cancel.</p>`,
        })
      : json(payload, 503);
  }
  const session = await sessionFrom(env, request);
  if (!session) {
    const signIn = `/api/auth/google/start?return_to=${encodeURIComponent("/api/pay/portal")}`;
    return browser
      ? redirect(signIn)
      : json({ error: "auth_required", detail: "sign in as the buyer to open the portal", redirect: signIn }, 401);
  }
  const tier = activeTierOf(session.plan);
  if (tier === "free") {
    return browser ? redirect("/account/") : json({ error: "no_subscription", detail: "no active plan to manage" }, 400);
  }
  let portalUrl;
  try {
    portalUrl = await waffoCreatePortal(env, waffo, session, originOf(request));
  } catch (error) {
    const providerStatus = upstreamStatusOf(error);
    console.error(`portal_upstream_failed: ${error?.message ?? error}`);
    return browser
      ? htmlPage({ status: 502, title: "The billing portal didn't open", heading: "The billing portal didn't open", body: `<p>The payment provider did not open plan management just now${providerStatus ? ` (status ${providerStatus})` : ""}. Nothing is charged by this attempt — try again later from <a href="/account/">your account</a>.</p>` })
      : json({ error: "portal_failed", provider: "waffo", provider_status: providerStatus, detail: "the payment provider refused the billing-portal request; try again later" }, 502);
  }
  return browser ? redirect(portalUrl) : json({ url: portalUrl });
}

/* ---------- cloud refine (the paid lane) ---------- */

// Forwards the visitor's photo and mask to Replicate under the owner's token.
// No bytes are stored: only job id, input hash (60-second duplicate guard)
// and outcome, hard-deleted after 24 hours.
async function refineRoute(request, env) {
  if (!env.DB) return dbMissing();
  if (request.method !== "POST") return json({ error: "method_not_allowed", detail: "POST required" }, 405);
  if (!(await rateLimit(env, "refine", await visitorKey(request), 10, 60_000))) {
    return json({ error: "rate_limited", detail: "too many refine attempts; wait a minute" }, 429);
  }
  const session = await sessionFrom(env, request);
  if (!session) return json({ error: "auth_required", detail: "sign in with an active plan to refine in the cloud" }, 401);
  const tier = activeTierOf(session.plan);
  if (tier === "free") {
    return json({ error: "upgrade_required", detail: "the free tier erases on-device; cloud refine needs Pro or Studio" }, 402);
  }
  const row = catalogueRowFor(tier, session.plan?.billing_period);
  const used = await usageUsed(env, session.user.id);
  if (used >= row.cloud_refine_limit) {
    return json({ error: "quota_exceeded", detail: "this month's cloud refine allowance is used up; it resets at the start of next month" }, 429);
  }
  const token = env.REPLICATE_API_TOKEN;
  if (!token) return json({ error: "replicate_not_connected", detail: "the owner has not added REPLICATE_API_TOKEN yet" }, 503);
  let body = null;
  try { body = await request.json(); } catch { /* handled below */ }
  const image = String(body?.image_data_uri ?? "");
  const mask = String(body?.mask_data_uri ?? "");
  if (!image.startsWith("data:image/") || !mask.startsWith("data:image/")) {
    return json({ error: "invalid_input", detail: "image_data_uri and mask_data_uri (data URLs) are required" }, 400);
  }
  if (image.length > 24_000_000 || mask.length > 24_000_000) {
    return json({ error: "invalid_input", detail: "the photo or mask is too large to refine" }, 400);
  }
  const inputHash = await sha256Hex(`${session.user.id}:${image}`);
  await env.DB.prepare("DELETE FROM refine_jobs WHERE created_at < ?1").bind(new Date(Date.now() - DAY_MS).toISOString()).run();
  const dup = await env.DB.prepare("SELECT id FROM refine_jobs WHERE user_id = ?1 AND input_hash = ?2 AND created_at > ?3 LIMIT 1")
    .bind(session.user.id, inputHash, new Date(Date.now() - 60_000).toISOString())
    .first();
  if (dup) return json({ error: "duplicate_request", detail: "this exact image was refined seconds ago; reuse that result" }, 409);
  let prediction = null;
  try {
    prediction = await replicateInpaint(env, token, image, mask);
  } catch (error) {
    console.error(`refine_replicate_failed: ${error?.message ?? error}`);
  }
  const succeeded = prediction?.status === "succeeded";
  const output = prediction?.output;
  const resultUrls = Array.isArray(output)
    ? output.filter((u) => typeof u === "string")
    : typeof output === "string"
      ? [output]
      : [];
  await env.DB.prepare("INSERT INTO refine_jobs (id, user_id, input_hash, created_at, status) VALUES (?1, ?2, ?3, ?4, ?5)")
    .bind(`rj_${randomHex(8)}`, session.user.id, inputHash, new Date().toISOString(), succeeded ? "succeeded" : "failed")
    .run();
  if (succeeded) {
    const now = new Date().toISOString();
    await env.DB.prepare(
      `INSERT INTO usage_counters (subject, period, used, updated_at) VALUES (?1, ?2, 1, ?3)
       ON CONFLICT (subject, period) DO UPDATE SET used = used + 1, updated_at = ?3`
    )
      .bind(session.user.id, monthKey(), now)
      .run();
  }
  return json({
    job_id: String(prediction?.id ?? `rj_${randomHex(8)}`),
    status: succeeded ? "succeeded" : "failed",
    result_urls: resultUrls,
  });
}

// Replicate's hosted LaMa inpainting (the plan's cloud model). A pinned
// version goes in the REPLICATE_MODEL_VERSION var; without it the model
// endpoint is used, which always serves its current version. Verify both
// against replicate.com/docs when connecting the owner's token.
async function replicateInpaint(env, token, imageDataUri, maskDataUri) {
  const base = "https://api.replicate.com/v1";
  const headers = { authorization: `Bearer ${token}`, "content-type": "application/json", prefer: "wait" };
  const input = { image: imageDataUri, mask: maskDataUri };
  const version = env.REPLICATE_MODEL_VERSION;
  const res = await fetch(version ? `${base}/predictions` : `${base}/models/cjwbw/lama/predictions`, {
    method: "POST",
    headers,
    body: JSON.stringify(version ? { version, input } : { input }),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`replicate_${res.status}: ${detail.slice(0, 200)}`);
  }
  return res.json();
}
