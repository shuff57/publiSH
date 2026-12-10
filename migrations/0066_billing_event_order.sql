-- Stripe does not promise to deliver events in the order they happened: a "payment failed" can arrive
-- after the "paid" that fixed it. This remembers when (Stripe's own clock, ISO time) the last billing
-- event that was applied happened, per site, so an older one that turns up late is ignored
-- (lib/billing-events.ts). Empty until the first subscription event.
ALTER TABLE hosted_sites ADD COLUMN billing_event_at TEXT;
