// Google Search Console's numbers in the monthly report (SEO gaps item 4, part 3b; owner 2026-12-13): publiSH's daily
// job reads last month from searchAnalytics for every site in Search Console (early on the 1st, final from the 5th, for
// the host the site serves only), keeps it, and Admin → Report (over a signed request) and the email show it. Not an
// add-on. Google is a stub; every site, domain and key here is made up.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { createHmac } from 'node:crypto';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import './helpers/test-sites';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => ({ user: { role: 'admin' } }) }));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('@/lib/marketing-todo', async (orig) => ({ ...(await orig<typeof import('@/lib/marketing-todo')>()), ownFlags: async () => ({ addons: [], boardReportOff: false }) }));

const ga = await import('@/lib/google-auth');
const sn = await import('@/lib/search-numbers');
const sv = await import('@/lib/search-view');
const ssr = await import('@/lib/signed-search-report');
const { siteReportKey } = await import('@/lib/signed-report');
const { setSiteKey, site } = await import('@/lib/site');
const { showcaseGate } = await import('@/lib/showcase');
const { monthlyReportEmail } = await import('@/lib/email/templates/monthly-report');
const { sendMonthlyReports } = await import('@/lib/monthly-report-send');
const { HOSTING_TERMS } = await import('@/lib/hosting-terms');
const reportRoute = await import('@/app/api/publish/report/route');
const searchRoute = await import('@/app/api/publish/search-report/route');
const { default: ReportPage } = await import('@/app/(admin)/admin/report/page');
const { default: SearchReport } = await import('@/components/admin-ui/SearchReport');

const SITE = 'testcandles';
const BOARD = 'https://publish.lefthanddev.com';
const MASTER = 'r'.repeat(48);
const MONTH = '2026-11';
const db = () => d1(sqlite);
const ACCESS = 'ya29.made-up-access-token';
const EMAIL = 'search-robot@made-up-project.iam.gserviceaccount.com';
const pair = (await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
const der = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
const PEM = `-----BEGIN ${'PRIVATE'} KEY-----\n${btoa(String.fromCharCode(...der)).replace(/(.{64})/g, '$1\n')}\n-----END PRIVATE KEY-----\n`;
const KEY_JSON = JSON.stringify({ type: 'service_account', client_email: EMAIL, private_key: PEM });
const ENV = { GOOGLE_SEARCH_KEY: KEY_JSON };

type Call = { url: string; body: Record<string, unknown> };
type Day = { clicks: number; impressions: number; position: number; queries: [string, number, number][]; pages: [string, number, number][] };
const NOV: Day = { clicks: 42, impressions: 1300, position: 6.14, queries: [['soy candles chico', 20, 300], ['<b>candles</b>', 9, 120]], pages: [['https://www.candles.example/', 30, 900], ['https://www.candles.example/shop/soy', 12, 400]] };
const OCT: Day = { clicks: 30, impressions: 1500, position: 8.36, queries: [], pages: [] };
/** A stubbed Google: its token address and searchAnalytics.query, answering by month and dataState. */
function google(o: { months?: Record<string, Day>; status?: number; finalStatus?: number } = {}) {
  const calls: Call[] = [];
  const months = o.months ?? { '2026-11': NOV, '2026-10': OCT };
  const f = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url === ga.GOOGLE_TOKEN_URL) return Response.json({ access_token: ACCESS, expires_in: 3600 });
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    calls.push({ url, body });
    if (!/^https:\/\/www\.googleapis\.com\/webmasters\/v3\/sites\/[^/]+\/searchAnalytics\/query$/.test(url)) return new Response('unexpected', { status: 599 });
    if (new Headers(init?.headers).get('authorization') !== `Bearer ${ACCESS}`) return new Response('{}', { status: 401 });
    const status = body.dataState === 'final' ? (o.finalStatus ?? o.status ?? 200) : (o.status ?? 200);
    if (status !== 200) return new Response('{}', { status });
    const d = months[String(body.startDate).slice(0, 7)];
    if (!d) return Response.json({ responseAggregationType: 'byPage' });
    const dims = body.dimensions as string[] | undefined;
    const rows = !dims
      ? [{ clicks: d.clicks, impressions: d.impressions, ctr: 0.03, position: d.position }]
      : (dims[0] === 'query' ? d.queries : d.pages).map(([k, c, i]) => ({ keys: [k], clicks: c, impressions: i, ctr: 0.1, position: 4 }));
    return Response.json({ rows, responseAggregationType: 'byPage' });
  });
  return { f: f as unknown as typeof fetch, calls };
}

const inSearch = (property: string, added = true) => sqlite.prepare("INSERT OR REPLACE INTO site_search (site, property, token, added_at) VALUES (?, ?, 'google-site-verification=AbCdEfGhIjKlMnOp', ?)").run(SITE, property, added ? '2026-11-02T00:00:00Z' : null);
const ownDomain = (hostname: string) => sqlite.prepare("INSERT OR REPLACE INTO site_domains (site, hostname, cf_id, status, records_json, problem, verified_at, in_use_at) VALUES (?, ?, '', 'verified', '[]', '', '2026-09-01', '2026-09-15')").run(SITE, hostname);
const kept = () => sqlite.prepare('SELECT month, property, host, clicks, impressions, position, final FROM site_search_month ORDER BY month').all();
const DAY1 = new Date('2026-12-01T17:00:00Z');
const DAY2 = new Date('2026-12-02T17:00:00Z');
const DAY5 = new Date('2026-12-05T17:00:00Z');

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  // A site in Search Console is open to search: a trial or a customer on the board.
  sqlite.exec(`INSERT INTO hosted_sites (site_key, client, editor_email, status) VALUES ('${SITE}', 'Test Candle Co', 'owner@candles.example', 'customer')`);
  vi.stubEnv('PUBLISH_REPORT_SECRET', MASTER);
  ga.forgetSearchToken();
  ssr.resetSearchReportMemo();
  setSiteKey('showcase');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  setSiteKey(undefined);
});

describe('which numbers', () => {
  it('the property and the host the site serves: www kept for the filter, dots taken as dots', () => {
    expect(sn.searchTarget('https://testcandles.lefthanddev.com', null)).toEqual({ property: 'testcandles.lefthanddev.com', host: 'testcandles.lefthanddev.com' });
    expect(sn.searchTarget('https://testcandles.lefthanddev.com', { hostname: 'www.candles.example', inUseAt: '2026-11-02' })).toEqual({ property: 'candles.example', host: 'www.candles.example' });
    expect(sn.searchTarget('https://testcandles.lefthanddev.com', { hostname: 'shop.school.example', inUseAt: '2026-11-02' })).toEqual({ property: 'shop.school.example', host: 'shop.school.example' });
    expect(sn.searchTarget('https://testcandles-staging.your-account.workers.dev', null)).toBeNull();
    const re = new RegExp(sn.hostFilter('www.candles.example'));
    expect(sn.hostFilter('www.candles.example')).toBe('^https?://www\\.candles\\.example(/|$)');
    for (const ok of ['https://www.candles.example/', 'https://www.candles.example/shop', 'http://www.candles.example']) expect(re.test(ok), ok).toBe(true);
    for (const no of ['https://candles.example/', 'https://shop.candles.example/', 'https://wwwxcandles.example/', 'https://www.candles.example.evil.example/']) expect(re.test(no), no).toBe(false);
  });

  it('asks Google for exactly the month, the host’s pages, the totals and the top 5 searches and pages', async () => {
    const g = google();
    const account = ga.searchAccount(ENV)!;
    const got = await sn.readMonthFromGoogle(account, { property: 'candles.example', host: 'www.candles.example' }, MONTH, 'all', g.f);
    expect(g.calls).toHaveLength(3);
    for (const c of g.calls) {
      expect(c.url).toBe('https://www.googleapis.com/webmasters/v3/sites/sc-domain%3Acandles.example/searchAnalytics/query');
      expect(c.body).toMatchObject({
        startDate: '2026-11-01',
        endDate: '2026-11-30',
        type: 'web',
        dataState: 'all',
        aggregationType: 'auto',
        dimensionFilterGroups: [{ groupType: 'and', filters: [{ dimension: 'page', operator: 'includingRegex', expression: '^https?://www\\.candles\\.example(/|$)' }] }],
      });
    }
    expect(g.calls.map((c) => [c.body.dimensions ?? null, c.body.rowLimit]).sort((x, y) => JSON.stringify(x).localeCompare(JSON.stringify(y)))).toEqual([
      [['page'], 10],
      [['query'], 5],
      [null, 1],
    ]);
    expect(got).toEqual({
      clicks: 42,
      impressions: 1300,
      position: 6.1,
      queries: [
        { name: 'soy candles chico', clicks: 20, impressions: 300 },
        { name: '<b>candles</b>', clicks: 9, impressions: 120 },
      ],
      pages: [
        { name: '/', clicks: 30, impressions: 900 },
        { name: '/shop/soy', clicks: 12, impressions: 400 },
      ],
    });
    // Nothing shown: no place; a page on another host never kept.
    const none = await sn.readMonthFromGoogle(account, { property: 'candles.example', host: 'www.candles.example' }, '2026-09', 'final', google({ months: { '2026-09': { clicks: 0, impressions: 0, position: 0, queries: [], pages: [['https://shop.candles.example/x', 1, 1]] } } }).f);
    expect(none).toEqual({ clicks: 0, impressions: 0, position: null, queries: [], pages: [] });
    // A place with no impressions means nothing: none kept.
    const odd = await sn.readMonthFromGoogle(account, { property: 'candles.example', host: 'www.candles.example' }, '2026-09', 'final', google({ months: { '2026-09': { clicks: 0, impressions: 0, position: 5, queries: [], pages: [] } } }).f);
    expect(odd.position).toBeNull();
  });
});

describe('the daily read', () => {
  it('on the 1st reads last month early and the month before final; the next day asks nothing; from the 5th, final', async () => {
    inSearch('testcandles.lefthanddev.com');
    let g = google();
    expect(await sn.pullSearchMonths(db(), ENV, DAY1, g.f)).toEqual({ read: 2, failed: 0 });
    expect(g.calls.map((c) => `${String(c.body.startDate).slice(0, 7)} ${c.body.dataState}`).sort()).toEqual(['2026-10 final', '2026-10 final', '2026-10 final', '2026-11 all', '2026-11 all', '2026-11 all']);
    expect(kept()).toEqual([
      { month: '2026-10', property: 'testcandles.lefthanddev.com', host: 'testcandles.lefthanddev.com', clicks: 30, impressions: 1500, position: 8.4, final: 1 },
      { month: '2026-11', property: 'testcandles.lefthanddev.com', host: 'testcandles.lefthanddev.com', clicks: 42, impressions: 1300, position: 6.1, final: 0 },
    ]);
    g = google();
    expect(await sn.pullSearchMonths(db(), ENV, DAY2, g.f)).toEqual({ read: 0, failed: 0 });
    expect(g.calls).toHaveLength(0);
    // From the 5th: the early month read again, final; a failed final read keeps the early numbers.
    g = google({ finalStatus: 503 });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await sn.pullSearchMonths(db(), ENV, DAY5, g.f)).toEqual({ read: 0, failed: 1 });
    expect(kept()[1]).toMatchObject({ month: '2026-11', clicks: 42, final: 0 });
    g = google({ months: { '2026-11': { ...NOV, clicks: 44 } } });
    expect(await sn.pullSearchMonths(db(), ENV, DAY5, g.f)).toEqual({ read: 1, failed: 0 });
    expect(g.calls.every((c) => c.body.dataState === 'final' && String(c.body.startDate) === '2026-11-01')).toBe(true);
    expect(kept()[1]).toMatchObject({ month: '2026-11', clicks: 44, final: 1 });
    expect(await sn.pullSearchMonths(db(), ENV, new Date('2026-12-06T17:00:00Z'), google().f)).toEqual({ read: 0, failed: 0 });
  });

  it('only sites in Search Console for their current address; quiet without the key or off publiSH; at most the limit', async () => {
    const g = google();
    inSearch('testcandles.lefthanddev.com', false);
    expect(await sn.pullSearchMonths(db(), ENV, DAY1, g.f)).toEqual({ read: 0, failed: 0 });
    // In Search Console as its old address, now on its own domain: nothing read until the new property is added.
    inSearch('testcandles.lefthanddev.com');
    ownDomain('www.candles.example');
    expect(await sn.pullSearchMonths(db(), ENV, DAY1, g.f)).toEqual({ read: 0, failed: 0 });
    expect(g.calls).toHaveLength(0);
    inSearch('candles.example');
    expect(await sn.pullSearchMonths(db(), ENV, DAY1, g.f, 1)).toEqual({ read: 1, failed: 0, reason: 'limit' });
    expect(kept()).toEqual([expect.objectContaining({ month: '2026-11', property: 'candles.example', host: 'www.candles.example' })]);
    expect(await sn.pullSearchMonths(db(), {}, DAY1, g.f)).toMatchObject({ read: 0, reason: 'GOOGLE_SEARCH_KEY not set' });
    setSiteKey(SITE);
    expect(await sn.pullSearchMonths(db(), ENV, DAY1, g.f)).toMatchObject({ read: 0, reason: 'not publiSH' });
  });

  it('a site whose address changed reads its months again for the new host, and never shows the old ones', async () => {
    inSearch('testcandles.lefthanddev.com');
    await sn.pullSearchMonths(db(), ENV, DAY5, google().f);
    const s = { key: SITE, url: 'https://testcandles.lefthanddev.com' };
    expect((await sn.searchMonthFor(db(), s, MONTH)).search).toMatchObject({ clicks: 42 });
    ownDomain('www.candles.example');
    inSearch('candles.example');
    // Before the new read: listed, nothing old shown.
    expect(await sn.searchMonthFor(db(), s, MONTH)).toEqual({ listed: true, search: null });
    const g = google({ months: { '2026-11': { ...NOV, clicks: 7 }, '2026-10': OCT } });
    expect(await sn.pullSearchMonths(db(), ENV, DAY5, g.f)).toEqual({ read: 2, failed: 0 });
    expect((await sn.searchMonthFor(db(), s, MONTH)).search).toMatchObject({ clicks: 7, before: { clicks: 30 } });
    // Released (domain removed, back at the lefthanddev address, not added again): not listed.
    sqlite.exec(`DELETE FROM site_domains; DELETE FROM site_search`);
    expect(await sn.searchMonthFor(db(), s, MONTH)).toEqual({ listed: false, search: null });
  });

  it('reads the sites whose email goes out first, and never a preview', async () => {
    // A trial (testcandles, built in) comes before a live client (tryout-z9) by key; with room for one month, the live one is read.
    sqlite.exec(`UPDATE hosted_sites SET status = 'trial', trial_ends_at = '2027-02-01' WHERE site_key = '${SITE}'`);
    sqlite.exec(`INSERT INTO hosted_sites (site_key, client, editor_email, status) VALUES ('tryout-z9', 'Zed', 'z@zed.example', 'customer'), ('tryout-a0', 'Ann', 'a@ann.example', 'preview')`);
    inSearch('testcandles.lefthanddev.com');
    sqlite.exec("INSERT INTO site_domains (site, hostname, cf_id, status, records_json, problem, verified_at, in_use_at) VALUES ('tryout-z9', 'www.zed.example', '', 'verified', '[]', '', '2026-09-01', '2026-09-15'), ('tryout-a0', 'www.ann.example', '', 'verified', '[]', '', '2026-09-01', '2026-09-15')");
    sqlite.exec("INSERT INTO site_search (site, property, token, added_at) VALUES ('tryout-z9', 'zed.example', 't', '2026-11-02'), ('tryout-a0', 'ann.example', 't', '2026-11-02')");
    const g = google({ months: { '2026-11': NOV } });
    expect(await sn.pullSearchMonths(db(), ENV, DAY1, g.f, 1)).toEqual({ read: 1, failed: 0, reason: 'limit' });
    expect(sqlite.prepare('SELECT site, month FROM site_search_month').all()).toEqual([{ site: 'tryout-z9', month: '2026-11' }]);
    expect(await sn.pullSearchMonths(db(), ENV, DAY1, google({ months: { '2026-11': NOV } }).f)).toEqual({ read: 3, failed: 0 });
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM site_search_month WHERE site = 'tryout-a0'").all()).toEqual([{ n: 0 }]);
  });

  it('a client site from the ledger, start to finish: the board’s steps, the read, its Admin → Report and its email', async () => {
    const owner = await import('@/lib/publish-owner');
    const searchPost = await import('@/app/api/publish/owner/search/route');
    const KEY = 'tryout-z9';
    vi.stubEnv('PUBLISH_OWNER_SESSION_SECRET', 'o'.repeat(48));
    vi.stubEnv('GOOGLE_SEARCH_KEY', KEY_JSON);
    const cookie = (await owner.ownerSessionCookie({ email: 'owner@example.com', name: 'Owner' }, 'o'.repeat(48))).split(';')[0];
    sqlite.exec(`INSERT INTO hosted_sites (site_key, client, editor_email, status) VALUES ('${KEY}', 'Zed Pottery', 'zed@zed.example', 'customer')`);
    sqlite.exec(`INSERT INTO site_domains (site, hostname, cf_id, status, records_json, problem, verified_at, in_use_at) VALUES ('${KEY}', 'www.zed.example', '', 'verified', '[]', '', '2026-09-01', '2026-09-15')`);
    const TOKEN = 'google-site-verification=AbCdEfGhIjKlMnOp_123-xyz';
    const steps = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url === ga.GOOGLE_TOKEN_URL) return Response.json({ access_token: ACCESS, expires_in: 3600 });
      if (url.startsWith('https://cloudflare-dns.com/dns-query')) return Response.json({ Status: 0, Answer: [{ type: 16, data: `"${TOKEN}"` }] });
      if (url === 'https://www.googleapis.com/siteVerification/v1/token') return Response.json({ token: TOKEN });
      if (url.startsWith('https://www.googleapis.com/siteVerification/v1/webResource?')) return Response.json({ id: 'dns://zed.example' });
      if (url.endsWith('/sitemap.xml')) return new Response('<urlset/>');
      if (url.startsWith('https://www.googleapis.com/webmasters/v3/sites/')) return new Response(null, { status: 204 });
      return new Response(`unexpected ${init?.method}`, { status: 599 });
    });
    vi.stubGlobal('fetch', steps);
    const post = (action: string) => searchPost.POST(new Request(`${BOARD}/api/publish/owner/search`, { method: 'POST', headers: { origin: BOARD, 'content-type': 'application/x-www-form-urlencoded', cookie }, body: new URLSearchParams({ site: KEY, action }) }));
    expect((await post('start')).headers.get('location')).not.toContain('error=');
    expect((await post('check')).headers.get('location')).not.toContain('error=');
    vi.unstubAllGlobals();
    expect(await sn.pullSearchMonths(db(), ENV, DAY1, google({ months: { '2026-11': { ...NOV, pages: [['https://www.zed.example/', 30, 900]] }, '2026-10': OCT } }).f)).toEqual({ read: 2, failed: 0 });
    expect(sqlite.prepare("SELECT property, host FROM site_search_month WHERE month = '2026-11'").all()).toEqual([{ property: 'zed.example', host: 'www.zed.example' }]);
    // Its own signed request (the board route), as its Admin → Report asks.
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => searchRoute.GET(new Request(String(input), init))));
    expect(await ssr.fetchSearchMonth({ reportKey: await siteReportKey(MASTER, KEY), siteKey: KEY, month: MONTH })).toEqual({ listed: true, search: expect.objectContaining({ clicks: 42, pages: [{ name: '/', clicks: 30, impressions: 900 }] }) });
    // And its email.
    const { searchMonthFor } = sn;
    const s = (await (await import('@/lib/marketing')).marketingSites(db())).find((x) => x.key === KEY)!;
    expect(s.live).toBe(true);
    expect(await searchMonthFor(db(), s, MONTH)).toMatchObject({ listed: true, search: { clicks: 42, final: false } });
  });

  it('the same domain at another host (candles.example, then www.candles.example) is read again and shows nothing old', async () => {
    ownDomain('candles.example');
    inSearch('candles.example');
    await sn.pullSearchMonths(db(), ENV, DAY5, google().f);
    const s = { key: SITE, url: 'https://testcandles.lefthanddev.com' };
    expect((await sn.searchMonthFor(db(), s, MONTH)).search).toMatchObject({ clicks: 42, before: { clicks: 30 } });
    ownDomain('www.candles.example');
    expect(await sn.searchMonthFor(db(), s, MONTH)).toEqual({ listed: true, search: null });
    const g = google({ months: { '2026-11': { ...NOV, clicks: 5 }, '2026-10': OCT } });
    expect(await sn.pullSearchMonths(db(), ENV, DAY5, g.f)).toEqual({ read: 2, failed: 0 });
    expect(g.calls.every((c) => (c.body.dimensionFilterGroups as { filters: { expression: string }[] }[])[0].filters[0].expression === '^https?://www\\.candles\\.example(/|$)')).toBe(true);
    expect((await sn.searchMonthFor(db(), s, MONTH)).search).toMatchObject({ clicks: 5 });
  });

  it('never reads or shows a month that ended before the site’s own domain came into use (its numbers were someone else’s)', async () => {
    sqlite.prepare("INSERT INTO site_domains (site, hostname, cf_id, status, records_json, problem, verified_at, in_use_at) VALUES (?, 'www.candles.example', '', 'verified', '[]', '', '2026-11-01', '2026-11-20T10:00:00Z')").run(SITE);
    inSearch('candles.example');
    const g = google();
    expect(await sn.pullSearchMonths(db(), ENV, DAY5, g.f)).toEqual({ read: 1, failed: 0 });
    expect(g.calls.every((c) => String(c.body.startDate) === '2026-11-01')).toBe(true);
    // A row for October somehow kept for this property and host: not shown as the month before either.
    sqlite.prepare("INSERT INTO site_search_month (site, month, property, host, clicks, impressions, final, fetched_at) VALUES (?, '2026-10', 'candles.example', 'www.candles.example', 99, 999, 1, 'x')").run(SITE);
    const s = { key: SITE, url: 'https://testcandles.lefthanddev.com' };
    expect((await sn.searchMonthFor(db(), s, MONTH)).search).toMatchObject({ clicks: 42, before: null });
    expect(await sn.searchMonthFor(db(), s, '2026-10')).toEqual({ listed: true, search: null });
  });

  it('one line per page: http and https, and addresses with a query, are one path; one leading slash', async () => {
    const account = ga.searchAccount(ENV)!;
    const pages: [string, number, number][] = [
      ['https://www.candles.example/shop', 10, 100],
      ['http://www.candles.example/shop', 3, 30],
      ['https://www.candles.example/shop?ref=x', 2, 20],
      ['https://www.candles.example//evil.example/login', 1, 5],
      ['https://www.candles.example/', 12, 50],
    ];
    const got = await sn.readMonthFromGoogle(account, { property: 'candles.example', host: 'www.candles.example' }, MONTH, 'final', google({ months: { [MONTH]: { ...NOV, pages } } }).f);
    expect(got.pages).toEqual([
      { name: '/shop', clicks: 15, impressions: 150 },
      { name: '/', clicks: 12, impressions: 50 },
      { name: '/evil.example/login', clicks: 1, impressions: 5 },
    ]);
  });

  it('keeps 18 months', async () => {
    inSearch('testcandles.lefthanddev.com');
    // Read in December: November and the 17 months before it, from June 2025.
    sqlite.prepare("INSERT INTO site_search_month (site, month, property, host, fetched_at) VALUES (?, '2025-05', 'x', 'x', 'x'), (?, '2025-06', 'x', 'x', 'x')").run(SITE, SITE);
    await sn.pullSearchMonths(db(), ENV, DAY1, google().f);
    expect(kept().map((r) => (r as { month: string }).month)).toEqual(['2025-06', '2026-10', '2026-11']);
  });
});

describe('the month in words', () => {
  const m = (o: Partial<import('@/lib/search-view').SearchMonth> = {}): import('@/lib/search-view').SearchMonth => ({
    month: MONTH,
    clicks: 42,
    impressions: 1300,
    position: 6.1,
    queries: [{ name: 'soy candles chico', clicks: 20, impressions: 300 }],
    pages: [{ name: '/', clicks: 30, impressions: 900 }, { name: '/shop/soy', clicks: 1, impressions: 40 }],
    final: true,
    before: { clicks: 30, impressions: 1500, position: 8.4 },
    ...o,
  });
  it('the change from the month before; a lower place is up', () => {
    const v = sv.searchView(m(), 'November 2026', 'October');
    expect(v.lines).toEqual([
      { label: 'Clicks from Google', value: '42 clicks (12 more than October)' },
      { label: 'Shown in Google searches', value: '1,300 times (200 fewer than October)' },
      { label: 'Average place in the results', value: '6.1 (up 2.3 places from 8.4 in October)' },
    ]);
    expect(v.queries).toEqual(['“soy candles chico”: 20 clicks, shown 300 times']);
    expect(v.pages).toEqual(['Home: 30 clicks', '/shop/soy: 1 click']);
    expect(v.early).toBeNull();
    expect(v.none).toBeNull();
    expect(sv.placeChange(6.1, 5.1)).toBe('down 1.0 place');
    expect(sv.placeChange(5, 5)).toBe('no change');
    expect(sv.searchView(m({ before: null }), 'November 2026', 'October').lines[0].value).toBe('42 clicks');
    const none = sv.searchView(m({ clicks: 0, impressions: 0, position: null, before: { clicks: 0, impressions: 0, position: null } }), 'November 2026', 'October');
    expect(none.lines[2].value).toBe('—');
    expect(none.none).toContain('didn’t show the site in any searches in November 2026');
    expect(sv.searchView(m({ final: false }), 'November 2026', 'October').early).toContain('Admin → Report shows the final ones from the 5th');
  });

  it('search words lose control, format and bidi characters', () => {
    expect(sv.cleanQuery('soy\u202Ecandles\u0007 chico\u200B\u2066x')).toBe('soy candles chico x');
    expect(sv.cleanPage('https://h.example//evil.example/login', 'h.example')).toBe('/evil.example/login');
    expect(sv.cleanPage('https://h.example', 'h.example')).toBe('/');
  });

  it('the site takes only a well-formed month, for the month it asked', () => {
    const ok = JSON.parse(JSON.stringify(m()));
    expect(sv.readSearchMonth(ok, MONTH)).toEqual(m());
    expect(sv.readSearchMonth(ok, '2026-10')).toBeNull();
    for (const bad of [{ ...ok, clicks: -1 }, { ...ok, final: 'yes' }, { ...ok, queries: Array(6).fill(ok.queries[0]) }, { ...ok, pages: [{ name: 'https://x.example/', clicks: 1, impressions: 1 }] }, { ...ok, before: { clicks: 'x' } }, { ...ok, queries: [{ name: 'x'.repeat(121), clicks: 1, impressions: 1 }] }, { ...ok, pages: [{ name: '//evil.example/x', clicks: 1, impressions: 1 }] }, { ...ok, queries: [{ name: 'a\u202Eb', clicks: 1, impressions: 1 }] }]) expect(sv.readSearchMonth(bad, MONTH)).toBeNull();
    expect(sv.readSearchMonth({ ...ok, impressions: 0, position: 4 }, MONTH)).toMatchObject({ position: null });
  });
});

describe('Admin → Report asks publiSH for it', () => {
  const board = async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (!url.startsWith(`${BOARD}/api/publish/search-report?`)) return new Response('unexpected', { status: 599 });
    const before = site().key;
    setSiteKey('showcase');
    try {
      return await searchRoute.GET(new Request(url, init));
    } finally {
      setSiteKey(before);
    }
  };
  const ask = async (headers: Record<string, string>, query = `site=${SITE}&month=${MONTH}`) => {
    setSiteKey('showcase');
    return searchRoute.GET(new Request(`${BOARD}/api/publish/search-report?${query}`, { headers }));
  };
  const key = async (s = SITE) => ssr.siteSearchReportKey(await siteReportKey(MASTER, s));
  beforeEach(async () => {
    vi.stubEnv('REPORT_KEY', await siteReportKey(MASTER, SITE));
    vi.stubGlobal('fetch', vi.fn(board));
  });

  it('any site on the board, no add-on: not listed, listed but not in yet, then its month, signed', async () => {
    const reportKey = await siteReportKey(MASTER, SITE);
    expect(await ssr.fetchSearchMonth({ reportKey, siteKey: SITE, month: MONTH })).toEqual({ listed: false, search: null });
    inSearch('testcandles.lefthanddev.com');
    ssr.resetSearchReportMemo();
    expect(await ssr.fetchSearchMonth({ reportKey, siteKey: SITE, month: MONTH })).toEqual({ listed: true, search: null });
    await sn.pullSearchMonths(db(), ENV, DAY5, google().f);
    ssr.resetSearchReportMemo();
    expect(await ssr.fetchSearchMonth({ reportKey, siteKey: SITE, month: MONTH })).toEqual({
      listed: true,
      search: expect.objectContaining({ month: MONTH, clicks: 42, final: true, before: { clicks: 30, impressions: 1500, position: 8.4 } }),
    });
    expect(await ssr.fetchSearchMonth({ reportKey: null, siteKey: SITE, month: MONTH })).toEqual({ listed: false, search: null });
  });

  it('publiSH answers only that site’s own search report key, once, and checks the signature before reading anything', async () => {
    inSearch('testcandles.lefthanddev.com');
    // Another site's key, the SEO report's key, the report key itself: refused.
    for (const k of [await key('testdiner'), createHmac('sha256', await siteReportKey(MASTER, SITE)).update('seo-report').digest('hex'), await siteReportKey(MASTER, SITE)]) {
      expect((await ask(await ssr.signSearchReportRequest(k, SITE, MONTH))).status).toBe(401);
    }
    const prepare = vi.spyOn(sqlite, 'prepare');
    expect((await ask(await ssr.signSearchReportRequest('0'.repeat(64), SITE, MONTH))).status).toBe(401);
    expect(prepare).not.toHaveBeenCalled();
    prepare.mockRestore();
    const headers = await ssr.signSearchReportRequest(await key(), SITE, MONTH);
    expect((await ask(headers)).status).toBe(200);
    expect((await ask(headers)).status).toBe(409);
    // A site that isn't on the board: the same as a bad signature.
    expect((await ask(await ssr.signSearchReportRequest(await key('tryout-nope'), 'tryout-nope', MONTH), `site=tryout-nope&month=${MONTH}`)).status).toBe(401);
    setSiteKey(SITE);
    expect((await searchRoute.GET(new Request(`${BOARD}/api/publish/search-report?site=${SITE}&month=${MONTH}`, { headers: await ssr.signSearchReportRequest(await key(), SITE, MONTH) }))).status).toBe(404);
  });

  it('pins the signed format and the site trusts only a signed answer', async () => {
    const k = await key();
    expect(k).toBe(createHmac('sha256', await siteReportKey(MASTER, SITE)).update('search-report').digest('hex'));
    const ts = String(Math.floor(Date.now() / 1000));
    const nonce = 'a'.repeat(32);
    const sig = createHmac('sha256', k).update(['publiSH search-report request', 'GET', '/api/publish/search-report', SITE, MONTH, ts, nonce].join('\n')).digest('hex');
    const res = await ask({ 'x-publish-ts': ts, 'x-publish-nonce': nonce, 'x-publish-sig': sig });
    const body = await res.text();
    expect(res.status).toBe(200);
    expect(res.headers.get('x-publish-sig')).toBe(createHmac('sha256', k).update(['publiSH search-report answer', nonce, body].join('\n')).digest('hex'));
    const unsigned = vi.fn(async () => Response.json({ listed: true, search: null })) as unknown as typeof fetch;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await ssr.fetchSearchMonth({ reportKey: await siteReportKey(MASTER, SITE), siteKey: SITE, month: MONTH }, unsigned)).toEqual({ listed: false, search: null });
  });

  it('answers a site at most 30 times an hour', async () => {
    for (let i = 0; i < 30; i++) expect((await ask(await ssr.signSearchReportRequest(await key(), SITE, MONTH))).status, `ask ${i + 1}`).toBe(200);
    expect((await ask(await ssr.signSearchReportRequest(await key(), SITE, MONTH))).status).toBe(429);
  });

  it('is a GET past publiSH’s showcase gate', () => {
    expect(showcaseGate(new Request(`${BOARD}/api/publish/search-report?site=${SITE}&month=${MONTH}`))).toBeNull();
  });

  it('the page shows it for a site in Search Console, whatever its add-ons', async () => {
    setSiteKey(SITE);
    const page = async () => {
      ssr.resetSearchReportMemo();
      return renderToStaticMarkup((await ReportPage({ searchParams: Promise.resolve({ month: MONTH }) })) as React.ReactElement);
    };
    expect(await page()).not.toContain('Found on Google search');
    inSearch('testcandles.lefthanddev.com');
    expect(await page()).toContain('Google’s numbers for November 2026 aren’t in yet');
    setSiteKey('showcase');
    await sn.pullSearchMonths(db(), ENV, DAY1, google().f);
    setSiteKey(SITE);
    const html = await page();
    expect(html).toContain('Found on Google search');
    expect(html).toContain('42 clicks (12 more than October)');
    expect(html).toContain('6.1 (up 2.3 places from 8.4 in October)');
    expect(html).toContain('“soy candles chico”: 20 clicks, shown 300 times');
    expect(html).toContain('&lt;b&gt;candles&lt;/b&gt;');
    expect(html).toContain('Admin → Report shows the final ones from the 5th');
    expect(html).not.toContain('Where you show up on Google');
  });
});

describe('the monthly email', () => {
  const report = { month: MONTH, visits: { total: 3, pages: [], sites: [], campaigns: [] }, newContacts: 0, signups: 0, orders: { count: 0, revenue: 0 }, bookings: { count: 0, seats: 0 }, reviews: { count: 0, average: null, asked: 0 } };
  const month: import('@/lib/search-view').SearchMonth = { month: MONTH, clicks: 42, impressions: 1300, position: 6.1, queries: [{ name: '<b>candles</b>', clicks: 9, impressions: 120 }], pages: [{ name: '/', clicks: 30, impressions: 900 }], final: false, before: { clicks: 30, impressions: 1500, position: 8.4 } };
  const email = (search?: typeof month | null) => monthlyReportEmail({ siteName: 'Test Candle Co', report, todo: null, todoUrl: 'https://x.example/admin/report', search });

  it('carries the month, escaped; says when it isn’t in yet; nothing for a site not in Search Console', () => {
    const e = email(month);
    expect(e.html).toContain('Found on Google search');
    expect(e.html).toContain('&lt;b&gt;candles&lt;/\u2060b&gt;');
    expect(e.html).not.toContain('<b>candles</b>');
    expect(e.text).toContain('Clicks from Google: 42 clicks (12 more than October)');
    expect(e.text).toContain('Average place in the results: 6.1 (up 2.3 places from 8.4 in October)');
    expect(e.text).toContain('- “<b>candles</\u2060b>”: 9 clicks, shown 120 times');
    expect(e.text).toContain('- Home: 30 clicks');
    // No mail app makes a page or a search into a link: a word joiner after each dot and slash.
    const linky = email({ ...month, queries: [{ name: 'candles.example login', clicks: 1, impressions: 2 }], pages: [{ name: '/go/evil.example', clicks: 1, impressions: 2 }] });
    expect(linky.text).toContain('- “candles.\u2060example login”: 1 click, shown 2 times');
    expect(linky.text).toContain('- /\u2060go/\u2060evil.\u2060example: 1 click');
    expect(linky.html).toContain('/\u2060go/\u2060evil.\u2060example: 1 click');
    expect(linky.html).not.toContain('evil.example');
    expect(e.text).toContain('Google’s numbers for the last few days of November 2026 are early');
    expect(email(null).text).toContain('Google’s numbers for November 2026 aren’t in yet');
    expect(email().text).not.toContain('Found on Google search');
  });

  it('is sent on the 1st with the numbers read just before, without the SEO tracking add-on', async () => {
    const sent: { text: string }[] = [];
    const env = { EMAIL: { send: async (m: { text: string }) => void sent.push(m) }, PUBLISH_REPORT_SECRET: MASTER };
    vi.stubEnv('REPORT_KEY', await siteReportKey(MASTER, SITE));
    sqlite.exec(`INSERT OR REPLACE INTO hosted_sites (site_key, client, editor_email, status) VALUES ('${SITE}', 'Test Candle Co', 'owner@candles.example', 'customer')`);
    const siteFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      setSiteKey(SITE);
      try {
        return await reportRoute.GET(new Request(String(input), init));
      } finally {
        setSiteKey('showcase');
      }
    }) as typeof fetch;
    const mine = () => sent.find((m) => m.text.includes('Test Candle Co'))!;
    // Not in Search Console: no section.
    await sendMonthlyReports(db(), env, DAY1, siteFetch);
    expect(mine().text).not.toContain('Found on Google search');
    inSearch('testcandles.lefthanddev.com');
    await sn.pullSearchMonths(db(), ENV, DAY1, google().f);
    sent.length = 0;
    sqlite.exec('DELETE FROM marketing_reports');
    await sendMonthlyReports(db(), env, DAY1, siteFetch);
    expect(mine().text).toContain('Found on Google search');
    expect(mine().text).toContain('Clicks from Google: 42 clicks (12 more than October)');
    expect(mine().text).not.toContain('Where you show up on Google');
  });

  it('the cron reads the numbers before the email goes', () => {
    const w = readFileSync(path.join(process.cwd(), 'custom-worker.js'), 'utf8');
    expect(w).toMatch(/pullSearchMonths\(env\.DB, env\)[\s\S]{0,400}\.then\(\(\) => sendMonthlyReports\(env\.DB, env\)\)/);
  });

  it('the component, the terms and the board panel say it in the present', () => {
    const html = renderToStaticMarkup(<SearchReport month={{ ...month, final: true }} monthLabel="November 2026" beforeLabel="October" />);
    expect(html).toContain('Top searches');
    expect(html).not.toContain('early');
    const t = JSON.stringify(HOSTING_TERMS);
    expect(t).toContain('Google’s numbers for it (clicks, how often it was shown, its top searches and pages) come in your monthly report email (for a live site, unless you switch it off) and on your Admin → Report, with the month’s final numbers from the 5th.');
    expect(t).not.toMatch(/coming soon\)|will come in your monthly report/);
  });
});
