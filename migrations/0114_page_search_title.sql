-- A page's own search title (Page settings → Search title): the whole <title> and share title instead of
-- "Page | Site". Empty or NULL keeps the usual one. lib/builder/store.ts getSearchTitle / setSearchTitle.
ALTER TABLE site_pages ADD COLUMN search_title TEXT;
