-- Shop-only storefronts and their test orders. Used by the isolated Makers Market staging Worker.
CREATE TABLE IF NOT EXISTS market_shops (
  slug TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  item_name TEXT NOT NULL,
  description TEXT NOT NULL,
  price_cents INTEGER NOT NULL CHECK (price_cents >= 50),
  photo TEXT NOT NULL DEFAULT '',
  published INTEGER NOT NULL DEFAULT 0 CHECK (published IN (0, 1))
);

CREATE TABLE IF NOT EXISTS market_shop_orders (
  id TEXT PRIMARY KEY,
  shop_slug TEXT NOT NULL REFERENCES market_shops(slug),
  item_name TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  prior_cents INTEGER NOT NULL,
  fee_cents INTEGER,
  month TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  stripe_account TEXT NOT NULL DEFAULT '',
  stripe_session TEXT UNIQUE,
  state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'paid', 'expired'))
);
CREATE UNIQUE INDEX IF NOT EXISTS market_shop_open_order ON market_shop_orders(shop_slug) WHERE state = 'open';
CREATE INDEX IF NOT EXISTS market_shop_sales ON market_shop_orders(shop_slug, month, state);
