import { NextResponse } from 'next/server';
import { getD1 } from '@/lib/db';
import { sendReviewReportAlert } from '@/lib/email/send';
import { checkRateLimit } from '@/lib/rate-limit';
import { reviewableProduct } from '@/lib/reviews';
import { fail, pathId, readJson, reviewWrite } from '@/lib/review-api';

type Ctx = { params: Promise<{ productId: string; reviewId: string }> };

// POST { replyId?: number, reason?: string }: a signed-in customer reports a review, or one reply on it. The report
// is listed on Admin → Reviews and emailed to the shop owner. A repeat by the same person is ignored while their report
// is open; once the shop has dismissed it, it opens again with the new reason, and is emailed at most once a day.
export async function POST(req: Request, { params }: Ctx) {
  const gate = await reviewWrite(req, { limit: 'reviewReport' });
  if (!gate.ok) return gate.res;
  const customerId = gate.viewer.customerId!;

  const json = await readJson(req);
  if (!json.ok) return json.res;
  const b = (json.body ?? {}) as { replyId?: unknown; reason?: unknown };
  // A wrong replyId must not silently retarget the whole review.
  let replyId: number | null = null;
  if (b.replyId !== undefined && b.replyId !== null) {
    if (typeof b.replyId !== 'number' || !Number.isInteger(b.replyId) || b.replyId <= 0) return fail('replyId must be a positive integer');
    replyId = b.replyId;
  }
  const reason = typeof b.reason === 'string' && b.reason.trim() ? b.reason.trim().slice(0, 1000) : null;

  const p = await params;
  const pid = pathId(p.productId);
  const rid = pathId(p.reviewId);
  const db = getD1();
  const product = pid ? await reviewableProduct(db, pid) : null;
  const review =
    product && rid
      ? await db
          .prepare('SELECT customer_id, body FROM product_reviews WHERE id = ? AND product_id = ? AND hidden = 0')
          .bind(rid, product.id)
          .first<{ customer_id: number; body: string }>()
      : null;
  if (!product || !rid || !review) return fail('Not found', 404);

  let excerpt = review.body;
  let authorId: number | null = review.customer_id;
  if (replyId !== null) {
    const reply = await db
      .prepare('SELECT customer_id, body FROM review_replies WHERE id = ? AND review_id = ? AND hidden = 0')
      .bind(replyId, rid)
      .first<{ customer_id: number | null; body: string }>();
    if (!reply) return fail('Not found', 404);
    excerpt = reply.body;
    authorId = reply.customer_id;
  }
  if (authorId === customerId) return fail('You cannot report your own content');

  // Capped per person per day so one account cannot flood the owner's inbox.
  const recent = await db
    .prepare(`SELECT COUNT(*) AS n FROM review_reports WHERE reporter_customer_id = ? AND created_at > datetime('now', '-1 day')`)
    .bind(customerId)
    .first<{ n: number }>();
  if ((recent?.n ?? 0) >= 10) return fail('Too many reports today. Please try again tomorrow.', 429);

  const inserted = await db
    .prepare(
      `INSERT INTO review_reports (review_id, reply_id, reporter_customer_id, reason) VALUES (?, ?, ?, ?)
       ON CONFLICT DO NOTHING RETURNING id`
    )
    .bind(rid, replyId, customerId, reason)
    .first<{ id: number }>();

  // Reported before: only a closed report opens again (counted as today's, so the cap above still holds).
  const reopened = inserted
    ? null
    : await db
        .prepare(
          `UPDATE review_reports SET resolved_at = NULL, reason = ?, created_at = CURRENT_TIMESTAMP
           WHERE review_id = ? AND COALESCE(reply_id, 0) = ? AND reporter_customer_id = ? AND resolved_at IS NOT NULL RETURNING id`
        )
        .bind(reason, rid, replyId ?? 0, customerId)
        .first<{ id: number }>();
  const report = inserted ?? reopened;

  // A repeat of an open report returns no row, so it does not email again. The report is stored either way.
  if (report && (inserted || (await checkRateLimit(db, 'reviewReportAgain', String(report.id))).allowed)) {
    try {
      const sent = await sendReviewReportAlert({
        reportId: report.id,
        reviewId: rid,
        replyId,
        productName: product.name,
        excerpt: excerpt.slice(0, 500),
        reason,
      });
      if (!sent.success) console.error('Review report alert not sent', report.id, sent.error);
    } catch (err) {
      console.error('Review report alert failed', err);
    }
  }
  return NextResponse.json({ success: true, data: { reported: true } });
}
