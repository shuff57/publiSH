-- Phase 7 (revised): link customizer cart lines to placed order_items.
--
-- Issues with the prior attempt at this migration (now fixed):
--   1. SQLite has no `ALTER TABLE ... ADD CONSTRAINT` form — that statement
--      would have errored out and aborted the migration mid-way.
--   2. The `0003_commerce.sql` schema declares `product_id INTEGER NOT NULL
--      REFERENCES products(id)`, so the proposed `product_id = 0` sentinel
--      would violate the FK any time `PRAGMA foreign_keys = ON` is set.
--
-- Fix: rebuild `order_items` via the SQLite-recommended 12-step pattern so
-- that:
--   • `product_id` is NULLABLE (no sentinel needed)
--   • new columns `garment_blank_id` and `customization_id` are added
--   • a CHECK constraint enforces "exactly one line kind" at row level
--   • all existing data, indexes, and FK relationships are preserved

PRAGMA foreign_keys = OFF;

CREATE TABLE order_items_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id INTEGER REFERENCES products(id),
  garment_blank_id INTEGER REFERENCES garment_blanks(id),
  customization_id INTEGER REFERENCES customizations(id),
  quantity INTEGER NOT NULL,
  unit_price REAL NOT NULL,
  CHECK (
    (product_id IS NOT NULL AND garment_blank_id IS NULL AND customization_id IS NULL)
    OR
    (product_id IS NULL AND garment_blank_id IS NOT NULL AND customization_id IS NOT NULL)
  )
);

INSERT INTO order_items_new (id, order_id, product_id, quantity, unit_price)
SELECT id, order_id, product_id, quantity, unit_price FROM order_items;

DROP TABLE order_items;
ALTER TABLE order_items_new RENAME TO order_items;

CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_order_items_product_id ON order_items(product_id);
CREATE INDEX IF NOT EXISTS idx_order_items_customization_id ON order_items(customization_id);
CREATE INDEX IF NOT EXISTS idx_order_items_garment_blank_id ON order_items(garment_blank_id);

PRAGMA foreign_keys = ON;
