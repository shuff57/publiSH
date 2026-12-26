ALTER TABLE market_shop_orders ADD COLUMN stripe_refund_id TEXT;
ALTER TABLE market_shop_orders ADD COLUMN refund_status TEXT CHECK (refund_status IN ('pending', 'succeeded', 'failed'));
