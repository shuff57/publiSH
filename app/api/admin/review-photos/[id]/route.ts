import { getD1 } from '@/lib/db';
import { imagesBucketOrNull } from '@/lib/r2';
import { decideReviewPhoto, type PhotoDecision } from '@/lib/review-photos';
import { fail, guardWrite, idParam, ok, readJson } from '@/lib/admin-api';

const ACTIONS: readonly PhotoDecision[] = ['approve', 'decline', 'remove'];

// PUT /api/admin/review-photos/[id] { action: 'approve' | 'decline' | 'remove' }: the shop's decision on a review photo
// (lib/review-photos.ts). Approve shows a waiting photo; decline (waiting) and remove (shown) delete it at once, row and
// file. Decided by the review rules, never the stars (Admin → Reviews says so).
export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const id = await idParam(params);
  if (!id) return fail('Invalid id');
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const action = (json.body as { action?: unknown } | null)?.action;
  if (!ACTIONS.includes(action as PhotoDecision)) return fail('action must be approve, decline or remove.');
  const result = await decideReviewPhoto(getD1(), imagesBucketOrNull(), id, action as PhotoDecision);
  // A photo replaced since the page was loaded has a new id: this click was for the old one, which is gone.
  if (result === 'not_found') return fail('That photo is gone, or the buyer replaced it since you looked. Reload to see what is there now.', 404);
  if (result === 'wrong_state') return fail(action === 'approve' ? 'That photo is already shown.' : action === 'decline' ? 'That photo is already shown: remove it instead.' : 'That photo is not shown yet: decline it instead.', 409);
  return ok({ id, action });
}
