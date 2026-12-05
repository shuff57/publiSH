-- Product listing details for vintage pieces: condition notes, measurements,
-- and a final-sale flag.
--
--   condition_notes  free text shown on the product page (wear, flaws, etc.)
--   measurements     free text shown on the product page (e.g. "Pit to pit 21in")
--   final_sale       1 = not returnable (see /returns); NULL/0 = normal returns
--
-- Also snapshots the flag on each order line so what the buyer was told at
-- purchase cannot change later:
--
--   order_items.final_sale  1 = was final sale when ordered; 0 = was not;
--                           NULL = order placed before this column (read falls
--                           back to the product's current flag)
--
-- Plain nullable/defaulted ADD COLUMNs: no table rebuild, existing rows read
-- NULL / 0 and the code treats both as "not final sale".
--
-- Deploy order: code deployed before this migration keeps working. Checkout
-- skips the order_items snapshot, and admin saves skip empty new fields and
-- refuse real values (503) until the columns exist. Recommended anyway:
--   1. Back up D1 first:   npm run db:backup
--   2. Apply this migration to remote D1:
--        npx wrangler d1 migrations apply example --remote
--   3. Then deploy the code.
--
-- Local/test:  npx wrangler d1 migrations apply example --local

ALTER TABLE products ADD COLUMN condition_notes TEXT;
ALTER TABLE products ADD COLUMN measurements TEXT;
ALTER TABLE products ADD COLUMN final_sale INTEGER DEFAULT 0;
ALTER TABLE order_items ADD COLUMN final_sale INTEGER;
