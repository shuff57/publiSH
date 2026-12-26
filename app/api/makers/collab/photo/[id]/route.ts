import { getD1 } from '@/lib/db';
import { site } from '@/lib/site';
import { currentOwner } from '@/lib/publish-owner';
import { boardIdentity, collabBucket } from '@/lib/collab-wiring';
import { boardAccess, ownerPhotoKey, viewPhotoKey } from '@/lib/collab';

// A collab post's photo (lib/collab-photo.ts): to a signed-in approved maker who may see that post (its poster, or
// anyone while the post shows on the board), and to the platform owner for any post, a reported one too, so they can
// judge it on /admin/collab. publiSH's own Worker only. Everyone else gets the same 404 as a post with no photo.
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const notFound = () => new Response('Not found', { status: 404, headers: { 'cache-control': 'private, no-store' } });
  if (!site().showcase) return notFound();
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id) || id < 1) return notFound();
  const db = getD1();
  const cookie = req.headers.get('cookie');
  let key: string | null;
  if (await currentOwner(cookie)) key = await ownerPhotoKey(db, id);
  else {
    const access = await boardAccess(db, await boardIdentity(db, cookie));
    if (access.state !== 'in') return notFound();
    key = await viewPhotoKey(db, access.maker, id);
  }
  const bucket = collabBucket();
  if (!key || !bucket) return notFound();
  const obj = await bucket.get(key);
  if (!obj) return notFound();
  return new Response(obj.body, {
    headers: {
      'content-type': obj.httpMetadata?.contentType ?? 'application/octet-stream',
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
      'content-disposition': 'inline',
    },
  });
}
