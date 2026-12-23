// Shared helpers for the site's API routes. worker.mjs imports the router in
// ./api.mjs, which imports this module; nothing here touches the pages.

export const SESSION_COOKIE = "wr_session";
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
}

export function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}

// A visitor can open checkout / portal / sign-in routes by hand, so when the
// underlying feature is not connected (or needs sign-in) they get a small
// human-readable page, never raw JSON. Fetch callers still get JSON.
export function htmlPage({ title, heading, body, status = 200, headers = {}, style = "" }) {
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<meta name="robots" content="noindex">
<style>
  body { margin: 0; background: #f2f4f3; color: #16211d; font: 17px/1.6 "Public Sans", system-ui, sans-serif; }
  main { max-width: 34rem; margin: 14vh auto 0; padding: 0 20px; }
  h1 { font-size: 1.6rem; line-height: 1.25; margin: 0 0 12px; }
  p { margin: 0 0 16px; }
  a { color: #0e6b4f; font-weight: 600; }
  code { background: #ffffff; padding: 2px 6px; border-radius: 6px; font-size: 0.85em; }
  ${style}
</style>
</head>
<body>
<main>
<h1>${escapeHtml(heading)}</h1>
${body}
</main>
</body>
</html>`;
  return new Response(html, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", ...headers } });
}

// True when the caller is an API client (fetch, server-to-server) rather than
// a visitor following a link in a browser.
export function wantJson(request) {
  const accept = request.headers.get("accept") ?? "";
  return accept.includes("application/json") || accept.includes("application/*+json");
}

export function cookies(request) {
  const header = request.headers.get("cookie") ?? "";
  const out = {};
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx > 0) out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

export function randomHex(bytes) {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return [...buf].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function ipKey(request) {
  return request.headers.get("cf-connecting-ip") ?? request.headers.get("x-forwarded-for") ?? "unknown";
}

// Visitor key for analytics rate limiting: the QA visit id when present,
// otherwise a hash of the IP.
export async function visitorKey(request) {
  const visit = request.headers.get("x-shipsite-qa-visit");
  if (visit) return `visit:${visit.slice(0, 80)}`;
  return `ip:${(await sha256Hex(ipKey(request))).slice(0, 16)}`;
}

export function monthKey(date = new Date()) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

// Fixed-window limiter. Returns true when the call is within the limit.
export async function rateLimit(env, name, id, limit, windowMs) {
  if (!env.DB) return true;
  const now = Date.now();
  const windowStart = now - (now % windowMs);
  const bucket = `${name}:${id}`;
  try {
    const row = await env.DB.prepare(
      `INSERT INTO rate_limits (bucket, window_start, count) VALUES (?1, ?2, 1)
       ON CONFLICT (bucket, window_start) DO UPDATE SET count = count + 1
       RETURNING count`
    )
      .bind(bucket, windowStart)
      .first();
    if (Math.random() < 0.02) {
      await env.DB.prepare("DELETE FROM rate_limits WHERE window_start < ?1").bind(now - 24 * 60 * 60 * 1000).run();
    }
    return (row?.count ?? 1) <= limit;
  } catch {
    return true; // a limiter outage never blocks the visitor-facing path
  }
}

const sessionSelect = `
  SELECT s.token, u.id AS user_id, u.email, u.created_at AS user_created_at,
         p.tier AS plan_tier, p.billing_period AS plan_period, p.renews_at AS plan_renews_at
  FROM sessions s
  JOIN users u ON u.id = s.user_id
  LEFT JOIN plans p ON p.user_id = u.id
  WHERE s.token = ?1 AND s.expires_at > ?2
  LIMIT 1`;

export async function sessionFrom(env, request) {
  if (!env.DB) return null;
  const token = cookies(request)[SESSION_COOKIE];
  if (!token) return null;
  try {
    const row = await env.DB.prepare(sessionSelect).bind(token, new Date().toISOString()).first();
    if (!row) return null;
    return {
      token,
      user: { id: row.user_id, email: row.email },
      plan: row.plan_tier ? { tier: row.plan_tier, billing_period: row.plan_period, renews_at: row.plan_renews_at } : null,
    };
  } catch {
    return null;
  }
}

// A plan counts while the paid period it bought has not ended.
export function activeTierOf(plan) {
  if (!plan?.tier || plan.tier === "free") return "free";
  const renews = Date.parse(plan.renews_at ?? "");
  return Number.isFinite(renews) && renews > Date.now() ? plan.tier : "free";
}

export async function upsertUser(env, { email, googleSub }) {
  const now = new Date().toISOString();
  const existing = googleSub
    ? await env.DB.prepare("SELECT id FROM users WHERE google_sub = ?1 OR email = ?2 LIMIT 1").bind(googleSub, email).first()
    : await env.DB.prepare("SELECT id FROM users WHERE email = ?1 LIMIT 1").bind(email).first();
  if (existing?.id) {
    await env.DB.prepare("UPDATE users SET google_sub = COALESCE(google_sub, ?2), email = ?3 WHERE id = ?1").bind(existing.id, googleSub, email).run();
    return existing.id;
  }
  const id = `usr_${randomHex(12)}`;
  await env.DB.prepare("INSERT INTO users (id, email, google_sub, created_at) VALUES (?1, ?2, ?3, ?4)").bind(id, email, googleSub, now).run();
  return id;
}

export async function createSession(env, userId) {
  const now = new Date();
  const token = randomHex(32);
  await env.DB.prepare("INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?1, ?2, ?3, ?4)")
    .bind(token, userId, now.toISOString(), new Date(now.getTime() + SESSION_TTL_MS).toISOString())
    .run();
  return token;
}

export function sessionCookie(token, maxAgeSeconds = SESSION_TTL_MS / 1000) {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${Math.round(maxAgeSeconds)}`;
}

export function clearedSessionCookie() {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

// Which Waffo credential set applies: the preview worker runs in test mode.
export function waffoCredentials(env) {
  const test = env.SHIPSITE_ENVIRONMENT === "preview";
  const merchantId = test ? env.PAYMENT_TEST_MERCHANT_ID : env.PAYMENT_MERCHANT_ID;
  const apiKey = test ? env.PAYMENT_TEST_PRIVATE_KEY : env.PAYMENT_PRIVATE_KEY;
  return { test, merchantId, apiKey, configured: Boolean(merchantId && apiKey) };
}

// The pricing contract's tiers, mirrored from .shipsite/plan/pricing.md so
// /api/pay/plan answers every plan's limits by name.
export function tierCatalogue() {
  return [
    { plan: "free", name: "Free", billing_period: "none", price_usd: 0, cloud_refine_limit: 0, batch_max: 1 },
    {
      plan: "pro", name: "Pro", billing_period: "month", price_usd: 12, cloud_refine_limit: 300, batch_max: 10,
      intro_offer: { kind: "first_period_price", price_usd: 6, label: "$6 for your first month (new customers only, then $12/mo)" },
    },
    { plan: "pro-annual", name: "Pro", billing_period: "year", price_usd: 120, per_month_usd: 10, cloud_refine_limit: 300, batch_max: 10 },
    { plan: "studio", name: "Studio", billing_period: "month", price_usd: 29, cloud_refine_limit: 1000, batch_max: 50, max_output: "24MP" },
    { plan: "studio-annual", name: "Studio", billing_period: "year", price_usd: 290, per_month_usd: 24.17, cloud_refine_limit: 1000, batch_max: 50, max_output: "24MP" },
  ];
}

// Checkout plans a visitor may ask for, including the sample spellings.
export function normalizePlan(plan) {
  const map = {
    pro: "pro", pro_monthly: "pro", "pro-monthly": "pro",
    "pro-annual": "pro-annual", pro_annual: "pro-annual", pro_yearly: "pro-annual",
    studio: "studio", studio_monthly: "studio", "studio-monthly": "studio",
    "studio-annual": "studio-annual", studio_annual: "studio-annual", studio_yearly: "studio-annual",
  };
  return map[String(plan ?? "").toLowerCase()] ?? null;
}

export function planPeriodMeta(planId) {
  if (planId === "pro") return { tier: "pro", billing_period: "month", price_usd: 12 };
  if (planId === "pro-annual") return { tier: "pro", billing_period: "year", price_usd: 120 };
  if (planId === "studio") return { tier: "studio", billing_period: "month", price_usd: 29 };
  if (planId === "studio-annual") return { tier: "studio", billing_period: "year", price_usd: 290 };
  return null;
}

// The events table, exactly as migrations/0002_backend_tables.sql defines it,
// created on demand: a freshly provisioned database (a clean checkout's local
// D1 in the build check, a brand-new environment) has no schema until its
// migration run, and the page_view funnel must record without depending on
// out-of-band migration state. Idempotent, so a miss can always call it.
// Payment code is untouched — this helper is used by the events route only.
export async function ensureEventsTable(env) {
  await env.DB.prepare(
    "CREATE TABLE IF NOT EXISTS shipsite_events (id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT, props TEXT, occurred_at TEXT NOT NULL)"
  ).run();
  await env.DB.prepare(
    "CREATE INDEX IF NOT EXISTS idx_shipsite_events_name ON shipsite_events(name, occurred_at)"
  ).run();
}

// Grant the bought period, extending an existing paid period when one runs.
export async function applyPurchase(env, userId, planId, { paymentRef, subscriptionRef, customerRef, amountUsd, test } = {}) {
  const meta = planPeriodMeta(planId);
  if (!meta) throw new Error(`unknown_plan:${planId}`);
  const now = Date.now();
  const existing = await env.DB.prepare("SELECT renews_at FROM plans WHERE user_id = ?1").bind(userId).first();
  const from = existing?.renews_at && Date.parse(existing.renews_at) > now ? Date.parse(existing.renews_at) : now;
  const end = new Date(meta.billing_period === "year" ? from + 365 * 24 * 60 * 60 * 1000 : from + 31 * 24 * 60 * 60 * 1000);
  await env.DB.prepare(
    `INSERT INTO plans (user_id, tier, billing_period, renews_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)
     ON CONFLICT (user_id) DO UPDATE SET tier = ?2, billing_period = ?3, renews_at = ?4, updated_at = ?5`
  )
    .bind(userId, meta.tier, meta.billing_period, end.toISOString(), new Date(now).toISOString())
    .run();
  await env.DB.prepare(
    `INSERT INTO shipsite_events (id, name, path, props, occurred_at) VALUES (?1, ?2, ?3, ?4, ?5)`
  )
    .bind(
      `evt_${randomHex(8)}`,
      "purchase",
      "/api/pay/webhook",
      JSON.stringify({ plan: planId, tier: meta.tier, amount_usd: amountUsd ?? meta.price_usd, ...(test ? { test: true } : {}) }),
      new Date(now).toISOString()
    )
    .run();
  // payment_success (conversion funnel, the "payment went through" step):
  // one event per fulfilled payment, written here so every fulfillment that
  // runs applyPurchase — today only the verified Waffo webhook, whose
  // idempotency guard already keeps replays out — records exactly one. The
  // props carry the anonymous order reference (the provider payment or
  // subscription id) and the plan; no email or other personal data.
  await env.DB.prepare(
    `INSERT INTO shipsite_events (id, name, path, props, occurred_at) VALUES (?1, ?2, ?3, ?4, ?5)`
  )
    .bind(
      `evt_${randomHex(8)}`,
      "payment_success",
      "/api/pay/webhook",
      JSON.stringify({
        plan: planId,
        tier: meta.tier,
        order_ref: paymentRef ?? subscriptionRef ?? null,
        amount_usd: amountUsd ?? meta.price_usd,
        ...(test ? { test: true } : {}),
      }),
      new Date(now).toISOString()
    )
    .run();
  if (paymentRef || subscriptionRef || customerRef) {
    await env.DB.prepare(
      "UPDATE orders SET provider_payment = COALESCE(?2, provider_payment), provider_subscription = COALESCE(?3, provider_subscription), provider_customer = COALESCE(?4, provider_customer), status = 'paid', updated_at = ?5 WHERE user_id = ?1 AND status = 'pending'"
    )
      .bind(userId, paymentRef, subscriptionRef, customerRef, new Date(now).toISOString())
      .run();
  }
  return { tier: meta.tier, billing_period: meta.billing_period, renews_at: end.toISOString() };
}
