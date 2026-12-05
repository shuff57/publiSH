-- Notifications + customer accounts

-- Customer auth columns (all nullable — guest checkouts leave these null)
ALTER TABLE customers ADD COLUMN password_hash TEXT;
ALTER TABLE customers ADD COLUMN salt TEXT;
ALTER TABLE customers ADD COLUMN google_sub TEXT;
ALTER TABLE customers ADD COLUMN email_verified_at TEXT;

-- UNIQUE index on google_sub (ALTER TABLE ADD COLUMN UNIQUE is not supported)
CREATE UNIQUE INDEX IF NOT EXISTS idx_customers_google_sub
  ON customers(google_sub) WHERE google_sub IS NOT NULL;

-- Password reset tokens
CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token TEXT UNIQUE NOT NULL,
  email TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_token ON password_reset_tokens(token);
CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_email ON password_reset_tokens(email);

-- Shipment tracking on orders
ALTER TABLE orders ADD COLUMN tracking_carrier TEXT;
ALTER TABLE orders ADD COLUMN tracking_number TEXT;

-- Email audit log (debugging + retries)
CREATE TABLE IF NOT EXISTS email_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  to_email TEXT NOT NULL,
  order_id INTEGER REFERENCES orders(id),
  success INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_email_log_kind ON email_log(kind);
CREATE INDEX IF NOT EXISTS idx_email_log_order_id ON email_log(order_id);
CREATE INDEX IF NOT EXISTS idx_email_log_created_at ON email_log(created_at);
