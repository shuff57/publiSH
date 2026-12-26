// Marketing plan, Phase 0, part 3: the monthly report and the owner board's Marketing tab. A client site answers
// a SIGNED /api/publish/report?month= with aggregate numbers only (per-site key from a master of its own, nonce +
// time window, constant-time compare, signed answer); publiSH emails it on the 1st to every Live client with their
// to-do list (the operator's note is gone since the 2026-12-10 direction change: __tests__/client-marketing-todo).
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reportLines } from '@/lib/email/templates/monthly-report';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import { TEST_LEDGER_SQL } from './helpers/test-sites';

let sqlite: DatabaseSync;
let cookieHeader = '';
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => null }));
vi.mock('next/headers', () => ({ headers: async () => new Headers(cookieHeader ? { cookie: cookieHeader } : {}) }));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));

const sr = await import('@/lib/signed-report');
const mr = await import('@/lib/monthly-report');
const mk = await import('@/lib/marketing');
const { fetchSiteReport } = await import('@/lib/report-client');
const { sendMonthlyReports } = await import('@/lib/monthly-report-send');
const { recordSource, recordView } = await import('@/lib/page-views');
const owner = await import('@/lib/publish-owner');
const { setSiteKey, site } = await import('@/lib/site');
const reportRoute = await import('@/app/api/publish/report/route');
const marketingRoute = await import('@/app/api/publish/owner/marketing/route');
const { default: MarketingBoard } = await import('@/components/owner/MarketingBoard');
const { default: MarketingPage } = await import('@/app/(admin)/admin/marketing/page');
const script = await import('../scripts/report-key');

const MASTER = 'm'.repeat(48);
const SESSION = 's'.repeat(48);
const MONTH = '2026-11';
const db = () => d1(sqlite);
const rows = (sql: string) => sqlite.prepare(sql).all();

beforeEach(async () => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  sqlite.exec(TEST_LEDGER_SQL);
  setSiteKey('4u3d');
  vi.stubEnv('REPORT_KEY', await sr.siteReportKey(MASTER, '4u3d'));
  vi.stubEnv('PUBLISH_REPORT_SECRET', '');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  setSiteKey(undefined);
  cookieHeader = '';
});

const ask = async (headers: Record<string, string>, query = `month=${MONTH}`) => reportRoute.GET(new Request(`https://4u3d.example/api/publish/report?${query}`, { headers }));
const signed = async (month = MONTH, key?: string, nowSec?: number) => sr.signReportRequest(key ?? (await sr.siteReportKey(MASTER, '4u3d')), '4u3d', month, nowSec);

/** A month of activity, with names, emails and words that must never leave the site. */
function seedMonth() {
  sqlite.exec(`
    INSERT INTO customers (email, name) VALUES ('secret.buyer@example.com', 'Secret Buyer'), ('older@example.com', 'Older Person');
    INSERT INTO orders (customer_id, status, total_amount, created_at) VALUES (1, 'delivered', 40, '2026-11-05 10:00:00'), (1, 'shipped', 25.5, '2026-11-20 10:00:00'), (1, 'pending_payment', 99, '2026-11-21 10:00:00'), (2, 'delivered', 10, '2026-10-02 10:00:00');
    INSERT INTO contact_messages (name, email, message, created_at) VALUES ('Private Writer', 'writer@example.com', 'my private message', '2026-11-09 12:00:00'), ('Older Person', 'older@example.com', 'hi again', '2026-11-10 12:00:00');
    INSERT INTO guest_book (order_id, customer_id, rating, comment, display_name, created_at) VALUES (1, 1, 5, 'lovely secret words', 'S.', '2026-11-25 09:00:00'), (2, 1, 4, '', 'S.', '2026-11-26 09:00:00');
    INSERT INTO email_log (kind, to_email, success, created_at) VALUES ('review_request', 'secret.buyer@example.com', 1, '2026-11-12 09:00:00');
  `);
}

describe('the report a site builds', () => {
  it('counts the month only, with aggregate numbers and no people', async () => {
    seedMonth();
    await recordView(db(), '/', new Date('2026-11-03T10:00:00Z'));
    await recordView(db(), '/', new Date('2026-11-04T10:00:00Z'));
    await recordView(db(), '/menus', new Date('2026-11-04T10:00:00Z'));
    await recordView(db(), '/', new Date('2026-12-01T10:00:00Z'));
    await recordSource(db(), { referrer: 'instagram.com', source: '', medium: '', campaign: '' }, new Date('2026-11-04T10:00:00Z'));
    const r = await mr.buildReport(db(), MONTH);
    expect(r).toEqual({
      month: MONTH,
      visits: { total: 3, pages: [{ path: '/', views: 2 }, { path: '/menus', views: 1 }], sites: [{ name: 'instagram.com', visits: 1 }], campaigns: [] },
      // secret.buyer and writer are new this month; older@ was first seen in October.
      newContacts: 2,
      signups: 0,
      orders: { count: 2, revenue: 65.5 },
      bookings: { count: 0, seats: 0 },
      reviews: { count: 2, average: 4.5, asked: 1 },
    });
  });

  it('knows its months', () => {
    expect(mr.monthSpan('2027-02')).toEqual({ from: '2027-02-01', to: '2027-02-28', next: '2027-03-01' });
    expect(mr.monthSpan('2026-12').next).toBe('2027-01-01');
    expect(mr.previousMonth(new Date('2027-01-01T03:00:00Z'))).toBe('2026-12');
    expect(mr.localDay(new Date('2027-01-01T03:00:00Z'), 'America/Los_Angeles')).toEqual({ month: '2026-12', day: 31, previous: '2026-11' });
    expect(mr.localDay(new Date('2027-01-01T12:00:00Z'), 'America/Los_Angeles')).toEqual({ month: '2027-01', day: 1, previous: '2026-12' });
    expect(() => mr.monthSpan('2027-13')).toThrow();
  });
});

describe('GET /api/publish/report answers only a request signed with this site’s own key', () => {
  it('refuses the existing key on a scoped shop and accepts only its separate staging key', async () => {
    vi.stubEnv('PUBLISH_LOGIN_SITES', '{}');
    expect((await ask(await signed())).status).toBe(404);
    const key = await sr.siteReportKey('test-master-'.repeat(4), '4u3d');
    vi.stubEnv('PUBLISH_STAGING_REPORT_KEY', key);
    expect((await ask(await signed())).status).toBe(401);
    expect((await ask(await signed(MONTH, key))).status).toBe(200);
  });
  it('a signed request gets the numbers, signed back, and nothing about anyone', async () => {
    seedMonth();
    const h = await signed();
    const res = await ask(h);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = await res.text();
    expect(await sr.checkReportResponse(await sr.siteReportKey(MASTER, '4u3d'), h[sr.H.nonce], body, res.headers.get(sr.H.sig) ?? '')).toBe(true);
    for (const secret of ['@example.com', 'Secret Buyer', 'Private Writer', 'private message', 'lovely secret words']) expect(body).not.toContain(secret);
    expect(JSON.parse(body).orders).toEqual({ count: 2, revenue: 65.5 });
  });

  it('refuses no signature, a wrong key, an old time, a changed month, extra words and a second use', async () => {
    expect((await ask({})).status).toBe(401);
    expect((await ask(await signed(MONTH, 'k'.repeat(64)))).status).toBe(401);
    const stale = await signed(MONTH, undefined, Math.floor(Date.now() / 1000) - 120);
    expect(await (await ask(stale)).json()).toEqual({ error: 'stale' });
    // Signed for one month, asked for another.
    expect(await (await ask(await signed('2026-10'))).json()).toEqual({ error: 'bad_signature' });
    expect((await ask(await signed(), `month=${MONTH}&all=1`)).status).toBe(400);
    expect((await ask(await signed('2026-13'), 'month=2026-13')).status).toBe(400);
    const once = await signed();
    expect((await ask(once)).status).toBe(200);
    expect((await ask(once)).status).toBe(409);
  });

  it('refuses a month that hasn’t begun, and more than its hourly quota', async () => {
    expect((await ask(await signed('2099-01'), 'month=2099-01')).status).toBe(400);
    for (let i = 0; i < sr.PER_HOUR; i++) expect((await ask(await signed())).status).toBe(200);
    expect((await ask(await signed())).status).toBe(429);
    // Its own table: the preview password's quota is untouched.
    expect(rows('SELECT COUNT(*) AS n FROM signed_requests')).toEqual([{ n: 0 }]);
  });

  it('is off without its own key, with a master pasted in its place, and on publiSH’s own site', async () => {
    vi.stubEnv('REPORT_KEY', '');
    expect((await ask(await signed())).status).toBe(404);
    vi.stubEnv('REPORT_KEY', MASTER);
    vi.stubEnv('PUBLISH_REPORT_SECRET', MASTER);
    expect((await ask(await signed(MONTH, MASTER))).status).toBe(404);
    vi.stubEnv('REPORT_KEY', await sr.siteReportKey(MASTER, '4u3d'));
    setSiteKey('showcase');
    expect((await ask(await signed())).status).toBe(404);
  });

  it('a key made for one site opens no other', async () => {
    const other = await sr.siteReportKey(MASTER, 'testcandles');
    expect(other).not.toBe(await sr.siteReportKey(MASTER, '4u3d'));
    expect((await ask(await sr.signReportRequest(other, 'testcandles', MONTH))).status).toBe(401);
    // Even this site's own key, signing a request meant for another site's name, is refused.
    expect((await ask(await sr.signReportRequest(await sr.siteReportKey(MASTER, '4u3d'), 'testcandles', MONTH))).status).toBe(401);
  });
});

/** publiSH asking the site: a fetch that runs the site's own route, as that site. */
const siteFetch = (mangle?: (body: string) => string) =>
  (async (input: RequestInfo | URL, init?: RequestInit) => {
    const before = site().key;
    setSiteKey('4u3d');
    try {
      const res = await reportRoute.GET(new Request(String(input), init));
      const body = await res.text();
      return new Response(mangle ? mangle(body) : body, { status: res.status, headers: res.headers });
    } finally {
      setSiteKey(before === 'showcase' ? 'showcase' : before);
    }
  }) as typeof fetch;

describe('publiSH reads the report', () => {
  it('connects a scoped board and shop using their separate staging credentials', async () => {
    const master = 'test-master-'.repeat(4);
    vi.stubEnv('PUBLISH_LOGIN_SITES', '{}');
    vi.stubEnv('PUBLISH_STAGING_REPORT_KEY', await sr.siteReportKey(master, '4u3d'));
    const { reportMaster } = await import('@/lib/report-client');
    const scoped = reportMaster({ PUBLISH_LOGIN_SITES: '{}', PUBLISH_REPORT_SECRET: MASTER, PUBLISH_STAGING_REPORT_SECRET: master });
    expect((await fetchSiteReport('https://staging.example', '4u3d', MONTH, scoped, siteFetch())).ok).toBe(true);
    expect(await fetchSiteReport('https://staging.example', '4u3d', MONTH, MASTER, siteFetch())).toEqual({ ok: false, why: 'refused' });
  });
  it('accepts it only when the site signed this exact answer', async () => {
    seedMonth();
    const ok = await fetchSiteReport('https://4u3d.example', '4u3d', MONTH, MASTER, siteFetch());
    expect(ok.ok && ok.report.reviews.count).toBe(2);
    expect(await fetchSiteReport('https://4u3d.example', '4u3d', MONTH, MASTER, siteFetch((b) => b.replace('"count":2', '"count":200')))).toEqual({ ok: false, why: 'unsigned' });
    expect(await fetchSiteReport('https://4u3d.example', '4u3d', MONTH, 'x'.repeat(48), siteFetch())).toEqual({ ok: false, why: 'refused' });
    expect(await fetchSiteReport('https://4u3d.example', '4u3d', MONTH, null, siteFetch())).toEqual({ ok: false, why: 'no_secret' });
    const busy = (async () => new Response('{"error":"too_many"}', { status: 429 })) as unknown as typeof fetch;
    expect(await fetchSiteReport('https://4u3d.example', '4u3d', MONTH, MASTER, busy)).toEqual({ ok: false, why: 'busy' });
  });

  it('drops anything the answer carries beyond the numbers', () => {
    const base = { month: MONTH, visits: { total: 1, pages: [], sites: [], campaigns: [] }, newContacts: 0, signups: 0, orders: { count: 0, revenue: 0 }, bookings: { count: 0, seats: 0 }, reviews: { count: 0, average: null, asked: 0 } };
    expect(mr.readReport({ ...base, emails: ['a@example.com'] }, MONTH)).toEqual(base);
    expect(mr.readReport({ ...base, month: '2026-10' }, MONTH)).toBeNull();
    expect(mr.readReport({ ...base, orders: { count: -1, revenue: 0 } }, MONTH)).toBeNull();
  });
});

describe('the report lines', () => {
  const r = (total: number, sites: { name: string; visits: number }[]) => ({ month: MONTH, visits: { total, pages: [], sites, campaigns: [] }, newContacts: 0, signups: 0, orders: { count: 0, revenue: 0 }, bookings: { count: 0, seats: 0 }, reviews: { count: 0, average: null, asked: 0 } });
  const from = (rep: ReturnType<typeof r>) => reportLines(rep).find((l) => l.label === 'Where visitors came from')?.value;
  it('says where visitors came from only when there were visits', () => {
    expect(from(r(0, []))).toBe('None yet');
    expect(from(r(5, []))).toBe('Typed in or bookmarked');
    expect(from(r(5, [{ name: 'instagram.com', visits: 2 }]))).toBe('instagram.com (2)');
  });
});

describe('the email on the 1st', () => {
  const mail = () => {
    const sent: { to: string; from: { email: string }; subject: string; text: string; html: string }[] = [];
    return { sent, env: { EMAIL: { send: async (m: (typeof sent)[number]) => void sent.push(m) }, PUBLISH_REPORT_SECRET: MASTER } };
  };
  const onPublish = async () => {
    setSiteKey('showcase');
    sqlite.exec(`UPDATE hosted_sites SET client = 'Corner Studio', editor_email = 'owner@corner.example', status = 'customer'
      WHERE site_key IN ('3d4u', '4u3d')`);
  };

  it('never contacts a site or sends a client email on a scoped test board', async () => {
    await onPublish();
    const { sent, env } = mail();
    const fetcher = vi.fn(async () => new Response(null, { status: 500 }));
    const result = await sendMonthlyReports(db(), { ...env, PUBLISH_LOGIN_SITES: '{}' }, new Date('2026-12-01T17:00:00Z'), fetcher);
    expect(result).toEqual({ sent: 0, failed: 0, reason: 'test scope' });
    expect(fetcher).not.toHaveBeenCalled();
    expect(sent).toEqual([]);
  });

  it('goes once to each Live client, with the numbers and this month’s list', async () => {
    seedMonth();
    await onPublish();
    const { sent, env } = mail();
    // 05:00 UTC on Dec 1 is still Nov 30 in California, the owner's clock: not yet.
    expect(await sendMonthlyReports(db(), env, new Date('2026-12-01T05:00:00Z'), siteFetch())).toMatchObject({ reason: 'not the start of a month' });
    const day1 = new Date('2026-12-01T17:00:00Z');
    expect(await sendMonthlyReports(db(), env, day1, siteFetch())).toEqual({ sent: 1, failed: 0 });
    expect(sent[0].to).toBe('owner@corner.example');
    expect(sent[0].subject).toBe('Corner Studio: your November 2026 report');
    expect(sent[0].text).toContain('This month\n- Reply to new reviews on your site\n- Nothing to fix in Checks');
    expect(sent[0].text).toContain('Open your to-do list: https://4u3d.lefthanddev.com/admin/report');
    expect(sent[0].text).toContain('Orders: 2, $65.50');
    expect(sent[0].text).not.toContain('@example.com');
    // Once: the next run, the same day or the next, sends nothing.
    expect(await sendMonthlyReports(db(), env, day1, siteFetch())).toEqual({ sent: 0, failed: 0 });
    expect(await sendMonthlyReports(db(), env, new Date('2026-12-02T17:00:00Z'), siteFetch())).toEqual({ sent: 0, failed: 0 });
    expect((await mk.reportRecord(db(), '4u3d', MONTH)).sentAt).not.toBeNull();
  });

  it('a site that can’t be asked is recorded and tried again the next day', async () => {
    await onPublish();
    const { sent, env } = mail();
    const broken = (async () => new Response('nope', { status: 500 })) as unknown as typeof fetch;
    expect(await sendMonthlyReports(db(), env, new Date('2026-12-01T17:00:00Z'), broken)).toEqual({ sent: 0, failed: 1 });
    expect((await mk.reportRecord(db(), '4u3d', MONTH)).error).toMatch(/refused/);
    expect(await sendMonthlyReports(db(), env, new Date('2026-12-02T17:00:00Z'), siteFetch())).toEqual({ sent: 1, failed: 0 });
    expect(sent).toHaveLength(1);
  });

  it('only on the first days of a month, only with the secret, only with the report on, only on publiSH', async () => {
    await onPublish();
    const { sent, env } = mail();
    expect(await sendMonthlyReports(db(), env, new Date('2026-12-05T05:00:00Z'), siteFetch())).toMatchObject({ reason: 'not the start of a month' });
    expect(await sendMonthlyReports(db(), { ...env, PUBLISH_REPORT_SECRET: '' }, new Date('2026-12-01T17:00:00Z'), siteFetch())).toMatchObject({ reason: 'PUBLISH_REPORT_SECRET not set' });
    await mk.saveClient(db(), '4u3d', { enabled: false });
    expect(await sendMonthlyReports(db(), env, new Date('2026-12-01T17:00:00Z'), siteFetch())).toEqual({ sent: 0, failed: 0 });
    setSiteKey('4u3d');
    expect(await sendMonthlyReports(db(), env, new Date('2026-12-01T17:00:00Z'), siteFetch())).toMatchObject({ reason: 'not publiSH' });
    expect(sent).toEqual([]);
  });
});

describe('the Marketing tab', () => {
  const ORIGIN = 'https://publish.lefthanddev.com';
  const post = (body: Record<string, string | string[]>) => {
    const form = new URLSearchParams();
    for (const [k, v] of Object.entries(body)) for (const x of [v].flat()) form.append(k, x);
    return marketingRoute.POST(new Request(`${ORIGIN}/api/publish/owner/marketing`, { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/x-www-form-urlencoded', cookie: cookieHeader }, body: form }));
  };
  beforeEach(async () => {
    setSiteKey('showcase');
    vi.stubEnv('PUBLISH_OWNER_SESSION_SECRET', SESSION);
    cookieHeader = (await owner.ownerSessionCookie({ email: 'owner@example.com', name: 'Owner' }, SESSION)).split(';')[0];
  });

  it('does not fetch live reports for sites outside the test scope', async () => {
    vi.stubEnv('PUBLISH_REPORT_SECRET', MASTER);
    vi.stubEnv('PUBLISH_LOGIN_SITES', '{}');
    const fetcher = vi.fn(async () => new Response(null, { status: 500 }));
    vi.stubGlobal('fetch', fetcher);
    const html = renderToStaticMarkup(await MarketingPage({ searchParams: Promise.resolve({}) }) as ReactElement);
    expect(html).toContain('Only configured test sites');
    expect(html).not.toContain('href="https://4u3d.lefthanddev.com"');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('saves the report switch, the add-ons and the report email; the owner never ticks a client’s list', async () => {
    expect((await post({ site: '4u3d', action: 'report', report: 'off' })).headers.get('location')).toContain('did=report');
    expect((await mk.listMarketing(db())).get('4u3d')?.enabled).toBe(false);
    await post({ site: '4u3d', action: 'report', report: 'on' });
    expect((await mk.listMarketing(db())).get('4u3d')?.enabled).toBe(true);
    // Owner 2026-12-11: neither haSHtag nor the own mail server is for sale yet (ADD_ON_READY), so a posted tick is
    // ignored and what is saved is left alone.
    await post({ site: '4u3d', action: 'addons', hashtag: 'on', own_mail: 'on' });
    expect((await mk.listMarketing(db())).get('4u3d')).toMatchObject({ hashtag: false, ownMail: false, enabled: true });
    await mk.saveClient(db(), '4u3d', { hashtag: true, ownMail: true });
    await post({ site: '4u3d', action: 'addons' });
    expect((await mk.listMarketing(db())).get('4u3d')).toMatchObject({ hashtag: true, ownMail: true });
    await mk.saveClient(db(), '4u3d', { hashtag: false, ownMail: false });
    expect((await post({ site: '4u3d', action: 'client', email: 'not an email', notes: '' })).headers.get('location')).toContain('error=email');
    await post({ site: '4u3d', action: 'client', email: 'Robin <Robin@Corner.example>', notes: 'Photos from Robin.' });
    expect((await mk.listMarketing(db())).get('4u3d')).toMatchObject({ reportEmail: 'robin@corner.example', notes: 'Photos from Robin.' });
    // The old operator actions are gone.
    for (const action of ['tasks', 'note', 'enable', 'disable']) expect((await post({ site: '4u3d', action, task: 'gbp1' })).headers.get('location')).toContain('error=failed');
    expect(rows('SELECT * FROM marketing_tasks')).toEqual([]);
  });

  it('only for the signed-in owner, from this site, for a site on the board', async () => {
    cookieHeader = '';
    expect((await post({ site: '4u3d', action: 'report', report: 'off' })).headers.get('location')).toContain('error=signed_out');
    expect((await post({ action: 'rate', amount: '40' })).headers.get('location')).toContain('error=signed_out');
    cookieHeader = (await owner.ownerSessionCookie({ email: 'owner@example.com', name: 'Owner' }, SESSION)).split(';')[0];
    expect((await marketingRoute.POST(new Request(`${ORIGIN}/api/publish/owner/marketing`, { method: 'POST', headers: { origin: 'https://evil.example', cookie: cookieHeader }, body: 'site=4u3d&action=report&report=off' }))).status).toBe(403);
    expect((await post({ site: 'nope', action: 'report', report: 'off' })).headers.get('location')).toContain('error=failed');
    expect((await post({ site: 'nope', action: 'minutes', day: '2026-12-10', kind: 'setup', minutes: '30' })).headers.get('location')).toContain('error=failed');
    expect((await mk.listMarketing(db())).size).toBe(0);
    expect(rows('SELECT * FROM marketing_minutes')).toEqual([]);
    setSiteKey('4u3d');
    expect((await post({ action: 'rate', amount: '40' })).status).toBe(404);
  });

  it('shows each Live client’s progress read-only, last month’s numbers or why they are missing, and the minutes log', () => {
    const base = { url: 'https://corner.example', reportEmail: '', editorEmail: 'owner@corner.example', notes: '', hashtag: false, newsletters: false, ownMail: false, seo: false, seoCompetitor: '', seoLatest: null, mailCap: null, sentAt: null, error: null, reportOn: true };
    const report = { month: '2026-11', visits: { total: 3, pages: [], sites: [], campaigns: [] }, newContacts: 0, signups: 0, orders: { count: 0, revenue: 0 }, bookings: { count: 0, seats: 0 }, reviews: { count: 0, average: null, asked: 0 } };
    const html = renderToStaticMarkup(
      <MarketingBoard
        owner={{ email: 'owner@example.com', name: 'Owner' } as never}
        lastMonth="2026-11"
        today="2026-12-10"
        rateCents={3500}
        reportsOff
        cards={[
          { ...base, key: '4u3d', name: 'Corner Studio', stage: 'live', live: true, report: { ok: true, report: { ...report, todo: { month: '2026-12', reportOff: false, items: [{ id: 'reviews', done: true, count: 0 }, { id: 'checks', done: false, count: 2 }, { id: 'gposts', done: false, count: 3 }] } } }, minutes: [{ id: 1, key: '4u3d', day: '2026-12-03', part: 'site', minutes: 90, note: 'First call' }, { id: 3, key: '4u3d', day: '2026-12-03', part: 'google', minutes: 20, note: '' }, { id: 2, key: '4u3d', day: '2026-12-08', part: 'help', minutes: 20, note: '' }] },
          { ...base, key: 'testdiner', name: 'Another client', stage: 'live', live: true, report: { ok: false, why: 'The site did not answer.' }, minutes: [] },
          { ...base, key: 'testcandles', name: 'A preview', stage: 'preview', live: false, report: null, minutes: [] },
        ]}
      />
    );
    expect(html).toContain('1 of 3 done this month');
    expect(html).toContain('(3 of 4 weeks)');
    expect(html).toContain('(2 to fix)');
    expect(html).not.toMatch(/type="checkbox" name="(item|tick|task)"/);
    expect(html).toContain('The site did not answer.');
    expect(html).toContain('Goes to owner@corner.example on the 1st');
    // Per part: logged next to what its flat price pays for at $35/h; Site over, Google under, help not charged.
    expect(html).toContain('<strong>Site setup</strong> · 1 h 30 min logged · its $45 pays for 1 h 17 min');
    expect(html).toContain('over by 13 min');
    expect(html).toContain('<strong>Google profile help</strong> · 20 min logged · its $15 pays for 26 min');
    expect(html.match(/over by/g)).toHaveLength(1);
    expect(html).toContain('<strong>General help</strong> · 20 min logged');
    expect(html).toContain('not charged');
    expect(html).not.toContain('Setup fee');
    // Owner 2026-12-11: haSHtag and the own mail server show as coming soon, and their boxes can't be ticked (ADD_ON_READY).
    expect(html).toContain('<input type="checkbox" disabled="" name="hashtag"/> haSHtag access');
    expect(html).toContain('<input type="checkbox" disabled="" name="own_mail"/> Own mail server');
    expect(html).toContain('· coming soon</span>');
    expect(html).toMatch(/haSHtag access <span[^>]*>· coming soon/);
    expect(html).toMatch(/SEO tracking <span[^>]*>· \$5 a month/);
    expect(html).toContain('Site $45, Shop $65, Google profile help $15, haSHtag $35, Own mail server $35, Email newsletters $15, SEO tracking $15');
    expect(html).toContain('Not Live yet');
    expect(html).toContain('Reports are off');
    expect(html).not.toContain('Your note for the');
    expect(html).not.toContain('Google Business Profile post 1');
  });
});

describe('scripts/report-key.ts', () => {
  it('writes the isolated key only to the 4U3D staging binding', async () => {
    const put = vi.fn();
    const result = await script.run(['4u3d', '--env', 'staging', '--master-file', 'f', '--isolated', '--apply'], put, () => MASTER);
    expect(result.code).toBe(0);
    expect(put).toHaveBeenCalledWith('staging', await sr.siteReportKey(MASTER, '4u3d'), undefined, 'PUBLISH_STAGING_REPORT_KEY');
    expect((await script.run(['4u3d', '--env', 'production', '--master-file', 'f', '--isolated', '--apply'], put, () => MASTER)).code).toBe(1);
    put.mockClear();
    const read = vi.fn(() => MASTER);
    expect((await script.run(['4u3d', '--env', 'staging', '--master-file', 'f', '--isolate', '--apply'], put, read)).code).toBe(1);
    expect(put).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
  });
  it('derives the site’s key from the master and sets it on standard input, never printing it', async () => {
    let put: { env: string; key: string } | null = null;
    const r = await script.run(['4u3d', '--env', 'production', '--master-file', 'f', '--apply'], (env, key) => void (put = { env, key }), () => MASTER);
    expect(r.code).toBe(0);
    expect(put).toEqual({ env: 'production', key: await sr.siteReportKey(MASTER, '4u3d') });
    expect(r.out).not.toContain(put!.key);
    expect(r.out).not.toContain(MASTER);
    expect((await script.run(['showcase', '--env', 'showcase', '--master-file', 'f'], () => {}, () => MASTER)).code).toBe(1);
    expect((await script.run(['4u3d', '--env', 'production', '--master-file', 'f'], () => {}, () => 'short')).code).toBe(1);
  });

  it('can connect a provisioned site and rejects a config for another Worker before reading the master', async () => {
    const args = ['fresh-maker', '--provisioned-config', 'config', '--master-file', 'master', '--apply'];
    const put = vi.fn();
    const read = vi.fn((file: string) => file === 'config' ? 'name = "other-staging"\n[vars]\nSITE = "fresh-maker"' : MASTER);
    expect((await script.run(args, put, read)).code).toBe(1);
    expect(read).not.toHaveBeenCalledWith('master');
    expect(put).not.toHaveBeenCalled();

    read.mockImplementation((file) => file === 'config' ? 'name = "fresh-maker-staging"\n[vars]\nSITE = "fresh-maker"' : MASTER);
    const result = await script.run(args, put, read);
    expect(result.code).toBe(0);
    expect(put).toHaveBeenCalledWith('fresh-maker-staging', await sr.siteReportKey(MASTER, 'fresh-maker'), 'config');
    expect(result.out).not.toContain(MASTER);
  });
});
