-- SEO tracking's rankings domain (owner decision 2026-12-13): a board-only override for the domain a site's Google
-- rankings are checked for, for a site whose own address only forwards somewhere else (its own address answers with a
-- redirect to the domain it is really served at). Used ONLY by SEO tracking's domain
-- (lib/seo-targets.ts seoDomain: the job's targets list, and the results route's domain check); never by custom domains,
-- Search Console, sitemaps, canonicals or the reports' site address. Set on the board's Marketing tab, and accepted only
-- when the site's own address redirects there, or it is the site's own domain in use. '' for none.
ALTER TABLE marketing_clients ADD COLUMN seo_domain TEXT NOT NULL DEFAULT '';
