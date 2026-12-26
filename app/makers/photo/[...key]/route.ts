import { getD1 } from '@/lib/db';
import { marketBucket } from '@/lib/market-bucket';
import { cardUsesPhoto, isCardPhotoKey, photoAccess, sessionEmail } from '@/lib/market-cards';
import { currentOwner } from '@/lib/publish-owner';
import { site } from '@/lib/site';

// GET /makers/photo/cards/<folder>/<file>: a free card's photo from publiSH's own R2 (publish-market). Public only
// while a listed card uses it (cached for an hour at most, since a deleted card's photos leave the bucket at once).
// The signed-in maker also sees their own, saved or not, never cached. The signed-in platform owner sees any photo a
// saved card uses, whatever its status (to check it on /admin/makers before approving), never cached; not an upload
// no card uses. Anything else is a 404, the same as a photo that isn't there.
export async function GET(req: Request, { params }: { params: Promise<{ key: string[] }> }) {
  if (!site().showcase) return new Response('Not found', { status: 404 });
  const key = (await params).key.join('/');
  if (!isCardPhotoKey(key)) return new Response('Not found', { status: 404 });
  const db = getD1();
  const cookie = req.headers.get('cookie');
  const access = (await photoAccess(db, key, await sessionEmail(db, cookie))) ?? ((await currentOwner(cookie)) && (await cardUsesPhoto(db, key)) ? 'owner' : null);
  if (!access) return new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });
  const bucket = marketBucket();
  const object = bucket ? await bucket.get(key) : null;
  if (!object || !('body' in object)) return new Response('Not found', { status: 404 });
  return new Response(object.body, {
    headers: {
      'content-type': object.httpMetadata?.contentType ?? 'application/octet-stream',
      'cache-control': access === 'public' ? 'public, max-age=3600' : 'private, no-store',
      'x-content-type-options': 'nosniff',
      etag: object.httpEtag,
    },
  });
}
