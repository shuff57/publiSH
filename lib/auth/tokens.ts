import { getD1 } from '@/lib/db';
import { bufferToHex } from './hex';
import { PASSWORD_RESET_EXPIRY_MINUTES } from './constants';

const TOKEN_BYTES = 32;

export async function createPasswordResetToken(
  email: string,
  requestIp: string | null = null
): Promise<string> {
  const token = bufferToHex(crypto.getRandomValues(new Uint8Array(TOKEN_BYTES)));
  const expiresAt = new Date(Date.now() + PASSWORD_RESET_EXPIRY_MINUTES * 60 * 1000).toISOString();
  const db = getD1();
  // Atomic batch: invalidate prior live tokens for this email AND insert the
  // new one, or roll back both. Done as one D1 batch so a failed INSERT
  // can't strand the user with their previous link already consumed and no
  // new link in the DB.
  await db.batch([
    db
      .prepare(
        'UPDATE password_reset_tokens SET consumed_at = CURRENT_TIMESTAMP WHERE email = ? AND consumed_at IS NULL'
      )
      .bind(email),
    db
      .prepare(
        'INSERT INTO password_reset_tokens (token, email, expires_at, request_ip) VALUES (?, ?, ?, ?)'
      )
      .bind(token, email, expiresAt, requestIp),
  ]);
  return token;
}

// Non-consuming validity check. Used by the checkout success page to decide
// whether to surface the account-claim card alongside the order receipt.
export async function peekPasswordResetToken(token: string): Promise<string | null> {
  if (!token) return null;
  const db = getD1();
  const row = await db
    .prepare(
      'SELECT email, expires_at, consumed_at FROM password_reset_tokens WHERE token = ?'
    )
    .bind(token)
    .first<{ email: string; expires_at: string; consumed_at: string | null }>();
  if (!row || row.consumed_at) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) return null;
  return row.email;
}

export async function consumePasswordResetToken(token: string): Promise<string | null> {
  if (!token) return null;
  const db = getD1();
  // Atomic claim: only one concurrent request can flip consumed_at from NULL.
  // RETURNING gives us the email + expires_at of the row we just claimed.
  const row = await db
    .prepare(
      `UPDATE password_reset_tokens
       SET consumed_at = CURRENT_TIMESTAMP
       WHERE token = ? AND consumed_at IS NULL
       RETURNING email, expires_at`
    )
    .bind(token)
    .first<{ email: string; expires_at: string }>();
  if (!row) return null;
  // expires_at is stored as an ISO string from .toISOString(); compare in JS to
  // avoid SQLite vs ISO format mismatch.
  if (new Date(row.expires_at).getTime() < Date.now()) return null;
  return row.email;
}

// Count token creations for this email in the last hour. Replaces the prior
// email_log-based counter, which under-counted any attempt whose Resend send
// failed (those never wrote an email_log row, so the limit was bypassable).
export async function resetRequestCountLastHour(email: string): Promise<number> {
  const db = getD1();
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS c FROM password_reset_tokens
       WHERE email = ? AND created_at > datetime('now', '-1 hour')`
    )
    .bind(email)
    .first<{ c: number }>();
  return row?.c ?? 0;
}

export async function resetRequestCountByIpLastHour(ip: string): Promise<number> {
  if (!ip) return 0;
  const db = getD1();
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS c FROM password_reset_tokens
       WHERE request_ip = ? AND created_at > datetime('now', '-1 hour')`
    )
    .bind(ip)
    .first<{ c: number }>();
  return row?.c ?? 0;
}

export {
  PASSWORD_RESET_EXPIRY_MINUTES,
  PASSWORD_RESET_RATE_LIMIT,
  PASSWORD_RESET_IP_RATE_LIMIT,
} from './constants';
