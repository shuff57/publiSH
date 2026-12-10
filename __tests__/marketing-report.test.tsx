// Marketing plan, Phase 0, part 3: the monthly report and the owner board's Marketing tab. A client site answers
// a SIGNED /api/publish/report?month= with aggregate numbers only (per-site key from a master of its own, nonce +
// time window, constant-time compare, signed answer); publiSH emails it on the 1st with the operator's note.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
  setSiteKey('3d4u');
  vi.stubEnv('REPORT_KEY', await sr.siteReportKey(MASTER, '3d4u'));
  vi.stubEnv('PUBLISH_REPORT_SECRET', '');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  setSiteKey(undefined);
  cookieHeader = '';
});

const ask = async (headers: Record<string, string>, query = `month=${MONTH}`) => reportRoute.GET(new Request(`https://4u3d.example/api/publish/report?${query}`, { headers }));
const signed = async (month = MONTH, key?: string, nowSec?: number) => sr.signReportRequest(key ?? (await sr.siteReportKey(MASTER, '3d4u')), '3d4u', month, nowSec);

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
  it('a signed request gets the numbers, signed back, and nothing about anyone', async () => {
    seedMonth();
    const h = await signed();
    const res = await ask(h);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = await res.text();
    expect(await sr.checkReportResponse(await sr.siteReportKey(MASTER, '3d4u'), h[sr.H.nonce], body, res.headers.get(sr.H.sig) ?? '')).toBe(true);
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
    vi.stubEnv('REPORT_KEY', await sr.siteReportKey(MASTER, '3d4u'));
    setSiteKey('showcase');
    expect((await ask(await signed())).status).toBe(404);
  });

  it('a key made for one site opens no other', async () => {
    const other = await sr.siteReportKey(MASTER, 'testcandles');
    expect(other).not.toBe(await sr.siteReportKey(MASTER, '3d4u'));
    expect((await ask(await sr.signReportRequest(other, 'testcandles', MONTH))).status).toBe(401);
    // Even this site's own key, signing a request meant for another site's name, is refused.
    expect((await ask(await sr.signReportRequest(await sr.siteReportKey(MASTER, '3d4u'), 'testcandles', MONTH))).status).toBe(401);
  });
});

/** publiSH asking the site: a fetch that runs the site's own route, as that site. */
const siteFetch = (mangle?: (body: string) => string) =>
  (async (input: RequestInfo | URL, init?: RequestInit) => {
    const before = site().key;
    setSiteKey('3d4u');
    try {
      const res = await reportRoute.GET(new Request(String(input), init));
      const body = await res.text();
      return new Response(mangle ? mangle(body) : body, { status: res.status, headers: res.headers });
    } finally {
      setSiteKey(before === 'showcase' ? 'showcase' : before);
    }
  }) as typeof fetch;

describe('publiSH reads the report', () => {
  it('accepts it only when the site signed this exact answer', async () => {
    seedMonth();
    const ok = await fetchSiteReport('https://4u3d.example', '3d4u', MONTH, MASTER, siteFetch());
    expect(ok.ok && ok.report.reviews.count).toBe(2);
    expect(await fetchSiteReport('https://4u3d.example', '3d4u', MONTH, MASTER, siteFetch((b) => b.replace('"count":2', '"count":200')))).toEqual({ ok: false, why: 'unsigned' });
    expect(await fetchSiteReport('https://4u3d.example', '3d4u', MONTH, 'x'.repeat(48), siteFetch())).toEqual({ ok: false, why: 'refused' });
    expect(await fetchSiteReport('https://4u3d.example', '3d4u', MONTH, null, siteFetch())).toEqual({ ok: false, why: 'no_secret' });
    const busy = (async () => new Response('{"error":"too_many"}', { status: 429 })) as unknown as typeof fetch;
    expect(await fetchSiteReport('https://4u3d.example', '3d4u', MONTH, MASTER, busy)).toEqual({ ok: false, why: 'busy' });
  });

  it('drops anything the answer carries beyond the numbers', () => {
    const base = { month: MONTH, visits: { total: 1, pages: [], sites: [], campaigns: [] }, newContacts: 0, signups: 0, orders: { count: 0, revenue: 0 }, bookings: { count: 0, seats: 0 }, reviews: { count: 0, average: null, asked: 0 } };
    expect(mr.readReport({ ...base, emails: ['a@example.com'] }, MONTH)).toEqual(base);
    expect(mr.readReport({ ...base, month: '2026-10' }, MONTH)).toBeNull();
    expect(mr.readReport({ ...base, orders: { count: -1, revenue: 0 } }, MONTH)).toBeNull();
  });
});

describe('the email on the 1st', () => {
  const mail = () => {
    const sent: { to: string; from: { email: string }; subject: string; text: string; html: string }[] = [];
    return { sent, env: { EMAIL: { send: async (m: (typeof sent)[number]) => void sent.push(m) }, PUBLISH_REPORT_SECRET: MASTER } };
  };
  const onPublish = async () => {
    setSiteKey('showcase');
    sqlite.exec(`INSERT OR REPLACE INTO hosted_sites (site_key, client, editor_email, status) VALUES ('3d4u', 'Corner Studio', 'owner@corner.example', 'customer')`);
    await mk.saveClient(db(), '3d4u', { enabled: true });
    await mk.saveReportNote(db(), '3d4u', MONTH, 'Four posts on Google this month.');
  };

  it('goes once to each client switched on, with the note and the numbers', async () => {
    seedMonth();
    await onPublish();
    const { sent, env } = mail();
    // 05:00 UTC on Dec 1 is still Nov 30 in California, the owner's clock: not yet.
    expect(await sendMonthlyReports(db(), env, new Date('2026-12-01T05:00:00Z'), siteFetch())).toMatchObject({ reason: 'not the start of a month' });
    const day1 = new Date('2026-12-01T17:00:00Z');
    expect(await sendMonthlyReports(db(), env, day1, siteFetch())).toEqual({ sent: 1, failed: 0 });
    expect(sent[0].to).toBe('owner@corner.example');
    expect(sent[0].subject).toBe('Corner Studio: your November 2026 report');
    expect(sent[0].text).toContain('Four posts on Google this month.');
    expect(sent[0].text).toContain('Orders: 2, $65.50');
    expect(sent[0].text).not.toContain('@example.com');
    // Once: the next run, the same day or the next, sends nothing.
    expect(await sendMonthlyReports(db(), env, day1, siteFetch())).toEqual({ sent: 0, failed: 0 });
    expect(await sendMonthlyReports(db(), env, new Date('2026-12-02T17:00:00Z'), siteFetch())).toEqual({ sent: 0, failed: 0 });
    expect((await mk.reportRecord(db(), '3d4u', MONTH)).sentAt).not.toBeNull();
    expect((await mk.checklist(db(), '3d4u', '2026-12')).done.has('report')).toBe(true);
  });

  it('a site that can’t be asked is recorded and tried again the next day', async () => {
    await onPublish();
    const { sent, env } = mail();
    const broken = (async () => new Response('nope', { status: 500 })) as unknown as typeof fetch;
    expect(await sendMonthlyReports(db(), env, new Date('2026-12-01T17:00:00Z'), broken)).toEqual({ sent: 0, failed: 1 });
    expect((await mk.reportRecord(db(), '3d4u', MONTH)).error).toMatch(/refused/);
    expect(await sendMonthlyReports(db(), env, new Date('2026-12-02T17:00:00Z'), siteFetch())).toEqual({ sent: 1, failed: 0 });
    expect(sent).toHaveLength(1);
  });

  it('only on the first days of a month, only with the secret, only for clients switched on, only on publiSH', async () => {
    await onPublish();
    const { sent, env } = mail();
    expect(await sendMonthlyReports(db(), env, new Date('2026-12-05T05:00:00Z'), siteFetch())).toMatchObject({ reason: 'not the start of a month' });
    expect(await sendMonthlyReports(db(), { ...env, PUBLISH_REPORT_SECRET: '' }, new Date('2026-12-01T17:00:00Z'), siteFetch())).toMatchObject({ reason: 'PUBLISH_REPORT_SECRET not set' });
    await mk.saveClient(db(), '3d4u', { enabled: false });
    expect(await sendMonthlyReports(db(), env, new Date('2026-12-01T17:00:00Z'), siteFetch())).toEqual({ sent: 0, failed: 0 });
    setSiteKey('3d4u');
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

  it('switches a client on, saves the checklist, the note and the report email', async () => {
    expect((await post({ site: '3d4u', action: 'enable' })).headers.get('location')).toContain('did=enable');
    expect((await mk.listMarketing(db())).get('3d4u')?.enabled).toBe(true);
    await post({ site: '3d4u', action: 'tasks', task: ['gbp1', 'reviews', 'evil'] });
    const month = mr.localDay(new Date(), 'America/Los_Angeles').month;
    expect([...(await mk.checklist(db(), '3d4u', month)).done].sort()).toEqual(['gbp1', 'reviews']);
    await post({ site: '3d4u', action: 'tasks', task: ['gbp1'] });
    expect([...(await mk.checklist(db(), '3d4u', month)).done]).toEqual(['gbp1']);
    await post({ site: '3d4u', action: 'note', month: MONTH, note: 'Posted twice.' });
    expect((await mk.reportRecord(db(), '3d4u', MONTH)).note).toBe('Posted twice.');
    expect((await post({ site: '3d4u', action: 'client', email: 'not an email', notes: '' })).headers.get('location')).toContain('error=email');
    await post({ site: '3d4u', action: 'client', email: 'Robin <Robin@Corner.example>', notes: 'Photos from Robin.' });
    expect((await mk.listMarketing(db())).get('3d4u')).toMatchObject({ reportEmail: 'robin@corner.example', notes: 'Photos from Robin.' });
  });

  it('only for the signed-in owner, from this site, for a site on the board', async () => {
    cookieHeader = '';
    expect((await post({ site: '3d4u', action: 'enable' })).headers.get('location')).toContain('error=signed_out');
    cookieHeader = (await owner.ownerSessionCookie({ email: 'owner@example.com', name: 'Owner' }, SESSION)).split(';')[0];
    expect((await marketingRoute.POST(new Request(`${ORIGIN}/api/publish/owner/marketing`, { method: 'POST', headers: { origin: 'https://evil.example', cookie: cookieHeader }, body: 'site=3d4u&action=enable' }))).status).toBe(403);
    expect((await post({ site: 'nope', action: 'enable' })).headers.get('location')).toContain('error=failed');
    expect((await mk.listMarketing(db())).size).toBe(0);
  });

  it('shows each client’s checklist, last month’s numbers or why they are missing, and the clients to add', () => {
    const html = renderToStaticMarkup(
      <MarketingBoard
        owner={{ email: 'owner@example.com', name: 'Owner' } as never}
        month="2026-12"
        lastMonth="2026-11"
        reportsOff
        cards={[{ key: '3d4u', name: 'Corner Studio', url: 'https://corner.example', reportEmail: '', editorEmail: 'owner@corner.example', notes: '', done: ['gbp1'], last: { gbp1: '2026-12-03' }, report: { ok: false, why: 'The site did not answer.' }, note: '', sentAt: null, error: null }]}
        others={[{ key: 'testcandles', name: 'Another client' }]}
      />
    );
    expect(html).toContain('1 of 7 done');
    expect(html).toContain('last done Dec 3');
    expect(html).toContain('The site did not answer.');
    expect(html).toContain('Goes to owner@corner.example on the 1st');
    expect(html).toContain('Add to Marketing');
    expect(html).toContain('Reports are off');
  });
});

describe('scripts/report-key.ts', () => {
  it('derives the site’s key from the master and sets it on standard input, never printing it', async () => {
    let put: { env: string; key: string } | null = null;
    const r = await script.run(['3d4u', '--env', 'production', '--master-file', 'f', '--apply'], (env, key) => void (put = { env, key }), () => MASTER);
    expect(r.code).toBe(0);
    expect(put).toEqual({ env: 'production', key: await sr.siteReportKey(MASTER, '3d4u') });
    expect(r.out).not.toContain(put!.key);
    expect(r.out).not.toContain(MASTER);
    expect((await script.run(['showcase', '--env', 'showcase', '--master-file', 'f'], () => {}, () => MASTER)).code).toBe(1);
    expect((await script.run(['3d4u', '--env', 'production', '--master-file', 'f'], () => {}, () => 'short')).code).toBe(1);
  });
});
