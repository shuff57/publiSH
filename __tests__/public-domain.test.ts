// A site served at a domain on publiSH's own zone (lib/site-domain.ts withPublicDomain, lib/sites.ts publicDomain):
// the client-domain flow refuses our own names, so the address is fixed in the site's config and switched on by the
// Worker var PUBLIC_DOMAIN. Through the real Worker entry, with a made-up built-in site and publiSH's answer stubbed.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import stub from './helpers/open-next-worker-stub.js';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import { SITES, type SiteConfig } from '@/lib/sites';
import './helpers/test-sites';

vi.mock('../lib/shop-gate.ts', () => ({ gateResponse: async () => null }));
// The daily jobs, for the cron test below: only the address they would print matters here.
vi.mock('../lib/retention.ts', () => ({ purgeExpiredData: vi.fn(async () => ({})) }));
vi.mock('../lib/owner-digest.ts', () => ({ sendOwnerDigest: vi.fn(async () => ({ sent: false, reason: 'none', items: 0 })) }));
vi.mock('../lib/review-requests.ts', () => ({ sendReviewRequests: vi.fn(async () => ({ sent: 0, failed: 0 })) }));
vi.mock('../lib/review-links.ts', () => ({ sendClassReviewRequests: vi.fn(async () => ({ sent: 0, failed: 0 })) }));
vi.mock('../lib/class-reminders.ts', () => ({ sendClassReminders: vi.fn(async () => ({ sent: 0, failed: 0 })) }));
vi.mock('../lib/campaign-run.ts', () => ({ runCampaigns: vi.fn(async () => ({ ran: false, locks: [] })) }));

const KEY = 'testpilot';
const HOME = `${KEY}.lefthanddev.com`;
const APEX = 'lefthanddev.com';
const pilot: SiteConfig = {
  key: KEY,
  name: 'Test Pilot',
  description: 'A made-up site on publiSH’s own zone.',
  logo: null,
  wordmark: null,
  emailFrom: { email: 'orders@lefthanddev.com', name: 'Test Pilot' },
  emailTagline: 'Made up',
  contactForm: null,
  contactFields: [],
  businessKind: 'services',
  homeTemplate: 'portfolio',
  noShop: true,
  stageFromBoard: true,
  publicDomain: APEX,
  footerTagline: 'Made up',
  legal: { businessName: 'Test Pilot', supportEmail: 'hello@example.com', mailingAddress: '[Mailing address]', damageReportDays: 14, inStockShipDays: 3, pickupHoldDays: 30, siteUrl: `https://${HOME}`, updated: 'December 12, 2026' },
};
(SITES as Record<string, SiteConfig>)[KEY] = pilot;

const { withPublicDomain, PUBLIC_DOMAINS, setSiteDomain, NO_DOMAIN } = await import('@/lib/site-domain');
const { resetStageMemo } = await import('@/lib/site-stage');
const { setSiteKey } = await import('@/lib/site');
const { LEGAL } = await import('@/lib/legal');
const { default: worker } = await import('../custom-worker.js');

function migrated(): DatabaseSync {
  const sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  return sqlite;
}

let sqlite: DatabaseSync;
const app = vi.spyOn(stub, 'fetch') as unknown as { mock: { calls: unknown[][] }; mockClear: () => void };
const envOf = () => app.mock.calls.at(-1)?.[1] as Record<string, string>;
const say = (body: unknown) => vi.stubGlobal('fetch', vi.fn(async () => Response.json(body)));
const go = (url: string, vars: Record<string, string> = {}, method = 'GET') =>
  worker.fetch(new Request(url, { method, headers: { accept: 'text/html' } }), { SITE: KEY, STAGE_FROM: 'publish', SHOP_ENV: 'staging', NEXT_PUBLIC_SITE_URL: `https://${HOME}`, DB: d1(sqlite), ASSETS: { fetch: async () => new Response(null, { status: 404 }) }, ...vars }, { waitUntil: () => {} });
const ON = { PUBLIC_DOMAIN: APEX };

beforeEach(() => {
  sqlite = migrated();
  resetStageMemo();
  setSiteDomain(null);
  app.mockClear();
});
afterEach(() => {
  setSiteDomain(null);
  setSiteKey(undefined);
  vi.unstubAllGlobals();
  for (const k of ['NEXT_PUBLIC_SITE_URL', 'AUTH_URL']) delete process.env[k];
});

describe('which domain is in use', () => {
  it('the fixed public domain wins while the Worker’s PUBLIC_DOMAIN names exactly it', () => {
    expect(PUBLIC_DOMAINS).toEqual(['lefthanddev.com']);
    expect(withPublicDomain(NO_DOMAIN, ON, pilot)).toEqual({ domain: APEX, waiting: null });
    expect(withPublicDomain({ domain: null, waiting: 'x.example.com' }, ON, pilot)).toEqual({ domain: APEX, waiting: null });
    expect(withPublicDomain({ domain: 'www.example.com', waiting: null }, ON, pilot)).toEqual({ domain: APEX, waiting: null });
    // No var, or any other value: nothing changes.
    for (const v of [undefined, '', 'on', '1', 'LEFTHANDDEV.COM', 'lefthanddev.com.', 'www.lefthanddev.com', 'lefthanddev.com.evil.example', 'evil.example', ['lefthanddev.com']]) {
      expect(withPublicDomain(NO_DOMAIN, { PUBLIC_DOMAIN: v }, pilot), String(v)).toBe(NO_DOMAIN);
    }
    // A site without one, or with one not on the list, never gets one, whatever the var says.
    expect(withPublicDomain(NO_DOMAIN, ON, {})).toBe(NO_DOMAIN);
    expect(withPublicDomain(NO_DOMAIN, { PUBLIC_DOMAIN: 'evil.example' }, { publicDomain: 'evil.example' })).toBe(NO_DOMAIN);
  });
});

describe('wrangler.toml', () => {
  // Which Worker sets it is a client's setting: checked in client-sites.test.ts (not in the public copy).
  it('sets PUBLIC_DOMAIN only to a domain on the list, wherever it is set', () => {
    const values = [...readFileSync('wrangler.toml', 'utf8').matchAll(/^\s*PUBLIC_DOMAIN\s*=\s*(.*)$/gm)].map((m) => JSON.parse(m[1].trim()));
    for (const v of values) expect(PUBLIC_DOMAINS).toContain(v);
  });
});

describe('the Worker entry', () => {
  it('without the var, the apex is refused (421) and the lefthanddev address serves everything, as today', async () => {
    say({ state: 'open', stage: 'live' });
    expect((await go(`https://${APEX}/`)).status).toBe(421);
    expect((await go(`https://${HOME}/about`)).status).toBe(200);
    expect(envOf().NEXT_PUBLIC_SITE_URL).toBe(`https://${HOME}`);
  });

  it('with it, the apex serves the pages with itself as the address (canonical, LEGAL.siteUrl)', async () => {
    say({ state: 'open', stage: 'live' });
    const res = await go(`https://${APEX}/about`, ON);
    expect(res.status).toBe(200);
    expect(envOf().NEXT_PUBLIC_SITE_URL).toBe(`https://${APEX}`);
    expect(LEGAL.siteUrl).toBe(`https://${APEX}`);
    expect((await go(`https://${APEX}/`, ON)).status).toBe(200);
    expect((await go(`https://${APEX}/_next/static/x.js`, ON)).status).toBe(200);
    expect((await go(`https://${APEX}/api/images/products/a.webp`, ON)).status).toBe(200);
    // The session read every page makes answers on the apex itself.
    expect((await go(`https://${APEX}/api/auth/session`, ON)).status).toBe(200);
  });

  it('sign-in stays on the lefthanddev address; its public pages go on to the apex (302); its API and build files stay', async () => {
    say({ state: 'open', stage: 'live' });
    for (const p of ['/admin', '/login', '/builder/home', '/api/auth/signin']) {
      const r = await go(`https://${APEX}${p}`, ON);
      expect(r.status, p).toBe(302);
      expect(r.headers.get('location'), p).toBe(`https://${HOME}${p}`);
    }
    const page = await go(`https://${HOME}/about?x=1`, ON);
    expect(page.status).toBe(302);
    expect(page.headers.get('location')).toBe(`https://${APEX}/about?x=1`);
    app.mockClear();
    expect((await go(`https://${HOME}/admin`, ON)).status).toBe(200);
    expect((await go(`https://${HOME}/api/publish/progress`, ON)).status).toBe(200);
    expect((await go(`https://${HOME}/_next/static/x.js`, ON)).status).toBe(200);
  });

  it('the fixed domain stays available despite a conflicting board response, and another site cannot serve it', async () => {
    say({ state: 'open', stage: 'live' });
    expect((await go('https://misrouted.example.org/', ON)).status).toBe(421);
    expect((await go(`https://www.${APEX}/`, ON)).status).toBe(421);
    resetStageMemo();
    say({ state: 'open', stage: 'live', domain: 'www.example.com' });
    expect((await go(`https://${APEX}/`, ON)).status).toBe(200);
    expect((await go('https://www.example.com/', ON)).status).toBe(421);
    // A board-staged site without publicDomain: the var does nothing.
    resetStageMemo();
    say({ state: 'open', stage: 'live' });
    const other = await worker.fetch(new Request(`https://${APEX}/`), { SITE: 'testclub', STAGE_FROM: 'publish', DB: d1(sqlite), ASSETS: { fetch: async () => new Response(null, { status: 404 }) }, ...ON }, { waitUntil: () => {} });
    expect(other.status).toBe(421);
  });
});

describe('the daily run', () => {
  it('prints the apex in its emails’ links once the var is set, as page requests do', async () => {
    const { DAILY_CRON } = await import('@/lib/crons');
    say({ state: 'open', stage: 'live' });
    const run = async (vars: Record<string, string>) => {
      const waits: Promise<unknown>[] = [];
      await worker.scheduled({ cron: DAILY_CRON }, { SITE: KEY, STAGE_FROM: 'publish', NEXT_PUBLIC_SITE_URL: `https://${HOME}`, DB: d1(sqlite), ...vars }, { waitUntil: (p: Promise<unknown>) => waits.push(p) });
      await Promise.allSettled(waits);
      return process.env.NEXT_PUBLIC_SITE_URL;
    };
    expect(await run(ON)).toBe(`https://${APEX}`);
    resetStageMemo();
    setSiteDomain(null);
    expect(await run({})).toBe(`https://${HOME}`);
  });
});
