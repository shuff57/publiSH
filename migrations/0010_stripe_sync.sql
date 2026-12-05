-- Stripe catalog sync + soft-delete (archive) support for products.
--
-- archived_at: NULL = active, timestamp = archived. Storefront filters out
-- non-NULL; admin catalog can toggle "Show archived" to surface them and
-- restore (sets archived_at back to NULL).
--
-- stripe_product_id / stripe_price_id: live IDs in Stripe's catalog. NULL on
-- rows that pre-date Stripe sync — backfill script fills them in.
--
-- When the admin changes price, we create a NEW Stripe Price (Prices are
-- immutable), archive the old one, and overwrite stripe_price_id. Past
-- orders continue to reference the historical Price via Stripe's records.

ALTER TABLE products ADD COLUMN archived_at TEXT;
ALTER TABLE products ADD COLUMN stripe_product_id TEXT;
ALTER TABLE products ADD COLUMN stripe_price_id TEXT;

CREATE INDEX IF NOT EXISTS idx_products_archived_at ON products(archived_at);
