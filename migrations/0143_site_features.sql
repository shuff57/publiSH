-- Features a site owner switches on or off themselves (Admin → Settings), lib/site-features.ts. No row means "as the
-- site's config says" (lib/sites.ts or SITE_CONFIG), so a site nobody has touched behaves exactly as before.
CREATE TABLE IF NOT EXISTS site_features (
  name TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
  updated_at TEXT NOT NULL
);
