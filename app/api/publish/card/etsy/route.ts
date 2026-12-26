import { getD1 } from '@/lib/db';
import { bodyTooBig } from '@/lib/body-size';
import { checkRateLimit } from '@/lib/rate-limit';
import { decodeFile, fetchEtsyPhoto, MAX_FILE_BYTES, PHOTO_WHY, readEtsyListings } from '@/lib/etsy-import';
import { cardListingsFromEtsy, CARD_PHOTOS_MAX, newPhotoKey, photoCount, photoPrefix, photoUrl, sha256 } from '@/lib/market-cards';
import { marketBucket } from '@/lib/market-bucket';
import { keepPhoto } from '@/lib/photo-copy';
import { json, refuse, signedIn } from '../_shared';

// POST /api/publish/card/etsy (multipart: file, Etsy's listings download): the card's "Bring in from Etsy". Reads the
// file with the hosted shops' importer (lib/etsy-import.ts), keeps the first 8 listings, and copies each one's first
// photo into publish-market (only from Etsy's image host: the same SSRF guard), one at a time. Nothing is saved on
// the card yet: the pieces come back to the editor, and the maker saves them.
export async function POST(req: Request) {
  const no = refuse(req);
  if (no) return no;
  const email = await signedIn(req);
  if (!email) return json({ ok: false, error: 'You’re signed out. Ask for a new link.' }, 401);
  const big = bodyTooBig(req, MAX_FILE_BYTES + 64 * 1024);
  if (big) return big;
  const bucket = marketBucket();
  if (!bucket) return json({ ok: false, error: 'Photos can’t be added just now.' }, 503);
  if (!(await checkRateLimit(getD1(), 'cardEtsy', await sha256(`card-etsy:${email}`))).allowed) return json({ ok: false, error: 'Try again in an hour.' }, 429);
  const form = await req.formData().catch(() => null);
  const file = form?.get('file');
  if (!(file instanceof File)) return json({ ok: false, error: 'Choose your Etsy listings file.' }, 400);
  const read = readEtsyListings(decodeFile(await file.arrayBuffer()), file.size);
  if (!read.ok) return json({ ok: false, error: read.error }, 400);
  const listings = cardListingsFromEtsy(read.listings);
  if (!listings.length) return json({ ok: false, error: 'That file has no listings with a price.' }, 400);
  const prefix = await photoPrefix(getD1(), email);
  let room = CARD_PHOTOS_MAX - (await photoCount(bucket, prefix));
  const pieces = [];
  const failed: { name: string; why: string }[] = [];
  for (const l of listings) {
    let photoKey = '';
    const first = l.images[0];
    if (first && room > 0) {
      const got = await fetchEtsyPhoto(first);
      if (got.ok) {
        photoKey = await keepPhoto(bucket, newPhotoKey(prefix), got.bytes, got.type);
        room--;
      } else failed.push({ name: l.name, why: PHOTO_WHY[got.why] });
    } else failed.push({ name: l.name, why: first ? 'too many photos waiting; save first' : 'no photo in the file' });
    pieces.push({ name: l.name, price: l.price, currency: l.currency, url: '', photoKey, photoUrl: photoKey ? photoUrl(photoKey) : '' });
  }
  return json({ ok: true, pieces, total: read.listings.length, failed });
}
