-- Import from Etsy (lib/etsy-hosted.ts, Admin → Pieces → Import from Etsy). Each imported piece remembers which
-- listing it came from, so importing the same file again adds nothing twice. NULL for every piece made by hand.
-- Every site runs it; only shops use it.
--   import_key: what a re-import matches on first, the listing's SKU, else its full title (lib/etsy-import.ts
--     importKey). It becomes the SKU once the listing has one.
--   import_title_key: the listing's full title as a key, always, so a listing still matches after the seller adds
--     a SKU between exports, or takes one away.
--   import_photos: the Etsy photo addresses already copied for it (a JSON list), so a run that copied only some of
--     them copies the rest next time, and a photo the owner removed is never brought back.
ALTER TABLE products ADD COLUMN import_key TEXT;
ALTER TABLE products ADD COLUMN import_title_key TEXT;
ALTER TABLE products ADD COLUMN import_photos TEXT;
CREATE INDEX IF NOT EXISTS idx_products_import_key ON products(import_key);
CREATE INDEX IF NOT EXISTS idx_products_import_title_key ON products(import_title_key);
