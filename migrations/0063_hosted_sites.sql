-- The platform owner's ledger (lib/trials.ts, shown on publiSH's /admin): one row per hosted site saying
-- who it is for, whether its free two months are running, and whether they are a paying customer.
-- Only the showcase Worker reads or writes it. A site with no row counts as a preview (a customer if it
-- is 4U3D, seeded below). No passwords or tokens live here: a preview's editor password is made once by
-- scripts/preview-owner.ts and never stored.
--
--   preview     built, not yet sent: the two months have not started
--   trial       the two months are running (trial_ends_at is the last day)
--   paused      the trial ended without a yes: the site says "this preview has ended"; nothing is deleted
--   customer    moving forward: plan, setup fee and the paid features are unlocked by hand
--   taken_down  offline; nothing is deleted, so it can come back
CREATE TABLE IF NOT EXISTS hosted_sites (
  site_key TEXT PRIMARY KEY,
  client TEXT NOT NULL DEFAULT '',
  editor_email TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'preview' CHECK (status IN ('preview', 'trial', 'paused', 'customer', 'taken_down')),
  trial_started_at TEXT,
  trial_ends_at TEXT,
  plan TEXT NOT NULL DEFAULT '' CHECK (plan IN ('', 'site', 'shop')),
  setup_paid INTEGER NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT OR IGNORE INTO hosted_sites (site_key, client, status, plan, setup_paid) VALUES ('3d4u', '4U3D (the owner)', 'customer', 'shop', 1);
-- (a client site's seed row is not in the public copy)
-- (a client site's seed row is not in the public copy)
