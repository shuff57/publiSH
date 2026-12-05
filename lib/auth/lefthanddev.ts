// "Sign in with LeftHandDev": the shared Left Hand Dev login (Rauthy at login.lefthanddev.com), one
// account for every Left Hand Dev app. For now it signs in SHOP ADMINS only. Two things must both
// hold: the LeftHandDev account is in this site's admin group (`<SITE>-admin`, e.g. `3d4u-admin`,
// set in Rauthy admin → Groups), and its verified email matches an admin_users row. An email match
// alone is not enough: whoever can read an admin's mailbox could otherwise make a matching
// LeftHandDev account. Anyone else is turned back to /login with a message, and no customer
// account is made. The email + password login stays alongside it.
//
// Off unless AUTH_LHD_ID and AUTH_LHD_SECRET are set on the Worker (`wrangler secret put ... --env
// <env>`): the same build runs every site, and a provider with missing secrets makes Auth.js throw
// "There is a problem with the server configuration".
//
// Rauthy client settings: confidential, authorization code, PKCE S256, redirect URI
// `<AUTH_URL>/api/auth/callback/lefthanddev` per env, and `groups` as a DEFAULT scope of the client
// (Rauthy leaves the groups claim out of the ID token otherwise, even when it is requested), next
// to openid, email and profile.

import type { getD1 } from '@/lib/db';

type DB = ReturnType<typeof getD1>;
type Env = Record<string, string | undefined>;

export const LHD_PROVIDER_ID = 'lefthanddev';

/** Rauthy's issuer, exactly as its discovery document states it (trailing slash included). */
export const LHD_ISSUER = 'https://login.lefthanddev.com/auth/v1/';

/** Where a refused LeftHandDev sign-in lands; LoginClient shows the matching message. */
export const LHD_REFUSED_URL = '/login?error=lhd_not_admin';

export function isLhdAuthEnabled(env: Env = process.env): boolean {
  return Boolean(env.AUTH_LHD_ID && env.AUTH_LHD_SECRET);
}

/** The Rauthy group whose members may administer this site: AUTH_LHD_ADMIN_GROUP, else `<SITE>-admin`. */
export function lhdAdminGroup(env: Env = process.env): string {
  return env.AUTH_LHD_ADMIN_GROUP || `${env.SITE || '3d4u'}-admin`;
}

export function lhdProvider(env: Env = process.env) {
  return {
    id: LHD_PROVIDER_ID,
    name: 'LeftHandDev',
    type: 'oidc' as const,
    issuer: env.AUTH_LHD_ISSUER || LHD_ISSUER,
    clientId: env.AUTH_LHD_ID,
    clientSecret: env.AUTH_LHD_SECRET,
    // Rauthy clients are set to require S256 PKCE; state and nonce are checked too.
    checks: ['pkce', 'state', 'nonce'] as ('pkce' | 'state' | 'nonce')[],
    authorization: { params: { scope: 'openid email profile groups' } },
  };
}

type LhdProfile = { email?: unknown; email_verified?: unknown; groups?: unknown } | null | undefined;

/** True when the profile's `groups` claim (a list of group names) contains `group` exactly. */
export function lhdInGroup(profile: LhdProfile, group: string): boolean {
  const groups = profile?.groups;
  return Array.isArray(groups) && groups.some((g) => g === group);
}

/**
 * The shop admin this LeftHandDev profile belongs to, or null. The account must be in the site's
 * admin group, its email verified by LeftHandDev (Rauthy sends a boolean; anything else counts as
 * unverified), and that email must match an admin_users row, case-insensitively.
 */
export async function lhdAdminFor(
  db: DB,
  profile: LhdProfile,
  env: Env = process.env
): Promise<{ id: number; email: string } | null> {
  if (!profile || profile.email_verified !== true) return null;
  if (!lhdInGroup(profile, lhdAdminGroup(env))) return null;
  const email = typeof profile.email === 'string' ? profile.email.trim().toLowerCase() : '';
  if (!email) return null;
  const admin = await db
    .prepare('SELECT id, email FROM admin_users WHERE lower(email) = ?')
    .bind(email)
    .first<{ id: number; email: string }>();
  return admin ?? null;
}
