// Email campaigns, step 1 (migration 0087): the addresses that must not be emailed again, kept as fingerprints only.
//
// THE KEY. A fingerprint is HMAC-SHA256(siteKey, normEmail(address)), where
//   siteKey = HMAC-SHA256(AUTH_SECRET, "email-suppressed:v1:" + site key).
// - Keyed, never a bare SHA-256: anyone with a copy of the table (an export, a backup) could hash a guessed address and
//   look for it. Without AUTH_SECRET they cannot, so "Your address has been deleted" stays true.
// - AUTH_SECRET because every real site's Worker already has it (scripts/new-site.mjs and scripts/provision-site.ts set a
//   random one; sign-in does not work without it), it never leaves the Worker, and it is per Worker. REPORT_KEY is
//   missing on some sites, a new secret would ship working nowhere until set, and a key kept in D1 would sit next to
//   the fingerprints. The label keeps this key apart from Auth.js's own use of the secret.
// - COST: rotating AUTH_SECRET orphans every fingerprint (bounced and complained addresses could be mailed again, and
//   people who left could be re-added only by confirming again). Do not rotate it without re-keying this table.
// - FAILS CLOSED: with no AUTH_SECRET (or one under 32 characters) there is no fingerprint at all, never an unkeyed
//   one. Leaving still deletes the address; nothing is suppressed, and an error is logged.
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { bufferToHex } from './auth/hex';
import { normEmail } from './norm-email';
import { site } from './site';
import { stableSiteKey } from './sites';

export type SuppressReason = 'left' | 'removed' | 'bounced' | 'complained';
/** Reasons that keep an address off the list even if it signs up again. */
export const HARD_REASONS: readonly SuppressReason[] = ['bounced', 'complained'];

export const MIN_SECRET = 32;
const LABEL = 'email-suppressed:v1:';
const enc = new TextEncoder();

async function hmac(key: string, message: string): Promise<string> {
  const k = await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return bufferToHex(await crypto.subtle.sign('HMAC', k, enc.encode(message)));
}

/** HMAC-SHA256 of `message` under `key`, as hex (for a key from labelledKey; never a raw AUTH_SECRET). */
export const hmacHex = hmac;

/** The Worker's AUTH_SECRET ('' when it has none). */
export function authSecret(): string {
  let cf: { AUTH_SECRET?: unknown } = {};
  try {
    cf = getCloudflareContext().env as typeof cf;
  } catch {}
  const s = typeof cf?.AUTH_SECRET === 'string' && cf.AUTH_SECRET ? cf.AUTH_SECRET : process.env.AUTH_SECRET ?? '';
  return s;
}

let warned = false;

/** This site's fingerprint key, or null when the Worker has no usable AUTH_SECRET. */
export async function suppressionKey(secret = authSecret(), siteKey = site().key): Promise<string | null> {
  if (secret.length < MIN_SECRET) {
    if (!warned) console.error('[suppression] AUTH_SECRET is missing or short: no fingerprints are kept');
    warned = true;
    return null;
  }
  return hmac(secret, LABEL + stableSiteKey(siteKey));
}

/**
 * A key of its own for another list of fingerprints (`label` like "review-optout:v1:"), from the same AUTH_SECRET and
 * with the same rules: per site, never unkeyed, null without a usable secret. A different label gives an unrelated key,
 * so one list's fingerprints can never be matched against another's.
 */
export async function labelledKey(label: string, secret = authSecret(), siteKey = site().key): Promise<string | null> {
  if (label === LABEL || secret.length < MIN_SECRET) return null;
  return hmac(secret, label + stableSiteKey(siteKey));
}

/** The keyed fingerprint of an address (normalised first) under a key from labelledKey. */
export const keyedFingerprint = (key: string, email: string): Promise<string> => hmac(key, normEmail(email));

/** The keyed fingerprint of an address (normalised first), or null without a key. */
export async function fingerprint(email: string, key?: string | null): Promise<string | null> {
  const k = key === undefined ? await suppressionKey() : key;
  return k ? hmac(k, normEmail(email)) : null;
}

/**
 * Adds a fingerprint. A bounced or complained one is never turned into left/removed (that would let the address
 * rejoin); complained outranks bounced. Optionally only when `existsSql` (with `existsArgs`) finds a row.
 */
export function suppressStatement(db: D1Database, hash: string, reason: SuppressReason, exists?: { sql: string; args: unknown[] }): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO email_suppressed (email_hash, reason, at) SELECT ?, ?, datetime('now') WHERE ${exists ? `EXISTS (${exists.sql})` : '1'}
       ON CONFLICT(email_hash) DO UPDATE SET reason = excluded.reason, at = excluded.at
       WHERE email_suppressed.reason IN ('left', 'removed') OR (excluded.reason = 'complained' AND email_suppressed.reason = 'bounced')`
    )
    .bind(hash, reason, ...(exists?.args ?? []));
}

/** Why an address is suppressed, or null (also null without a key: nothing can be looked up). */
export async function suppressedReason(db: D1Database, hash: string | null): Promise<SuppressReason | null> {
  if (!hash) return null;
  const row = await db.prepare('SELECT reason FROM email_suppressed WHERE email_hash = ?').bind(hash).first<{ reason: SuppressReason }>();
  return row?.reason ?? null;
}

/** For bounces and complaints reported by a mail service (step 2+), and tests. */
export async function suppress(db: D1Database, email: string, reason: SuppressReason, key?: string | null): Promise<boolean> {
  const hash = await fingerprint(email, key);
  if (!hash) return false;
  await suppressStatement(db, hash, reason).run();
  return true;
}
