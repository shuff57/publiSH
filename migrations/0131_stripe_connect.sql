-- One merchant account per storefront, linked to the seller's authenticated admin record.
CREATE TABLE stripe_connect_seller (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  admin_id INTEGER NOT NULL REFERENCES admin_users(id),
  provision_key TEXT NOT NULL UNIQUE,
  contact_email TEXT NOT NULL,
  country TEXT NOT NULL,
  website TEXT NOT NULL,
  display_name TEXT NOT NULL,
  account_id TEXT UNIQUE,
  card_status TEXT,
  payout_failed_at TEXT
);

CREATE TABLE stripe_connect_events (
  event_id TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  next_attempt_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  processed_at INTEGER
);

CREATE INDEX stripe_connect_events_due ON stripe_connect_events (next_attempt_at) WHERE processed_at IS NULL;

CREATE TABLE stripe_connect_disputes (
  dispute_id TEXT PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  closed INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX stripe_connect_disputes_order ON stripe_connect_disputes (order_id);
