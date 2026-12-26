import { getD1 } from '@/lib/db';
import { REVIEW_MAX_LENGTH } from '@/lib/review-rules';
import { reviewableProduct } from '@/lib/reviews';
import { fail, parseRating, parseText, pathId, readJson, reviewViewer, reviewWrite, reviewsOff, summaryResponse } from '@/lib/review-api';
import { hasVerifiedPurchase } from '@/lib/verified-purchase';

type Ctx = { params: Promise<{ productId: string }> };

// GET /api/reviews/[productId]: public; a signed-in viewer's own review and votes are marked.
export async function GET(_req: Request, { params }: Ctx) {
  const off = reviewsOff();
  if (off) return off;
  const id = pathId((await params).productId);
  if (!id || !(await reviewableProduct(getD1(), id))) return fail('Not found', 404);
  return summaryResponse(id, await reviewViewer());
}

// POST /api/reviews/[productId]: { rating, body }. A signed-in customer, one review per product.
export async function POST(req: Request, { params }: Ctx) {
  const gate = await reviewWrite(req, { limit: 'reviewCreate' });
  if (!gate.ok) return gate.res;
  const customerId = gate.viewer.customerId!;
  const db = getD1();
  const id = pathId((await params).productId);
  if (!id || !(await reviewableProduct(db, id))) return fail('Not found', 404);

  const json = await readJson(req);
  if (!json.ok) return json.res;
  const b = (json.body ?? {}) as { rating?: unknown; body?: unknown };
  const rating = parseRating(b.rating);
  if (!rating) return fail('rating must be 1–5');
  const words = parseText(b.body, REVIEW_MAX_LENGTH);
  if ('error' in words) return fail(words.error);

  const verified = await hasVerifiedPurchase(db, customerId, id);
  try {
    await db
      .prepare('INSERT INTO product_reviews (product_id, customer_id, rating, body, verified_purchase) VALUES (?, ?, ?, ?, ?)')
      .bind(id, customerId, rating, words.text, verified ? 1 : 0)
      .run();
  } catch (err) {
    if (!(err instanceof Error && err.message.includes('UNIQUE'))) throw err;
    const mine = await db
      .prepare('SELECT hidden FROM product_reviews WHERE product_id = ? AND customer_id = ?')
      .bind(id, customerId)
      .first<{ hidden: number }>();
    return fail(
      mine?.hidden ? 'Your review of this product was hidden by a moderator.' : 'You already reviewed this product — edit your existing review.',
      409
    );
  }
  return summaryResponse(id, gate.viewer, 201);
}
