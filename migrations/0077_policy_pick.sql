-- The ready-made policy picker (docs/policy-picker-design.md, lib/privacy-policy.ts). A site owner can
-- pick the wording pack (shops, food, services, events) in Admin → Policies instead of leaving it to the
-- Home template.
--   pinned        1 once someone picked: a later Home template publish no longer switches the wording.
--                 0 (the default, and every row from before this) follows the Home template as before.
--   template_kind the kind of the last published Home template, kept up to date even while pinned, so
--                 "Follow my template" can switch back to it. Null until a template is published.
ALTER TABLE site_policy ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1));
ALTER TABLE site_policy ADD COLUMN template_kind TEXT CHECK (template_kind IS NULL OR template_kind IN ('shops', 'food', 'services', 'events'));
