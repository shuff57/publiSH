import { siteStatement } from './site-key-db';
import type { Db } from './trials';

export async function withDomainLock<T>(db: Db, site: string, work: () => Promise<T>): Promise<T | null> {
  const lease = crypto.randomUUID();
  const now = Date.now();
  const result = await siteStatement(db, `INSERT INTO shop_domain_locks (site, lease, expires_at) VALUES (?site, ?, ?)
    ON CONFLICT(site) DO UPDATE SET lease = excluded.lease, expires_at = excluded.expires_at
    WHERE shop_domain_locks.expires_at < ?`, site, lease, now + 180_000, now).run() as { meta?: { changes?: number } };
  if (!result.meta?.changes) return null;
  try {
    return await work();
  } finally {
    await siteStatement(db, 'DELETE FROM shop_domain_locks WHERE site = ?site AND lease = ?', site, lease).run();
  }
}
