-- The platform owner (a member of the Rauthy group `publish-owner`) opens every hosted site's admin through
-- publiSH's one login page without an admin_users row on any site. Their one-time pass has admin_id = 0
-- (no admin row ever has id 0) and carries the owner's email here, so the session names who signed in.
-- Ordinary passes leave this empty. Additive and nullable: code that does not know it keeps working.
ALTER TABLE login_handoffs ADD COLUMN owner_email TEXT;
