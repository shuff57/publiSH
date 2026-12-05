// Public data-request form (/privacy/request): export or delete a copy of the data held for an email
// address. The visitor types an address; we email a single-use link to it; only clicking that link
// (a POST, so mail scanners cannot trigger it) creates the privacy_requests row the owner works from
// (docs/RUNBOOK.md section 8). That proves control of the address. Nothing is deleted or sent
// automatically: the owner carries the request out by hand. Migration 0037. Keep
// PRIVACY_CONFIRM_TTL_HOURS (lib/retention.ts) in step with app/privacy/page.tsx.
import { PRIVACY_CONFIRM_TTL_HOURS } from '@/lib/retention';
import { createPrivacyRequest } from '@/lib/privacy-requests';

export const WEB_REQUEST_TYPES = ['export', 'delete'] as const;
export type WebRequestType = (typeof WEB_REQUEST_TYPES)[number];

/** A second link for the same address and type is not sent within this many minutes. */
export const RESEND_AFTER_MINUTES = 60;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function hashToken(token: string): Promise<string> {
  const bytes = new TextEncoder().encode(token);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export type StartResult =
  | { ok: true; status: 'sent' | 'throttled' }
  | { ok: false; status: 400 | 502; error: string };

/**
 * Validates the form and, unless a link for this address and type went out in the last hour, stores a
 * pending request and emails the confirmation link via `send`. 'throttled' means a recent link is
 * still valid (nothing new is sent, so one address cannot be mail-bombed). If the email cannot be
 * sent the pending row is dropped and the visitor can retry.
 */
export async function startPrivacyRequest(
  db: D1Database,
  input: { email?: unknown; type?: unknown; details?: unknown },
  send: (args: { email: string; type: WebRequestType; token: string }) => Promise<boolean>
): Promise<StartResult> {
  const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
  if (!EMAIL_RE.test(email) || email.length > 254) {
    return { ok: false, status: 400, error: 'A valid email is required' };
  }
  if (!WEB_REQUEST_TYPES.includes(input.type as WebRequestType)) {
    return { ok: false, status: 400, error: 'Choose whether you want a copy of your data or want it deleted' };
  }
  const type = input.type as WebRequestType;
  let details: string | null = null;
  if (input.details !== undefined && input.details !== null && input.details !== '') {
    if (typeof input.details !== 'string' || input.details.length > 1000) {
      return { ok: false, status: 400, error: 'Details must be text of at most 1000 characters' };
    }
    details = input.details.trim() || null;
  }

  try {
    await db
      .prepare(`DELETE FROM privacy_request_confirmations WHERE created_at < datetime('now', ?)`)
      .bind(`-${PRIVACY_CONFIRM_TTL_HOURS} hours`)
      .run();
  } catch (err) {
    console.error('[privacy-confirmation] purge failed', err);
  }

  const token = crypto.randomUUID() + crypto.randomUUID().replace(/-/g, '');
  const upserted = await db
    .prepare(
      `INSERT INTO privacy_request_confirmations (email, request_type, details, token_hash, created_at)
       VALUES (?, ?, ?, ?, datetime('now'))
       ON CONFLICT(email, request_type) DO UPDATE SET
         details = excluded.details, token_hash = excluded.token_hash, created_at = excluded.created_at
       WHERE created_at < datetime('now', ?)
       RETURNING id`
    )
    .bind(email, type, details, await hashToken(token), `-${RESEND_AFTER_MINUTES} minutes`)
    .all<{ id: number }>();
  if (upserted.results.length === 0) return { ok: true, status: 'throttled' };

  let sent = false;
  try {
    sent = await send({ email, type, token });
  } catch {
    sent = false;
  }
  if (!sent) {
    try {
      await db
        .prepare(`DELETE FROM privacy_request_confirmations WHERE id = ?`)
        .bind(upserted.results[0].id)
        .run();
    } catch (err) {
      console.error('[privacy-confirmation] failed to drop unsent request', err);
    }
    return { ok: false, status: 502, error: 'We couldn’t send the confirmation email. Please try again in a few minutes.' };
  }
  return { ok: true, status: 'sent' };
}

export type ConfirmResult =
  | { ok: true; id: number; email: string; type: WebRequestType; details: string | null; duplicate: boolean; receivedAt: string }
  | { ok: false };

/**
 * Redeems a link (single use, expires after PRIVACY_CONFIRM_TTL_HOURS) and logs the request with
 * source 'web', dated the day the form was submitted. If an open request of the same type already exists for the address, no second row is
 * created (duplicate: true, id of the existing one) so repeat clicks or repeat forms cannot pile up.
 */
export async function confirmPrivacyRequest(
  db: D1Database,
  token: string,
  now: number = Date.now()
): Promise<ConfirmResult> {
  if (token.length < 32 || token.length > 100) return { ok: false };
  const row = await db
    .prepare(
      `DELETE FROM privacy_request_confirmations
        WHERE token_hash = ? AND created_at >= datetime('now', ?)
        RETURNING email, request_type, details, token_hash, created_at`
    )
    .bind(await hashToken(token), `-${PRIVACY_CONFIRM_TTL_HOURS} hours`)
    .first<{
      email: string;
      request_type: WebRequestType;
      details: string | null;
      token_hash: string;
      created_at: string;
    }>();
  if (!row) return { ok: false };

  try {
    return await logConfirmedRequest(db, row, now);
  } catch (err) {
    // The link is single use, but a database fault while logging must not cost the requester their
    // request: put the pending row back (same hash and submission time) so the same link works again.
    try {
      await db
        .prepare(
          `INSERT OR IGNORE INTO privacy_request_confirmations (email, request_type, details, token_hash, created_at)
           VALUES (?, ?, ?, ?, ?)`
        )
        .bind(row.email, row.request_type, row.details, row.token_hash, row.created_at)
        .run();
    } catch (restoreErr) {
      console.error('[privacy-confirmation] failed to restore link after error', restoreErr);
    }
    throw err;
  }
}

async function logConfirmedRequest(
  db: D1Database,
  row: { email: string; request_type: WebRequestType; details: string | null; created_at: string },
  now: number
): Promise<ConfirmResult> {

  const existing = await db
    .prepare(
      `SELECT id FROM privacy_requests WHERE lower(email) = ? AND request_type = ? AND status = 'open' ORDER BY id LIMIT 1`
    )
    .bind(row.email, row.request_type)
    .first<{ id: number }>();
  const base = { email: row.email, type: row.request_type, details: row.details, receivedAt: row.created_at.slice(0, 10) };
  if (existing) return { ok: true, id: existing.id, duplicate: true, ...base };

  const created = await createPrivacyRequest(
    db,
    // The 45 days count from the day the form was submitted (the confirmation row's created_at, UTC),
    // not from the click, so waiting to click never delays the due date.
    { email: row.email, type: row.request_type, details: row.details, receivedAt: row.created_at.slice(0, 10) },
    now,
    'web'
  );
  if (!created.ok) throw new Error(created.error);
  return { ok: true, id: created.id, duplicate: false, ...base };
}
