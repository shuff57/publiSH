import { siteStatement } from './site-key-db';
// The setup-call script sends a client's mail records to publiSH over a SIGNED request (docs/mailbox-records.md):
// POST /api/publish/mail-records { site, domain, records }. It is the only way records reach the board, and it can
// write ONE site's records only (lib/site-mail.ts storeScriptRecords): the site and mail domain the owner already
// saved on the board. It holds no mail server login.
//
// Keys, like the monthly report's (lib/signed-report.ts), from a master of their own:
// - PUBLISH_MAIL_SECRET (new, never reused) is set on publiSH's Worker and kept wherever the script keeps secrets.
// - Each site's key is HMAC(master, "mail-records:" + site key). The route derives the key from the site named in the
//   body, so a request signed with another site's key, or with the master itself, fails.
// The request signs method, path, site, mail domain, time, a one-time nonce and the SHA-256 of the exact body. The
// route refuses a bad signature (compared in constant time), a time more than 60 seconds off (and says by how much), a
// nonce it has seen (its own table, mail_record_requests) and more than PER_HOUR an hour for one site. No key or
// signature is ever logged. Shape agreed with the LeftHandDev coordinator (0667b160), 2026-12-10.
import { bufferToHex, constantTimeEqual } from './auth/hex';
import { stableSiteKey } from './sites';

export const MAIL_RECORDS_PATH = '/api/publish/mail-records';
export const SKEW_SEC = 60;
export const PER_HOUR = 20;
export const MIN_SECRET = 32;
/** The largest body the route reads. */
export const MAX_BODY = 64 * 1024;
export const H = { ts: 'x-publish-ts', nonce: 'x-publish-nonce', sig: 'x-publish-sig' } as const;

const enc = new TextEncoder();
async function hmac(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return bufferToHex(await crypto.subtle.sign('HMAC', key, enc.encode(message)));
}
export const sha256Hex = async (body: string) => bufferToHex(await crypto.subtle.digest('SHA-256', enc.encode(body)));

/** One site's key, derived from PUBLISH_MAIL_SECRET. */
export const siteMailKey = (master: string, siteKey: string) => hmac(master, `mail-records:${stableSiteKey(siteKey)}`);

/** The master from the Worker's env, or null when it is missing or short (the route then answers 503). */
export function mailMaster(env: Record<string, unknown>): string | null {
  const m = typeof env.PUBLISH_MAIL_SECRET === 'string' ? env.PUBLISH_MAIL_SECRET.trim() : '';
  return m.length >= MIN_SECRET ? m : null;
}

/** What a request signs: every part that matters, one per line. */
export const requestMessage = (method: string, path: string, siteKey: string, domain: string, ts: string, nonce: string, bodySha: string) =>
  ['publiSH mail-records request', method.toUpperCase(), path, stableSiteKey(siteKey), domain, ts, nonce, bodySha].join('\n');

/** Headers for the script's signed POST of `body` (the exact string sent) for one site and mail domain. */
export async function signMailRecords(siteKeyHex: string, siteKey: string, domain: string, body: string, nowSec = Math.floor(Date.now() / 1000)): Promise<Record<string, string>> {
  const ts = String(nowSec);
  const nonce = bufferToHex(crypto.getRandomValues(new Uint8Array(16)));
  return { [H.ts]: ts, [H.nonce]: nonce, [H.sig]: await hmac(siteKeyHex, requestMessage('POST', MAIL_RECORDS_PATH, siteKey, domain, ts, nonce, await sha256Hex(body))) };
}

export type Check = { ok: true; nonce: string } | { ok: false; why: 'unsigned' | 'bad_signature' } | { ok: false; why: 'stale'; offBy: number };

/**
 * Checks a request's signature and time against the key for the site the body names (the nonce's first use is the
 * caller's: claimMailNonce). `body` is the raw text the route read.
 */
export async function checkMailRecords(req: Request, master: string, siteKey: string, domain: string, body: string, nowSec = Math.floor(Date.now() / 1000)): Promise<Check> {
  const ts = req.headers.get(H.ts) ?? '';
  const nonce = req.headers.get(H.nonce) ?? '';
  const sig = req.headers.get(H.sig) ?? '';
  if (!/^\d{9,12}$/.test(ts) || !/^[0-9a-f]{32}$/.test(nonce) || !/^[0-9a-f]{64}$/.test(sig)) return { ok: false, why: 'unsigned' };
  // The sender's clock against ours, in seconds (positive: theirs is behind), so the script can say how far off it is.
  if (Math.abs(nowSec - Number(ts)) > SKEW_SEC) return { ok: false, why: 'stale', offBy: nowSec - Number(ts) };
  const key = await siteMailKey(master, siteKey);
  const expected = await hmac(key, requestMessage(req.method, new URL(req.url).pathname, siteKey, domain, ts, nonce, await sha256Hex(body)));
  return constantTimeEqual(sig, expected) ? { ok: true, nonce } : { ok: false, why: 'bad_signature' };
}

type Db = {
  prepare: (sql: string) => { bind: (...v: unknown[]) => { first: <T>() => Promise<T | null>; run: () => Promise<unknown> } };
};

/**
 * Records a nonce the first time it is seen, holding that site's hour's quota in the same statement (called only after
 * the signature checked out, so one site's key can only use up its own quota).
 */
export async function claimMailNonce(db: Db, site: string, nonce: string, nowSec = Math.floor(Date.now() / 1000)): Promise<'ok' | 'replay' | 'limited'> {
  await db.prepare('DELETE FROM mail_record_requests WHERE seen_at < ?').bind(nowSec - 3600).run();
  const res = (await siteStatement(db, 'INSERT OR IGNORE INTO mail_record_requests (nonce, site, seen_at) SELECT ?, ?site, ? WHERE (SELECT COUNT(*) FROM mail_record_requests WHERE site = ?site) < ?', nonce, site, nowSec, site, PER_HOUR)
    .run()) as { meta?: { changes?: number } };
  if (res?.meta?.changes) return 'ok';
  const seen = await db.prepare('SELECT 1 AS x FROM mail_record_requests WHERE nonce = ?').bind(nonce).first<{ x: number }>();
  return seen ? 'replay' : 'limited';
}
