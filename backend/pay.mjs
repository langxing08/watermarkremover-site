// The site's payment routes, served by the same Worker that serves the pages.
// worker.mjs imports the router in ./api.mjs, which dispatches /api/pay/* here.
//
// Provider: Waffo. Requests are signed RSA-SHA256 the same way the store setup
// command in .shipsite/plan/owner-accounts.md signs them:
//   signature = RSA-SHA256("POST\n" + path + "\n" + timestamp + "\n" + base64(sha256(body)))
// The preview charges with the PAYMENT_TEST_* keys (test mode), production with
// PAYMENT_* (live mode) — the mode is picked by the environment, never by which
// key happens to be present.

import {
  json,
  cookies,
  randomHex,
  sha256Hex,
  visitorKey,
  waffoCredentials,
  normalizePlan,
  planPeriodMeta,
  applyPurchase,
  SESSION_COOKIE,
} from "./util.mjs";
import { sessionFrom } from "./auth.mjs";

const WAFFO_API = "https://api.waffo.ai";

function project(env) {
  return env.SHIPSITE_PROJECT_ID || "";
}

function storeId(env) {
  return env.WAFFO_STORE_ID || "";
}

// One signed call to the Waffo API. Returns answer.data, throws on an error.
async function waffo(env, path, payload, idempotencyKey) {
  const { merchantId, apiKey } = waffoCredentials(env);
  if (!merchantId || !apiKey) throw new Error("payment_keys_missing");
  const body = JSON.stringify(payload);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const digest = await sha256Hex(body);
  const signature = await signRequest(env, "POST", path, timestamp, digest);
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

async function signRequest(env, method, path, timestamp, digest) {
  const { apiKey } = waffoCredentials(env);
  if (!apiKey) throw new Error("payment_keys_missing");
  const pem = String(apiKey).replace(/\\n/g, "\n").trim();
  const { importPKCS8, importPKCS1, sign } = await webCrypto();
  let key;
  if (pem.includes("-----BEGIN PRIVATE KEY")) {
    key = await importPKCS8(pem);
  } else if (pem.includes("-----BEGIN RSA PRIVATE KEY")) {
    key = await importPKCS1(pem);
  } else {
    const der = base64ToBytes(pem.replace(/\s+/g, ""));
    try {
      key = await importPKCS8Bytes(der);
    } catch {
      key = await importPKCS1Bytes(der);
    }
  }
  return sign({ name: "RSA-SHA256" }, key, new TextEncoder().encode(method + "\n" + path + "\n" + timestamp + "\n" + digest)).then(bytesToBase64);
}

// WebCrypto helpers (Workers have no node:crypto unless nodejs_compat is on).
let subtleCache = null;
async function webCrypto() {
  if (subtleCache) return subtleCache;
  const strip = (pem) => pem.replace(/-----(BEGIN|END)[^-]+-----/g, "").replace(/\s+/g, "");
  const subtle = crypto.subtle;
  subtleCache = {
    importPKCS8: (pem) => subtle.importKey("pkcs8", base64ToBytes(strip(pem)), { name: "RSA-PSS", hash: "SHA-256" }, false, ["sign"]),
    importPKCS1: (pem) => subtle.importKey("pkcs1", base64ToBytes(strip(pem)), { name: "RSA-PSS", hash: "SHA-256" }, false, ["sign"]),
    importPKCS8Bytes: (der) => subtle.importKey("pkcs8", der, { name: "RSA-PSS", hash: "SHA-256" }, false, ["sign"]),
    importPKCS1Bytes: (der) => subtle.importKey("pkcs1", der, { name: "RSA-PSS", hash: "SHA-256" }, false, ["sign"]),
    sign: (alg, key, data) => subtle.sign({ ...(alg, name: "RSA-PSS", saltLength: 32) }, key, data),
  };
  return subtleCache;
}
