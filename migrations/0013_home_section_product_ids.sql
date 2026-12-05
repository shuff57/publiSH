-- Allow Current Drop (and any future section) to curate which products it shows.
-- NULL = auto (all non-archived products in catalog position order).
-- Non-null JSON array of product IDs = explicit selection in display order.

ALTER TABLE home_sections ADD COLUMN product_ids TEXT;
