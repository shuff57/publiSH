-- Evidence that the person ticked the "I own or have permission to use all artwork" box.
-- POST /api/group requires rightsConfirmed: true and stores the time in group_orders (UTC ISO 8601).
-- POST /api/customize/quote-request requires it when the request carries artwork (customizationId or
-- mockupUrl) and stores the time in quote_requests; NULL there also covers requests with no artwork.
-- Groups created before this migration have NULL: the server never recorded the confirmation, so the
-- join page says there is no record instead of claiming the organizer confirmed.
-- Apply to remote D1 BEFORE deploying the code that writes it: both routes INSERT these columns, so
-- without it every group creation and every quote request fails with a 500. After deploying,
-- GET /api/health/group-rights must be 200 (README "Database migrations", docs/RUNBOOK.md section 12).
ALTER TABLE group_orders ADD COLUMN rights_confirmed_at TEXT;
ALTER TABLE quote_requests ADD COLUMN rights_confirmed_at TEXT;
