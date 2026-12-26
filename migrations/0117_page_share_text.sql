-- A page's own share text (Page settings → Share title, Share text): the title and words a link preview shows (og:title,
-- og:description) instead of the search title and search description. Empty or NULL keeps those.
-- lib/builder/store.ts getShareText / setShareText.
ALTER TABLE site_pages ADD COLUMN share_title TEXT;
ALTER TABLE site_pages ADD COLUMN share_description TEXT;
