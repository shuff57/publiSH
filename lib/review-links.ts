// Asking for reviews on Google (marketing plan, Phase 0). The client's Google review link (from their Google
// Business Profile, "Ask for reviews") is kept with the Get started answers (lib/site-profile.ts) and set
// there or on Admin → Reviews. It is offered in three places:
// - the order review email and the Guest Book form, next to the site's own review (lib/review-requests.ts,
//   app/review/[token]);
// - one email the day after a class, to everyone who booked it (sendClassReviewRequests, daily cron);
// - "Send a review link" on a person in Admin → Contacts (sendReviewLink), at most once a month each.
//
// Rules this code keeps (Google's review policy; the FTC rule on consumer reviews, 16 CFR 465):
// - The same request to everyone. Nothing asks how it went first, so nobody is sent to Google only after a
//   good answer (no "review gating"), and nothing is offered in return (no discount, no code, no gift).
// - The link goes straight to Google's own review page; the site never sees or filters what is written.
// Runs in the Worker's cron too: relative imports only.
import { googleReviewRequest } from './email/templates/guest-book';
import { site } from './site';
import { normalizeGoogleReview } from './review-link-url';

export { normalizeGoogleReview };

interface Binding {
  send(message: { from: { email: string; name?: string }; to: string; subject: string; text: string; html: string }): Promise<unknown>;
}
export interface ReviewLinkEnv {
  EMAIL?: Binding;
}

/** "Send a review link" waits this long before the same person can be asked again. */
export const REVIEW_LINK_EVERY_DAYS = 30;
const MAX_PER_RUN = 50;

const parse = (s: unknown): Record<string, unknown> | null => {
  try {
    const v = typeof s === 'string' ? JSON.parse(s) : null;
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

/** The site's Google review link, or null when it has none. */
export async function getGoogleReviewLink(db: D1Database): Promise<string | null> {
  try {
    const row = await db.prepare('SELECT data FROM site_profile WHERE id = 1').first<{ data: string }>();
    return normalizeGoogleReview(parse(row?.data)?.googleReview) || null;
  } catch {
    return null;
  }
}

/** Saves the link with the Get started answers, keeping every other answer as it is. */
export async function saveGoogleReviewLink(db: D1Database, url: string): Promise<void> {
  const row = await db.prepare('SELECT data FROM site_profile WHERE id = 1').first<{ data: string }>();
  const data = { ...(parse(row?.data) ?? {}), googleReview: url };
  await db
    .prepare(
      `INSERT INTO site_profile (id, data, updated_at) VALUES (1, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = CURRENT_TIMESTAMP`
    )
    .bind(JSON.stringify(data))
    .run();
}

const firstName = (name: string | null | undefined) => (name ?? '').trim().split(/\s+/)[0]?.slice(0, 30) ?? '';

async function logEmail(db: D1Database, kind: string, to: string, ok: boolean, error: string | null) {
  await db
    .prepare('INSERT INTO email_log (kind, to_email, order_id, success, error) VALUES (?, ?, NULL, ?, ?)')
    .bind(kind, to, ok ? 1 : 0, error)
    .run()
    .catch(() => {});
}

async function send(env: ReviewLinkEnv, to: string, content: { subject: string; text: string; html: string }): Promise<string | null> {
  try {
    await env.EMAIL!.send({ from: { ...site().emailFrom }, to, subject: content.subject, text: content.text, html: content.html });
    return null;
  } catch (err) {
    return err instanceof Error ? `${err.name}: ${err.message}`.slice(0, 500) : String(err);
  }
}

/**
 * Daily: one email to each booking whose class (a course: its last date) ended at least 12 hours ago and
 * at most 7 days ago, asking for a review on Google. Only while the site has a Google review link.
 * Every booking that wasn't cancelled is asked the same way, once.
 */
export async function sendClassReviewRequests(db: D1Database, env: ReviewLinkEnv): Promise<{ sent: number; failed: number; reason?: string }> {
  if (!site().classes) return { sent: 0, failed: 0, reason: 'classes off' };
  if (!env.EMAIL) return { sent: 0, failed: 0, reason: 'EMAIL binding missing' };
  const link = await getGoogleReviewLink(db);
  if (!link) return { sent: 0, failed: 0, reason: 'no Google review link' };
  const { results } = await db
    .prepare(
      `SELECT b.id, b.name, b.email, c.name AS class_name FROM bookings b JOIN classes c ON c.id = b.class_id
        WHERE b.status = 'booked' AND b.review_requested_at IS NULL AND b.scrubbed_at IS NULL AND b.email NOT LIKE '%@deleted.invalid'
          AND (SELECT MAX(d.ends_at) FROM class_dates d
                WHERE d.cancelled_at IS NULL AND (d.id = b.date_id OR (b.date_id IS NULL AND d.class_id = b.class_id)))
              BETWEEN datetime('now', '-7 days') AND datetime('now', '-12 hours')
        ORDER BY b.id LIMIT ${MAX_PER_RUN}`
    )
    .all<{ id: number; name: string; email: string; class_name: string }>();
  let sent = 0;
  let failed = 0;
  for (const b of results ?? []) {
    // Claim it first, so a retry or an overlapping run can never send twice.
    const claim = await db.prepare('UPDATE bookings SET review_requested_at = CURRENT_TIMESTAMP WHERE id = ? AND review_requested_at IS NULL').bind(b.id).run();
    if ((claim.meta?.changes ?? 0) !== 1) continue;
    const error = await send(env, b.email, googleReviewRequest({ firstName: firstName(b.name), what: b.class_name, reviewUrl: link }));
    if (error) failed++;
    else sent++;
    await logEmail(db, 'review_request_class', b.email, !error, error);
  }
  return { sent, failed };
}

export type SendLinkResult = { ok: true } | { ok: false; status: number; error: string };
/** Sends one email and records it in email_log as kind 'review_link' (lib/email/transport.ts sendEmail); an error or null. */
export type Deliver = (content: { subject: string; text: string; html: string }) => Promise<string | null>;

/** Admin → Contacts: "Send a review link" to one person, at most once in REVIEW_LINK_EVERY_DAYS. */
export async function sendReviewLink(db: D1Database, deliver: Deliver, email: string, name: string | null): Promise<SendLinkResult> {
  const link = await getGoogleReviewLink(db);
  if (!link) return { ok: false, status: 409, error: 'Add your Google review link on the Reviews page first.' };
  const recent = await db
    .prepare(
      `SELECT created_at FROM email_log WHERE kind IN ('review_link', 'review_request_class') AND success = 1 AND lower(to_email) = ?
         AND created_at > datetime('now', '-${REVIEW_LINK_EVERY_DAYS} days') ORDER BY created_at DESC LIMIT 1`
    )
    .bind(email.toLowerCase())
    .first<{ created_at: string }>();
  if (recent) return { ok: false, status: 409, error: `They were sent a review link on ${recent.created_at.slice(0, 10)}. You can send another ${REVIEW_LINK_EVERY_DAYS} days after that.` };
  const error = await deliver(googleReviewRequest({ firstName: firstName(name), what: null, reviewUrl: link }));
  return error ? { ok: false, status: 502, error: 'The email could not be sent. Try again later.' } : { ok: true };
}
