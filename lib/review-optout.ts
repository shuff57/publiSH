// "Don't ask me again" for every review ask (customer tools 1, migration 0102 review_optout; owner 2026-12-12: it covers
// the order review email AND the Google review asks). One list of keyed fingerprints; every ask checks it:
// - the order review email (lib/review-requests.ts). Its link is /review/<the order's review token>/stop.
// - the Google review email the day after a class, and "Send a review link" from Contacts (lib/review-links.ts). These
//   have no order behind them, so their link is /review/stop/<signed token> (lib/stop-links.ts): the address's
//   fingerprint followed by a MAC of it under a key of its own. It needs no table, puts no address in the URL, can't be forged without AUTH_SECRET,
//   and never expires.
// Both links open a page that asks first (a mail scanner opening the link changes nothing); one button stores the
// fingerprint.
//
// The key is HMAC-SHA256(AUTH_SECRET, "review-optout:v1:" + site key), the same rules as email_suppressed
// (lib/email-suppression.ts) under its own label: never an unkeyed hash, per site, and FAILS CLOSED. Without a usable
// AUTH_SECRET nothing can be checked, so no review ask is sent at all, and the button says it can't save just now.
// Rotating AUTH_SECRET orphans these fingerprints (and old stop links) like the list's: do not rotate it without
// re-keying.
// Relative imports only: the daily cron checks it.
import { keyedFingerprint, labelledKey } from './email-suppression';
import { signedToken, STOP_TOKEN, stopKeys, tokenFingerprint, type StopKeys } from './stop-links';

export { STOP_TOKEN };

const LABEL = 'review-optout:v1:';
const STOP_LABEL = 'review-stop-link:v1:';

/** This site's opt-out key, or null without a usable AUTH_SECRET. `secret` from the Worker's env in the cron. */
export const reviewOptoutKey = (secret?: string, siteKey?: string) => labelledKey(LABEL, secret, siteKey);

/** opt: fingerprints in review_optout; stop: signs the stop links in the Google review emails (lib/stop-links.ts). */
export type OptoutKeys = StopKeys;

/** Both keys, or null without a usable AUTH_SECRET. */
export const optoutKeys = (secret?: string, siteKey?: string): Promise<OptoutKeys | null> => stopKeys(LABEL, STOP_LABEL, secret, siteKey);

/** Whether this address asked not to be asked again (key from reviewOptoutKey or optoutKeys().opt). */
export async function hasOptedOut(db: D1Database, key: string, email: string): Promise<boolean> {
  const hash = await keyedFingerprint(key, email);
  return !!(await db.prepare('SELECT 1 AS x FROM review_optout WHERE email_hash = ?').bind(hash).first());
}

/** The signed token for an address's stop link in a Google review email. */
export const stopToken = (keys: OptoutKeys, email: string): Promise<string> => signedToken(keys, email);

/** Whether a signed stop token is this site's ('nokey' when it can't be checked). */
export async function checkStopToken(token: string, secret?: string): Promise<'ok' | 'unknown' | 'nokey'> {
  if (!STOP_TOKEN.test(token)) return 'unknown';
  const keys = await optoutKeys(secret);
  if (!keys) return 'nokey';
  return (await tokenFingerprint(keys, token)) ? 'ok' : 'unknown';
}

const store = (db: D1Database, hash: string) => db.prepare(`INSERT OR IGNORE INTO review_optout (email_hash, at) VALUES (?, datetime('now'))`).bind(hash).run();

/**
 * Stores the opt-out for the address on the order behind a review token. 'unknown' for a token no order has (or one
 * cleared when the account was deleted); 'nokey' when there is no key to store it under.
 */
export async function optOutByToken(db: D1Database, token: string, secret?: string): Promise<'done' | 'unknown' | 'nokey'> {
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(token)) return 'unknown';
  const row = await db
    .prepare(`SELECT c.email FROM orders o JOIN customers c ON c.id = o.customer_id WHERE o.review_token = ? AND c.email NOT LIKE '%@deleted.invalid'`)
    .bind(token)
    .first<{ email: string }>();
  if (!row?.email) return 'unknown';
  const key = await reviewOptoutKey(secret);
  if (!key) return 'nokey';
  await store(db, await keyedFingerprint(key, row.email));
  return 'done';
}

/** Stores the opt-out a signed stop link carries (a Google review email). 'unknown' for a token this site didn't sign. */
export async function optOutByStopToken(db: D1Database, token: string, secret?: string): Promise<'done' | 'unknown' | 'nokey'> {
  if (!STOP_TOKEN.test(token)) return 'unknown';
  const keys = await optoutKeys(secret);
  if (!keys) return 'nokey';
  const fp = await tokenFingerprint(keys, token);
  if (!fp) return 'unknown';
  await store(db, fp);
  return 'done';
}
