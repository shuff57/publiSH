import { siteStatement } from './site-key-db';
// The SEO tracking add-on's monthly results reach publiSH's board over a SIGNED request: a job on our own server reads
// openSEO and sends one client's month (POST /api/publish/seo-results { site, month, ... }; lib/seo-tracking.ts says
// what the body may hold). The board Worker can't reach that server, so the results are pushed, never fetched.
//
// The same shape as the mail-records route (lib/signed-mail-records.ts), with keys of its own:
// - PUBLISH_SEO_SECRET (new, never reused) is set on publiSH's Worker and kept wherever the job keeps secrets.
// - Each site's key is HMAC(master, "seo-results:" + site key). The route derives the key from the site named in the
//   body, so a request signed with another site's key, or with the master itself, fails.
// The request signs a label of its own (so no other signed request can be replayed here), the method, path, site,
// month, time, a one-time nonce and the SHA-256 of the exact body. The route refuses a bad signature (compared in
// constant time), a time more than SKEW_SEC off (and says by how much), a nonce it has seen (seo_push_requests) and
// more than PER_HOUR an hour for one site. No key or signature is ever logged.
import { bufferToHex, constantTimeEqual } from './auth/hex';
import { stableSiteKey } from './sites';

export const SEO_RESULTS_PATH = '/api/publish/seo-results';
export const SKEW_SEC = 60;
export const PER_HOUR = 10;
export const MIN_SECRET = 32;
/** The largest body the route reads. */
export const MAX_BODY = 16 * 1024;
export const H = { ts: 'x-publish-ts', nonce: 'x-publish-nonce', sig: 'x-publish-sig' } as const;

const enc = new TextEncoder();
async function hmac(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return bufferToHex(await crypto.subtle.sign('HMAC', key, enc.encode(message)));
}
const sha256Hex = async (body: string) => bufferToHex(await crypto.subtle.digest('SHA-256', enc.encode(body)));

/** One site's key, derived from PUBLISH_SEO_SECRET. */
export const siteSeoKey = (master: string, siteKey: string) => hmac(master, `seo-results:${stableSiteKey(siteKey)}`);

/**
 * The master from the Worker's env, or null when it is missing, short, or the same as another master pasted in its
 * place (the report's, the handoff's or the mail records'): each signs for its own routes only, so the routes answer 503.
 */
export function seoMaster(env: Record<string, unknown>): string | null {
  const m = typeof env.PUBLISH_SEO_SECRET === 'string' ? env.PUBLISH_SEO_SECRET.trim() : '';
  for (const name of ['PUBLISH_REPORT_SECRET', 'PUBLISH_HANDOFF_SECRET', 'PUBLISH_MAIL_SECRET']) {
    const other = typeof env[name] === 'string' ? (env[name] as string).trim() : '';
    if (other && constantTimeEqual(m, other)) return null;
  }
  return m.length >= MIN_SECRET ? m : null;
}

/** What a request signs: every part that matters, one per line, after a label no other signed request uses. */
export const seoRequestMessage = (method: string, path: string, siteKey: string, month: string, ts: string, nonce: string, bodySha: string) =>
  ['publiSH seo-results request', method.toUpperCase(), path, stableSiteKey(siteKey), month, ts, nonce, bodySha].join('\n');

/** Headers for the job's signed POST of `body` (the exact string sent) for one site and month. */
export async function signSeoResults(siteKeyHex: string, siteKey: string, month: string, body: string, nowSec = Math.floor(Date.now() / 1000)): Promise<Record<string, string>> {
  const ts = String(nowSec);
  const nonce = bufferToHex(crypto.getRandomValues(new Uint8Array(16)));
  return { [H.ts]: ts, [H.nonce]: nonce, [H.sig]: await hmac(siteKeyHex, seoRequestMessage('POST', SEO_RESULTS_PATH, siteKey, month, ts, nonce, await sha256Hex(body))) };
}

export type SeoCheck = { ok: true; nonce: string } | { ok: false; why: 'unsigned' | 'bad_signature' } | { ok: false; why: 'stale'; offBy: number };

/**
 * Checks a request's signature and time against the key for the site the body names (the nonce's first use is the
 * caller's: claimSeoNonce). `body` is the raw text the route read.
 */
export async function checkSeoResults(req: Request, master: string, siteKey: string, month: string, body: string, nowSec = Math.floor(Date.now() / 1000)): Promise<SeoCheck> {
  const ts = req.headers.get(H.ts) ?? '';
  const nonce = req.headers.get(H.nonce) ?? '';
  const sig = req.headers.get(H.sig) ?? '';
  if (!/^\d{9,12}$/.test(ts) || !/^[0-9a-f]{32}$/.test(nonce) || !/^[0-9a-f]{64}$/.test(sig)) return { ok: false, why: 'unsigned' };
  // The sender's clock against ours, in seconds (positive: theirs is behind), so the job can say how far off it is.
  if (Math.abs(nowSec - Number(ts)) > SKEW_SEC) return { ok: false, why: 'stale', offBy: nowSec - Number(ts) };
  const key = await siteSeoKey(master, siteKey);
  const expected = await hmac(key, seoRequestMessage(req.method, new URL(req.url).pathname, siteKey, month, ts, nonce, await sha256Hex(body)));
  return constantTimeEqual(sig, expected) ? { ok: true, nonce } : { ok: false, why: 'bad_signature' };
}

/**
 * Records a nonce the first time it is seen, holding that site's hour's quota in the same statement (called only after
 * the signature checked out, so one site's key can only use up its own quota).
 */
export async function claimSeoNonce(db: D1Database, site: string, nonce: string, nowSec = Math.floor(Date.now() / 1000)): Promise<'ok' | 'replay' | 'limited'> {
  await db.prepare('DELETE FROM seo_push_requests WHERE seen_at < ?').bind(nowSec - 3600).run();
  const res = await siteStatement(db, 'INSERT OR IGNORE INTO seo_push_requests (nonce, site, seen_at) SELECT ?, ?site, ? WHERE (SELECT COUNT(*) FROM seo_push_requests WHERE site = ?site) < ?', nonce, site, nowSec, site, PER_HOUR)
    .run();
  if (res?.meta?.changes) return 'ok';
  const seen = await db.prepare('SELECT 1 AS x FROM seo_push_requests WHERE nonce = ?').bind(nonce).first<{ x: number }>();
  return seen ? 'replay' : 'limited';
}
