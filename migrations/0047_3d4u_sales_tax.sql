-- 3D4U: sales tax through Stripe Tax, off until the maker turns it on (Admin → Settings → Sales tax).
-- Shipped orders are taxed at the delivery address; pickup orders at the pickup address below
-- (the shop's own location, never shown on the site).
ALTER TABLE shop_settings ADD COLUMN tax_enabled INTEGER NOT NULL DEFAULT 0;
ALTER TABLE shop_settings ADD COLUMN tax_pickup_line1 TEXT NOT NULL DEFAULT '';
ALTER TABLE shop_settings ADD COLUMN tax_pickup_city TEXT NOT NULL DEFAULT '';
ALTER TABLE shop_settings ADD COLUMN tax_pickup_state TEXT NOT NULL DEFAULT 'CA';
ALTER TABLE shop_settings ADD COLUMN tax_pickup_postal TEXT NOT NULL DEFAULT '';

-- Tax charged on the order (dollars; already included in total_amount).
ALTER TABLE orders ADD COLUMN tax_amount REAL NOT NULL DEFAULT 0;
-- Stripe Tax: the calculation priced at checkout, and the transaction recorded once paid
-- (what Stripe's tax reports use; refunds reverse it).
ALTER TABLE orders ADD COLUMN tax_calculation_id TEXT;
ALTER TABLE orders ADD COLUMN tax_transaction_id TEXT;
