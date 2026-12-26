// SEO tracking's month for the client (owner 2026-12-12): Admin → Report asks publiSH for it over a signed request
// (lib/signed-seo-report.ts), and the monthly email from publiSH carries it (lib/email/templates/monthly-report.ts),
// both in the same words (lib/seo-report-view.ts). Only with the add-on on. Every site, domain and key here is made up.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import './helpers/test-sites';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => ({ user: { role: 'admin' } }) }));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));
const flags = vi.hoisted(() => ({ addons: [] as string[] }));
vi.mock('@/lib/marketing-todo', async (orig) => ({ ...(await orig<typeof import('@/lib/marketing-todo')>()), ownFlags: async () => ({ addons: flags.addons, boardReportOff: false }) }));

const seo = await import('@/lib/seo-tracking');
const view = await import('@/lib/seo-report-view');
const ssr = await import('@/lib/signed-seo-report');
const { siteReportKey } = await import('@/lib/signed-report');
const { signFlagsRequest } = await import('@/lib/signed-flags');
const { ADD_ON_READY } = await import('@/lib/hosting-plans');
const { setSiteKey, site } = await import('@/lib/site');
const { showcaseGate } = await import('@/lib/showcase');
const { monthlyReportEmail } = await import('@/lib/email/templates/monthly-report');
const { sendMonthlyReports } = await import('@/lib/monthly-report-send');
const reportRoute = await import('@/app/api/publish/report/route');
const seoRoute = await import('@/app/api/publish/seo-report/route');
const { default: ReportPage } = await import('@/app/(admin)/admin/report/page');
const { default: SeoReport } = await import('@/components/admin-ui/SeoReport');

const SITE = 'testcandles';
const BOARD = 'https://publish.lefthanddev.com';
const MASTER = 'r'.repeat(48);
const MONTH = '2026-11';
const db = () => d1(sqlite);
const ready = ADD_ON_READY as Record<string, boolean>;

/** A stored month (lib/seo-tracking.ts SeoMonth), as the job's payload v1 reads. */
const month = (extra: Record<string, unknown> = {}) =>
  seo.readSeoPush(
    {
      v: 1,
      month: MONTH,
      checkedAt: '2026-12-01T04:00:00Z',
      domain: 'testcandles.lefthanddev.com',
      competitor: 'rivalcandles.example',
      device: 'mobile',
      depth: 40,
      phrases: [
        { q: 'soy candles chico', pos: 2, chg: 3, comp: 7 },
        { q: 'hand poured candles', pos: 11, chg: -1, comp: 4 },
        { q: 'candle gift sets', pos: null, chg: null, comp: null },
      ],
      audit: {
        pages: 14,
        findings: [
          { type: 'redirect-chain', page: '/old', count: 1 },
          { type: 'broken-internal-link', page: '/menu', count: 2 },
          { type: 'broken-internal-link', page: '/about', count: 1 },
          { type: 'deep-page', page: '/a/b/c', count: 1 },
          { type: 'something-new', page: '/x', count: 1 },
        ],
      },
      totals: { phrases: 3, top3: 1, top10: 1, notFound: 1, improved: 1, declined: 1, competitorAhead: 1, auditFindings: 6 },
      ...extra,
    },
    new Date('2026-12-02T00:00:00Z')
  )!;
const store = (m = month()) => sqlite.prepare("INSERT INTO seo_results (site_key, month, results_json) VALUES (?, ?, ?)").run(SITE, m.month, JSON.stringify(m));
const tick = () => sqlite.prepare("INSERT INTO marketing_clients (site_key, enabled, report_email, notes, seo) VALUES (?, 1, 'owner@candles.example', '', 1) ON CONFLICT(site_key) DO UPDATE SET seo = 1").run(SITE);

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  vi.stubEnv('PUBLISH_REPORT_SECRET', MASTER);
  flags.addons = [];
  ready.seo = false;
  ssr.resetSeoReportMemo();
});
afterEach(() => {
  ready.seo = false;
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  setSiteKey(undefined);
});

describe('the month in words', () => {
  it('places, changes and the competitor, phone searches only', () => {
    const v = view.seoView(month());
    expect(v.title).toBe('Where you show up on Google');
    expect(v.summary).toBe('On Google phone searches, 1 of your phrases is in the top 3 and 1 in the top 10 (of 3 phrases checked). 1 moved up and 1 down since last month. rivalcandles.example is ahead of you on 1 phrase.');
    expect(v.rows).toEqual([
      { phrase: 'soy candles chico', place: '2nd', change: 'Up 3', competitor: '7th' },
      { phrase: 'hand poured candles', place: '11th', change: 'Down 1', competitor: '4th' },
      { phrase: 'candle gift sets', place: 'Not in the top 40', change: '', competitor: 'Not in the top 40' },
    ]);
    const solo = view.seoView(month({ competitor: null }));
    expect(solo.competitor).toBeNull();
    expect(solo.rows[0].competitor).toBe('');
    expect(solo.summary).not.toContain('ahead');
    expect(view.seoView(month({ phrases: [], totals: { phrases: 0, top3: 0, top10: 0, notFound: 0, improved: 0, declined: 0, competitorAhead: 0, auditFindings: 0 } })).summary).toBe('No search phrases were checked this month. Add them in Get started.');
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 40, 101, 111].map(view.ordinal)).toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd', '40th', '101st', '111th']);
  });

  it('the site check: critical first, one line per kind with a few pages; the rest only counted; an incomplete check said so', () => {
    const v = view.seoView(month());
    expect(v.audit).toEqual(['Links to your own pages that don’t work: 3, on /menu, /about', 'Links that redirect more than once: 1, on /old', '2 smaller notes for your web person, if you have one.']);
    expect(v.pages).toBe(14);
    expect(v.incomplete).toBeNull();
    const many = view.seoView(month({ audit: { pages: 9, findings: ['/', '/a', '/b', '/c', '/d'].map((page) => ({ type: 'broken-page', page, count: 1 })) } }));
    expect(many.audit).toEqual(['Pages that don’t load: 5, on Home, /a, /b and 2 more pages']);
    const stopped = view.seoView(month({ audit: { pages: 3, findings: [{ type: 'crawl-page-limit', count: 1 }, { type: 'blocked-page', page: '/x', count: 2 }] } }));
    expect(stopped.incomplete).toBe('This month’s check didn’t read every page: it reached its page limit; some pages turned it away. Next month’s may find more.');
    expect(stopped.audit).toEqual([]);
    expect(view.seoView(month({ audit: null })).audit).toEqual([]);
    for (const t of Object.keys(view.AUDIT_WORDS)) expect(['critical', 'warning'], t).toContain(seo.AUDIT_ISSUE_TYPES[t]);
  });
});

describe('Admin → Report asks publiSH for its month', () => {
  const SITE_URL = `https://${SITE}.lefthanddev.com`;
  /** The site's fetch to publiSH, answered by publiSH's own route. */
  const board = async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (!url.startsWith(`${BOARD}/api/publish/seo-report?`)) return new Response('unexpected', { status: 599 });
    const before = site().key;
    setSiteKey('showcase');
    try {
      return await seoRoute.GET(new Request(url, init));
    } finally {
      setSiteKey(before);
    }
  };
  const ask = async (headers: Record<string, string>, query = `site=${SITE}&month=${MONTH}`) => {
    setSiteKey('showcase');
    return seoRoute.GET(new Request(`${BOARD}/api/publish/seo-report?${query}`, { headers }));
  };
  const key = async () => ssr.siteSeoReportKey(await siteReportKey(MASTER, SITE));
  beforeEach(async () => {
    vi.stubEnv('REPORT_KEY', await siteReportKey(MASTER, SITE));
    vi.stubGlobal('fetch', vi.fn(board));
  });

  it('gets a ticked site’s month, signed; null when none came in', async () => {
    tick();
    expect(await ssr.fetchSeoMonth({ reportKey: await siteReportKey(MASTER, SITE), siteKey: SITE, month: MONTH })).toBeNull();
    store();
    // Kept a minute: the same answer, and publiSH isn't asked again.
    const asked = vi.mocked(fetch).mock.calls.length;
    expect(await ssr.fetchSeoMonth({ reportKey: await siteReportKey(MASTER, SITE), siteKey: SITE, month: MONTH })).toBeNull();
    expect(vi.mocked(fetch).mock.calls.length).toBe(asked);
    const later = Date.now() + ssr.SEO_REPORT_MEMO_MS + 1;
    const got = await ssr.fetchSeoMonth({ reportKey: await siteReportKey(MASTER, SITE), siteKey: SITE, month: MONTH }, fetch, later);
    expect(got).toEqual(month());
    expect(vi.mocked(fetch).mock.calls.length).toBe(asked + 1);
    expect(await ssr.fetchSeoMonth({ reportKey: null, siteKey: SITE, month: MONTH })).toBeNull();
    expect(SITE_URL).toContain(SITE);
  });

  it('publiSH answers only that site’s own SEO report key, for a ticked site, once per request', async () => {
    store();
    const signed = async (k?: string) => ssr.signSeoReportRequest(k ?? (await key()), SITE, MONTH);
    expect((await ask(await signed())).status).toBe(401);
    tick();
    const once = await signed();
    const res = await ask(once);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(res.headers.get('x-publish-sig')).toBe(await ssr.signSeoReportAnswer(await key(), once['x-publish-nonce'], body));
    expect(JSON.parse(body).seo).toEqual(month());
    expect((await ask(once)).status).toBe(409);
    // The report key itself, a flags signature, another site's key: refused.
    expect((await ask(await signed(await siteReportKey(MASTER, SITE)))).status).toBe(401);
    expect((await ask(await signFlagsRequest(await siteReportKey(MASTER, SITE), SITE))).status).toBe(401);
    expect((await ask(await signed(await ssr.siteSeoReportKey(await siteReportKey(MASTER, 'testdiner'))))).status).toBe(401);
    // Signed for one month, asking for another.
    expect((await ask(await signed(), `site=${SITE}&month=2026-10`)).status).toBe(401);
    expect((await ask(await signed(), `site=${SITE}&month=2026-13`)).status).toBe(400);
    expect((await ask(await signed(), `site=${SITE}&month=${MONTH}&x=1`)).status).toBe(400);
    expect((await ask({})).status).toBe(401);
    expect((await ask(await ssr.signSeoReportRequest(await key(), SITE, MONTH, Math.floor(Date.now() / 1000) - 120))).status).toBe(401);
    vi.stubEnv('PUBLISH_REPORT_SECRET', '');
    expect((await ask(await signed())).status).toBe(404);
    vi.stubEnv('PUBLISH_REPORT_SECRET', MASTER);
    setSiteKey(SITE);
    expect((await seoRoute.GET(new Request(`${BOARD}/api/publish/seo-report?site=${SITE}&month=${MONTH}`, { headers: await signed() }))).status).toBe(404);
  });

  it('the site trusts only a signed answer for the month it asked', async () => {
    tick();
    store();
    vi.stubGlobal('fetch', vi.fn(async (i: string | URL | Request, init?: RequestInit) => {
      const r = await board(i, init);
      return new Response(await r.text(), { status: r.status, headers: { 'x-publish-sig': '0'.repeat(64) } });
    }));
    expect(await ssr.fetchSeoMonth({ reportKey: await siteReportKey(MASTER, SITE), siteKey: SITE, month: MONTH })).toBeNull();
    store(month({ month: '2026-10', checkedAt: '2026-11-01T04:00:00Z' }));
    vi.stubGlobal('fetch', vi.fn(async (i: string | URL | Request, init?: RequestInit) => board(String(i).replace(`month=${MONTH}`, 'month=2026-10'), init)));
    expect(await ssr.fetchSeoMonth({ reportKey: await siteReportKey(MASTER, SITE), siteKey: SITE, month: MONTH })).toBeNull();
  });

  it('pins the signed format, answers only the month asked, and the site takes only that month', async () => {
    const { createHmac } = await import('node:crypto');
    tick();
    store(month({ month: '2026-10', checkedAt: '2026-11-01T04:00:00Z' }));
    const k = await key();
    expect(k).toBe(createHmac('sha256', await siteReportKey(MASTER, SITE)).update('seo-report').digest('hex'));
    // Signed by hand from the agreed words: label, GET, path, site, month, time, nonce.
    const ts = String(Math.floor(Date.now() / 1000));
    const nonce = 'e'.repeat(32);
    const sig = createHmac('sha256', k).update(['publiSH seo-report request', 'GET', '/api/publish/seo-report', SITE, MONTH, ts, nonce].join('\n')).digest('hex');
    const res = await ask({ 'x-publish-ts': ts, 'x-publish-nonce': nonce, 'x-publish-sig': sig });
    expect(res.status).toBe(200);
    const body = await res.text();
    // Only October is stored: November's answer is none, never the month next to it.
    expect(JSON.parse(body)).toEqual({ seo: null });
    expect(res.headers.get('x-publish-sig')).toBe(createHmac('sha256', k).update(['publiSH seo-report answer', nonce, body].join('\n')).digest('hex'));
    // A properly signed answer carrying another month than the one asked: not taken.
    const other = JSON.stringify({ seo: month({ month: '2026-10', checkedAt: '2026-11-01T04:00:00Z' }) });
    const signedOther = vi.fn(async (_u: string, init?: RequestInit) => new Response(other, { headers: { 'x-publish-sig': await ssr.signSeoReportAnswer(k, new Headers(init?.headers).get('x-publish-nonce') ?? '', other) } })) as unknown as typeof fetch;
    expect(await ssr.fetchSeoMonth({ reportKey: await siteReportKey(MASTER, SITE), siteKey: SITE, month: MONTH }, signedOther)).toBeNull();
    expect(await ssr.fetchSeoMonth({ reportKey: await siteReportKey(MASTER, SITE), siteKey: SITE, month: '2026-10' }, signedOther)).toEqual(month({ month: '2026-10', checkedAt: '2026-11-01T04:00:00Z' }));
  });

  it('checks the signature before reading anything, so a forged request costs nothing and tells nothing', async () => {
    store();
    const forged = () => ssr.signSeoReportRequest('0'.repeat(64), SITE, MONTH);
    const prepare = vi.spyOn(sqlite, 'prepare');
    // Unticked and ticked alike: the same answer, and the database isn't read.
    const a = await ask(await forged());
    tick();
    prepare.mockClear();
    const b = await ask(await forged());
    expect([a.status, b.status]).toEqual([401, 401]);
    expect(await a.json()).toEqual(await b.json());
    expect(prepare).not.toHaveBeenCalled();
    prepare.mockRestore();
  });

  it('answers a site at most 30 times an hour, once its signature checks out', async () => {
    tick();
    for (let i = 0; i < 30; i++) expect((await ask(await ssr.signSeoReportRequest(await key(), SITE, MONTH))).status, `ask ${i + 1}`).toBe(200);
    expect((await ask(await ssr.signSeoReportRequest(await key(), SITE, MONTH))).status).toBe(429);
  });

  it('reads publiSH’s answer with a cap', async () => {
    const k = await key();
    const huge = JSON.stringify({ seo: null, pad: 'x'.repeat(ssr.SEO_REPORT_ANSWER_MAX) });
    const big = vi.fn(async (_u: string, init?: RequestInit) => new Response(huge, { headers: { 'x-publish-sig': await ssr.signSeoReportAnswer(k, new Headers(init?.headers).get('x-publish-nonce') ?? '', huge) } })) as unknown as typeof fetch;
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await ssr.fetchSeoMonth({ reportKey: await siteReportKey(MASTER, SITE), siteKey: SITE, month: MONTH }, big)).toBeNull();
    expect(JSON.stringify(errors.mock.calls)).toContain('too large');
    errors.mockRestore();
  });

  it('is a GET past publiSH’s showcase gate', () => {
    expect(showcaseGate(new Request(`${BOARD}/api/publish/seo-report?site=${SITE}&month=${MONTH}`))).toBeNull();
  });

  it('the page shows it only with the add-on on, and says when the month isn’t in yet', async () => {
    tick();
    setSiteKey(SITE);
    const page = async () => renderToStaticMarkup((await ReportPage({ searchParams: Promise.resolve({ month: MONTH }) })) as React.ReactElement);
    expect(await page()).not.toContain('Where you show up on Google');
    // Ticked on the board, but not for sale yet: still nothing, and publiSH isn't asked.
    flags.addons = ['seo'];
    expect(await page()).not.toContain('Where you show up on Google');
    // (The page asks publiSH for its Search Console numbers too, lib/signed-search-report.ts: that isn't SEO tracking.)
    expect(vi.mocked(fetch).mock.calls.filter(([u]) => String(u).includes('/api/publish/seo-report'))).toHaveLength(0);
    ready.seo = true;
    flags.addons = ['seo'];
    expect(await page()).toContain('The November 2026 rankings aren’t in yet');
    store();
    ssr.resetSeoReportMemo();
    const html = await page();
    expect(html).toContain('Where you show up on Google');
    expect(html).toContain('soy candles chico');
    expect(html).toContain('You: 2nd · Up 3 since last month · rivalcandles.example: 7th');
    expect(html).toContain('Links to your own pages that don’t work: 3, on /menu, /about');
    expect(html).toContain('Site check (14 pages)');
  });
});

describe('the monthly email', () => {
  const report = { month: MONTH, visits: { total: 3, pages: [], sites: [], campaigns: [] }, newContacts: 0, signups: 0, orders: { count: 0, revenue: 0 }, bookings: { count: 0, seats: 0 }, reviews: { count: 0, average: null, asked: 0 } };
  const email = (seoMonth?: ReturnType<typeof month> | null) => monthlyReportEmail({ siteName: 'Test Candle Co', report, todo: null, todoUrl: 'https://x.example/admin/report', seo: seoMonth });

  it('carries the month for a client with the add-on, says when it isn’t in yet, and nothing for anyone else', () => {
    const e = email(month({ phrases: [{ q: '<b>candles</b>', pos: 1, chg: 0, comp: 2 }], totals: { phrases: 1, top3: 1, top10: 1, notFound: 0, improved: 0, declined: 0, competitorAhead: 0, auditFindings: 0 }, audit: { pages: 2, findings: [{ type: 'crawl-time-limit', count: 1 }] } }));
    expect(e.html).toContain('Where you show up on Google');
    expect(e.html).toContain('&lt;b&gt;candles&lt;/b&gt;');
    expect(e.html).not.toContain('<b>candles</b>');
    expect(e.text).toContain('- <b>candles</b>: 1st (same); rivalcandles.example: 2nd');
    expect(e.text).toContain('This month’s check didn’t read every page: it ran out of time.');
    // Page paths set apart as code in the email, so mail apps don't make them links; Home stays a word.
    const paths = email(month());
    expect(paths.html).toContain('<code style="font-family:Menlo,Consolas,monospace;font-size:13px;">/menu</code>, <code style="font-family:Menlo,Consolas,monospace;font-size:13px;">/about</code>');
    expect(paths.text).toContain('Links to your own pages that don’t work: 3, on /menu, /about');
    expect(email(month({ audit: { pages: 1, findings: [{ type: 'broken-page', page: '/', count: 1 }] } })).html).toContain('on Home</li>');
    expect(email(null).text).toContain('Your Google rankings for November 2026 aren’t in yet: they’ll be on your Admin → Report in a few days.');
    for (const none of [email(), email(undefined)]) expect(none.text).not.toContain('Google');
  });

  it('is sent on the 1st with the stored month, only while the add-on is for sale and on for the client', async () => {
    const sent: { text: string }[] = [];
    const env = { EMAIL: { send: async (m: { text: string }) => void sent.push(m) }, PUBLISH_REPORT_SECRET: MASTER };
    vi.stubEnv('REPORT_KEY', await siteReportKey(MASTER, SITE));
    sqlite.exec(`INSERT OR REPLACE INTO hosted_sites (site_key, client, editor_email, status) VALUES ('${SITE}', 'Test Candle Co', 'owner@candles.example', 'customer')`);
    tick();
    store();
    const siteFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      setSiteKey(SITE);
      try {
        return await reportRoute.GET(new Request(String(input), init));
      } finally {
        setSiteKey('showcase');
      }
    }) as typeof fetch;
    setSiteKey('showcase');
    const day1 = new Date('2026-12-01T17:00:00Z');
    expect(await sendMonthlyReports(db(), env, day1, siteFetch)).toMatchObject({ sent: 1 });
    const mine = () => sent.find((m) => m.text.includes('Test Candle Co'))!;
    expect(mine()).toBeDefined();
    expect(mine().text).not.toContain('Where you show up on Google');
    ready.seo = true;
    sent.length = 0;
    sqlite.exec('DELETE FROM marketing_reports');
    await sendMonthlyReports(db(), env, day1, siteFetch);
    expect(mine().text).toContain('Where you show up on Google');
    expect(mine().text).toContain('- soy candles chico: 2nd (up 3); rivalcandles.example: 7th');
    // Unticked: no section, even for sale.
    sqlite.exec(`UPDATE marketing_clients SET seo = 0 WHERE site_key = '${SITE}'`);
    sent.length = 0;
    sqlite.exec('DELETE FROM marketing_reports');
    await sendMonthlyReports(db(), env, day1, siteFetch);
    expect(mine().text).not.toContain('Where you show up on Google');
  });

  it('the component says nothing it shouldn’t: no visitor data, no raw codes', () => {
    const html = renderToStaticMarkup(<SeoReport month={month()} monthLabel="November 2026" />);
    expect(html).not.toMatch(/broken-internal-link|redirect-chain|something-new|deep-page/);
  });
});
