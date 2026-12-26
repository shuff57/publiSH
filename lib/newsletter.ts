// The email list behind the page builder's "Email sign-up" section (decided 2026-12-08). The owner can download the
// list from Admin → Contacts, and with the own-mail add-on the site sends to it itself (Admin → Email: campaigns and
// automatic emails, lib/campaign-run.ts). The privacy policy names who sends: the own mail server where the site sends
// itself, otherwise "an email service".
//
// Double opt-in, the same way the data-request form proves an address (lib/privacy-confirmation.ts):
// the form stores a pending row and emails a link; only the link's POST (so mail scanners cannot)
// puts the address on the list. The answer to the form is the same whether or not the address is
// already on the list, so the form cannot be used to find out who is. Every confirmation email also
// carries a "leave the list" link, which deletes the row. Migration 0058.
//
// Leaving (by a link, or removed by hand in Admin → Contacts) also keeps a keyed fingerprint of the address in
// email_suppressed (migration 0087, lib/email-suppression.ts), never the address itself. A bounced or complained
// fingerprint means the form sends no confirmation email (with the same answer); someone who left or was removed can
// rejoin, and confirming deletes their fingerprint.
import { hashToken } from '@/lib/privacy-confirmation';
import { NEWSLETTER_CONFIRM_TTL_DAYS } from '@/lib/retention';
import { normEmail } from '@/lib/contacts';
import { fingerprint, HARD_REASONS, suppressedReason, suppressStatement, type SuppressReason } from '@/lib/email-suppression';

/** Shown instead of signing up where no real list is kept: a client's preview, publiSH's demos. */
export const NOT_HERE = 'This is a preview: email sign-up starts working when the site launches.';

/** A second confirmation email for the same address is not sent within this many minutes. */
export const NEWSLETTER_RESEND_MINUTES = 60;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const newToken = () => crypto.randomUUID() + crypto.randomUUID().replace(/-/g, '');

export type JoinResult = { ok: true } | { ok: false; status: 400 | 502; error: string };

/**
 * The form: stores or refreshes a pending sign-up and emails the confirmation link via `send`.
 * Says ok without sending when the address is already on the list, a link went out in the last
 * hour, or the address bounced or complained (nothing tells the visitor which). If the email cannot be
 * sent, a new pending row is dropped.
 */
export async function joinList(
  db: D1Database,
  input: { email?: unknown; page?: unknown },
  send: (args: { email: string; confirmToken: string; leaveToken: string }) => Promise<boolean>
): Promise<JoinResult> {
  const email = normEmail(typeof input.email === 'string' ? input.email : '');
  if (!EMAIL_RE.test(email) || email.length > 254) return { ok: false, status: 400, error: 'Type an email address, like name@example.com.' };
  const page = typeof input.page === 'string' && /^\/[\w\-./]{0,200}$/.test(input.page) ? input.page : null;

  // Both looked up every time, so a suppressed address costs the same work as one already on the list.
  const [existing, suppressed] = await Promise.all([
    db
      .prepare('SELECT id, confirmed_at, confirm_sent_at >= datetime(\'now\', ?) AS recent FROM newsletter_subscribers WHERE email = ?')
      .bind(`-${NEWSLETTER_RESEND_MINUTES} minutes`, email)
      .first<{ id: number; confirmed_at: string | null; recent: number | null }>(),
    fingerprint(email).then((hash) => suppressedReason(db, hash)),
  ]);
  if (existing?.confirmed_at || existing?.recent) return { ok: true };
  if (suppressed && HARD_REASONS.includes(suppressed)) return { ok: true };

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

/**
 * The confirmation link: puts the address on the list (single use, expires). The address, or null.
 * Rejoining: a left or removed fingerprint is deleted. A bounced or complained address is NOT confirmed, even by an
 * older link sent before the bounce (the form sends none after it): the link answers as expired, and its fingerprint
 * stays. Keeping that mark was the owner's choice on 2026-12-11. Step 2's send-time check is a second line.
 */
export async function confirmJoin(db: D1Database, token: string): Promise<string | null> {
  if (token.length < 32 || token.length > 100) return null;
  const confirmHash = await hashToken(token);
  const pending = await db.prepare('SELECT email FROM newsletter_subscribers WHERE confirm_hash = ? AND confirmed_at IS NULL').bind(confirmHash).first<{ email: string }>();
  if (!pending) return null;
  const hash = await fingerprint(pending.email);
  const row = await db
    .prepare(
      `UPDATE newsletter_subscribers SET confirmed_at = datetime('now'), confirm_hash = NULL, email_hash = ?
        WHERE confirm_hash = ? AND confirmed_at IS NULL AND confirm_sent_at >= datetime('now', ?)
          AND NOT EXISTS (SELECT 1 FROM email_suppressed WHERE email_hash = ? AND reason IN ('bounced', 'complained'))
        RETURNING email`
    )
    .bind(hash, confirmHash, `-${NEWSLETTER_CONFIRM_TTL_DAYS} days`, hash ?? '')
    .first<{ email: string }>();
  if (!row) return null;
  if (hash) await db.prepare(`DELETE FROM email_suppressed WHERE email_hash = ? AND reason IN ('left', 'removed')`).bind(hash).run();
  // The welcome (step 4, lib/campaign-auto.ts), if switched on: queued for the next hourly run, never sent here. Once
  // per person (its sends sit under its template). Its own statement after the confirm: it can never fail the confirm.
  // Only while the address is still confirmed on the list: a leave between the confirm and this insert leaves nothing
  // stored (a leave after it deletes the row with the rest).
  const email = normEmail(row.email);
  await db
    .prepare(
      `INSERT OR IGNORE INTO email_sends (campaign_id, email, leave_hash, status)
       SELECT id, ?, 'queued:' || lower(hex(randomblob(16))), 'queued' FROM email_campaigns
        WHERE kind = 'welcome' AND parent_id IS NULL AND auto_on = 1
          AND EXISTS (SELECT 1 FROM newsletter_subscribers WHERE email = ? AND confirmed_at IS NOT NULL)`
    )
    .bind(email, email)
    .run()
    .catch(() => {});
  return row.email;
}

/**
 * Takes an address off the list for good: its fingerprint is kept (never the address), and its list row and its
 * per-send rows (email_sends, which hold the address) are deleted, in one batch. The fingerprint is added only when
 * the address is on the list. Without a fingerprint key the deletes still happen. True when it was on the list.
 */
export async function dropAddress(db: D1Database, email: string, reason: SuppressReason): Promise<boolean> {
  const addr = normEmail(email);
  const hash = await fingerprint(addr);
  const statements = [
    ...(hash ? [suppressStatement(db, hash, reason, { sql: 'SELECT 1 FROM newsletter_subscribers WHERE email = ?', args: [addr] })] : []),
    db.prepare('DELETE FROM newsletter_subscribers WHERE email = ?').bind(addr),
    // Its send rows, aged ones (fingerprint in place of the address, lib/retention.ts) included.
    db.prepare('DELETE FROM email_sends WHERE email = ? OR email = ?').bind(addr, hash ? `fp:${hash}` : addr),
  ];
  const results = await db.batch(statements);
  return (results[hash ? 1 : 0].meta?.changes ?? 0) > 0;
}

/** The "leave the list" link from a confirmation email: deletes the address, keeps its fingerprint. True when it was there. */
export async function leaveList(db: D1Database, token: string): Promise<boolean> {
  if (token.length < 32 || token.length > 100) return false;
  const row = await db.prepare('SELECT email FROM newsletter_subscribers WHERE leave_hash = ?').bind(await hashToken(token)).first<{ email: string }>();
  return row ? dropAddress(db, row.email, 'left') : false;
}

/** Admin → Contacts: takes someone off the list (they asked, or the owner's mail service bounced them). */
export async function removeFromList(db: D1Database, email: string): Promise<boolean> {
  return dropAddress(db, email, 'removed');
}

/**
 * One address's own claimed send with a fresh leave token (stored hashed), as the hourly run claims each row
 * (lib/campaign-run.ts): status 'sending'. null when this campaign already has a row for the address, so no address is
 * ever given a second token. The hourly run doesn't use this (it enqueues everyone, then claims each row itself).
 */
export async function newSendLeaveToken(db: D1Database, campaignId: number, email: string): Promise<string | null> {
  const token = newToken();
  const row = await db
    .prepare(
      `INSERT INTO email_sends (campaign_id, email, leave_hash, status, sent_at) VALUES (?, ?, ?, 'sending', datetime('now'))
       ON CONFLICT(campaign_id, email) DO NOTHING RETURNING id`
    )
    .bind(campaignId, normEmail(email), await hashToken(token))
    .first<{ id: number }>();
  return row ? token : null;
}

/**
 * One-click leave from a campaign email (RFC 8058): the address leaves the list and is suppressed (left). Unknown,
 * used or malformed tokens do nothing. True when the token was known.
 */
export async function leaveBySend(db: D1Database, token: string): Promise<boolean> {
  if (token.length < 32 || token.length > 100) return false;
  const row = await db.prepare('SELECT email, campaign_id FROM email_sends WHERE leave_hash = ?').bind(await hashToken(token)).first<{ email: string; campaign_id: number }>();
  if (!row) return false;
  // A row past 90 days holds the fingerprint instead of the address (lib/retention.ts ageSendRecords): the list row
  // carries the same fingerprint, so it is found that way. Otherwise both the address and its fingerprint are known.
  const aged = row.email.startsWith('fp:');
  const addr = aged ? null : normEmail(row.email);
  const hash = aged ? row.email.slice(3) : await fingerprint(addr!);
  // Suppressed even if the list row is already gone (a campaign went to them, so they were on it). The campaign's
  // "left" count goes up by one: the send row is deleted, so it can't be counted later. The list row's own send rows
  // go before the list row itself, while it can still be found.
  await db.batch([
    ...(hash ? [suppressStatement(db, hash, 'left')] : []),
    db.prepare('UPDATE email_campaigns SET left_count = left_count + 1 WHERE id = ?').bind(row.campaign_id),
    ...(hash ? [db.prepare('DELETE FROM email_sends WHERE email IN (SELECT email FROM newsletter_subscribers WHERE email_hash = ?)').bind(hash)] : []),
    db.prepare('DELETE FROM newsletter_subscribers WHERE email = ? OR email_hash = ?').bind(addr ?? '', hash ?? ''),
    db.prepare('DELETE FROM email_sends WHERE email = ? OR email = ?').bind(addr ?? row.email, hash ? `fp:${hash}` : row.email),
  ]);
  return true;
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
