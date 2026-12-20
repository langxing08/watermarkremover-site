// Google sign-in for this site's Worker (owner-accounts.md, "Sign in with
// Google"). The owner's own OAuth client runs the standard code flow; the
// session lives in the shipsite_sessions D1 table under the HttpOnly
// shipsite_session cookie, with a readable shipsite_session_hint=1 beside it.
// Every redirect target is a literal, same-site relative path.
import { cookies, htmlPage, json, randomHex, sha256Hex, wantJson } from "./util.mjs";

export const SESSION_COOKIE = "shipsite_session";
export const HINT_COOKIE = "shipsite_session_hint";
const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;

const GOOGLE_AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";

function signInReady(env) {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
}

// Literal same-site relative path, or null (P51: a redirect is never derived
// from user-controlled data beyond validating it against this shape).
export function sameSitePath(value, fallback = "/") {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//")) return fallback;
  if (/^[a-z][a-z0-9+.-]*:/i.test(value) || value.includes("\\") || value.includes("\n") || value.includes("\r")) return fallback;
  return value.length <= 512 ? value : fallback;
}

// A visitor following a link or submitting a form, not a script's fetch call.
export function browserNavigation(request) {
  if ((request.headers.get("x-requested-with") ?? "").trim().toLowerCase() === "fetch") return false;
  return !wantJson(request);
}

async function ensureTables(env) {
  if (!env.DB) return;
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS shipsite_sessions (
       id TEXT PRIMARY KEY,
       token_hash TEXT,
       user_sub TEXT,
       user_email TEXT,
       expires_at TEXT
     )`
  ).run();
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS oauth_states (
       state TEXT PRIMARY KEY,
       return_to TEXT,
       created_at TEXT NOT NULL
     )`
  ).run();
}

// The session the request carries: token plus the buyer identity it names.
// plans rows key on the same id (user_sub), so entitlements follow the person,
// not the device.
export async function sessionFrom(env, request) {
  if (!env.DB) return null;
  const token = cookies(request)[SESSION_COOKIE];
  if (!token) return null;
  const tokenHash = await sha256Hex(token);
  try {
    const row = await env.DB.prepare(
      `SELECT ss.user_sub, ss.user_email, p.tier AS plan_tier, p.billing_period AS plan_period, p.renews_at AS plan_renews_at
       FROM shipsite_sessions ss
       LEFT JOIN plans p ON p.user_id = ss.user_sub
       WHERE ss.token_hash = ?1 AND ss.expires_at > ?2
       LIMIT 1`
    )
      .bind(tokenHash, new Date().toISOString())
      .first();
    if (!row) return null;
    return {
      token,
      tokenHash,
      userId: row.user_sub,
      email: row.user_email,
      plan: row.plan_tier ? { tier: row.plan_tier, billing_period: row.plan_period, renews_at: row.plan_renews_at } : null,
    };
  } catch (error) {
    console.error(`auth_session_lookup_failed: ${error?.message ?? error}`);
    return null;
  }
}

function sessionCookie(token) {
  return `${SESSION_COOKIE}=${token}; Path=/; Max-Age=${SESSION_TTL_SECONDS}; HttpOnly; Secure; SameSite=Lax`;
}

function hintCookie() {
  return `${HINT_COOKIE}=1; Path=/; Max-Age=${SESSION_TTL_SECONDS}; Secure; SameSite=Lax`;
}

function clearCookie(name, httpOnly) {
  const flags = httpOnly ? "; HttpOnly" : "";
  return `${name}=; Path=/; Max-Age=0;${flags} Secure; SameSite=Lax`;
}

function redirect(location, headers = {}) {
  return new Response(null, { status: 303, headers: { location, ...headers } });
}

function decodeIdTokenPayload(idToken) {
  const part = String(idToken ?? "").split(".")[1];
  if (!part) return null;
  try {
    const b64 = part.replace(/-/g, "+").replace(/_/g, "/");
    const text = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function createSession(env, user) {
  const token = randomHex(32);
  const tokenHash = await sha256Hex(token);
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString();
  await env.DB.prepare(
    `INSERT INTO shipsite_sessions (id, token_hash, user_sub, user_email, expires_at)
     VALUES (?1, ?2, ?3, ?4, ?5)`
  ).bind(randomHex(16), tokenHash, user.sub, user.email, expiresAt).run();
  return token;
}

export async function handleAuthRequest(request, env, path) {
  await ensureTables(env);

  if (path === "/api/auth/config") {
    return json({ sign_in_ready: signInReady(env) });
  }

  if (path === "/api/auth/me") {
    const session = await sessionFrom(env, request);
    if (!session) return json({ signedIn: false }, 401);
    const tier = session.plan?.tier ?? "free";
    return json({
      signedIn: true,
      user: { email: session.email, name: session.email, picture: null },
      plan: tier,
      subscription: Boolean(session.plan?.billing_period),
    });
  }

  if (path === "/api/auth/logout") {
    const headers = { "set-cookie": [clearCookie(SESSION_COOKIE, true), clearCookie(HINT_COOKIE, false)].join(", ") };
    const token = cookies(request)[SESSION_COOKIE];
    if (token && env.DB) {
      try {
        const tokenHash = await sha256Hex(token);
        await env.DB.prepare("DELETE FROM shipsite_sessions WHERE token_hash = ?1").bind(tokenHash).run();
      } catch { /* the cookies are cleared either way */ }
    }
    if (browserNavigation(request)) return redirect("/", headers);
    return json({ ok: true }, 200, headers);
  }

  if (path === "/api/auth/google/start") return googleStart(request, env);
  if (path === "/api/auth/google/callback") return googleCallback(request, env);

  return json({ error: "not_found" }, 404);
}

async function googleStart(request, env) {
  const requestUrl = new URL(request.url);
  if (!signInReady(env)) {
    // The owner's Google client is not saved yet: a visitor's browser gets the
    // site's own sign-in-not-set-up page, a script gets the 409 reason.
    if (browserNavigation(request)) return redirect("/?sign_in=google_auth_not_configured");
    return json({ error: "google_auth_not_configured" }, 409);
  }
  const returnTo = sameSitePath(requestUrl.searchParams.get("returnTo") ?? "/", "/");
  const state = randomHex(16);
  await env.DB.prepare("INSERT INTO oauth_states (state, return_to, created_at) VALUES (?1, ?2, ?3)")
    .bind(state, returnTo, new Date().toISOString())
    .run();
  const redirectUri = `${requestUrl.origin}/api/auth/google/callback`;
  const authUrl = new URL(GOOGLE_AUTH_ENDPOINT);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("client_id", env.GOOGLE_CLIENT_ID);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("scope", "openid email profile");
  authUrl.searchParams.set("state", state);
  authUrl.searchParams.set("prompt", "select_account");
  return new Response(null, { status: 302, headers: { location: authUrl.toString() } });
}

async function googleCallback(request, env) {
  const requestUrl = new URL(request.url);
  const code = requestUrl.searchParams.get("code");
  const state = requestUrl.searchParams.get("state");
  const failTo = (reason) => {
    if (browserNavigation(request)) return redirect(`/?sign_in=${reason}`);
    return json({ error: reason }, 400);
  };
  if (!code || !state) return failTo("google_sign_in_failed");

  let returnTo = "/";
  if (env.DB) {
    try {
      const row = await env.DB.prepare("SELECT return_to FROM oauth_states WHERE state = ?1").bind(state).first();
      if (row) {
        await env.DB.prepare("DELETE FROM oauth_states WHERE state = ?1").bind(state).run();
        returnTo = sameSitePath(row.return_to ?? "/", "/");
      } else {
        return failTo("google_state_mismatch");
      }
    } catch (error) {
      console.error(`auth_state_lookup_failed: ${error?.message ?? error}`);
      return failTo("google_sign_in_failed");
    }
  }

  const redirectUri = `${requestUrl.origin}/api/auth/google/callback`;
  let tokenAnswer = null;
  try {
    const tokenResponse = await fetch(GOOGLE_TOKEN_ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: env.GOOGLE_CLIENT_ID,
        client_secret: env.GOOGLE_CLIENT_SECRET,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
      }).toString(),
      signal: AbortSignal.timeout(10000),
    });
    tokenAnswer = await tokenResponse.json().catch(() => null);
    if (!tokenResponse.ok || !tokenAnswer?.id_token) return failTo("google_exchange_failed");
  } catch {
    return failTo("google_exchange_failed");
  }

  const claims = decodeIdTokenPayload(tokenAnswer.id_token);
  if (!claims?.sub || !claims?.email || (claims.aud && claims.aud !== env.GOOGLE_CLIENT_ID)) {
    return failTo("google_identity_failed");
  }

  const token = await createSession(env, { sub: claims.sub, email: claims.email });
  return redirect(returnTo, { "set-cookie": [sessionCookie(token), hintCookie()].join(", ") });
}

// Small human-readable page for an unexpected auth URL opened in a browser.
export function authNotFoundPage() {
  return htmlPage({
    title: "Not found",
    heading: "Nothing answers here",
    body: `<p>This address is not part of the site. Head back to the <a href="/">home page</a>.</p>`,
    status: 404,
  });
}
