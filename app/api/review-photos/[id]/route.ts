import { getD1 } from '@/lib/db';
import { getR2Bucket } from '@/lib/r2';
import { requireAdmin } from '@/lib/auth/guards';
import { anyReviewPhoto, publicReviewPhoto } from '@/lib/review-photos';
import { REVIEW_PHOTO_CSP } from '@/lib/security-headers';

/** Types a review photo can be: what its bytes said when it came in (lib/review-photos.ts). Never SVG or HTML. */
const TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

// Locks the answer to a picture: the browser takes the type as given (nosniff), and if it is ever opened as a page,
// nothing in it can run or load (a sandbox with no sources).
const SAFE = {
  'X-Content-Type-Options': 'nosniff',
  // next.config.ts sets the same for this path, after the site's page policy, so the page policy never replaces it.
  'Content-Security-Policy': REVIEW_PHOTO_CSP,
  'Content-Disposition': 'inline',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

const notFound = () => new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store', ...SAFE } });

// GET /api/review-photos/[id]: a review photo. The public sees one only once the shop has approved it and its review
// still shows (lib/review-photos.ts publicReviewPhoto); kept a few minutes at most, so a removed photo goes quickly.
// The shop's own admin also sees one that waits, so they can decide, never kept by anyone. Everything else, missing,
// waiting, declined or on a hidden review, is the same 404.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const raw = (await params).id;
  if (!/^[1-9][0-9]{0,9}$/.test(raw)) return notFound();
  const id = Number(raw);
  const db = getD1();
  let photo = await publicReviewPhoto(db, id);
  let cache = 'public, max-age=300';
  if (!photo) {
    const admin = await requireAdmin().catch(() => null);
    if (!admin?.ok) return notFound();
    photo = await anyReviewPhoto(db, id);
    cache = 'private, no-store';
  }
  if (!photo || !TYPES.has(photo.type)) return notFound();
  const object = await getR2Bucket().get(photo.key);
  if (!object || !('body' in object)) return notFound();
  return new Response(object.body, { headers: { 'Content-Type': photo.type, 'Cache-Control': cache, ...SAFE } });
}
