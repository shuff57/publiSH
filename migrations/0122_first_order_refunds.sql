-- Automatic discounts PR C (owner 2026-12-13): the first-order discount, refunded right after paying. Deciding it before
-- payment would tell anyone typing an email whether that address has bought before (the amount is visible), so the order
-- is charged as usual and the difference goes back to the buyer once it is paid, if it is the address's first paid order
-- (any order ever paid counts, refunded ones too). Topped up to the better (owner): the first-order percent of the
-- pieces, less what the order's code or automatic rule already saved, plus that part's share of the sales tax.

-- What the first-order rule in force at Pay would give back (cents, tax share included); NULL: none. Never shown before
-- payment.
ALTER TABLE orders ADD COLUMN first_order_rule_id INTEGER;
ALTER TABLE orders ADD COLUMN first_order_offer_cents INTEGER;
-- Looked at to the end and getting nothing (not the address's first paid order, no address, nothing left, or refunded by
-- hand first): the daily job skips it.
ALTER TABLE orders ADD COLUMN first_order_checked_at TEXT;

-- The claim (one per MAILBOX, 0119; owner: Gmail's dots, +tags and googlemail.com are one person; its email column holds
-- a keyed fingerprint of the mailbox, never the address) is
-- also the refund's record: worked out once, then paid with the same figures on every try (lib/first-order.ts), so a
-- retry never refunds twice. superseded: the owner refunded the order by hand before it was paid, leaving less.
ALTER TABLE first_order_claims ADD COLUMN rule_id INTEGER;
-- In all, and the part going back onto a gift card that paid part of the order (the rest goes to the bank card).
ALTER TABLE first_order_claims ADD COLUMN refund_cents INTEGER NOT NULL DEFAULT 0;
ALTER TABLE first_order_claims ADD COLUMN card_cents INTEGER NOT NULL DEFAULT 0;
ALTER TABLE first_order_claims ADD COLUMN state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'done', 'superseded'));
ALTER TABLE first_order_claims ADD COLUMN stripe_refund_id TEXT;
ALTER TABLE first_order_claims ADD COLUMN refunded_at TEXT;
ALTER TABLE first_order_claims ADD COLUMN tries INTEGER NOT NULL DEFAULT 0;
-- Page views try a waiting claim at most every 10 minutes (each try asks Stripe).
ALTER TABLE first_order_claims ADD COLUMN last_tried_at TEXT;
ALTER TABLE first_order_claims ADD COLUMN last_error TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS first_order_claims_order ON first_order_claims (order_id);
CREATE INDEX IF NOT EXISTS first_order_claims_pending ON first_order_claims (state) WHERE state = 'pending';
