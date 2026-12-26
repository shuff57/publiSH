// publiSH's Google service account, for Search Console (lib/search-console.ts). Its key is a secret on publiSH's own
// Worker only (GOOGLE_SEARCH_KEY: the JSON key file Google gives, as one string), never on a client site. The account
// has no project roles; it can only do what Search Console and Site Verification let it do for the sites it verified.
//
// An access token comes from the OAuth 2.0 JWT bearer grant: a JWT signed with the account's private key (RS256,
// WebCrypto), exchanged at Google's token address for a token good for an hour, kept in memory until a minute before it
// runs out. Exactly two scopes. Neither the key, the JWT nor the token is ever logged or stored.

export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const SEARCH_SCOPES = ['https://www.googleapis.com/auth/siteverification', 'https://www.googleapis.com/auth/webmasters'] as const;

export interface ServiceAccount {
  clientEmail: string;
  privateKey: string;
}

/** The key from the Worker's env, or null when it is missing or not a service account key (callers then say "not set up"). */
export function searchAccount(env: Record<string, unknown>): ServiceAccount | null {
  const raw = typeof env.GOOGLE_SEARCH_KEY === 'string' ? env.GOOGLE_SEARCH_KEY.trim() : '';
  if (!raw) return null;
  try {
    const k = JSON.parse(raw) as { type?: unknown; client_email?: unknown; private_key?: unknown };
    if (k.type !== 'service_account' || typeof k.client_email !== 'string' || !/^[^\s@]+@[^\s@]+\.iam\.gserviceaccount\.com$/.test(k.client_email)) return null;
    if (typeof k.private_key !== 'string' || !k.private_key.includes('-----BEGIN ' + 'PRIVATE KEY-----')) return null;
    return { clientEmail: k.client_email, privateKey: k.private_key };
  } catch {
    return null;
  }
}

const enc = new TextEncoder();
const b64u = (bytes: ArrayBuffer | Uint8Array) => {
  let s = '';
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const b64uJson = (o: unknown) => b64u(enc.encode(JSON.stringify(o)));

function pkcs8(pem: string): ArrayBuffer {
  const body = pem.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, '').replace(/\s+/g, '');
  const bin = atob(body);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

/** The signed JWT the token request carries (exported for the tests). */
export async function searchJwt(a: ServiceAccount, nowSec = Math.floor(Date.now() / 1000)): Promise<string> {
  const key = await crypto.subtle.importKey('pkcs8', pkcs8(a.privateKey), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const unsigned = `${b64uJson({ alg: 'RS256', typ: 'JWT' })}.${b64uJson({ iss: a.clientEmail, scope: SEARCH_SCOPES.join(' '), aud: GOOGLE_TOKEN_URL, iat: nowSec, exp: nowSec + 3600 })}`;
  return `${unsigned}.${b64u(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, enc.encode(unsigned)))}`;
}

let memo: { email: string; token: string; until: number } | null = null;
/** For the tests: forget the token kept in memory. */
export const forgetSearchToken = () => void (memo = null);

export class GoogleError extends Error {
  constructor(
    readonly status: number,
    readonly step: string
  ) {
    super(`Google answered ${status} (${step})`);
  }
}

/** An access token for the two scopes: the one in memory while it has more than a minute left, else a new one. */
export async function searchToken(a: ServiceAccount, fetchImpl: typeof fetch = fetch, nowMs = Date.now()): Promise<string> {
  if (memo && memo.email === a.clientEmail && memo.until > nowMs) return memo.token;
  const assertion = await searchJwt(a, Math.floor(nowMs / 1000));
  const res = await fetchImpl(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString(),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new GoogleError(res.status, 'token');
  const j = (await res.json().catch(() => ({}))) as { access_token?: unknown; expires_in?: unknown };
  if (typeof j.access_token !== 'string' || !j.access_token) throw new GoogleError(502, 'token');
  const life = typeof j.expires_in === 'number' && j.expires_in > 120 ? j.expires_in : 3600;
  memo = { email: a.clientEmail, token: j.access_token, until: nowMs + (life - 60) * 1000 };
  return j.access_token;
}
