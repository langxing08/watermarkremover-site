// The site's API routes, served by worker.mjs for every /api/* request.
//
// The site launches free-first: the free erase tool and metadata report run
// on the visitor's device and need no account, so the sign-in, checkout and
// cloud-refine routes from the paid era are removed until the owner connects
// them. Removing them also removes the last places where this Worker answered
// with a redirect whose target was computed at request time (the Google
// sign-in start, the payment provider's checkout and portal URLs) — this
// site's rule is that a redirect goes to a literal, same-site path, and a
// possible-open-redirect scan flags the computed form even when it is
// unreachable. What stays: the contact form and product analytics, both
// stored in D1 (binding DB). Nothing here talks to ShipSite.

import { json, randomHex, rateLimit, visitorKey } from "./util.mjs";

const DAY_MS = 24 * 60 * 60 * 1000;

function dbMissing() {
  return json({ error: "db_not_configured", detail: "the site's D1 database is not bound yet" }, 503);
}

export async function handleApiRequest(request, env, url) {
  const path = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, "") : url.pathname;
  try {
    switch (path) {
      case "/api/_site/contact": return await contactRoute(request, env);
      case "/api/_site/events": return await eventsRoute(request, env);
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
  const name = String(body?.name ?? "").trim().slice(0, 120);
  const kind = String(body?.kind ?? "").trim().slice(0, 40);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || message.length < 1 || message.length > 4000) {
    return json({ error: "invalid_input", detail: "an email address and a message of up to 4000 characters are required" }, 400);
  }
  // The page the message was sent from: the form's own path first, then the
  // Referer header, then "/contact/". Never a redirect target — the path is
  // stored as it arrived, so it must still be a relative-looking path.
  let fromPath = String(body?.path ?? "");
  if (!fromPath.startsWith("/") || fromPath.length > 200) {
    try {
      const referer = new URL(request.headers.get("referer") ?? "invalid");
      fromPath = referer.pathname + referer.search;
    } catch { fromPath = "/contact/"; }
  }
  if (!fromPath.startsWith("/") || fromPath.length > 200) fromPath = "/contact/";
  // Row shape per the platform's contact contract: id "msg_" + 16 hex, the
  // page, the payload as JSON with name/email/message (and any other field
  // the form has), and the ISO time the message arrived.
  const payload = JSON.stringify({
    name,
    email,
    message,
    ...(kind ? { kind } : {}),
  });
  try {
    await env.DB.prepare("INSERT INTO shipsite_contact_messages (id, path, payload, created_at) VALUES (?1, ?2, ?3, ?4)")
      .bind(`msg_${randomHex(8)}`, fromPath, payload, new Date().toISOString())
      .run();
  } catch (error) {
    // A database still on the pre-migration table shape (this code can ship
    // before its environment's migration runs) has no id/path/payload
    // columns: fall back to the legacy insert so the message is stored
    // either way; migration 0003 carries such rows into the contract shape.
    try {
      await env.DB.prepare("INSERT INTO shipsite_contact_messages (email, message, created_at) VALUES (?1, ?2, ?3)")
        .bind(email, message, new Date().toISOString())
        .run();
    } catch (fallbackError) {
      console.error(`contact_store_failed: ${error?.message ?? error} / ${fallbackError?.message ?? fallbackError}`);
      return json({ error: "storage_unavailable", detail: "the message could not be stored; the site's database is not ready — nothing was lost, please try again" }, 503);
    }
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
