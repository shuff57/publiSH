ALTER TABLE market_shops ADD COLUMN stripe_account TEXT;
ALTER TABLE market_shops ADD COLUMN stripe_card_status TEXT CHECK (stripe_card_status IN ('active', 'pending', 'restricted'));
CREATE UNIQUE INDEX market_shop_stripe_account ON market_shops(stripe_account);
