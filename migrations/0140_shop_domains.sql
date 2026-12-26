-- Shop admin domain setup and signed request state. Only publish-demo writes these.
CREATE TABLE shop_domain_setup (
  site TEXT PRIMARY KEY,
  hostname TEXT NOT NULL,
  proof TEXT NOT NULL,
  bare_hostname TEXT,
  dns_json TEXT,
  checked_at INTEGER NOT NULL DEFAULT 0,
  notify_on_connect INTEGER NOT NULL DEFAULT 0 CHECK (notify_on_connect IN (0, 1))
);

-- Keep the notification limit after a setup is removed.
CREATE TABLE shop_domain_notices (
  site TEXT PRIMARY KEY,
  sent_at INTEGER NOT NULL
);

-- NULL preserves the owner-board policy. A new shop connection uses zero until
-- a public HTTPS request reaches this shop's Worker and proves the route works.
ALTER TABLE site_domains ADD COLUMN shop_route_ready INTEGER CHECK (shop_route_ready IN (0, 1));
ALTER TABLE site_domains ADD COLUMN withdrawn_at TEXT;

CREATE TRIGGER site_domains_wait_for_public_route
BEFORE UPDATE OF in_use_at ON site_domains
WHEN (NEW.shop_route_ready = 0 OR NEW.withdrawn_at IS NOT NULL) AND NEW.in_use_at IS NOT NULL
BEGIN
  SELECT RAISE(IGNORE);
END;

-- Cancel the setup atomically with hostname deletion, before external cleanup can fail.
CREATE TRIGGER site_domains_cancel_withdrawn_setup
AFTER DELETE ON site_domains
WHEN OLD.withdrawn_at IS NOT NULL
BEGIN
  DELETE FROM shop_domain_setup WHERE site = OLD.site AND hostname = OLD.hostname;
END;
CREATE TRIGGER site_domains_reset_public_route
AFTER UPDATE OF status ON site_domains
WHEN NEW.shop_route_ready IS NOT NULL AND OLD.status = 'verified' AND NEW.status = 'pending'
BEGIN
  UPDATE site_domains SET shop_route_ready = 0, verified_at = NULL WHERE site = NEW.site;
END;

-- Keep evidence of an interrupted create after a shop cancels its request.
CREATE TABLE shop_domain_create_attempts (
  site TEXT NOT NULL,
  hostname TEXT NOT NULL,
  attempted_at TEXT NOT NULL,
  PRIMARY KEY (site, hostname)
);

CREATE TABLE shop_domain_requests (
  nonce TEXT PRIMARY KEY,
  site TEXT NOT NULL,
  seen_at INTEGER NOT NULL
);
CREATE INDEX shop_domain_requests_seen ON shop_domain_requests(seen_at);
CREATE INDEX shop_domain_requests_site_seen ON shop_domain_requests(site, seen_at);

CREATE TABLE shop_domain_locks (
  site TEXT PRIMARY KEY,
  lease TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
