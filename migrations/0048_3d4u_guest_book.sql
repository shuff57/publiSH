-- 3D4U: the Guest Book (reviews and testimonials), sales counts, and the problem-first copy refresh.
--
-- One Guest Book entry per delivered order: overall stars for the experience, a comment, the name
-- shown ("Avery R."), and whether it may be quoted. Each piece in the order can get its own stars and
-- comment (piece_ratings). Entries are published at once; the maker can reply, or hide the words of
-- one that breaks the content rules (the stars still count, so low ratings are never suppressed).
-- The example review tables (0020, 0031) stay as they are and are not used by 3D4U.
CREATE TABLE guest_book (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL UNIQUE REFERENCES orders(id),
  customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment TEXT NOT NULL DEFAULT '',
  display_name TEXT NOT NULL,
  -- The buyer ticked "You may quote me": only these can be featured as testimonials.
  quote_ok INTEGER NOT NULL DEFAULT 0,
  hidden INTEGER NOT NULL DEFAULT 0,
  hidden_reason TEXT,
  maker_reply TEXT,
  maker_reply_at DATETIME,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME
);
CREATE INDEX guest_book_created ON guest_book (created_at);

CREATE TABLE piece_ratings (
  entry_id INTEGER NOT NULL REFERENCES guest_book(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (entry_id, product_id)
);
CREATE INDEX piece_ratings_product ON piece_ratings (product_id);

-- The private review link (/review/<token>) and when the one review email went out.
ALTER TABLE orders ADD COLUMN review_token TEXT;
ALTER TABLE orders ADD COLUMN review_requested_at DATETIME;
CREATE UNIQUE INDEX orders_review_token ON orders (review_token) WHERE review_token IS NOT NULL;

-- "23 sold" and the shop's order count only show once they reach this number.
ALTER TABLE shop_settings ADD COLUMN sales_count_min INTEGER NOT NULL DEFAULT 10;

-- Copy refresh (problem-first, "bespoke" instead of "custom prints"): only where still the seeded text.
UPDATE maker_page SET intro = 'A one-person studio with a small menu of pieces each season, and a few bespoke pieces and repairs alongside it.'
  WHERE intro = 'A one-person studio that prints a small menu of pieces each season, and takes on a few custom prints alongside it.';
UPDATE shop_settings SET offline_message = 'Opening soon. In the meantime, you can ask about a bespoke piece or a repair.'
  WHERE offline_message = 'Opening soon. In the meantime, you can ask for a custom print.';
