// The publish-domains forwarder (workers/publish-domains) and the deploy config scripts/forwarder-config.ts writes for it:
// a verified client domain reaches its site's Worker through a service binding, the answer from publiSH is cached and
// outlives an outage, an unknown host passes through as before, and the config never has routes. Hosts are made up;
// the client sites are read from lib/sites.ts, never named here.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import forwarder, { bindingName, FRESH_MS, isCertificateCheck, resetMemo, siteFor } from '../workers/publish-domains/index.js';
import { boardSiteKeys, forwarderConfig, workerName } from '../scripts/forwarder-config';

const DOMAIN = 'www.example.com';
const KEY = 'tryout-f1';
const lookup = (site: unknown) => vi.fn(async () => Response.json({ site })) as unknown as typeof fetch;
const fails = vi.fn(async () => { throw new Error('offline'); }) as unknown as typeof fetch;

/** The data center's cache (caches.default), in memory. */
function fakeCache() {
  const kept = new Map<string, string>();
  return {
    kept,
    default: {
      put: async (key: string, res: Response) => void kept.set(key, await res.text()),
      match: async (key: string) => (kept.has(key) ? new Response(kept.get(key)) : undefined),
    },
  };
}
let cache: ReturnType<typeof fakeCache>;
const waits: Promise<unknown>[] = [];
const ctx = { waitUntil: (p: Promise<unknown>) => void waits.push(p) };

beforeEach(() => {
  resetMemo();
  cache = fakeCache();
  vi.stubGlobal('caches', cache);
  waits.length = 0;
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('which site a host belongs to', () => {
  it('asks publiSH once a minute per host', async () => {
    const f = lookup(KEY);
    expect(await siteFor(DOMAIN, {}, ctx, 0, f)).toBe(KEY);
    expect(await siteFor(DOMAIN, {}, ctx, FRESH_MS - 1, f)).toBe(KEY);
    expect(f).toHaveBeenCalledTimes(1);
    expect(String((f as unknown as { mock: { calls: unknown[][] } }).mock.calls[0][0])).toBe(`https://publish.lefthanddev.com/api/publish/domain-site?host=${DOMAIN}`);
    await siteFor(DOMAIN, {}, ctx, FRESH_MS, f);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('an outage keeps the last answer: this Worker’s, then the data center’s cache', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await siteFor(DOMAIN, {}, ctx, 0, lookup(KEY));
    await Promise.all(waits);
    expect(await siteFor(DOMAIN, {}, ctx, FRESH_MS, fails)).toBe(KEY);
    resetMemo();
    expect(await siteFor(DOMAIN, {}, ctx, 0, fails)).toBe(KEY);
    resetMemo();
    expect(await siteFor('other.example.org', {}, ctx, 0, fails)).toBeNull();
  });

  it('only a site key is taken from the answer', async () => {
    for (const bad of ['../admin', 'Site', '', 42, null, 'a'.repeat(70)]) {
      resetMemo();
      expect(await siteFor(DOMAIN, {}, ctx, 0, lookup(bad)), String(bad)).toBeNull();
    }
  });
});

describe('the forwarder', () => {
  const env = (extra: Record<string, unknown> = {}) => ({ LOOKUP_URL: 'https://board.example/api/publish/domain-site', ...extra });

  it('hands a verified domain’s request to its site, unchanged', async () => {
    const site = { fetch: vi.fn(async (r: Request) => new Response(`site saw ${new URL(r.url).host}${new URL(r.url).pathname}`)) };
    vi.stubGlobal('fetch', lookup(KEY));
    const res = await forwarder.fetch(new Request(`https://${DOMAIN}/menu?x=1`, { method: 'POST', body: 'a=1' }), env({ [bindingName(KEY)]: site }), ctx);
    expect(await res.text()).toBe(`site saw ${DOMAIN}/menu`);
    const passed = site.fetch.mock.calls[0][0];
    expect(passed.method).toBe('POST');
    expect(passed.url).toBe(`https://${DOMAIN}/menu?x=1`);
  });

  it('a host publiSH doesn’t name passes straight through, to no site', async () => {
    const site = { fetch: vi.fn() };
    const through = vi.fn(async (r: Request | string) => new Response(typeof r === 'string' ? 'lookup' : 'origin'));
    vi.stubGlobal('fetch', vi.fn(async (r: Request | string) => (typeof r === 'string' ? Response.json({ site: null }) : through(r))));
    const res = await forwarder.fetch(new Request(`https://${DOMAIN}/`), env({ [bindingName(KEY)]: site }), ctx);
    expect(await res.text()).toBe('origin');
    expect(site.fetch).not.toHaveBeenCalled();
  });

  it('Cloudflare’s certificate checks always pass straight through, even for a connected domain', async () => {
    const site = { fetch: vi.fn() };
    // publiSH would name the site: only the early pass-through keeps the check away from it.
    const f = vi.fn(async (r: Request | string) => (typeof r === 'string' ? Response.json({ site: KEY }) : new Response('token')));
    vi.stubGlobal('fetch', f);
    for (const p of ['/.well-known/acme-challenge/abc', '/.well-known/cf-custom-hostname-challenge/xyz']) {
      expect(await (await forwarder.fetch(new Request(`https://${DOMAIN}${p}`), env({ [bindingName(KEY)]: site }), ctx)).text(), p).toBe('token');
    }
    expect(site.fetch).not.toHaveBeenCalled();
    expect(f.mock.calls.every(([r]) => typeof r !== 'string')).toBe(true);
    // Only those: the rest of .well-known is the site's.
    expect(isCertificateCheck('/.well-known/security.txt')).toBe(false);
  });

  it('a connected site without a binding yet says so (the forwarder needs a deploy)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', lookup(KEY));
    expect((await forwarder.fetch(new Request(`https://${DOMAIN}/`), env(), ctx)).status).toBe(503);
  });

  it('binding names', () => {
    expect(bindingName('tryout-f1')).toBe('SITE_TRYOUT_F1');
    expect(bindingName('abc')).toBe('SITE_ABC');
  });
});

describe('the deploy config', () => {
  const base = readFileSync(path.join(process.cwd(), 'workers/publish-domains/wrangler.toml'), 'utf8');
  const root = readFileSync(path.join(process.cwd(), 'wrangler.toml'), 'utf8');
  const keys = boardSiteKeys();

  it('its own wrangler.toml has no routes, no workers.dev and no client site', () => {
    expect(base).not.toMatch(/^\s*routes?\s*=/m);
    expect(base).not.toMatch(/^\s*\[\[routes\]\]/m);
    expect(base).toMatch(/^workers_dev = false$/m);
    expect(base).not.toMatch(/^\s*\[\[services\]\]/m);
    for (const k of keys) expect(base, k).not.toContain(k);
  });

  it('every site whose stage is the board’s gets a binding to its own Worker', () => {
    const out = forwarderConfig(base, root, '/abs/index.js', [...keys, KEY]);
    expect(out).toMatch(/^main = "\/abs\/index\.js"$/m);
    expect(out).not.toMatch(/^\s*routes?\s*=/m);
    for (const k of keys) {
      const worker = workerName(root, k);
      // The Worker is the one the site's wrangler env deploys: its production env where it has one, else its one env.
      const env = root.includes(`\n[env.${k}]\n`) ? k : `${k}-staging`;
      expect(root, k).toContain(`[env.${env}]\nname = "${worker}"`);
      expect(out, k).toContain(`[[services]]\nbinding = "${bindingName(k)}"\nservice = "${worker}"`);
    }
    // A site made without a build: named on the command line, Worker <key>-staging.
    expect(out).toContain(`binding = "${bindingName(KEY)}"\nservice = "${KEY}-staging"`);
  });

  it('a site with a production Worker beside its test copy is bound to production, never the copy', () => {
    const toml = '\n[env.shop]\nname = "shop"\n\n[env.shop-staging]\nname = "shop-staging"\n';
    expect(workerName(toml, 'shop')).toBe('shop');
  });

  it('refuses routes and odd keys', () => {
    expect(() => forwarderConfig(`${base}\nroutes = []\n`, root, '/x.js', keys)).toThrow(/routes/);
    expect(() => forwarderConfig(`${base}\n[[routes]]\n`, root, '/x.js', keys)).toThrow(/routes/);
    expect(() => forwarderConfig(base, root, '/x.js', ['Bad Key'])).toThrow(/site key/);
  });
});
