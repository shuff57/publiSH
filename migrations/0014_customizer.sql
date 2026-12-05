-- Customizer: garment blanks, design saves, mockups, quotes.

-- Garment blanks the customer can pick (T-shirt, hoodie, vest, etc.)
-- Stored separately from `products` so the standard catalog stays clean.
-- category enum (TEXT): t_shirt | long_sleeve | hoodie_sweatshirt | polo | tank | outerwear | headwear | bag | accessory
-- side enum (TEXT):     front | back | left_sleeve | right_sleeve
-- method enum (TEXT):   dtg | screen_print | embroidery | vinyl | sublimation | patch
CREATE TABLE IF NOT EXISTS garment_blanks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  brand TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL,
  description TEXT,
  base_price REAL NOT NULL DEFAULT 0,
  fabric_type TEXT,
  -- JSON: ColorOption[] where ColorOption = { hex, name, sides: { [side]: imageUrl } }
  available_colors TEXT NOT NULL DEFAULT '[]',
  -- JSON: Side[]
  available_sides TEXT NOT NULL DEFAULT '["front"]',
  -- JSON: Record<Side, { x:0..1, y:0..1, w:0..1, h:0..1 }>
  print_zones TEXT NOT NULL DEFAULT '{}',
  -- JSON: DecorationMethodConfig[] = { method, minQty, basePrice }
  decoration_methods TEXT NOT NULL DEFAULT '[]',
  visible INTEGER NOT NULL DEFAULT 1,
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_garment_blanks_category ON garment_blanks(category);
CREATE INDEX IF NOT EXISTS idx_garment_blanks_visible ON garment_blanks(visible);
CREATE INDEX IF NOT EXISTS idx_garment_blanks_position ON garment_blanks(position);

-- Admin-managed shared clipart library
CREATE TABLE IF NOT EXISTS clipart_assets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  category TEXT,
  url TEXT NOT NULL,
  thumbnail_url TEXT,
  visible INTEGER NOT NULL DEFAULT 1,
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_clipart_assets_category ON clipart_assets(category);
CREATE INDEX IF NOT EXISTS idx_clipart_assets_visible ON clipart_assets(visible);

-- Saved customizations (user designs, persisted)
-- fabric_json shape: Record<Side, string> stringified
-- finishings: JSON string[] of FinishingId values
CREATE TABLE IF NOT EXISTS customizations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
  garment_slug TEXT NOT NULL,
  garment_color_name TEXT NOT NULL,
  garment_color_hex TEXT NOT NULL,
  active_side TEXT NOT NULL DEFAULT 'front',
  decoration_method TEXT NOT NULL,
  fabric_json TEXT NOT NULL DEFAULT '{}',
  mockup_url TEXT,
  finishings TEXT NOT NULL DEFAULT '[]',
  share_slug TEXT UNIQUE,
  name TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_customizations_customer_id ON customizations(customer_id);
CREATE INDEX IF NOT EXISTS idx_customizations_share_slug ON customizations(share_slug);

-- Link a customization to a placed order_item
CREATE TABLE IF NOT EXISTS order_item_customizations (
  order_item_id INTEGER PRIMARY KEY REFERENCES order_items(id) ON DELETE CASCADE,
  customization_id INTEGER NOT NULL REFERENCES customizations(id)
);

-- "Get a free proof" quote requests
-- status: new | contacted | quoted | closed
CREATE TABLE IF NOT EXISTS quote_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_name TEXT NOT NULL,
  customer_email TEXT NOT NULL,
  customer_phone TEXT,
  customization_id INTEGER REFERENCES customizations(id),
  garment_slug TEXT NOT NULL,
  decoration_method TEXT NOT NULL,
  qty INTEGER NOT NULL,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'new',
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_quote_requests_status ON quote_requests(status);
CREATE INDEX IF NOT EXISTS idx_quote_requests_created_at ON quote_requests(created_at);
