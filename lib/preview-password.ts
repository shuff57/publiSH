// The owner board's "New password" (decided 2026-12-08; conditions set by the LeftHandDev coordination
// thread): publiSH asks a client site, server to server, for a new password for its ONE preview editor
// login. The site makes the password itself and hands it back once; publiSH seals it for the board
// (lib/preview-login.ts) and never chooses one.
//
// The request is signed with a key for THIS site only: HMAC(PUBLISH_HANDOFF_SECRET, "preview-password:" + key).
// publiSH derives it; each client site holds only its own (secret PREVIEW_PASSWORD_KEY), never the shared
// secret, which is admin-equivalent on 4U3D's handoff. HMAC-SHA256 over method, path, site key, time and a
// one-time nonce. The site refuses a bad signature, a
// time more than 60 seconds off, a nonce it has seen, more than a few a day, and any site that is not a
// preview or a free trial. The answer is signed too, bound to the request's nonce. No password, hash or
// signature is ever logged.
import { bufferToHex, constantTimeEqual } from './auth/hex';
import { stableSiteKey } from './sites';

export const PREVIEW_PASSWORD_PATH = '/api/publish/preview-password';
export const SKEW_SEC = 60;
/** How many new passwords a site gives in an hour. */
export const PER_HOUR = 5;
export const H = { ts: 'x-publish-ts', nonce: 'x-publish-nonce', sig: 'x-publish-sig' } as const;
/** The site's own key is long enough only from this many characters. */
export const MIN_KEY = 32;

const enc = new TextEncoder();

async function hmac(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return bufferToHex(await crypto.subtle.sign('HMAC', key, enc.encode(message)));
}

/**
 * The key one site uses (publiSH derives it from its shared secret; the site stores only this, as the secret
 * PREVIEW_PASSWORD_KEY). A key leaked from one site opens no other site and nothing on 4U3D.
 */
export const sitePasswordKey = (master: string, siteKey: string) => hmac(master, `preview-password:${stableSiteKey(siteKey)}`);

/**
 * The site's own key (wrangler secret PREVIEW_PASSWORD_KEY), or null when it has none, a short one, or the site's
 * PUBLISH_HANDOFF_SECRET pasted in its place (scripts/preview-password-key.ts derives the right one). Best effort:
 * a site holds only its own derived handoff value now (lib/handoff-secret.ts), never publiSH's master, so a pasted
 * MASTER can't be recognised here. Only publiSH can tell, and it never sends the master.
 */
export function ownPasswordKey(env: Record<string, unknown>): string | null {
  const k = typeof env.PREVIEW_PASSWORD_KEY === 'string' ? env.PREVIEW_PASSWORD_KEY : '';
  const master = typeof env.PUBLISH_HANDOFF_SECRET === 'string' ? env.PUBLISH_HANDOFF_SECRET : '';
  if (master && constantTimeEqual(k, master)) return null;
  return k.length >= MIN_KEY ? k : null;
}

/** What a request signs: every part that matters, one per line. */
export const requestMessage = (method: string, path: string, siteKey: string, ts: string, nonce: string) =>
  ['publiSH preview-password request', method.toUpperCase(), path, stableSiteKey(siteKey), ts, nonce].join('\n');
/** What an answer signs: the request's nonce and the exact body. */
export const responseMessage = (nonce: string, body: string) => ['publiSH preview-password answer', nonce, body].join('\n');

/** Headers for a signed request from publiSH to site `siteKey`. */
export async function signRequest(secret: string, siteKey: string, nowSec = Math.floor(Date.now() / 1000)): Promise<Record<string, string>> {
  const ts = String(nowSec);
  const nonce = bufferToHex(crypto.getRandomValues(new Uint8Array(16)));
  return { [H.ts]: ts, [H.nonce]: nonce, [H.sig]: await hmac(secret, requestMessage('POST', PREVIEW_PASSWORD_PATH, siteKey, ts, nonce)) };
}

export type Check = { ok: true; nonce: string } | { ok: false; why: 'unsigned' | 'stale' | 'bad_signature' };

/** Checks a request's signature and time (the nonce's first use is the caller's: claimNonce). */
export async function checkRequest(req: Request, secret: string, siteKey: string, nowSec = Math.floor(Date.now() / 1000)): Promise<Check> {
  const ts = req.headers.get(H.ts) ?? '';
  const nonce = req.headers.get(H.nonce) ?? '';
  const sig = req.headers.get(H.sig) ?? '';
  if (!/^\d{9,12}$/.test(ts) || !/^[0-9a-f]{32}$/.test(nonce) || !/^[0-9a-f]{64}$/.test(sig)) return { ok: false, why: 'unsigned' };
  if (Math.abs(nowSec - Number(ts)) > SKEW_SEC) return { ok: false, why: 'stale' };
  const path = new URL(req.url).pathname;
  const expected = await hmac(secret, requestMessage(req.method, path, siteKey, ts, nonce));
  return constantTimeEqual(sig, expected) ? { ok: true, nonce } : { ok: false, why: 'bad_signature' };
}

export const signResponse = (secret: string, nonce: string, body: string) => hmac(secret, responseMessage(nonce, body));

/** Whether an answer really came from the site that was asked, for this request. */
export async function checkResponse(secret: string, nonce: string, body: string, sig: string): Promise<boolean> {
  return /^[0-9a-f]{64}$/.test(sig) && constantTimeEqual(sig, await signResponse(secret, nonce, body));
}

type Db = {
  prepare: (sql: string) => { bind: (...v: unknown[]) => { first: <T>() => Promise<T | null>; run: () => Promise<{ meta?: { changes?: number } } | unknown> } };
};

/**
 * Records a nonce the first time it is seen, in one statement that also holds the hour's quota (so two
 * requests at once can't both slip past the count). 'replay': seen before; 'limited': the quota is used.
 * Nonces are kept an hour (far past the 60-second window), which is also the rate-limit window.
 */
export async function claimNonce(db: Db, nonce: string, nowSec = Math.floor(Date.now() / 1000)): Promise<'ok' | 'replay' | 'limited'> {
  await db.prepare('DELETE FROM signed_requests WHERE seen_at < ?').bind(nowSec - 3600).run();
  const res = (await db
    .prepare(
      // Everything older than the hour was just deleted, so every row left counts toward the quota.
      `INSERT OR IGNORE INTO signed_requests (nonce, seen_at)
       SELECT ?, ? WHERE (SELECT COUNT(*) FROM signed_requests) < ?`
    )
    .bind(nonce, nowSec, PER_HOUR)
    .run()) as { meta?: { changes?: number } };
  if (res?.meta?.changes) return 'ok';
  const seen = await db.prepare('SELECT 1 AS x FROM signed_requests WHERE nonce = ?').bind(nonce).first<{ x: number }>();
  return seen ? 'replay' : 'limited';
}

/** A new password: three groups of five, no look-alike letters (as scripts/preview-owner.ts makes). */
export function newPreviewPassword(): string {
  const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
  const pick = (): string => {
    const out: string[] = [];
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    for (const b of bytes) {
      // Rejection sampling keeps every letter equally likely.
      if (b < 248) out.push(ALPHABET[b % ALPHABET.length]);
      if (out.length === 5) break;
    }
    return out.length === 5 ? out.join('') : pick();
  };
  return [pick(), pick(), pick()].join('-');
}
