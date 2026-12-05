-- Double opt-in for "notify me when back in stock". A subscription only receives the
-- restock email after the address owner clicks the link in the confirmation email
-- (confirmed_at set). Rows that existed before this migration stay unconfirmed and are
-- never emailed: nothing proves the address owner asked for them. confirm_sent_at dates the
-- confirmation email so links expire and unconfirmed rows can be purged (see
-- lib/stock-notifications.ts).
ALTER TABLE stock_notifications ADD COLUMN confirm_token TEXT;
ALTER TABLE stock_notifications ADD COLUMN confirmed_at TEXT;
ALTER TABLE stock_notifications ADD COLUMN confirm_sent_at TEXT;
CREATE INDEX IF NOT EXISTS idx_stock_notifications_token ON stock_notifications(confirm_token);
