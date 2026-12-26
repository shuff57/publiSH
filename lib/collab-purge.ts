// The daily cleanup for the makers' collab board (lib/collab.ts). Relative imports of import-free files only:
// custom-worker.js bundles it outside Next.js, like lib/join-purge.ts and lib/card-purge.ts.
import { listObjects } from './card-purge';

/**
 * How long things are kept, in days (the privacy page says the same): a closed post after it closed; a reply's log
 * row, and the email log's record of the reply email, after the reply; a maker's posts once the maker has been off
 * the directory (pending or hidden) this long in a row.
 */
export const COLLAB_KEEP_DAYS = 90;

/** A photo under collab/ that no post points to is deleted once it is this old (a post being made right now keeps its own). */
export const COLLAB_ORPHAN_PHOTO_MS = 24 * 60 * 60 * 1000;

export interface CollabPurge {
  /** Closed posts deleted 90 days after they closed. */
  posts: number;
  /** Posts deleted because their maker has been off the directory for 90 days. */
  unlisted: number;
  /** Reply log rows deleted. */
  replies: number;
  /** Photos under collab/ that no post points to, deleted. */
  photos: number;
}

const keys = (rows: { photo_key: string | null }[] | undefined) => (rows ?? []).map((r) => r.photo_key).filter((k): k is string => typeof k === 'string' && k !== '');

/** One cleanup step: a failure is logged by the step's name only (no rows, no addresses) and the next step still runs. */
async function step<T>(name: string, fallback: T, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch {
    console.error('[collab] cleanup step failed:', name);
    return fallback;
  }
}

/**
 * One run, in order:
 * 1. Closed posts 90 days after they closed, with their photos, reports and reply log.
 * 2. Makers off the directory: noted with the day this run first saw them so (collab_unlisted), dropped once listed
 *    again (and at once by every write that lists a maker, lib/market.ts); once one has been off for 90 days in a row,
 *    their posts go, with their photos. Until then the posts stay hidden, as they always are while their maker isn't
 *    listed (lib/collab.ts VISIBLE).
 * 3. Reply log rows 90 days old, and the email log's record of reply emails 90 days old.
 * 4. Photos under collab/ that no post points to (a post deleted while R2 was down, a post that failed after its photo
 *    went up, a card deleted mid-way), once they are a day old.
 * Each step runs on its own: one that fails (a missing table, R2 down) is logged by name and counts nothing, and the
 * steps after it still run, so one bad step never stops the cleanup for good.
 * Without the photo bucket the rows still go; a photo left behind is only ever served through the board's own gated
 * route, which reads the post first, so it can no longer be seen, and a later run with the bucket sweeps it.
 */
export async function purgeCollab(db: D1Database, bucket: R2Bucket | null | undefined, now = new Date()): Promise<CollabPurge> {
  const at = now.toISOString();
  const cutoff = new Date(now.getTime() - COLLAB_KEEP_DAYS * 86_400_000).toISOString();
  type Photos = { photo_key: string | null }[];

  const closed = await step('closed posts', [] as Photos, async () =>
    (
      await db
        .prepare(`DELETE FROM collab_posts WHERE status = 'closed' AND closed_at IS NOT NULL AND closed_at < ? RETURNING photo_key`)
        .bind(cutoff)
        .all<{ photo_key: string | null }>()
    ).results ?? []
  );

  // One step: if the note-and-clear fails, nothing is deleted on what collab_unlisted said before it.
  const gone = await step('unlisted makers', [] as Photos, async () => {
    await db.batch([
      db.prepare(`INSERT OR IGNORE INTO collab_unlisted (maker_id, since) SELECT id, ? FROM makers WHERE status != 'listed'`).bind(at),
      db.prepare(`DELETE FROM collab_unlisted WHERE maker_id IN (SELECT id FROM makers WHERE status = 'listed')`),
    ]);
    return (
      (
        await db
          .prepare(`DELETE FROM collab_posts WHERE maker_id IN (SELECT maker_id FROM collab_unlisted WHERE since < ?) RETURNING photo_key`)
          .bind(cutoff)
          .all<{ photo_key: string | null }>()
      ).results ?? []
    );
  });

  const photos = [...keys(closed), ...keys(gone)];
  if (bucket && photos.length) await step('photos of deleted posts', undefined, () => bucket.delete(photos));

  const replies = await step('reply log', 0, async () => (await db.prepare('DELETE FROM collab_replies WHERE created_at < ?').bind(cutoff).run()).meta?.changes ?? 0);
  await step('reply email log', undefined, async () => {
    await db.prepare(`DELETE FROM email_log WHERE kind = 'collab_reply' AND created_at < datetime(?)`).bind(cutoff).run();
  });

  const swept = !bucket
    ? 0
    : await step('unused photos', 0, async () => {
        const { results } = await db.prepare('SELECT photo_key FROM collab_posts WHERE photo_key IS NOT NULL').all<{ photo_key: string | null }>();
        const used = new Set(keys(results));
        // An object with no upload time counts as new, so it is never deleted by mistake.
        const orphans = (await listObjects(bucket, 'collab/'))
          .filter((o) => !used.has(o.key) && o.uploaded !== null && now.getTime() - o.uploaded >= COLLAB_ORPHAN_PHOTO_MS)
          .map((o) => o.key);
        for (let i = 0; i < orphans.length; i += 1000) await bucket.delete(orphans.slice(i, i + 1000));
        return orphans.length;
      });
  return { posts: closed.length, unlisted: gone.length, replies, photos: swept };
}
