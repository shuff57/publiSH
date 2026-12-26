-- The makers' collab board (lib/collab.ts, publish.lefthanddev.com/makers/collab): approved makers post ideas for
-- pieces they'd like to make together, and other approved makers answer by email (lib/collab-relay.ts). Only
-- publiSH's own Worker uses these tables; every site runs every migration (the same arrangement as 0089_makers).
--
-- collab_posts: one idea. crafts is a comma list of craft slugs (lib/market-crafts.ts). photo_key is the post's one
--   photo in the makers' R2 bucket, or NULL. status open/closed is the poster's; closed_at is when they closed it
--   (the daily cleanup deletes a post 90 days after that). reported_at: a maker reported it, so it is hidden from
--   everyone but its poster until the owner restores it (reported_at back to NULL) or deletes it.
-- collab_reports: who reported which post. One per maker per post, kept after a restore so the same maker can't
--   hide it again.
-- collab_replies: who answered which post, and when. Never the message: that goes by email and is not kept here.
--   Counts the reply limits; the daily cleanup deletes rows after 90 days.
-- collab_blocks: makers the owner has blocked from the board. Their posts are hidden and they can't post, reply or
--   report. Their directory listing (makers.status) is left as it is.
CREATE TABLE IF NOT EXISTS collab_posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  maker_id INTEGER NOT NULL REFERENCES makers(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  crafts TEXT NOT NULL DEFAULT '',
  photo_key TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  closed_at TEXT,
  reported_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_collab_posts_maker ON collab_posts(maker_id, created_at);
CREATE INDEX IF NOT EXISTS idx_collab_posts_status ON collab_posts(status, created_at);

CREATE TABLE IF NOT EXISTS collab_reports (
  post_id INTEGER NOT NULL REFERENCES collab_posts(id) ON DELETE CASCADE,
  maker_id INTEGER NOT NULL REFERENCES makers(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (post_id, maker_id)
);

CREATE TABLE IF NOT EXISTS collab_replies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id INTEGER NOT NULL REFERENCES collab_posts(id) ON DELETE CASCADE,
  maker_id INTEGER NOT NULL REFERENCES makers(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_collab_replies_maker ON collab_replies(maker_id, created_at);
CREATE INDEX IF NOT EXISTS idx_collab_replies_post ON collab_replies(post_id, created_at);

CREATE TABLE IF NOT EXISTS collab_blocks (
  maker_id INTEGER PRIMARY KEY REFERENCES makers(id) ON DELETE CASCADE,
  blocked_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- collab_unlisted: makers who are not listed on the directory (pending or hidden), and since when, as the daily
--   cleanup (lib/collab-purge.ts) first saw them so. A maker listed again drops out. Once a maker has been off the
--   directory for 90 days in a row, their posts and photos are deleted. Nothing about posts shows meanwhile.
CREATE TABLE IF NOT EXISTS collab_unlisted (
  maker_id INTEGER PRIMARY KEY REFERENCES makers(id) ON DELETE CASCADE,
  since TEXT NOT NULL
);

-- Hosted shops' owners sign in to the board with the free card's emailed link (lib/market-cards.ts
-- requestSignInLink), at the ledger address (hosted_sites.editor_email). maker_id is the hosted shop's maker row that
-- link and its session are for: board only, never a card. NULL for a card maker's link and session, as before.
-- Needs 0093 (card_logins, card_sessions) first.
ALTER TABLE card_logins ADD COLUMN maker_id INTEGER;
ALTER TABLE card_sessions ADD COLUMN maker_id INTEGER;
