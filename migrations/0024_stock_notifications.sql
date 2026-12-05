-- "Notify me when back in stock" subscriptions for sold-out products.
-- notified_at is set once an alert has been sent; rows are kept so a customer
-- isn't re-subscribed on the same restock, and re-subscribing after a future
-- sell-out resets it to NULL.
CREATE TABLE IF NOT EXISTS stock_notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  notified_at TEXT,
  UNIQUE(product_id, email)
);
CREATE INDEX IF NOT EXISTS idx_stock_notifications_product ON stock_notifications(product_id);
