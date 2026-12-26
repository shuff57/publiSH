// "Sign in with LeftHandDev": the shared Left Hand Dev login (Rauthy at login.lefthanddev.com), one
// account for every Left Hand Dev app, and the ONLY sign-in here (the old password, Google and reset
// ones live on behind the grace switch, lib/auth/grace.ts). It signs in everyone:
//
//  - A shop ADMIN: the profile's email is verified by LeftHandDev, the account is in this site's admin
//    group (lhdAdminGroup: the site's `adminGroup`, e.g. 4U3D's `3d4u-admin`, else `<SITE>-admin`, set in Rauthy admin ->
//    Groups), AND its email matches an
//    admin_users row. An email match alone is not enough: whoever can read an admin's mailbox could
//    otherwise make a matching LeftHandDev account. Nobody becomes an admin any other way: no admin
//    row is ever made from a LeftHandDev sign-in.
//  - Any OTHER verified email is a CUSTOMER: its customers row is found or made by lower-cased email
//    (no new column, no migration), marked verified, named from the profile or else the email.
//  - An email LeftHandDev has not verified is turned back to /login with a message.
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
import { upsertCustomerByEmail } from '@/lib/customers';
import { DEFAULT_SITE, isSiteKey, resolveSiteKey, SITES, type SiteConfig } from '@/lib/sites';

type DB = ReturnType<typeof getD1>;
type Env = Record<string, string | undefined>;

export const LHD_PROVIDER_ID = 'lefthanddev';

/** Rauthy's issuer, exactly as its discovery document states it (trailing slash included). */
export const LHD_ISSUER = 'https://login.lefthanddev.com/auth/v1/';

/** Where a refused LeftHandDev sign-in (an unverified email) lands; LoginClient shows the matching message. */
export const LHD_REFUSED_URL = '/login?error=lhd_unverified';

export function isLhdAuthEnabled(env: Env = process.env): boolean {
  return Boolean(env.AUTH_LHD_ID && env.AUTH_LHD_SECRET);
}

/**
 * The Rauthy group whose members may administer this site: AUTH_LHD_ADMIN_GROUP, else the site's own `adminGroup`
 * (lib/sites.ts: 4U3D keeps `3d4u-admin` after its key became 4u3d), else `<SITE>-admin`.
 */
export function lhdAdminGroup(env: Env = process.env): string {
  if (env.AUTH_LHD_ADMIN_GROUP) return env.AUTH_LHD_ADMIN_GROUP;
  const key = resolveSiteKey(env.SITE || DEFAULT_SITE);
  return (isSiteKey(key) ? (SITES[key] as SiteConfig).adminGroup : undefined) ?? `${key}-admin`;
}

/**
 * The Rauthy group of the platform owner(s): PUBLISH_OWNER_GROUP, else `publish-owner`. Members open every
 * hosted site's admin through publiSH's one login page (app/api/auth/handoff), with no admin_users row.
 */
export function platformOwnerGroup(env: Env = process.env): string {
  return env.PUBLISH_OWNER_GROUP || 'publish-owner';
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

export type LhdProfile = { email?: unknown; email_verified?: unknown; groups?: unknown; name?: unknown } | null | undefined;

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

/**
 * The platform owner this LeftHandDev profile is, or null: a verified email AND exactly the platform-owner
 * group in `groups` (no prefix, case or whitespace tolerance). Only the handoff endpoint uses this; a site's
 * own /login never lets the owner group in, and no row is made anywhere.
 */
export function lhdPlatformOwnerFor(profile: LhdProfile, env: Env = process.env): { email: string } | null {
  const email = lhdVerifiedEmail(profile);
  if (!email) return null;
  return lhdInGroup(profile, platformOwnerGroup(env)) ? { email } : null;
}

/**
 * The profile's email, trimmed and lower-cased, when LeftHandDev vouches for it, else null. Rauthy sends
 * a real boolean: "true", 1 and a missing claim all count as unverified.
 */
export function lhdVerifiedEmail(profile: LhdProfile): string | null {
  if (!profile || profile.email_verified !== true) return null;
  const email = typeof profile.email === 'string' ? profile.email.trim().toLowerCase() : '';
  return email.includes('@') ? email : null;
}

export type LhdIdentity =
  | { role: 'admin'; id: number; email: string }
  | { role: 'customer'; id: number; email: string };

/**
 * The customer behind a verified LeftHandDev email: the existing row (matched case-insensitively) or a new
 * one. Signing in proves the mailbox, so the row is marked verified. A row whose address was never
 * verified (an old password register, which did not check it) may have had its password set by someone
 * else, so that password and its reset links are dropped, as Google linking did.
 */
export async function lhdCustomerFor(db: DB, profile: LhdProfile): Promise<{ id: number; email: string } | null> {
  const email = lhdVerifiedEmail(profile);
  if (!email) return null;
  const name = typeof profile?.name === 'string' && profile.name.trim() ? profile.name.trim().slice(0, 120) : email;
  const found = await upsertCustomerByEmail(db, { name, email });
  if (!found) return null;
  await db.batch([
    db
      .prepare(
        `UPDATE password_reset_tokens SET consumed_at = CURRENT_TIMESTAMP
         WHERE consumed_at IS NULL AND lower(email) = ?
           AND EXISTS (SELECT 1 FROM customers WHERE id = ? AND email_verified_at IS NULL)`
      )
      .bind(email, found.id),
    // SQLite evaluates every SET expression against the row as it was, so the CASEs see the old
    // email_verified_at.
    db
      .prepare(
        `UPDATE customers
         SET password_hash = CASE WHEN email_verified_at IS NULL THEN NULL ELSE password_hash END,
             salt = CASE WHEN email_verified_at IS NULL THEN NULL ELSE salt END,
             password_changed_at = CASE WHEN email_verified_at IS NULL AND password_hash IS NOT NULL
                                        THEN CURRENT_TIMESTAMP ELSE password_changed_at END,
             email_verified_at = COALESCE(email_verified_at, CURRENT_TIMESTAMP)
         WHERE id = ?`
      )
      .bind(found.id),
  ]);
  const row = await db.prepare('SELECT id, email FROM customers WHERE id = ?').bind(found.id).first<{ id: number; email: string }>();
  return row ?? null;
}

/**
 * Who this LeftHandDev profile is here: the shop admin it belongs to, else the customer for its verified
 * email, else null (the email is not verified). Never makes an admin.
 */
export async function lhdIdentityFor(db: DB, profile: LhdProfile, env: Env = process.env): Promise<LhdIdentity | null> {
  if (!lhdVerifiedEmail(profile)) return null;
  const admin = await lhdAdminFor(db, profile, env);
  if (admin) return { role: 'admin', id: admin.id, email: admin.email };
  const customer = await lhdCustomerFor(db, profile);
  return customer ? { role: 'customer', id: customer.id, email: customer.email } : null;
}
