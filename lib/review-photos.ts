// Photo reviews (social tools 3, owner 2026-12-12; migration 0110): a buyer adds one photo to a piece's review in the
// Guest Book (lib/guest-book.ts), from the same private link as the review. The owner chose:
//   - one photo per piece's review (a photo is never shown on a piece it isn't of);
//   - owner approval only: a photo shows once the shop approves it; declined or removed, it is deleted at once.
// Approving is about the review rules, never the stars: Admin → Reviews says so.
//
// Kept safe the same way as other uploads (lib/collab-photo.ts checkPhoto): at most 5 MB, read before nothing else, and
// really a JPEG, PNG or WebP by its first bytes (never SVG or anything else). Its hidden details (GPS, camera, time)
// are taken out (lib/strip-metadata.ts), then it is made smaller where the Images binding can (lib/photo-copy.ts). It
// lives in the site's own bucket under reviews/<entry>/<random>, a key only the server makes. The public image route
// (app/api/images) serves products/ only, so the one way to see it is app/api/review-photos/[id], which checks
// approval, sends the type it found in the bytes, nosniff and a sandbox.
//
// Relative imports only: lib/account-deletion.ts uses this, and the Worker's daily sweep is lib/review-photo-purge.ts.
import { recompress, EXT, type ImagesBinding } from './photo-copy';
import { stripMetadata } from './strip-metadata';
import type { PhotoType } from './etsy-import';

export const REVIEW_PHOTO_PREFIX = 'reviews/';
export type PhotoStatus = 'pending' | 'approved';
/** The one address a review photo is seen at. */
export const reviewPhotoUrl = (id: number) => `/api/review-photos/${id}`;

export interface EntryPhoto {
  id: number;
  productId: number;
  status: PhotoStatus;
}

type Row = Record<string, unknown>;

const keyFor = (entryId: number) => {
  const rand = Array.from(crypto.getRandomValues(new Uint8Array(12)), (x) => x.toString(16).padStart(2, '0')).join('');
  return `${REVIEW_PHOTO_PREFIX}${entryId}/${rand}`;
};

/** Deletes a file; a failure is logged, never thrown (the row is gone, so nothing can show it; the sweep retries). */
async function dropFile(bucket: R2Bucket | null | undefined, key: string): Promise<void> {
  if (!bucket) return;
  await bucket.delete(key).catch((err) => console.error('[review-photos] delete failed', err instanceof Error ? err.name : 'error'));
}

/**
 * Keeps a checked photo for a piece's review, in place of any earlier one, waiting for approval again under a new id (a
 * new picture is never shown on an old approval, nor approved by a click meant for the old one). Its details are stripped first; a file that can't be read cleanly is refused.
 */
export async function keepReviewPhoto(
  db: D1Database,
  bucket: R2Bucket,
  p: { entryId: number; productId: number; bytes: Uint8Array; type: PhotoType },
  images?: ImagesBinding | null
): Promise<{ ok: true; id: number } | { ok: false; why: 'not_photo' }> {
  const clean = stripMetadata(p.bytes, p.type);
  if (!clean) return { ok: false, why: 'not_photo' };
  const out = await recompress(clean, p.type, images);
  const key = `${keyFor(p.entryId)}.${EXT[out.type]}`;
  await bucket.put(key, out.bytes, { httpMetadata: { contentType: out.type } });
  // A new photo is a new row with a new id (AUTOINCREMENT never reuses one): an Approve the owner pressed for the
  // picture they saw names the old id, so it can never approve one swapped in after they looked.
  const old = await db.prepare('SELECT r2_key FROM review_photos WHERE entry_id = ? AND product_id = ?').bind(p.entryId, p.productId).first<{ r2_key: string }>();
  const [, inserted] = await db.batch<{ id: number }>([
    db.prepare('DELETE FROM review_photos WHERE entry_id = ? AND product_id = ?').bind(p.entryId, p.productId),
    db.prepare(`INSERT INTO review_photos (entry_id, product_id, r2_key, content_type, status) VALUES (?, ?, ?, ?, 'pending') RETURNING id`).bind(p.entryId, p.productId, key, out.type),
  ]);
  const row = inserted?.results?.[0];
  if (old?.r2_key && old.r2_key !== key) await dropFile(bucket, old.r2_key);
  return { ok: true, id: row!.id };
}

/** Deletes one photo, row and file. Returns whether there was one. */
export async function dropReviewPhoto(db: D1Database, bucket: R2Bucket | null | undefined, id: number): Promise<boolean> {
  const row = await db.prepare('DELETE FROM review_photos WHERE id = ? RETURNING r2_key').bind(id).first<{ r2_key: string }>();
  if (!row) return false;
  await dropFile(bucket, row.r2_key);
  return true;
}

/** The buyer takes their own photo off a piece's review. */
export async function dropEntryPhoto(db: D1Database, bucket: R2Bucket | null | undefined, entryId: number, productId: number): Promise<boolean> {
  const row = await db.prepare('SELECT id FROM review_photos WHERE entry_id = ? AND product_id = ?').bind(entryId, productId).first<{ id: number }>();
  return row ? dropReviewPhoto(db, bucket, row.id) : false;
}

/** After the buyer saves their review: a piece they no longer rate loses its photo. */
export async function dropUnratedPhotos(db: D1Database, bucket: R2Bucket | null | undefined, entryId: number): Promise<number> {
  const { results } = await db
    .prepare(
      `DELETE FROM review_photos WHERE entry_id = ?
         AND NOT EXISTS (SELECT 1 FROM piece_ratings pr WHERE pr.entry_id = review_photos.entry_id AND pr.product_id = review_photos.product_id)
       RETURNING r2_key`
    )
    .bind(entryId)
    .all<{ r2_key: string }>();
  for (const r of results ?? []) await dropFile(bucket, r.r2_key);
  return results?.length ?? 0;
}

/** Each piece's photo on one review, for the buyer's form: its id and whether it shows yet. */
export async function entryPhotos(db: D1Database, entryId: number): Promise<EntryPhoto[]> {
  const { results } = await db.prepare('SELECT id, product_id, status FROM review_photos WHERE entry_id = ? ORDER BY product_id').bind(entryId).all<Row>();
  return (results ?? []).map((r) => ({ id: r.id as number, productId: r.product_id as number, status: r.status as PhotoStatus }));
}

/** Photos for several reviews at once (Admin → Reviews), by entry. */
export async function photosForEntries(db: D1Database, entryIds: number[]): Promise<Map<number, EntryPhoto[]>> {
  const ids = [...new Set(entryIds)].filter((n) => Number.isInteger(n));
  const out = new Map<number, EntryPhoto[]>();
  if (!ids.length) return out;
  const { results } = await db
    .prepare(`SELECT id, entry_id, product_id, status FROM review_photos WHERE entry_id IN (${ids.map(() => '?').join(',')}) ORDER BY id`)
    .bind(...ids)
    .all<Row>();
  for (const r of results ?? []) {
    const list = out.get(r.entry_id as number) ?? [];
    list.push({ id: r.id as number, productId: r.product_id as number, status: r.status as PhotoStatus });
    out.set(r.entry_id as number, list);
  }
  return out;
}

/** How many photos wait for the shop's yes. */
export async function pendingPhotoCount(db: D1Database): Promise<number> {
  const r = await db.prepare(`SELECT COUNT(*) AS n FROM review_photos WHERE status = 'pending'`).first<{ n: number }>().catch(() => null);
  return Number(r?.n ?? 0);
}

/**
 * A photo the public may see: approved, its review still there with its words shown (a hidden review shows no photo),
 * and its piece still rated on it. Anything else is null, the same for missing, waiting or hidden.
 */
export async function publicReviewPhoto(db: D1Database, id: number): Promise<{ key: string; type: PhotoType } | null> {
  const r = await db
    .prepare(
      `SELECT rp.r2_key, rp.content_type FROM review_photos rp
         JOIN guest_book g ON g.id = rp.entry_id
         JOIN piece_ratings pr ON pr.entry_id = rp.entry_id AND pr.product_id = rp.product_id
        WHERE rp.id = ? AND rp.status = 'approved' AND g.hidden = 0`
    )
    .bind(id)
    .first<{ r2_key: string; content_type: PhotoType }>();
  return r ? { key: r.r2_key, type: r.content_type } : null;
}

/** Any photo, for the shop's own admin (to decide on one that waits). */
export async function anyReviewPhoto(db: D1Database, id: number): Promise<{ key: string; type: PhotoType } | null> {
  const r = await db.prepare('SELECT r2_key, content_type FROM review_photos WHERE id = ?').bind(id).first<{ r2_key: string; content_type: PhotoType }>();
  return r ? { key: r.r2_key, type: r.content_type } : null;
}

export type PhotoDecision = 'approve' | 'decline' | 'remove';

/** The shop's decision: approve shows it; decline (waiting) or remove (shown) deletes it, row and file, at once. */
export async function decideReviewPhoto(db: D1Database, bucket: R2Bucket | null | undefined, id: number, action: PhotoDecision): Promise<'ok' | 'not_found' | 'wrong_state'> {
  const row = await db.prepare('SELECT status FROM review_photos WHERE id = ?').bind(id).first<{ status: PhotoStatus }>();
  if (!row) return 'not_found';
  if (action === 'approve') {
    if (row.status !== 'pending') return 'wrong_state';
    // Replaced or decided in the moment between the read and this: nothing changed, so say so (never "shown").
    const done = await db.prepare(`UPDATE review_photos SET status = 'approved', decided_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'pending'`).bind(id).run();
    return (done.meta?.changes ?? 0) === 1 ? 'ok' : 'not_found';
  }
  if ((action === 'decline') !== (row.status === 'pending')) return 'wrong_state';
  return (await dropReviewPhoto(db, bucket, id)) ? 'ok' : 'not_found';
}

/** The photos of a customer's reviews (every review of their orders), for deleting with the account. */
export async function customerPhotoKeys(db: D1Database, customerId: number): Promise<string[]> {
  const { results } = await db
    .prepare(
      `SELECT r2_key FROM review_photos WHERE entry_id IN (SELECT id FROM guest_book WHERE customer_id = ?
         OR order_id IN (SELECT id FROM orders WHERE customer_id = ?))`
    )
    .bind(customerId, customerId)
    .all<{ r2_key: string }>()
    .catch(() => ({ results: [] as { r2_key: string }[] }));
  return (results ?? []).map((r) => r.r2_key);
}

/** Deletes files whose rows are already gone (best effort; the daily sweep catches what this misses). */
export async function dropFiles(bucket: R2Bucket | null | undefined, keys: string[]): Promise<void> {
  for (const k of keys) await dropFile(bucket, k);
}
