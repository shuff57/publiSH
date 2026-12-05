-- Review safety: customers can report a review or a reply, and an admin can hide either one.
-- Hidden rows stay in the table (so the author cannot just repost over the unique key and the
-- decision is reversible) but lib/reviews.ts no longer returns them to shoppers.
ALTER TABLE product_reviews ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;
ALTER TABLE review_replies ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;

-- reply_id NULL means the report is about the review itself.
CREATE TABLE IF NOT EXISTS review_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  review_id INTEGER NOT NULL REFERENCES product_reviews(id) ON DELETE CASCADE,
  reply_id INTEGER REFERENCES review_replies(id) ON DELETE CASCADE,
  reporter_customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
  reason TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  resolved_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_review_reports_review_id ON review_reports(review_id);
-- One report per person per target; repeat clicks are no-ops.
CREATE UNIQUE INDEX IF NOT EXISTS idx_review_reports_unique
  ON review_reports(review_id, COALESCE(reply_id, 0), reporter_customer_id);

-- Verified Purchase now requires a paid order, but only for reviews posted from now on. Existing
-- badges are deliberately left alone: the badge is fixed at posting time and never re-checked.
