// The daily cleanup for publiSH's invite-only intake (lib/join.ts). No imports: custom-worker.js bundles it
// outside Next.js, like lib/retention.ts.

/** A request (declined, built or never answered) is deleted this many days after it was made. */
export const REQUEST_KEEP_DAYS = 90;

/** "YYYY-MM-DD HH:MM:SS" in UTC: the shape datetime('now') makes, so strings compare in time order. */
export const sqlTime = (d: Date) => d.toISOString().slice(0, 19).replace('T', ' ');

/** Requests and invites 90 days after they were made, whatever their status. */
export async function purgeJoinData(db: D1Database, now = new Date()): Promise<{ requests: number; invites: number }> {
  const cutoff = sqlTime(new Date(now.getTime() - REQUEST_KEEP_DAYS * 86_400_000));
  const req = await db.prepare('DELETE FROM site_requests WHERE created_at < ?').bind(cutoff).run();
  const inv = await db.prepare('DELETE FROM site_invites WHERE created_at < ?').bind(cutoff).run();
  return { requests: req.meta?.changes ?? 0, invites: inv.meta?.changes ?? 0 };
}
