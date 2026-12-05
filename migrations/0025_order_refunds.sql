-- Refund tracking on orders, so the dashboard can show net revenue (gross − refunds).
--
-- stripe_payment_intent_id: the PaymentIntent that paid for this order. Stored
-- at checkout so the charge.refunded webhook can map a Stripe charge back to
-- our order (PaymentIntent metadata does NOT propagate to the Charge object,
-- so metadata-based mapping is unreliable; we map by PI id instead).
--
-- refunded_amount: cumulative refunded total in the same units as
-- total_amount (dollars). Set from the charge's amount_refunded, which Stripe
-- reports cumulatively — so partial-then-full refunds are idempotent overwrites.
ALTER TABLE orders ADD COLUMN stripe_payment_intent_id TEXT;
ALTER TABLE orders ADD COLUMN refunded_amount REAL NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_orders_stripe_pi ON orders(stripe_payment_intent_id);
