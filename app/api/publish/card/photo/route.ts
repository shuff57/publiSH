import { getD1 } from '@/lib/db';
import { bodyTooBig } from '@/lib/body-size';
import { checkRateLimit } from '@/lib/rate-limit';
import { sniffImage } from '@/lib/etsy-import';
import { CARD_PHOTOS_MAX, newPhotoKey, photoCount, photoPrefix, photoUrl, sha256 } from '@/lib/market-cards';
import { marketBucket } from '@/lib/market-bucket';
import { keepPhoto } from '@/lib/photo-copy';
import { MAX_SIZE_BYTES } from '@/lib/r2';
import { json, refuse, signedIn } from '../_shared';

// POST /api/publish/card/photo (multipart: file): one photo for the signed-in maker's card, made smaller in the
// browser first (lib/image-compress.ts). Checked here again: at most 5 MB, and a real JPEG, PNG or WebP by its bytes.
// Kept in publish-market under this maker's own (random) folder; the card uses it once saved. Only its maker sees
// it until a listed card uses it (app/makers/photo).
export async function POST(req: Request) {
  const no = refuse(req);
  if (no) return no;
  const email = await signedIn(req);
  if (!email) return json({ ok: false, error: 'You’re signed out. Ask for a new link.' }, 401);
  const big = bodyTooBig(req, MAX_SIZE_BYTES + 64 * 1024);
  if (big) return big;
  const bucket = marketBucket();
  if (!bucket) return json({ ok: false, error: 'Photos can’t be added just now.' }, 503);
  if (!(await checkRateLimit(getD1(), 'cardPhoto', await sha256(`card-photo:${email}`))).allowed) return json({ ok: false, error: 'That’s a lot of photos at once. Try again in an hour.' }, 429);
  const form = await req.formData().catch(() => null);
  const file = form?.get('file');
  if (!(file instanceof File)) return json({ ok: false, error: 'Choose a photo.' }, 400);
  if (file.size > MAX_SIZE_BYTES) return json({ ok: false, error: 'That photo is over 5 MB.' }, 400);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = sniffImage(bytes);
  if (!type) return json({ ok: false, error: 'That isn’t a JPEG, PNG or WebP photo.' }, 400);
  const prefix = await photoPrefix(getD1(), email);
  if ((await photoCount(bucket, prefix)) >= CARD_PHOTOS_MAX) return json({ ok: false, error: 'Save your card first; then add more photos.' }, 400);
  const key = await keepPhoto(bucket, newPhotoKey(prefix), bytes, type);
  return json({ ok: true, key, url: photoUrl(key) });
}
