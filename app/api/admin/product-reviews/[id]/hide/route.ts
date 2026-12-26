import { getD1 } from '@/lib/db';
import { fail, guardWrite, idParam, ok, readJson } from '@/lib/admin-api';
import { reviewsOff } from '@/lib/review-api';

type Ctx = { params: Promise<{ id: string }> };

// POST /api/admin/product-reviews/[id]/hide: { hidden: boolean, replyId?: number }. Hides (or restores) a product
// review, or just one reply on it. Hiding resolves the open reports on it.
export async function POST(req: Request, { params }: Ctx) {
  const denied = (await guardWrite(req)) ?? reviewsOff();
  if (denied) return denied;
  const id = await idParam(params);
  if (!id) return fail('Invalid id');
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const b = (json.body ?? {}) as { hidden?: unknown; replyId?: unknown };
  if (typeof b.hidden !== 'boolean') return fail('hidden must be true or false.');
  let replyId: number | null = null;
  if (b.replyId !== undefined && b.replyId !== null) {
    if (typeof b.replyId !== 'number' || !Number.isInteger(b.replyId) || b.replyId <= 0) return fail('replyId must be a positive integer');
    replyId = b.replyId;
  }

  const db = getD1();
  const hidden = b.hidden ? 1 : 0;
  const res =
    replyId !== null
      ? await db.prepare('UPDATE review_replies SET hidden = ? WHERE id = ? AND review_id = ?').bind(hidden, replyId, id).run()
      : await db.prepare('UPDATE product_reviews SET hidden = ? WHERE id = ?').bind(hidden, id).run();
  if (!res.meta.changes) return fail('Not found', 404);

  if (hidden) {
    await db
      .prepare('UPDATE review_reports SET resolved_at = CURRENT_TIMESTAMP WHERE review_id = ? AND COALESCE(reply_id, 0) = ? AND resolved_at IS NULL')
      .bind(id, replyId ?? 0)
      .run();
  }
  return ok({ hidden: b.hidden });
}
