-- publish-demo keeps short-lived authorization attempts and the DNS cleanup list.
CREATE TABLE shop_domain_cloudflare_oauth (
  site TEXT PRIMARY KEY,
  state TEXT NOT NULL UNIQUE,
  hostname TEXT NOT NULL,
  proof TEXT NOT NULL,
  browser_binding TEXT NOT NULL,
  return_origin TEXT NOT NULL,
  verifier TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  launch_ticket TEXT UNIQUE,
  callback_binding TEXT,
  code TEXT
);

ALTER TABLE shop_domain_setup ADD COLUMN cloudflare_dns_json TEXT;
-- When the Cloudflare sign-in last finished adding the records, so the page can say to wait for public DNS.
ALTER TABLE shop_domain_setup ADD COLUMN cloudflare_added_at INTEGER;

CREATE TABLE shop_domain_cloudflare_cleanup (
  site TEXT NOT NULL,
  proof TEXT NOT NULL,
  records_json TEXT NOT NULL,
  PRIMARY KEY (site, proof)
);

-- Removal can finish in the scheduled job or on the platform owner's board.
CREATE TRIGGER shop_domain_save_cloudflare_cleanup
BEFORE DELETE ON shop_domain_setup
WHEN OLD.cloudflare_dns_json IS NOT NULL
BEGIN
  INSERT INTO shop_domain_cloudflare_cleanup (site, proof, records_json)
    VALUES (OLD.site, OLD.proof, OLD.cloudflare_dns_json);
END;
