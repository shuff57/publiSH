// Log of data requests (privacy page: "Your choices and rights"). The owner enters a request here
// when it arrives by email or from the account page; the 45-day clock runs from received_at.
// Migration 0035. Keep PRIVACY_RESPONSE_DAYS in step with app/privacy/page.tsx and
// app/account/page.tsx.

export const PRIVACY_RESPONSE_DAYS = 45;
export const PRIVACY_REQUEST_TYPES = ['export', 'delete', 'correct', 'other'] as const;
export type PrivacyRequestType = (typeof PRIVACY_REQUEST_TYPES)[number];
/** What they asked for, as an owner says it. */
export const PRIVACY_REQUEST_SAID: Record<PrivacyRequestType, string> = { export: 'A copy of their data', delete: 'Delete their data', correct: 'Correct their data', other: 'Something else' };

export interface PrivacyRequest {
  id: number;
  email: string;
  requestType: PrivacyRequestType;
  details: string | null;
  receivedAt: string;
  status: 'open' | 'done';
  completedAt: string | null;
  completedNote: string | null;
  /** 'web' = submitted on /privacy/request and confirmed from an emailed link; 'admin' = logged by the owner. */
  source: 'web' | 'admin';
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function dueDate(receivedAt: string): string {
  const d = new Date(`${receivedAt}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + PRIVACY_RESPONSE_DAYS);
  return d.toISOString().slice(0, 10);
}

/** Days until the due date (negative once overdue), counted in whole UTC days. */
export function daysLeft(receivedAt: string, now: number = Date.now()): number {
  const due = Date.parse(`${dueDate(receivedAt)}T00:00:00Z`);
  const today = Date.parse(new Date(now).toISOString().slice(0, 10) + 'T00:00:00Z');
  return Math.round((due - today) / 86_400_000);
}

type Failure = { ok: false; status: number; error: string };

export async function createPrivacyRequest(
  db: D1Database,
  input: { email?: unknown; type?: unknown; details?: unknown; receivedAt?: unknown },
  now: number = Date.now(),
  source: 'web' | 'admin' = 'admin'
): Promise<{ ok: true; id: number } | Failure> {
  const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
  if (!EMAIL_RE.test(email) || email.length > 254) return { ok: false, status: 400, error: 'A valid email is required' };
  if (!PRIVACY_REQUEST_TYPES.includes(input.type as PrivacyRequestType)) {
    return { ok: false, status: 400, error: `type must be one of: ${PRIVACY_REQUEST_TYPES.join(', ')}` };
  }
  let details: string | null = null;
  if (input.details !== undefined && input.details !== null) {
    if (typeof input.details !== 'string' || input.details.length > 2000) {
      return { ok: false, status: 400, error: 'details must be text of at most 2000 characters' };
    }
    details = input.details.trim() || null;
  }
  const today = new Date(now).toISOString().slice(0, 10);
  let receivedAt = today;
  if (input.receivedAt !== undefined && input.receivedAt !== null && input.receivedAt !== '') {
    if (
      typeof input.receivedAt !== 'string' ||
      !DATE_RE.test(input.receivedAt) ||
      Number.isNaN(Date.parse(`${input.receivedAt}T00:00:00Z`)) ||
      input.receivedAt > today
    ) {
      return { ok: false, status: 400, error: 'receivedAt must be a past date (YYYY-MM-DD)' };
    }
    receivedAt = input.receivedAt;
  }
  const res = await db
    .prepare(
      `INSERT INTO privacy_requests (email, request_type, details, received_at, source) VALUES (?, ?, ?, ?, ?)
       RETURNING id`
    )
    .bind(email, input.type, details, receivedAt, source)
    .all<{ id: number }>();
  return { ok: true, id: res.results[0].id };
}

export async function completePrivacyRequest(
  db: D1Database,
  id: number,
  note: unknown
): Promise<{ ok: true } | Failure> {
  let text: string | null = null;
  if (note !== undefined && note !== null) {
    if (typeof note !== 'string' || note.length > 2000) {
      return { ok: false, status: 400, error: 'note must be text of at most 2000 characters' };
    }
    text = note.trim() || null;
  }
  const res = await db
    .prepare(
      `UPDATE privacy_requests
          SET status = 'done', completed_at = CURRENT_TIMESTAMP, completed_note = ?
        WHERE id = ? AND status = 'open'`
    )
    .bind(text, id)
    .run();
  if (!res.meta.changes) {
    return { ok: false, status: 404, error: 'Not found, or already done' };
  }
  return { ok: true };
}

export async function listPrivacyRequests(db: D1Database): Promise<PrivacyRequest[]> {
  const { results } = await db
    .prepare(
      `SELECT id, email, request_type, details, received_at, status, completed_at, completed_note, source
         FROM privacy_requests
        ORDER BY (status = 'open') DESC, received_at ASC, id ASC
        LIMIT 500`
    )
    .all<Record<string, unknown>>();
  return results.map((r) => ({
    id: r.id as number,
    email: r.email as string,
    requestType: r.request_type as PrivacyRequestType,
    details: (r.details as string | null) ?? null,
    receivedAt: r.received_at as string,
    status: r.status as 'open' | 'done',
    completedAt: (r.completed_at as string | null) ?? null,
    completedNote: (r.completed_note as string | null) ?? null,
    source: r.source === 'web' ? 'web' : 'admin',
  }));
}

/** The due-date line shown for an open request. */
export function dueLabel(receivedAt: string, now: number = Date.now()): string {
  const left = daysLeft(receivedAt, now);
  const due = dueDate(receivedAt);
  if (left < 0) return `Received ${receivedAt}, due ${due} (OVERDUE by ${-left} days)`;
  return `Received ${receivedAt}, due ${due} (${left} days left)`;
}

/** For the admin page: a missing table (migration 0035 not applied) is a message, not a crash. */
export async function loadPrivacyRequests(
  db: D1Database
): Promise<{ ok: true; requests: PrivacyRequest[] } | { ok: false; error: string }> {
  try {
    return { ok: true, requests: await listPrivacyRequests(db) };
  } catch (err) {
    console.error('[privacy-requests] list failed', err);
    return {
      ok: false,
      error:
        'The privacy_requests table could not be read. Apply migrations 0035_privacy_requests.sql and 0037_privacy_request_confirmations.sql to this database (README "Database migrations"), then reload.',
    };
  }
}
