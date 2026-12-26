// The owner session's cookie (publiSH's own /admin, lib/publish-owner.ts): signing and reading it. Relative imports and
// Web Crypto only, so the Worker entry (custom-worker.js) can check it too, before it widens the owner pages' CSP.
import { constantTimeEqual } from './auth/hex';

export const OWNER_COOKIE = '__Host-publish_owner';
/** Eight hours, then sign in again. */
export const OWNER_SESSION_SEC = 8 * 60 * 60;
const MIN_SECRET = 32;

export interface OwnerSession {
  email: string;
  name?: string;
  /** Expires at (seconds). */
  exp: number;
}

/** The session secret from an environment, or null when it is missing or too short. */
export function ownerSecretFrom(env: Record<string, unknown>): string | null {
  const s = typeof env.PUBLISH_OWNER_SESSION_SECRET === 'string' ? env.PUBLISH_OWNER_SESSION_SECRET : '';
  return s.length >= MIN_SECRET ? s : null;
}

// base64url with btoa/atob only (Workers have no Buffer).
const b64u = (bytes: Uint8Array) => {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const fromB64u = (s: string) => {
  const p = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(p + '='.repeat((4 - (p.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};

async function sign(payload: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  // A label in the signed text, so a value signed for anything else never passes here.
  return b64u(new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`publish-owner-session.v1.${payload}`))));
}

const cookie = (value: string, maxAge: number) => `${OWNER_COOKIE}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`;

/** The Set-Cookie value for a fresh owner session. */
export async function ownerSessionCookie(who: { email: string; name?: string }, secret: string, nowSec = Math.floor(Date.now() / 1000)): Promise<string> {
  const s: OwnerSession = { email: who.email, ...(who.name ? { name: who.name.slice(0, 80) } : {}), exp: nowSec + OWNER_SESSION_SEC };
  const payload = b64u(new TextEncoder().encode(JSON.stringify(s)));
  return cookie(`${payload}.${await sign(payload, secret)}`, OWNER_SESSION_SEC);
}

export const clearOwnerCookie = () => cookie('', 0);

/** The owner session in this Cookie header, or null (missing, forged, expired, or no secret). */
export async function readOwnerSession(cookieHeader: string | null | undefined, secret: string | null, nowSec = Math.floor(Date.now() / 1000)): Promise<OwnerSession | null> {
  if (!secret || !cookieHeader) return null;
  const raw = cookieHeader
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${OWNER_COOKIE}=`))
    ?.slice(OWNER_COOKIE.length + 1);
  const [payload, mac, extra] = raw?.split('.') ?? [];
  if (!payload || !mac || extra !== undefined) return null;
  if (!constantTimeEqual(mac, await sign(payload, secret))) return null;
  try {
    const s = JSON.parse(new TextDecoder().decode(fromB64u(payload))) as OwnerSession;
    if (typeof s.email !== 'string' || !s.email.includes('@') || typeof s.exp !== 'number' || s.exp <= nowSec) return null;
    return s;
  } catch {
    return null;
  }
}

