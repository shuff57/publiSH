// Daily (custom-worker.js scheduled()): the one Guest Book email per order, 7 days after it was
// delivered or picked up. Orders delivered more than 30 days ago are never emailed (no surprise
// requests after a long gap), and each order is asked once (orders.review_requested_at).
// Runs outside Next.js: relative imports only; the EMAIL binding and site URL come from env.
import { newReviewToken } from './guest-book';
import { reviewRequest } from './email/templates/guest-book';
import { site } from './site';
import { getGoogleReviewLink } from './review-links';

interface Binding {
  send(message: { from: { email: string; name?: string }; to: string; subject: string; text: string; html: string }): Promise<unknown>;
}
export interface ReviewRequestEnv {
  EMAIL?: Binding;
  NEXT_PUBLIC_SITE_URL?: string;
}

const sender = () => ({ ...site().emailFrom });
export const REQUEST_AFTER_DAYS = 7;
const MAX_PER_RUN = 50;

export async function sendReviewRequests(db: D1Database, env: ReviewRequestEnv): Promise<{ sent: number; failed: number; reason?: string }> {
  if (!env.EMAIL) return { sent: 0, failed: 0, reason: 'EMAIL binding missing' };
  const site = (env.NEXT_PUBLIC_SITE_URL ?? '').replace(/\/$/, '');
  if (!/^https:\/\//.test(site)) return { sent: 0, failed: 0, reason: 'NEXT_PUBLIC_SITE_URL not set' };
  const { results } = await db
    .prepare(
      `SELECT o.id, o.review_token, c.name, c.email FROM orders o JOIN customers c ON c.id = o.customer_id
        WHERE o.status = 'delivered' AND o.review_requested_at IS NULL
          AND o.delivered_at <= datetime('now', '-${REQUEST_AFTER_DAYS} days') AND o.delivered_at > datetime('now', '-30 days')
          AND NOT EXISTS (SELECT 1 FROM guest_book g WHERE g.order_id = o.id)
          AND c.email NOT LIKE '%@deleted.invalid'
        ORDER BY o.delivered_at LIMIT ${MAX_PER_RUN}`
    )
    .all<{ id: number; review_token: string | null; name: string | null; email: string }>();
  let sent = 0;
  let failed = 0;
  // The site's Google review link, offered to every buyer alike (lib/review-links.ts).
  const googleUrl = results.length ? await getGoogleReviewLink(db) : null;
  for (const o of results) {
    // Claim the order first, so a retry or an overlapping run can never send twice.
    const token = o.review_token ?? newReviewToken();
    const claim = await db
      .prepare('UPDATE orders SET review_requested_at = CURRENT_TIMESTAMP, review_token = COALESCE(review_token, ?) WHERE id = ? AND review_requested_at IS NULL')
      .bind(token, o.id)
      .run();
    if (claim.meta.changes !== 1) continue;
    const row = await db.prepare('SELECT review_token FROM orders WHERE id = ?').bind(o.id).first<{ review_token: string }>();
    const firstName = (o.name ?? '').trim().split(/\s+/)[0]?.slice(0, 30) ?? '';
    const content = reviewRequest({ firstName, orderId: o.id, reviewUrl: `${site}/review/${row!.review_token}`, googleUrl });
    let ok = true;
    let error: string | null = null;
    try {
      await env.EMAIL.send({ from: sender(), to: o.email, subject: content.subject, text: content.text, html: content.html });
      sent++;
    } catch (err) {
      ok = false;
      failed++;
      error = err instanceof Error ? `${err.name}: ${err.message}`.slice(0, 500) : String(err);
    }
    await db
      .prepare('INSERT INTO email_log (kind, to_email, order_id, success, error) VALUES (?, ?, ?, ?, ?)')
      .bind('review_request', o.email, o.id, ok ? 1 : 0, error)
      .run()
      .catch(() => {});
  }
  return { sent, failed };
}
