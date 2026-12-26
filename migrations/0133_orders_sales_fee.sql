-- publiSH's banded share of a hosted shop's sales, collected as a Stripe application fee (lib/shop-fee.ts,
-- lib/shop-fee-return.ts). Set only on a sale paid through the shop's own Stripe Connect account; every column stays NULL
-- everywhere else, so the code reads them on every site and changes nothing where they are NULL.
--
-- APPLY TO EVERY D1 STRICTLY BEFORE THE CODE THAT READS IT: the checkout, the order page, refunds and the webhook read and
-- write these columns on every site. SQLite has no ADD COLUMN IF NOT EXISTS, so this file runs once per database (a second
-- run fails at the first ALTER, "duplicate column name", and changes nothing); the indexes and the table are IF NOT EXISTS.
--
-- On orders and on gift card purchases (a gift card SALE carries the share; spending the card later carries none):
--   fee_month                 Calendar month the sale counts in ("2026-12"), on the shop's own clock (the site's time
--                             zone, lib/shop-fee.ts feeMonth; the Makers market's own month stays UTC).
--   fee_basis_cents           What the schedule counts: on an order, the goods (total less sales tax and shipping) the
--                             CARD pays (a gift card's part was counted when the card was sold); on a purchase, its amount.
--   fee_charge_cents          What the card is charged for the sale (goods, sales tax and shipping it pays): a refund is
--                             split between goods and the rest in proportion to basis ÷ charge, as Stripe Tax splits it.
--   fee_prior_cents           The month's net total before this sale, read in the same statement that wrote it.
--   fee_cents                 The share sent to Stripe as the application fee (never above the card charge).
--   fee_refunded_basis_cents  Goods refunded (or lost to a chargeback) since, never above the basis: the month's total is
--                             the basis less this, so it is net of refunds for every sale priced afterwards.
--   fee_refunded_cents        The share given back so far (Stripe's application-fee refunds; never above fee_cents).
--   application_fee_id        Stripe's application fee (fee_...), read from the payment's charge once it is paid.
ALTER TABLE orders ADD COLUMN fee_month TEXT;
ALTER TABLE orders ADD COLUMN fee_basis_cents INTEGER;
ALTER TABLE orders ADD COLUMN fee_charge_cents INTEGER;
ALTER TABLE orders ADD COLUMN fee_prior_cents INTEGER;
ALTER TABLE orders ADD COLUMN fee_cents INTEGER;
ALTER TABLE orders ADD COLUMN fee_refunded_basis_cents INTEGER;
ALTER TABLE orders ADD COLUMN fee_refunded_cents INTEGER;
ALTER TABLE orders ADD COLUMN application_fee_id TEXT;

ALTER TABLE gift_card_purchases ADD COLUMN fee_month TEXT;
ALTER TABLE gift_card_purchases ADD COLUMN fee_basis_cents INTEGER;
ALTER TABLE gift_card_purchases ADD COLUMN fee_charge_cents INTEGER;
ALTER TABLE gift_card_purchases ADD COLUMN fee_prior_cents INTEGER;
ALTER TABLE gift_card_purchases ADD COLUMN fee_cents INTEGER;
ALTER TABLE gift_card_purchases ADD COLUMN fee_refunded_basis_cents INTEGER;
ALTER TABLE gift_card_purchases ADD COLUMN fee_refunded_cents INTEGER;
ALTER TABLE gift_card_purchases ADD COLUMN application_fee_id TEXT;

CREATE INDEX IF NOT EXISTS orders_fee_month ON orders (fee_month) WHERE fee_basis_cents IS NOT NULL;
CREATE INDEX IF NOT EXISTS gift_card_purchases_fee_month ON gift_card_purchases (fee_month) WHERE fee_basis_cents IS NOT NULL;

-- Each application-fee refund made, one row per Stripe refund (fr_...): what the order page shows as given back.
CREATE TABLE IF NOT EXISTS shop_fee_refunds (
  refund_id TEXT PRIMARY KEY,
  order_id INTEGER,
  purchase_id INTEGER,
  amount_cents INTEGER NOT NULL,
  -- The cumulative share due back that this refund brought the sale up to.
  target_cents INTEGER NOT NULL,
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS shop_fee_refunds_order ON shop_fee_refunds (order_id) WHERE order_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS shop_fee_refunds_purchase ON shop_fee_refunds (purchase_id) WHERE purchase_id IS NOT NULL;
