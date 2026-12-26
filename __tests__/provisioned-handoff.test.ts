// Sites provisioned without a build (SITE_CONFIG, scripts/provision-site.ts) take publiSH's handoff too (owner,
// 2026-12-12): publiSH lists them from its ledger for the one login page, "Open admin" and the board's status; each
// gets its own derived secret at setup; on the site, a runtime site takes the handoff exactly when it has that
// secret (`publishLogin` stays forbidden in SITE_CONFIG). Made-up sites only.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import './helpers/test-sites';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));

const { readProvisioned, loginSiteBases, loginSiteOrigins } = await import('@/lib/publish-login-sites');
const { askSitesByLhd, loginSites } = await import('@/lib/publish-login');
const { siteHandoffSecret } = await import('@/lib/handoff-secret');
const { withOwnerAdminHeaders } = await import('@/lib/showcase');
const { setSiteKey, takesHandoff, isRuntimeSite } = await import('@/lib/site');
const { parseRuntimeSiteConfig } = await import('@/lib/site-config');
const handoffRoute = await import('@/app/api/auth/handoff/route');
const { SITES } = await import('@/lib/sites');

const MASTER = 'm'.repeat(40);
const PASS = '/login#handoff=' + 'a'.repeat(64);
const config = {
  key: 'tryout-b2',
  name: 'Tryout Two',
  description: 'A throwaway site made without a build.',
  logo: null,
  wordmark: null,
  emailFrom: { email: 'orders@lefthanddev.com', name: 'Tryout Two' },
  emailTagline: 'Made without a build',
  contactForm: null,
  contactFields: [],
  businessKind: 'services',
  homeTemplate: 'studio',
  footerTagline: 'Made without a build',
  noShop: true,
  legal: { businessName: 'Tryout Two', supportEmail: 'hello@example.com', mailingAddress: '[Mailing address: city, CA ZIP]', damageReportDays: 14, inStockShipDays: 3, pickupHoldDays: 30, siteUrl: 'https://tryout-b2-staging.your-account.workers.dev', updated: 'December 12, 2026' },
};

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  sqlite.exec(`INSERT INTO hosted_sites (site_key, client, status) VALUES ('tryout-b2', 'Tryout Two', 'trial'), ('gone-site', 'Gone', 'taken_down'), ('testcandles', 'Built in', 'customer'), ('bad--key', 'Bad', 'preview'), ('x-staging', 'Copy', 'preview')`);
});
afterEach(() => {
  vi.unstubAllEnvs();
  setSiteKey(undefined);
});

describe('publiSH’s list', () => {
  it('reads the provisioned sites from the ledger: not built in, a safe key, not taken down', async () => {
    expect(await readProvisioned(d1(sqlite))).toEqual([{ key: 'tryout-b2', name: 'Tryout Two' }]);
    expect(await readProvisioned(null)).toEqual([]);
    expect(await readProvisioned({ prepare: () => { throw new Error('d1 down'); } } as never)).toEqual([]);
  });

  it('they join the normal login sites, but the isolated 4U3D canary excludes them', async () => {
    const provisioned = await readProvisioned(d1(sqlite));
    const bases = loginSiteBases({}, provisioned);
    expect(bases.at(-1)).toEqual({ key: 'tryout-b2', name: 'Tryout Two', base: 'https://tryout-b2-staging.your-account.workers.dev', overridden: false });
    expect(loginSiteBases({}).some((b) => b.key === 'tryout-b2')).toBe(false);
    const moved = loginSiteBases({ PUBLISH_LOGIN_SITES: '{"tryout-b2":"https://tryout-b2-staging.your-account.workers.dev"}' }, provisioned).at(-1);
    expect(moved).toBeUndefined();
    expect(loginSiteOrigins({}, provisioned)).toContain('https://tryout-b2-staging.your-account.workers.dev');
  });

  it('the login page asks them with their own secret (read from the ledger when not given)', async () => {
    const asked: { url: string; secret: string | null }[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      asked.push({ url: String(input), secret: new Headers(init?.headers).get('x-publish-handoff') });
      return String(input).startsWith('https://tryout-b2-staging') ? Response.json({ ok: true, path: PASS }) : Response.json({ ok: false }, { status: 401 });
    });
    const out = await askSitesByLhd('owner@example.com', ['publish-owner'], '203.0.113.9', { env: { PUBLISH_HANDOFF_SECRET: MASTER }, fetchImpl: fetchImpl as typeof fetch });
    expect(out).toMatchObject({ ok: true, sites: [{ key: 'tryout-b2', url: 'https://tryout-b2-staging.your-account.workers.dev' + PASS }] });
    const mine = asked.find((a) => a.url.startsWith('https://tryout-b2-staging'))!;
    expect(mine.secret).toBe(await siteHandoffSecret(MASTER, 'tryout-b2'));
    expect(asked.some((a) => a.url.includes('gone-site') || a.url.includes('x-staging') || a.url.includes('bad--key'))).toBe(false);
  });

  it('"Open admin" accepts a provisioned key', () => {
    const provisioned = [{ key: 'tryout-b2', name: 'Tryout Two' }];
    expect(loginSites({}, provisioned).some((s) => s.key === 'tryout-b2')).toBe(true);
    expect(loginSites({}).some((s) => s.key === 'tryout-b2')).toBe(false);
  });

  it('the owner admin’s form-action lets “Open admin” redirect to a provisioned site, only on owner pages', () => {
    const res = () => new Response('ok', { headers: { 'content-security-policy': "default-src 'self'" } });
    const owner = withOwnerAdminHeaders(new Request('https://publish.lefthanddev.com/admin'), res(), {}, [{ key: 'tryout-b2', name: 'Tryout Two' }]);
    expect(owner.headers.get('content-security-policy')).toMatch(/form-action [^;]*https:\/\/tryout-b2-staging\.your-account\.workers\.dev/);
    const other = withOwnerAdminHeaders(new Request('https://publish.lefthanddev.com/templates'), res(), {}, [{ key: 'tryout-b2', name: 'Tryout Two' }]);
    expect(other.headers.get('content-security-policy')).toBe("default-src 'self'");
  });

  it('the Worker adds provisioned origins to an owner page’s CSP only for a signed-in owner (custom-worker.js)', async () => {
    const { ownerProvisioned } = await import('../custom-worker.js');
    const { ownerSessionCookie } = await import('@/lib/owner-session');
    const SECRET_O = 'o'.repeat(48);
    const env = { DB: d1(sqlite), PUBLISH_OWNER_SESSION_SECRET: SECRET_O };
    const owner = (await ownerSessionCookie({ email: 'owner@example.com' }, SECRET_O)).split(';')[0];
    const req = (p: string, cookie?: string) => new Request(`https://publish.lefthanddev.com${p}`, { headers: cookie ? { cookie } : {} });
    expect(await ownerProvisioned(req('/admin', owner), env)).toEqual([{ key: 'tryout-b2', name: 'Tryout Two' }]);
    expect(await ownerProvisioned(req('/admin'), env)).toEqual([]);
    expect(await ownerProvisioned(req('/admin', owner.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A'))), env)).toEqual([]);
    expect(await ownerProvisioned(req('/templates', owner), env)).toEqual([]);
  });
});

describe('the provisioned site', () => {
  const SITE_SECRET = 's'.repeat(64);
  const ask = (secret: string | null) => handoffRoute.GET(new Request('https://tryout-b2-staging.your-account.workers.dev/api/auth/handoff', { headers: secret ? { 'x-publish-handoff': secret } : {} }));

  it('takes the handoff exactly when it has its own secret; a built-in site still needs publishLogin', async () => {
    setSiteKey('tryout-b2', JSON.stringify(config));
    expect(isRuntimeSite()).toBe(true);
    expect(takesHandoff()).toBe(true);
    expect((await ask(SITE_SECRET)).status).toBe(404); // no secret on the site yet
    vi.stubEnv('PUBLISH_HANDOFF_SECRET', SITE_SECRET);
    expect((await ask(SITE_SECRET)).status).toBe(200);
    expect((await ask('x'.repeat(64))).status).toBe(404);
    setSiteKey('testclub');
    expect(isRuntimeSite()).toBe(false);
    expect(takesHandoff()).toBe(Boolean((SITES as Record<string, { publishLogin?: boolean }>).testclub.publishLogin));
    expect((await ask(SITE_SECRET)).status).toBe(404);
  });

  it('publishLogin is still refused in SITE_CONFIG: the secret, set by the platform, is the gate', () => {
    expect(() => parseRuntimeSiteConfig(JSON.stringify({ ...config, publishLogin: true }))).toThrow(/publishLogin/);
  });

  it('provisioning sets its derived secret from a master file, checked before anything is made, never from the environment', () => {
    const src = readFileSync('scripts/provision-site.ts', 'utf8');
    expect(src).toMatch(/wrangler\(\['secret', 'put', 'PUBLISH_HANDOFF_SECRET'\], \{ config: cfg, input: createHmac\('sha256', handoffMaster\)\.update\(key\)\.digest\('hex'\) \}\)/);
    expect(src).toMatch(/readMaster\('handoff-master-file'\)/);
    expect(src).not.toMatch(/process\.env\.PUBLISH_HANDOFF_MASTER/);
    // A file given but unreadable or short stops the run, and it is read before the first remote step.
    expect(src).toMatch(/master\.length < 32\) throw new Error/);
    expect(src.indexOf("readMaster('handoff-master-file')")).toBeLessThan(src.indexOf("wrangler(['d1', 'create'"));
    expect(src.indexOf("readMaster('preview-password-master-file')")).toBeLessThan(src.indexOf("wrangler(['d1', 'create'"));
    expect(src).toMatch(/node scripts\/handoff-secret\.mjs \$\{key\}/);
  });

  it('a site key named like an Object method is never a site, and never breaks the login list (#101 review)', async () => {
    const { isSafeSiteKey } = await import('@/lib/site-config');
    for (const k of ['constructor', 'prototype', 'tostring', 'valueof', 'hasownproperty']) expect(isSafeSiteKey(k), k).toBe(false);
    sqlite.exec("INSERT INTO hosted_sites (site_key, client, status) VALUES ('constructor', 'Constructor', 'trial'), ('tostring', 'x', 'trial')");
    const provisioned = await readProvisioned(d1(sqlite));
    expect(provisioned.map((p) => p.key)).toEqual(['tryout-b2']);
    // Even if such keys reached the list, or the override: no prototype lookups.
    const odd = [{ key: 'constructor', name: 'C' }, { key: 'toString', name: 'T' }, { key: '__proto__', name: 'P' }];
    expect(() => loginSiteBases({ PUBLISH_LOGIN_SITES: '{"__proto__":"https://x.example","constructor":5}' }, odd)).not.toThrow();
    const bases = loginSiteBases({ PUBLISH_LOGIN_SITES: '{"__proto__":"https://x.example"}' }, odd);
    expect(bases.find((b) => b.key === 'constructor')).toBeUndefined();
    expect(bases.find((b) => b.key === 'toString')).toBeUndefined();
    expect(bases.find((b) => b.key === '__proto__')).toBeUndefined();
    expect(loginSiteBases({}, odd).find((b) => b.key === 'constructor')).toMatchObject({ base: 'https://constructor-staging.your-account.workers.dev', overridden: false });
  });

  it('a sign-in asks at most 8 sites at a time', async () => {
    const { inBatches, ASK_AT_ONCE } = await import('@/lib/publish-login');
    expect(ASK_AT_ONCE).toBe(8);
    let running = 0;
    let most = 0;
    const out = await inBatches(Array.from({ length: 20 }, (_, i) => i), 8, async (i) => {
      running++;
      most = Math.max(most, running);
      await new Promise((r) => setTimeout(r, 2));
      running--;
      return i * 2;
    });
    expect(most).toBe(8);
    expect(out).toEqual(Array.from({ length: 20 }, (_, i) => i * 2));
  });
});
