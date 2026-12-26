import { getD1 } from '@/lib/db';
import { site } from '@/lib/site';
import { marketBucket } from '@/lib/market-bucket';
import { sessionSignIn } from '@/lib/market-cards';
import { creditParties, creditShows, signedInMakers } from '@/lib/credits';
import { CREDIT_PHOTO_ROOT } from '@/lib/credit-photos';

// GET /makers/credit-photo/<credit id>: a hosted seller's piece photo on a "Made together" credit, as publiSH keeps it
// (lib/credit-photos.ts). Public only while the credit shows (accepted, both makers listed, the piece still on the
// shop), cached for five minutes at most, so a removal takes it off within that. Either of the credit's two makers,
// signed in, also sees it while the request is open, never cached (they are deciding on it). Anything else is a 404,
// the same as a photo that isn't there. publiSH's own site only.
const none = () => new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!site().showcase) return none();
  const raw = (await params).id;
  const id = /^\d{1,12}$/.test(raw) ? Number(raw) : 0;
  if (!id) return none();
  const db = getD1();
  const row = await db.prepare(`SELECT photo_key FROM maker_credits WHERE id = ? AND status IN ('pending', 'accepted')`).bind(id).first<{ photo_key: string | null }>();
  const key = row?.photo_key ?? '';
  if (!key.startsWith(CREDIT_PHOTO_ROOT)) return none();
  let access: 'public' | 'private' | null = (await creditShows(db, id)) ? 'public' : null;
  if (!access) {
    const parties = await creditParties(db, id);
    const owned = parties ? await signedInMakers(db, await sessionSignIn(db, req.headers.get('cookie'))) : [];
    if (owned.some((m) => m.id === parties?.sellerId || m.id === parties?.partnerId)) access = 'private';
  }
  if (!access) return none();
  const bucket = marketBucket();
  const object = bucket ? await bucket.get(key) : null;
  if (!object || !('body' in object)) return none();
  return new Response(object.body, {
    headers: {
      'content-type': object.httpMetadata?.contentType ?? 'application/octet-stream',
      'cache-control': access === 'public' ? 'public, max-age=300' : 'private, no-store',
      'x-content-type-options': 'nosniff',
      'cross-origin-resource-policy': 'cross-origin',
      etag: object.httpEtag,
    },
  });
}
