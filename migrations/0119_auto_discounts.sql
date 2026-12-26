-- Automatic discounts (customer tools 8, owner 2026-12-13): discounts a shop sets that apply at checkout without a code.
-- At most one discount ever applies to an order: the one that leaves the buyer the lowest total, among the shop's
-- automatic rules and a code the buyer typed (lib/checkout/auto-discount.ts). Kinds:
--   spend_percent  value% off the pieces when they come to at least min_order_cents
--   spend_amount   value cents off the pieces when they come to at least min_order_cents
--   buy_get        for every buy_qty+1 pieces, one is free: the cart's cheapest pieces (on menu_id's pieces, or all)
--   first_order    value% back on a buyer's first order, refunded right after paying (a later PR: deciding it before
--                  payment would tell anyone typing an email whether that address has bought before)
CREATE TABLE auto_discounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('spend_percent', 'spend_amount', 'buy_get', 'first_order')),
  -- Percent (1-100) for spend_percent and first_order, cents for spend_amount, 0 for buy_get.
  value INTEGER NOT NULL DEFAULT 0,
  min_order_cents INTEGER,
  buy_qty INTEGER CHECK (buy_qty IS NULL OR (buy_qty BETWEEN 1 AND 9)),
  menu_id INTEGER,
  -- UTC 'YYYY-MM-DD HH:MM:SS'; NULL = no limit.
  starts_at TEXT,
  ends_at TEXT,
  max_uses INTEGER,
  active INTEGER NOT NULL DEFAULT 1,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- One rule of each kind on at a time, even for two saves at the same moment (lib/auto-discounts.ts).
CREATE UNIQUE INDEX auto_discounts_one_on ON auto_discounts (kind) WHERE active = 1;

-- The rule an order got, and its words at that moment: an edited or deleted rule never rewrites a past order.
ALTER TABLE orders ADD COLUMN auto_discount_id INTEGER;
ALTER TABLE orders ADD COLUMN auto_discount_label TEXT;
-- Each line's share of the order's discount (dollars, like unit_price), so a refund of one line can be its true
-- price: a buy-2-get-1 free piece carries its whole price here.
ALTER TABLE order_items ADD COLUMN discount_amount REAL;

-- First order (the later PR): one claim per normalised email, so two first orders paid at the same moment can't
-- both get it.
CREATE TABLE first_order_claims (
  email TEXT PRIMARY KEY,
  order_id INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
