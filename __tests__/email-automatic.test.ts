// Email campaigns, step 4 (migration 0095, lib/campaign-auto.ts): the welcome, the order thank-you and the class
// follow-up. Off until switched on; once per person (welcome), once per order, once per class date or course; only to
// people on the confirmed list; nothing due before switching on or more than two days late; sent first in each hourly run,
// under every rule of steps 1–3.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import './helpers/test-sites';
// The board's records-green answer names the mail domain; the run sends only From that domain. These fake senders
// carry no From of their own, so the run uses the site's emailFrom (orders@lefthanddev.com): green for that domain.
const FROM_DOMAIN = 'lefthanddev.com';
// The board always sends a green domain with its hour and day shares, each stamped for the UTC hour and day it is for
// (the run passes its own time); a test that isn't about the shares gets room.
const openShare = (now: Date) => ({ mailCap: 200, mailHourFor: now.toISOString().slice(0, 13), mailDay: 100000, mailDayFor: now.toISOString().slice(0, 10) });

let sqlite: DatabaseSync;
let session: unknown = { user: { id: '1', role: 'admin' } };
const flags = vi.hoisted(() => ({ ready: true }));
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => session }));
vi.mock('@/lib/hosting-plans', async (orig) => {
  const real = await orig<typeof import('@/lib/hosting-plans')>();
  return { ...real, get ADD_ON_READY() { return { ...real.ADD_ON_READY, newsletters: flags.ready }; } };
});

const camp = await import('@/lib/campaigns');
const run = await import('@/lib/campaign-run');
const nl = await import('@/lib/newsletter');
const route = await import('@/app/api/admin/email/automatic/route');
const oneRoute = await import('@/app/api/admin/email/campaigns/[id]/route');
const scheduleRoute = await import('@/app/api/admin/email/campaigns/[id]/schedule/route');
const { setSiteKey } = await import('@/lib/site');
const sd = await import('@/lib/site-details');
const { showcaseAllows } = await import('@/lib/showcase');

const SECRET = 'test-auth-secret-'.padEnd(48, 'x');
const db = () => d1(sqlite);
const q = <T,>(sql: string) => sqlite.prepare(sql).all() as T[];
type Sent = { to: string; subject: string; html: string; headers: Record<string, string> };
let sent: Sent[];
const okSender = { send: async (m: unknown) => (sent.push(m as Sent), { ok: true as const }) };
const env = () => ({ DB: db(), AUTH_SECRET: SECRET, NEXT_PUBLIC_SITE_URL: 'https://testcandles.example' });
const at = (iso: string) => new Date(iso);
const go = (now: string, over: Partial<import('@/lib/campaign-run').RunDeps> = {}) =>
  run.runCampaigns(env(), { now: at(now), sender: okSender, flags: async (now: Date) => ({ addons: ['newsletters'], boardReportOff: false, ...openShare(now), mailReady: FROM_DOMAIN }), ...over });

beforeEach(async () => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  setSiteKey('testcandles');
  delete process.env.PREVIEW;
  process.env.AUTH_SECRET = SECRET;
  session = { user: { id: '1', role: 'admin' } };
  flags.ready = true;
  sent = [];
  await sd.saveSiteDetails(db(), { mailingAddress: '12 Main St, Chico, CA 95926' });
  await sd.loadSiteDetails(db(), true);
});
afterEach(() => {
  setSiteKey(undefined);
  delete process.env.AUTH_SECRET;
});

/** Switch one on, as of `at` (SQLite UTC). */
async function switchOn(kind: import('@/lib/campaign-auto').AutoKind, at = '2027-01-01 00:00:00', days?: number) {
  expect(await camp.setAutomatic(db(), { kind, on: true, ...(days ? { days } : {}) })).toEqual({ ok: true });
  sqlite.prepare(`UPDATE email_campaigns SET auto_on_at = ? WHERE kind = ? AND parent_id IS NULL`).run(at, kind);
}
const listed = (email: string, at = '2026-12-01 00:00:00') => sqlite.prepare('INSERT INTO newsletter_subscribers (email, confirmed_at) VALUES (?, ?)').run(email, at);
let nextCustomer = 1;
function order(email: string, created: string, status = 'delivered') {
  const found = q<{ id: number }>(`SELECT id FROM customers WHERE lower(email) = '${email.toLowerCase()}'`)[0];
  const cid = found?.id ?? nextCustomer++;
  if (!found) sqlite.prepare('INSERT INTO customers (id, name, email) VALUES (?, ?, ?)').run(cid, 'Buyer', email);
  return Number(sqlite.prepare(`INSERT INTO orders (customer_id, status, total_amount, created_at) VALUES (?, ?, 20, ?) RETURNING id`).all(cid, status, created)[0].id);
}
const runsOf = (kind: string) => q<{ id: number; trigger_key: string; status: string }>(`SELECT id, trigger_key, status FROM email_campaigns WHERE kind = '${kind}' AND parent_id IS NOT NULL ORDER BY id`);

describe('the templates', () => {
  it('three starter drafts in the site’s name, each made once and off; offered by what the site has', async () => {
    await camp.ensureAutomatics(db());
    await camp.ensureAutomatics(db());
    expect(q(`SELECT kind, auto_on, auto_days FROM email_campaigns WHERE parent_id IS NULL AND kind != 'campaign' ORDER BY kind`)).toEqual([
      { kind: 'class_followup', auto_on: 0, auto_days: 3 },
      { kind: 'order_thanks', auto_on: 0, auto_days: 3 },
      { kind: 'welcome', auto_on: 0, auto_days: 3 },
    ]);
    expect((await camp.listAutomatics(db())).map((a) => [a.kind, a.on, a.subject])).toEqual([
      ['welcome', false, 'Welcome to Test Candle Co'],
      ['order_thanks', false, 'Thank you for your order from Test Candle Co'],
      ['class_followup', false, 'Thank you for coming to Test Candle Co'],
    ]);
    setSiteKey('testclub'); // sells nothing, no classes
    expect((await camp.listAutomatics(db())).map((a) => a.kind)).toEqual(['welcome']);
    setSiteKey('testdiner'); // sells, no classes
    expect((await camp.listAutomatics(db())).map((a) => a.kind)).toEqual(['welcome', 'order_thanks']);
  });

  it('switching on records when; the delay is 1 to 14 days; only kinds the site offers', async () => {
    await camp.setAutomatic(db(), { kind: 'order_thanks', on: true, days: 7 });
    const t = q<{ auto_on: number; auto_on_at: string | null; auto_days: number }>(`SELECT auto_on, auto_on_at, auto_days FROM email_campaigns WHERE kind = 'order_thanks' AND parent_id IS NULL`)[0];
    expect(t).toMatchObject({ auto_on: 1, auto_days: 7 });
    expect(t.auto_on_at).not.toBeNull();
    for (const days of [0, 15, 2.5, '3', -1]) expect((await camp.setAutomatic(db(), { kind: 'order_thanks', on: true, days })).ok, String(days)).toBe(false);
    expect(await camp.setAutomatic(db(), { kind: 'nope', on: true })).toMatchObject({ ok: false, status: 404 });
    expect(await camp.setAutomatic(db(), { kind: 'welcome', on: 'yes' })).toMatchObject({ ok: false, status: 400 });
    await camp.setAutomatic(db(), { kind: 'order_thanks', on: false });
    expect(q(`SELECT auto_on, auto_on_at FROM email_campaigns WHERE kind = 'order_thanks' AND parent_id IS NULL`)).toEqual([{ auto_on: 0, auto_on_at: null }]);
    setSiteKey('testclub');
    expect(await camp.setAutomatic(db(), { kind: 'class_followup', on: true })).toMatchObject({ ok: false, status: 404 });
  });

  it('edited with the same blocks; never scheduled, deleted or shown among campaigns', async () => {
    await camp.ensureAutomatics(db());
    const id = (await camp.listAutomatics(db()))[0].id;
    const body = JSON.stringify({ subject: 'Hello there', preheader: '', blocks: [{ type: 'heading', text: 'Hi' }] });
    const put = await oneRoute.PUT(new Request(`http://localhost/api/admin/email/campaigns/${id}`, { method: 'PUT', headers: { 'content-type': 'application/json', 'content-length': String(body.length), origin: 'http://localhost' }, body }), { params: Promise.resolve({ id: String(id) }) });
    expect(put.status).toBe(200);
    expect((await camp.getCampaign(db(), id))!).toMatchObject({ subject: 'Hello there', kind: 'welcome' });
    expect(await camp.deleteDraft(db(), id)).toBe(false);
    const sbody = JSON.stringify({ when: 'now' });
    const sch = await scheduleRoute.POST(new Request(`http://localhost/x`, { method: 'POST', headers: { 'content-type': 'application/json', 'content-length': String(sbody.length), origin: 'http://localhost' }, body: sbody }), { params: Promise.resolve({ id: String(id) }) });
    expect(sch.status).toBe(409);
    expect(((await sch.json()) as { error: string }).error).toBe('Only a draft can be scheduled.');
    expect(q(`SELECT status FROM email_campaigns WHERE id = ${id}`)).toEqual([{ status: 'draft' }]);
    expect(await camp.listCampaigns(db())).toEqual([]);
  });

  it('the toggle route: admins only, same origin, not on publiSH’s own site', async () => {
    const put = (body: unknown, headers: Record<string, string> = { origin: 'http://localhost' }) => {
      const t = JSON.stringify(body);
      return route.PUT(new Request('http://localhost/api/admin/email/automatic', { method: 'PUT', headers: { 'content-type': 'application/json', 'content-length': String(t.length), ...headers }, body: t }));
    };
    expect((await put({ kind: 'welcome', on: true })).status).toBe(200);
    expect((await put({ kind: 'welcome', on: true }, { origin: 'https://evil.example' })).status).toBe(403);
    session = { user: { id: '9', role: 'customer' } };
    expect((await put({ kind: 'welcome', on: true })).status).toBe(401);
    expect((await route.GET()).status).toBe(401);
    session = { user: { id: '1', role: 'admin' } };
    expect(showcaseAllows('/api/admin/email/automatic')).toBe(false);
    setSiteKey('showcase');
    expect((await route.GET()).status).toBe(404);
    expect((await put({ kind: 'welcome', on: true })).status).toBe(404);
  });
});

describe('the welcome', () => {
  async function join(email: string) {
    const sentTokens: { confirmToken: string }[] = [];
    await nl.joinList(db(), { email }, async (a) => (sentTokens.push(a), true));
    return nl.confirmJoin(db(), sentTokens[0].confirmToken);
  }

  it('queued on confirming only while on, once per person, sent by the next run with its leave link', async () => {
    await camp.ensureAutomatics(db());
    await join('off@x.example');
    expect(q('SELECT 1 FROM email_sends')).toEqual([]);
    await switchOn('welcome');
    expect(await join('ana@x.example')).toBe('ana@x.example');
    sqlite.exec(`UPDATE email_sends SET created_at = '2027-01-02 00:10:00'`);
    const r = await go('2027-01-02T00:30:00Z');
    expect(r).toMatchObject({ ran: true, sent: 1 });
    expect(sent[0]).toMatchObject({ to: 'ana@x.example', subject: 'Welcome to Test Candle Co' });
    expect(sent[0].headers['List-Unsubscribe']).toMatch(/^<https:\/\/testcandles\.example\/api\/newsletter\/unsubscribe\?token=/);
    await go('2027-01-02T01:30:00Z');
    expect(sent).toHaveLength(1);
  });

  it('switched off before the run: nothing goes; queued more than two days ago: nothing goes', async () => {
    await switchOn('welcome');
    await join('ana@x.example');
    await join('ben@x.example');
    sqlite.exec(`UPDATE email_sends SET created_at = '2027-01-02 00:10:00' WHERE email = 'ana@x.example'`);
    sqlite.exec(`UPDATE email_sends SET created_at = '2026-12-20 00:00:00' WHERE email = 'ben@x.example'`);
    await camp.setAutomatic(db(), { kind: 'welcome', on: false });
    await go('2027-01-02T00:30:00Z');
    expect(sent).toEqual([]);
    await switchOn('welcome');
    await join('cy@x.example');
    sqlite.exec(`UPDATE email_sends SET created_at = '2027-01-03 00:10:00' WHERE email = 'cy@x.example'`);
    await go('2027-01-03T00:30:00Z');
    // Ana's and Ben's were skipped (switched off, too old); Cy's goes.
    expect(sent.map((m) => m.to)).toEqual(['cy@x.example']);
  });

  it('a welcome left queued more than two days (sending was off) is skipped, even while it is on', async () => {
    await switchOn('welcome');
    await join('ben@x.example');
    sqlite.exec(`UPDATE email_sends SET created_at = '2026-12-20 00:00:00'`);
    await go('2027-01-02T00:30:00Z');
    expect(sent).toEqual([]);
    expect(q(`SELECT status FROM email_sends`)).toEqual([{ status: 'skipped' }]);
  });

  it('a confirm never fails because of the welcome', async () => {
    sqlite.exec('DROP TABLE email_campaigns');
    expect(await join('ana@x.example')).toBe('ana@x.example');
  });
});

describe('the thank-you after an order', () => {
  it('N days after a paid order, to a buyer on the list; once per order; a repeat customer is thanked again', async () => {
    await switchOn('order_thanks', '2027-01-01 00:00:00', 3);
    listed('ana@x.example');
    const o1 = order('Ana@X.example', '2027-01-02 10:00:00');
    order('ana@x.example', '2027-01-05 10:00:00');
    await go('2027-01-05T09:00:00Z');
    expect(sent).toEqual([]);
    await go('2027-01-05T10:30:00Z');
    expect(runsOf('order_thanks').map((r) => r.trigger_key)).toEqual([`order:${o1}`]);
    expect(sent.map((m) => [m.to, m.subject])).toEqual([['ana@x.example', 'Thank you for your order from Test Candle Co']]);
    await go('2027-01-05T11:30:00Z');
    expect(sent).toHaveLength(1);
    await go('2027-01-08T10:30:00Z');
    expect(sent).toHaveLength(2);
  });

  it('not for unpaid, cancelled or refunded orders, buyers not on the list, orders due before switching on, or more than two days late', async () => {
    await switchOn('order_thanks', '2027-01-04 00:00:00', 3);
    listed('a@x.example');
    listed('b@x.example');
    listed('c@x.example');
    listed('d@x.example');
    order('a@x.example', '2027-01-02 10:00:00', 'pending_payment');
    order('b@x.example', '2027-01-02 10:00:00', 'cancelled');
    order('c@x.example', '2027-01-02 10:00:00', 'refunded');
    order('notlisted@x.example', '2027-01-02 10:00:00');
    order('d@x.example', '2027-01-01 00:00:00'); // due Jan 4 00:00, not after switching on
    order('d@x.example', '2026-12-25 00:00:00'); // long overdue
    await go('2027-01-05T12:00:00Z');
    expect(runsOf('order_thanks')).toEqual([]);
    expect(sent).toEqual([]);
  });

  it('an order whose thank-you is more than two days overdue (sending was off) is not thanked late', async () => {
    await switchOn('order_thanks', '2026-11-01 00:00:00', 3);
    listed('a@x.example');
    listed('b@x.example');
    order('a@x.example', '2026-12-28 10:00:00'); // due Dec 31: overdue by more than two days on Jan 5
    order('b@x.example', '2027-01-02 10:00:00'); // due Jan 5: on time
    await go('2027-01-05T10:30:00Z');
    expect(sent.map((m) => m.to)).toEqual(['b@x.example']);
  });

  it('two orders made in the same second are two runs (the 0091 index no longer merges them)', async () => {
    await switchOn('order_thanks', '2027-01-01 00:00:00', 3);
    listed('a@x.example');
    listed('b@x.example');
    order('a@x.example', '2027-01-02 10:00:00');
    order('b@x.example', '2027-01-02 10:00:00');
    await go('2027-01-05T10:30:00Z');
    expect(runsOf('order_thanks')).toHaveLength(2);
    expect(sent.map((m) => m.to).sort()).toEqual(['a@x.example', 'b@x.example']);
  });

  it('another run making the same order’s run between this run’s read and its batch: still one run, one email', async () => {
    await switchOn('order_thanks', '2027-01-01 00:00:00', 3);
    listed('a@x.example');
    const o = order('a@x.example', '2027-01-02 10:00:00');
    const tpl = q<{ id: number }>(`SELECT id FROM email_campaigns WHERE kind = 'order_thanks' AND parent_id IS NULL`)[0].id;
    let fired = false;
    const real = db();
    const hooked = new Proxy(real, {
      get(t, p) {
        if (p !== 'batch') return Reflect.get(t, p);
        return async (st: never) => {
          if (!fired) {
            fired = true;
            sqlite.exec(`INSERT INTO email_campaigns (kind, subject, blocks_json, status, send_at, started_at, parent_id, trigger_key) VALUES ('order_thanks', 'x', '[]', 'sending', '2027-01-05 10:00:00', '2027-01-05 10:29:00', ${tpl}, 'order:${o}')`);
          }
          return t.batch(st);
        };
      },
    });
    await run.runCampaigns({ ...env(), DB: hooked as D1Database }, { now: at('2027-01-05T10:30:00Z'), sender: okSender, flags: async (now: Date) => ({ addons: ['newsletters'], boardReportOff: false, ...openShare(now), mailReady: FROM_DOMAIN }) });
    expect(runsOf('order_thanks')).toHaveLength(1);
    expect(q('SELECT 1 FROM email_sends')).toEqual([]);
  });
});

describe('the follow-up after a class', () => {
  function classWith(kind: 'class' | 'course', ends: string[], bookers: [string, string?][]) {
    const cid = Number(sqlite.prepare(`INSERT INTO classes (slug, name, kind, seats, visible) VALUES (?, 'C', ?, 8, 1) RETURNING id`).all(`c${Math.random().toString(36).slice(2, 8)}`, kind)[0].id);
    const dateIds = ends.map((e) => Number(sqlite.prepare(`INSERT INTO class_dates (class_id, starts_at, ends_at) VALUES (?, ?, ?) RETURNING id`).all(cid, e, e)[0].id));
    for (const [email, status] of bookers)
      sqlite
        .prepare(`INSERT INTO bookings (class_id, date_id, name, email, seats, status, pay, token_hash) VALUES (?, ?, 'N', ?, 1, ?, 'there', ?)`)
        .run(cid, kind === 'class' ? dateIds[0] : null, email, status ?? 'booked', `t${Math.random()}`);
    return { cid, dateIds };
  }

  it('the day after a class date, to bookers on the list (not cancelled bookings), once per date', async () => {
    await switchOn('class_followup');
    listed('a@x.example');
    listed('b@x.example');
    listed('c@x.example');
    const { dateIds } = classWith('class', ['2027-01-03 18:00:00'], [['a@x.example'], ['b@x.example', 'cancelled'], ['notlisted@x.example']]);
    await go('2027-01-04T12:00:00Z');
    expect(sent).toEqual([]);
    await go('2027-01-04T18:30:00Z');
    expect(runsOf('class_followup').map((r) => r.trigger_key)).toEqual([`date:${dateIds[0]}`]);
    expect(sent.map((m) => m.to)).toEqual(['a@x.example']);
    await go('2027-01-04T19:30:00Z');
    expect(sent).toHaveLength(1);
  });

  it('a course: once, after its last date', async () => {
    await switchOn('class_followup');
    listed('a@x.example');
    const { cid } = classWith('course', ['2027-01-03 18:00:00', '2027-01-10 18:00:00'], [['a@x.example']]);
    await go('2027-01-04T18:30:00Z');
    expect(sent).toEqual([]);
    await go('2027-01-11T18:30:00Z');
    expect(runsOf('class_followup').map((r) => r.trigger_key)).toEqual([`course:${cid}`]);
    expect(sent.map((m) => m.to)).toEqual(['a@x.example']);
  });

  it('only on sites with classes', async () => {
    await switchOn('class_followup');
    listed('a@x.example');
    classWith('class', ['2027-01-03 18:00:00'], [['a@x.example']]);
    setSiteKey('testdiner');
    await sd.loadSiteDetails(db(), true);
    await go('2027-01-04T18:30:00Z');
    expect(runsOf('class_followup')).toEqual([]);
  });
});

describe('in the hourly run', () => {
  it('automatic emails go first and aren’t limited by the campaign count', async () => {
    await switchOn('order_thanks', '2027-01-01 00:00:00', 3);
    for (let i = 0; i < run.MAX_CAMPAIGNS_PER_RUN + 3; i++) {
      listed(`p${i}@x.example`);
      order(`p${i}@x.example`, '2027-01-02 10:00:00');
    }
    sqlite.exec(`INSERT INTO email_campaigns (subject, preheader, blocks_json, status, send_at) VALUES ('News', '', '[{"type":"heading","text":"News"}]', 'scheduled', '2027-01-05 10:00:00')`);
    // A cap of the number of orders: every thank-you goes before the campaign gets any.
    const n = run.MAX_CAMPAIGNS_PER_RUN + 3;
    await go('2027-01-05T10:30:00Z', { flags: async (now: Date) => ({ addons: ['newsletters'], boardReportOff: false, ...openShare(now), mailReady: FROM_DOMAIN, mailCap: n }) });
    expect(sent).toHaveLength(n);
    expect(sent.every((m) => m.subject.startsWith('Thank you for your order'))).toBe(true);
  });

  it('every lock holds: nothing is even started while sending is off', async () => {
    await switchOn('order_thanks', '2027-01-01 00:00:00', 3);
    listed('a@x.example');
    order('a@x.example', '2027-01-02 10:00:00');
    flags.ready = false;
    expect((await go('2027-01-05T10:30:00Z')).ran).toBe(false);
    expect(runsOf('order_thanks')).toEqual([]);
  });
});

describe('the review’s findings (#75)', () => {
  const retrying = { send: async () => ({ ok: false as const, retryable: true, error: 'busy' }) };
  const tplId = (kind: string) => q<{ id: number }>(`SELECT id FROM email_campaigns WHERE kind = '${kind}' AND parent_id IS NULL`)[0].id;

  it('M1: switched off and on again, a welcome queued before is skipped, not sent', async () => {
    await switchOn('welcome', '2027-01-01 00:00:00');
    listed('a@x.example');
    sqlite.prepare(`INSERT INTO email_sends (campaign_id, email, leave_hash, status, created_at) VALUES (?, 'a@x.example', 'queued:z', 'queued', '2027-01-10 00:00:00')`).run(tplId('welcome'));
    await camp.setAutomatic(db(), { kind: 'welcome', on: false });
    await switchOn('welcome', '2027-01-10 12:00:00');
    expect(await go('2027-01-10T13:05:00Z')).toMatchObject({ sent: 0, skipped: 1 });
    expect(sent).toEqual([]);
    expect(q(`SELECT status FROM email_sends`)).toEqual([{ status: 'skipped' }]);
  });

  it('M1: the same for a thank-you whose run started before switching off', async () => {
    await switchOn('order_thanks', '2027-01-01 00:00:00', 3);
    listed('b@x.example');
    order('b@x.example', '2027-01-05 01:00:00');
    await go('2027-01-08T01:05:00Z', { sender: retrying });
    expect(q(`SELECT status FROM email_sends`)).toEqual([{ status: 'queued' }]);
    await camp.setAutomatic(db(), { kind: 'order_thanks', on: false });
    await switchOn('order_thanks', '2027-01-08 03:00:00', 3);
    await go('2027-01-08T04:05:00Z');
    expect(sent).toEqual([]);
    expect(q(`SELECT status FROM email_sends`)).toEqual([{ status: 'skipped' }]);
  });

  it('M1: switched off between this run’s read and the claim: not sent (the claim checks again)', async () => {
    await switchOn('welcome', '2027-01-01 00:00:00');
    listed('a@x.example');
    sqlite.prepare(`INSERT INTO email_sends (campaign_id, email, leave_hash, status, created_at) VALUES (?, 'a@x.example', 'queued:z', 'queued', '2027-01-10 00:00:00')`).run(tplId('welcome'));
    const real = db();
    const hooked = new Proxy(real, {
      get(t, p) {
        if (p !== 'prepare') return Reflect.get(t, p);
        return (sql: string) => {
          if (sql.includes(`SET status = 'sending'`)) sqlite.exec(`UPDATE email_campaigns SET auto_on = 0, auto_on_at = NULL WHERE kind = 'welcome'`);
          return t.prepare(sql);
        };
      },
    });
    await run.runCampaigns({ ...env(), DB: hooked as D1Database }, { now: at('2027-01-10T01:05:00Z'), sender: okSender, flags: async (now: Date) => ({ addons: ['newsletters'], boardReportOff: false, ...openShare(now), mailReady: FROM_DOMAIN }) });
    expect(sent).toEqual([]);
    expect(q(`SELECT status FROM email_sends`)).toEqual([{ status: 'skipped' }]);
  });

  it('M2: a run started late and retried is never sent more than two days after it was due', async () => {
    await switchOn('order_thanks', '2027-01-01 00:00:00', 3);
    listed('b@x.example');
    order('b@x.example', '2027-01-05 01:00:00'); // due Jan 8 01:00
    await go('2027-01-09T23:05:00Z', { sender: retrying }); // 46 h late: started, the server busy (the hour is paused)
    expect(runsOf('order_thanks')).toHaveLength(1);
    await go('2027-01-10T00:55:00Z'); // the next hour, still within two days of due: goes
    expect(sent.map((m) => m.to)).toEqual(['b@x.example']);
  });

  it('M2: … and past two days after due it is skipped, not sent (counted from the run’s due time, not when it was queued)', async () => {
    await switchOn('order_thanks', '2027-01-01 00:00:00', 3);
    listed('b@x.example');
    order('b@x.example', '2027-01-05 01:00:00');
    await go('2027-01-10T00:05:00Z', { sender: retrying });
    await go('2027-01-10T01:05:00Z'); // 48 h 5 min after due, an hour after it was queued
    expect(sent).toEqual([]);
    expect(q(`SELECT status FROM email_sends`)).toEqual([{ status: 'skipped' }]);
  });

  it('M3: welcomes queued while sending was locked are skipped in one go and don’t slow a campaign', async () => {
    await switchOn('welcome', '2027-01-01 00:00:00');
    const tid = tplId('welcome');
    for (let i = 0; i < 400; i++) {
      listed(`w${i}@x.example`);
      sqlite.prepare(`INSERT INTO email_sends (campaign_id, email, leave_hash, status, created_at) VALUES (?, ?, ?, 'queued', '2027-01-01 00:00:00')`).run(tid, `w${i}@x.example`, `queued:w${i}`);
    }
    const cid = Number(
      sqlite.prepare(`INSERT INTO email_campaigns (kind, subject, preheader, blocks_json, status, send_at, started_at) VALUES ('campaign', 'News', '', '[{"type":"text","text":"x"}]', 'sending', '2027-01-10 00:00:00', '2027-01-10 00:00:00') RETURNING id`).all()[0].id
    );
    for (let i = 0; i < 400; i++) sqlite.prepare(`INSERT INTO email_sends (campaign_id, email, leave_hash, status) VALUES (?, ?, ?, 'queued')`).run(cid, `w${i}@x.example`, `queued:c${i}`);
    const r = await go('2027-01-10T00:05:00Z');
    expect(r).toMatchObject({ sent: run.PER_RUN, skipped: 400 });
    expect(sent.every((m) => m.subject === 'News')).toBe(true);
    expect(q(`SELECT status, COUNT(*) AS n FROM email_sends WHERE campaign_id = ${tid} GROUP BY status`)).toEqual([{ status: 'skipped', n: 400 }]);
  });

  it('M3: switched-off rows are skipped in that statement too; a campaign’s queue is never touched by it', async () => {
    await switchOn('welcome', '2027-01-01 00:00:00');
    listed('a@x.example');
    sqlite.prepare(`INSERT INTO email_sends (campaign_id, email, leave_hash, status, created_at) VALUES (?, 'a@x.example', 'queued:a', 'queued', '2027-01-10 00:00:00')`).run(tplId('welcome'));
    await camp.setAutomatic(db(), { kind: 'welcome', on: false });
    const cid = Number(
      sqlite.prepare(`INSERT INTO email_campaigns (kind, subject, preheader, blocks_json, status, send_at, started_at) VALUES ('campaign', 'News', '', '[{"type":"text","text":"x"}]', 'sending', '2026-01-10 00:00:00', '2026-01-10 00:00:00') RETURNING id`).all()[0].id
    );
    sqlite.prepare(`INSERT INTO email_sends (campaign_id, email, leave_hash, status, created_at) VALUES (?, 'a@x.example', 'queued:c', 'queued', '2026-01-01 00:00:00')`).run(cid);
    await go('2027-01-10T00:05:00Z', { sender: retrying });
    expect(q(`SELECT campaign_id, status FROM email_sends ORDER BY id`)).toEqual([
      { campaign_id: tplId('welcome'), status: 'skipped' },
      { campaign_id: cid, status: 'queued' },
    ]);
  });

  it('L1: an order refunded after its run started gets no thank-you', async () => {
    await switchOn('order_thanks', '2027-01-01 00:00:00', 3);
    listed('b@x.example');
    const o = order('b@x.example', '2027-01-05 01:00:00');
    await go('2027-01-08T01:05:00Z', { sender: retrying });
    sqlite.exec(`UPDATE orders SET status = 'refunded' WHERE id = ${o}`);
    await go('2027-01-08T02:05:00Z');
    expect(sent).toEqual([]);
    expect(q(`SELECT status FROM email_sends`)).toEqual([{ status: 'skipped' }]);
  });

  it('L1: a booking cancelled after its follow-up started gets none; one still booked does', async () => {
    await switchOn('class_followup');
    listed('a@x.example');
    listed('b@x.example');
    const cid = Number(sqlite.prepare(`INSERT INTO classes (slug, name, kind, seats, visible) VALUES ('l1', 'C', 'class', 8, 1) RETURNING id`).all()[0].id);
    const did = Number(sqlite.prepare(`INSERT INTO class_dates (class_id, starts_at, ends_at) VALUES (?, '2027-01-03 18:00:00', '2027-01-03 18:00:00') RETURNING id`).all(cid)[0].id);
    for (const e of ['a@x.example', 'b@x.example'])
      sqlite.prepare(`INSERT INTO bookings (class_id, date_id, name, email, seats, status, pay, token_hash) VALUES (?, ?, 'N', ?, 1, 'booked', 'there', ?)`).run(cid, did, e, `t${e}`);
    await go('2027-01-04T18:30:00Z', { sender: retrying });
    sqlite.exec(`UPDATE bookings SET status = 'cancelled' WHERE email = 'a@x.example'`);
    await go('2027-01-04T19:30:00Z');
    expect(sent.map((m) => m.to)).toEqual(['b@x.example']);
  });

  it('L1: a run key that can’t be read is refused, not sent', async () => {
    const { stillDue } = await import('@/lib/campaign-auto');
    expect(stillDue('order_thanks', 'date:3').sql).toBe(' AND 0');
    expect(stillDue('class_followup', 'order:3').sql).toBe(' AND 0');
    expect(stillDue('order_thanks', null).sql).toBe(' AND 0');
    expect(stillDue('welcome', null)).toEqual({ sql: '', args: [] });
  });

  it('L2: starting runs is bounded by the batches tried, even when every insert is ignored', async () => {
    const auto = await import('@/lib/campaign-auto');
    await switchOn('order_thanks', '2027-01-01 00:00:00', 3);
    await switchOn('class_followup');
    for (let i = 0; i < auto.MAX_TRIGGERS_PER_RUN; i++) {
      listed(`p${i}@x.example`);
      order(`p${i}@x.example`, '2027-01-02 10:00:00');
    }
    // Class dates due too: counting only runs started would go on to try these as well.
    const cl = Number(sqlite.prepare(`INSERT INTO classes (slug, name, kind, seats, visible) VALUES ('l2', 'C', 'class', 8, 1) RETURNING id`).all()[0].id);
    for (let i = 0; i < 5; i++) {
      const d = Number(sqlite.prepare(`INSERT INTO class_dates (class_id, starts_at, ends_at) VALUES (?, '2027-01-04 10:00:00', '2027-01-04 10:00:00') RETURNING id`).all(cl)[0].id);
      sqlite.prepare(`INSERT INTO bookings (class_id, date_id, name, email, seats, status, pay, token_hash) VALUES (?, ?, 'N', 'p0@x.example', 1, 'booked', 'there', ?)`).run(cl, d, `l2${i}`);
    }
    // Each batch's run is switched off meanwhile (as another admin might): its insert is ignored.
    let batches = 0;
    const real = db();
    const hooked = new Proxy(real, {
      get(t, p) {
        if (p !== 'batch') return Reflect.get(t, p);
        return async (st: never) => {
          batches++;
          sqlite.exec(`UPDATE email_campaigns SET auto_on = 0 WHERE parent_id IS NULL`);
          try {
            return await t.batch(st);
          } finally {
            sqlite.exec(`UPDATE email_campaigns SET auto_on = 1 WHERE parent_id IS NULL AND kind != 'campaign'`);
          }
        };
      },
    });
    const r = await auto.startDueAutomatics(hooked as D1Database, at('2027-01-05T10:30:00Z'), 48, auto.MAX_TRIGGERS_PER_RUN, true);
    expect(r.started).toBe(0);
    expect(batches).toBe(auto.MAX_TRIGGERS_PER_RUN);
    expect(r.calls).toBeLessThanOrEqual(auto.AUTO_OPS_BOUND);
  });

  it('L3: a leave between the confirm and the welcome’s insert leaves nothing stored', async () => {
    await switchOn('welcome');
    const tokens: { confirmToken: string }[] = [];
    await nl.joinList(db(), { email: 'ana@x.example' }, async (a) => (tokens.push(a), true));
    const real = db();
    const hooked = new Proxy(real, {
      get(t, p) {
        if (p !== 'prepare') return Reflect.get(t, p);
        return (sql: string) => {
          if (sql.includes('INSERT OR IGNORE INTO email_sends')) sqlite.exec(`DELETE FROM newsletter_subscribers`);
          return t.prepare(sql);
        };
      },
    });
    expect(await nl.confirmJoin(hooked as D1Database, tokens[0].confirmToken)).toBe('ana@x.example');
    expect(q('SELECT email FROM email_sends')).toEqual([]);
  });

  it('L4: each run’s recipients are found by the order’s, date’s or class’s own index', async () => {
    const auto = await import('@/lib/campaign-auto');
    await switchOn('order_thanks', '2027-01-01 00:00:00', 3);
    await switchOn('class_followup');
    listed('a@x.example');
    order('a@x.example', '2027-01-02 10:00:00');
    const cid = Number(sqlite.prepare(`INSERT INTO classes (slug, name, kind, seats, visible) VALUES ('l4', 'C', 'class', 8, 1) RETURNING id`).all()[0].id);
    const did = Number(sqlite.prepare(`INSERT INTO class_dates (class_id, starts_at, ends_at) VALUES (?, '2027-01-04 10:00:00', '2027-01-04 10:00:00') RETURNING id`).all(cid)[0].id);
    sqlite.prepare(`INSERT INTO bookings (class_id, date_id, name, email, seats, status, pay, token_hash) VALUES (?, ?, 'N', 'a@x.example', 1, 'booked', 'there', 't')`).run(cid, did);
    const crs = Number(sqlite.prepare(`INSERT INTO classes (slug, name, kind, seats, visible) VALUES ('l4c', 'C', 'course', 8, 1) RETURNING id`).all()[0].id);
    sqlite.prepare(`INSERT INTO class_dates (class_id, starts_at, ends_at) VALUES (?, '2027-01-04 10:00:00', '2027-01-04 10:00:00')`).run(crs);
    sqlite.prepare(`INSERT INTO bookings (class_id, date_id, name, email, seats, status, pay, token_hash) VALUES (?, NULL, 'N', 'a@x.example', 1, 'booked', 'there', 'u')`).run(crs);
    const plans: string[] = [];
    const real = db();
    const hooked = new Proxy(real, {
      get(t, p) {
        if (p !== 'prepare') return Reflect.get(t, p);
        return (sql: string) => {
          const st = t.prepare(sql);
          if (!sql.includes('INSERT OR IGNORE INTO email_sends')) return st;
          return new Proxy(st, {
            get(s, k) {
              if (k !== 'bind') return Reflect.get(s, k);
              return (...args: unknown[]) => {
                const select = sql.slice(sql.indexOf('SELECT'));
                plans.push((sqlite.prepare(`EXPLAIN QUERY PLAN ${select}`).all(...(args.slice(1) as never[])) as { detail: string }[]).map((r) => r.detail).join(' | '));
                return s.bind(...args);
              };
            },
          });
        };
      },
    });
    const r = await auto.startDueAutomatics(hooked as D1Database, at('2027-01-05T10:30:00Z'), 48, auto.MAX_TRIGGERS_PER_RUN, true);
    expect(r.started).toBe(3);
    expect(plans).toHaveLength(3);
    expect(plans[0]).toMatch(/SEARCH o USING INTEGER PRIMARY KEY/);
    expect(plans[1]).toMatch(/SEARCH b USING INDEX idx_bookings_date/);
    expect(plans[2]).toMatch(/SEARCH b USING INDEX idx_bookings_class/);
  });
});
