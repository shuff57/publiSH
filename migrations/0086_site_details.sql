-- Policy picker slice 3b (docs/policy-picker-design.md): a site owner edits the business details the policy
-- pages and every email footer print (Admin → Policies → Your details), instead of asking Left Hand Dev to change
-- lib/sites.ts. One row. Every column is nullable: null means "use the value in lib/sites.ts", so a site that has
-- never edited anything reads exactly what it read before. Lifting or setting a policy lock hides the row's
-- values (lib/site-details.ts) but never deletes them.
CREATE TABLE IF NOT EXISTS site_details (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  business_name TEXT,
  support_email TEXT,
  mailing_address TEXT,
  damage_report_days INTEGER CHECK (damage_report_days IS NULL OR (damage_report_days BETWEEN 1 AND 60)),
  pickup_hold_days INTEGER CHECK (pickup_hold_days IS NULL OR (pickup_hold_days BETWEEN 1 AND 60)),
  in_stock_ship_days INTEGER CHECK (in_stock_ship_days IS NULL OR (in_stock_ship_days BETWEEN 1 AND 60)),
  updated_at TEXT NOT NULL
);
