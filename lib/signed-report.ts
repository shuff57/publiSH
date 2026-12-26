// The monthly report's numbers travel from a client site to publiSH over a SIGNED request (marketing plan,
// Phase 0): GET /api/publish/report?month=YYYY-MM. Unlike /api/publish/views (one public number for a trial),
// a report must never be public, so the site answers only a request signed with its own key.
//
// Keys, like the preview password's (lib/preview-password.ts), but from a master of their own:
// - publiSH holds PUBLISH_REPORT_SECRET (a new secret, set only on publiSH's Worker; PUBLISH_HANDOFF_SECRET is
//   not reused). It derives each site's key: HMAC(master, "report:" + site key).
// - Each site holds only its own key, the secret REPORT_KEY (scripts/report-key.ts sets it). A key leaked
//   from one site opens no other site.
// The request signs method, path, site key, MONTH, time and a one-time nonce. The site refuses a bad
// signature (compared in constant time), a time more than 60 seconds off, a nonce it has seen, and more
// than PER_HOUR a hour (its own table, report_requests, so it never uses up the preview password's quota).
// The answer is signed too, bound to the request's nonce and the exact body. Aggregate numbers only.
import { bufferToHex, constantTimeEqual } from './auth/hex';
import { stableSiteKey } from './sites';
import { siteContactScope } from './publish-login-sites';

export const REPORT_PATH = '/api/publish/report';
export const SKEW_SEC = 60;
export const PER_HOUR = 30;
export const MIN_KEY = 32;
export const H = { ts: 'x-publish-ts', nonce: 'x-publish-nonce', sig: 'x-publish-sig' } as const;
export const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;

const enc = new TextEncoder();
export async function hmac(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return bufferToHex(await crypto.subtle.sign('HMAC', key, enc.encode(message)));
}

/** One site's key, derived by publiSH from PUBLISH_REPORT_SECRET. */
// stableSiteKey: a renamed site keeps the key its REPORT_KEY secret was made with (lib/sites.ts stableKey).
export const siteReportKey = (master: string, siteKey: string) => hmac(master, `report:${stableSiteKey(siteKey)}`);

/**
 * The site's own key (secret REPORT_KEY), or null when it has none, a short one, or another secret on the same
 * Worker pasted in its place (PUBLISH_REPORT_SECRET, or the site's own handoff value). Best effort: a site holds
 * neither publiSH's report master nor its handoff master (lib/handoff-secret.ts), so a pasted master can't be
 * recognised here.
 */
export function ownReportKey(env: Record<string, unknown>, fallback?: Record<string, unknown>): string | null {
  const scoped = siteContactScope(env, fallback).active;
  const name = scoped ? 'PUBLISH_STAGING_REPORT_KEY' : 'REPORT_KEY';
  const read = (source: Record<string, unknown> | undefined) => {
    const k = typeof source?.[name] === 'string' ? source[name] as string : '';
    for (const values of [env, fallback]) for (const masterName of ['PUBLISH_REPORT_SECRET', 'PUBLISH_STAGING_REPORT_SECRET', 'PUBLISH_HANDOFF_SECRET']) {
      const master = typeof values?.[masterName] === 'string' ? values[masterName] as string : '';
      if (master && constantTimeEqual(k, master)) return null;
    }
    return k.length >= MIN_KEY ? k : null;
  };
  // In scope, a present but invalid Cloudflare key fails closed; it cannot fall back to the live key.
  if (scoped && env[name] !== undefined) return read(env);
  return read(env) ?? read(fallback);
}

export const requestMessage = (method: string, path: string, siteKey: string, month: string, ts: string, nonce: string) =>
  ['publiSH report request', method.toUpperCase(), path, stableSiteKey(siteKey), month, ts, nonce].join('\n');
export const responseMessage = (nonce: string, body: string) => ['publiSH report answer', nonce, body].join('\n');

/** Headers for publiSH's signed GET of site `siteKey`'s report for `month`. */
export async function signReportRequest(key: string, siteKey: string, month: string, nowSec = Math.floor(Date.now() / 1000)): Promise<Record<string, string>> {
  const ts = String(nowSec);
  const nonce = bufferToHex(crypto.getRandomValues(new Uint8Array(16)));
  return { [H.ts]: ts, [H.nonce]: nonce, [H.sig]: await hmac(key, requestMessage('GET', REPORT_PATH, siteKey, month, ts, nonce)) };
}

export type Check = { ok: true; nonce: string; month: string } | { ok: false; why: 'unsigned' | 'bad_month' | 'stale' | 'bad_signature' };

/** Checks a request's month, signature and time (the nonce's first use is the caller's: claimReportNonce). */
export async function checkReportRequest(req: Request, key: string, siteKey: string, nowSec = Math.floor(Date.now() / 1000)): Promise<Check> {
  const ts = req.headers.get(H.ts) ?? '';
  const nonce = req.headers.get(H.nonce) ?? '';
  const sig = req.headers.get(H.sig) ?? '';
  if (!/^\d{9,12}$/.test(ts) || !/^[0-9a-f]{32}$/.test(nonce) || !/^[0-9a-f]{64}$/.test(sig)) return { ok: false, why: 'unsigned' };
  const url = new URL(req.url);
  const month = url.searchParams.get('month') ?? '';
  if (!MONTH.test(month) || [...url.searchParams.keys()].some((k) => k !== 'month')) return { ok: false, why: 'bad_month' };
  if (Math.abs(nowSec - Number(ts)) > SKEW_SEC) return { ok: false, why: 'stale' };
  const expected = await hmac(key, requestMessage(req.method, url.pathname, siteKey, month, ts, nonce));
  return constantTimeEqual(sig, expected) ? { ok: true, nonce, month } : { ok: false, why: 'bad_signature' };
}

export const signReportResponse = (key: string, nonce: string, body: string) => hmac(key, responseMessage(nonce, body));

export async function checkReportResponse(key: string, nonce: string, body: string, sig: string): Promise<boolean> {
  return /^[0-9a-f]{64}$/.test(sig) && constantTimeEqual(sig, await signReportResponse(key, nonce, body));
}

type Db = {
  prepare: (sql: string) => { bind: (...v: unknown[]) => { first: <T>() => Promise<T | null>; run: () => Promise<unknown> } };
};

/** Records a nonce the first time it is seen, holding the hour's quota in the same statement. */
export async function claimReportNonce(db: Db, nonce: string, nowSec = Math.floor(Date.now() / 1000)): Promise<'ok' | 'replay' | 'limited'> {
  await db.prepare('DELETE FROM report_requests WHERE seen_at < ?').bind(nowSec - 3600).run();
  const res = (await db
    .prepare(`INSERT OR IGNORE INTO report_requests (nonce, seen_at) SELECT ?, ? WHERE (SELECT COUNT(*) FROM report_requests) < ?`)
    .bind(nonce, nowSec, PER_HOUR)
    .run()) as { meta?: { changes?: number } };
  if (res?.meta?.changes) return 'ok';
  const seen = await db.prepare('SELECT 1 AS x FROM report_requests WHERE nonce = ?').bind(nonce).first<{ x: number }>();
  return seen ? 'replay' : 'limited';
}
