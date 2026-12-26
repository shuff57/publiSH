-- Client access to their own Google Search Console (SEO gaps item 4; owner go 2026-12-13), on top of 0108's site_search.
-- As 0667b160's lab settled it (2026-12-12): the TXT alone lets no one else in. The client gets access when our service
-- account adds their Google address to the verified domain's owners (Site Verification webResource owners); they then
-- add the Domain property in their own Search Console and it is verified at once. Clearing takes them out again. The
-- board reads Google's own list before every change and after any error (lib/search-console.ts setSearchOwner), and
-- our service account always stays an owner. publiSH's own board only.
--   resource_id       Google's id for the verified domain ("dns://example.com"), from webResource.insert
--   client_google     the client's Google address the owner typed, as now added to the owners ("" for none)
--   owner_at          when it was added (null while none is)
--   client_was_owner  1 when that address was already an owner before we added it: clearing it then leaves it there
--   owner_unsure      an address of ours whose state at Google couldn't be confirmed (an owners PUT failed and the GET
--                     after it failed too). It counts as ours wherever Google lists it; the next owners action (Check
--                     again, Clear, or a new address) reads Google's list and settles it. '' when nothing is unsure.
ALTER TABLE site_search ADD COLUMN resource_id TEXT NOT NULL DEFAULT '';
ALTER TABLE site_search ADD COLUMN client_google TEXT NOT NULL DEFAULT '';
ALTER TABLE site_search ADD COLUMN owner_at TEXT;
ALTER TABLE site_search ADD COLUMN client_was_owner INTEGER NOT NULL DEFAULT 0;
ALTER TABLE site_search ADD COLUMN owner_unsure TEXT NOT NULL DEFAULT '';
--   owner_version     goes up with every owners save; a save is kept only on the version its action read (a second
--                     line behind the lease)
ALTER TABLE site_search ADD COLUMN owner_version INTEGER NOT NULL DEFAULT 0;
--   owner_busy_until  the per-site owner lease: "<when it runs out>#<tag>" while one owners action runs (save, clear,
--                     check again, forget), so two never run at once; taken over only once it has run out (90 s)
ALTER TABLE site_search ADD COLUMN owner_busy_until TEXT;
--   owner_history     addresses our account added to this property's owners once Google had them (space-separated, the
--                     last 100): always ours, so one whose save was lost, or whose PUT landed late, is still taken off
ALTER TABLE site_search ADD COLUMN owner_history TEXT NOT NULL DEFAULT '';
--   owner_error       the last owners action's refusal, apart from the steps' `error` ('' for none)
ALTER TABLE site_search ADD COLUMN owner_error TEXT NOT NULL DEFAULT '';
--   owner_put_at      when our last owners PUT was sent; owner_read_at: when Google's list was last read and recorded. While
--                     history is set and the read is older than the PUT, the row holds its property (no move, no release)
ALTER TABLE site_search ADD COLUMN owner_put_at TEXT;
ALTER TABLE site_search ADD COLUMN owner_read_at TEXT;
--   owner_baseline    Google's owners of the property (JSON, lower case) as read just before our first client address was
--                     added (never an address an earlier Release left behind); on a lefthanddev.com address it is only our
--                     account. Clear takes off every owner that isn't us and isn't in it (a client can add owners of their own)
ALTER TABLE site_search ADD COLUMN owner_baseline TEXT;
--   owner_stuck       owners outside the baseline that Google wouldn't let us take off (it refused, or kept them; they may
--                     have verified on their own): shown on the card to remove by hand, never holding the property
ALTER TABLE site_search ADD COLUMN owner_stuck TEXT NOT NULL DEFAULT '';

-- "Release anyway" (the owner's way out when Google can't be asked for us at all): what was left behind at Google when a
-- site's Search Console row was dropped without a Clear, kept for the owner's records for two years (lib/search-console.ts
-- purgeSearchReleased). publiSH's own board only.
CREATE TABLE site_search_released (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  site TEXT NOT NULL,
  property TEXT NOT NULL,
  left_behind TEXT NOT NULL DEFAULT '',
  -- 1 when Google's owners were read for it (left_behind then names every owner outside the baseline); 0 for a release
  -- without that read: then nobody but our account counts as "before" for the next site on the property
  owners_read INTEGER NOT NULL DEFAULT 0,
  released_at TEXT NOT NULL
);
