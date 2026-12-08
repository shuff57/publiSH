-- Which privacy policy wording this site uses (lib/privacy-kinds.ts, lib/privacy-policy.ts). Set when
-- the Home page is published from a template of another kind of business; until then the site uses
-- its lib/sites.ts businessKind. changed_at is when it switched: the policy shows that date if it is
-- later than its words' own date. One row.
CREATE TABLE site_policy (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  kind TEXT NOT NULL CHECK (kind IN ('shops', 'food', 'services', 'events')),
  changed_at TEXT NOT NULL
);
