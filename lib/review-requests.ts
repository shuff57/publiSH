// Daily (custom-worker.js scheduled()): the one Guest Book email per order, N days after it was marked delivered (a
// pickup order is marked delivered when it is collected). Customer tools 1 (migration 0102, lib/service-emails.ts):
// - Off until the client switches it on in Admin → Reviews (a site that already had delivered orders kept it on, 7 days,
//   as before), N = 3 to 30 days (7 by default), in the client's own words with the starter draft to begin with.
// - Once per order (orders.review_requested_at), never for an order delivered so long ago that it was due before the
//   email was switched on, and never more than LATE_DAYS after it was due (no surprise requests after a long gap).
// - Never to someone who pressed "Don't ask me again" (lib/review-optout.ts), nor to an address the email list holds as
//   bounced or complained. FAILS CLOSED: without a usable AUTH_SECRET the opt-outs can't be checked, so nothing is sent.
// A service message about the buyer's own order: it goes on the site's normal order-email path (the EMAIL binding, From
// the site's order address), never the newsletter's sender, and carries no offers.
// Runs outside Next.js: relative imports only; the EMAIL binding, site URL and AUTH_SECRET come from env.
import { newReviewToken } from './guest-book';
import { reviewRequest } from './email/templates/guest-book';
import { site } from './site';
import { getGoogleReviewLink } from './review-links';
import { getServiceEmail } from './service-emails';
import { hasOptedOut, reviewOptoutKey } from './review-optout';
import { fingerprint, HARD_REASONS, suppressedReason, suppressionKey } from './email-suppression';
import { toSql } from './zoned-time';

interface Binding {
  send(message: { from: { email: string; name?: string }; to: string; subject: string; text: string; html: string }): Promise<unknown>;
}
export interface ReviewRequestEnv {
  EMAIL?: Binding;
  NEXT_PUBLIC_SITE_URL?: string;
  AUTH_SECRET?: string;
}

const sender = () => ({ ...site().emailFrom });
/** How long after it was due a review email may still go (a missed run, the site paused for a few days). */
export const LATE_DAYS = 14;
const MAX_PER_RUN = 50;

export type ReviewRunResult = { sent: number; failed: number; skipped: number; reason?: string };

export async function sendReviewRequests(db: D1Database, env: ReviewRequestEnv, now = new Date()): Promise<ReviewRunResult> {
  const none = (reason: string): ReviewRunResult => ({ sent: 0, failed: 0, skipped: 0, reason });
  if (!env.EMAIL) return none('EMAIL binding missing');
  const base = (env.NEXT_PUBLIC_SITE_URL ?? '').replace(/\/$/, '');
  if (!/^https:\/\//.test(base)) return none('NEXT_PUBLIC_SITE_URL not set');
  const settings = await getServiceEmail(db, 'review_request', site().name);
  if (!settings.enabled || !settings.enabledAt) return none('off');
  const secret = String(env.AUTH_SECRET ?? '');
  const optKey = await reviewOptoutKey(secret, site().key);
  const listKey = await suppressionKey(secret, site().key);
  if (!optKey || !listKey) return none('AUTH_SECRET missing: opt-outs cannot be checked');

  const due = `datetime(o.delivered_at, '+' || ? || ' days')`;
  const { results } = await db
    .prepare(
      `SELECT o.id, o.review_token, c.name, c.email FROM orders o JOIN customers c ON c.id = o.customer_id
        WHERE o.status = 'delivered' AND o.review_requested_at IS NULL AND o.delivered_at IS NOT NULL
          -- An order made from a quote (lib/quotes.ts, 0106) has no piece to review in the Guest Book.
          AND o.quote_id IS NULL
          AND ${due} <= ? AND ${due} > ? AND ${due} > ?
          AND NOT EXISTS (SELECT 1 FROM guest_book g WHERE g.order_id = o.id)
          AND c.email NOT LIKE '%@deleted.invalid'
        ORDER BY o.delivered_at LIMIT ${MAX_PER_RUN}`
    )
    .bind(settings.days, toSql(now), settings.days, toSql(new Date(now.getTime() - LATE_DAYS * 86_400_000)), settings.days, settings.enabledAt)
    .all<{ id: number; review_token: string | null; name: string | null; email: string }>();
  let sent = 0;
  let failed = 0;
  let skipped = 0;
  // The site's Google review link, offered to every buyer alike (lib/review-links.ts).
  const googleUrl = results.length ? await getGoogleReviewLink(db) : null;
  for (const o of results) {
    // Claim the order first, so a retry or an overlapping run can never send twice. An opted-out buyer's order is
    // claimed too: it is never asked about, even if they are later happy to be asked.
    const token = o.review_token ?? newReviewToken();
    const claim = await db
      .prepare('UPDATE orders SET review_requested_at = CURRENT_TIMESTAMP, review_token = COALESCE(review_token, ?) WHERE id = ? AND review_requested_at IS NULL')
      .bind(token, o.id)
      .run();
    if (claim.meta.changes !== 1) continue;
    const hard = await suppressedReason(db, await fingerprint(o.email, listKey));
    if ((await hasOptedOut(db, optKey, o.email)) || (hard && HARD_REASONS.includes(hard))) {
      skipped++;
      continue;
    }
    const row = await db.prepare('SELECT review_token FROM orders WHERE id = ?').bind(o.id).first<{ review_token: string }>();
    const firstName = (o.name ?? '').trim().split(/\s+/)[0]?.slice(0, 30) ?? '';
    const t = encodeURIComponent(row!.review_token);
    const content = reviewRequest({
      firstName,
      orderId: o.id,
      reviewUrl: `${base}/review/${t}`,
      stopUrl: `${base}/review/${t}/stop`,
      googleUrl,
      words: settings,
    });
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
  return { sent, failed, skipped };
}
