-- Class bookings paid online (lib/class-payments.ts): the Stripe Tax calculation made when the
-- booking was started, and the tax transaction recorded once it was paid (reversed on a refund).
ALTER TABLE bookings ADD COLUMN tax_calculation_id TEXT;
ALTER TABLE bookings ADD COLUMN tax_transaction_id TEXT;
-- The booking link's token, kept only until the payment is confirmed (the webhook needs it for the
-- confirmation email, since only its hash is stored). Cleared once that email has gone.
ALTER TABLE bookings ADD COLUMN pending_token TEXT;
