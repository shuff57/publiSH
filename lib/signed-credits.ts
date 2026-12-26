import { siteStatement } from './site-key-db';
// The "Made together" credits' signed messages between a hosted site and publiSH (lib/credits.ts). Both directions use
// the site's own report key (REPORT_KEY, lib/signed-report.ts), and each message opens with its own words, so a
// signature made for the report, the flags, the market pull or a refresh can never pass as one of these:
// - The site asks publiSH, at /api/publish/credits?site=<key>: a GET for its credits (what shows on its pages and its
//   own requests), or a POST to ask a listed maker for a credit on one of its pieces, or to remove one
//   ("publiSH credit request"). The signature covers the method, path, site, time, a one-time nonce and the SHA-256
//   of the body, so a body can't be swapped under a good signature.
// - publiSH answers signed for that request's nonce and the exact body ("publiSH credit answer"), so the site keeps
//   only an answer publiSH made for it.
// publiSH refuses a bad signature (constant time), a time more than SKEW_SEC off, a site not on its board, a nonce it
// has seen, and more than PER_HOUR asks a site an hour (credit_nonces, migration 0111).
//
// Relative imports only (lib/credits.ts is reached from custom-worker.js).
import { bufferToHex, constantTimeEqual } from './auth/hex';
import { hmac, H, SKEW_SEC } from './signed-report';
import { resolveSiteKey, stableSiteKey } from './sites';

export const CREDITS_PATH = '/api/publish/credits';
/** Signed asks a site may make in an hour (its page refreshes, the admin's list, asks and removes). */
export const PER_HOUR = 60;
/** A request body never needs more than this. */
export const MAX_ASK_BODY = 4 * 1024;
/** publiSH's answer never needs more than this; a bigger one is refused before it is read. */
export const MAX_ANSWER = 256 * 1024;

const enc = new TextEncoder();
const sha256 = async (s: string) => bufferToHex(await crypto.subtle.digest('SHA-256', enc.encode(s)));

export const creditRequestMessage = async (method: string, path: string, siteKey: string, ts: string, nonce: string, body: string) =>
  ['publiSH credit request', method.toUpperCase(), path, stableSiteKey(siteKey), ts, nonce, await sha256(body)].join('\n');
export const creditAnswerMessage = (nonce: string, body: string) => ['publiSH credit answer', nonce, body].join('\n');

/** Headers for a site's signed request to publiSH (`body`: '' for the GET). */
export async function signCreditRequest(
  key: string,
  siteKey: string,
  method: 'GET' | 'POST',
  body = '',
  nowSec = Math.floor(Date.now() / 1000)
): Promise<Record<string, string>> {
  const ts = String(nowSec);
  const nonce = bufferToHex(crypto.getRandomValues(new Uint8Array(16)));
  return { [H.ts]: ts, [H.nonce]: nonce, [H.sig]: await hmac(key, await creditRequestMessage(method, CREDITS_PATH, siteKey, ts, nonce, body)) };
}

export type CreditRead = { ok: true; site: string; ts: string; nonce: string; sig: string } | { ok: false; why: 'unsigned' | 'bad_query' | 'stale' };

/** A request's shape, site and time, before any key is looked up (publiSH side). */
export function readCreditRequest(req: Request, nowSec = Math.floor(Date.now() / 1000)): CreditRead {
  const ts = req.headers.get(H.ts) ?? '';
  const nonce = req.headers.get(H.nonce) ?? '';
  const sig = req.headers.get(H.sig) ?? '';
  if (!/^\d{9,12}$/.test(ts) || !/^[0-9a-f]{32}$/.test(nonce) || !/^[0-9a-f]{64}$/.test(sig)) return { ok: false, why: 'unsigned' };
  const url = new URL(req.url);
  const site = url.searchParams.get('site') ?? '';
  const keys = [...url.searchParams.keys()];
  if (!/^[a-z0-9-]{1,63}$/.test(site) || keys.length !== 1 || keys[0] !== 'site') return { ok: false, why: 'bad_query' };
  if (Math.abs(nowSec - Number(ts)) > SKEW_SEC) return { ok: false, why: 'stale' };
  return { ok: true, site: resolveSiteKey(site), ts, nonce, sig };
}

/** Whether the request was signed with `key` for this site, method, path and body. */
export async function checkCreditSignature(req: Request, key: string, r: { site: string; ts: string; nonce: string; sig: string }, body: string): Promise<boolean> {
  const expected = await hmac(key, await creditRequestMessage(req.method, new URL(req.url).pathname, r.site, r.ts, r.nonce, body));
  return constantTimeEqual(r.sig, expected);
}

export const signCreditAnswer = (key: string, nonce: string, body: string) => hmac(key, creditAnswerMessage(nonce, body));

export async function checkCreditAnswer(key: string, nonce: string, body: string, sig: string): Promise<boolean> {
  return /^[0-9a-f]{64}$/.test(sig) && constantTimeEqual(sig, await signCreditAnswer(key, nonce, body));
}

type Db = {
  prepare: (sql: string) => { bind: (...v: unknown[]) => { first: <T>() => Promise<T | null>; run: () => Promise<unknown> } };
};

/** Records a request's nonce the first time publiSH sees it, holding the site's hourly quota in the same statement. */
export async function claimCreditNonce(db: Db, siteKey: string, nonce: string, nowSec = Math.floor(Date.now() / 1000)): Promise<'ok' | 'replay' | 'limited'> {
  const res = (await siteStatement(
    db,
    `INSERT OR IGNORE INTO credit_nonces (nonce, site_key, seen_at)
       SELECT ?, ?site, ? WHERE (SELECT COUNT(*) FROM credit_nonces WHERE site_key = ?site AND seen_at > ?) < ?`,
    nonce, siteKey, nowSec, siteKey, nowSec - 3600, PER_HOUR,
  )
    .run()) as { meta?: { changes?: number } };
  if (res?.meta?.changes) return 'ok';
  const seen = await db.prepare('SELECT 1 AS x FROM credit_nonces WHERE nonce = ?').bind(nonce).first<{ x: number }>();
  return seen ? 'replay' : 'limited';
}
