// Google sign-in: the OIDC authorization-code flow run by the site's own
// Worker with the owner's client (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET,
// added in Studio). Accounts and sessions stay in the site's D1 (users,
// sessions, oauth_states). While the site launches free-first no page links
// here; the routes exist so sign-in turns on by itself once the two secrets
// sit on the Worker, and GET /api/auth/config reports the readiness the page
// kit reads.
//
// Redirect discipline (P51): the flow's only user-influenced destination is
// `to` on /start, and it is accepted only when it is one of the literal
// paths below — anything else, and the callback's redirect, goes to "/".
// The accounts.google.com target carries no request-derived path: its query
// is client_id, the route's own callback address and the state/nonce the
// server generates.

import { createSession, json, randomHex, sessionCookie, SESSION_TTL_MS, upsertUser } from "./util.mjs";

const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_SCOPE = "openid email profile";
const STATE_TTL_MS = 15 * 60 * 1000;

// Literal same-site destinations a signed-in visitor may be sent to.
const RETURN_TO_PATHS = new Set(["/", "/pricing/", "/remove-metadata-from-photo/"]);

export function googleConfigured(env) {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
}

export async function handleAuthRequest(request, env, url) {
  const path = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, "") : url.pathname;
  switch (path) {
    case "/api/auth/config":
      return json({ sign_in_ready: googleConfigured(env), provider: "google" });
    case "/api/auth/google/start":
      if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405);
      return googleStart(env, url);
    case "/api/auth/google/callback":
      if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405);
      return googleCallback(env, url);
    default:
      return json({ error: "not_found" }, 404);
  }
}

function callbackUri(url) {
  return new URL("/api/auth/google/callback", url.origin).toString();
}

function safeReturnTo(url) {
  const asked = url.searchParams.get("to");
  return RETURN_TO_PATHS.has(asked) ? asked : "/";
}

function redirectTo(path, headers = {}) {
  return new Response(null, { status: 302, headers: { Location: path, "Cache-Control": "no-store", ...headers } });
}

async function googleStart(env, url) {
  if (!googleConfigured(env)) {
    // Not connected yet: the honest answer the page kit reads from
    // /api/auth/config. No page shows a sign-in control before this
    // flips, so the route is only ever probed, not visited by accident.
    return json({ error: "google_signin_not_configured", sign_in_ready: false }, 503);
  }
  if (!env.DB) return json({ error: "db_not_configured", sign_in_ready: false }, 503);
  const returnTo = safeReturnTo(url);
  const state = randomHex(16);
  const nonce = randomHex(16);
  await env.DB.prepare("INSERT INTO oauth_states (state, return_to, nonce, created_at) VALUES (?1, ?2, ?3, ?4)")
    .bind(state, returnTo, nonce, new Date().toISOString())
    .run();
  const authorize = new URL(GOOGLE_AUTH_URL);
  authorize.searchParams.set("client_id", env.GOOGLE_CLIENT_ID);
  authorize.searchParams.set("redirect_uri", callbackUri(url));
  authorize.searchParams.set("response_type", "code");
  authorize.searchParams.set("scope", GOOGLE_SCOPE);
  authorize.searchParams.set("state", state);
  authorize.searchParams.set("nonce", nonce);
  return redirectTo(authorize.toString());
}

function b64urlJson(part) {
  const pad = part.length % 4 ? "=".repeat(4 - (part.length % 4)) : "";
  return JSON.parse(new TextDecoder().decode(atob(part.replace(/-/g, "+").replace(/_/g, "/") + pad)));
}

async function googleCallback(env, url) {
  const state = url.searchParams.get("state");
  const code = url.searchParams.get("code");
  const oauthError = url.searchParams.get("error");
  if (!env.DB || !state) return json({ error: "unknown_state" }, 400);
  const row = await env.DB.prepare("SELECT return_to, nonce, created_at FROM oauth_states WHERE state = ?1").bind(state).first();
  await env.DB.prepare("DELETE FROM oauth_states WHERE state = ?1").bind(state).run();
  const returnTo = RETURN_TO_PATHS.has(row?.return_to) ? row.return_to : "/";
  // The visitor declined at Google, the state is replayed/expired, or the
  // round trip broke: back to the page they came from, signed out.
  if (oauthError || !code || !row) return redirectTo(returnTo);
  if (Date.now() - Date.parse(row.created_at) > STATE_TTL_MS) return redirectTo(returnTo);

  const tokenRes = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: callbackUri(url),
      grant_type: "authorization_code",
    }),
  });
  if (!tokenRes.ok) return json({ error: "token_exchange_failed" }, 502);
  const tokens = await tokenRes.json();
  if (!tokens.id_token || typeof tokens.id_token !== "string") return json({ error: "id_token_missing" }, 502);

  // The id_token arrives straight from Google's token endpoint over TLS, so
  // OIDC (Core §3.1.3.7) allows skipping the JWKS signature check; the
  // header, issuer, audience, expiry and nonce are still all checked here.
  const parts = tokens.id_token.split(".");
  if (parts.length !== 3) return json({ error: "id_token_malformed" }, 502);
  let header;
  let claims;
  try {
    header = b64urlJson(parts[0]);
    claims = b64urlJson(parts[1]);
  } catch {
    return json({ error: "id_token_malformed" }, 502);
  }
  const valid =
    header.alg === "RS256" &&
    (claims.iss === "https://accounts.google.com" || claims.iss === "accounts.google.com") &&
    claims.aud === env.GOOGLE_CLIENT_ID &&
    typeof claims.exp === "number" &&
    claims.exp * 1000 > Date.now() - 60 * 1000 &&
    typeof claims.nonce === "string" &&
    claims.nonce === row.nonce;
  if (!valid || !claims.sub) return json({ error: "id_token_invalid" }, 502);

  const email = typeof claims.email === "string" && claims.email.includes("@") ? claims.email : `${claims.sub}@google-oauth.invalid`;
  const userId = await upsertUser(env, { email, googleSub: String(claims.sub) });
  const token = await createSession(env, userId);
  return redirectTo(returnTo, { "Set-Cookie": sessionCookie(token, SESSION_TTL_MS / 1000) });
}
