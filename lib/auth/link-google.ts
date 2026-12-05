import type { getD1 } from '@/lib/db';

type DB = ReturnType<typeof getD1>;

// Rows eligible for linking: no Google identity yet, or already this one.
// Never overwrite a different google_sub.
const LINKABLE = '(google_sub IS NULL OR google_sub = ?)';

/**
 * Link a Google identity to an existing customers row (matched by email).
 *
 * If the row's email was never verified, whoever set its password did not
 * prove control of the address (register inserts with no verification), so
 * the password could belong to an attacker who pre-registered the victim's
 * email. In that case the password is cleared and password_changed_at bumped,
 * which invalidates any sessions issued against that password. The email is
 * then marked verified, since Google has verified it (signIn rejects
 * unverified Google profiles). Outstanding password reset tokens for the
 * address are revoked either way.
 *
 * Both statements run in one D1 batch (a single transaction). SQLite
 * evaluates every SET expression against the pre-update row, so the CASE
 * checks see the original email_verified_at.
 *
 * Returns { pwdAt } with the row's post-update password_changed_at (the
 * caller snapshots it into the new JWT, or the bump would sign out the Google
 * session too), or null when the row was not linked because it already holds
 * a different google_sub.
 */
export async function linkGoogleToCustomer(
  db: DB,
  customerId: number,
  googleSub: string
): Promise<{ pwdAt: string | null } | null> {
  const revokeTokens = db
    .prepare(
      `UPDATE password_reset_tokens
       SET consumed_at = CURRENT_TIMESTAMP
       WHERE consumed_at IS NULL
         AND lower(email) = (SELECT lower(email) FROM customers
                             WHERE id = ? AND ${LINKABLE})`
    )
    .bind(customerId, googleSub);

  const link = db
    .prepare(
      `UPDATE customers
       SET google_sub = ?,
           password_hash = CASE WHEN email_verified_at IS NULL THEN NULL ELSE password_hash END,
           salt = CASE WHEN email_verified_at IS NULL THEN NULL ELSE salt END,
           password_changed_at = CASE WHEN email_verified_at IS NULL
                                      THEN CURRENT_TIMESTAMP
                                      ELSE password_changed_at END,
           email_verified_at = COALESCE(email_verified_at, CURRENT_TIMESTAMP)
       WHERE id = ? AND ${LINKABLE}
       RETURNING password_changed_at`
    )
    .bind(googleSub, customerId, googleSub);

  const results = await db.batch<{ password_changed_at: string | null }>([revokeTokens, link]);
  const row = results[1]?.results?.[0];
  return row ? { pwdAt: row.password_changed_at } : null;
}

/**
 * Pre-check for the signIn callback: true when signing in with this Google
 * identity would hit an email-matched customers row that is already linked
 * to a different google_sub (and no row owns this sub yet). Mirrors the jwt
 * callback's lookups so the user gets a sign-in error instead of a silent
 * failure. linkGoogleToCustomer's guard remains the race-safe fallback.
 */
export async function googleLinkConflict(
  db: DB,
  email: string,
  googleSub: string
): Promise<boolean> {
  const owner = await db
    .prepare('SELECT 1 AS x FROM customers WHERE google_sub = ?')
    .bind(googleSub)
    .first<{ x: number }>();
  if (owner) return false;
  const byEmail = await db
    .prepare('SELECT google_sub FROM customers WHERE lower(email) = ? ORDER BY id LIMIT 1')
    .bind(email.trim().toLowerCase())
    .first<{ google_sub: string | null }>();
  return !!byEmail?.google_sub && byEmail.google_sub !== googleSub;
}
