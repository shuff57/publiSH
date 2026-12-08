// publiSH's one login page (publish.lefthanddev.com/login): a site owner types their email and
// password on publiSH, and publiSH asks each hosted site (server to server, app/api/auth/handoff) whether
// they are one of its admins. The site that says yes hands back a one-time pass; the owner's browser
// takes it to that site's /login#handoff=<pass>, where the "handoff" sign-in (lib/auth/config.ts) trades
// it for a normal session. The pass lives 60 seconds, is kept only as a hash, and works once.
// Off unless the site has `publishLogin` (lib/sites.ts) and the Worker has PUBLISH_HANDOFF_SECRET.
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { bufferToHex, constantTimeEqual } from './hex';
import { verifyPassword } from './password';
import { passwordLoginAllowed } from './grace';

export const HANDOFF_TTL_SEC = 60;
/** The header publiSH sends its shared secret in, and the one with the visitor's address. */
export const HANDOFF_SECRET_HEADER = 'x-publish-handoff';
export const HANDOFF_VISITOR_HEADER = 'x-publish-visitor-ip';

export interface HandoffAdmin {
  id: number;
  email: string;
}

/** The Worker's shared secret with publiSH (wrangler secret put PUBLISH_HANDOFF_SECRET), or null. */
export function handoffSecret(): string | null {
  let cf: { PUBLISH_HANDOFF_SECRET?: string } = {};
  try {
    cf = getCloudflareContext().env as typeof cf;
  } catch {}
  const s = cf?.PUBLISH_HANDOFF_SECRET || process.env.PUBLISH_HANDOFF_SECRET || '';
  // A short secret is a mistake, not a secret.
  return s.length >= 32 ? s : null;
}

/** Whether a request carries the shared secret. */
export function hasHandoffSecret(req: Request, secret: string | null = handoffSecret()): boolean {
  const sent = req.headers.get(HANDOFF_SECRET_HEADER) ?? '';
  return !!secret && constantTimeEqual(sent, secret);
}

/** The admin with this email and password, or null. Callers throttle (lib/auth/login-limit.ts). */
export async function adminByPassword(db: D1Database, email: string, password: string): Promise<HandoffAdmin | null> {
  // The password check ends with the grace period (lib/auth/grace.ts); every caller is covered.
  if (!passwordLoginAllowed()) return null;
  if (!email || !password || password.length > 128) return null;
  const row = await db
    .prepare('SELECT id, email, password_hash, salt FROM admin_users WHERE email = ?')
    .bind(email)
    .first<{ id: number; email: string; password_hash: string; salt: string }>();
  if (!row || !(await verifyPassword(password, row.password_hash, row.salt))) return null;
  return { id: row.id, email: row.email };
}

async function sha256(value: string): Promise<string> {
  return bufferToHex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
}

/** A new one-time pass for this admin. Old passes are swept on the way. */
export async function createHandoff(db: D1Database, adminId: number, nowSec = Math.floor(Date.now() / 1000)): Promise<string> {
  const token = bufferToHex(crypto.getRandomValues(new Uint8Array(32)));
  await db.batch([
    db.prepare('DELETE FROM login_handoffs WHERE expires_at < ?').bind(nowSec),
    db.prepare('INSERT INTO login_handoffs (token_hash, admin_id, expires_at) VALUES (?, ?, ?)').bind(await sha256(token), adminId, nowSec + HANDOFF_TTL_SEC),
  ]);
  return token;
}

/**
 * The id the platform owner's session carries. No admin_users row ever has it (SQLite row ids start at 1),
 * and a pass with this id is only honoured when it also carries the owner's email (createPlatformOwnerHandoff).
 */
export const PLATFORM_OWNER_ID = 0;

/**
 * A new one-time pass for the platform owner (a member of the Rauthy owner group, checked by the caller):
 * admin_id 0 plus their email, so no admin_users row is needed on this site. Needs migration 0055; without it
 * this throws and the caller refuses, while ordinary passes keep working.
 */
export async function createPlatformOwnerHandoff(db: D1Database, email: string, nowSec = Math.floor(Date.now() / 1000)): Promise<string> {
  const token = bufferToHex(crypto.getRandomValues(new Uint8Array(32)));
  await db.batch([
    db.prepare('DELETE FROM login_handoffs WHERE expires_at < ?').bind(nowSec),
    db
      .prepare('INSERT INTO login_handoffs (token_hash, admin_id, expires_at, owner_email) VALUES (?, ?, ?, ?)')
      .bind(await sha256(token), PLATFORM_OWNER_ID, nowSec + HANDOFF_TTL_SEC, email),
  ]);
  return token;
}

/** Spends a pass: the admin it was made for (if still an admin and in time), else null. */
export async function redeemHandoff(db: D1Database, token: string, nowSec = Math.floor(Date.now() / 1000)): Promise<HandoffAdmin | null> {
  if (!/^[0-9a-f]{64}$/.test(token)) return null;
  const hash = await sha256(token);
  type Spent = { admin_id: number; expires_at: number; owner_email?: string | null };
  let spent: Spent | null;
  try {
    spent = await db
      .prepare('DELETE FROM login_handoffs WHERE token_hash = ? RETURNING admin_id, expires_at, owner_email')
      .bind(hash)
      .first<Spent>();
  } catch {
    // A site that has not applied migration 0055 yet has no owner_email column; its ordinary passes still work.
    spent = await db.prepare('DELETE FROM login_handoffs WHERE token_hash = ? RETURNING admin_id, expires_at').bind(hash).first<Spent>();
  }
  if (!spent || spent.expires_at < nowSec) return null;
  if (spent.admin_id === PLATFORM_OWNER_ID) {
    const email = typeof spent.owner_email === 'string' ? spent.owner_email.trim().toLowerCase() : '';
    return email.includes('@') ? { id: PLATFORM_OWNER_ID, email } : null;
  }
  return db.prepare('SELECT id, email FROM admin_users WHERE id = ?').bind(spent.admin_id).first<HandoffAdmin>();
}
