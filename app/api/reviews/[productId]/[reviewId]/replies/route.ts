import { getD1 } from '@/lib/db';
import { REPLY_MAX_LENGTH } from '@/lib/review-rules';
import { reviewableProduct } from '@/lib/reviews';
import { fail, parseText, pathId, readJson, reviewWrite, summaryResponse } from '@/lib/review-api';

type Ctx = { params: Promise<{ productId: string; reviewId: string }> };

// POST { body }: the shop (an admin) or the review's author replies. One flat level.
export async function POST(req: Request, { params }: Ctx) {
  const gate = await reviewWrite(req, { admin: true, limit: 'reviewReply' });
  if (!gate.ok) return gate.res;
  const { customerId, isAdmin } = gate.viewer;
  const p = await params;
  const pid = pathId(p.productId);
  const rid = pathId(p.reviewId);
  const db = getD1();
  if (!pid || !rid || !(await reviewableProduct(db, pid))) return fail('Not found', 404);
  const review = await db
    .prepare('SELECT customer_id FROM product_reviews WHERE id = ? AND product_id = ? AND hidden = 0')
    .bind(rid, pid)
    .first<{ customer_id: number }>();
  if (!review) return fail('Not found', 404);
  if (!isAdmin && review.customer_id !== customerId) return fail('Forbidden', 403);

  const json = await readJson(req);
  if (!json.ok) return json.res;
  const words = parseText(((json.body ?? {}) as { body?: unknown }).body, REPLY_MAX_LENGTH);
  if ('error' in words) return fail(words.error);

  // A moderator's hide is durable: the author of a hidden reply cannot just post a new one.
  if (!isAdmin) {
    const hidden = await db
      .prepare('SELECT 1 AS x FROM review_replies WHERE review_id = ? AND customer_id = ? AND hidden = 1 LIMIT 1')
      .bind(rid, customerId)
      .first();
    if (hidden) return fail('Your reply on this review was hidden by a moderator, so you cannot post another.', 409);
  }

  // The shop's replies carry no customer.
  await db
    .prepare('INSERT INTO review_replies (review_id, customer_id, is_owner, body) VALUES (?, ?, ?, ?)')
    .bind(rid, isAdmin ? null : customerId, isAdmin ? 1 : 0, words.text)
    .run();
  return summaryResponse(pid, gate.viewer, 201);
}
