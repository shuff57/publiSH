// Shared by scripts/seed.ts and its test (__tests__/e2e-session.test.ts). Admins sign in with LeftHandDev
// (Rauthy group `<SITE>-admin` plus a row here); the admin_users row still needs a password hash because the
// column is NOT NULL, and while PASSWORD_LOGIN is not "off" (lib/auth/grace.ts) the password still works.
import { hashPassword } from '../lib/auth/password';

export interface PasswordCredentials {
  hash: string;
  salt: string;
}

/** A hash of a random password nobody knows: the row exists, and only LeftHandDev can sign this admin in. */
export async function randomPasswordCredentials(): Promise<PasswordCredentials> {
  const secret = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join('');
  return hashPassword(secret);
}

/**
 * INSERT OR IGNORE for one admin, by lower-cased email (the sign-in matches lower(email), and the password
 * path looks up the lower-cased address). hash and salt are hex; the email is escaped for the quoted literal.
 */
export function insertAdminSql(email: string, creds: PasswordCredentials): string {
  const e = email.trim().toLowerCase().replace(/'/g, "''");
  return `INSERT OR IGNORE INTO admin_users (email, password_hash, salt) VALUES ('${e}', '${creds.hash}', '${creds.salt}');`;
}
