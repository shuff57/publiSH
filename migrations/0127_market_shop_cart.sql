-- A cart version can have one open or paid order. A closed checkout lets the same cart try again.
ALTER TABLE market_shop_orders ADD COLUMN cart_id TEXT;
CREATE UNIQUE INDEX market_shop_cart_order
  ON market_shop_orders(cart_id) WHERE cart_id IS NOT NULL AND state IN ('open', 'paid');

CREATE TABLE market_shop_order_lines (
  order_id TEXT NOT NULL REFERENCES market_shop_orders(id),
  position INTEGER NOT NULL,
  listing_id TEXT NOT NULL,
  item_name TEXT NOT NULL,
  unit_cents INTEGER NOT NULL CHECK (unit_cents >= 50),
  quantity INTEGER NOT NULL CHECK (quantity >= 1),
  PRIMARY KEY (order_id, position)
);
