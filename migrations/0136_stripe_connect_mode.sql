-- Live-mode Stripe Connect: which Stripe mode the shop's connected seller account was made in.
-- A sandbox account can never be used with live keys (or the reverse): lib/stripe-connect-store.ts connectSeller
-- reads the row only when its mode matches the Worker's (lib/stripe-mode.ts), and Settings offers
-- "Set up with Stripe again" for a sandbox account on a live Worker.
--
-- Every row before this migration was made with sandbox keys, so the default 'test' labels them correctly.
-- Apply to all 7 D1s BEFORE the code that writes this column ships. SQLite has no ADD COLUMN IF NOT EXISTS, so this runs
-- once per database: a second run fails with "duplicate column name" and changes nothing.
ALTER TABLE stripe_connect_seller ADD COLUMN mode TEXT NOT NULL DEFAULT 'test' CHECK (mode IN ('test', 'live'));
