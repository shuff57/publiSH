// Marketing plan, Phase 0, part 2: visits on every site, with where they came from (the other website's
// name and the campaign words in the link). No cookie, no IP address, no browser string; kept 90 days.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';

vi.mock('../lib/shop-gate.ts', () => ({ gateResponse: async () => null }));

const pv = await import('@/lib/page-views');

let sqlite: DatabaseSync;
const db = () => d1(sqlite);
beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
});

const rows = (sql: string) => sqlite.prepare(sql).all();
const page = (url: string, headers: Record<string, string> = {}) => new Request(url, { headers: { 'user-agent': 'Mozilla/5.0', ...headers } });

describe('where a visit came from', () => {
  it('keeps only the other website’s host name, never its page or query', () => {
    expect(pv.referrerHost('https://www.instagram.com/p/abc123/?igsh=secret', 'shop.example.com')).toBe('instagram.com');
    expect(pv.referrerHost('https://l.facebook.com/l.php?u=https%3A%2F%2Fshop.example.com', 'shop.example.com')).toBe('l.facebook.com');
    // This site itself, an app, nonsense, or nothing.
    expect(pv.referrerHost('https://shop.example.com/menus', 'shop.example.com')).toBe('');
    expect(pv.referrerHost('https://www.shop.example.com/', 'shop.example.com')).toBe('');
    expect(pv.referrerHost('android-app://com.google.android.gm/', 'shop.example.com')).toBe('');
    expect(pv.referrerHost('not a url', 'shop.example.com')).toBe('');
    expect(pv.referrerHost('https://192.168.1.10/x', 'shop.example.com')).toBe('');
    expect(pv.referrerHost(null, 'shop.example.com')).toBe('');
  });

  it('cleans campaign words to a small set of characters', () => {
    expect(pv.cleanTag(' Instagram ')).toBe('instagram');
    expect(pv.cleanTag('Spring Sale 2027')).toBe('spring-sale-2027');
    expect(pv.cleanTag('<script>alert(1)</script>')).toBe('scriptalert1script');
    expect(pv.cleanTag('a'.repeat(100))).toHaveLength(60);
    expect(pv.cleanTag(null)).toBe('');
  });

  it('a visit with neither a referrer nor a campaign has no source', () => {
    expect(pv.visitSource(page('https://shop.example.com/'))).toBeNull();
    expect(pv.visitSource(page('https://shop.example.com/?utm_source=Newsletter&utm_medium=email&utm_campaign=Dec', { referer: 'https://mail.example.org/inbox/1' }))).toEqual({
      referrer: 'mail.example.org', source: 'newsletter', medium: 'email', campaign: 'dec',
    });
  });

  it('counts per day and source, and past the day’s cap counts the rest as “other”', async () => {
    const now = new Date('2027-01-10T12:00:00Z');
    const src = { referrer: 'instagram.com', source: '', medium: '', campaign: '' };
    await pv.recordSource(db(), src, now);
    await pv.recordSource(db(), src, now);
    expect(rows('SELECT referrer, visits FROM visit_sources')).toEqual([{ referrer: 'instagram.com', visits: 2 }]);
    for (let i = 0; i < pv.MAX_SOURCES_PER_DAY + 5; i++) await pv.recordSource(db(), { referrer: `site${i}.example`, source: '', medium: '', campaign: '' }, now);
    expect((rows("SELECT COUNT(*) AS n FROM visit_sources WHERE day = '2027-01-10'")[0] as { n: number }).n).toBe(pv.MAX_SOURCES_PER_DAY + 1);
    expect(rows("SELECT visits FROM visit_sources WHERE referrer = 'other'")).toEqual([{ visits: 6 }]);
    // A source already kept still counts on its own row after the cap.
    await pv.recordSource(db(), src, now);
    expect(rows("SELECT visits FROM visit_sources WHERE referrer = 'instagram.com'")).toEqual([{ visits: 3 }]);
  });

  it('reads the top websites and campaigns for a span of days', async () => {
    const d = (s: string) => new Date(`${s}T12:00:00Z`);
    await pv.recordSource(db(), { referrer: 'instagram.com', source: 'ig', medium: 'social', campaign: 'spring' }, d('2027-01-02'));
    await pv.recordSource(db(), { referrer: 'instagram.com', source: '', medium: '', campaign: '' }, d('2027-01-03'));
    await pv.recordSource(db(), { referrer: 'google.com', source: '', medium: '', campaign: '' }, d('2027-01-03'));
    await pv.recordSource(db(), { referrer: 'google.com', source: '', medium: '', campaign: '' }, d('2027-02-01'));
    const s = await pv.readSources(db(), '2027-01-01', '2027-01-31');
    expect(s.sites).toEqual([{ name: 'instagram.com', visits: 2 }, { name: 'google.com', visits: 1 }]);
    expect(s.campaigns).toEqual([{ source: 'ig', medium: 'social', campaign: 'spring', visits: 1 }]);
  });

  it('the daily purge drops sources older than 90 days with the page counts', async () => {
    await pv.recordSource(db(), { referrer: 'old.example', source: '', medium: '', campaign: '' }, new Date('2026-09-01T00:00:00Z'));
    await pv.recordSource(db(), { referrer: 'new.example', source: '', medium: '', campaign: '' }, new Date('2027-01-01T00:00:00Z'));
    await pv.recordView(db(), '/', new Date('2026-09-01T00:00:00Z'));
    await pv.purgeViews(db(), new Date('2027-01-02T00:00:00Z'));
    expect(rows('SELECT referrer FROM visit_sources')).toEqual([{ referrer: 'new.example' }]);
    expect(rows('SELECT * FROM page_views')).toEqual([]);
  });
});

describe('the real Worker counts visits on every site, and keeps nothing about the visitor', () => {
  const run = async (env: Record<string, unknown>, url: string, headers: Record<string, string>) => {
    const { default: worker } = await import('../custom-worker.js');
    const waits: Promise<unknown>[] = [];
    const res: Response = await worker.fetch(new Request(url, { headers }), { DB: db(), ASSETS: { fetch: async () => new Response(null, { status: 404 }) }, ...env }, { waitUntil: (p: Promise<unknown>) => waits.push(p) });
    await Promise.all(waits);
    return res;
  };
  const visitor = {
    accept: 'text/html',
    'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) VisitorBrowser/123',
    'cf-connecting-ip': '203.0.113.77',
    'x-forwarded-for': '203.0.113.77',
    cookie: 'visitor-secret-cookie=abc123',
    referer: 'https://www.instagram.com/p/private-post-id/?igsh=tracking-token',
  };

  it('a live site (no trial) counts the page and the source, and stores no IP, browser, cookie or referring page', async () => {
    // The stand-in for the built app answers HTML, as a real page does.
    const stub = (await import('./helpers/open-next-worker-stub.js')).default as { fetch: (...a: unknown[]) => Promise<Response> };
    const spy = vi.spyOn(stub, 'fetch').mockImplementation(async () => new Response('<html></html>', { headers: { 'content-type': 'text/html; charset=utf-8' } }));
    const res = await run({ SITE: '3d4u', SHOP_ENV: 'production' }, 'https://shop.example.com/menus?utm_source=Instagram&utm_medium=social&utm_campaign=winter', visitor);
    spy.mockRestore();
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(rows('SELECT path, views FROM page_views')).toEqual([{ path: '/menus', views: 1 }]);
    expect(rows('SELECT referrer, utm_source, utm_medium, utm_campaign, visits FROM visit_sources')).toEqual([
      { referrer: 'instagram.com', utm_source: 'instagram', utm_medium: 'social', utm_campaign: 'winter', visits: 1 },
    ]);
    // Nothing the visitor sent, other than the counted words, is anywhere in the database.
    const everything = JSON.stringify([...rows('SELECT * FROM page_views'), ...rows('SELECT * FROM visit_sources')]);
    for (const secret of ['203.0.113.77', 'VisitorBrowser', 'visitor-secret-cookie', 'abc123', 'private-post-id', 'tracking-token']) expect(everything).not.toContain(secret);
    // And the two tables have no column that could hold any of it.
    const cols = (t: string) => (rows(`PRAGMA table_info(${t})`) as { name: string }[]).map((c) => c.name);
    expect(cols('page_views')).toEqual(['day', 'path', 'views']);
    expect(cols('visit_sources')).toEqual(['day', 'referrer', 'utm_source', 'utm_medium', 'utm_campaign', 'visits']);
  });

  it('publiSH’s own site counts nothing', async () => {
    await run({ SITE: 'showcase' }, 'https://publish.example.com/', visitor);
    expect(rows('SELECT * FROM page_views')).toEqual([]);
    expect(rows('SELECT * FROM visit_sources')).toEqual([]);
  });

  it('the public trial endpoint still gives one total and nothing else', () => {
    const src = readFileSync('app/api/publish/views/route.ts', 'utf8');
    expect(src).toContain('if (!isTrial()) return new Response');
    expect(src).toContain('Response.json({ total, days }');
    expect(src).not.toMatch(/readSources|visit_sources/);
  });
});
