-- 3D4U: the Go Live switch (Admin → Settings). While the shop is offline, shop pages redirect to
-- /offline (custom-worker.js, lib/shop-gate.ts) and checkout refuses orders; admins see everything.
-- Starts offline everywhere; staging is switched live by hand after this migration (RUNBOOK 11).
ALTER TABLE shop_settings ADD COLUMN live INTEGER NOT NULL DEFAULT 0;
-- Shown on /offline. The maker edits it ("Opening soon", "Back January 5").
ALTER TABLE shop_settings ADD COLUMN offline_message TEXT NOT NULL DEFAULT 'Opening soon. In the meantime, you can ask for a custom print.';
ALTER TABLE shop_settings ADD COLUMN live_changed_at DATETIME;
