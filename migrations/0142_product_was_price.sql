-- An optional higher "was" price, shown crossed out beside a product's price (lib/was-price.ts). Display only:
-- nothing is ever charged from it. NULL: none.
ALTER TABLE products ADD COLUMN was_price REAL;
