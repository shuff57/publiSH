-- Explicit, encrypted working copies. Never included in the public catalog.
CREATE TABLE IF NOT EXISTS admin_product_backups (
  admin_id INTEGER NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  payload TEXT NOT NULL,
  saved_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (admin_id, id)
);
