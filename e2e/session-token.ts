// A signed-in browser state for the e2e tests WITHOUT signing in: the session cookie is minted here with
// the site's AUTH_SECRET, exactly the token Auth.js would have set (lib/auth/config.ts jwt/session callbacks
// read id, email, role, customerId from it). The sign-in itself is LeftHandDev now; there is no password
// form to drive and no test sign-in in the app. Pure functions so __tests__/e2e-session.test.ts can prove
// the app accepts what they make.
import { encode } from '@auth/core/jwt';

export interface SessionUser {
  id: string;
  email: string;
  role: 'admin' | 'customer';
  customerId?: number;
}

/** Auth.js's session cookie name for this address: the Secure prefix on https. It is also the JWT salt. */
export function sessionCookieName(baseURL: string): string {
  return baseURL.startsWith('https:') ? '__Secure-authjs.session-token' : 'authjs.session-token';
}

const MAX_AGE_SEC = 60 * 60 * 6; // a test run, not 30 days

export async function mintSessionCookie(opts: { secret: string; baseURL: string; user: SessionUser }) {
  if (!opts.secret) throw new Error('Minting a session needs the site’s AUTH_SECRET (E2E_AUTH_SECRET).');
  const name = sessionCookieName(opts.baseURL);
  const { id, email, role, customerId } = opts.user;
  const value = await encode({
    token: { id, email, sub: id, role, ...(customerId ? { customerId } : {}) },
    secret: opts.secret,
    salt: name,
    maxAge: MAX_AGE_SEC,
  });
  return { name, value, expires: Math.floor(Date.now() / 1000) + MAX_AGE_SEC };
}

/** Playwright's storageState shape: the one session cookie, host-only, as the browser would hold it. */
export async function sessionStorageState(opts: { secret: string; baseURL: string; user: SessionUser }) {
  const m = await mintSessionCookie(opts);
  const url = new URL(opts.baseURL);
  return {
    cookies: [
      {
        name: m.name,
        value: m.value,
        domain: url.hostname,
        path: '/',
        expires: m.expires,
        httpOnly: true,
        secure: url.protocol === 'https:',
        sameSite: 'Lax' as const,
      },
    ],
    origins: [] as { origin: string; localStorage: { name: string; value: string }[] }[],
  };
}
