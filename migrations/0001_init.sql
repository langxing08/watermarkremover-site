-- WatermarkRemover — initial schema for the site's own Worker (D1).
-- Apply with:
--   npx wrangler d1 migrations apply DB --env preview --remote
--   npx wrangler d1 migrations apply DB --env production --remote
-- Each environment binds its own database (see wrangler.toml), so QA's test
-- rows never reach visitors' data.

-- Google sign-in accounts.
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  google_sub TEXT UNIQUE,
  created_at TEXT NOT NULL
);

-- Server-side sessions; the browser holds only the opaque token.
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

-- One row per buyer: the tier they paid for and when the paid period ends.
CREATE TABLE IF NOT EXISTS plans (
  user_id TEXT PRIMARY KEY REFERENCES users(id),
  tier TEXT NOT NULL,
  billing_period TEXT NOT NULL,
  renews_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Checkout intents and their outcome, with the provider's own references.
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  provider_ref TEXT UNIQUE,
  provider_subscription TEXT,
  provider_customer TEXT,
  provider_payment TEXT,
  status TEXT NOT NULL,
  meta TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id);

-- Metered use: one row per subject per month. cloud refine jobs are counted
-- here server-side after a successful refine.
CREATE TABLE IF NOT EXISTS usage_counters (
  subject TEXT NOT NULL,
  period TEXT NOT NULL,
  used INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (subject, period)
);

-- Cloud refine jobs. No image bytes: only who, when, the input's hash (for
-- 60-second duplicate protection) and the outcome. Rows are hard-deleted
-- after 24 hours.
CREATE TABLE IF NOT EXISTS refine_jobs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  input_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  status TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_refine_jobs_dedupe ON refine_jobs(user_id, input_hash, created_at);

-- Contact form messages (the table the platform's contact check reads).
CREATE TABLE IF NOT EXISTS shipsite_contact_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- Product analytics events (page_view, task_start, task_complete, export...).
CREATE TABLE IF NOT EXISTS shipsite_events (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  path TEXT NOT NULL,
  props TEXT NOT NULL,
  occurred_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_time ON shipsite_events(occurred_at);

-- Single-use OAuth state values for the Google sign-in round trip.
CREATE TABLE IF NOT EXISTS oauth_states (
  state TEXT PRIMARY KEY,
  return_to TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- Webhook dedupe: one apply per provider event id.
CREATE TABLE IF NOT EXISTS webhook_events (
  event_id TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL
);

-- Fixed-window rate limiter buckets (contact, sign-in, checkout, events).
CREATE TABLE IF NOT EXISTS rate_limits (
  bucket TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (bucket, window_start)
);
