// The platform owner locks a hosted site's policy wording from publiSH's owner board (Admin → Policies, slice 3 of
// docs/policy-picker-design.md). The board lives on publiSH's Worker and cannot reach a hosted site's database, so
// it asks the site over a SIGNED POST /api/publish/policy-lock, built like the monthly report's request
// (lib/signed-report.ts) and signed with the same per-site key (the site's secret REPORT_KEY, derived from
// PUBLISH_REPORT_SECRET). What keeps a report signature from opening a lock, and the other way round:
//   - the message starts with its own words ("publiSH policy lock request"), the answer likewise,
//   - it signs the method, path, site key, a SHA-256 of the exact body, the time and a one-time nonce,
//   - the site refuses a bad signature (constant-time compare), a time more than 60 seconds off, a nonce it has
//     seen and more than PER_HOUR a hour (its own table, policy_lock_requests, migration 0082).
// The answer is signed too, bound to the request's nonce and the exact body. It holds only the lock and its kind.
// Relative imports only: it runs on publiSH's Worker and on every client site's.
import { bufferToHex, constantTimeEqual } from './auth/hex';
import { BUSINESS_KINDS, isBusinessKind, type BusinessKind } from './privacy-kinds';
import { H, hmac, MIN_KEY, siteReportKey, SKEW_SEC } from './signed-report';
import { stableSiteKey } from './sites';

export const POLICY_LOCK_PATH = '/api/publish/policy-lock';
export const PER_HOUR = 120;
export const MAX_BODY = 512;

/** The two things publiSH can ask: how the site's wording stands, or lock it to a pack (null lifts the lock). */
export type LockRequest = { op: 'read' } | { op: 'lock'; kind: BusinessKind | null };

/** What the site answers. `by` says where a lock is set: 'code' (lib/sites.ts, lifted by a deploy) or 'owner' (this button). */
export interface LockState {
  locked: BusinessKind | null;
  by: 'code' | 'owner' | null;
  /** The wording the site shows right now, and what it would show without the lock. */
  shown: BusinessKind;
  underlying: BusinessKind;
}

const enc = new TextEncoder();
const sha256 = async (text: string) => bufferToHex(await crypto.subtle.digest('SHA-256', enc.encode(text)));

export const lockRequestMessage = (method: string, path: string, siteKey: string, bodyHash: string, ts: string, nonce: string) =>
  ['publiSH policy lock request', method.toUpperCase(), path, stableSiteKey(siteKey), bodyHash, ts, nonce].join('\n');
export const lockResponseMessage = (nonce: string, body: string) => ['publiSH policy lock answer', nonce, body].join('\n');

/** Headers for publiSH's signed POST of `body` (the exact JSON text sent) to site `siteKey`. */
export async function signLockRequest(key: string, siteKey: string, body: string, nowSec = Math.floor(Date.now() / 1000)): Promise<Record<string, string>> {
  const ts = String(nowSec);
  const nonce = bufferToHex(crypto.getRandomValues(new Uint8Array(16)));
  return { [H.ts]: ts, [H.nonce]: nonce, [H.sig]: await hmac(key, lockRequestMessage('POST', POLICY_LOCK_PATH, siteKey, await sha256(body), ts, nonce)) };
}

export type LockCheck = { ok: true; nonce: string; request: LockRequest } | { ok: false; why: 'unsigned' | 'bad_body' | 'stale' | 'bad_signature' };

/** What the body may say: exactly {op:'read'} or {op:'lock', kind: pack | null}, nothing else. */
export function readLockRequest(text: string): LockRequest | null {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const keys = Object.keys(o).sort().join(',');
  if (o.op === 'read' && keys === 'op') return { op: 'read' };
  if (o.op === 'lock' && keys === 'kind,op' && (o.kind === null || isBusinessKind(o.kind))) return { op: 'lock', kind: o.kind };
  return null;
}

/** Checks a request's headers, body size, signature and time (the nonce's first use is the caller's: claimLockNonce). */
export async function checkLockRequest(req: Request, bodyText: string, key: string, siteKey: string, nowSec = Math.floor(Date.now() / 1000)): Promise<LockCheck> {
  const ts = req.headers.get(H.ts) ?? '';
  const nonce = req.headers.get(H.nonce) ?? '';
  const sig = req.headers.get(H.sig) ?? '';
  if (key.length < MIN_KEY || !/^\d{9,12}$/.test(ts) || !/^[0-9a-f]{32}$/.test(nonce) || !/^[0-9a-f]{64}$/.test(sig)) return { ok: false, why: 'unsigned' };
  if (Math.abs(nowSec - Number(ts)) > SKEW_SEC) return { ok: false, why: 'stale' };
  const url = new URL(req.url);
  const expected = await hmac(key, lockRequestMessage(req.method, url.pathname, siteKey, await sha256(bodyText), ts, nonce));
  if (!constantTimeEqual(sig, expected)) return { ok: false, why: 'bad_signature' };
  const request = bodyText.length <= MAX_BODY ? readLockRequest(bodyText) : null;
  return request ? { ok: true, nonce, request } : { ok: false, why: 'bad_body' };
}

export const signLockResponse = (key: string, nonce: string, body: string) => hmac(key, lockResponseMessage(nonce, body));

export async function checkLockResponse(key: string, nonce: string, body: string, sig: string): Promise<boolean> {
  return /^[0-9a-f]{64}$/.test(sig) && constantTimeEqual(sig, await signLockResponse(key, nonce, body));
}

/** An answer's body, read strictly; null if it is anything else. */
export function readLockState(text: string): LockState | null {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const lockedOk = o.locked === null || isBusinessKind(o.locked);
  const byOk = o.by === null || o.by === 'code' || o.by === 'owner';
  if (!lockedOk || !byOk || !isBusinessKind(o.shown) || !isBusinessKind(o.underlying) || (o.locked === null) !== (o.by === null)) return null;
  return { locked: o.locked as BusinessKind | null, by: o.by as LockState['by'], shown: o.shown, underlying: o.underlying };
}

type Db = {
  prepare: (sql: string) => { bind: (...v: unknown[]) => { first: <T>() => Promise<T | null>; run: () => Promise<unknown> } };
};

/** Records a nonce the first time it is seen, holding the hour's quota in the same statement. */
export async function claimLockNonce(db: Db, nonce: string, nowSec = Math.floor(Date.now() / 1000)): Promise<'ok' | 'replay' | 'limited'> {
  await db.prepare('DELETE FROM policy_lock_requests WHERE seen_at < ?').bind(nowSec - 3600).run();
  const res = (await db
    .prepare(`INSERT OR IGNORE INTO policy_lock_requests (nonce, seen_at) SELECT ?, ? WHERE (SELECT COUNT(*) FROM policy_lock_requests) < ?`)
    .bind(nonce, nowSec, PER_HOUR)
    .run()) as { meta?: { changes?: number } };
  if (res?.meta?.changes) return 'ok';
  const seen = await db.prepare('SELECT 1 AS x FROM policy_lock_requests WHERE nonce = ?').bind(nonce).first<{ x: number }>();
  return seen ? 'replay' : 'limited';
}

export const LOCK_KINDS = BUSINESS_KINDS;

// ---- publiSH's side: ask a site ------------------------------------------------------------------------

export type Asked = { ok: true; state: LockState; changed?: boolean } | { ok: false; why: 'no_secret' | 'refused' | 'busy' | 'unsigned' | 'unreadable' | 'unreachable'; error?: string };

export const ASK_WHY: Record<Exclude<Asked, { ok: true }>['why'], string> = {
  no_secret: 'Locking is off: PUBLISH_REPORT_SECRET is not set on publiSH yet.',
  refused: 'The site refused (its REPORT_KEY may not be set yet, or it has not been deployed with policy locking).',
  busy: 'The site has answered its hourly number of lock requests. Try again in an hour.',
  unsigned: 'The site’s answer was not signed with its key.',
  unreadable: 'The site’s answer could not be read.',
  unreachable: 'The site did not answer.',
};

/** One signed call to a site. `master` is publiSH's PUBLISH_REPORT_SECRET; the site's key is derived from it. */
export async function askSite(baseUrl: string, siteKey: string, request: LockRequest, master: string | null, fetcher: typeof fetch = fetch): Promise<Asked> {
  if (!master) return { ok: false, why: 'no_secret' };
  try {
    const key = await siteReportKey(master, siteKey);
    const body = JSON.stringify(request);
    const headers = await signLockRequest(key, siteKey, body);
    const res = await fetcher(`${baseUrl.replace(/\/$/, '')}${POLICY_LOCK_PATH}`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body,
      redirect: 'manual',
      signal: AbortSignal.timeout(8000),
    });
    const text = await res.text();
    if (res.status === 429) return { ok: false, why: 'busy' };
    if (res.status === 409 || res.status === 403) {
      // The site understood and said no (a lock set in its code): a signed answer carries the reason.
      if (await checkLockResponse(key, headers[H.nonce], text, res.headers.get(H.sig) ?? '')) {
        const e = (JSON.parse(text) as { error?: unknown }).error;
        return { ok: false, why: 'refused', error: typeof e === 'string' ? e.slice(0, 300) : undefined };
      }
      return { ok: false, why: 'refused' };
    }
    if (!res.ok) return { ok: false, why: 'refused' };
    if (!(await checkLockResponse(key, headers[H.nonce], text, res.headers.get(H.sig) ?? ''))) return { ok: false, why: 'unsigned' };
    const parsed = JSON.parse(text) as Record<string, unknown>;
    const state = readLockState(JSON.stringify({ locked: parsed.locked, by: parsed.by, shown: parsed.shown, underlying: parsed.underlying }));
    return state ? { ok: true, state, changed: typeof parsed.changed === 'boolean' ? parsed.changed : undefined } : { ok: false, why: 'unreadable' };
  } catch {
    return { ok: false, why: 'unreachable' };
  }
}
