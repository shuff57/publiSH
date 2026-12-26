-- Automatic discounts (0119): counting a rule's uses looks orders up by rule. Checkout and the product and cart pages read
-- the rules on every view, so the count must not scan every order.
CREATE INDEX IF NOT EXISTS orders_auto_discount ON orders(auto_discount_id) WHERE auto_discount_id IS NOT NULL;
