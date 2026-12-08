-- A client's answers about their business, from the "Get started" questionnaire in a new site's
-- preview admin (lib/site-profile.ts). One row; data is JSON. submitted_at: when they pressed
-- "I'm done" (the platform owner is emailed then).
CREATE TABLE IF NOT EXISTS site_profile (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  submitted_at TEXT
);
