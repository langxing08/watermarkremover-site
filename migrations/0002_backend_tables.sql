-- Tables the Worker code reads and writes that the older 0001 schema does not
-- create. Applied to the preview and production databases with wrangler.
CREATE TABLE IF NOT EXISTS oauth_states (
  state TEXT PRIMARY KEY,
  return_to TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  provider_ref TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  meta TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id);
CREATE INDEX IF NOT EXISTS idx_orders_provider_ref ON orders(provider_ref);
CREATE TABLE IF NOT EXISTS plans (
  user_id TEXT PRIMARY KEY,
  tier TEXT,
  billing_period TEXT,
  renews_at TEXT,
  updated_at TEXT
);
CREATE TABLE IF NOT EXISTS rate_limits (
  bucket TEXT,
  window_start TEXT,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (bucket, window_start)
);
CREATE TABLE IF NOT EXISTS refine_jobs (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  input_hash TEXT,
  status TEXT NOT NULL DEFAULT 'queued',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_refine_jobs_user ON refine_jobs(user_id);
CREATE TABLE IF NOT EXISTS shipsite_events (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  path TEXT,
  props TEXT,
  occurred_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_shipsite_events_name ON shipsite_events(name, occurred_at);
CREATE TABLE IF NOT EXISTS shipsite_contact_messages (
  id TEXT PRIMARY KEY,
  path TEXT,
  payload TEXT,
  email TEXT,
  message TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS usage_counters (
  subject TEXT,
  period TEXT,
  used INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT,
  PRIMARY KEY (subject, period)
);
