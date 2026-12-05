-- 3D4U: private listings for custom prints (Admin → Custom). A private listing is a piece with no
-- menu, a secret link token, a one-off stock of 1 and an optional expiry. Only someone with the link
-- (/p/<token>) can see it or check out with it; it never appears on the menu or in the admin piece list.
ALTER TABLE products ADD COLUMN private_token TEXT;
-- NULL = never expires. Checkout refuses an expired link.
ALTER TABLE products ADD COLUMN private_expires_at DATETIME;
-- Admin-only note: who the quote is for.
ALTER TABLE products ADD COLUMN private_for TEXT NOT NULL DEFAULT '';
CREATE UNIQUE INDEX products_private_token ON products (private_token) WHERE private_token IS NOT NULL;
