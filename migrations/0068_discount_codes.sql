-- Discount codes (Admin → Discounts; lib/discounts.ts). Percent or amount off the products, or free
-- shipping. Every limit is optional. Uses are counted from orders, never kept as a counter.
CREATE TABLE discount_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  -- Upper case, as the buyer may type it in any case.
  code TEXT NOT NULL UNIQUE,
  -- 'percent' (value 1-100), 'amount' (value in cents) or 'shipping' (value 0).
  kind TEXT NOT NULL CHECK (kind IN ('percent', 'amount', 'shipping')),
  value INTEGER NOT NULL DEFAULT 0,
  -- UTC instants; the owner picks days on the site's clock. NULL = no limit.
  starts_at TEXT,
  ends_at TEXT,
  max_uses INTEGER,
  once_per_customer INTEGER NOT NULL DEFAULT 0,
  min_order_cents INTEGER,
  -- Switched off by the owner: kept, with its uses, but refused at checkout.
  active INTEGER NOT NULL DEFAULT 1,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- The code an order used and what it took off the products (shipping saved by a free-shipping code
-- shows as shipping_amount 0). 0 / NULL for orders without one.
ALTER TABLE orders ADD COLUMN discount_code TEXT;
ALTER TABLE orders ADD COLUMN discount_amount REAL NOT NULL DEFAULT 0;
CREATE INDEX idx_orders_discount_code ON orders (discount_code) WHERE discount_code IS NOT NULL;
