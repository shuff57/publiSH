import NextAuth, { CredentialsSignin } from 'next-auth';
import Credentials from 'next-auth/providers/credentials';
import Google from 'next-auth/providers/google';
import { getD1 } from '@/lib/db';
import { verifyPassword } from '@/lib/auth/password';
import { releaseLoginAttempt, reserveLoginAttempt } from '@/lib/auth/login-limit';
import { googleLinkConflict, linkGoogleToCustomer } from '@/lib/auth/link-google';
import { LHD_PROVIDER_ID, LHD_REFUSED_URL, isLhdAuthEnabled, lhdAdminFor, lhdProvider } from '@/lib/auth/lefthanddev';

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
    // Snapshot of customers.password_changed_at at sign-in; used to invalidate
    // JWTs after a password reset.
    passwordChangedAt?: string | null;
  }
}

type AdminUserRow = {
  id: number;
  email: string;
  password_hash: string;
  salt: string;
};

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

// "Sign in with LeftHandDev" (lib/auth/lefthanddev.ts): admins only, registered only when its
// secrets are set, for the same reason as Google.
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

          const admin = await db
            .prepare('SELECT id, email, password_hash, salt FROM admin_users WHERE email = ?')
            .bind(email)
            .first<AdminUserRow>();
          if (admin) {
            const valid = await verifyPassword(password, admin.password_hash, admin.salt);
            if (valid) {
              await releaseLoginAttempt(db, request, email);
              return { id: String(admin.id), email: admin.email, role: 'admin' };
            }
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
      // LeftHandDev signs in shop admins only; everyone else goes back to /login with a message.
      if (account?.provider === LHD_PROVIDER_ID) {
        return (await lhdAdminFor(getD1(), profile)) ? true : LHD_REFUSED_URL;
      }
      if (account?.provider === 'google') {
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
        token.id = user.id ?? token.id;
        token.email = user.email ?? token.email;
        if (user.role) token.role = user.role;
        if (user.customerId) token.customerId = user.customerId;
        if (user.passwordChangedAt !== undefined) {
          token.pwdAt = user.passwordChangedAt;
        }
      }

      // LeftHandDev — signIn() already required a verified email on an admin_users row. Looked up
      // again here so the session carries the admin's own id; a row that vanished in between
      // gets no session (only null clears the cookie in Auth.js).
      if (account?.provider === LHD_PROVIDER_ID) {
        const admin = await lhdAdminFor(getD1(), profile);
        if (!admin) return null;
        token.id = String(admin.id);
        token.email = admin.email;
        token.role = 'admin';
        delete token.customerId;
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

      // On every subsequent request for a customer token, re-check the
      // server-side password_changed_at. If it has moved past the token's
      // snapshot, the password was reset after this JWT was issued — drop
      // the user fields so the session callback returns an empty session
      // and the client is forced to sign in again.
      //
      // Fail-open on DB errors (return token unchanged) to avoid locking
      // every customer out during a transient D1 outage.
      if (!user && !account && token.role === 'customer' && token.customerId) {
        try {
          const row = await getD1()
            .prepare('SELECT password_changed_at FROM customers WHERE id = ?')
            .bind(token.customerId)
            .first<{ password_changed_at: string | null }>();
          const dbPwdAt = row?.password_changed_at ?? null;
          if (dbPwdAt) {
            const tokenPwdAt = typeof token.pwdAt === 'string' ? token.pwdAt : null;
            if (!tokenPwdAt || tokenPwdAt < dbPwdAt) {
              return {};
            }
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
