// The email list behind the page builder's "Email sign-up" section (decided 2026-12-08). publiSH only
// collects and confirms addresses: the owner downloads the list from Admin → Contacts and sends with
// their own mail service, which the privacy policy covers as "an email service".
//
// Double opt-in, the same way the data-request form proves an address (lib/privacy-confirmation.ts):
// the form stores a pending row and emails a link; only the link's POST (so mail scanners cannot)
// puts the address on the list. The answer to the form is the same whether or not the address is
// already on the list, so the form cannot be used to find out who is. Every confirmation email also
// carries a "leave the list" link, which deletes the row. Migration 0058.
import { hashToken } from '@/lib/privacy-confirmation';
import { NEWSLETTER_CONFIRM_TTL_DAYS } from '@/lib/retention';
import { normEmail } from '@/lib/contacts';

/** Shown instead of signing up where no real list is kept: a client's preview, publiSH's demos. */
export const NOT_HERE = 'This is a preview: email sign-up starts working when the site launches.';

/** A second confirmation email for the same address is not sent within this many minutes. */
export const NEWSLETTER_RESEND_MINUTES = 60;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const newToken = () => crypto.randomUUID() + crypto.randomUUID().replace(/-/g, '');

export type JoinResult = { ok: true } | { ok: false; status: 400 | 502; error: string };

/**
 * The form: stores or refreshes a pending sign-up and emails the confirmation link via `send`.
 * Says ok without sending when the address is already on the list or a link went out in the last
 * hour (nothing tells the visitor which). If the email cannot be sent, a new pending row is dropped.
 */
export async function joinList(
  db: D1Database,
  input: { email?: unknown; page?: unknown },
  send: (args: { email: string; confirmToken: string; leaveToken: string }) => Promise<boolean>
): Promise<JoinResult> {
  const email = normEmail(typeof input.email === 'string' ? input.email : '');
  if (!EMAIL_RE.test(email) || email.length > 254) return { ok: false, status: 400, error: 'Type an email address, like name@example.com.' };
  const page = typeof input.page === 'string' && /^\/[\w\-./]{0,200}$/.test(input.page) ? input.page : null;

  const existing = await db
    .prepare('SELECT id, confirmed_at, confirm_sent_at >= datetime(\'now\', ?) AS recent FROM newsletter_subscribers WHERE email = ?')
    .bind(`-${NEWSLETTER_RESEND_MINUTES} minutes`, email)
    .first<{ id: number; confirmed_at: string | null; recent: number | null }>();
  if (existing?.confirmed_at || existing?.recent) return { ok: true };

  const confirmToken = newToken();
  const leaveToken = newToken();
  const [confirmHash, leaveHash] = await Promise.all([hashToken(confirmToken), hashToken(leaveToken)]);
  const row = await db
    .prepare(
      `INSERT INTO newsletter_subscribers (email, confirm_hash, confirm_sent_at, leave_hash, page)
       VALUES (?, ?, datetime('now'), ?, ?)
       ON CONFLICT(email) DO UPDATE SET confirm_hash = excluded.confirm_hash, confirm_sent_at = excluded.confirm_sent_at,
         leave_hash = excluded.leave_hash, page = COALESCE(excluded.page, page)
       WHERE confirmed_at IS NULL
       RETURNING id`
    )
    .bind(email, confirmHash, leaveHash, page)
    .first<{ id: number }>();
  if (!row) return { ok: true };

  let sent = false;
  try {
    sent = await send({ email, confirmToken, leaveToken });
  } catch {
    sent = false;
  }
  if (!sent) {
    if (!existing) await db.prepare('DELETE FROM newsletter_subscribers WHERE id = ? AND confirmed_at IS NULL').bind(row.id).run().catch(() => {});
    return { ok: false, status: 502, error: 'We couldn’t send the confirmation email. Please try again in a few minutes.' };
  }
  return { ok: true };
}

/** The confirmation link: puts the address on the list (single use, expires). The address, or null. */
export async function confirmJoin(db: D1Database, token: string): Promise<string | null> {
  if (token.length < 32 || token.length > 100) return null;
  const row = await db
    .prepare(
      `UPDATE newsletter_subscribers SET confirmed_at = datetime('now'), confirm_hash = NULL
        WHERE confirm_hash = ? AND confirmed_at IS NULL AND confirm_sent_at >= datetime('now', ?)
        RETURNING email`
    )
    .bind(await hashToken(token), `-${NEWSLETTER_CONFIRM_TTL_DAYS} days`)
    .first<{ email: string }>();
  return row?.email ?? null;
}

/** The "leave the list" link: deletes the address from the list. True when it was there. */
export async function leaveList(db: D1Database, token: string): Promise<boolean> {
  if (token.length < 32 || token.length > 100) return false;
  const r = await db.prepare('DELETE FROM newsletter_subscribers WHERE leave_hash = ?').bind(await hashToken(token)).run();
  return (r.meta?.changes ?? 0) > 0;
}

/** Admin → Contacts: takes someone off the list (they asked, or the owner's mail service bounced them). */
export async function removeFromList(db: D1Database, email: string): Promise<boolean> {
  const r = await db.prepare('DELETE FROM newsletter_subscribers WHERE email = ?').bind(normEmail(email)).run();
  return (r.meta?.changes ?? 0) > 0;
}

export interface Subscriber {
  email: string;
  joinedAt: string;
  page: string | null;
}

/** Everyone who confirmed, oldest first. */
export async function listSubscribers(db: D1Database): Promise<Subscriber[]> {
  const r = await db
    .prepare('SELECT email, confirmed_at, page FROM newsletter_subscribers WHERE confirmed_at IS NOT NULL ORDER BY confirmed_at, id')
    .all<{ email: string; confirmed_at: string; page: string | null }>()
    .catch(() => ({ results: [] as { email: string; confirmed_at: string; page: string | null }[] }));
  return (r.results ?? []).map((s) => ({ email: s.email, joinedAt: s.confirmed_at, page: s.page }));
}

/** A spreadsheet cell: quoted, and never read as a formula (= + - @ at the start). */
export function csvCell(v: string): string {
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return `"${safe.replace(/"/g, '""')}"`;
}

/** The list as CSV for a mail service's import: email, the day they joined, where they signed up. */
export function subscribersCsv(list: Subscriber[]): string {
  const lines = [['email', 'joined', 'signed_up_on'], ...list.map((s) => [s.email, s.joinedAt.slice(0, 10), s.page ?? ''])];
  return '﻿' + lines.map((l) => l.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

export { listPolicy, docHasSignup, type ListPolicy } from './newsletter-policy';
