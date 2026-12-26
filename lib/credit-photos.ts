// A hosted seller's piece photo on a "Made together" credit (lib/credits.ts), kept on publiSH so no page anywhere has to
// load an image from another maker's site: the partner's own /maker page allows images from publiSH only
// (lib/maker-csp.ts), and the directory and the credits pages show it from publiSH too.
//
// Why a copy, not a proxy: a copy is fetched once per credit (and again only when the seller changes the piece's main
// photo), so a page view never makes publiSH fetch from a maker's site, a seller's site being down never breaks the
// photo, and the serving route can decide per request, from the database alone, whether the credit still shows.
// publiSH's Worker has no Images binding, so recompress (lib/photo-copy.ts) keeps the checked original there. Its
// metadata is taken out first (lib/strip-metadata.ts, the review photos' keep-list: only what draws the picture stays,
// so no camera details or place it was taken go public), and a file that doesn't parse as its type isn't kept at all. The fetch is what keeps it
// safe: only from one of the seller's own origins (the board's addresses for that site, never an address the seller
// typed), redirects only to those origins, at most 5 MB, a time limit, and a real JPEG, PNG or WebP by its first
// bytes (lib/etsy-import.ts fetchCheckedPhoto).
//
// Stored in the makers' bucket (MARKET) under credits/, which the card and collab sweeps never list; served at
// /makers/credit-photo/<credit id> (app/makers/credit-photo/[id]). Deleted with the credit; strays (a credit deleted
// in SQL only, by a cascade or a cleanup) are swept by purgeCredits.
//
// Relative imports only (custom-worker.js runs purgeCredits).
import { fetchCheckedPhoto } from './etsy-import';
import { keepPhoto, type ImagesBinding } from './photo-copy';
import { listObjects } from './card-purge';
import { stripMetadata } from './strip-metadata';

export const CREDIT_PHOTO_PATH = '/makers/credit-photo/';
export const CREDIT_PHOTO_ROOT = 'credits/';
export const creditPhotoPath = (id: number) => `${CREDIT_PHOTO_PATH}${id}`;
/** A stored photo no credit points to is deleted once it is this old (one being stored right now keeps its own). */
export const STRAY_PHOTO_AGE_SEC = 3600;

type Db = D1Database;

/** Whether `url` is an https address on one of `origins` (a seller's own addresses), with no user, password or port. */
export function onOwnOrigin(url: unknown, origins: readonly string[]): boolean {
  if (typeof url !== 'string' || url.length > 600) return false;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && !u.username && !u.password && !u.port && origins.includes(u.origin);
  } catch {
    return false;
  }
}

/** Deletes stored photos; a failure is logged, never thrown (the sweep takes what is left). */
export async function dropCreditPhotos(bucket: R2Bucket | null | undefined, keys: (string | null | undefined)[]): Promise<void> {
  const ks = keys.filter((k): k is string => typeof k === 'string' && k.startsWith(CREDIT_PHOTO_ROOT));
  if (!bucket || !ks.length) return;
  await bucket.delete(ks).catch((err) => console.error('[credits] photo delete failed', err instanceof Error ? err.name : 'error'));
}

/**
 * Fetches a credit's piece photo (maker_credits.piece_photo) from the seller's own site and keeps it. The credit points
 * at the new copy only if its photo address is still the one fetched (a newer change wins), and the old copy goes.
 * False: nothing kept (no photo, not on the seller's origins, too big, not a photo or one that doesn't parse, the site
 * didn't answer). What is kept has no metadata (lib/strip-metadata.ts).
 */
export async function storeCreditPhoto(
  db: Db,
  bucket: R2Bucket | null | undefined,
  creditId: number,
  origins: readonly string[],
  { fetcher = fetch, images }: { fetcher?: typeof fetch; images?: ImagesBinding | null } = {}
): Promise<boolean> {
  if (!bucket) return false;
  const row = await db.prepare('SELECT piece_photo, photo_key FROM maker_credits WHERE id = ?').bind(creditId).first<{ piece_photo: string; photo_key: string | null }>();
  const src = row?.piece_photo ?? '';
  if (!src) return false;
  const got = await fetchCheckedPhoto(src, (u) => onOwnOrigin(u, origins), { fetcher });
  if (!got.ok) return false;
  const clean = stripMetadata(got.bytes, got.type);
  if (!clean) return false;
  const rand = Array.from(crypto.getRandomValues(new Uint8Array(8)), (x) => x.toString(16).padStart(2, '0')).join('');
  const key = await keepPhoto(bucket, `${CREDIT_PHOTO_ROOT}${creditId}-${rand}`, clean, got.type, images);
  const res = (await db.prepare('UPDATE maker_credits SET photo_key = ? WHERE id = ? AND piece_photo = ?').bind(key, creditId, src).run()) as { meta?: { changes?: number } };
  if (!res?.meta?.changes) {
    await dropCreditPhotos(bucket, [key]);
    return false;
  }
  if (row?.photo_key && row.photo_key !== key) await dropCreditPhotos(bucket, [row.photo_key]);
  return true;
}

/** Stored photos no credit points to, older than STRAY_PHOTO_AGE_SEC: deleted. With no bucket, nothing is done. */
export async function sweepCreditPhotos(db: Db, bucket: R2Bucket | null | undefined, now = Math.floor(Date.now() / 1000)): Promise<number> {
  if (!bucket) return 0;
  const { results } = await db.prepare('SELECT photo_key FROM maker_credits WHERE photo_key IS NOT NULL').all<{ photo_key: string }>();
  const used = new Set((results ?? []).map((r) => r.photo_key));
  const cutoff = (now - STRAY_PHOTO_AGE_SEC) * 1000;
  // An object with no upload time is treated as new, so it is never deleted by mistake.
  const stray = (await listObjects(bucket, CREDIT_PHOTO_ROOT)).filter((o) => !used.has(o.key) && o.uploaded !== null && o.uploaded < cutoff).map((o) => o.key);
  for (let i = 0; i < stray.length; i += 1000) await bucket.delete(stray.slice(i, i + 1000));
  return stray.length;
}
