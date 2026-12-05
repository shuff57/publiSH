-- Product subcategories (e.g. Vests, Jackets, Jerseys), shown as a filter on
-- /products and in the product page breadcrumb. Independent of `sections`,
-- which control display grouping and order.
--
--   category  free-text label, NULL = uncategorised
--
-- Plain nullable ADD COLUMN: no table rebuild, existing rows read NULL.
--
-- Deploy order: code deployed before this migration keeps working (the
-- storefront shows no category filter and admin saves that leave the category
-- empty still succeed; setting one returns 503 until the column exists).
--   1. Back up D1 first:   npm run db:backup
--   2. Apply to remote D1: npx wrangler d1 migrations apply example --remote
--   3. Then deploy the code.
--
-- Local/test:  npx wrangler d1 migrations apply example --local

ALTER TABLE products ADD COLUMN category TEXT;
CREATE INDEX IF NOT EXISTS idx_products_category ON products (category);
