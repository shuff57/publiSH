-- A client site's own domain, kept beside its stage (lib/site-stage.ts, lib/site-domain.ts): the domain publiSH's board
-- last said is in use, or NULL. Kept so a site that can't reach publiSH keeps answering at its domain instead of falling
-- back to its lefthanddev address. 0080 is publiSH's own site_domains table.
ALTER TABLE site_stage ADD COLUMN domain TEXT;
