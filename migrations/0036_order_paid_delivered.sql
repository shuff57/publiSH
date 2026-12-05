-- paid_at: when payment succeeded (set by the Stripe webhook / dev-complete), so the "delay notice due"
-- flag counts from payment, not from the moment checkout started. delivered_at: set when the owner
-- marks an order delivered in /admin/orders, so the 7-day return window on /returns has a date to
-- count from. Both are plain columns; nothing else reads them automatically.
-- Apply to remote D1 BEFORE deploying the code that writes them (docs/RUNBOOK.md section 10).
ALTER TABLE orders ADD COLUMN paid_at TEXT;
ALTER TABLE orders ADD COLUMN delivered_at TEXT;
-- Orders paid before this migration: the order date is the best date we have.
UPDATE orders SET paid_at = created_at WHERE paid_at IS NULL AND status NOT IN ('pending_payment', 'cancelled');
UPDATE orders SET delivered_at = updated_at WHERE delivered_at IS NULL AND status = 'delivered';
