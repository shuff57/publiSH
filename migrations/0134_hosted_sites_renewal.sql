-- When a site's hosting plan next renews, for the owner's board (lib/billing-events.ts fills these from Stripe's
-- subscription and invoice events, under the same "ignore an older event that arrives late" rule as the rest of the
-- ledger). All nullable and not backfilled: an existing site shows no date until its next Stripe event.
--   current_period_end:   end of the hosting item's current period (Stripe's clock, ISO time).
--   billing_interval:     the hosting price's interval, 'month' or 'year'.
--   cancel_at_period_end: 1 when the subscription is set to end at current_period_end instead of renewing.
-- Apply to every D1 that has hosted_sites BEFORE the code that reads them is deployed.
ALTER TABLE hosted_sites ADD COLUMN current_period_end TEXT;
ALTER TABLE hosted_sites ADD COLUMN billing_interval TEXT CHECK (billing_interval IS NULL OR billing_interval IN ('month', 'year'));
ALTER TABLE hosted_sites ADD COLUMN cancel_at_period_end INTEGER CHECK (cancel_at_period_end IS NULL OR cancel_at_period_end IN (0, 1));
