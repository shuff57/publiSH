-- Track when a customer's password was last changed, so JWTs issued
-- before that timestamp can be invalidated (stolen session does not
-- survive a password reset).
--
-- NULL = never changed / never had a password (e.g. Google-only). In
-- that case no validation runs; existing JWTs keep working.

ALTER TABLE customers ADD COLUMN password_changed_at TEXT;
