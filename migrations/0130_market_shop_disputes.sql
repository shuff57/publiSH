ALTER TABLE market_shop_orders ADD COLUMN dispute_status TEXT CHECK (dispute_status IN ('open', 'lost', 'closed'));
ALTER TABLE market_shop_orders ADD COLUMN dispute_checked_at INTEGER NOT NULL DEFAULT 0;
