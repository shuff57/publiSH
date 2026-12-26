import NextAuth, { CredentialsSignin } from 'next-auth';
import Credentials from 'next-auth/providers/credentials';
import Google from 'next-auth/providers/google';
import { getD1 } from '@/lib/db';
import { verifyPassword } from '@/lib/auth/password';
import { releaseLoginAttempt, reserveLoginAttempt } from '@/lib/auth/login-limit';
import { googleLinkConflict, linkGoogleToCustomer } from '@/lib/auth/link-google';
import { PLATFORM_OWNER_ID, adminByPassword, redeemHandoff } from '@/lib/auth/handoff';

/** How long the platform owner's handoff session lasts from its sign-in (id 0, no admin_users row). */
export const OWNER_SESSION_MS = 12 * 60 * 60 * 1000;
import { LHD_PROVIDER_ID, LHD_REFUSED_URL, isLhdAuthEnabled, lhdIdentityFor, lhdProvider, lhdVerifiedEmail } from '@/lib/auth/lefthanddev';
import { passwordLoginAllowed } from '@/lib/auth/grace';
import { isOpenPreview, previewEmail } from '@/lib/preview';
import { site } from '@/lib/site';

/** Thrown from authorize() when the login throttle trips; the login page shows a wait message. */
export class TooManyAttemptsError extends CredentialsSignin {
  code = 'too_many_attempts';
}

type Role = 'admin' | 'customer';

declare module 'next-auth' {
  interface Session {
    user: {
      id: string;
      email: string;
      name?: string | null;
      image?: string | null;
      role?: Role;
      customerId?: number;
    };
  }
  interface User {
    role?: Role;
    customerId?: number;
    // Snapshot of customers.password_changed_at at a PASSWORD sign-in, so a password reset ends
    // that session. LeftHandDev sessions carry none (grace period only, lib/auth/grace.ts).
    passwordChangedAt?: string | null;
  }
}

type CustomerAuthRow = {
  id: number;
  email: string;
  name: string;
  password_hash: string | null;
  salt: string | null;
  google_sub: string | null;
  password_changed_at: string | null;
};

// Only register Google when both env vars are present. Including the
// provider with missing secrets makes NextAuth throw "There is a problem
// with the server configuration" on /api/auth/signin/google.
const googleEnabled = Boolean(process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET);

export const isGoogleAuthEnabled = (): boolean => googleEnabled;

// "Sign in with LeftHandDev" (lib/auth/lefthanddev.ts): the one sign-in for admins and shoppers,
// registered only when its secrets are set, for the same reason as Google.
const lhdEnabled = isLhdAuthEnabled();

// Cross-subdomain SSO: when set (production deploy only, via wrangler [vars]),
// the session cookie is scoped to the parent domain so one admin login at
// example.com also authenticates dash.example.com. Left unset in dev and on
// *.workers.dev — a parent-domain + Secure cookie there would either fail to set
// (http://localhost) or be rejected by the browser (Domain must cover the
// request host), which would break login on those origins.
const cookieDomain = process.env.AUTH_COOKIE_DOMAIN;

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers: [
    ...(googleEnabled ? [Google] : []),
    ...(lhdEnabled ? [lhdProvider()] : []),
    Credentials({
      id: 'unified-credentials',
      credentials: {
        email: { label: 'Email', type: 'email' },
        password: { label: 'Password', type: 'password' },
      },
      // Checks admin_users first, then customers. Same password is rare
      // but explicit — admin wins if (somehow) both tables match.
      async authorize(credentials, request) {
        // Ended by PASSWORD_LOGIN=off (lib/auth/grace.ts), read now, not at start-up.
        if (!passwordLoginAllowed()) return null;
        if (!credentials?.email || !credentials?.password) return null;
        const email = String(credentials.email).trim().toLowerCase();
        const password = credentials.password as string;
        // Cap length so a giant payload can't pin the Worker CPU on PBKDF2.
        if (password.length > 128) return null;
        const db = getD1();
        // Throttle password guesses (per IP, per email+IP, per email): each attempt takes a slot
        // atomically before the password is checked and a correct password gives it back. Done
        // outside the try so the distinct error reaches the client.
        if (!(await reserveLoginAttempt(db, request, email))) throw new TooManyAttemptsError();
        try {
          const admin = await adminByPassword(db, email, password);
          if (admin) {
            await releaseLoginAttempt(db, request, email);
            return { id: String(admin.id), email: admin.email, role: 'admin' };
          }

          const customer = await db
            .prepare(
              'SELECT id, email, name, password_hash, salt, google_sub, password_changed_at FROM customers WHERE email = ?'
            )
            .bind(email)
            .first<CustomerAuthRow>();
          if (customer && customer.password_hash && customer.salt) {
            const valid = await verifyPassword(password, customer.password_hash, customer.salt);
            if (valid) {
              await releaseLoginAttempt(db, request, email);
              return {
                id: String(customer.id),
                email: customer.email,
                name: customer.name,
                role: 'customer',
                customerId: customer.id,
                passwordChangedAt: customer.password_changed_at,
              };
            }
          }

          return null;
        } catch {
          return null;
        }
      },
    }),
    // publiSH's one login page (lib/auth/handoff.ts): a one-time pass from publiSH, made after it
    // checked this admin's email and password with this site. Admins only; the pass works once.
    Credentials({
      id: 'handoff',
      credentials: { token: { label: 'Pass', type: 'text' } },
      async authorize(credentials) {
        const admin = await redeemHandoff(getD1(), String(credentials?.token ?? '')).catch(() => null);
        return admin ? { id: String(admin.id), email: admin.email, role: 'admin' } : null;
      },
    }),
  ],
  session: { strategy: 'jwt' },
  // Only override when a parent domain is configured; otherwise fall back to
  // Auth.js defaults (host-only cookie). Name must match the v5 secure-context
  // default — Auth.js merges `cookies` per top-level key, so omitting the name
  // here would leave the session cookie nameless and break sign-in.
  ...(cookieDomain
    ? {
        cookies: {
          sessionToken: {
            name: '__Secure-authjs.session-token',
            options: {
              httpOnly: true,
              sameSite: 'lax' as const,
              path: '/',
              secure: true,
              domain: cookieDomain,
            },
          },
        },
      }
    : {}),
  callbacks: {
    async signIn({ account, profile }) {
      // LeftHandDev signs in anyone whose email it has verified (admin or customer, decided in jwt()
      // below); an unverified email goes back to /login with a message.
      if (account?.provider === LHD_PROVIDER_ID) {
        return lhdVerifiedEmail(profile) ? true : LHD_REFUSED_URL;
      }
      if (account?.provider === 'google') {
        if (!passwordLoginAllowed()) return false; // grace period over (lib/auth/grace.ts)
        if (!profile?.email_verified || !profile?.email) return false;
        if (await googleLinkConflict(getD1(), String(profile.email), String(profile.sub))) {
          return false;
        }
      }
      return true;
    },
    async jwt({ token, user, account, profile }) {
      // Credentials (admin or customer) — user is populated only on initial sign-in
      if (user) {
        // When this session began (ms), so a later password change ends it (the preview login, below).
        token.authAtMs = Date.now();
        token.id = user.id ?? token.id;
        token.email = user.email ?? token.email;
        if (user.role) token.role = user.role;
        if (user.customerId) token.customerId = user.customerId;
        if (user.passwordChangedAt !== undefined) {
          token.pwdAt = user.passwordChangedAt;
        }
      }

      // LeftHandDev — an admin (verified email + admin group + an admin_users row) or else a customer
      // (the customers row for the verified email, made if need be). An unverified email gets no
      // session (only null clears the cookie in Auth.js).
      if (account?.provider === LHD_PROVIDER_ID) {
        const who = await lhdIdentityFor(getD1(), profile);
        if (!who) return null;
        token.id = String(who.id);
        token.email = who.email;
        token.role = who.role;
        if (who.role === 'customer') token.customerId = who.id;
        else delete token.customerId;
        delete token.pwdAt;
        return token;
      }

      // Google OAuth — upsert customer on first sign-in and attach role + customerId
      if (account?.provider === 'google' && profile?.email) {
        const db = getD1();
        const googleSub = String(profile.sub);
        const email = String(profile.email).trim().toLowerCase();
        const displayName = (profile.name as string | undefined) ?? email;

        // signIn() already required email_verified, so a Google identity whose
        // email matches admin_users is that admin. Without this the admin was
        // always downgraded to a customer session.
        const admin = await db
          .prepare('SELECT id, email FROM admin_users WHERE lower(email) = ?')
          .bind(email)
          .first<{ id: number; email: string }>();
        if (admin) {
          token.id = String(admin.id);
          token.email = admin.email;
          token.role = 'admin';
          delete token.customerId;
          delete token.pwdAt;
          return token;
        }

        let customer = await db
          .prepare(
            'SELECT id, email, name, password_changed_at FROM customers WHERE google_sub = ?'
          )
          .bind(googleSub)
          .first<{ id: number; email: string; name: string; password_changed_at: string | null }>();

        if (!customer) {
          const byEmail = await db
            .prepare('SELECT id, email, name, password_changed_at FROM customers WHERE lower(email) = ? ORDER BY id LIMIT 1')
            .bind(email)
            .first<{ id: number; email: string; name: string; password_changed_at: string | null }>();
          if (byEmail) {
            const linked = await linkGoogleToCustomer(db, byEmail.id, googleSub);
            // Row already belongs to a different Google identity (signIn's
            // pre-check lost a race): refuse. Only a null token clears the
            // session cookie in Auth.js; {} would read as signed in.
            if (!linked) return null;
            customer = { ...byEmail, password_changed_at: linked.pwdAt };
          } else {
            const result = await db
              .prepare(
                `INSERT INTO customers (name, email, google_sub, email_verified_at)
                 VALUES (?, ?, ?, CURRENT_TIMESTAMP)`
              )
              .bind(displayName, email, googleSub)
              .run();
            customer = {
              id: Number(result.meta.last_row_id),
              email,
              name: displayName,
              password_changed_at: null,
            };
          }
        }

        token.id = String(customer.id);
        token.email = customer.email;
        token.role = 'customer';
        token.customerId = customer.id;
        token.pwdAt = customer.password_changed_at;
      }

      // On every later request a customer token is checked against its customers row: gone (removed),
      // or its email no longer the row's (the account was deleted and the row kept as an anonymised
      // stub, lib/account-deletion.ts), means no session. Null, not {}: only null clears the cookie.
      // A password-era token (pwdAt, grace period only) also ends when the password was changed after
      // it was issued. Fails OPEN on a D1 error, so an outage does not sign every customer out.
      // The preview login's session ends when the owner board gives it a new password
      // (app/api/publish/preview-password). Only that one login, only while the site is a preview or trial,
      // so no other admin (and nothing on 4U3D) pays for the extra read. Fails OPEN on a D1 error or a
      // database without the column (migration 0071), like the customer check below.
      if (!user && !account && token.role === 'admin' && isOpenPreview() && String(token.email ?? '').trim().toLowerCase() === previewEmail(site().key)) {
        try {
          const row = await getD1()
            .prepare('SELECT password_changed_at FROM admin_users WHERE lower(email) = ?')
            .bind(previewEmail(site().key))
            .first<{ password_changed_at: string | null }>();
          const began = typeof token.authAtMs === 'number' ? token.authAtMs : typeof token.iat === 'number' ? token.iat * 1000 : null;
          const changed = row?.password_changed_at ? Date.parse(row.password_changed_at) : NaN;
          if (began !== null && Number.isFinite(changed) && began < changed) return null;
        } catch {
          // fail open
        }
      }

      // Every later request of an admin session is checked against its admin_users row (same id, same email): a
      // removed admin, or the row behind a leaked password once it's deleted, is signed out on the next request,
      // whatever the site's stage. A session token alone was enough before, for up to Auth.js's 30 days.
      //  - FAILS CLOSED when the row is gone, or the token's id isn't a row id: that is the point of the check.
      //  - FAILS OPEN on a D1 error, like the customer and preview checks around it: an outage must not sign every
      //    admin out mid-edit, and it can't sign anyone in (a session still needs a valid token from a real sign-in).
      //  - The platform owner's session from publiSH's handoff (id 0, PLATFORM_OWNER_ID) has no row by design: its pass
      //    was checked against the owner group when it was made (lib/auth/handoff.ts). Instead it lasts at most
      //    OWNER_SESSION_MS from its sign-in, so a pass minted with a leaked site secret can't live for 30 days; the
      //    owner opens the admin again from publiSH's board. Only `authAtMs` counts: Auth.js renews `iat` every time it
      //    re-encodes the token, so `iat` would be an idle timeout, not a cap. A token without `authAtMs` (owner
      //    handoffs from before it existed) ends at once. This limits one session's length; only re-keying the site
      //    (lib/handoff-secret.ts) contains a leaked site value.
      if (!user && !account && token.role === 'admin' && String(token.id ?? '') === String(PLATFORM_OWNER_ID)) {
        if (typeof token.authAtMs !== 'number' || Date.now() - token.authAtMs > OWNER_SESSION_MS) return null;
      }
      if (!user && !account && token.role === 'admin' && String(token.id ?? '') !== String(PLATFORM_OWNER_ID)) {
        const id = Number(token.id);
        const email = String(token.email ?? '').trim().toLowerCase();
        if (!Number.isInteger(id) || id <= 0 || !email) return null;
        try {
          const row = await getD1().prepare('SELECT id FROM admin_users WHERE id = ? AND lower(email) = ?').bind(id, email).first<{ id: number }>();
          if (!row) return null;
        } catch {
          // fail open: a database error, never a missing row
        }
      }

      if (!user && !account && token.role === 'customer') {
        if (!token.customerId) return null;
        try {
          const row = await getD1()
            .prepare('SELECT email, password_changed_at FROM customers WHERE id = ?')
            .bind(token.customerId)
            .first<{ email: string; password_changed_at: string | null }>();
          if (!row) return null;
          if (row.email.trim().toLowerCase() !== String(token.email ?? '').trim().toLowerCase()) return null;
          if (typeof token.pwdAt === 'string' && row.password_changed_at && token.pwdAt < row.password_changed_at) {
            return null;
          }
        } catch {
          // fail open
        }
      }

      return token;
    },
    async session({ session, token }) {
      // Read all user fields straight from the token. When jwt() returned {}
      // (customer password was reset after this JWT was issued), every field
      // here is undefined, which we surface as empty string / undefined so
      // role/customerId/id/email are all simultaneously zeroed — no caller
      // can be fooled into trusting a partially-valid session by checking
      // session.user.id without also checking role.
      session.user.id = (token?.id as string) ?? '';
      session.user.email = (token?.email as string) ?? '';
      session.user.role = token?.role as Role | undefined;
      session.user.customerId = token?.customerId as number | undefined;
      return session;
    },
  },
});
