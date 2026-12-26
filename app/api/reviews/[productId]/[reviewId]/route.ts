import { getD1 } from '@/lib/db';
import { REVIEW_MAX_LENGTH } from '@/lib/review-rules';
import { reviewableProduct } from '@/lib/reviews';
import { fail, parseRating, parseText, pathId, readJson, reviewWrite, summaryResponse } from '@/lib/review-api';

type Ctx = { params: Promise<{ productId: string; reviewId: string }> };
type ReviewRow = { id: number; product_id: number; customer_id: number; hidden: number };

// A moderator's hide is a decision: the author cannot edit or delete the row (which would free the unique key and
// let them repost). Only an admin can change it.
const HIDDEN = 'This review was hidden by a moderator.';
// Nor delete a shown review that holds a hidden reply of theirs: the hidden reply and its reports would go with it, and
// both could be posted again.
const HIDDEN_REPLY = 'Your reply on this review was hidden by a moderator, so you cannot delete the review.';

async function load(params: Ctx['params']): Promise<ReviewRow | null> {
  const p = await params;
  const pid = pathId(p.productId);
  const rid = pathId(p.reviewId);
  if (!pid || !rid) return null;
  return getD1()
    .prepare('SELECT id, product_id, customer_id, hidden FROM product_reviews WHERE id = ? AND product_id = ?')
    .bind(rid, pid)
    .first<ReviewRow>();
}

// PATCH: { rating?, body? }, the author only.
export async function PATCH(req: Request, { params }: Ctx) {
  const gate = await reviewWrite(req, { limit: 'reviewCreate' });
  if (!gate.ok) return gate.res;
  const review = await load(params);
  if (!review || !(await reviewableProduct(getD1(), review.product_id))) return fail('Not found', 404);
  if (review.customer_id !== gate.viewer.customerId) return fail('Forbidden', 403);
  if (review.hidden) return fail(HIDDEN, 403);

  const json = await readJson(req);
  if (!json.ok) return json.res;
  const b = (json.body ?? {}) as { rating?: unknown; body?: unknown };
  const set: string[] = [];
  const values: (string | number)[] = [];
  if (b.rating !== undefined) {
    const rating = parseRating(b.rating);
    if (!rating) return fail('rating must be 1–5');
    set.push('rating = ?');
    values.push(rating);
  }
  if (b.body !== undefined) {
    const words = parseText(b.body, REVIEW_MAX_LENGTH);
    if ('error' in words) return fail(words.error);
    set.push('body = ?');
    values.push(words.text);
  }
  if (!set.length) return fail('No fields to update');

  await getD1()
    .prepare(`UPDATE product_reviews SET ${set.join(', ')}, edited_at = CURRENT_TIMESTAMP WHERE id = ?`)
    .bind(...values, review.id)
    .run();
  return summaryResponse(review.product_id, gate.viewer);
}

// DELETE: the author (unless a moderator hid it or their reply on it), or an admin. Replies, votes and reports go with it (ON DELETE CASCADE).
export async function DELETE(req: Request, { params }: Ctx) {
  const gate = await reviewWrite(req, { admin: true });
  if (!gate.ok) return gate.res;
  const review = await load(params);
  if (!review) return fail('Not found', 404);
  const { isAdmin, customerId } = gate.viewer;
  if (!isAdmin && review.customer_id !== customerId) return fail('Forbidden', 403);
  if (!isAdmin && review.hidden) return fail(HIDDEN, 403);

  // In one statement, so a hide landing at the same moment still counts.
  const gone = await getD1()
    .prepare(
      `DELETE FROM product_reviews WHERE id = ? AND (? = 1 OR (hidden = 0 AND NOT EXISTS (
         SELECT 1 FROM review_replies rr WHERE rr.review_id = product_reviews.id AND rr.hidden = 1 AND rr.customer_id = product_reviews.customer_id)))
       RETURNING id`
    )
    .bind(review.id, isAdmin ? 1 : 0)
    .first();
  if (!gone && !isAdmin) return fail(HIDDEN_REPLY, 403);
  return summaryResponse(review.product_id, gate.viewer);
}
