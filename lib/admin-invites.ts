// More than one admin (Admin → Settings → Admins, owner's decision 2026-12-12): a signed-in admin invites an email
// address; the invited person sets their own password through a one-time link and becomes an admin_users row. Nobody
// ever chooses a password for someone else, and no password travels by email.
//
//  - The link carries a random 32-byte token in its #fragment (never sent to a server log); only its SHA-256 is kept
//    (migration 0104). It works once, for INVITE_TTL_SEC, and only while that email isn't an admin already.
//  - A new invite for the same email replaces the old one (the old link stops working).
//  - Removing an admin: never yourself, never the last one, and their waiting invites go with them. Any admin may remove
//    any other, the site's first admin and a preview login included: "never yourself" and "never the last" are the
//    rules (#98 review, design). A removed admin's session ends on its next request (lib/auth/config.ts checks every
//    admin session against its row).
//  - A waiting invite can be cancelled.
import { bufferToHex } from './auth/hex';
import { hashPassword } from './auth/password';

export const INVITE_TTL_SEC = 24 * 60 * 60;
export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 128;

type Db = D1Database;

const EMAIL = /^[^\s@<>"']{1,64}@[^\s@<>"']{1,190}\.[a-z]{2,}$/i;
/** A well-formed address, lower-cased, or null. */
export function cleanEmail(v: unknown): string | null {
  const e = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return e.length <= 254 && EMAIL.test(e) ? e : null;
}

async function sha256(value: string): Promise<string> {
  return bufferToHex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
}

export interface AdminRow {
  id: number;
  email: string;
}

/** Every admin, oldest first: ids and emails only, never a hash. */
export async function listAdmins(db: Db): Promise<AdminRow[]> {
  const { results } = await db.prepare('SELECT id, email FROM admin_users ORDER BY id').all<AdminRow>();
  return results ?? [];
}

/** Invites still waiting (not used, not expired), newest first. */
export async function pendingInvites(db: Db, nowSec = Math.floor(Date.now() / 1000)): Promise<{ email: string; expiresAt: number }[]> {
  const { results } = await db
    .prepare('SELECT email, expires_at AS expiresAt FROM admin_invites WHERE used_at IS NULL AND expires_at > ? ORDER BY created_at DESC')
    .bind(nowSec)
    .all<{ email: string; expiresAt: number }>();
  return results ?? [];
}

/**
 * The Admins card's list (Admin → Settings): fails soft, so a database without migration 0104 (no invites table yet)
 * shows the admins with no invites, never a 500 for the whole Settings page (#98 review).
 */
export async function adminsOverview(db: Db): Promise<{ admins: AdminRow[]; invites: { email: string; expiresAt: number }[] }> {
  const [admins, invites] = await Promise.all([listAdmins(db).catch(() => []), pendingInvites(db).catch(() => [])]);
  return { admins, invites };
}

export type InviteResult = { ok: true; token: string } | { ok: false; error: 'already_admin' };

/** A new invite for this email (any older one for it stops working). The token goes in the link only. */
export async function createInvite(db: Db, email: string, invitedBy: string, nowSec = Math.floor(Date.now() / 1000)): Promise<InviteResult> {
  const existing = await db.prepare('SELECT id FROM admin_users WHERE lower(email) = ?').bind(email).first();
  if (existing) return { ok: false, error: 'already_admin' };
  const token = bufferToHex(crypto.getRandomValues(new Uint8Array(32)));
  await db.batch([
    db.prepare('DELETE FROM admin_invites WHERE email = ? OR expires_at < ?').bind(email, nowSec),
    db
      .prepare('INSERT INTO admin_invites (token_hash, email, invited_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?)')
      .bind(await sha256(token), email, invitedBy, nowSec, nowSec + INVITE_TTL_SEC),
  ]);
  return { ok: true, token };
}

/** The invite behind this token, if it can still be used (for the page to show the email), else null. */
export async function inviteFor(db: Db, token: string, nowSec = Math.floor(Date.now() / 1000)): Promise<{ email: string } | null> {
  if (!/^[0-9a-f]{64}$/.test(token)) return null;
  return db
    .prepare('SELECT email FROM admin_invites WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?')
    .bind(await sha256(token), nowSec)
    .first<{ email: string }>();
}

export type AcceptResult = { ok: true; email: string } | { ok: false; error: 'invalid' | 'short' | 'long' | 'already_admin' | 'failed' };

/**
 * Uses the invite: the password is checked, the invite is claimed (once: a second try, or a race, finds it used),
 * and only then is the admin_users row made.
 */
export async function acceptInvite(db: Db, token: string, password: string, nowSec = Math.floor(Date.now() / 1000)): Promise<AcceptResult> {
  if (typeof password !== 'string' || password.length < PASSWORD_MIN) return { ok: false, error: 'short' };
  if (password.length > PASSWORD_MAX) return { ok: false, error: 'long' };
  if (!/^[0-9a-f]{64}$/.test(token)) return { ok: false, error: 'invalid' };
  const hash = await sha256(token);
  const invite = await db
    .prepare('SELECT email FROM admin_invites WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?')
    .bind(hash, nowSec)
    .first<{ email: string }>();
  if (!invite) return { ok: false, error: 'invalid' };
  const claimed = await db.prepare('UPDATE admin_invites SET used_at = ? WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?').bind(nowSec, hash, nowSec).run();
  if (!claimed.meta.changes) return { ok: false, error: 'invalid' };
  if (await db.prepare('SELECT id FROM admin_users WHERE lower(email) = ?').bind(invite.email).first()) return { ok: false, error: 'already_admin' };
  try {
    const { hash: passwordHash, salt } = await hashPassword(password);
    await db.prepare('INSERT INTO admin_users (email, password_hash, salt) VALUES (?, ?, ?)').bind(invite.email, passwordHash, salt).run();
  } catch {
    // The row couldn't be made (a UNIQUE race, a time limit while hashing): give the link back, so it can be tried
    // again, instead of a used-up invite and a raw error (#98 review).
    // Only while nothing changed meanwhile (#98 follow-up): the invite is still here (not cancelled, not taken back by a
    // removal), the invitee has no row (an insert that committed and then threw keeps its invite used), and whoever
    // sent it is still an admin. An invite the platform owner sent (no row of their own) is not given back.
    await db
      .prepare(
        `UPDATE admin_invites SET used_at = NULL
         WHERE token_hash = ? AND used_at = ?
           AND NOT EXISTS (SELECT 1 FROM admin_users WHERE lower(email) = lower(admin_invites.email))
           AND EXISTS (SELECT 1 FROM admin_users WHERE lower(email) = lower(admin_invites.invited_by))`
      )
      .bind(hash, nowSec)
      .run()
      .catch(() => {});
    return { ok: false, error: 'failed' };
  }
  return { ok: true, email: invite.email };
}

export type RemoveResult = { ok: true } | { ok: false; error: 'self' | 'last' | 'missing' };

/** Removes an admin: never the one asking, never the last one. `selfId` is the asking session's row id (0: the platform owner, who has none). */
export async function removeAdmin(db: Db, id: number, selfId: number): Promise<RemoveResult> {
  if (id === selfId) return { ok: false, error: 'self' };
  const row = await db.prepare('SELECT id, email FROM admin_users WHERE id = ?').bind(id).first<{ id: number; email: string }>();
  if (!row) return { ok: false, error: 'missing' };
  // One batch. The first statement deletes only while another admin remains, so two removals at once can't empty the
  // table. The second takes back every invite this admin sent that didn't make an admin (waiting, or claimed by a try
  // that's still running or failed), but only once their row is really gone: a removed admin can't come back through
  // an address they invited (#98 review). Without migration 0104 there are no invites: the removal alone runs.
  const removeRow = db.prepare('DELETE FROM admin_users WHERE id = ? AND (SELECT COUNT(*) FROM admin_users) > 1').bind(id);
  const [res] = (await hasInvitesTable(db))
    ? await db.batch([
        removeRow,
        db
          .prepare(
            `DELETE FROM admin_invites WHERE lower(invited_by) = lower(?)
               AND NOT EXISTS (SELECT 1 FROM admin_users WHERE lower(email) = lower(admin_invites.email))
               AND NOT EXISTS (SELECT 1 FROM admin_users WHERE id = ?)`
          )
          .bind(row.email, id),
      ])
    : [await removeRow.run()];
  return res.meta.changes ? { ok: true } : { ok: false, error: 'last' };
}

/**
 * Cancels an invite (Admin → Settings → Admins): its link stops working. That includes one claimed by a try that's
 * still running or failed (its invitee has no row), so a failure can never bring a cancelled invite back. An invite
 * that made an admin stays, as the record.
 */
export async function cancelInvite(db: Db, email: string): Promise<boolean> {
  const res = await db
    .prepare('DELETE FROM admin_invites WHERE email = ? AND NOT EXISTS (SELECT 1 FROM admin_users WHERE lower(email) = lower(admin_invites.email))')
    .bind(email)
    .run();
  return Boolean(res.meta.changes);
}

/** Whether migration 0104's table exists (a site not yet migrated has none). */
async function hasInvitesTable(db: Db): Promise<boolean> {
  const row = await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'admin_invites'").first().catch(() => null);
  return Boolean(row);
}
