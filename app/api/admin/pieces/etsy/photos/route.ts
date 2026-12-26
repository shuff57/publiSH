import { getCloudflareContext } from '@opennextjs/cloudflare';
import { getD1 } from '@/lib/db';
import { getR2Bucket, r2PublicBase } from '@/lib/r2';
import { copyPiecePhotos } from '@/lib/etsy-hosted';
import { getPieceById } from '@/lib/catalog';
import { notePieceChanges } from '@/lib/credits-site';
import type { ImagesBinding } from '@/lib/photo-copy';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';
import { bodyTooBig } from '@/lib/body-size';

// POST /api/admin/pieces/etsy/photos: { id, urls } copies ONE imported piece's photos from Etsy's image host into the
// site's R2 (lib/etsy-hosted.ts copyPiecePhotos: the host allowlist, no redirects off it, a size cap, a time limit
// and a real image type), one photo in memory at a time. Only a piece the import made, and only while it has none.
// A piece that gets its first photo this way has a new main photo: like an admin save, it goes to publiSH's "Made
// together" credits (lib/credits-site.ts notePieceChanges).
function imagesBinding(): ImagesBinding | null {
  try {
    return ((getCloudflareContext().env as unknown as { IMG?: ImagesBinding }).IMG) ?? null;
  } catch {
    return null;
  }
}

export async function POST(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const big = bodyTooBig(req, 16 * 1024);
  if (big) return big;
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const b = (json.body ?? {}) as { id?: unknown; urls?: unknown };
  const id = Number(b.id);
  if (!Number.isSafeInteger(id) || id < 1) return fail('Which piece?');
  const db = getD1();
  const before = await getPieceById(db, id);
  const r = await copyPiecePhotos(db, getR2Bucket(), id, b.urls, { images: imagesBinding(), publicBase: r2PublicBase() });
  if (r.ok && r.result.copied && before) await notePieceChanges(db, [before]);
  return r.ok ? ok(r.result) : fail(r.error, 404);
}
