-- Customer tools 6: gift cards (lib/gift-cards.ts). Built in three PRs; every column and allowed value the later two need
-- is here now, so none of these tables has to be rebuilt.
--
-- The law (sources in lib/gift-cards.ts): a purchased card never expires and carries no fees (CA Civil Code 1749.5;
-- 12 CFR 1005.20 allows no expiry under 5 years). Promotional cards (admin-issued) don't expire either.
--
-- gift_card_settings: the client's switch, the fixed amounts (JSON array of cents), the optional "other amount" range,
--   and the site's daily sales cap (a stolen card's favourite cash-out).
CREATE TABLE IF NOT EXISTS gift_card_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  amounts TEXT NOT NULL DEFAULT '[2500,5000,10000]',
  other_min_cents INTEGER CHECK (other_min_cents IS NULL OR other_min_cents >= 500),
  other_max_cents INTEGER CHECK (other_max_cents IS NULL OR other_max_cents <= 100000),
  daily_cap_cents INTEGER NOT NULL DEFAULT 100000 CHECK (daily_cap_cents BETWEEN 0 AND 1000000),
  updated_at TEXT
);
INSERT OR IGNORE INTO gift_card_settings (id) VALUES (1);

-- gift_card_purchases: one buy on /gift-cards. Paid through Stripe (its own PaymentIntent, metadata giftPurchaseId), it
-- issues one card. The note and the recipient's details are kept only until 90 days after delivery (lib/retention.ts).
--   delivery: 'recipient' (sent to them, now or on send_on), 'self' (sent to the buyer).
--   send_on: the site-local date (YYYY-MM-DD) to send it, or NULL for now.
--   kind: 'buy' (a new card) or 'load' (a top-up of an existing card, card_id set when it starts).
CREATE TABLE IF NOT EXISTS gift_card_purchases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL DEFAULT 'buy' CHECK (kind IN ('buy', 'load')),
  status TEXT NOT NULL DEFAULT 'pending_payment' CHECK (status IN ('pending_payment', 'paid', 'cancelled', 'refunded')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents BETWEEN 100 AND 100000),
  buyer_name TEXT NOT NULL DEFAULT '',
  buyer_email TEXT NOT NULL,
  delivery TEXT NOT NULL DEFAULT 'self' CHECK (delivery IN ('recipient', 'self')),
  recipient_name TEXT,
  recipient_email TEXT,
  note TEXT,
  send_on TEXT,
  payment_intent_id TEXT,
  view_token TEXT,
  card_id INTEGER,
  -- The buyer's mailbox (lib/norm-email.ts mailboxKey: one per real inbox, dots and +tags folded), for the per-buyer
  -- daily limit.
  mailbox_key TEXT,
  -- The Stripe account and mode its payment was made under ("acct_…:live" or ":test"; lib/stripe.ts stripeAccount):
  -- Stripe answering "no such payment" means it's gone only when the current key is that same account and mode.
  stripe_account TEXT,
  -- When an unpaid purchase was last settled with Stripe (lib/gift-cards.ts settleUnpaidPurchases): each is asked about
  -- at most every few minutes, however many requests hit a limit, and the scan moves on past ones still being paid.
  checked_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  paid_at TEXT,
  cancelled_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_gift_purchases_status ON gift_card_purchases(status, created_at);
CREATE INDEX IF NOT EXISTS idx_gift_purchases_buyer ON gift_card_purchases(buyer_email, created_at);
CREATE INDEX IF NOT EXISTS idx_gift_purchases_mailbox ON gift_card_purchases(mailbox_key, created_at) WHERE mailbox_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_gift_purchases_pi ON gift_card_purchases(payment_intent_id) WHERE payment_intent_id IS NOT NULL;

-- gift_cards: the cards. Only a hash of the code is kept (SHA-256 of a site-labelled, normalised code; not keyed by
-- AUTH_SECRET, so rotating it never strands a card), plus its last 4 characters for the admin. Until first delivery the
-- code itself is also kept, encrypted (code_sealed, AES-GCM under a key from AUTH_SECRET), so a scheduled or failed send
-- can still go; it is dropped once sent. A lost card is replaced at no cost (a new code, the balance moved).
--   kind: 'purchased' or 'promo' (admin-issued; never cashed out).
--   status: 'active', 'closed' (nothing left to spend, or the client closed it), 'replaced' (its balance moved on),
--           'frozen' (its purchase is disputed at the bank: nothing spent until the dispute is won).
--   origin_purchase_id: the purchase a replacement card's money came from (purchase_id stays on the first card only, one
--           card per purchase), so refunds, disputes and buyer search follow a card through its replacements.
CREATE TABLE IF NOT EXISTS gift_cards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code_hash TEXT NOT NULL UNIQUE,
  last4 TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'purchased' CHECK (kind IN ('purchased', 'promo')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed', 'replaced', 'frozen')),
  purchase_id INTEGER,
  origin_purchase_id INTEGER,
  replaced_by INTEGER,
  code_sealed TEXT,
  recipient_name TEXT,
  recipient_email TEXT,
  send_on TEXT,
  sending_at TEXT,
  delivered_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  closed_at TEXT
);
-- A purchase issues one card, whoever marks it paid first (the webhook or the thank-you page).
CREATE UNIQUE INDEX IF NOT EXISTS idx_gift_cards_purchase ON gift_cards(purchase_id) WHERE purchase_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_gift_cards_due ON gift_cards(send_on) WHERE delivered_at IS NULL;

-- gift_card_moves: the ledger. A card's balance is the sum of its moves' cents.
--   issue (+, a purchase or a promo; reason 'promo' for those), load (+, a top-up), hold (-, while an order or booking
--   waits for payment), release (+, the hold given back), charge (0-cents marker turning a hold into a sale; the hold's
--   minus stays), refund (+, money put back from a refund), cashout (-, paid out by hand), adjust (+/-, with a reason),
--   close (-, what was left when the card was closed or replaced; a replacement's issue carries it on).
CREATE TABLE IF NOT EXISTS gift_card_moves (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  card_id INTEGER NOT NULL REFERENCES gift_cards(id),
  kind TEXT NOT NULL CHECK (kind IN ('issue', 'load', 'hold', 'release', 'charge', 'refund', 'cashout', 'adjust', 'close')),
  cents INTEGER NOT NULL,
  order_id INTEGER,
  booking_id INTEGER,
  purchase_id INTEGER,
  reason TEXT,
  -- Who made an admin move (cash out, adjust, replace, close, release): the admin's email.
  actor TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_gift_moves_card ON gift_card_moves(card_id);
CREATE INDEX IF NOT EXISTS idx_gift_moves_order ON gift_card_moves(order_id) WHERE order_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_gift_moves_booking ON gift_card_moves(booking_id) WHERE booking_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_gift_cards_origin ON gift_cards(origin_purchase_id) WHERE origin_purchase_id IS NOT NULL;
-- An order (or booking) holds a card once, settles it once (a charge or a release, never both), and a refund with one
-- key credits once: the code checks all three, and these keep them true whatever happens.
CREATE UNIQUE INDEX IF NOT EXISTS idx_gift_moves_order_hold ON gift_card_moves(order_id) WHERE order_id IS NOT NULL AND kind = 'hold';
CREATE UNIQUE INDEX IF NOT EXISTS idx_gift_moves_order_settle ON gift_card_moves(order_id) WHERE order_id IS NOT NULL AND kind IN ('charge', 'release');
CREATE UNIQUE INDEX IF NOT EXISTS idx_gift_moves_order_refund ON gift_card_moves(order_id, reason) WHERE order_id IS NOT NULL AND kind = 'refund';
CREATE UNIQUE INDEX IF NOT EXISTS idx_gift_moves_booking_hold ON gift_card_moves(booking_id) WHERE booking_id IS NOT NULL AND kind = 'hold';
CREATE UNIQUE INDEX IF NOT EXISTS idx_gift_moves_booking_settle ON gift_card_moves(booking_id) WHERE booking_id IS NOT NULL AND kind IN ('charge', 'release');
CREATE UNIQUE INDEX IF NOT EXISTS idx_gift_moves_booking_refund ON gift_card_moves(booking_id, reason) WHERE booking_id IS NOT NULL AND kind = 'refund';
-- An order paid partly by gift card: what refunds put back on the card, in dollars like refunded_amount. refunded_amount
-- stays Stripe's figure alone (the charge.refunded webhook writes it), so the two parts are counted apart and summed.
ALTER TABLE orders ADD COLUMN card_refunded_amount REAL NOT NULL DEFAULT 0;
-- Bank disputes and inquiries on a gift card purchase (Stripe's charge.dispute.* events), one row per dispute: the card
-- is frozen while any is open, opened again only when none is, and never after one is lost. Closed before created (events
-- out of order) stays closed. state: open, closed (won, or an inquiry closed), lost. No foreign key: the cleanups
-- (lib/retention.ts, lib/account-deletion.ts) keep a purchase that has a dispute, and a key would make their deletes fail.
CREATE TABLE IF NOT EXISTS gift_card_disputes (
  dispute_id TEXT PRIMARY KEY,
  purchase_id INTEGER NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('open', 'closed', 'lost')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_gift_disputes_purchase ON gift_card_disputes(purchase_id, state);
-- The same Stripe account and mode, recorded on an order's and a class booking's payment when it is made.
ALTER TABLE orders ADD COLUMN stripe_account TEXT;
ALTER TABLE bookings ADD COLUMN stripe_account TEXT;
