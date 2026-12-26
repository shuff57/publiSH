import { bufferToHex } from './auth/hex';
import { siteStatement } from './site-key-db';
import type { Db } from './trials';

export const CLOUDFLARE_DOMAIN_CALLBACK = '/api/publish/shop-domain/cloudflare/callback';
export const CLOUDFLARE_DOMAIN_LAUNCH = '/api/publish/shop-domain/cloudflare/start';
export const CLOUDFLARE_DOMAIN_COOKIE = '__Host-publish-domain-cloudflare';
export const CLOUDFLARE_DOMAIN_TTL = 600;
export const domainOAuthNonce = () => bufferToHex(crypto.getRandomValues(new Uint8Array(32)));
export const isDomainOAuthNonce = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const sha256 = (value: string) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
export const domainBrowserBinding = async (nonce: string, admin: string) => bufferToHex(await sha256(JSON.stringify([nonce, admin])));
export const cloudflareCallbackCookie = (state: string) => `__Host-publish-cf-${state}`;

export function domainOAuthCookie(req: Request, name: string) {
  return req.headers.get('cookie')?.split(';').map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`))?.slice(name.length + 1);
}

const DASH = 'https://dash.cloudflare.com';
export const CLOUDFLARE_BROKER_ORIGIN = 'https://publish.lefthanddev.com';
export const CALLBACK_URL = new URL(CLOUDFLARE_DOMAIN_CALLBACK, CLOUDFLARE_BROKER_ORIGIN).href;
const SCOPES = ['zone.read', 'dns.write'];
type OAuthConfig = { id: string; secret: string };

export function domainOAuthConfig(env: Record<string, unknown>): OAuthConfig | null {
  const id = typeof env.CF_DOMAIN_OAUTH_CLIENT_ID === 'string' ? env.CF_DOMAIN_OAUTH_CLIENT_ID.trim() : '';
  const secret = typeof env.CF_DOMAIN_OAUTH_CLIENT_SECRET === 'string' ? env.CF_DOMAIN_OAUTH_CLIENT_SECRET.trim() : '';
  return id && secret ? { id, secret } : null;
}

export async function purgeExpiredDomainOAuth(db: Db) {
  await db.prepare('DELETE FROM shop_domain_cloudflare_oauth WHERE expires_at <= ?').bind(Date.now()).run();
}

export async function startDomainOAuth(db: Db, shop: {
  site: string; hostname: string; proof: string; browserBinding: string; returnOrigin: string;
}) {
  const state = domainOAuthNonce();
  const verifier = domainOAuthNonce();
  const ticket = domainOAuthNonce();
  await purgeExpiredDomainOAuth(db);
  await siteStatement(db, `INSERT INTO shop_domain_cloudflare_oauth
      (site, state, hostname, proof, browser_binding, return_origin, verifier, expires_at, launch_ticket)
    VALUES (?site, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(site) DO UPDATE SET
      state = excluded.state, hostname = excluded.hostname, proof = excluded.proof,
      browser_binding = excluded.browser_binding, return_origin = excluded.return_origin,
      verifier = excluded.verifier, expires_at = excluded.expires_at, launch_ticket = excluded.launch_ticket,
      callback_binding = NULL, code = NULL`,
  shop.site, state, shop.hostname, shop.proof, shop.browserBinding, shop.returnOrigin, verifier,
  Date.now() + CLOUDFLARE_DOMAIN_TTL * 1000, bufferToHex(await sha256(ticket))).run();
  // Not a link: the shop's Domain page posts the ticket, so the broker learns which origin's page sent this browser.
  return { action: new URL(CLOUDFLARE_DOMAIN_LAUNCH, CLOUDFLARE_BROKER_ORIGIN).href, ticket };
}

/** Where a refused start links back to. Reading it leaves the ticket usable. */
export async function domainOAuthReturn(db: Db, ticket: string) {
  const attempt = await db.prepare('SELECT return_origin FROM shop_domain_cloudflare_oauth WHERE launch_ticket = ?')
    .bind(bufferToHex(await sha256(ticket))).first<{ return_origin: string }>();
  return attempt ? new URL('/admin/domain', attempt.return_origin).href : undefined;
}

/**
 * The launch exposes state only after a single-use ticket has bound a browser posting from that shop's own origin.
 * A browser sets Origin itself, and another site cannot make it name the shop.
 */
export async function launchDomainOAuth(db: Db, config: OAuthConfig, ticket: string, origin: string) {
  const nonce = domainOAuthNonce();
  const attempt = await db.prepare(`UPDATE shop_domain_cloudflare_oauth SET launch_ticket = NULL, callback_binding = ?
    WHERE launch_ticket = ? AND return_origin = ? AND expires_at > ? RETURNING state, verifier`)
    .bind(bufferToHex(await sha256(nonce)), bufferToHex(await sha256(ticket)), origin, Date.now()).first<{ state: string; verifier: string }>();
  if (!attempt) return null;
  const { state, verifier } = attempt;
  const digest = new Uint8Array(await sha256(verifier));
  const challenge = btoa(String.fromCharCode(...digest)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const url = new URL('/oauth2/auth', DASH);
  url.search = new URLSearchParams({
    client_id: config.id, redirect_uri: CALLBACK_URL, response_type: 'code', scope: SCOPES.join(' '),
    state, code_challenge: challenge, code_challenge_method: 'S256',
  }).toString();
  return { url, state, nonce };
}

/** The public callback only stages the code. The originating admin browser makes the signed completion request. */
export async function stageDomainOAuthCallback(db: Db, state: string, code: string, nonce: string | undefined) {
  const attempt = isDomainOAuthNonce(nonce) ? await db.prepare(`UPDATE shop_domain_cloudflare_oauth SET code = ?
    WHERE state = ? AND expires_at > ? AND code IS NULL AND callback_binding = ? RETURNING return_origin`)
    .bind(code, state, Date.now(), bufferToHex(await sha256(nonce))).first<{ return_origin: string }>() : null;
  if (!attempt) {
    // An approval that reached some other browser ends the attempt, so its return address cannot be replayed in the one
    // that started. A staged approval is kept: reloading the return page must not undo it.
    await db.prepare('DELETE FROM shop_domain_cloudflare_oauth WHERE state = ? AND code IS NULL').bind(state).run();
    return null;
  }
  const url = new URL('/admin/domain', attempt.return_origin);
  url.hash = new URLSearchParams({ cloudflare: state }).toString();
  return url;
}

export function claimDomainOAuth(db: Db, shop: {
  site: string; hostname: string; proof: string; browserBinding: string; state: string;
}) {
  return siteStatement(db, `DELETE FROM shop_domain_cloudflare_oauth
    WHERE site = ?site AND hostname = ? AND proof = ? AND browser_binding = ? AND state = ?
      AND expires_at > ? AND code IS NOT NULL RETURNING code, verifier`,
  shop.site, shop.hostname, shop.proof, shop.browserBinding, shop.state, Date.now()).first<{ code: string; verifier: string }>();
}

export async function withDomainOAuthToken<T>(config: OAuthConfig, attempt: { code: string; verifier: string },
  fetcher: typeof fetch, operation: (token: string, signal: AbortSignal) => Promise<T>) {
  const deadline = AbortSignal.timeout(18_000);
  const post = (endpoint: string, body: Record<string, string>, signal: AbortSignal) => fetcher(new URL(endpoint, DASH), {
    method: 'POST', redirect: 'manual', signal,
    body: new URLSearchParams({ ...body, client_id: config.id, client_secret: config.secret }),
  });
  const response = await post('/oauth2/token', {
    grant_type: 'authorization_code', code: attempt.code, code_verifier: attempt.verifier, redirect_uri: CALLBACK_URL,
  }, deadline);
  if (!response.ok) throw new Error('Cloudflare token exchange failed');
  const grant = await response.json() as { access_token?: unknown; refresh_token?: unknown; scope?: unknown; expires_in?: unknown; token_type?: unknown };
  const token = grant.access_token;
  if (typeof token !== 'string' || !token) throw new Error('Cloudflare did not return an access token');
  try {
    if (grant.token_type !== undefined && String(grant.token_type).toLowerCase() !== 'bearer') throw new Error('Unexpected token type');
    if (grant.scope !== undefined) {
      const granted = typeof grant.scope === 'string' ? grant.scope.trim().split(/\s+/) : [];
      if (!SCOPES.every((scope) => granted.includes(scope))) throw new Error('DNS permission missing');
    }
    const seconds = Number(grant.expires_in);
    if (Number.isFinite(seconds) && seconds <= 0) throw new Error('Cloudflare token expired');
    const signal = seconds > 0 && seconds < 18 ? AbortSignal.any([deadline, AbortSignal.timeout(Math.floor(seconds * 1000))]) : deadline;
    return await operation(token, signal);
  } finally {
    const revoke = async (credential: string, hint: string) => {
      try {
        const result = await post('/oauth2/revoke', { token: credential, token_type_hint: hint }, AbortSignal.timeout(3000));
        if (!result.ok) throw new Error();
      } catch {
        console.warn('[shop domain] Cloudflare token revocation did not complete');
      }
    };
    await Promise.all([revoke(token, 'access_token'),
      ...(typeof grant.refresh_token === 'string' && grant.refresh_token ? [revoke(grant.refresh_token, 'refresh_token')] : [])]);
  }
}
