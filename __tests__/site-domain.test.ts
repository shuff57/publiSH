// A client site at its own domain (lib/site-domain.ts, custom-worker.js): which host may do what, the run-time address
// (LEGAL.siteUrl, NEXT_PUBLIC_SITE_URL, email links), the domain kept beside the stage for an outage (lib/site-stage.ts,
// migration 0081), and publiSH's side (trial-status, the forwarder's lookup). The site and domains are made up.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import stub from './helpers/open-next-worker-stub.js';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';

let boardDb: DatabaseSync;
vi.mock('../lib/shop-gate.ts', () => ({ gateResponse: async () => null }));
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(boardDb) }));

const { routeHost, isSignInPath, setSiteDomain, siteDomainUrl, NO_DOMAIN } = await import('@/lib/site-domain');
const { currentStage, resetStageMemo, storedDomain, STAGE_MEMO_MS, DOMAIN_STATUS_MAX_AGE_MS } = await import('@/lib/site-stage');
const { siteStatus } = await import('@/lib/trial-state');
const { setSiteKey, site } = await import('@/lib/site');
const { LEGAL, withPolicyTokens } = await import('@/lib/legal');
const { isSameOrigin } = await import('@/lib/same-origin');
const { bookingUrl } = await import('@/lib/email/send');
const statusRoute = await import('@/app/api/publish/trial-status/route');
const lookupRoute = await import('@/app/api/publish/domain-site/route');
const { showcaseAllows } = await import('@/lib/showcase');
const { default: worker } = await import('../custom-worker.js');

const KEY = 'tryout-s1';
const HOME = `${KEY}.lefthanddev.com`;
const DOMAIN = 'www.example.com';
const config = JSON.stringify({
  key: KEY,
  name: 'Tryout Studio',
  description: 'A made-up site.',
  logo: null,
  wordmark: null,
  emailFrom: { email: 'orders@lefthanddev.com', name: 'Tryout Studio' },
  emailTagline: 'Made up',
  contactForm: null,
  contactFields: [],
  businessKind: 'shops',
  homeTemplate: 'shop',
  footerTagline: 'Made up',
  stageFromBoard: true,
  legal: { businessName: 'Tryout Studio', supportEmail: 'hello@example.com', mailingAddress: '[Mailing address]', damageReportDays: 14, inStockShipDays: 3, pickupHoldDays: 30, siteUrl: `https://${HOME}`, updated: 'December 9, 2026' },
});

function migrated(upTo = Infinity): DatabaseSync {
  const sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql') && Number(n.slice(0, 4)) <= upTo).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  return sqlite;
}
const answer = (body: unknown) => (async () => Response.json(body)) as unknown as typeof fetch;
const fails = (async () => { throw new Error('offline'); }) as unknown as typeof fetch;
const req = (url: string, method = 'GET') => new Request(url, { method });
const loc = (r: Response | null) => r?.headers.get('location') ?? null;
const inUse = { domain: DOMAIN, waiting: null };

beforeEach(() => {
  resetStageMemo();
  setSiteDomain(null);
});
afterEach(() => {
  setSiteDomain(null);
  setSiteKey(undefined);
  vi.unstubAllGlobals();
  for (const k of ['NEXT_PUBLIC_SITE_URL', 'AUTH_URL']) delete process.env[k];
});

describe('which host may do what', () => {
  it('without a domain the lefthanddev address serves everything, and nothing else is served', () => {
    for (const p of ['/', '/menu', '/admin', '/api/publish/views']) expect(routeHost(req(`https://${HOME}${p}`), HOME, NO_DOMAIN), p).toBeNull();
    const other = routeHost(req(`https://${DOMAIN}/`), HOME, NO_DOMAIN);
    expect(other?.status).toBe(421);
    expect(routeHost(req('https://other.example.org/'), HOME, inUse)?.status).toBe(421);
  });

  it('its own version preview is served as it is (no redirect even with a domain in use); another Worker’s preview is not', () => {
    const own = `${KEY}-staging`;
    for (const info of [NO_DOMAIN, inUse]) {
      for (const p of ['/', '/admin', '/api/publish/views']) expect(routeHost(req(`https://0a1b2c3d-${own}.someacct.workers.dev${p}`), HOME, info, own), p).toBeNull();
    }
    for (const host of [
      `0a1b2c3d-other-staging.someacct.workers.dev`, // another Worker
      `0a1b2c3d-x${own}.someacct.workers.dev`, // a longer name that ends the same
      `zzzzzzzz-${own}.someacct.workers.dev`, // not a version id
      `0a1b2c3-${own}.someacct.workers.dev`, // too short
      `0a1b2c3d-${own}.someacct.workers.dev.example.com`, // not workers.dev
      `${own}.someacct.workers.dev`, // the plain workers.dev address (previousHosts redirects it, in the Worker entry)
    ]) expect(routeHost(req(`https://${host}/`), HOME, inUse, own)?.status, host).toBe(421);
    // Without the Worker's name, no preview is served.
    expect(routeHost(req(`https://0a1b2c3d-${own}.someacct.workers.dev/`), HOME, inUse)?.status).toBe(421);
  });

  it('once in use, a page on the lefthanddev address goes to the domain with its path and query (302)', () => {
    const r = routeHost(req(`https://${HOME}/menu/drinks?x=1#top`), HOME, inUse);
    expect(r?.status).toBe(302);
    expect(loc(r)).toBe(`https://${DOMAIN}/menu/drinks?x=1`);
    expect(r?.headers.get('cache-control')).toBe('no-store');
    expect(loc(routeHost(req(`https://${HOME.toUpperCase()}/`), HOME, inUse))).toBe(`https://${DOMAIN}/`);
  });

  it('never /api/* or the build’s files from the lefthanddev address', () => {
    for (const p of ['/api/stripe/webhook', '/api/publish/notes', '/api/publish/progress', '/api/health', '/api', '/_next/static/x.js'])
      expect(routeHost(req(`https://${HOME}${p}`, 'POST'), HOME, inUse), p).toBeNull();
  });

  it('the tab icons stay on the lefthanddev address too (its admin pages link them); only the exact paths', () => {
    for (const p of ['/icon.svg', '/icon-dark.svg', '/favicon.ico', '/apple-touch-icon.png'])
      expect(routeHost(req(`https://${HOME}${p}`), HOME, inUse), p).toBeNull();
    for (const p of ['/icon.svg/', '/icon.svgx', '/x/icon.svg', '/icon-dark.svg.html', '/favicon.icon']) expect(routeHost(req(`https://${HOME}${p}`), HOME, inUse)?.status, p).toBe(302);
    // On the domain they're served as before.
    expect(routeHost(req(`https://${DOMAIN}/icon.svg`), HOME, inUse)).toBeNull();
  });

  it('sign-in stays on the lefthanddev address, from both hosts', () => {
    const signIn = ['/admin', '/admin/pages', '/login', '/signup', '/forgot-password', '/reset-password/tok', '/account', '/orders/12', '/builder/home', '/api/auth/signin', '/api/auth/callback/lefthanddev'];
    for (const p of signIn) {
      expect(isSignInPath(p), p).toBe(true);
      expect(routeHost(req(`https://${HOME}${p}`), HOME, inUse), p).toBeNull();
      expect(loc(routeHost(req(`https://${DOMAIN}${p}?next=1`), HOME, inUse)), p).toBe(`https://${HOME}${p}?next=1`);
    }
    // The session provider's reads answer on the domain itself (no cookie there, so no session), so no page logs a blocked call.
    for (const p of ['/api/auth/session', '/api/auth/csrf', '/api/auth/providers']) expect(routeHost(req(`https://${DOMAIN}${p}`), HOME, inUse), p).toBeNull();
    // A form keeps its method on the way (307).
    expect(routeHost(req(`https://${DOMAIN}/api/auth/signin`, 'POST'), HOME, inUse)?.status).toBe(307);
    // Only whole path segments: these are pages.
    for (const p of ['/administer', '/logins', '/accounting']) expect(isSignInPath(p), p).toBe(false);
  });

  it('the domain in use serves its pages and its API', () => {
    for (const p of ['/', '/menu', '/api/contact', '/api/images/x.jpg']) expect(routeHost(req(`https://${DOMAIN}${p}`), HOME, inUse), p).toBeNull();
  });

  it('a domain verified but not in use yet goes to the lefthanddev address; the lefthanddev address stays', () => {
    const waiting = { domain: null, waiting: DOMAIN };
    expect(loc(routeHost(req(`https://${DOMAIN}/menu`), HOME, waiting))).toBe(`https://${HOME}/menu`);
    expect(routeHost(req(`https://${HOME}/menu`), HOME, waiting)).toBeNull();
  });

  it('a local run is always served', () => {
    expect(routeHost(req('http://localhost:8787/menu'), HOME, inUse)).toBeNull();
    expect(routeHost(req('http://127.0.0.1:8787/'), HOME, NO_DOMAIN)).toBeNull();
  });
});

describe('what publiSH says, and what is kept', () => {
  it('takes only a clean client hostname from publiSH', async () => {
    for (const bad of ['https://www.example.com', 'WWW.EXAMPLE.COM', 'shop.lefthanddev.com', 'evil.workers.dev', '*.example.com', 42, 'www.example.com/x'])
      expect((await siteStatus({}, KEY, answer({ state: 'open', stage: 'live', domain: bad, waiting: bad }))).domain, String(bad)).toBeNull();
    const s = await siteStatus({}, KEY, answer({ state: 'open', stage: 'live', domain: DOMAIN }));
    expect(s).toMatchObject({ domain: DOMAIN, waiting: null });
  });

  it('expires redirects even if the shop cannot reach publiSH, and a removal clears the stored address', async () => {
    const sqlite = migrated();
    const env = { SITE: KEY, DB: d1(sqlite) };
    expect((await currentStage(env, 0, answer({ state: 'open', stage: 'live', domain: DOMAIN }))).domain).toEqual(inUse);
    expect(await storedDomain(d1(sqlite))).toBe(DOMAIN);
    // publiSH down, same Worker.
    expect((await currentStage(env, STAGE_MEMO_MS, fails)).domain).toEqual(inUse);
    const expired = await currentStage(env, DOMAIN_STATUS_MAX_AGE_MS, fails);
    expect(expired.domain).toEqual({ ...NO_DOMAIN, serving: DOMAIN, originHost: DOMAIN });
    expect(routeHost(req(`https://${HOME}/products`), HOME, expired.domain)).toBeNull();
    expect(routeHost(req(`https://${DOMAIN}/products`), HOME, expired.domain)).toBeNull();
    // publiSH down, a new Worker.
    resetStageMemo();
    expect((await currentStage(env, 0, fails)).domain).toEqual({ ...NO_DOMAIN, serving: DOMAIN, originHost: DOMAIN });
    // The owner removed it: gone at once, and from the database.
    resetStageMemo();
    expect((await currentStage(env, 0, answer({ state: 'open', stage: 'live' }))).domain).toEqual(NO_DOMAIN);
    expect(await storedDomain(d1(sqlite))).toBeNull();
  });

  it('a stale edge response cannot renew the shop redirect', async () => {
    const env = { SITE: KEY, DB: d1(migrated()) };
    const cached = answer({ state: 'open', stage: 'live', domain: DOMAIN, domainExpiresAt: 100_000 });
    expect((await currentStage(env, 99_999, cached)).domain).toEqual(inUse);
    expect((await currentStage(env, 100_000, cached)).domain).toEqual({ ...NO_DOMAIN, serving: DOMAIN, originHost: DOMAIN });
  });

  it('a waiting domain is not kept, and nothing breaks before migration 0081', async () => {
    const sqlite = migrated();
    await currentStage({ SITE: KEY, DB: d1(sqlite) }, 0, answer({ state: 'open', stage: 'trial', waiting: DOMAIN }));
    expect(await storedDomain(d1(sqlite))).toBeNull();
    resetStageMemo();
    const old = { SITE: KEY, DB: d1(migrated(80)) };
    const r = await currentStage(old, 0, answer({ state: 'open', stage: 'live', domain: DOMAIN }));
    expect(r).toMatchObject({ stage: 'live', domain: inUse });
  });
});

describe('the run-time address', () => {
  it('LEGAL.siteUrl is the domain in use; the site’s own config and policy tokens are untouched', () => {
    setSiteKey(KEY, config);
    expect(LEGAL.siteUrl).toBe(`https://${HOME}`);
    setSiteDomain(DOMAIN);
    expect(siteDomainUrl()).toBe(`https://${DOMAIN}`);
    expect(LEGAL.siteUrl).toBe(`https://${DOMAIN}`);
    expect({ ...LEGAL }.siteUrl).toBe(`https://${DOMAIN}`);
    expect(site().legal.siteUrl).toBe(`https://${HOME}`);
    expect(withPolicyTokens(() => LEGAL.siteUrl)).toBe('https://{{siteHost}}');
    setSiteDomain(null);
    expect(LEGAL.siteUrl).toBe(`https://${HOME}`);
  });

  it('a form on the lefthanddev admin still passes the same-origin check once the public address is the domain', () => {
    process.env.NEXT_PUBLIC_SITE_URL = `https://${DOMAIN}`;
    process.env.AUTH_URL = `https://${HOME}`;
    const from = (origin: string) => isSameOrigin(new Request(`https://${HOME}/api/admin/x`, { method: 'POST', headers: { origin } }));
    expect(from(`https://${HOME}`)).toBe(true);
    expect(from(`https://${DOMAIN}`)).toBe(true);
    expect(from('https://evil.example')).toBe(false);
  });

  it('a form on the domain passes the same-origin check from the Worker’s memory alone (no build-time value)', () => {
    const from = (origin: string) => isSameOrigin(new Request(`https://${DOMAIN}/api/contact`, { method: 'POST', headers: { origin } }));
    expect(from(`https://${DOMAIN}`)).toBe(false);
    setSiteDomain(DOMAIN);
    expect(from(`https://${DOMAIN}`)).toBe(true);
    expect(from('https://evil.example')).toBe(false);
  });

  it('public email links use the domain; sign-in ones keep the lefthanddev address', () => {
    process.env.AUTH_URL = `https://${HOME}`;
    expect(bookingUrl('t1')).toBe(`https://${HOME}/booking/t1`);
    setSiteDomain(DOMAIN);
    expect(bookingUrl('t1')).toBe(`https://${DOMAIN}/booking/t1`);
  });
});

describe('the Worker entry', () => {
  let sqlite: DatabaseSync;
  const handler = vi.spyOn(stub, 'fetch');
  const app = handler as unknown as { mock: { calls: unknown[][] }; mockClear: () => void };
  const envOf = () => app.mock.calls.at(-1)?.[1] as Record<string, string>;
  const serve = (request: Request) =>
    worker.fetch(request, { SITE: KEY, SITE_CONFIG: config, STAGE_FROM: 'publish', SHOP_ENV: 'staging', NEXT_PUBLIC_SITE_URL: `https://${HOME}`, DB: d1(sqlite), ASSETS: { fetch: async () => new Response(null, { status: 404 }) } }, { waitUntil: () => {} });
  const go = (url: string, method = 'GET') => serve(new Request(url, { method, headers: { accept: 'text/html' } }));
  const say = (body: unknown) => vi.stubGlobal('fetch', vi.fn(async () => Response.json(body)));
  beforeEach(() => {
    sqlite = migrated();
    app.mockClear();
  });

  it('serves the domain in use with the domain as its address, and forwards the lefthanddev address', async () => {
    say({ state: 'open', stage: 'live', domain: DOMAIN });
    const res = await go(`https://${DOMAIN}/menu`);
    expect(res.status).toBe(200);
    const env = envOf();
    expect(env.NEXT_PUBLIC_SITE_URL).toBe(`https://${DOMAIN}`);
    expect(process.env.NEXT_PUBLIC_SITE_URL).toBe(`https://${DOMAIN}`);
    expect(LEGAL.siteUrl).toBe(`https://${DOMAIN}`);
    app.mockClear();
    const home = await go(`https://${HOME}/menu`);
    expect(home.status).toBe(302);
    expect(home.headers.get('location')).toBe(`https://${DOMAIN}/menu`);
    expect(app).not.toHaveBeenCalled();
    expect((await go(`https://${HOME}/api/publish/progress`)).status).toBe(200);
    expect((await go(`https://${DOMAIN}/admin`)).headers.get('location')).toBe(`https://${HOME}/admin`);
  });

  it('refuses a host that isn’t the site’s, before anything runs', async () => {
    say({ state: 'open', stage: 'live', domain: DOMAIN });
    const res = await go('https://misrouted.example.org/');
    expect(res.status).toBe(421);
    expect(app).not.toHaveBeenCalled();
  });

  it('a removed domain puts the lefthanddev address back', async () => {
    say({ state: 'open', stage: 'live', domain: DOMAIN });
    await go(`https://${DOMAIN}/`);
    resetStageMemo();
    say({ state: 'open', stage: 'live' });
    expect((await go(`https://${HOME}/menu`)).status).toBe(200);
    expect(envOf().NEXT_PUBLIC_SITE_URL).toBe(`https://${HOME}`);
    expect(LEGAL.siteUrl).toBe(`https://${HOME}`);
    expect((await go(`https://${DOMAIN}/`)).status).toBe(421);
  });

  it('keeps the checkout origin after a timeout lets the redirect expire, until the board removes it', async () => {
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    const checkout = (host: string, origin: string) => {
      const request = new Request(`https://${host}/api/checkout/session`, { method: 'POST', headers: { origin } });
      handler.mockImplementationOnce(async () => new Response(null, { status: isSameOrigin(request) ? 204 : 403 }));
      return serve(request);
    };
    try {
      say({ state: 'open', stage: 'live', domain: DOMAIN });
      await go(`https://${DOMAIN}/menu`);
      clock.mockReturnValue(now + DOMAIN_STATUS_MAX_AGE_MS);
      vi.stubGlobal('fetch', fails);
      expect((await go(`https://${HOME}/menu`)).status).toBe(200);
      expect((await checkout(DOMAIN, `https://${DOMAIN}`)).status).toBe(204);
      expect((await checkout(DOMAIN, 'https://other.example.org')).status).toBe(403);
      resetStageMemo();
      expect((await checkout(DOMAIN, `https://${DOMAIN}`)).status).toBe(204);
      resetStageMemo();
      say({ state: 'open' });
      expect((await checkout(DOMAIN, `https://${DOMAIN}`)).status).toBe(204);
      resetStageMemo();
      say({ state: 'open', stage: 'live', serving: DOMAIN });
      expect((await checkout(DOMAIN, `https://${DOMAIN}`)).status).toBe(204);
      resetStageMemo();
      say({ state: 'open', stage: 'live' });
      expect((await checkout(HOME, `https://${DOMAIN}`)).status).toBe(403);
      resetStageMemo();
      say({ state: 'open', stage: 'live', serving: DOMAIN });
      expect((await checkout(DOMAIN, `https://${DOMAIN}`)).status).toBe(403);
    } finally {
      clock.mockRestore();
    }
  });

  it('a site whose stage isn’t the board’s never checks hosts', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('must not ask'); }));
    const res = await worker.fetch(new Request('https://anything.example.org/menus'), { SITE: '4u3d', DB: d1(sqlite), ASSETS: { fetch: async () => new Response(null, { status: 404 }) } }, { waitUntil: () => {} });
    expect(res.status).toBe(200);
  });
});

describe('publiSH’s side', () => {
  beforeEach(() => {
    boardDb = migrated();
    boardDb.prepare("INSERT INTO hosted_sites (site_key, status) VALUES (?, 'preview')").run(KEY);
    setSiteKey('showcase');
  });
  const status = async () => (await statusRoute.GET(new Request(`https://publish.lefthanddev.com/api/publish/trial-status?site=${KEY}`))).json();
  const lookup = async (host: string) => (await lookupRoute.GET(new Request(`https://publish.lefthanddev.com/api/publish/domain-site?host=${host}`))).json();
  const addDomain = (status: string) => boardDb.prepare("INSERT INTO site_domains (site, hostname, cf_id, status) VALUES (?, ?, 'cf-1', ?)").run(KEY, DOMAIN, status);

  it('trial-status: nothing while pending, waiting once verified, the domain once the site has been live', async () => {
    addDomain('pending');
    expect(await status()).toEqual({ state: 'open', stage: 'preview' });
    boardDb.exec("UPDATE site_domains SET status = 'verified'");
    expect(await status()).toEqual({ state: 'open', stage: 'preview', waiting: DOMAIN });
    boardDb.exec("UPDATE hosted_sites SET status = 'customer'");
    expect(await status()).toEqual({ state: 'open', stage: 'live', domain: DOMAIN, domainExpiresAt: expect.any(Number) });
    // It stays the address in every stage after that (the owner's decision 3).
    boardDb.exec("UPDATE hosted_sites SET status = 'trial'");
    expect(await status()).toEqual({ state: 'open', stage: 'trial', domain: DOMAIN, domainExpiresAt: expect.any(Number) });
    // Its records stopped working (the daily check): the site goes back to its lefthanddev address until they're fixed.
    boardDb.exec("UPDATE site_domains SET status = 'pending'");
    expect(await status()).toEqual({ state: 'open', stage: 'trial' });
    expect(await lookup(DOMAIN)).toEqual({ site: null });
    boardDb.exec("UPDATE site_domains SET status = 'verified'");
    expect(await status()).toEqual({ state: 'open', stage: 'trial', domain: DOMAIN, domainExpiresAt: expect.any(Number) });
  });

  it('the forwarder’s lookup names only a verified domain’s site', async () => {
    expect(await lookup(DOMAIN)).toEqual({ site: null });
    addDomain('pending');
    expect(await lookup(DOMAIN)).toEqual({ site: null });
    boardDb.exec("UPDATE site_domains SET status = 'verified'");
    expect(await lookup(DOMAIN)).toEqual({ site: KEY });
    expect(await lookup('WWW.EXAMPLE.COM')).toEqual({ site: KEY });
    expect(await lookup('other.example.org')).toEqual({ site: null });
    expect(showcaseAllows('/api/publish/domain-site')).toBe(true);
    setSiteKey(KEY, config);
    expect((await lookupRoute.GET(new Request(`https://${HOME}/api/publish/domain-site?host=${DOMAIN}`))).status).toBe(404);
  });
});
