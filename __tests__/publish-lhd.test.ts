// publiSH's one login page signs a site's owner in with LeftHandDev: an authorization-code + PKCE
// round trip whose id token is VERIFIED before any hosted site is asked whether that email is one
// of its admins (lib/publish-lhd.ts, app/api/publish/login/{start,callback}, lib/auth/handoff.ts).
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));

// These tests are about one site publiSH hands off to (4U3D). Any other built-in site with publishLogin (a client's) is
// set aside here, so adding one never changes what they check.
{
  const { SITES } = await import('@/lib/sites');
  for (const [k, v] of Object.entries(SITES)) if (k !== '4u3d') delete (v as { publishLogin?: boolean }).publishLogin;
}
const { IdTokenError, verifyIdToken, publishLhdConfig, PUBLISH_LHD_COOKIE } = await import('@/lib/publish-lhd');
const { LHD_ISSUER } = await import('@/lib/auth/lefthanddev');
const { askSitesByLhd } = await import('@/lib/publish-login');
const { redeemHandoff } = await import('@/lib/auth/handoff');
const { setSiteKey } = await import('@/lib/site');
const { showcaseAllows, showcaseGate } = await import('@/lib/showcase');
const startRoute = await import('@/app/api/publish/login/start/route');
const callbackRoute = await import('@/app/api/publish/login/callback/route');
const passwordRoute = await import('@/app/api/publish/login/route');
const handoffRoute = await import('@/app/api/auth/handoff/route');
const { default: PublishLogin } = await import('@/components/showcase/PublishLogin');
const { siteHandoffSecret } = await import('@/lib/handoff-secret');

const SECRET = 'a'.repeat(64);
const CLIENT = 'publish';
const ORIGIN = 'https://publish.lefthanddev.com';
const db = () => d1(sqlite);

// --- a throwaway signing key, and id tokens made with it ---------------------------------------
const b64u = (input: ArrayBuffer | string) =>
  Buffer.from(typeof input === 'string' ? new TextEncoder().encode(input) : new Uint8Array(input)).toString('base64url');
let keyPair: CryptoKeyPair;
let otherKey: CryptoKeyPair;
let jwk: JsonWebKey & { kid: string };
const rsa = { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' } as const;

beforeAll(async () => {
  keyPair = (await crypto.subtle.generateKey(rsa, true, ['sign', 'verify'])) as CryptoKeyPair;
  otherKey = (await crypto.subtle.generateKey(rsa, true, ['sign', 'verify'])) as CryptoKeyPair;
  jwk = { ...(await crypto.subtle.exportKey('jwk', keyPair.publicKey)), kid: 'k1', use: 'sig', alg: 'RS256' };
});

const NOW = 1_800_000_000;
const goodClaims = (over: Record<string, unknown> = {}) => ({
  iss: LHD_ISSUER, aud: CLIENT, sub: 'u1', exp: NOW + 600, iat: NOW - 5, nonce: 'n1',
  email: 'Owner@Example.com', email_verified: true, groups: ['3d4u-admin'], ...over,
});
async function makeToken(claims: Record<string, unknown>, header: Record<string, unknown> = {}, key: CryptoKey = keyPair.privateKey) {
  const h = b64u(JSON.stringify({ alg: 'RS256', kid: 'k1', typ: 'JWT', ...header }));
  const p = b64u(JSON.stringify(claims));
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${h}.${p}`));
  return `${h}.${p}.${b64u(sig)}`;
}
const verify = (token: string, over: Record<string, unknown> = {}) =>
  verifyIdToken(token, { issuer: LHD_ISSUER, clientId: CLIENT, nonce: 'n1', keys: [jwk], nowSec: NOW, ...over });

describe('verifying the id token', () => {
  it('accepts a good one and returns its claims', async () => {
    const c = await verify(await makeToken(goodClaims()));
    expect(c).toMatchObject({ email: 'owner@example.com', groups: ['3d4u-admin'] });
  });

  it('accepts an audience list that names this client, with this client as authorized party', async () => {
    await expect(verify(await makeToken(goodClaims({ aud: ['other', CLIENT], azp: CLIENT })))).resolves.toBeTruthy();
  });

  const bad: [string, () => Promise<string>][] = [
    ['a wrong issuer', () => makeToken(goodClaims({ iss: 'https://evil.example/auth/v1/' }))],
    ['an issuer without the trailing slash', () => makeToken(goodClaims({ iss: LHD_ISSUER.slice(0, -1) }))],
    ['a missing issuer', () => makeToken(goodClaims({ iss: undefined }))],
    ['another client as audience', () => makeToken(goodClaims({ aud: 'someone-else' }))],
    ['an audience list without this client', () => makeToken(goodClaims({ aud: ['a', 'b'] }))],
    ['several audiences and another authorized party', () => makeToken(goodClaims({ aud: [CLIENT, 'b'], azp: 'b' }))],
    ['several audiences and no authorized party', () => makeToken(goodClaims({ aud: [CLIENT, 'b'] }))],
    ['an expired token', () => makeToken(goodClaims({ exp: NOW - 120 }))],
    ['a missing expiry', () => makeToken(goodClaims({ exp: undefined }))],
    ['a token issued in the future', () => makeToken(goodClaims({ iat: NOW + 3600 }))],
    ['a wrong nonce', () => makeToken(goodClaims({ nonce: 'n2' }))],
    ['a missing nonce', () => makeToken(goodClaims({ nonce: undefined }))],
    ['a missing email', () => makeToken(goodClaims({ email: undefined }))],
    ['alg none', () => makeToken(goodClaims(), { alg: 'none' })],
    ['alg HS256', () => makeToken(goodClaims(), { alg: 'HS256' })],
    ['an unknown key id', () => makeToken(goodClaims(), { kid: 'nope' })],
    ['no key id', () => makeToken(goodClaims(), { kid: undefined })],
    ['a signature from another key', () => makeToken(goodClaims(), {}, otherKey.privateKey)],
  ];
  for (const [name, make] of bad) {
    it(`refuses ${name}`, async () => {
      await expect(verify(await make())).rejects.toBeInstanceOf(IdTokenError);
    });
  }

  it('refuses a tampered payload and a token that is not three parts', async () => {
    const [h, , s] = (await makeToken(goodClaims())).split('.');
    const forged = `${h}.${b64u(JSON.stringify(goodClaims({ email: 'attacker@example.com' })))}.${s}`;
    await expect(verify(forged)).rejects.toBeInstanceOf(IdTokenError);
    await expect(verify('abc.def')).rejects.toBeInstanceOf(IdTokenError);
    await expect(verify('')).rejects.toBeInstanceOf(IdTokenError);
  });

  it('refuses an email LeftHandDev has not verified, whatever else is right, and says why', async () => {
    for (const email_verified of [false, undefined, 'true', 1, null]) {
      const err = await verify(await makeToken(goodClaims({ email_verified }))).catch((e) => e);
      expect(err).toBeInstanceOf(IdTokenError);
      expect(err.code).toBe('unverified');
    }
  });

  it('allows a little clock skew on expiry', async () => {
    await expect(verify(await makeToken(goodClaims({ exp: NOW - 30 })))).resolves.toBeTruthy();
  });
});

describe('the configuration', () => {
  it('needs both the client id and the secret', () => {
    expect(publishLhdConfig({})).toBeNull();
    expect(publishLhdConfig({ PUBLISH_LHD_ID: CLIENT })).toBeNull();
    expect(publishLhdConfig({ PUBLISH_LHD_SECRET: 's' })).toBeNull();
    expect(publishLhdConfig({ PUBLISH_LHD_ID: CLIENT, PUBLISH_LHD_SECRET: 's' })).toMatchObject({ clientId: CLIENT, issuer: LHD_ISSUER, origin: ORIGIN });
  });
});

// --- the round trip, against a pretend Rauthy and a pretend hosted site --------------------------
const tokenCalls: { body: URLSearchParams; auth: string | null }[] = [];
const siteCalls: { url: string; headers: Record<string, string>; body: unknown }[] = [];
let idTokenFor: (nonce: string) => Promise<string>;
let siteAnswer: () => Response;
const calls = () => ({ idp: tokenCalls.length, site: siteCalls.length });

function pretendNetwork() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      // workerd accepts only follow or manual: a 3xx is then a not-ok answer, which every caller refuses.
      expect(init?.redirect, url).toBe('manual');
      if (url === `${LHD_ISSUER}.well-known/openid-configuration`)
        return Response.json({ issuer: LHD_ISSUER, authorization_endpoint: `${LHD_ISSUER}oidc/authorize`, token_endpoint: `${LHD_ISSUER}oidc/token`, jwks_uri: `${LHD_ISSUER}oidc/certs` });
      if (url === `${LHD_ISSUER}oidc/certs`) return Response.json({ keys: [jwk] });
      if (url === `${LHD_ISSUER}oidc/token`) {
        const body = new URLSearchParams(String(init?.body));
        tokenCalls.push({ body, auth: new Headers(init?.headers).get('authorization') });
        return Response.json({ id_token: await idTokenFor(lastNonce), access_token: 'x', token_type: 'Bearer' });
      }
      if (['https://4u3d.lefthanddev.com/api/auth/handoff', 'https://4u3d-staging.your-account.workers.dev/api/auth/handoff'].includes(url)) {
        siteCalls.push({ url, headers: Object.fromEntries(new Headers(init?.headers)), body: JSON.parse(String(init?.body)) });
        return siteAnswer();
      }
      return new Response('unexpected ' + url, { status: 500 });
    })
  );
}

let lastNonce = '';
const get = (url: string, headers: Record<string, string> = {}) => new Request(url, { headers: { 'cf-connecting-ip': '203.0.113.7', ...headers } });

/** Runs /start and returns what the browser would send back to /callback. */
async function start() {
  const res = await startRoute.GET(get(`${ORIGIN}/api/publish/login/start`));
  const location = new URL(res.headers.get('location')!);
  const setCookie = res.headers.get('set-cookie') ?? '';
  lastNonce = location.searchParams.get('nonce') ?? '';
  const cookie = setCookie.split(';')[0];
  return { res, location, setCookie, cookie, state: location.searchParams.get('state') ?? '' };
}
const callback = (qs: string, cookie: string | null) =>
  callbackRoute.GET(get(`${ORIGIN}/api/publish/login/callback?${qs}`, cookie ? { cookie } : {}));
const where = (res: Response) => res.headers.get('location') ?? '';
const goodPass = '/login#handoff=' + 'e'.repeat(64);

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  setSiteKey('showcase');
  vi.stubEnv('PUBLISH_HANDOFF_SECRET', SECRET);
  vi.stubEnv('PUBLISH_LHD_ID', CLIENT);
  vi.stubEnv('PUBLISH_LHD_SECRET', 'client-secret');
  vi.stubEnv('PASSWORD_LOGIN', '');
  tokenCalls.length = 0;
  siteCalls.length = 0;
  idTokenFor = (nonce) => makeToken({ ...goodClaims({ nonce }), exp: Math.floor(Date.now() / 1000) + 600, iat: Math.floor(Date.now() / 1000) });
  siteAnswer = () => Response.json({ ok: true, path: goodPass });
  pretendNetwork();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  globalThis.__SITE_KEY__ = undefined;
});

describe('/api/publish/login/start', () => {
  it('will not begin a scoped sign-in using the old login-origin secret', async () => {
    vi.stubEnv('PUBLISH_LOGIN_SITES', '{}');
    vi.stubEnv('PUBLISH_LOGIN_ORIGIN', ORIGIN);
    const res = await startRoute.GET(get(`${ORIGIN}/api/publish/login/start`));
    expect(where(res)).toContain('error=lhd_not_set_up');
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
  it('sends the browser to LeftHandDev with PKCE, state, nonce and the groups scope', async () => {
    const { res, location, setCookie, state } = await start();
    expect(res.status).toBe(302);
    expect(location.origin + location.pathname).toBe(`${LHD_ISSUER}oidc/authorize`);
    const p = location.searchParams;
    expect(p.get('response_type')).toBe('code');
    expect(p.get('client_id')).toBe(CLIENT);
    expect(p.get('redirect_uri')).toBe(`${ORIGIN}/api/publish/login/callback`);
    expect(p.get('scope')!.split(' ')).toEqual(expect.arrayContaining(['openid', 'email', 'groups']));
    expect(p.get('code_challenge_method')).toBe('S256');
    expect(p.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(state.length).toBeGreaterThanOrEqual(20);
    expect(p.get('nonce')!.length).toBeGreaterThanOrEqual(20);
    expect(p.get('client_secret')).toBeNull();
    // The state cookie: host-only (no Domain), Secure, HttpOnly, Lax (Strict would be dropped on the way back).
    expect(setCookie).toContain(`${PUBLISH_LHD_COOKIE}=`);
    expect(PUBLISH_LHD_COOKIE.startsWith('__Host-')).toBe(true);
    expect(setCookie).toMatch(/;\s*Path=\/(;|$)/i);
    expect(setCookie).toMatch(/;\s*Secure/i);
    expect(setCookie).toMatch(/;\s*HttpOnly/i);
    expect(setCookie).toMatch(/;\s*SameSite=Lax/i);
    expect(setCookie).not.toMatch(/Domain=/i);
    expect(res.headers.get('cache-control')).toContain('no-store');
  });

  it('is not an endpoint on a real site, only on publiSH', async () => {
    setSiteKey('4u3d');
    expect((await startRoute.GET(get('https://4u3d.lefthanddev.com/api/publish/login/start'))).status).toBe(404);
  });

  it('with no client secret on the Worker it goes back to the login page and sets no cookie', async () => {
    vi.stubEnv('PUBLISH_LHD_SECRET', '');
    const res = await startRoute.GET(get(`${ORIGIN}/api/publish/login/start`));
    expect(res.status).toBe(302);
    expect(where(res)).toBe(`${ORIGIN}/login?error=lhd_not_set_up`);
    expect(res.headers.get('set-cookie')).toBeNull();
  });
});

describe('/api/publish/login/callback', () => {
  it('a verified admin of one site is taken straight to that site with its pass', async () => {
    const { state, cookie } = await start();
    const res = await callback(`code=abc&state=${state}`, cookie);
    expect(res.status).toBe(302);
    expect(where(res)).toBe('https://4u3d.lefthanddev.com' + goodPass);
    // The code was traded with its PKCE verifier and the client's credentials.
    expect(tokenCalls).toHaveLength(1);
    expect(tokenCalls[0].body.get('grant_type')).toBe('authorization_code');
    expect(tokenCalls[0].body.get('code')).toBe('abc');
    expect(tokenCalls[0].body.get('redirect_uri')).toBe(`${ORIGIN}/api/publish/login/callback`);
    expect(tokenCalls[0].body.get('code_verifier')).toMatch(/^[A-Za-z0-9_-]{43,}$/);
    expect(tokenCalls[0].auth).toMatch(/^Basic /);
    // The site is asked server to server, with its own secret (lib/handoff-secret.ts), about the VERIFIED email and groups only.
    expect(siteCalls).toHaveLength(1);
    expect(siteCalls[0].headers['x-publish-handoff']).toBe(await siteHandoffSecret(SECRET, '4u3d'));
    expect(siteCalls[0].body).toEqual({ lhd: { email: 'owner@example.com', groups: ['3d4u-admin'] } });
    // The state cookie is spent.
    expect(res.headers.get('set-cookie')).toMatch(/Max-Age=0/i);
  });

  it('with several sites it comes back to the login page with the choices in a short HttpOnly cookie, never the address (#101 review)', async () => {
    const sites = (await import('@/lib/sites')).SITES as Record<string, { publishLogin?: boolean }>;
    const second = (await import('@/lib/sites')).SITES.example.legal.siteUrl;
    sites.example.publishLogin = true;
    const realFetch = globalThis.fetch;
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
      String(input) === `${second}/api/auth/handoff` ? Response.json({ ok: true, path: goodPass }) : realFetch(input, init)));
    try {
      const { state, cookie } = await start();
      const res = await callback(`code=abc&state=${state}`, cookie);
      expect(where(res)).toBe(`${ORIGIN}/login?choose=1`);
      const set = res.headers.getSetCookie().find((c) => c.startsWith('__Host-publish_choices='))!;
      expect(set).toMatch(/; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=120$/);
      const { readChoices } = await import('@/lib/publish-login-sites');
      const value = set.split(';')[0].split('=')[1];
      const choices = readChoices(value, ['https://4u3d.lefthanddev.com', second]);
      expect(choices.map((c) => c.url).sort()).toEqual(['https://4u3d.lefthanddev.com' + goodPass, second + goodPass].sort());
      // Checked on the server: a site publiSH doesn't hand off to is dropped.
      expect(readChoices(value, ['https://4u3d.lefthanddev.com']).map((c) => c.url)).toEqual(['https://4u3d.lefthanddev.com' + goodPass]);
    } finally {
      delete sites.example.publishLogin;
    }
  });

  it('a LeftHandDev account no site lists as admin gets a message, not a pass', async () => {
    siteAnswer = () => Response.json({ ok: false }, { status: 401 });
    const { state, cookie } = await start();
    expect(where(await callback(`code=abc&state=${state}`, cookie))).toBe(`${ORIGIN}/login?error=no_site`);
  });

  it('no site could be asked: says so, not "not an admin"', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    siteAnswer = () => new Response('boom', { status: 500 });
    const { state, cookie } = await start();
    expect(where(await callback(`code=abc&state=${state}`, cookie))).toBe(`${ORIGIN}/login?error=unavailable`);
    vi.restoreAllMocks();
  });

  describe('never reaches LeftHandDev or a site without a good state', () => {
    it('no cookie', async () => {
      const { state } = await start();
      const res = await callback(`code=abc&state=${state}`, null);
      expect(where(res)).toBe(`${ORIGIN}/login?error=lhd_failed`);
      expect(calls()).toEqual({ idp: 0, site: 0 });
    });
    it('a state that is not the cookie’s', async () => {
      const { cookie } = await start();
      const res = await callback('code=abc&state=forged', cookie);
      expect(where(res)).toBe(`${ORIGIN}/login?error=lhd_failed`);
      expect(calls()).toEqual({ idp: 0, site: 0 });
    });
    it('no code, or LeftHandDev saying no', async () => {
      const { state, cookie } = await start();
      expect(where(await callback(`state=${state}`, cookie))).toBe(`${ORIGIN}/login?error=lhd_failed`);
      expect(where(await callback(`error=access_denied&state=${state}`, cookie))).toBe(`${ORIGIN}/login?error=lhd_cancelled`);
      expect(calls()).toEqual({ idp: 0, site: 0 });
    });
    it('a state cookie that is not ours', async () => {
      const res = await callback('code=abc&state=x', `${PUBLISH_LHD_COOKIE}=garbage`);
      expect(where(res)).toBe(`${ORIGIN}/login?error=lhd_failed`);
      expect(calls()).toEqual({ idp: 0, site: 0 });
    });
  });

  describe('never asks a site when the id token is not good', () => {
    const realNow = () => Math.floor(Date.now() / 1000);
    const fresh = (n: string, over: Record<string, unknown> = {}, header: Record<string, unknown> = {}, key?: CryptoKey) =>
      makeToken({ ...goodClaims({ nonce: n }), iat: realNow(), exp: realNow() + 600, ...over }, header, key);
    const cases: [string, (nonce: string) => Promise<string>, string][] = [
      ['a wrong nonce', (n) => fresh(n + 'x'), 'lhd_failed'],
      ['a forged signature', (n) => fresh(n, {}, {}, otherKey.privateKey), 'lhd_failed'],
      ['another audience', (n) => fresh(n, { aud: 'someone-else' }), 'lhd_failed'],
      ['another issuer', (n) => fresh(n, { iss: 'https://evil.example/auth/v1/' }), 'lhd_failed'],
      ['an expired token', (n) => fresh(n, { exp: realNow() - 3600 }), 'lhd_failed'],
      ['an unverified email', (n) => fresh(n, { email_verified: false }), 'lhd_unverified'],
      ['alg none', (n) => fresh(n, {}, { alg: 'none' }), 'lhd_failed'],
    ];
    for (const [name, make, error] of cases) {
      it(name, async () => {
        idTokenFor = make;
        const { state, cookie } = await start();
        const res = await callback(`code=abc&state=${state}`, cookie);
        expect(where(res)).toBe(`${ORIGIN}/login?error=${error}`);
        expect(tokenCalls).toHaveLength(1); // the code was traded, then the token was refused
        expect(siteCalls).toHaveLength(0);
      });
    }

    it('a token endpoint that answers with no id token', async () => {
      idTokenFor = async () => '';
      const { state, cookie } = await start();
      expect(where(await callback(`code=abc&state=${state}`, cookie))).toBe(`${ORIGIN}/login?error=lhd_failed`);
      expect(siteCalls).toHaveLength(0);
    });
  });

  it('is only on publiSH, and counts attempts per visitor (10 in 15 minutes)', async () => {
    setSiteKey('4u3d');
    expect((await callbackRoute.GET(get(`https://4u3d.lefthanddev.com/api/publish/login/callback?code=a&state=b`))).status).toBe(404);
    setSiteKey('showcase');
    for (let i = 0; i < 10; i++) await callback('code=abc&state=x', null);
    expect(where(await callback('code=abc&state=x', null))).toBe(`${ORIGIN}/login?error=throttled`);
  });
});

describe("a hosted site's handoff endpoint, LeftHandDev body", () => {
  const post = (body: unknown, headers: Record<string, string> = { 'x-publish-handoff': SECRET }) =>
    handoffRoute.POST(new Request('https://4u3d.lefthanddev.com/api/auth/handoff', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }));
  const adminRow = () => sqlite.exec("INSERT INTO admin_users (email, password_hash, salt) VALUES ('owner@example.com', 'h', 's')");
  const lhd = (over: Record<string, unknown> = {}) => ({ lhd: { email: ' Owner@Example.com ', groups: ['3d4u-admin'], ...over } });

  beforeEach(() => {
    setSiteKey('4u3d');
    vi.stubEnv('SITE', '4u3d');
    vi.stubEnv('AUTH_LHD_ADMIN_GROUP', '');
  });

  it('mints a pass for an admin in the site’s group whose email is on its admin list', async () => {
    adminRow();
    const res = await post(lhd());
    expect(res.status).toBe(200);
    const { path: p } = (await res.json()) as { path: string };
    expect(p).toMatch(/^\/login#handoff=[0-9a-f]{64}$/);
    expect(await redeemHandoff(db(), p.split('=')[1])).toMatchObject({ email: 'owner@example.com' });
  });

  it('says no (401, no pass) without the group, with the wrong group, or with no admin row', async () => {
    adminRow();
    for (const groups of [undefined, [], ['customers'], ['example-admin'], '3d4u-admin']) {
      expect((await post(lhd({ groups }))).status).toBe(401);
    }
    expect((await post(lhd({ email: 'stranger@example.com' }))).status).toBe(401);
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM login_handoffs').all()).toEqual([{ n: 0 }]);
  });

  it('uses the site’s own admin group variable', async () => {
    adminRow();
    vi.stubEnv('AUTH_LHD_ADMIN_GROUP', '4u3d-admin');
    expect((await post(lhd({ groups: ['3d4u-admin'] }))).status).toBe(401);
    expect((await post(lhd({ groups: ['4u3d-admin'] }))).status).toBe(200);
  });

  it('needs the shared secret like the password body does', async () => {
    adminRow();
    expect((await post(lhd(), {})).status).toBe(404);
    expect((await post(lhd(), { 'x-publish-handoff': 'b'.repeat(64) })).status).toBe(404);
  });

  it('works with the password sign-in switched off, which refuses the password body', async () => {
    adminRow();
    vi.stubEnv('PASSWORD_LOGIN', 'off');
    expect((await post(lhd())).status).toBe(200);
    expect((await post({ email: 'owner@example.com', password: 'whatever' })).status).toBe(403);
  });

  it('publiSH asks with the verified email and groups, never a password', async () => {
    const fetchImpl = vi.fn(async () => Response.json({ ok: true, path: goodPass }));
    const out = await askSitesByLhd('owner@example.com', ['3d4u-admin'], '203.0.113.7', { env: { PUBLISH_HANDOFF_SECRET: SECRET }, fetchImpl });
    expect(out).toMatchObject({ ok: true, sites: [{ key: '4u3d' }] });
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({ lhd: { email: 'owner@example.com', groups: ['3d4u-admin'] } });
  });
});

describe('the password step of publiSH’s login, behind the grace switch', () => {
  const post = (body: unknown) =>
    passwordRoute.POST(new Request(`${ORIGIN}/api/publish/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN, 'x-forwarded-for': '203.0.113.9' }, body: JSON.stringify(body) }));

  it('works while on and is a 403 when off, without asking any site', async () => {
    const fetchSpy = vi.fn(async () => Response.json({ ok: false }, { status: 401 }));
    vi.stubGlobal('fetch', fetchSpy);
    expect((await post({ email: 'a@b.c', password: 'x' })).status).toBe(401);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    vi.stubEnv('PASSWORD_LOGIN', 'off');
    expect((await post({ email: 'a@b.c', password: 'x' })).status).toBe(403);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});

describe('the login page', () => {
  const page = (props: Record<string, unknown>) => renderToStaticMarkup(createElement(PublishLogin, props as never));

  it('LeftHandDev first, then the password form while the switch is on', () => {
    const html = page({ passwordLogin: true, lhdReady: true });
    expect(html).toContain('href="/api/publish/login/start"');
    expect(html).toMatch(/LeftHandDev/);
    expect(html).toContain('type="password"');
    expect(html.indexOf('/api/publish/login/start')).toBeLessThan(html.indexOf('type="password"'));
  });

  it('only the LeftHandDev button when the switch is off', () => {
    const html = page({ passwordLogin: false, lhdReady: true });
    expect(html).toContain('href="/api/publish/login/start"');
    expect(html).not.toContain('type="password"');
    expect(html).not.toContain('type="email"');
  });

  it('says sign-in is not set up, with no dead button, when the secrets are missing', () => {
    const html = page({ passwordLogin: false, lhdReady: false });
    expect(html).not.toContain('/api/publish/login/start');
    expect(html).toMatch(/isn.t set up/);
    const withPassword = page({ passwordLogin: true, lhdReady: false });
    expect(withPassword).not.toContain('/api/publish/login/start');
    expect(withPassword).toContain('type="password"');
  });

  it('shows a message for the error it was sent back with', () => {
    expect(page({ passwordLogin: false, lhdReady: true, error: 'no_site' })).toMatch(/role="alert"/);
    expect(page({ passwordLogin: false, lhdReady: true, error: 'bogus' })).not.toMatch(/role="alert"/);
  });
});

describe('the gate on the showcase Worker', () => {
  it('lets the two GET endpoints through, and nothing else under /api/publish', () => {
    expect(showcaseAllows('/api/publish/login/start')).toBe(true);
    expect(showcaseAllows('/api/publish/login/callback')).toBe(true);
    expect(showcaseAllows('/api/publish/login/other')).toBe(false);
    expect(showcaseGate(new Request(`${ORIGIN}/api/publish/login/start`))).toBeNull();
    expect(showcaseGate(new Request(`${ORIGIN}/api/publish/login/callback?code=a`))).toBeNull();
    expect(showcaseGate(new Request(`${ORIGIN}/api/publish/login/start`, { method: 'POST' }))!.status).toBe(405);
  });
});
