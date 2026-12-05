-- Per-IP rate limiting for password reset requests. Without this, an
-- attacker can submit thousands of distinct email addresses to amplify
-- D1 + Resend cost (the per-email limit only catches repeats).
--
-- Same data Cloudflare logs already retain; storing it on the token row
-- keeps the rate-limit lookup co-located with the existing per-email one.

ALTER TABLE password_reset_tokens ADD COLUMN request_ip TEXT;
CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_ip_created
  ON password_reset_tokens(request_ip, created_at);
