// A free-trial site (wrangler var TRIAL = "live" on an open preview) is findable, counted, and still limited.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import worker from '../custom-worker.js';
import { isTrial, previewOff } from '@/lib/preview';
import { openToSearch, robotsTxt, sitemapPaths } from '@/lib/sitemap';
import { purgeViews, readViews, recordView, viewPath } from '@/lib/page-views';

let sqlite: DatabaseSync;
let db: D1Database;
beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  db = d1(sqlite) as unknown as D1Database;
});

const TRIAL = { SHOP_ENV: 'staging', PREVIEW: 'open', TRIAL: 'live' };

describe('what makes a trial', () => {
  it('needs both the open preview and TRIAL = live', () => {
    expect(isTrial(TRIAL)).toBe(true);
    expect(isTrial({ PREVIEW: 'open' })).toBe(false);
    expect(isTrial({ TRIAL: 'live' })).toBe(false);
    expect(isTrial({ PREVIEW: 'open', TRIAL: 'yes' })).toBe(false);
  });
  it('is findable: open to search even with Go Live off, robots and sitemap say so', async () => {
    expect(await openToSearch(db, TRIAL)).toBe(true);
    expect(await openToSearch(db, { SHOP_ENV: 'staging', PREVIEW: 'open' })).toBe(false);
    expect(robotsTxt(true, 'https://x.example')).toContain('Sitemap: https://x.example/sitemap.xml');
    const paths = await sitemapPaths(db, {}, TRIAL);
    expect(paths).toContain('/');
    expect(paths).toContain('/privacy');
    for (const held of ['/shipping', '/returns', '/terms', '/accessibility']) expect(paths).not.toContain(held);
    expect(await sitemapPaths(db, {})).toContain('/terms');
    // Master's order-by-message rule still applies to a site that is not a trial.
    expect(await sitemapPaths(db, { orderPolicies: false })).not.toContain('/shipping');
  });
  it('shows the privacy page but holds back the policies still written for the first site', () => {
    const site = { contactForm: true, orderBy: 'message' } as never;
    const held = (env: Record<string, string>) => previewOff(site, env)!.find((o) => o.title === 'Policies')!.paths;
    // The accessibility statement is the first site's too (master, e64d739), so a trial holds it back as well.
    expect(held(TRIAL)).toEqual(['/shipping', '/returns', '/terms', '/accessibility']);
    expect(held({ PREVIEW: 'open' })).toContain('/privacy');
    const words = (env: Record<string, string>, s: never = site) => previewOff(s, env)!.find((o) => o.title === 'Policies')!.text;
    // A site that takes orders by message has no Shipping or Returns page, so the note does not name them.
    expect(words(TRIAL)).toBe('Terms and accessibility are written for this business before the site launches.');
    expect(words({ PREVIEW: 'open' })).toBe('Terms, privacy and accessibility are written for this business before the site launches.');
    expect(words(TRIAL, { contactForm: true } as never)).toBe('Shipping, returns, terms and accessibility are written for this business before the site launches.');
    // Still limited: accounts and the email list stay off.
    expect(previewOff(site, TRIAL)!.map((o) => o.title)).toEqual(expect.arrayContaining(['Customer accounts', 'Email sign-up']));
  });
  it.each([
    { site: '4u3d', host: '4u3d.lefthanddev.com' },
    { site: 'showcase', host: 'publish.lefthanddev.com' },
  ])('the Worker only drops noindex for a trial on $site', async ({ site, host }) => {
    const env = {
      SITE: site,
      DB: db,
      ASSETS: { fetch: async () => new Response(null, { status: 404 }) },
      SHOP_ENV: TRIAL.SHOP_ENV,
      PREVIEW: TRIAL.PREVIEW,
    };
    const ctx = { waitUntil: () => {} };
    const request = () => new Request(`https://${host}/login`);

    const staging = await worker.fetch(request(), env, ctx);
    const trial = await worker.fetch(request(), { ...env, TRIAL: TRIAL.TRIAL }, ctx);
    expect(staging.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
    expect(trial.headers.get('X-Robots-Tag')).toBeNull();
  });
});

describe('counting visits', () => {
  // A browser opening a page asks for HTML (lib/page-views.ts counts a client with no sec-fetch-dest only then).
  const req = (url: string, init: RequestInit = {}) => new Request(url, { headers: { 'user-agent': 'Mozilla/5.0 (iPhone)', accept: 'text/html,application/xhtml+xml,*/*;q=0.8' }, ...init });
  const html = (status = 200) => new Response('<p>hi</p>', { status, headers: { 'content-type': 'text/html; charset=utf-8' } });

  it('counts a page load by a browser and nothing else', () => {
    expect(viewPath(req('https://s.example/'), html())).toBe('/');
    expect(viewPath(req('https://s.example/menus/spring/?utm=1'), html())).toBe('/menus/spring');
    expect(viewPath(req('https://s.example/'), html(404))).toBeNull();
    expect(viewPath(req('https://s.example/', { method: 'POST' }), html())).toBeNull();
    expect(viewPath(req('https://s.example/'), new Response('{}', { headers: { 'content-type': 'application/json' } }))).toBeNull();
    for (const p of ['/admin/pages/home', '/api/health', '/_next/static/x', '/login', '/robots.txt', '/builder/x']) expect(viewPath(req(`https://s.example${p}`), html()), p).toBeNull();
    for (const ua of ['Googlebot/2.1', 'UptimeRobot', 'curl/8', 'HeadlessChrome']) expect(viewPath(req('https://s.example/', { headers: { 'user-agent': ua } }), html()), ua).toBeNull();
    expect(viewPath(req('https://s.example/', { headers: { purpose: 'prefetch', 'user-agent': 'Mozilla' } }), html())).toBeNull();
    expect(viewPath(req(`https://s.example/${'a'.repeat(200)}`), html())).toBeNull();
  });

  it('adds up per day and page, newest window first, with every day filled in', async () => {
    const now = new Date('2027-01-10T12:00:00Z');
    for (let i = 0; i < 3; i++) await recordView(db, '/', now);
    await recordView(db, '/menus', now);
    await recordView(db, '/', new Date('2027-01-09T09:00:00Z'));
    await recordView(db, '/', new Date('2026-11-01T09:00:00Z'));
    const v = await readViews(db, 7, now);
    expect(v.total).toBe(5);
    expect(v.pages).toEqual([{ path: '/', views: 4 }, { path: '/menus', views: 1 }]);
    expect(v.perDay).toHaveLength(7);
    expect(v.perDay.at(-1)).toEqual({ day: '2027-01-10', views: 4 });
    expect(v.perDay[0]).toEqual({ day: '2027-01-04', views: 0 });
  });

  it('keeps no one: the table holds a day, a path and a number', () => {
    const cols = sqlite.prepare('PRAGMA table_info(page_views)').all().map((c) => c.name);
    expect(cols).toEqual(['day', 'path', 'views']);
  });

  it('drops days older than 90 days', async () => {
    const now = new Date('2027-06-01T00:00:00Z');
    await recordView(db, '/', new Date('2027-01-01T00:00:00Z'));
    await recordView(db, '/', new Date('2027-05-30T00:00:00Z'));
    await purgeViews(db, now);
    expect((await readViews(db, 365, now)).total).toBe(1);
  });
});

describe('the visit total for the owner board', () => {
  it('a trial site answers with one number, any other site is a 404', async () => {
    const { vi } = await import('vitest');
    vi.doMock('@/lib/db', () => ({ getD1: () => db }));
    vi.resetModules();
    await recordView(db, '/');
    await recordView(db, '/menus');
    const { GET } = await import('@/app/api/publish/views/route');
    vi.stubEnv('PREVIEW', 'open');
    vi.stubEnv('TRIAL', 'live');
    const res = await GET();
    expect(await res.json()).toEqual({ total: 2, days: 30 });
    vi.stubEnv('TRIAL', '');
    expect((await GET()).status).toBe(404);
    vi.stubEnv('PREVIEW', '');
    expect((await GET()).status).toBe(404);
    vi.unstubAllEnvs();
    vi.doUnmock('@/lib/db');
  });

  it('the board reads totals and shows nothing odd as a number', async () => {
    const { visitTotals } = await import('@/lib/publish-owner-sites');
    const answers: Record<string, () => Response> = {
      'https://a.example/api/publish/views': () => Response.json({ total: 12, days: 30 }),
      'https://b.example/api/publish/views': () => new Response('Not found', { status: 404 }),
      'https://c.example/api/publish/views': () => Response.json({ total: '12' }),
      'https://d.example/api/publish/views': () => Response.json({ total: -1 }),
    };
    const f = (async (u: string) => (answers[u] ? answers[u]() : Promise.reject(new Error('down')))) as unknown as typeof fetch;
    expect(await visitTotals(['https://a.example', 'https://b.example', 'https://c.example', 'https://d.example', 'https://e.example'], f)).toEqual([12, null, null, null, null]);
  });
});

describe('the setup counts a preview offers its owner (app/api/publish/progress)', () => {
  it('is four numbers on a preview, and a 404 on a live customer’s site', async () => {
    const { vi } = await import('vitest');
    vi.doMock('@/lib/db', () => ({ getD1: () => db }));
    vi.doMock('@/lib/auth/config', () => ({ auth: async () => null }));
    vi.resetModules();
    const { GET } = await import('@/app/api/publish/progress/route');
    vi.stubEnv('PREVIEW', 'open');
    const res = await GET();
    expect(res.status).toBe(200);
    const b = (await res.json()) as Record<string, unknown>;
    expect(Object.keys(b).sort()).toEqual(['answered', 'questions', 'steps', 'stepsDone']);
    expect(Object.values(b).every((v) => typeof v === 'number')).toBe(true);
    expect(res.headers.get('cache-control')).toBe('public, max-age=60');
    vi.stubEnv('PREVIEW', '');
    expect((await GET()).status).toBe(404);
    vi.unstubAllEnvs();
    vi.doUnmock('@/lib/db');
    vi.doUnmock('@/lib/auth/config');
  });
});
