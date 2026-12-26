// Admin → Pieces → "Import from Etsy" on a hosted shop: Etsy's listings download (lib/etsy-import.ts) becomes hidden
// draft pieces (visible = false) that the owner reviews and publishes. Two steps, both small enough for one Worker
// request each, driven from the browser (components/admin-ui/EtsyImport.tsx):
//   1. importBatch: up to BATCH_MAX listings at a time become draft pieces, with no photos yet.
//   2. copyPiecePhotos: one piece's photos at a time are fetched from Etsy's image host (fetchEtsyPhoto, the SSRF
//      guard), made smaller and kept in the site's own R2, one photo in memory at a time.
// Re-importing the same file adds nothing twice: a listing whose SKU or full title matches an imported piece (even one
// the owner has since deleted), or whose name matches a piece already in the shop, is "already here". A seller who adds SKUs between exports, or takes
// them away, still matches on the title (and the piece's key becomes the SKU once there is one). An imported piece
// whose photos didn't all arrive (the tab was closed, Etsy didn't answer) gets the missing ones on the next run:
// each piece keeps the Etsy addresses it has already copied (import_photos), never what is on it now, so a photo the
// owner removed is never brought back.
import { savePiece, slugify } from './catalog';
import { validatePiece, type PieceInput } from './catalog-validate';
import { fetchEtsyPhoto, importKey, isEtsyPhotoUrl, MATERIAL_MAX, NAME_MAX, PHOTOS_MAX, plainText, PHOTO_WHY, STORY_MAX, type PhotoResult } from './etsy-import';
import { keepPhoto, type ImagesBinding } from './photo-copy';

/** Listings per request: about four queries each, well inside one Worker request's D1 allowance. */
export const BATCH_MAX = 10;

/** One listing as the browser sends it (lib/etsy-import.ts EtsyListing); every field is checked again here. */
export interface ImportOutcome {
  key: string;
  name: string;
  status: 'created' | 'exists' | 'skipped';
  id?: number;
  /** An imported piece with no photo yet: the browser asks copyPiecePhotos for it next. */
  needsPhotos?: boolean;
  why?: string;
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');

/** The Etsy photo addresses a listing from the browser names: only Etsy's image host, at most PHOTOS_MAX. */
const etsyPhotos = (v: unknown) => (Array.isArray(v) ? v : []).filter((u): u is string => typeof u === 'string' && isEtsyPhotoUrl(u)).slice(0, PHOTOS_MAX);

/** The Etsy addresses a piece has already had copied (products.import_photos). */
function copiedOf(json: string | null | undefined): string[] {
  try {
    const v: unknown = JSON.parse(json || '[]');
    return Array.isArray(v) ? v.filter((u): u is string => typeof u === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * A listing from the browser as a hidden draft piece, or why it can't be one. `key` is what the piece is stored
 * under (the SKU's key, else the title's); `skuKey` and `titleKey` are both kept so a re-import still matches when
 * the seller adds or removes a SKU.
 */
export function listingToPiece(
  raw: unknown
): { ok: true; input: PieceInput; key: string; skuKey: string | null; titleKey: string; images: string[] } | { ok: false; key: string; name: string; why: string } {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const title = plainText(str(r.title, 500), 500).replace(/\n+/g, ' ');
  const sku = str(r.sku, 200).trim();
  const key = importKey(sku, title);
  const titleKey = importKey('', title);
  const skuKey = sku ? key : null;
  const name = title.length > NAME_MAX ? `${title.slice(0, NAME_MAX - 1).trimEnd()}…` : title;
  if (!title) return { ok: false, key, name: '(no title)', why: 'no title' };
  const qty = typeof r.quantity === 'number' && Number.isInteger(r.quantity) && r.quantity >= 0 ? Math.min(r.quantity, 10000) : null;
  const v = validatePiece({
    name,
    menuId: null,
    course: '',
    short: '',
    story: plainText(str(r.story, STORY_MAX * 2), STORY_MAX),
    material: plainText(str(r.material, MATERIAL_MAX * 2), MATERIAL_MAX).replace(/\n+/g, ' '),
    care: '',
    price: r.price,
    images: [],
    finishes: [],
    sizes: [],
    personalization: null,
    stock: qty === null ? { kind: 'made-to-order', leadDays: 7 } : { kind: 'in-stock', qty },
    visible: false,
  });
  if (!v.ok) return { ok: false, key, name, why: /price/i.test(v.error) ? 'no price' : v.error.replace(/\.$/, '').toLowerCase() };
  return { ok: true, input: { ...v.value, visible: false }, key, skuKey, titleKey, images: etsyPhotos(r.images) };
}

/**
 * Makes draft pieces from up to BATCH_MAX listings. Nothing is ever made visible: every new piece is a hidden draft.
 * A listing that matches an imported piece (its key) or a piece already in the shop (its name) is left alone.
 */
export async function importBatch(db: D1Database, listings: unknown[]): Promise<ImportOutcome[]> {
  const out: ImportOutcome[] = [];
  for (const raw of listings.slice(0, BATCH_MAX)) {
    const got = listingToPiece(raw);
    if (!got.ok) {
      out.push({ key: got.key, name: got.name, status: 'skipped', why: got.why });
      continue;
    }
    const { input, key, skuKey, titleKey, images } = got;
    // With a SKU: the piece stored under it, or one imported when the listing had none (stored under its title).
    // Without one: the piece stored under the title, or one imported under a SKU since taken away (its title key).
    // Two listings that share a title but not a SKU never match each other. A hand-made piece matches only by name,
    // and only while it is in the shop. An imported piece the owner deleted (archived) still matches, so a re-import
    // never brings it back; a live match wins over an archived one.
    const hit = await db
      .prepare(
        `SELECT id, import_key, import_photos, archived_at IS NOT NULL AS gone FROM products
          WHERE (archived_at IS NULL OR import_key IS NOT NULL) AND private_token IS NULL
           AND (import_key IN (?1, ?2) OR import_title_key = ?3 OR (import_key IS NULL AND lower(name) = lower(?4)))
         ORDER BY archived_at IS NOT NULL,
                  CASE WHEN import_key = ?1 THEN 0 WHEN import_key = ?2 THEN 1 WHEN import_title_key = ?3 THEN 2 ELSE 3 END, id LIMIT 1`
      )
      .bind(skuKey ?? titleKey, titleKey, skuKey ? null : titleKey, input.name)
      .first<{ id: number; import_key: string | null; import_photos: string | null; gone: number }>();
    if (hit?.gone) {
      // Deleted by the owner: already handled, left deleted, and no photos copied.
      out.push({ key, name: input.name, status: 'exists', id: hit.id, needsPhotos: false });
      continue;
    }
    if (hit) {
      // A SKU that has appeared since: the piece is stored under it from now on.
      if (hit.import_key && skuKey && hit.import_key !== skuKey) {
        await db.prepare('UPDATE products SET import_key = ?, import_title_key = ? WHERE id = ?').bind(skuKey, titleKey, hit.id).run();
      }
      // Only a piece this import made gets photos added later, and only the ones it hasn't had; a hand-made one is
      // never touched.
      const copied = new Set(copiedOf(hit.import_photos));
      out.push({ key, name: input.name, status: 'exists', id: hit.id, needsPhotos: !!hit.import_key && images.some((u) => !copied.has(u)) });
      continue;
    }
    const id = await savePiece(db, input);
    await db.prepare('UPDATE products SET import_key = ?, import_title_key = ? WHERE id = ?').bind(key, titleKey, id).run();
    out.push({ key, name: input.name, status: 'created', id, needsPhotos: true });
  }
  return out;
}

export interface PhotoCopyResult {
  copied: number;
  failed: string[];
}

/**
 * Copies one imported piece's photos from Etsy into the site's R2, in order, one at a time, and adds them to the
 * piece. Only a piece the import made, and only the Etsy addresses it hasn't had copied yet (import_photos), so a
 * second run never doubles them, a run that stopped part-way picks up the rest, a photo the owner removed is never
 * brought back, and a hand-made piece is never touched. Addresses off Etsy's image host are refused before any fetch.
 */
export async function copyPiecePhotos(
  db: D1Database,
  bucket: R2Bucket,
  pieceId: number,
  urls: unknown,
  { images, fetcher, now = Date.now(), publicBase = '/api/images' }: { images?: ImagesBinding | null; fetcher?: typeof fetch; now?: number; publicBase?: string } = {}
): Promise<{ ok: true; result: PhotoCopyResult } | { ok: false; error: string }> {
  const row = await db
    .prepare('SELECT slug, import_key, import_photos FROM products WHERE id = ? AND archived_at IS NULL')
    .bind(pieceId)
    .first<{ slug: string; import_key: string | null; import_photos: string | null }>();
  if (!row || !row.import_key) return { ok: false, error: 'That piece wasn’t imported from Etsy.' };
  const done = new Set(copiedOf(row.import_photos));
  const list = (Array.isArray(urls) ? urls : []).filter((u): u is string => typeof u === 'string').slice(0, PHOTOS_MAX);
  const kept: { url: string; path: string }[] = [];
  const failed: string[] = [];
  const base = `products/${slugify(row.slug)}/${now}-etsy`;
  for (const [i, url] of list.entries()) {
    if (done.has(url)) continue;
    const got: PhotoResult = isEtsyPhotoUrl(url) ? await fetchEtsyPhoto(url, { fetcher }) : { ok: false, why: 'not_etsy' };
    if (!got.ok) {
      failed.push(PHOTO_WHY[got.why]);
      continue;
    }
    const key = await keepPhoto(bucket, `${base}-${i + 1}`, got.bytes, got.type, images);
    kept.push({ url, path: `${publicBase}/${key}` });
  }
  if (kept.length) {
    // Read again just before writing, so a photo the owner added meanwhile stays.
    const now2 = await db.prepare('SELECT images, import_photos FROM products WHERE id = ?').bind(pieceId).first<{ images: string | null; import_photos: string | null }>();
    const have = copiedOf(now2?.images);
    const copied = [...new Set([...copiedOf(now2?.import_photos), ...kept.map((k) => k.url)])];
    await db
      .prepare('UPDATE products SET images = ?, import_photos = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
      .bind(JSON.stringify([...have, ...kept.map((k) => k.path)]), JSON.stringify(copied), pieceId)
      .run();
  }
  return { ok: true, result: { copied: kept.length, failed } };
}
