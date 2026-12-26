// publiSH's one login page (publish.lefthanddev.com/login) signs a site's owner in with LeftHandDev: a
// hand-written OpenID Connect authorization-code + PKCE round trip (Auth.js is not used here: this
// Worker has no sessions, only a short state cookie, and the result is a one-time pass, not a login).
//
//   /api/publish/login/start     -> state + nonce + PKCE verifier into a short cookie, browser to Rauthy
//   /api/publish/login/callback  -> state checked, code traded, ID TOKEN VERIFIED (signature RS256 from
//                                   Rauthy's JWKS, iss, aud/azp, exp, nonce, email_verified === true), and
//                                   only then are the hosted sites asked whether that email is one of
//                                   their admins (lib/publish-login.ts askSitesByLhd). The pass, its hash,
//                                   60 seconds and one use are unchanged (lib/auth/handoff.ts).
//
// Needs its OWN Rauthy client (the central origin has its own redirect URI): PUBLISH_LHD_ID and
// PUBLISH_LHD_SECRET on the publiSH Worker. Rauthy client settings: confidential, authorization code,
// PKCE S256, ID token alg RS256, redirect URI `https://publish.lefthanddev.com/api/publish/login/callback`,
// and `groups` as a default scope next to openid, email and profile. Without the two variables the login
// page says sign-in is not set up and shows no button.
import { LHD_ISSUER } from '@/lib/auth/lefthanddev';
import { constantTimeEqual } from '@/lib/auth/hex';
import { siteContactScope } from '@/lib/publish-login-sites';
import { STAGING_BOARD_ORIGIN } from '@/lib/staging-isolation';

export const PUBLISH_LHD_COOKIE = '__Host-publish_lhd';
export const PUBLISH_LHD_CALLBACK_PATH = '/api/publish/login/callback';
const DEFAULT_ORIGIN = 'https://publish.lefthanddev.com';
const SCOPE = 'openid email profile groups';
/** A started sign-in is good for ten minutes. */
const STATE_TTL_SEC = 600;
/** Clock skew allowed between publiSH and Rauthy. */
const SKEW_SEC = 60;

type Env = Record<string, unknown>;

export interface PublishLhdConfig {
  clientId: string;
  clientSecret: string;
  /** Rauthy's issuer exactly as its discovery document and ID tokens state it. */
  issuer: string;
  /** publiSH's own origin: scoped copies require PUBLISH_STAGING_LOGIN_ORIGIN. */
  origin: string;
}

/** The central client's settings, or null when it is not set up (no id or no secret). */
export function publishLhdConfig(env: Env): PublishLhdConfig | null {
  const clientId = typeof env.PUBLISH_LHD_ID === 'string' ? env.PUBLISH_LHD_ID : '';
  const clientSecret = typeof env.PUBLISH_LHD_SECRET === 'string' ? env.PUBLISH_LHD_SECRET : '';
  if (!clientId || !clientSecret) return null;
  const issuer = (typeof env.AUTH_LHD_ISSUER === 'string' && env.AUTH_LHD_ISSUER) || LHD_ISSUER;
  let origin: string;
  if (siteContactScope(env).active) {
    const staging = env.PUBLISH_STAGING_LOGIN_ORIGIN;
    const own = env.NEXT_PUBLIC_SITE_URL;
    if (typeof staging !== 'string' || typeof own !== 'string') return null;
    try {
      const u = new URL(staging);
      if (u.protocol !== 'https:' || u.username || u.password || u.pathname !== '/' || u.search || u.hash || u.origin !== STAGING_BOARD_ORIGIN || u.origin !== new URL(own).origin) return null;
      origin = u.origin;
    } catch { return null; }
  } else {
    origin = ((typeof env.PUBLISH_LOGIN_ORIGIN === 'string' && env.PUBLISH_LOGIN_ORIGIN) || DEFAULT_ORIGIN).replace(/\/$/, '');
  }
  return { clientId, clientSecret, issuer, origin };
}

export class IdTokenError extends Error {
  constructor(
    /** `unverified`: everything else was right but LeftHandDev has not verified the email. */
    public code: 'invalid' | 'unverified',
    message: string
  ) {
    super(message);
  }
}

// base64url with btoa/atob only, so this runs on a Worker without Node's Buffer.
const b64u = (bytes: ArrayBuffer | Uint8Array) => {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = '';
  for (const b of u8) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const fromB64u = (s: string) => {
  const p = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(p + '='.repeat((4 - (p.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};
const randomB64u = (n: number) => b64u(crypto.getRandomValues(new Uint8Array(n)));

export interface IdClaims {
  sub: string;
  email: string;
  groups: string[];
  name?: string;
}

type Jwk = JsonWebKey & { kid?: string };

/**
 * Checks an ID token and returns what it says. Throws IdTokenError. Accepts only RS256 (never `none` or
 * an HMAC), a key found by its `kid` in the given JWKS, the exact issuer, this client as audience (and as
 * authorized party when there are several), an unexpired token, THIS login's nonce, and an email that
 * LeftHandDev says it verified (a real `true`).
 */
export async function verifyIdToken(
  idToken: string,
  opts: { issuer: string; clientId: string; nonce: string; keys: Jwk[]; nowSec?: number }
): Promise<IdClaims> {
  const bad = (why: string) => new IdTokenError('invalid', why);
  const parts = typeof idToken === 'string' ? idToken.split('.') : [];
  if (parts.length !== 3 || parts.some((p) => !p)) throw bad('not a JWT');
  let header: { alg?: unknown; kid?: unknown };
  let claims: Record<string, unknown>;
  try {
    header = JSON.parse(new TextDecoder().decode(fromB64u(parts[0])));
    claims = JSON.parse(new TextDecoder().decode(fromB64u(parts[1])));
  } catch {
    throw bad('not a JWT');
  }
  if (header.alg !== 'RS256') throw bad('algorithm');
  if (typeof header.kid !== 'string' || !header.kid) throw bad('no key id');
  const jwk = opts.keys.find((k) => k.kid === header.kid && k.kty === 'RSA' && (!k.use || k.use === 'sig'));
  if (!jwk) throw bad('unknown key');
  let ok = false;
  try {
    const key = await crypto.subtle.importKey(
      'jwk',
      { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify']
    );
    ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, fromB64u(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  } catch {
    ok = false;
  }
  if (!ok) throw bad('signature');

  const now = opts.nowSec ?? Math.floor(Date.now() / 1000);
  if (claims.iss !== opts.issuer) throw bad('issuer');
  const aud = claims.aud;
  const audList = Array.isArray(aud) ? aud : [aud];
  if (!audList.includes(opts.clientId)) throw bad('audience');
  if ((audList.length > 1 || claims.azp !== undefined) && claims.azp !== opts.clientId) throw bad('authorized party');
  if (typeof claims.exp !== 'number' || claims.exp + SKEW_SEC <= now) throw bad('expired');
  if (claims.iat !== undefined && (typeof claims.iat !== 'number' || claims.iat > now + SKEW_SEC)) throw bad('issued in the future');
  if (claims.nbf !== undefined && (typeof claims.nbf !== 'number' || claims.nbf > now + SKEW_SEC)) throw bad('not yet valid');
  if (typeof claims.nonce !== 'string' || !constantTimeEqual(claims.nonce, opts.nonce)) throw bad('nonce');
  const email = typeof claims.email === 'string' ? claims.email.trim().toLowerCase() : '';
  if (!email.includes('@')) throw bad('no email');
  if (claims.email_verified !== true) throw new IdTokenError('unverified', 'email not verified');
  const groups = Array.isArray(claims.groups) ? claims.groups.filter((g): g is string => typeof g === 'string') : [];
  return {
    sub: typeof claims.sub === 'string' ? claims.sub : '',
    email,
    groups,
    ...(typeof claims.name === 'string' ? { name: claims.name } : {}),
  };
}

// --- the state cookie ------------------------------------------------------------------------------

interface LoginState {
  s: string; // state
  n: string; // nonce
  v: string; // PKCE verifier
  t: number; // started at (seconds)
  /** 'admin': started from publiSH's own /admin (lib/publish-owner.ts), so the way back goes there. */
  a?: 'admin';
}

/** Where this sign-in was started from, read from its own state cookie (never from the callback's query). */
export function readLoginIntent(cookieHeader: string | null): 'admin' | null {
  return readState(cookieHeader)?.a === 'admin' ? 'admin' : null;
}

/**
 * `__Host-` pins it to this exact origin (Secure, Path=/, no Domain), so a sibling subdomain cannot plant
 * one. Lax, not Strict: Strict would be dropped on the redirect back from LeftHandDev.
 */
function stateCookie(value: string, maxAge: number): string {
  return `${PUBLISH_LHD_COOKIE}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`;
}

/** The header that deletes the state cookie. */
export const clearStateCookie = () => stateCookie('', 0);

function readState(cookieHeader: string | null): LoginState | null {
  const raw = cookieHeader
    ?.split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${PUBLISH_LHD_COOKIE}=`))
    ?.slice(PUBLISH_LHD_COOKIE.length + 1);
  if (!raw) return null;
  try {
    const v = JSON.parse(new TextDecoder().decode(fromB64u(raw))) as LoginState;
    return typeof v.s === 'string' && typeof v.n === 'string' && typeof v.v === 'string' && typeof v.t === 'number' ? v : null;
  } catch {
    return null;
  }
}

// --- talking to Rauthy -----------------------------------------------------------------------------

type FetchImpl = typeof fetch;
interface Discovery {
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
}

const timeout = () => AbortSignal.timeout(8000);

/** Rauthy's endpoints, read from its discovery document, which must name the exact issuer and stay on its origin. */
async function discover(cfg: PublishLhdConfig, fetchImpl: FetchImpl): Promise<Discovery> {
  const res = await fetchImpl(`${cfg.issuer}.well-known/openid-configuration`, { signal: timeout(), redirect: 'manual' });
  if (!res.ok) throw new Error('discovery');
  const doc = (await res.json()) as Record<string, unknown>;
  const origin = new URL(cfg.issuer).origin;
  const same = (u: unknown): u is string => typeof u === 'string' && new URL(u).origin === origin;
  if (doc.issuer !== cfg.issuer || !same(doc.authorization_endpoint) || !same(doc.token_endpoint) || !same(doc.jwks_uri)) {
    throw new Error('discovery');
  }
  return doc as unknown as Discovery;
}

/** A started sign-in: where to send the browser, and the cookie that remembers it. */
export async function beginLogin(cfg: PublishLhdConfig, fetchImpl: FetchImpl = fetch, intent: 'admin' | null = null): Promise<{ url: string; cookie: string }> {
  const d = await discover(cfg, fetchImpl);
  const state: LoginState = { s: randomB64u(24), n: randomB64u(24), v: randomB64u(32), t: Math.floor(Date.now() / 1000), ...(intent === 'admin' ? { a: 'admin' as const } : {}) };
  const challenge = b64u(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(state.v)));
  const url = new URL(d.authorization_endpoint);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', cfg.clientId);
  url.searchParams.set('redirect_uri', cfg.origin + PUBLISH_LHD_CALLBACK_PATH);
  url.searchParams.set('scope', SCOPE);
  url.searchParams.set('state', state.s);
  url.searchParams.set('nonce', state.n);
  url.searchParams.set('code_challenge', challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  return { url: url.href, cookie: stateCookie(b64u(new TextEncoder().encode(JSON.stringify(state))), STATE_TTL_SEC) };
}

export class LoginFailed extends Error {
  constructor(public code: 'lhd_failed' | 'lhd_unverified') {
    super(code);
  }
}

/**
 * The end of the round trip: the browser's `state` must be the one in its cookie (and fresh), then the
 * code is traded and the ID TOKEN is verified. Returns the verified claims, or throws LoginFailed. Nothing
 * past this function runs on an unverified identity.
 */
export async function finishLogin(
  cfg: PublishLhdConfig,
  input: { code: string | null; state: string | null; cookieHeader: string | null },
  fetchImpl: FetchImpl = fetch,
  nowSec: number = Math.floor(Date.now() / 1000)
): Promise<IdClaims> {
  const saved = readState(input.cookieHeader);
  if (!saved || !input.state || !input.code) throw new LoginFailed('lhd_failed');
  if (!constantTimeEqual(saved.s, input.state) || nowSec - saved.t > STATE_TTL_SEC || saved.t > nowSec + SKEW_SEC) throw new LoginFailed('lhd_failed');
  try {
    const d = await discover(cfg, fetchImpl);
    const basic = btoa(`${encodeURIComponent(cfg.clientId)}:${encodeURIComponent(cfg.clientSecret)}`);
    const res = await fetchImpl(d.token_endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: `Basic ${basic}`, accept: 'application/json' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: input.code,
        redirect_uri: cfg.origin + PUBLISH_LHD_CALLBACK_PATH,
        code_verifier: saved.v,
      }),
      signal: timeout(),
      redirect: 'manual',
    });
    if (!res.ok) throw new LoginFailed('lhd_failed');
    const tokens = (await res.json()) as { id_token?: unknown };
    if (typeof tokens.id_token !== 'string' || !tokens.id_token) throw new LoginFailed('lhd_failed');
    const certs = await fetchImpl(d.jwks_uri, { signal: timeout(), redirect: 'manual' });
    if (!certs.ok) throw new LoginFailed('lhd_failed');
    const keys = ((await certs.json()) as { keys?: Jwk[] }).keys ?? [];
    return await verifyIdToken(tokens.id_token, { issuer: cfg.issuer, clientId: cfg.clientId, nonce: saved.n, keys, nowSec });
  } catch (e) {
    if (e instanceof LoginFailed) throw e;
    if (e instanceof IdTokenError && e.code === 'unverified') throw new LoginFailed('lhd_unverified');
    throw new LoginFailed('lhd_failed');
  }
}
