import { getD1 } from '@/lib/db';
import { reviewableProduct } from '@/lib/reviews';
import { fail, pathId, readJson, reviewWrite, summaryResponse } from '@/lib/review-api';

type Ctx = { params: Promise<{ productId: string; reviewId: string }> };

// POST { value: 1 | -1 | 0 } (0 removes the vote).
export async function POST(req: Request, { params }: Ctx) {
  const gate = await reviewWrite(req, { limit: 'reviewVote' });
  if (!gate.ok) return gate.res;
  const customerId = gate.viewer.customerId!;
  const p = await params;
  const pid = pathId(p.productId);
  const rid = pathId(p.reviewId);
  const db = getD1();
  if (!pid || !rid || !(await reviewableProduct(db, pid))) return fail('Not found', 404);
  if (!(await db.prepare('SELECT 1 AS x FROM product_reviews WHERE id = ? AND product_id = ? AND hidden = 0').bind(rid, pid).first())) {
    return fail('Not found', 404);
  }

  const json = await readJson(req);
  if (!json.ok) return json.res;
  const value = ((json.body ?? {}) as { value?: unknown }).value;
  if (value !== 1 && value !== -1 && value !== 0) return fail('value must be 1, -1, or 0');

  if (value === 0) {
    await db.prepare('DELETE FROM review_votes WHERE review_id = ? AND customer_id = ?').bind(rid, customerId).run();
  } else {
    await db
      .prepare(
        `INSERT INTO review_votes (review_id, customer_id, value) VALUES (?, ?, ?)
         ON CONFLICT(review_id, customer_id) DO UPDATE SET value = excluded.value, created_at = CURRENT_TIMESTAMP`
      )
      .bind(rid, customerId, value)
      .run();
  }
  return summaryResponse(pid, gate.viewer);
}
