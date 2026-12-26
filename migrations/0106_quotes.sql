-- Customer tools 4: quotes with a pay link (lib/quotes.ts). From a person in Admin → Contacts the client writes a price, a
-- description, pickup or shipping and an expiry; the person pays it on the site (/quote/<link>), and it becomes an order.
-- The link is stateless (the quote's id and a MAC under its own key): nothing secret is stored here.
--   status: 'open' until paid or cancelled; past expires_at an open quote counts as expired (never paid).
--   cancelled_at: when the client cancelled it. A payment that still lands after that (a race) is kept and marked paid,
--                 and the admin is shown "paid after you cancelled" (paid_at later than cancelled_at or expires_at).
--   sends: how many times "Send quote" emailed it (at most 3).
--   paying_until: a short claim while one pay request makes its order and payment (lib/quote-pay.ts): two at once can't
--                 both make a payable order.
--   also_paid_order_id: a second order that was paid for the same quote (a race): the admin shows "paid twice: refund one".
--   stop_tried_at: when the daily job last failed to settle this quote's waiting payment (tried again a day later).
-- A quote never paid is deleted 90 days after it expires or is cancelled (lib/retention.ts); a paid one stays with its
-- order (orders.quote_id) and is scrubbed with it when the customer's data is deleted.
CREATE TABLE IF NOT EXISTS quotes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents BETWEEN 50 AND 1000000),
  fulfillment TEXT NOT NULL DEFAULT 'pickup' CHECK (fulfillment IN ('pickup', 'ship')),
  expires_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'paid', 'cancelled')),
  cancelled_at TEXT,
  paid_at TEXT,
  order_id INTEGER,
  sends INTEGER NOT NULL DEFAULT 0,
  sent_at TEXT,
  paying_until TEXT,
  also_paid_order_id INTEGER,
  stop_tried_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_quotes_email ON quotes(email);
CREATE INDEX IF NOT EXISTS idx_quotes_status ON quotes(status, expires_at);

-- The order a quote became (no order_items line: an order with a quote shows "Quote: {description}" instead).
ALTER TABLE orders ADD COLUMN quote_id INTEGER;
CREATE INDEX IF NOT EXISTS idx_orders_quote ON orders(quote_id) WHERE quote_id IS NOT NULL;
-- At most one order waiting for payment per quote: a backstop to the claim above.
CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_quote_pending ON orders(quote_id) WHERE quote_id IS NOT NULL AND status = 'pending_payment';
