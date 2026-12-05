-- Normalise customers.email to lower(trim(email)) and index lower(email).
--
-- WHY: checkout and group-join used to store emails exactly as typed, while
-- login and password reset match the lowercased email exactly. Mixed-case rows
-- were therefore unreachable by login/reset. Code now normalises on write and
-- looks customers up by lower(email); this index keeps that lookup fast.
--
-- BEFORE APPLYING: take a D1 backup first (`npm run db:backup`, or
--   wrangler d1 export <db> --remote --output backup-YYYYMMDD.sql).
-- Apply this migration BEFORE deploying code that depends on the index
-- (the code works without it, only slower).
--
-- COLLISIONS: a row is only rewritten when no OTHER row normalises to the same
-- address (customers.email is UNIQUE). Rows that collide are left untouched
-- and need a MANUAL MERGE (re-point orders/customizations/group participants
-- etc. to the surviving id, then delete the duplicate). Find them with:
--   SELECT lower(trim(email)) AS e, group_concat(id) AS ids, count(*) AS n
--   FROM customers GROUP BY e HAVING n > 1;

UPDATE customers
SET email = lower(trim(email))
WHERE email <> lower(trim(email))
  AND NOT EXISTS (
    SELECT 1 FROM customers AS other
    WHERE other.id <> customers.id
      AND lower(trim(other.email)) = lower(trim(customers.email))
  );

CREATE INDEX IF NOT EXISTS idx_customers_email_lower ON customers(lower(email));
