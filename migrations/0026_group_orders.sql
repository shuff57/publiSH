-- Group orders: one organizer locks a saved design, shares a link, and each
-- participant orders + pays their own line at a FIXED per-person price.
--
-- Pricing model (v1): unit_price is LOCKED at creation — priceCustomization()
-- computed at the organizer's target quantity, snapshotted here. Every
-- participant pays unit_price × their qty; no recompute, no refunds.
-- min_qty = total units across all paid participants needed to "activate"
-- the run (shown on the dashboard; not auto-enforced on payment in v1).
CREATE TABLE IF NOT EXISTS group_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT UNIQUE NOT NULL,                 -- public share-link slug
  customization_id INTEGER NOT NULL REFERENCES customizations(id),
  garment_blank_id INTEGER NOT NULL REFERENCES garment_blanks(id),
  organizer_customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
  organizer_email TEXT NOT NULL,
  manage_token TEXT NOT NULL,                -- capability token for the organizer dashboard
  title TEXT,
  decoration_method TEXT NOT NULL,           -- snapshot at creation
  unit_price REAL NOT NULL,                  -- LOCKED per-person unit price
  min_qty INTEGER NOT NULL DEFAULT 1,        -- total units to activate the run
  deadline TEXT,                             -- ISO datetime; null = open-ended
  status TEXT NOT NULL DEFAULT 'open',       -- open | closed | cancelled
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_group_orders_slug ON group_orders(slug);
CREATE INDEX IF NOT EXISTS idx_group_orders_customization ON group_orders(customization_id);

CREATE TABLE IF NOT EXISTS group_order_participants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_order_id INTEGER NOT NULL REFERENCES group_orders(id) ON DELETE CASCADE,
  name TEXT NOT NULL,                        -- roster name (also used for jerseys later)
  size TEXT,
  qty INTEGER NOT NULL DEFAULT 1,
  email TEXT,
  order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL,  -- set at join, confirmed on pay
  paid_at TEXT,                              -- set by the Stripe webhook on payment success
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_gop_group ON group_order_participants(group_order_id);
CREATE INDEX IF NOT EXISTS idx_gop_order ON group_order_participants(order_id);
