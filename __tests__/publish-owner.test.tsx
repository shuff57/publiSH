// publiSH's own admin (publish.lefthanddev.com/admin): the platform owner group only, through LeftHandDev
// only (lib/publish-owner.ts, the `for=admin` sign-in in lib/publish-lhd.ts, app/(admin)/admin/page.tsx,
// app/api/publish/owner/*), and the gate that opens exactly that page (lib/showcase.ts).
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import { TEST_LEDGER_SQL } from './helpers/test-sites';

let sqlite: DatabaseSync;
let cookieHeader = '';
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => null }));
vi.mock('next/headers', () => ({ headers: async () => new Headers(cookieHeader ? { cookie: cookieHeader } : {}) }));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error('NEXT_REDIRECT'), { to });
  },
}));

const owner = await import('@/lib/publish-owner');
// These tests are about one site publiSH hands off to (4U3D). Any other built-in site with publishLogin (a client's) is
// set aside here, so adding one never changes what they check.
{
  const { SITES } = await import('@/lib/sites');
  for (const [k, v] of Object.entries(SITES)) if (k !== '4u3d') delete (v as { publishLogin?: boolean }).publishLogin;
}
const { LHD_ISSUER } = await import('@/lib/auth/lefthanddev');
const { setSiteKey } = await import('@/lib/site');
const { showcaseAllows, showcaseGate, withOwnerAdminHeaders, showcaseSitemap } = await import('@/lib/showcase');
const { ownerSiteRows, reachability, stagingEnv } = await import('@/lib/publish-owner-sites');
const { loginSites } = await import('@/lib/publish-login');
const { buildCsp } = await import('@/lib/security-headers');
const startRoute = await import('@/app/api/publish/login/start/route');
const callbackRoute = await import('@/app/api/publish/login/callback/route');
const passwordRoute = await import('@/app/api/publish/login/route');
const openRoute = await import('@/app/api/publish/owner/open/route');
const signoutRoute = await import('@/app/api/publish/owner/signout/route');
const trialRoute = await import('@/app/api/publish/owner/trial/route');
const { default: AdminPage } = await import('@/app/(admin)/admin/page');
const { default: AdminLayout } = await import('@/app/(admin)/admin/layout');

const ORIGIN = 'https://publish.lefthanddev.com';
const CLIENT = 'publish';
const HANDOFF = 'h'.repeat(64);
const SESSION = 's'.repeat(48);
const OWNER_GROUP = 'publish-owner';
const NOW = () => Math.floor(Date.now() / 1000);

// --- a pretend Rauthy (same shape as __tests__/publish-lhd.test.ts) ---------------------------------
const b64u = (input: ArrayBuffer | string) => Buffer.from(typeof input === 'string' ? new TextEncoder().encode(input) : new Uint8Array(input)).toString('base64url');
let keyPair: CryptoKeyPair;
let jwk: JsonWebKey & { kid: string };
beforeAll(async () => {
  keyPair = (await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  jwk = { ...(await crypto.subtle.exportKey('jwk', keyPair.publicKey)), kid: 'k1', use: 'sig', alg: 'RS256' };
});
async function token(claims: Record<string, unknown>) {
  const h = b64u(JSON.stringify({ alg: 'RS256', kid: 'k1', typ: 'JWT' }));
  const p = b64u(JSON.stringify(claims));
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', keyPair.privateKey, new TextEncoder().encode(`${h}.${p}`));
  return `${h}.${p}.${b64u(sig)}`;
}
let groups: string[] = [OWNER_GROUP];
let lastNonce = '';
const siteCalls: { url: string; body: unknown }[] = [];
let siteAnswer: () => Response = () => Response.json({ ok: true, path: '/login#handoff=' + 'e'.repeat(64) });

function pretendNetwork() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === `${LHD_ISSUER}.well-known/openid-configuration`)
        return Response.json({ issuer: LHD_ISSUER, authorization_endpoint: `${LHD_ISSUER}oidc/authorize`, token_endpoint: `${LHD_ISSUER}oidc/token`, jwks_uri: `${LHD_ISSUER}oidc/certs` });
      if (url === `${LHD_ISSUER}oidc/certs`) return Response.json({ keys: [jwk] });
      if (url === `${LHD_ISSUER}oidc/token`)
        return Response.json({
          id_token: await token({ iss: LHD_ISSUER, aud: CLIENT, sub: 'u1', exp: NOW() + 600, iat: NOW(), nonce: lastNonce, email: 'Owner@Example.com', email_verified: true, groups, name: 'Owner' }),
        });
      if (url.endsWith('/api/auth/handoff')) {
        siteCalls.push({ url, body: JSON.parse(String(init?.body)) });
        return siteAnswer();
      }
      if (init?.method === 'HEAD') return new Response(null, { status: 200 });
      return new Response('unexpected ' + url, { status: 500 });
    })
  );
}

const get = (url: string, headers: Record<string, string> = {}) => new Request(url, { headers: { 'cf-connecting-ip': '203.0.113.7', ...headers } });
const where = (res: Response) => res.headers.get('location') ?? '';
const setCookies = (res: Response) => res.headers.getSetCookie?.() ?? [res.headers.get('set-cookie') ?? ''];
const ownerCookieFrom = (res: Response) => setCookies(res).find((c) => c.startsWith(`${owner.OWNER_COOKIE}=`) && !/Max-Age=0/.test(c)) ?? null;

/** /start (from /admin or from /login) then /callback, as the browser would. */
async function signIn(from: 'admin' | 'login') {
  const start = await startRoute.GET(get(`${ORIGIN}/api/publish/login/start${from === 'admin' ? '?for=admin' : ''}`));
  const loc = new URL(where(start));
  lastNonce = loc.searchParams.get('nonce') ?? '';
  const state = (start.headers.get('set-cookie') ?? '').split(';')[0];
  return callbackRoute.GET(get(`${ORIGIN}/api/publish/login/callback?code=abc&state=${loc.searchParams.get('state')}`, { cookie: state }));
}

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  setSiteKey('showcase');
  vi.stubEnv('PUBLISH_HANDOFF_SECRET', HANDOFF);
  vi.stubEnv('PUBLISH_LHD_ID', CLIENT);
  vi.stubEnv('PUBLISH_LHD_SECRET', 'client-secret');
  vi.stubEnv('PUBLISH_OWNER_SESSION_SECRET', SESSION);
  vi.stubEnv('PASSWORD_LOGIN', '');
  groups = [OWNER_GROUP];
  siteCalls.length = 0;
  siteAnswer = () => Response.json({ ok: true, path: '/login#handoff=' + 'e'.repeat(64) });
  cookieHeader = '';
  pretendNetwork();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  globalThis.__SITE_KEY__ = undefined;
});

describe('the group check', () => {
  it('lets in only an exact member of the platform owner group', () => {
    expect(owner.isPlatformOwner([OWNER_GROUP], {})).toBe(true);
    expect(owner.isPlatformOwner(['3d4u-admin', OWNER_GROUP], {})).toBe(true);
    for (const g of [[], ['3d4u-admin'], ['Publish-Owner'], ['publish-owner '], ['publish-owners'], 'publish-owner', null, undefined]) {
      expect(owner.isPlatformOwner(g, {}), JSON.stringify(g)).toBe(false);
    }
  });

  it('follows PUBLISH_OWNER_GROUP like the hosted sites do', () => {
    expect(owner.isPlatformOwner(['lhd-owners'], { PUBLISH_OWNER_GROUP: 'lhd-owners' })).toBe(true);
    expect(owner.isPlatformOwner([OWNER_GROUP], { PUBLISH_OWNER_GROUP: 'lhd-owners' })).toBe(false);
  });
});

describe('the owner session cookie', () => {
  it('is host-only, Secure, HttpOnly, Lax and short', async () => {
    const c = await owner.ownerSessionCookie({ email: 'o@example.com' }, SESSION);
    expect(owner.OWNER_COOKIE.startsWith('__Host-')).toBe(true);
    expect(c).toMatch(/;\s*Path=\/(;|$)/);
    expect(c).toMatch(/;\s*Secure/);
    expect(c).toMatch(/;\s*HttpOnly/);
    expect(c).toMatch(/;\s*SameSite=Lax/);
    expect(c).not.toMatch(/Domain=/i);
    expect(c).toMatch(new RegExp(`Max-Age=${owner.OWNER_SESSION_SEC}(;|$)`));
    expect(owner.OWNER_SESSION_SEC).toBeLessThanOrEqual(12 * 60 * 60);
  });

  it('reads back only when signed with this secret and not expired', async () => {
    const now = 1_800_000_000;
    const value = (await owner.ownerSessionCookie({ email: 'o@example.com' }, SESSION, now)).split(';')[0];
    expect(await owner.readOwnerSession(value, SESSION, now + 60)).toMatchObject({ email: 'o@example.com' });
    // Expired.
    expect(await owner.readOwnerSession(value, SESSION, now + owner.OWNER_SESSION_SEC + 1)).toBeNull();
    // Another key, including the handoff secret every hosted site holds.
    expect(await owner.readOwnerSession(value, 'x'.repeat(48), now)).toBeNull();
    const byHandoff = (await owner.ownerSessionCookie({ email: 'o@example.com' }, HANDOFF, now)).split(';')[0];
    expect(await owner.readOwnerSession(byHandoff, SESSION, now)).toBeNull();
    // No secret on the Worker: nobody is signed in.
    expect(await owner.readOwnerSession(value, null, now)).toBeNull();
  });

  it('refuses a forged payload, a missing signature and junk', async () => {
    const now = 1_800_000_000;
    const value = (await owner.ownerSessionCookie({ email: 'o@example.com' }, SESSION, now)).split(';')[0];
    const [name, rest] = [value.slice(0, value.indexOf('=')), value.slice(value.indexOf('=') + 1)];
    const [, mac] = rest.split('.');
    const forged = `${name}=${b64u(JSON.stringify({ email: 'attacker@example.com', exp: now + 9999 }))}.${mac}`;
    for (const c of [forged, `${name}=${rest.split('.')[0]}`, `${name}=${rest}.extra`, `${name}=`, 'other=1', '']) {
      expect(await owner.readOwnerSession(c, SESSION, now), c).toBeNull();
    }
  });

  it('the secret must be 32 characters or more', () => {
    expect(owner.ownerSecret({ PUBLISH_OWNER_SESSION_SECRET: 'short' })).toBeNull();
    expect(owner.ownerSecret({})).toBeNull();
    expect(owner.ownerSecret({ PUBLISH_OWNER_SESSION_SECRET: SESSION })).toBe(SESSION);
  });
});

describe('signing in to /admin', () => {
  it('the owner group, through LeftHandDev from /admin: owner session, then /admin; no site is asked', async () => {
    const res = await signIn('admin');
    expect(where(res)).toBe(`${ORIGIN}/admin`);
    const c = ownerCookieFrom(res);
    expect(c).toBeTruthy();
    expect(await owner.readOwnerSession(c!.split(';')[0], SESSION)).toMatchObject({ email: 'owner@example.com', name: 'Owner' });
    expect(siteCalls).toHaveLength(0);
  });

  it('a verified account without the owner group: refused, no session', async () => {
    groups = ['3d4u-admin'];
    const res = await signIn('admin');
    expect(where(res)).toBe(`${ORIGIN}/admin?error=not_owner`);
    expect(ownerCookieFrom(res)).toBeNull();
    expect(siteCalls).toHaveLength(0);
  });

  it('without the session secret on the Worker: not set up, no session', async () => {
    vi.stubEnv('PUBLISH_OWNER_SESSION_SECRET', '');
    const res = await signIn('admin');
    expect(where(res)).toBe(`${ORIGIN}/admin?error=owner_not_set_up`);
    expect(ownerCookieFrom(res)).toBeNull();
  });

  it('the owner group through the ordinary /login sign-in gets no owner session (that flow is unchanged)', async () => {
    const res = await signIn('login');
    expect(ownerCookieFrom(res)).toBeNull();
    expect(where(res)).toMatch(/^https:\/\/4u3d\.lefthanddev\.com\/login#handoff=/);
    expect(siteCalls).toHaveLength(1);
  });

  it('a callback query cannot ask for /admin: the intent lives in the state cookie only', async () => {
    const start = await startRoute.GET(get(`${ORIGIN}/api/publish/login/start`));
    const loc = new URL(where(start));
    lastNonce = loc.searchParams.get('nonce') ?? '';
    const state = (start.headers.get('set-cookie') ?? '').split(';')[0];
    const res = await callbackRoute.GET(get(`${ORIGIN}/api/publish/login/callback?code=abc&state=${loc.searchParams.get('state')}&for=admin`, { cookie: state }));
    expect(ownerCookieFrom(res)).toBeNull();
  });

  it('a password sign-in never gets an owner session', async () => {
    const res = await passwordRoute.POST(
      new Request(`${ORIGIN}/api/publish/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN, 'x-forwarded-for': '203.0.113.9' }, body: JSON.stringify({ email: 'owner@example.com', password: 'pw' }) })
    );
    expect(ownerCookieFrom(res)).toBeNull();
    expect(readFileSync(path.join(process.cwd(), 'app/api/publish/login/route.ts'), 'utf8')).not.toMatch(/publish-owner|ownerSession/);
  });

  it('failures from /admin go back to /admin, not /login', async () => {
    vi.stubEnv('PUBLISH_LHD_SECRET', '');
    expect(where(await startRoute.GET(get(`${ORIGIN}/api/publish/login/start?for=admin`)))).toBe(`${ORIGIN}/admin?error=lhd_not_set_up`);
    expect(where(await startRoute.GET(get(`${ORIGIN}/api/publish/login/start`)))).toBe(`${ORIGIN}/login?error=lhd_not_set_up`);
  });
});

describe('the /admin page', () => {
  const render = async (qs: Record<string, string> = {}) => renderToStaticMarkup((await AdminPage({ searchParams: Promise.resolve(qs) })) as ReactElement);
  const signedInCookie = async () => (await owner.ownerSessionCookie({ email: 'owner@example.com', name: 'Owner' }, SESSION)).split(';')[0];

  it('signed out: the LeftHandDev button only, no sites', async () => {
    const html = await render();
    expect(html).toContain('href="/api/publish/login/start?for=admin"');
    expect(html).not.toContain('type="password"');
    expect(html).not.toMatch(/Hosted sites|4u3d\.lefthanddev\.com|Open admin/);
  });

  it('refused: says why, still no sites', async () => {
    const html = await render({ error: 'not_owner' });
    expect(html).toContain('not the publiSH owner');
    expect(html).not.toContain('Open admin');
  });

  it('a forged cookie is signed out', async () => {
    cookieHeader = `${owner.OWNER_COOKIE}=${b64u(JSON.stringify({ email: 'x@example.com', exp: NOW() + 999 }))}.abc`;
    expect(await render()).not.toContain('Open admin');
  });

  it('the owner: every hosted site, a handoff button for live 4U3D, links for staging, sign out and the switcher', async () => {
    cookieHeader = await signedInCookie();
    const html = await render();
    expect(html).toContain('Hosted sites');
    expect(html).toContain('4u3d.lefthanddev.com');
    expect(html).toContain('4u3d-staging.your-account.workers.dev');
    expect(html).toContain('example-staging.your-account.workers.dev');
    expect(html).toMatch(/<form action="\/api\/publish\/owner\/open" method="post"><input type="hidden" name="site" value="4u3d"\/?>/);
    expect(html).toContain('href="https://4u3d-staging.your-account.workers.dev/admin"');
    expect(html).toContain('action="/api/publish/owner/signout"');
    expect(html).toContain('data-lhd-switcher');
    expect(html).toMatch(/src="https:\/\/lefthanddev\.com\/switcher\/v1\.3\.0\.js" integrity="sha384-[A-Za-z0-9+/]+"/);
  });

  it('limits all automatic owner-board site checks to the configured staging host', async () => {
    cookieHeader = await signedInCookie();
    sqlite.exec(TEST_LEDGER_SQL);
    vi.stubEnv('PUBLISH_LOGIN_SITES', JSON.stringify({ '4u3d': 'https://4u3d-staging.your-account.workers.dev' }));
    const network = vi.fn(async () => new Response(null, { status: 404 }));
    vi.stubGlobal('fetch', network);
    const html = await render();
    expect(html).toContain('Test scope is on');
    expect(html).toContain('href="https://4u3d-staging.your-account.workers.dev"');
    expect(html).not.toContain('href="https://4u3d.lefthanddev.com"');
    expect(html).not.toContain('href="https://testcandles.lefthanddev.com/admin"');
    expect(network.mock.calls.length).toBeGreaterThan(0);
    for (const call of network.mock.calls as unknown as [string][]) expect(String(call[0]).startsWith('https://4u3d-staging.your-account.workers.dev/')).toBe(true);
  });

  it('never probes or sends a handoff to a live shop named in test scope', async () => {
    cookieHeader = await signedInCookie();
    sqlite.exec(TEST_LEDGER_SQL);
    vi.stubEnv('PUBLISH_LOGIN_SITES', JSON.stringify({ '4u3d': 'https://4u3d.lefthanddev.com' }));
    const network = vi.fn(async () => new Response(null, { status: 404 }));
    vi.stubGlobal('fetch', network);
    const html = await render();
    expect(html).toContain('Test scope is on');
    expect(html).not.toContain('href="https://4u3d.lefthanddev.com"');
    expect(network).not.toHaveBeenCalled();
    const res = await openRoute.POST(new Request(`${ORIGIN}/api/publish/owner/open`, {
      method: 'POST', headers: { origin: ORIGIN, cookie: cookieHeader, 'cf-connecting-ip': '203.0.113.7', 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ site: '4u3d' }),
    }));
    expect(where(res)).toContain('error=open_failed');
    expect(network).not.toHaveBeenCalled();
  });

  it('does not contact another Worker merely because its name ends in staging', async () => {
    cookieHeader = await signedInCookie();
    sqlite.exec(TEST_LEDGER_SQL);
    sqlite.exec("INSERT OR IGNORE INTO hosted_sites (site_key, client, status) VALUES ('othersite', 'Other site', 'customer')");
    vi.stubEnv('PUBLISH_LOGIN_SITES', JSON.stringify({ othersite: 'https://othersite-staging.your-account.workers.dev' }));
    const network = vi.fn(async () => new Response(null, { status: 404 }));
    vi.stubGlobal('fetch', network);
    await render();
    expect(network).not.toHaveBeenCalled();
    const res = await openRoute.POST(new Request(`${ORIGIN}/api/publish/owner/open`, {
      method: 'POST', headers: { origin: ORIGIN, cookie: cookieHeader, 'cf-connecting-ip': '203.0.113.7', 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ site: 'othersite' }),
    }));
    expect(where(res)).toContain('error=open_failed');
    expect(network).not.toHaveBeenCalled();
  });

  it('without the session secret: nobody is signed in and it says it is not set up', async () => {
    cookieHeader = await signedInCookie();
    vi.stubEnv('PUBLISH_OWNER_SESSION_SECRET', '');
    const html = await render();
    expect(html).not.toContain('Open admin');
    expect(html).toContain('not set up');
  });

  it('a client’s own admin is never the owner board: it asks for that site’s sign-in (its Home is in owner-home.test.tsx)', async () => {
    setSiteKey('4u3d');
    for (const preview of ['', 'open']) {
      vi.stubEnv('PREVIEW', preview);
      await expect(AdminPage({})).rejects.toMatchObject({ to: '/login?callbackUrl=/admin' });
    }
    expect(readFileSync(path.join(process.cwd(), 'app/(admin)/admin/layout.tsx'), 'utf8')).toMatch(/if \(site\(\)\.showcase\) return <>\{children\}<\/>;\n\s+const session = await auth\(\);/);
    expect(typeof AdminLayout).toBe('function');
  });
});

describe('opening a hosted site and signing out', () => {
  const post = (url: string, body: Record<string, string>, headers: Record<string, string> = {}) =>
    new Request(`${ORIGIN}${url}`, { method: 'POST', headers: { origin: ORIGIN, 'cf-connecting-ip': '203.0.113.7', 'content-type': 'application/x-www-form-urlencoded', ...headers }, body: new URLSearchParams(body) });

  it('the owner gets a pass for that one site, asked as the owner group', async () => {
    const c = (await owner.ownerSessionCookie({ email: 'owner@example.com' }, SESSION)).split(';')[0];
    const res = await openRoute.POST(post('/api/publish/owner/open', { site: '4u3d' }, { cookie: c }));
    expect(res.status).toBe(303);
    expect(where(res)).toMatch(/^https:\/\/4u3d\.lefthanddev\.com\/login#handoff=e{64}$/);
    expect(siteCalls).toEqual([{ url: 'https://4u3d.lefthanddev.com/api/auth/handoff', body: { lhd: { email: 'owner@example.com', groups: [OWNER_GROUP] } } }]);
  });

  it('signed out, forged, cross-origin or an unknown site: no site is asked', async () => {
    expect(where(await openRoute.POST(post('/api/publish/owner/open', { site: '4u3d' })))).toBe(`${ORIGIN}/admin?error=signed_out`);
    const byHandoff = (await owner.ownerSessionCookie({ email: 'owner@example.com' }, HANDOFF)).split(';')[0];
    expect(where(await openRoute.POST(post('/api/publish/owner/open', { site: '4u3d' }, { cookie: byHandoff })))).toBe(`${ORIGIN}/admin?error=signed_out`);
    const c = (await owner.ownerSessionCookie({ email: 'owner@example.com' }, SESSION)).split(';')[0];
    expect((await openRoute.POST(post('/api/publish/owner/open', { site: '4u3d' }, { cookie: c, origin: 'https://evil.example' }))).status).toBe(403);
    expect(where(await openRoute.POST(post('/api/publish/owner/open', { site: 'example' }, { cookie: c })))).toBe(`${ORIGIN}/admin?error=open_failed`);
    expect(siteCalls).toHaveLength(0);
  });

  it('a site that says no is a refusal, not a pass', async () => {
    siteAnswer = () => Response.json({ ok: false }, { status: 401 });
    const c = (await owner.ownerSessionCookie({ email: 'owner@example.com' }, SESSION)).split(';')[0];
    expect(where(await openRoute.POST(post('/api/publish/owner/open', { site: '4u3d' }, { cookie: c })))).toBe(`${ORIGIN}/admin?error=refused`);
  });

  it('sign out clears the session (same origin only)', async () => {
    const res = await signoutRoute.POST(post('/api/publish/owner/signout', {}));
    expect(res.status).toBe(303);
    expect(setCookies(res).some((c) => c.startsWith(`${owner.OWNER_COOKIE}=;`) && /Max-Age=0/.test(c))).toBe(true);
    expect((await signoutRoute.POST(post('/api/publish/owner/signout', {}, { origin: 'https://evil.example' }))).status).toBe(403);
  });

  it('none of it exists on a hosted site', async () => {
    setSiteKey('4u3d');
    expect((await openRoute.POST(post('/api/publish/owner/open', { site: '4u3d' }))).status).toBe(404);
    expect((await signoutRoute.POST(post('/api/publish/owner/signout', {}))).status).toBe(404);
  });
});

describe('the gate on publiSH’s Worker', () => {
  const gate = (pathname: string, method = 'GET') => showcaseGate(new Request(`${ORIGIN}${pathname}`, { method }));

  it('opens exactly /admin and the two owner actions', () => {
    expect(showcaseAllows('/admin')).toBe(true);
    expect(gate('/admin')).toBeNull();
    expect(gate('/api/publish/owner/open', 'POST')).toBeNull();
    expect(gate('/api/publish/owner/signout', 'POST')).toBeNull();
    expect(gate('/api/publish/owner/trial', 'POST')).toBeNull();
  });

  it('keeps everything else shut', () => {
    for (const p of ['/admin/pieces', '/admin/settings', '/admin/', '/admin/x', '/api/auth/signin', '/api/auth/session', '/api/admin/pages/home', '/api/publish/owner/open', '/api/publish/owner/trial']) {
      const r = gate(p);
      expect(r, p).not.toBeNull();
      expect(r!.status, p).toBe(302);
    }
    // An address that is no page of publiSH's ("/dashboard") is its styled 404, never run as a route (lib/showcase.ts showcaseRequest).
    expect(gate('/dashboard')).toBeNull();
    for (const [p, m] of [['/admin', 'POST'], ['/api/auth/callback/credentials', 'POST'], ['/api/publish/owner/other', 'POST'], ['/api/admin/pages/home', 'POST']]) {
      expect(gate(p, m)!.status, `${m} ${p}`).toBe(405);
    }
  });

  it('/admin is never cached or indexed and lets the pinned switcher script in; other pages are untouched', () => {
    const res = new Response('x', { headers: { 'content-security-policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; img-src 'self'" } });
    const admin = withOwnerAdminHeaders(new Request(`${ORIGIN}/admin`), res);
    expect(admin.headers.get('cache-control')).toContain('no-store');
    expect(admin.headers.get('x-robots-tag')).toContain('noindex');
    expect(admin.headers.get('content-security-policy')).toBe(
      "default-src 'self'; script-src 'self' 'unsafe-inline' https://lefthanddev.com; img-src 'self'; form-action 'self' https://4u3d.lefthanddev.com"
    );
    const other = new Response('x', { headers: { 'content-security-policy': "script-src 'self'" } });
    expect(withOwnerAdminHeaders(new Request(`${ORIGIN}/templates`), other)).toBe(other);
  });

  // "Open admin" posts a form answered with a redirect to the site's /login; Chrome applies form-action
  // to that redirect, so without this the button did nothing (found live 2026-12-08).
  it("/admin's form-action lets every publishLogin site in (the same list publiSH asks), keeping what was there", () => {
    const csp = buildCsp(false);
    const formAction = (policy: string) => /(?:^|;\s*)form-action ([^;]*)/.exec(policy)?.[1].trim().split(/\s+/) ?? [];
    const admin = withOwnerAdminHeaders(new Request(`${ORIGIN}/admin`), new Response('x', { headers: { 'content-security-policy': csp } }));
    const got = formAction(admin.headers.get('content-security-policy')!);
    const sites = loginSites({}).map((s) => new URL(s.base).origin);
    expect(sites.length).toBeGreaterThan(0);
    for (const o of sites) expect(got, o).toContain(o);
    // Everything the shared policy already allowed is still there, once.
    for (const src of formAction(csp)) expect(got).toContain(src);
    expect(new Set(got).size).toBe(got.length);
    // Exactly one form-action directive, and nothing else in the policy changed but script-src.
    expect(admin.headers.get('content-security-policy')!.match(/form-action /g)).toHaveLength(1);
    // A test pointing a site at staging (PUBLISH_LOGIN_SITES) moves its origin here too.
    const moved = withOwnerAdminHeaders(new Request(`${ORIGIN}/admin`), new Response('x', { headers: { 'content-security-policy': csp } }), {
      PUBLISH_LOGIN_SITES: JSON.stringify({ '4u3d': 'https://4u3d-staging.your-account.workers.dev' }),
    });
    expect(formAction(moved.headers.get('content-security-policy')!)).toContain('https://4u3d-staging.your-account.workers.dev');
  });

  it('hosted sites and every other publiSH page keep the shared form-action', () => {
    const csp = buildCsp(false);
    expect(csp).toMatch(/form-action 'self' https:\/\/accounts\.google\.com https:\/\/login\.lefthanddev\.com https:\/\/publish\.lefthanddev\.com(;|$)/);
    for (const p of ['/templates', '/login', '/admin/pieces', '/']) {
      const res = new Response('x', { headers: { 'content-security-policy': csp } });
      expect(withOwnerAdminHeaders(new Request(`${ORIGIN}${p}`), res).headers.get('content-security-policy'), p).toBe(csp);
    }
  });

  it('is not in the sitemap', () => {
    expect(showcaseSitemap()).not.toContain('/admin');
  });
});

describe('the site rows', () => {
  it('every hosted site and its staging copy, each staging env real in wrangler.toml', async () => {
    const rows = ownerSiteRows();
    const toml = readFileSync(path.join(process.cwd(), 'wrangler.toml'), 'utf8');
    expect(rows.some((r) => r.url.includes('publish'))).toBe(false);
    expect(rows.filter((r) => r.open === 'handoff').map((r) => r.url)).toEqual(['https://4u3d.lefthanddev.com']);
    for (const r of rows.filter((x) => x.staging)) expect(toml, r.key).toContain(`[env.${stagingEnv(r.key)}]`);
    // A site at its own address has a second row for its test copy; one still on its test address has one row.
    const { SITES } = await import('@/lib/sites');
    const { stagingUrl } = await import('@/lib/hosted-stage');
    expect(rows.filter((r) => r.key === 'example').map((r) => r.url)).toEqual([...new Set([SITES.example.legal.siteUrl, stagingUrl('example')])]);
  });

  it('reachability: an answer is up, a 5xx is down, anything else is unknown', async () => {
    const rows = ownerSiteRows().slice(0, 3);
    const f = vi.fn(async (u: RequestInfo | URL) => {
      const s = String(u);
      if (s.includes('staging')) throw new Error('timeout');
      return new Response(null, { status: s.includes('4u3d.') ? 200 : 503 });
    });
    const r = await reachability(rows, f as unknown as typeof fetch);
    expect(r).toEqual(rows.map((x) => (x.url.includes('staging') ? 'unknown' : x.url.includes('4u3d.') ? 'up' : 'down')));
  });
});

describe('the trials board', () => {
  beforeEach(() => sqlite.exec(TEST_LEDGER_SQL));
  const post = (url: string, body: Record<string, string>, headers: Record<string, string> = {}) =>
    new Request(`${ORIGIN}${url}`, { method: 'POST', headers: { origin: ORIGIN, 'cf-connecting-ip': '203.0.113.7', 'content-type': 'application/x-www-form-urlencoded', ...headers }, body: new URLSearchParams(body) });
  const session = async () => (await owner.ownerSessionCookie({ email: 'owner@example.com', name: 'Owner' }, SESSION)).split(';')[0];
  const render = async () => renderToStaticMarkup((await AdminPage({ searchParams: Promise.resolve({}) })) as ReactElement);
  const row = (key: string) => sqlite.prepare('SELECT * FROM hosted_sites WHERE site_key = ?').all(key)[0] as Record<string, unknown> | undefined;

  it('shows each site once with its status, the editor address and a message to copy', async () => {
    cookieHeader = await session();
    const html = await render();
    // The board opens with a count per stage, then the sites grouped by stage (docs/ux-council.md).
    expect(html).toContain('aria-label="Sites by stage"');
    expect(html).toContain('Live customers');
    expect(html).toContain('Test Candle Co');
    expect(html).toContain('testcandles@preview.lefthanddev.com');
    // The editor address in the message is the trial's own subdomain, not the old workers.dev one.
    expect(html).toContain('https://testcandles.lefthanddev.com/admin');
    expect(html).toContain('[password]');
    expect(html).toContain('Customer · Shop plan');
    expect(html.match(/id="site-4u3d"/g)).toHaveLength(1);
    // example has no ledger row: it is offered for tracking, not shown as a preview to send.
    expect(html).toMatch(/id="site-example"[^>]*>[\s\S]*?Track this site/);
    expect(html).not.toContain('example@preview.lefthanddev.com');
  });

  it('a running trial shows its visit count from the site itself, and not a customer or an unsent preview', async () => {
    sqlite.exec("UPDATE hosted_sites SET status = 'trial', trial_ends_at = '2099-01-01T00:00:00Z' WHERE site_key = 'testcandles'");
    const base = globalThis.fetch;
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === 'https://testcandles.lefthanddev.com/api/publish/views') return Response.json({ total: 7, days: 30 });
      return base(input, init);
    }));
    cookieHeader = await session();
    const html = await render();
    expect(html).toContain('7 in the last 30 days');
    expect(html.match(/Visits<\/dt>/g)).toHaveLength(1);
  });

  it('shows how far a preview’s client is with Get started, from the site’s own counts, and says so when it cannot read them', async () => {
    const base = globalThis.fetch;
    const answer = (b: unknown) =>
      vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => (String(input) === 'https://testcandles.lefthanddev.com/api/publish/progress' ? Response.json(b) : base(input, init))));
    cookieHeader = await session();
    answer({ stepsDone: 2, steps: 6, answered: 5, questions: 12 });
    let html = await render();
    expect(html).toContain('2 of 6 steps, 5 of 12 questions answered');
    // Nothing odd is believed: more done than there are, a string, a missing number.
    for (const bad of [{ stepsDone: 9, steps: 6, answered: 1, questions: 12 }, { stepsDone: 'x', steps: 6, answered: 1, questions: 12 }, { steps: 6 }, null]) {
      answer(bad);
      html = await render();
      expect(html, JSON.stringify(bad)).toContain('Their setup</dt><dd>Setup progress is unavailable. Reload the board to check again.');
    }
    // A live customer has no setup line, and the page never says what the answers were.
    expect(html).not.toMatch(/id="site-4u3d"[\s\S]{0,900}Their setup/);
  });

  it('never prints a real password or a hash anywhere on the page', async () => {
    cookieHeader = await session();
    const html = await render();
    expect(html).not.toMatch(/password_hash|\bsalt\b/);
    // Every mention of a password in a message is the slot, never a value.
    const given = [...html.matchAll(/Password: ([^<\s]+)/g)].map((m) => m[1]);
    expect(given.length).toBeGreaterThan(0);
    expect(new Set(given)).toEqual(new Set(['[password]']));
  });

  it('start sets two calendar months, and the same buttons are refused without the owner session', async () => {
    const c = await session();
    const res = await trialRoute.POST(post('/api/publish/owner/trial', { site: 'testcandles', action: 'start' }, { cookie: c }));
    expect(res.status).toBe(303);
    const r = row('testcandles')!;
    expect(r.status).toBe('trial');
    const days = (new Date(String(r.trial_ends_at)).getTime() - new Date(String(r.trial_started_at)).getTime()) / 86_400_000;
    expect(days).toBeGreaterThanOrEqual(59);
    expect(days).toBeLessThanOrEqual(62);

    expect(where(await trialRoute.POST(post('/api/publish/owner/trial', { site: 'testdiner', action: 'start' })))).toBe(`${ORIGIN}/admin?error=signed_out`);
    expect(row('testdiner')!.status).toBe('preview');
    expect((await trialRoute.POST(post('/api/publish/owner/trial', { site: 'testdiner', action: 'start' }, { cookie: c, origin: 'https://evil.example' }))).status).toBe(403);
  });

  it('accepts a trial edit submitted by a tab opened before the rename', async () => {
    const res = await trialRoute.POST(post('/api/publish/owner/trial', {
      site: '3d4u', action: 'save', client: '4U3D (the owner)', plan: 'shop', notes: 'Left open across the deploy',
    }, { cookie: await session() }));
    expect(where(res)).toContain('saved=4u3d');
    const edited = row('3d4u') ?? row('4u3d');
    expect(edited).toMatchObject({ notes: 'Left open across the deploy' });
    expect([row('3d4u'), row('4u3d')].filter(Boolean)).toHaveLength(1);
  });

  it('tracking a site starts it as a preview, and does it once', async () => {
    const c = await session();
    expect(row('example')).toBeUndefined();
    await trialRoute.POST(post('/api/publish/owner/trial', { site: 'example', action: 'track' }, { cookie: c }));
    expect(row('example')).toMatchObject({ status: 'preview' });
    await trialRoute.POST(post('/api/publish/owner/trial', { site: 'example', action: 'start' }, { cookie: c }));
    await trialRoute.POST(post('/api/publish/owner/trial', { site: 'example', action: 'track' }, { cookie: c }));
    expect(row('example')!.status).toBe('trial');
  });

  it('pause and take down keep the row and its dates (nothing is deleted)', async () => {
    const c = await session();
    await trialRoute.POST(post('/api/publish/owner/trial', { site: 'testcandles', action: 'start' }, { cookie: c }));
    const before = row('testcandles')!;
    await trialRoute.POST(post('/api/publish/owner/trial', { site: 'testcandles', action: 'pause' }, { cookie: c }));
    expect(row('testcandles')).toMatchObject({ status: 'paused', trial_ends_at: before.trial_ends_at });
    await trialRoute.POST(post('/api/publish/owner/trial', { site: 'testcandles', action: 'takedown' }, { cookie: c }));
    expect(row('testcandles')).toMatchObject({ status: 'taken_down', client: 'Test Candle Co' });
    // They come back: the two months start again.
    await trialRoute.POST(post('/api/publish/owner/trial', { site: 'testcandles', action: 'start' }, { cookie: c }));
    expect(row('testcandles')!.status).toBe('trial');
  });

  it('refuses a site that is not hosted, an unknown action and a bad email', async () => {
    const c = await session();
    for (const body of [{ site: 'nope', action: 'start' }, { site: 'testcandles', action: 'delete' }, { site: 'testcandles', action: 'save', plan: 'gold' }, { site: 'testcandles', action: 'save', plan: '', editor_email: 'not an email' }] as Record<string, string>[]) {
      const to = where(await trialRoute.POST(post('/api/publish/owner/trial', body, { cookie: c })));
      // A refusal for a hosted site names the site and what was pressed, so the board says so on that card.
      const hosted = body.site === 'testcandles' && body.action === 'save';
      expect(to, JSON.stringify(body)).toBe(hosted ? `${ORIGIN}/admin?error=trial_failed&site=testcandles&did=save#site-testcandles` : `${ORIGIN}/admin?error=trial_failed`);
    }
    expect(row('nope')).toBeUndefined();
    expect(row('testcandles')!.status).toBe('preview');
  });

  it('save keeps the client, plan, setup fee and notes', async () => {
    const c = await session();
    await trialRoute.POST(post('/api/publish/owner/trial', { site: 'testdiner', action: 'save', client: 'Test Beer Garden', editor_email: ' Sam@Example.com ', plan: 'site', setup_paid: 'on', notes: 'Wants the menu card first' }, { cookie: c }));
    expect(row('testdiner')).toMatchObject({ client: 'Test Beer Garden', editor_email: 'sam@example.com', plan: 'site', setup_paid: 1, notes: 'Wants the menu card first' });
  });

  it('only on publiSH’s own Worker', async () => {
    setSiteKey('4u3d');
    expect((await trialRoute.POST(post('/api/publish/owner/trial', { site: 'testcandles', action: 'start' }))).status).toBe(404);
  });
});
