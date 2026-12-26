-- Email newsletters follow-ups (#156). Runs on EVERY database (publiSH's and each site's): part 1 is used on publiSH's
-- own board, part 2 by each site's campaign run.

-- 1. The owner board's minutes log (lib/marketing.ts PART_IDS / SETUP_PARTS) gains two setup parts with a flat price:
--    'newsletters' (the Email newsletters add-on, on sale since 2026-12-13) and 'seo' (SEO tracking). Prices stay in
--    lib/hosting-plans.ts only.
--    SQLite can't change a CHECK, so marketing_minutes (0085) is rebuilt: every column copied BY NAME, ids kept, its
--    AUTOINCREMENT counter carried over (so an id deleted before this is never handed out again), then swapped in and
--    its index made again. Nothing references this table (no foreign keys, triggers or views either way).
CREATE TABLE marketing_minutes_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  site_key TEXT NOT NULL,
  day TEXT NOT NULL,
  part TEXT NOT NULL CHECK (part IN ('site', 'shop', 'google', 'hashtag', 'mail', 'newsletters', 'seo', 'help')),
  minutes INTEGER NOT NULL CHECK (minutes > 0),
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO marketing_minutes_new (id, site_key, day, part, minutes, note, created_at)
  SELECT id, site_key, day, part, minutes, note, created_at FROM marketing_minutes;
-- The counter, BEFORE the old table is dropped (dropping it deletes its counter row). The copy above made a row for the
-- new table only if any row was copied, so: make one if missing, then raise it to the old one's.
INSERT INTO sqlite_sequence (name, seq)
  SELECT 'marketing_minutes_new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'marketing_minutes_new');
UPDATE sqlite_sequence
   SET seq = MAX(seq, COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'marketing_minutes'), 0))
 WHERE name = 'marketing_minutes_new';
DROP TABLE marketing_minutes;
ALTER TABLE marketing_minutes_new RENAME TO marketing_minutes;
CREATE INDEX IF NOT EXISTS marketing_minutes_site ON marketing_minutes (site_key, day);

-- 2. A campaign stalled partway through (lib/campaign-run.ts, owner 2026-12-13 "drop only if client paused"):
--    - email_send_state (one row): since when the CLIENT keeps sending off (the board's answer says the site isn't open,
--      or the Email newsletters add-on is off), recorded the first time such an answer is seen and cleared by the first
--      answer without it; and when a full run last could send (unlocked, with a share above 0), tracked from the first
--      run after this migration (tracked_since). Recorded, never inferred from sends (rows are deleted on leaving).
--    - email_campaigns.held_at: a started campaign that couldn't send for 48 hours for any OTHER reason (publiSH not
--      answering, no share of the budget, the records not green) waits here, its unsent rows still queued, until the
--      client chooses on Admin → Email: send the rest, or drop them. released_at: when they chose to send the rest, so
--      it isn't held again for another 48 hours. held_choice / held_choice_at / held_choice_by: that choice, logged.
CREATE TABLE IF NOT EXISTS email_send_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  client_lock_since TEXT,
  last_open_at TEXT,
  tracked_since TEXT
);
ALTER TABLE email_campaigns ADD COLUMN held_at TEXT;
ALTER TABLE email_campaigns ADD COLUMN released_at TEXT;
ALTER TABLE email_campaigns ADD COLUMN held_choice TEXT CHECK (held_choice IN ('send', 'drop'));
ALTER TABLE email_campaigns ADD COLUMN held_choice_at TEXT;
ALTER TABLE email_campaigns ADD COLUMN held_choice_by TEXT;
