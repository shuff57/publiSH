-- Photo reviews (social tools 3, owner 2026-12-12): a buyer may add one photo to each piece's review in the Guest Book
-- (0048). It shows only after the shop approves it; a declined or removed photo is deleted at once (row and file).
--
-- Kept apart from piece_ratings, which the review form rewrites on every save. No foreign key: when a review goes (an
-- account deletion, or anything else), the row stays behind so the daily sweep (lib/review-photo-purge.ts) can still
-- find the file and delete it with the row. The file is in the site's own bucket under reviews/, never products/, so
-- the public image route (app/api/images) can't serve it; only app/api/review-photos/[id] does, after approval.
CREATE TABLE review_photos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entry_id INTEGER NOT NULL,
  product_id INTEGER NOT NULL,
  r2_key TEXT NOT NULL UNIQUE,
  -- From the file's own first bytes (lib/etsy-import.ts sniffImage), never from the upload's label.
  content_type TEXT NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved')),
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  decided_at DATETIME,
  UNIQUE (entry_id, product_id)
);
CREATE INDEX review_photos_status ON review_photos (status);
