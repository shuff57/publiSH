-- Policy picker slice 3 (docs/policy-picker-design.md): the platform owner can lock a site's policy wording
-- from publiSH's owner board, through a signed call to the site (lib/policy-lock.ts), instead of editing
-- lib/sites.ts policyLock and redeploying.
--   locked_kind   null: nobody locked it. A pack name: the site shows that wording, whatever was picked or
--                 copied. Unlocking clears it and the site goes back to its pick or its Home template.
-- Its own nonce table, so lock calls and the board's reads never use up the monthly report's quota.
ALTER TABLE site_policy ADD COLUMN locked_kind TEXT CHECK (locked_kind IS NULL OR locked_kind IN ('shops', 'food', 'services', 'events'));
CREATE TABLE IF NOT EXISTS policy_lock_requests (
  nonce TEXT PRIMARY KEY,
  seen_at INTEGER NOT NULL
);
