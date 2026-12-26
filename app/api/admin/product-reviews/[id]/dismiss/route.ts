import { getD1 } from '@/lib/db';
import { fail, guardWrite, idParam, ok, readJson } from '@/lib/admin-api';
import { reviewsOff } from '@/lib/review-api';

type Ctx = { params: Promise<{ id: string }> };

// POST /api/admin/product-reviews/[id]/dismiss: { replyId?: number }. Closes the open reports on a review (or one
// reply) without hiding it, for reports the owner judges unfounded.
export async function POST(req: Request, { params }: Ctx) {
  const denied = (await guardWrite(req)) ?? reviewsOff();
  if (denied) return denied;
  const id = await idParam(params);
  if (!id) return fail('Invalid id');
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const raw = ((json.body ?? {}) as { replyId?: unknown }).replyId;
  if (raw !== undefined && raw !== null && !(typeof raw === 'number' && Number.isInteger(raw) && raw > 0)) {
    return fail('replyId must be a positive integer');
  }
  const res = await getD1()
    .prepare('UPDATE review_reports SET resolved_at = CURRENT_TIMESTAMP WHERE review_id = ? AND COALESCE(reply_id, 0) = ? AND resolved_at IS NULL')
    .bind(id, typeof raw === 'number' ? raw : 0)
    .run();
  if (!res.meta.changes) return fail('No open reports', 404);
  return ok({ dismissed: res.meta.changes });
}
