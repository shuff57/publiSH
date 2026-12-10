-- A product's two choices can be named by the owner ("Scent", "Wick", "Flavour"); '' keeps the
-- defaults "Finish" and "Size" (lib/catalog-types.ts optionName). A finish may also add to the price
-- and may have no colour swatch; both live in the finishes JSON, so they need no column.
ALTER TABLE products ADD COLUMN option1_name TEXT NOT NULL DEFAULT '';
ALTER TABLE products ADD COLUMN option2_name TEXT NOT NULL DEFAULT '';
