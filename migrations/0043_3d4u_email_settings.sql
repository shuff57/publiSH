-- 3D4U email: where the maker's copies go, and the private pickup details that are only
-- emailed to a buyer once their pickup order is marked ready.

-- New-order alerts go here (and replies to buyer emails). NULL falls back to ADMIN_NOTIFY_EMAIL.
ALTER TABLE shop_settings ADD COLUMN maker_email TEXT;
-- Address, hours or instructions for pickup. Never shown on the site.
ALTER TABLE shop_settings ADD COLUMN pickup_details TEXT NOT NULL DEFAULT '';
