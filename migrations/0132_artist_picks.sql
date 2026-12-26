ALTER TABLE orders ADD COLUMN artist_pick_extra_cents INTEGER;

CREATE TABLE artist_pick_collections (
  menu_id INTEGER PRIMARY KEY REFERENCES menus(id) ON DELETE CASCADE,
  price_cents INTEGER NOT NULL CHECK (price_cents BETWEEN 50 AND 999999),
  size_note TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1))
);

CREATE TABLE artist_pick_members (
  menu_id INTEGER NOT NULL REFERENCES artist_pick_collections(menu_id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  PRIMARY KEY (menu_id, product_id)
);

CREATE TABLE artist_pick_orders (
  order_id INTEGER PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE,
  menu_id INTEGER NOT NULL REFERENCES menus(id) ON DELETE RESTRICT,
  product_id INTEGER NOT NULL REFERENCES products(id),
  extra_cents INTEGER NOT NULL CHECK (extra_cents BETWEEN 0 AND 99900),
  artist_note TEXT NOT NULL DEFAULT '',
  chosen_at TEXT,
  revealed_at TEXT
);
CREATE INDEX artist_pick_orders_menu ON artist_pick_orders(menu_id);

-- Pieces need to be ready to fulfill as pictured, with no configuration for the buyer to supply.
CREATE VIEW artist_pick_inventory AS
SELECT member.menu_id, p.id AS product_id, p.stock_qty, p.position, p.name
FROM artist_pick_members member JOIN products p ON p.id = member.product_id AND p.menu_id = member.menu_id
WHERE p.visible = 1 AND p.archived_at IS NULL AND p.private_token IS NULL
  AND p.stock_kind IN ('limited', 'in-stock')
  AND json_array_length(p.finishes) = 0 AND json_array_length(p.size_options) = 0
  AND NOT COALESCE(json_extract(p.personalization, '$.required'), 0);

-- Keep the concrete piece in the ordinary order line so shipping, stock and refunds use the
-- existing order infrastructure. The reservation INSERT and these writes are one transaction.
CREATE TRIGGER artist_pick_reserve AFTER INSERT ON artist_pick_orders
BEGIN
  UPDATE orders SET artist_pick_extra_cents = NEW.extra_cents WHERE id = NEW.order_id;
  UPDATE products SET stock_qty = stock_qty - 1 WHERE id = NEW.product_id;
  INSERT INTO stock_movements (product_id, delta, reason, order_id)
  VALUES (NEW.product_id, -1, 'order:' || NEW.order_id, NEW.order_id);
  INSERT INTO order_items (order_id, product_id, quantity, unit_price, final_sale)
  SELECT NEW.order_id, p.id, 1, c.price_cents / 100.0, 0
  FROM products p JOIN artist_pick_collections c ON c.menu_id = NEW.menu_id
  WHERE p.id = NEW.product_id;
END;

-- An artist can trade the reserved piece for another eligible one before fulfillment.
CREATE TRIGGER artist_pick_swap AFTER UPDATE OF product_id ON artist_pick_orders
WHEN OLD.product_id <> NEW.product_id
BEGIN
  UPDATE products SET stock_qty = stock_qty + 1 WHERE id = OLD.product_id;
  UPDATE products SET stock_qty = stock_qty - 1 WHERE id = NEW.product_id;
  INSERT INTO stock_movements (product_id, delta, reason, order_id)
  VALUES (OLD.product_id, 1, 'artist-pick-swap:' || NEW.order_id, NEW.order_id),
         (NEW.product_id, -1, 'artist-pick-swap:' || NEW.order_id, NEW.order_id);
  UPDATE order_items SET product_id = NEW.product_id WHERE order_id = NEW.order_id;
END;

-- The same customer may purchase a named piece directly. A concurrent direct order must not
-- duplicate an unrevealed pick, even if both requests saw stock before either wrote.
CREATE TRIGGER artist_pick_no_direct_duplicate BEFORE INSERT ON order_items
WHEN NOT EXISTS (SELECT 1 FROM artist_pick_orders WHERE order_id = NEW.order_id)
AND EXISTS (
  SELECT 1 FROM artist_pick_orders a JOIN orders held ON held.id = a.order_id
  JOIN orders incoming ON incoming.id = NEW.order_id AND incoming.customer_id = held.customer_id
  WHERE a.product_id = NEW.product_id AND a.revealed_at IS NULL
    AND held.status NOT IN ('cancelled', 'refunded')
)
BEGIN
  SELECT RAISE(ABORT, 'artist_pick_duplicate');
END;

CREATE TRIGGER artist_pick_clear_notes AFTER UPDATE OF view_token ON orders
WHEN OLD.view_token IS NOT NULL AND NEW.view_token IS NULL
BEGIN
  UPDATE artist_pick_orders SET artist_note = '' WHERE order_id = NEW.id;
END;

-- Keep the collection history intact for a piece that was assigned to a pick.
CREATE TRIGGER artist_pick_keep_membership BEFORE DELETE ON artist_pick_members
WHEN EXISTS (
  SELECT 1 FROM artist_pick_orders a JOIN orders o ON o.id = a.order_id
  WHERE a.menu_id = OLD.menu_id AND a.product_id = OLD.product_id
    AND o.status NOT IN ('cancelled', 'refunded')
)
BEGIN
  SELECT RAISE(ABORT, 'artist_pick_membership_locked');
END;

CREATE TRIGGER artist_pick_before_fulfillment BEFORE UPDATE OF status ON orders
WHEN NEW.status <> OLD.status AND NEW.status IN ('ready_for_pickup', 'shipped', 'out_for_delivery', 'delivered')
  AND EXISTS (SELECT 1 FROM artist_pick_orders WHERE order_id = NEW.id AND chosen_at IS NULL)
BEGIN
  SELECT RAISE(ABORT, 'artist_pick_needs_choice');
END;

-- Cancellation and release of a mystery reservation must commit together. The ordinary
-- cancellation path reads net movements afterward, so it will see nothing left to restore.
CREATE TRIGGER artist_pick_release AFTER UPDATE OF status ON orders
WHEN OLD.status = 'pending_payment' AND NEW.status = 'cancelled'
  AND EXISTS (SELECT 1 FROM artist_pick_orders WHERE order_id = NEW.id)
BEGIN
  UPDATE products SET stock_qty = stock_qty + 1
  WHERE id = (SELECT product_id FROM artist_pick_orders WHERE order_id = NEW.id);
  INSERT INTO stock_movements (product_id, delta, reason, order_id)
  SELECT product_id, 1, 'cancel:' || NEW.id, NEW.id FROM artist_pick_orders WHERE order_id = NEW.id;
END;
