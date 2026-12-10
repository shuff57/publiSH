-- Billing columns on the owner's ledger (lib/billing.ts, designed in docs/self-serve-signup-design.md 6a).
-- Stripe holds the card; this only remembers which Stripe customer and subscription belong to which site,
-- whether the subscription is in good standing, and the two dates the lapse clock runs on. Nothing here is
-- written until the billing webhook exists (a later step), so every row stays '' / NULL for now.
--
--   billing  ''         no subscription yet (a trial, or a customer billed by hand)
--            active     paid up
--            past_due   a payment failed; past_due_since is the day it first did
--            canceled   the subscription ended
--   paused_at           the day the site was paused for billing, so the take-down hold can be counted
ALTER TABLE hosted_sites ADD COLUMN stripe_customer_id TEXT NOT NULL DEFAULT '';
ALTER TABLE hosted_sites ADD COLUMN stripe_subscription_id TEXT NOT NULL DEFAULT '';
ALTER TABLE hosted_sites ADD COLUMN billing TEXT NOT NULL DEFAULT '' CHECK (billing IN ('', 'active', 'past_due', 'canceled'));
ALTER TABLE hosted_sites ADD COLUMN past_due_since TEXT;
ALTER TABLE hosted_sites ADD COLUMN paused_at TEXT;

-- Stripe sends an event more than once when it does not get an answer in time: an event is acted on once.
CREATE TABLE IF NOT EXISTS billing_events (
  event_id TEXT PRIMARY KEY,
  received_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
