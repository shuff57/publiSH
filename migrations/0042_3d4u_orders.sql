-- 3D4U checkout: how an order is delivered, what shipping cost, and the exact
-- personalization text per line.
--
-- order_items.size (from example) now holds the readable options summary for a line, e.g.
-- 'Garnet, Large (11 cm), "Avery"'. Emails, the admin order page and the order status page
-- already print it next to the product name, so they need no change.

ALTER TABLE orders ADD COLUMN fulfillment TEXT NOT NULL DEFAULT 'ship'
  CHECK (fulfillment IN ('ship', 'pickup'));
-- Included in total_amount. 0 for pickup and for free shipping.
ALTER TABLE orders ADD COLUMN shipping_amount REAL NOT NULL DEFAULT 0;

-- What the buyer typed, exactly, so the maker can print it without parsing the summary.
ALTER TABLE order_items ADD COLUMN personalization TEXT;
