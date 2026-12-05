-- Add ON DELETE SET NULL to order_id FKs on stock_movements and email_log.
--
-- Both columns currently default to NO ACTION, which blocks `DELETE FROM
-- orders` when any movement or email row references the order. The audit
-- value of those rows is the product_id, delta, kind, and timestamp — the
-- order_id is a back-pointer that's fine to lose when the order is wiped.
--
-- SQLite has no ALTER TABLE for FK changes, so we rebuild each table in
-- a transaction-safe sequence: PRAGMA off → new table → copy → drop old
-- → rename → indexes → PRAGMA on.

PRAGMA foreign_keys = OFF;

-- ── stock_movements ───────────────────────────────────────────────────
CREATE TABLE stock_movements_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id),
  delta INTEGER NOT NULL,
  reason TEXT,
  order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO stock_movements_new (id, product_id, delta, reason, order_id, created_at)
SELECT id, product_id, delta, reason, order_id, created_at FROM stock_movements;

DROP TABLE stock_movements;
ALTER TABLE stock_movements_new RENAME TO stock_movements;

-- ── email_log ─────────────────────────────────────────────────────────
CREATE TABLE email_log_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  to_email TEXT NOT NULL,
  order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL,
  success INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO email_log_new (id, kind, to_email, order_id, success, error, created_at)
SELECT id, kind, to_email, order_id, success, error, created_at FROM email_log;

DROP TABLE email_log;
ALTER TABLE email_log_new RENAME TO email_log;

PRAGMA foreign_keys = ON;
