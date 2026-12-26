-- A site owner switching selling on or off (Admin → Settings, lib/site-features.ts): who agreed, when, and to which
-- words. The site keeps its own copy, and publiSH keeps one for every site it bills (site_key). `nonce` stops publiSH
-- accepting the same signed request twice.
CREATE TABLE IF NOT EXISTS plan_acceptances (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  site_key TEXT NOT NULL,
  plan TEXT NOT NULL CHECK (plan IN ('site', 'shop')),
  accepted_by TEXT NOT NULL,
  terms TEXT NOT NULL,
  terms_version TEXT NOT NULL,
  nonce TEXT UNIQUE,
  created_at TEXT NOT NULL
);
