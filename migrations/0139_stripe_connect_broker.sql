-- On publish-demo, only the platform owner provisions a site row. The broker assigns its Stripe account.
CREATE TABLE stripe_broker_sites (
  site_key TEXT PRIMARY KEY,
  seller_email TEXT NOT NULL,
  seller_country TEXT NOT NULL,
  seller_website TEXT NOT NULL,
  fixed_live INTEGER NOT NULL DEFAULT 0 CHECK (fixed_live IN (0, 1)),
  allow_quotes INTEGER NOT NULL DEFAULT 0 CHECK (allow_quotes IN (0, 1)),
  order_exclusion_cents INTEGER NOT NULL DEFAULT 0 CHECK (order_exclusion_cents BETWEEN 0 AND 999999),
  order_exclusion_bps INTEGER NOT NULL DEFAULT 0 CHECK (order_exclusion_bps BETWEEN 0 AND 2500),
  provision_key TEXT UNIQUE,
  seller_name TEXT,
  account_id TEXT UNIQUE
);

-- One operation identity per merchant. Stripe forgets v1 idempotency keys; keep ours after that window.
CREATE TABLE stripe_broker_requests (
  site_key TEXT NOT NULL,
  request_key TEXT NOT NULL,
  digest TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_send_at INTEGER NOT NULL DEFAULT 0,
  lease_until INTEGER NOT NULL DEFAULT 0,
  lease_token TEXT,
  response TEXT,
  PRIMARY KEY (site_key, request_key)
);

CREATE TABLE stripe_broker_sales (
  id TEXT PRIMARY KEY,
  site_key TEXT NOT NULL,
  month TEXT NOT NULL,
  charge INTEGER NOT NULL,
  basis INTEGER NOT NULL,
  prior INTEGER NOT NULL,
  fee INTEGER,
  expires_at INTEGER NOT NULL,
  payment_intent TEXT UNIQUE,
  refunded_basis INTEGER NOT NULL DEFAULT 0,
  lost INTEGER NOT NULL DEFAULT 0,
  cancelled INTEGER NOT NULL DEFAULT 0,
  paid INTEGER NOT NULL DEFAULT 0,
  expires_checkout INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX stripe_broker_sales_month ON stripe_broker_sales (site_key, month);

-- A signed event for each configured Stripe destination and signing key.
CREATE TABLE stripe_broker_webhook_proof (
  destination_id TEXT PRIMARY KEY,
  signing_fingerprint TEXT NOT NULL
);

-- In each shop's D1. Probe the actual inbox schema and its ability to commit.
CREATE TABLE stripe_connect_inbox_probe (id INTEGER PRIMARY KEY CHECK (id = 1), nonce TEXT NOT NULL);
ALTER TABLE orders ADD COLUMN connect_checkout INTEGER NOT NULL DEFAULT 0;
ALTER TABLE gift_card_purchases ADD COLUMN connect_checkout INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN connect_checkout_checked_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE gift_card_purchases ADD COLUMN connect_checkout_checked_at INTEGER NOT NULL DEFAULT 0;
