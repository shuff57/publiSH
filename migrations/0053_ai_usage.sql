-- Ask AI: how many AI credits this site used each month (lib/ai/credits.ts). One row per month
-- ('2026-12'); the plan's monthly allowance is lib/sites.ts aiCredits.
CREATE TABLE ai_usage (
  month TEXT PRIMARY KEY,
  used INTEGER NOT NULL DEFAULT 0,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
