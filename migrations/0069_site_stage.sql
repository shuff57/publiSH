-- The stage publiSH's owner board last gave this site (lib/site-stage.ts): preview, trial or live. Kept so a
-- site that can't reach publiSH, even right after it starts, stays in the stage it was in. 0068 is taken by
-- the /join intake (branch join-intake). Unused on sites that don't take their stage from publiSH.
CREATE TABLE IF NOT EXISTS site_stage (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  stage TEXT NOT NULL CHECK (stage IN ('preview', 'trial', 'live')),
  changed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
