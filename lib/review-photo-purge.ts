// The daily tidy of review photos (custom-worker.js scheduled(); lib/review-photos.ts). Whatever took a review away (an
// account deletion, an order's data request, a database edit), its photos go the next day at the latest:
//   1. a row whose review is gone, or whose piece is no longer rated on it, is deleted with its file;
//   2. a file under reviews/ that no row names (an upload that stopped part-way, a delete that failed) is deleted once
//      it is more than an hour old, so an upload in progress is never caught.
// Step 2 deletes any file under reviews/ that no row names. That is safe only because each site's Worker has its own
// IMAGES bucket, so every file there belongs to this site's database; __tests__/review-photos.test.ts fails if two
// Workers in wrangler.toml ever share one.
// Imports nothing but the R2 lister, so the Worker file can use it.
import { listObjects } from './card-purge';

const PREFIX = 'reviews/';
const SETTLE_MS = 60 * 60 * 1000;

export async function purgeReviewPhotos(db: D1Database, bucket: R2Bucket | null | undefined, now = Date.now()): Promise<{ rows: number; files: number }> {
  let orphans: { r2_key: string }[] = [];
  try {
    orphans =
      (
        await db
          .prepare(
            `DELETE FROM review_photos WHERE NOT EXISTS (SELECT 1 FROM guest_book g WHERE g.id = review_photos.entry_id)
                OR NOT EXISTS (SELECT 1 FROM piece_ratings pr WHERE pr.entry_id = review_photos.entry_id AND pr.product_id = review_photos.product_id)
              RETURNING r2_key`
          )
          .all<{ r2_key: string }>()
      ).results ?? [];
  } catch {
    return { rows: 0, files: 0 }; // a site without migration 0110 or the Guest Book
  }
  if (!bucket) return { rows: orphans.length, files: 0 };
  const gone = new Set(orphans.map((r) => r.r2_key));
  const { results: kept } = await db.prepare('SELECT r2_key FROM review_photos').all<{ r2_key: string }>();
  const named = new Set((kept ?? []).map((r) => r.r2_key));
  const drop: string[] = [];
  for (const o of await listObjects(bucket, PREFIX)) {
    if (named.has(o.key)) continue;
    // A file whose row this run deleted goes now; any other only once it has settled. No upload time: treated as new.
    if (gone.has(o.key) || (o.uploaded !== null && now - o.uploaded > SETTLE_MS)) drop.push(o.key);
  }
  for (let i = 0; i < drop.length; i += 1000) await bucket.delete(drop.slice(i, i + 1000));
  return { rows: orphans.length, files: drop.length };
}
