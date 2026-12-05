-- Page builder, phase 5.
-- Every page (built in or the owner's own) can have a share image, the picture shown when a link to
-- it is posted in a message or on social media; empty = the page's first photo. The description
-- column (0050) is now used by built-in pages too.
ALTER TABLE site_pages ADD COLUMN share_image TEXT NOT NULL DEFAULT '';

-- Scheduled publish: a checked copy of the page (JSON PageDoc) that becomes what visitors see at
-- scheduled_at (ISO 8601, UTC). It is published the first time the page is read after that moment
-- (lib/builder/store.ts), so no timer is needed. NULL = nothing scheduled.
ALTER TABLE site_pages ADD COLUMN scheduled TEXT;
ALTER TABLE site_pages ADD COLUMN scheduled_at TEXT;

-- Custom pages: which starting layout the page was made from ('blank', 'about', 'faq', 'event'), so
-- History's "original layout" is the one the owner picked. NULL (older pages) = 'blank'.
ALTER TABLE site_pages ADD COLUMN starter TEXT;
