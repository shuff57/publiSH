-- 3D4U: seasonal menus, piece details on products, and shop settings.
--
-- 3D4U keeps the example migration history (orders, customers, auth, privacy and rate
-- limits are reused as they are) and adds its own catalog on top. A "piece" is a row in
-- products. The example-only tables (customizer, group orders, reviews, home/about
-- editors) stay in the schema but nothing in 3D4U reads them.

CREATE TABLE menus (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL,
  -- Free text shown under the title, e.g. "December 2026 to February 2027".
  served TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'current', 'past')),
  -- The small seasonal accent color picked for this menu.
  accent TEXT NOT NULL DEFAULT '#6F9180',
  note TEXT NOT NULL DEFAULT '',
  cover TEXT,
  -- JSON string[]: course names in menu order, e.g. ["Ornaments","For the table","Signature"].
  courses TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Only one menu can be served at a time.
CREATE UNIQUE INDEX menus_one_current ON menus (status) WHERE status = 'current';

-- Piece details. stock_qty (from example) holds what remains of a limited run, or what is
-- on the shelf for in-stock pieces; it is ignored for made-to-order pieces.
ALTER TABLE products ADD COLUMN menu_id INTEGER REFERENCES menus(id) ON DELETE SET NULL;
ALTER TABLE products ADD COLUMN course TEXT;
ALTER TABLE products ADD COLUMN short TEXT;
ALTER TABLE products ADD COLUMN material TEXT;
ALTER TABLE products ADD COLUMN care TEXT;
ALTER TABLE products ADD COLUMN stock_kind TEXT NOT NULL DEFAULT 'made-to-order'
  CHECK (stock_kind IN ('limited', 'made-to-order', 'in-stock'));
ALTER TABLE products ADD COLUMN stock_total INTEGER;
ALTER TABLE products ADD COLUMN lead_days INTEGER;
-- JSON {name, hex}[]
ALTER TABLE products ADD COLUMN finishes TEXT NOT NULL DEFAULT '[]';
-- JSON {label, note?, priceDelta}[]. Separate from example' plain-string `sizes`.
ALTER TABLE products ADD COLUMN size_options TEXT NOT NULL DEFAULT '[]';
-- JSON {label, maxLength, price, required?} or NULL when the piece takes no text.
ALTER TABLE products ADD COLUMN personalization TEXT;
-- 0 = hidden draft: saved in admin but not shown on the site.
ALTER TABLE products ADD COLUMN visible INTEGER NOT NULL DEFAULT 1;

CREATE INDEX products_menu_position ON products (menu_id, position);

-- The example seed catalog (0002) has no place in 3D4U.
DELETE FROM products WHERE menu_id IS NULL;

CREATE TABLE shop_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  -- Flat shipping charge per order, in dollars.
  shipping_flat REAL NOT NULL DEFAULT 8,
  -- Orders at or above this subtotal ship free. NULL means shipping is never free.
  free_shipping_over REAL,
  pickup_enabled INTEGER NOT NULL DEFAULT 1,
  -- Shown at checkout under "Local pickup".
  pickup_note TEXT NOT NULL DEFAULT 'Free. You will get an email with the address and a time when it is ready.',
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO shop_settings (id, shipping_flat, free_shipping_over) VALUES (1, 8, 100);
