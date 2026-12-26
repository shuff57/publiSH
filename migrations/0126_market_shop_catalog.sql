-- Preserve the seeded and already-published storefronts when introducing the catalog.
CREATE TABLE market_shop_listings (
  shop_slug TEXT NOT NULL REFERENCES market_shops(slug),
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  price_cents INTEGER NOT NULL CHECK (price_cents >= 50),
  sample_photo TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 0 CHECK (active IN (0, 1)),
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (shop_slug, id)
);
INSERT INTO market_shop_listings (shop_slug, id, name, description, price_cents, sample_photo, active)
SELECT slug, 'first', item_name, description, price_cents, photo, 1 FROM market_shops WHERE item_name <> '';

CREATE TABLE market_shop_photos (
  id TEXT PRIMARY KEY,
  shop_slug TEXT NOT NULL,
  listing_id TEXT NOT NULL,
  object_key TEXT NOT NULL UNIQUE,
  alt TEXT NOT NULL,
  added_at INTEGER NOT NULL DEFAULT (unixepoch()),
  FOREIGN KEY (shop_slug, listing_id) REFERENCES market_shop_listings(shop_slug, id)
);
CREATE INDEX market_shop_photos_listing ON market_shop_photos (shop_slug, listing_id, added_at);

ALTER TABLE market_shop_orders ADD COLUMN listing_id TEXT NOT NULL DEFAULT 'first';
ALTER TABLE market_shop_orders ADD COLUMN fulfilled_at INTEGER;
CREATE INDEX market_shop_order_history ON market_shop_orders(shop_slug, created_at DESC);

CREATE TABLE market_shop_threads (
  id TEXT PRIMARY KEY,
  shop_slug TEXT NOT NULL,
  listing_id TEXT NOT NULL,
  buyer_email TEXT NOT NULL,
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  FOREIGN KEY (shop_slug, listing_id) REFERENCES market_shop_listings(shop_slug, id),
  UNIQUE (shop_slug, listing_id, buyer_email)
);
CREATE INDEX market_shop_threads_buyer ON market_shop_threads(buyer_email, updated_at DESC);

CREATE TABLE market_shop_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  thread_id TEXT NOT NULL REFERENCES market_shop_threads(id),
  from_seller INTEGER NOT NULL CHECK (from_seller IN (0, 1)),
  body TEXT NOT NULL,
  sent_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX market_shop_messages_thread ON market_shop_messages(thread_id, id DESC);
