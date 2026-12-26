import { getD1 } from '@/lib/db';
import { REPLY_MAX_LENGTH } from '@/lib/review-rules';
import { reviewableProduct } from '@/lib/reviews';
import { fail, parseText, pathId, readJson, reviewWrite, summaryResponse } from '@/lib/review-api';

type Ctx = { params: Promise<{ productId: string; reviewId: string; replyId: string }> };
type ReplyRow = { id: number; product_id: number; customer_id: number | null; is_owner: number; hidden: number };

// A hidden reply stays put: its author cannot edit or delete it, only an admin can.
const HIDDEN = 'This reply was hidden by a moderator.';

async function load(params: Ctx['params']): Promise<ReplyRow | null> {
  const p = await params;
  const pid = pathId(p.productId);
  const rid = pathId(p.reviewId);
  const id = pathId(p.replyId);
  if (!pid || !rid || !id) return null;
  return getD1()
    .prepare(
      `SELECT rr.id, pr.product_id, rr.customer_id, rr.is_owner, rr.hidden
       FROM review_replies rr JOIN product_reviews pr ON pr.id = rr.review_id
       WHERE rr.id = ? AND rr.review_id = ? AND pr.product_id = ?`
    )
    .bind(id, rid, pid)
    .first<ReplyRow>();
}

// PATCH { body }: the reply's own author. An admin edits the shop's replies, never a customer's words.
export async function PATCH(req: Request, { params }: Ctx) {
  const gate = await reviewWrite(req, { admin: true, limit: 'reviewReply' });
  if (!gate.ok) return gate.res;
  const { customerId, isAdmin } = gate.viewer;
  const reply = await load(params);
  if (!reply || !(await reviewableProduct(getD1(), reply.product_id))) return fail('Not found', 404);
  const own = isAdmin ? Boolean(reply.is_owner) : reply.customer_id === customerId;
  if (!own) return fail('Forbidden', 403);
  if (reply.hidden && !isAdmin) return fail(HIDDEN, 403);

  const json = await readJson(req);
  if (!json.ok) return json.res;
  const words = parseText(((json.body ?? {}) as { body?: unknown }).body, REPLY_MAX_LENGTH);
  if ('error' in words) return fail(words.error);
  await getD1().prepare('UPDATE review_replies SET body = ?, edited_at = CURRENT_TIMESTAMP WHERE id = ?').bind(words.text, reply.id).run();
  return summaryResponse(reply.product_id, gate.viewer);
}

// DELETE: the reply's own author, or an admin.
export async function DELETE(req: Request, { params }: Ctx) {
  const gate = await reviewWrite(req, { admin: true });
  if (!gate.ok) return gate.res;
  const { customerId, isAdmin } = gate.viewer;
  const reply = await load(params);
  if (!reply) return fail('Not found', 404);
  if (!isAdmin && reply.customer_id !== customerId) return fail('Forbidden', 403);
  if (reply.hidden && !isAdmin) return fail(HIDDEN, 403);

  await getD1().prepare('DELETE FROM review_replies WHERE id = ?').bind(reply.id).run();
  return summaryResponse(reply.product_id, gate.viewer);
}
