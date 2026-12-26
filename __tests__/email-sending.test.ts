// Email campaigns, step 3 (migration 0091): scheduling on the site's clock (DST edges), repeats, and the hourly run
// (lib/campaign-run.ts): it does nothing while any lock holds; nobody gets an email twice (enqueue once, claim before
// sending, a crash or a retry never re-sends); the hourly cap across every campaign; suppression re-checked right before
// each send; fresh hashed leave tokens in the List-Unsubscribe header and the footer; failures and the 24-hour stop.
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
const flags = vi.hoisted(() => ({ addons: ['newsletters'] as string[], ready: true, sender: null as null | { send: (m: unknown) => Promise<unknown> } }));
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => session }));
vi.mock('@/lib/marketing-todo', async (orig) => ({ ...(await orig<typeof import('@/lib/marketing-todo')>()), ownFlags: async () => ({ addons: flags.addons, boardReportOff: false, ...openShare(new Date()), mailReady: FROM_DOMAIN }) }));
vi.mock('@/lib/hosting-plans', async (orig) => {
  const real = await orig<typeof import('@/lib/hosting-plans')>();
  return { ...real, get ADD_ON_READY() { return { ...real.ADD_ON_READY, newsletters: flags.ready }; } };
});
vi.mock('@/lib/campaign-sender', async (orig) => ({ ...(await orig<typeof import('@/lib/campaign-sender')>()), campaignSender: () => flags.sender }));

const zt = await import('@/lib/zoned-time');
const sched = await import('@/lib/campaign-schedule');
const run = await import('@/lib/campaign-run');
const camp = await import('@/lib/campaigns');
const nl = await import('@/lib/newsletter');
const sup = await import('@/lib/email-suppression');
const signed = await import('@/lib/signed-flags');
const scheduleRoute = await import('@/app/api/admin/email/campaigns/[id]/schedule/route');
const { POST: oneClick } = await import('@/app/api/newsletter/unsubscribe/route');
const { setSiteKey } = await import('@/lib/site');
const sd = await import('@/lib/site-details');
const { showcaseAllows } = await import('@/lib/showcase');
const { hashToken } = await import('@/lib/token-hash');
const stall = await import('@/lib/campaign-stall');
const heldRoute = await import('@/app/api/admin/email/campaigns/[id]/held/route');

const LA = 'America/Los_Angeles';
const SECRET = 'test-auth-secret-'.padEnd(48, 'x');
const ORIGIN = 'https://testclub.example';
const db = () => d1(sqlite);
const q = <T,>(sql: string) => sqlite.prepare(sql).all() as T[];
const GOOD = { subject: 'Spring news', preheader: 'What’s new', blocks: [{ type: 'heading', text: 'Hello' }, { type: 'text', text: 'Fields are green.' }] };

type Sent = { to: string; subject: string; html: string; text: string; headers: Record<string, string> };
let sent: Sent[];
const okSender = { send: async (m: unknown) => (sent.push(m as Sent), { ok: true as const }) };
const env = (over: Record<string, unknown> = {}) => ({ DB: db(), AUTH_SECRET: SECRET, NEXT_PUBLIC_SITE_URL: ORIGIN, ...over });
const deps = (over: Partial<import('@/lib/campaign-run').RunDeps> = {}) => ({ sender: okSender, flags: async (now: Date) => ({ addons: ['newsletters' as const], boardReportOff: false, ...openShare(now), mailReady: FROM_DOMAIN }), ...over });
const at = (iso: string) => new Date(iso);

beforeEach(async () => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  setSiteKey('testclub');
  delete process.env.PREVIEW;
  delete process.env.TRIAL;
  process.env.AUTH_SECRET = SECRET;
  session = { user: { id: '1', role: 'admin' } };
  flags.addons = ['newsletters'];
  flags.ready = true;
  flags.sender = okSender;
  sent = [];
  await sd.saveSiteDetails(db(), { mailingAddress: '12 Main St, Chico, CA 95926' });
  await sd.loadSiteDetails(db(), true);
});
afterEach(() => {
  setSiteKey(undefined);
  delete process.env.AUTH_SECRET;
});

/** Confirmed subscribers, joined at the given UTC times. */
function subscribe(rows: [string, string | null][]) {
  for (const [email, confirmed] of rows) sqlite.prepare('INSERT INTO newsletter_subscribers (email, confirmed_at) VALUES (?, ?)').run(email, confirmed);
}
/** A one-off campaign due at `sendAt` (SQLite UTC form). */
function due(sendAt: string, over: Record<string, unknown> = {}) {
  const id = Number(sqlite.prepare(`INSERT INTO email_campaigns (subject, preheader, blocks_json, status, send_at) VALUES (?, ?, ?, 'scheduled', ?) RETURNING id`).all(GOOD.subject, GOOD.preheader, JSON.stringify(GOOD.blocks), sendAt)[0].id);
  for (const [k, v] of Object.entries(over)) sqlite.prepare(`UPDATE email_campaigns SET ${k} = ? WHERE id = ?`).run(v as string, id);
  return id;
}
const sends = (id: number) => q<{ email: string; status: string; leave_hash: string }>(`SELECT email, status, leave_hash FROM email_sends WHERE campaign_id = ${id} ORDER BY email`);
const campaign = (id: number) => q<Record<string, unknown>>(`SELECT * FROM email_campaigns WHERE id = ${id}`)[0];

describe('times on the site’s clock', () => {
  it('a skipped hour does not exist; a repeated hour is the first one', () => {
    expect(zt.exactLocalToUtc('2027-03-14T02:00', LA)).toBeNull();
    expect(zt.exactLocalToUtc('2027-03-14T02:30', LA)).toBeNull();
    expect(zt.exactLocalToUtc('2027-03-14T03:00', LA)?.toISOString()).toBe('2027-03-14T10:00:00.000Z');
    // 01:30 happens at 08:30Z (PDT) and again at 09:30Z (PST): the first.
    expect(zt.exactLocalToUtc('2027-11-07T01:30', LA)?.toISOString()).toBe('2027-11-07T08:30:00.000Z');
    expect(zt.exactLocalToUtc('2027-01-09T10:00', LA)?.toISOString()).toBe('2027-01-09T18:00:00.000Z');
    expect(zt.exactLocalToUtc('2027-02-30T10:00', LA)).toBeNull();
  });

  it('scheduling refuses a skipped hour, a past or current hour, and more than a year ahead', () => {
    const now = at('2027-03-01T12:00:00Z');
    const c = (local: string, repeat?: string) => sched.checkSchedule({ when: 'later', local, repeat }, LA, now);
    expect(c('2027-03-14T02:00').ok).toBe(false);
    expect(c('2027-02-28T10:00').ok).toBe(false);
    expect(sched.checkSchedule({ when: 'later', local: '2027-03-01T04:00' }, LA, now).ok).toBe(false); // 12:00Z is 04:00 local: now
    expect(c('2028-06-01T10:00').ok).toBe(false);
    expect(c('2027-03-14T10:30').ok).toBe(false); // whole hours only
    expect(c('2027-03-14T10:00', 'daily').ok).toBe(false);
    // Not a real day or hour: its own message, not the clock-change one.
    for (const bad of ['2027-02-30T10:00', '2027-03-14T24:00', '2027-13-01T10:00']) expect(c(bad)).toEqual({ ok: false, error: 'That isn’t a real day and hour. Choose another.' });
    expect((c('2027-03-14T02:00') as { error: string }).error).toMatch(/clocks change/);
    expect(c('2027-11-07T01:00')).toMatchObject({ ok: true, value: { localAt: '2027-11-07T01:00', repeat: 'none' } });
    expect((c('2027-11-07T01:00') as { value: { sendAt: Date } }).value.sendAt.toISOString()).toBe('2027-11-07T08:00:00.000Z');
    expect(sched.checkSchedule({ when: 'now' }, LA, now)).toMatchObject({ ok: true, value: { repeat: 'none', localAt: null } });
    expect(sched.checkSchedule({ when: 'soon' }, LA, now).ok).toBe(false);
  });

  it('repeats count from the anchor: the same wall-clock hour across a clock change, the 31st clamped, a skipped hour moved on', () => {
    // Weekly at 09:00 from Saturday March 6, 2027: across the March 14 change it stays 09:00 local.
    expect(sched.occurrenceUtc('2027-03-06T09:00', 'week', 0, LA)?.toISOString()).toBe('2027-03-06T17:00:00.000Z');
    expect(sched.occurrenceUtc('2027-03-06T09:00', 'week', 2, LA)?.toISOString()).toBe('2027-03-20T16:00:00.000Z');
    // Monthly from January 31: Feb 28, Mar 31, Apr 30 (never drifting to the 28th).
    expect([1, 2, 3].map((n) => sched.occurrenceLocal('2027-01-31T10:00', 'month', n))).toEqual(['2027-02-28T10:00', '2027-03-31T10:00', '2027-04-30T10:00']);
    // Weekly at 02:00 lands on the skipped hour on March 14: it goes at 03:00 instead.
    expect(sched.occurrenceUtc('2027-03-07T02:00', 'week', 1, LA)?.toISOString()).toBe('2027-03-14T10:00:00.000Z');
  });
});

describe('scheduling a draft', () => {
  let id: number;
  const post = (body: unknown, headers: Record<string, string> = { origin: 'http://localhost' }) => {
    const text = JSON.stringify(body);
    return scheduleRoute.POST(new Request(`http://localhost/api/admin/email/campaigns/${id}/schedule`, { method: 'POST', headers: { 'content-type': 'application/json', 'content-length': String(text.length), ...headers }, body: text }), { params: Promise.resolve({ id: String(id) }) });
  };
  const cancel = (headers: Record<string, string> = { origin: 'http://localhost' }) =>
    scheduleRoute.DELETE(new Request(`http://localhost/api/admin/email/campaigns/${id}/schedule`, { method: 'DELETE', headers }), { params: Promise.resolve({ id: String(id) }) });
  beforeEach(async () => {
    id = ((await camp.saveDraft(db(), null, GOOD)) as { id: number }).id;
  });

  it('send now, or a future whole hour (stored as UTC with its local anchor and repeat); cancel only before sending', async () => {
    const later = new Date(Date.now() + 3 * 86_400_000);
    const local = zt.utcToLocalInput(zt.toSql(later), LA).slice(0, 13) + ':00';
    const res = await post({ when: 'later', local, repeat: 'week' });
    expect(res.status).toBe(200);
    expect(campaign(id)).toMatchObject({ status: 'scheduled', local_at: local, repeat: 'week', runs: 0, send_at: zt.toSql(zt.exactLocalToUtc(local, LA)!) });
    expect((await post({ when: 'now' })).status).toBe(409); // only a draft
    expect((await cancel()).status).toBe(200);
    expect(campaign(id)).toMatchObject({ status: 'draft', send_at: null, repeat: 'none' });
    expect((await post({ when: 'now' })).status).toBe(200);
    sqlite.exec(`UPDATE email_campaigns SET status = 'sending' WHERE id = ${id}`);
    expect((await cancel()).status).toBe(409);
    expect(campaign(id).status).toBe('sending');
  });

  it('refuses a past time and a skipped hour', async () => {
    expect((await post({ when: 'later', local: '2020-01-01T10:00' })).status).toBe(400);
    expect((await post({ when: 'later', local: '2027-03-14T02:00' })).status).toBe(400);
    expect(campaign(id).status).toBe('draft');
  });

  it('every lock is checked when scheduling, not only shown', async () => {
    for (const [lock, set, undo] of [
      ['sender', () => (flags.sender = null), () => (flags.sender = okSender)],
      ['addon', () => (flags.addons = []), () => (flags.addons = ['newsletters'])],
      ['addon', () => (flags.ready = false), () => (flags.ready = true)],
      ['preview', () => (process.env.PREVIEW = 'open'), () => delete process.env.PREVIEW],
      ['key', () => delete process.env.AUTH_SECRET, () => (process.env.AUTH_SECRET = SECRET)],
    ] as [string, () => void, () => void][]) {
      set();
      const res = await post({ when: 'now' });
      expect(res.status, lock).toBe(409);
      expect(((await res.json()) as { locks: { id: string }[] }).locks.map((l) => l.id), lock).toEqual([lock]);
      undo();
    }
    expect(campaign(id).status).toBe('draft');
  });

  it('admins only, same origin only, and not on publiSH’s own site', async () => {
    session = null;
    expect((await post({ when: 'now' })).status).toBe(401);
    expect((await cancel()).status).toBe(401);
    session = { user: { id: '1', role: 'admin' } };
    expect((await post({ when: 'now' }, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await cancel({ origin: 'https://evil.example' })).status).toBe(403);
    expect(showcaseAllows(`/api/admin/email/campaigns/${id}/schedule`)).toBe(false);
    setSiteKey('showcase');
    expect((await post({ when: 'now' })).status).toBe(404);
  });
});

describe('the hourly run does nothing while any lock holds', () => {
  it('no sender, no key, no https address, a preview or trial, publiSH, no postal address, no add-on, or no answer from the board', async () => {
    subscribe([['a@x.example', '2027-01-01 00:00:00']]);
    const id = due('2027-01-02 00:00:00');
    const now = at('2027-01-03T00:00:00Z');
    const cases: [string, () => Promise<unknown>][] = [
      ['sender', () => run.runCampaigns(env(), deps({ sender: null, now }))],
      ['key', () => run.runCampaigns(env({ AUTH_SECRET: '' }), deps({ now }))],
      ['origin', () => run.runCampaigns(env({ NEXT_PUBLIC_SITE_URL: 'http://testclub.example' }), deps({ now }))],
      ['preview', () => run.runCampaigns(env({ PREVIEW: 'open' }), deps({ now }))],
      ['trial', () => run.runCampaigns(env({ PREVIEW: 'open', TRIAL: 'live' }), deps({ now }))],
      ['addon', () => run.runCampaigns(env(), deps({ now, flags: async () => ({ addons: [], boardReportOff: false }) }))],
      ['board down', () => run.runCampaigns(env(), deps({ now, flags: async () => { throw new Error('down'); } }))],
      ['not for sale', async () => {
        flags.ready = false;
        try {
          return await run.runCampaigns(env(), deps({ now }));
        } finally {
          flags.ready = true;
        }
      }],
    ];
    const expectLock: Record<string, string> = { sender: 'sender', key: 'key', origin: 'sender', preview: 'preview', trial: 'preview', addon: 'addon', 'board down': 'addon', 'not for sale': 'addon' };
    for (const [why, go] of cases) {
      // Each case as the hour's full run (the one that asks the board).
      sqlite.exec('DELETE FROM email_send_hours');
      const r = (await go()) as { ran: boolean; locks: { id: string }[] };
      expect(r.ran, why).toBe(false);
      expect(r.locks.map((l) => l.id), why).toContain(expectLock[why]);
    }
    setSiteKey('showcase');
    expect((await run.runCampaigns(env(), deps({ now }))).ran).toBe(false);
    setSiteKey('testclub');
    sqlite.exec('DELETE FROM site_details');
    await sd.loadSiteDetails(db(), true);
    expect((await run.runCampaigns(env(), deps({ now }))).ran).toBe(false);
    expect(sent).toEqual([]);
    expect(campaign(id).status).toBe('scheduled');
    expect(q('SELECT 1 FROM email_sends')).toEqual([]);
  });

  it('a site the board says is paused: locked by the pause, not blamed on the records, and nothing sent', async () => {
    subscribe([['a@x.example', '2027-01-01 00:00:00']]);
    const id = due('2027-01-02 00:00:00');
    const r = await run.runCampaigns(env(), deps({ now: at('2027-01-02T00:30:00Z'), flags: async () => ({ addons: ['newsletters'], boardReportOff: false, mailClosed: true }) }));
    expect(r.ran).toBe(false);
    expect((r as { locks: { id: string }[] }).locks.map((l) => l.id)).toEqual(['paused']);
    expect(sent).toEqual([]);
    expect(campaign(id).status).toBe('scheduled');
  });

  it('with no sender it stops before asking the board anything', async () => {
    const asked = vi.fn(async (now: Date) => ({ addons: ['newsletters' as const], boardReportOff: false, ...openShare(now), mailReady: FROM_DOMAIN }));
    await run.runCampaigns(env(), { sender: null, flags: asked });
    expect(asked).not.toHaveBeenCalled();
  });

  it('there is no real sender in step 3', async () => {
    const real = await vi.importActual<typeof import('@/lib/campaign-sender')>('@/lib/campaign-sender');
    expect(real.campaignSender()).toBeNull();
    // With the default (no sender passed), the run asks campaignSender(): null here too.
    flags.sender = null;
    expect((await run.runCampaigns(env(), { flags: async (now: Date) => ({ addons: ['newsletters'], boardReportOff: false, ...openShare(now), mailReady: FROM_DOMAIN }) })).ran).toBe(false);
  });
});

describe('sending a campaign', () => {
  it('to everyone confirmed by its send time, with a fresh hashed leave token in the header and the footer', async () => {
    subscribe([['a@x.example', '2027-01-01 00:00:00'], ['b@x.example', '2027-01-01 12:00:00'], ['late@x.example', '2027-01-02 12:00:00'], ['pending@x.example', null]]);
    const id = due('2027-01-02 00:00:00');
    const r = await run.runCampaigns(env(), deps({ now: at('2027-01-02T00:30:00Z') }));
    expect(r).toMatchObject({ ran: true, started: 1, sent: 2, finished: 1 });
    expect(sent.map((m) => m.to).sort()).toEqual(['a@x.example', 'b@x.example']);
    // The run's recipients were fixed when it started: only those confirmed by then, nobody pending or later.
    expect(sends(id).map((s) => s.email)).toEqual(['a@x.example', 'b@x.example']);
    expect(campaign(id)).toMatchObject({ status: 'sent', sent_count: 2 });
    for (const m of sent) {
      const url = /^<(https:\/\/testclub\.example\/api\/newsletter\/unsubscribe\?token=([\w-]+))>$/.exec(m.headers['List-Unsubscribe'])!;
      expect(url, m.to).not.toBeNull();
      expect(m.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
      expect(m.html).toContain(`href="${url[1]}"`);
      expect(m.text).toContain(url[1]);
      const row = sends(id).find((s) => s.email === m.to)!;
      expect(row).toMatchObject({ status: 'sent', leave_hash: await hashToken(url[2]) });
      expect(JSON.stringify(sends(id))).not.toContain(url[2]);
    }
    // Two tokens, two different links.
    expect(new Set(sent.map((m) => m.headers['List-Unsubscribe'])).size).toBe(2);
  });

  it('the one-click link in a send takes that person off, and the next campaign skips them', async () => {
    subscribe([['a@x.example', '2027-01-01 00:00:00'], ['b@x.example', '2027-01-01 00:00:00']]);
    due('2027-01-02 00:00:00');
    await run.runCampaigns(env(), deps({ now: at('2027-01-02T00:30:00Z') }));
    const link = sent.find((m) => m.to === 'a@x.example')!.headers['List-Unsubscribe'].slice(1, -1);
    const res = await oneClick(new Request(link, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' }));
    expect(res.status).toBe(200);
    // The campaign counts one who left through it.
    const first = q<{ id: number; left_count: number }>(`SELECT id, left_count FROM email_campaigns ORDER BY id LIMIT 1`)[0];
    expect(first.left_count).toBe(1);
    sent = [];
    due('2027-01-03 00:00:00');
    await run.runCampaigns(env(), deps({ now: at('2027-01-03T00:30:00Z') }));
    expect(sent.map((m) => m.to)).toEqual(['b@x.example']);
  });

  it('nobody twice: running again, two runs at once, and a crash after the claim', async () => {
    subscribe([1, 2, 3, 4].map((n) => [`p${n}@x.example`, '2027-01-01 00:00:00'] as [string, string]));
    const id = due('2027-01-02 00:00:00');
    const now = at('2027-01-02T00:30:00Z');
    await Promise.all([run.runCampaigns(env(), deps({ now })), run.runCampaigns(env(), deps({ now }))]);
    await run.runCampaigns(env(), deps({ now }));
    expect(sent.map((m) => m.to).sort()).toEqual(['p1@x.example', 'p2@x.example', 'p3@x.example', 'p4@x.example']);
    expect(campaign(id).sent_count).toBe(4);

    // A crash between the claim and the sender: that row stays 'sending' and is never tried again.
    subscribe([['q1@x.example', '2027-01-01 00:00:00'], ['q2@x.example', '2027-01-01 00:00:00']]);
    const id2 = due('2027-01-04 00:00:00');
    sent = [];
    let first = true;
    const crashing = { send: async (m: unknown) => { if (first) { first = false; throw Object.assign(new Error('worker killed'), { name: 'Killed' }); } return okSender.send(m); } };
    await run.runCampaigns(env(), deps({ now: at('2027-01-04T00:30:00Z'), sender: crashing }));
    sqlite.exec(`UPDATE email_sends SET status = 'sending' WHERE campaign_id = ${id2} AND status = 'failed'`); // as if it died mid-send
    sqlite.exec(`UPDATE email_campaigns SET status = 'sending' WHERE id = ${id2}`);
    await run.runCampaigns(env(), deps({ now: at('2027-01-04T01:30:00Z') }));
    // Six on the list by then; five got it once, the one whose send died mid-way is never tried again.
    expect(sent).toHaveLength(5);
    expect(new Set(sent.map((m) => m.to)).size).toBe(5);
    const stuck = sends(id2).filter((s) => s.status === 'sending');
    expect(stuck).toHaveLength(1);
    expect(sent.map((m) => m.to)).not.toContain(stuck[0].email);
    expect(sends(id2).filter((s) => s.status === 'sent')).toHaveLength(5);
  });

  it('right before each send: someone who left, bounced or stopped being confirmed after the run started gets nothing', async () => {
    subscribe([['stay@x.example', '2027-01-01 00:00:00'], ['left@x.example', '2027-01-01 00:00:00'], ['bounce@x.example', '2027-01-01 00:00:00'], ['unconf@x.example', '2027-01-01 00:00:00']]);
    const id = due('2027-01-02 00:00:00');
    // The run starts and enqueues everyone, but the hour's cap lets nothing out yet.
    await run.runCampaigns(env(), deps({ now: at('2027-01-02T00:30:00Z'), flags: async (now: Date) => ({ addons: ['newsletters'], boardReportOff: false, ...openShare(now), mailReady: FROM_DOMAIN, mailCap: 1 }) }));
    sqlite.exec(`INSERT INTO email_send_hours (hour, n) VALUES ('2027-01-02T01', 0)`);
    sent = [];
    // Between then and the next run:
    sqlite.exec(`UPDATE email_sends SET status = 'queued', sent_at = NULL WHERE campaign_id = ${id}`);
    await nl.removeFromList(db(), 'left@x.example');
    await sup.suppress(db(), 'bounce@x.example', 'bounced', await sup.suppressionKey(SECRET, 'testclub'));
    sqlite.exec(`UPDATE newsletter_subscribers SET confirmed_at = NULL WHERE email = 'unconf@x.example'`);
    await run.runCampaigns(env(), deps({ now: at('2027-01-02T01:30:00Z') }));
    expect(sent.map((m) => m.to)).toEqual(['stay@x.example']);
    expect(sends(id).map((s) => [s.email, s.status])).toEqual([['bounce@x.example', 'skipped'], ['stay@x.example', 'sent'], ['unconf@x.example', 'skipped']]);
  });

  it('every message goes through the header guard: a stored address that isn’t one plain address is never handed to the sender', async () => {
    subscribe([['ok@x.example', '2027-01-01 00:00:00'], ['bad@x.example\r\nbcc: v@y.example', '2027-01-01 00:00:00']]);
    const id = due('2027-01-02 00:00:00');
    await run.runCampaigns(env(), deps({ now: at('2027-01-02T00:30:00Z') }));
    expect(sent.map((m) => m.to)).toEqual(['ok@x.example']);
    expect(sends(id).map((s) => s.status).sort()).toEqual(['failed', 'sent']);
  });

  it('the hourly cap counts every campaign together; the next hour carries on, and "N of M" shows the way', async () => {
    subscribe([1, 2, 3, 4, 5].map((n) => [`p${n}@x.example`, '2027-01-01 00:00:00'] as [string, string]));
    const a = due('2027-01-02 00:00:00');
    const b = due('2027-01-02 00:00:00');
    const capped = deps({ flags: async (now: Date) => ({ addons: ['newsletters'], boardReportOff: false, ...openShare(now), mailReady: FROM_DOMAIN, mailCap: 3 }) });
    await run.runCampaigns(env(), { ...capped, now: at('2027-01-02T00:30:00Z') });
    expect(sent).toHaveLength(3);
    expect(q(`SELECT n FROM email_send_hours WHERE hour = '2027-01-02T00'`)).toEqual([{ n: 3 }]);
    await run.runCampaigns(env(), { ...capped, now: at('2027-01-02T00:34:00Z') });
    expect(sent).toHaveLength(3);
    const listed = (await camp.listCampaigns(db())).find((c) => c.id === a)!;
    expect(listed.progress).toEqual({ done: 3, total: 5 });
    for (const h of ['01', '02', '03']) await run.runCampaigns(env(), { ...capped, now: at(`2027-01-02T${h}:30:00Z`) });
    expect(sent).toHaveLength(10);
    expect(campaign(a).status).toBe('sent');
    expect(campaign(b).status).toBe('sent');
  });

  it('the default cap is 200 an hour, and one run sends at most PER_RUN', async () => {
    subscribe(Array.from({ length: 210 }, (_, n) => [`p${n}@x.example`, '2027-01-01 00:00:00'] as [string, string]));
    due('2027-01-02 00:00:00');
    await run.runCampaigns(env(), deps({ now: at('2027-01-02T00:30:00Z') }));
    // One hourly run can use the whole default cap.
    expect(run.PER_RUN).toBeGreaterThanOrEqual(200);
    expect(sent).toHaveLength(200);
    await run.runCampaigns(env(), deps({ now: at('2027-01-02T00:34:00Z') }));
    expect(sent).toHaveLength(200);
  }, 60_000);
});

/** The database, with `hook` run once right after the first read whose SQL starts with `match` (an interleaving). */
function interleaved(match: string, hook: () => void) {
  const real = d1(sqlite);
  let fired = false;
  return new Proxy(real, {
    get(target, prop) {
      if (prop !== 'prepare') return Reflect.get(target, prop);
      return (sql: string) => {
        const stmt = target.prepare(sql);
        if (fired || !sql.trimStart().startsWith(match)) return stmt;
        const wrap = (s: typeof stmt): typeof stmt =>
          new Proxy(s, {
            get(t, p) {
              if (p === 'bind') return (...args: unknown[]) => wrap(t.bind(...args));
              if (p === 'all' || p === 'first') {
                return async (...args: unknown[]) => {
                  const r = await (t[p] as (...a: unknown[]) => Promise<unknown>)(...args);
                  if (!fired) {
                    fired = true;
                    hook();
                  }
                  return r;
                };
              }
              return Reflect.get(t, p);
            },
          });
        return wrap(stmt);
      };
    },
  });
}

describe('the review’s interleavings (#66)', () => {
  const DUE_READ = "SELECT * FROM email_campaigns WHERE kind = 'campaign' AND status = 'scheduled'";

  it('M1: a run’s recipients are built once; a deleted sent row is never mailed again', async () => {
    subscribe([['a@x.example', '2027-01-01 00:00:00'], ['b@x.example', '2027-01-01 00:00:00']]);
    const id = due('2027-01-02 00:00:00');
    const one = deps({ flags: async (now: Date) => ({ addons: ['newsletters'], boardReportOff: false, ...openShare(now), mailReady: FROM_DOMAIN, mailCap: 1 }) });
    await run.runCampaigns(env(), { ...one, now: at('2027-01-02T00:30:00Z') });
    expect(sent.map((m) => m.to)).toEqual(['a@x.example']);
    sqlite.exec(`DELETE FROM email_sends WHERE campaign_id = ${id} AND status = 'sent'`); // retention, a bounce clean-up…
    await run.runCampaigns(env(), { ...one, now: at('2027-01-02T01:30:00Z') });
    await run.runCampaigns(env(), { ...one, now: at('2027-01-02T02:30:00Z') });
    expect(sent.map((m) => m.to)).toEqual(['a@x.example', 'b@x.example']);
  });

  it('M2: a campaign is never marked sent before its queue exists', async () => {
    subscribe([['a@x.example', '2027-01-01 00:00:00']]);
    // As a concurrent run would see it mid-start: 'sending' with no queue and not started by a batch.
    const id = due('2027-01-02 00:00:00');
    sqlite.exec(`UPDATE email_campaigns SET status = 'sending' WHERE id = ${id}`);
    await run.runCampaigns(env(), deps({ now: at('2027-01-02T00:30:00Z') }));
    expect(campaign(id).status).toBe('sending');
    expect(sent).toEqual([]);
  });

  it('M3: a bounded number of campaigns per run', async () => {
    subscribe([['a@x.example', '2027-01-01 00:00:00']]);
    for (let i = 0; i < run.MAX_CAMPAIGNS_PER_RUN + 2; i++) due('2027-01-02 00:00:00');
    const r = await run.runCampaigns(env(), deps({ now: at('2027-01-02T00:30:00Z') }));
    expect(r).toMatchObject({ started: run.MAX_CAMPAIGNS_PER_RUN, sent: run.MAX_CAMPAIGNS_PER_RUN });
    const r2 = await run.runCampaigns(env(), deps({ now: at('2027-01-02T01:30:00Z') }));
    expect(r2).toMatchObject({ started: 2, sent: 2 });
  });

  it('L4: runs at once can never pass the cap together', async () => {
    subscribe([1, 2, 3, 4, 5, 6].map((n) => [`p${n}@x.example`, '2027-01-01 00:00:00'] as [string, string]));
    due('2027-01-02 00:00:00');
    due('2027-01-02 00:00:00');
    const capped = { ...deps({ flags: async (now: Date) => ({ addons: ['newsletters' as const], boardReportOff: false, ...openShare(now), mailReady: FROM_DOMAIN, mailCap: 2 }) }), now: at('2027-01-02T00:30:00Z') };
    await Promise.all([run.runCampaigns(env(), capped), run.runCampaigns(env(), capped), run.runCampaigns(env(), capped)]);
    expect(sent).toHaveLength(2);
    expect(q(`SELECT n FROM email_send_hours`)).toEqual([{ n: 2 }]);
  });

  it('L5: a one-off rescheduled between the read and the start is not started', async () => {
    subscribe([['a@x.example', '2027-01-01 00:00:00']]);
    const id = due('2027-01-02 00:00:00');
    const moved = interleaved(DUE_READ, () => sqlite.exec(`UPDATE email_campaigns SET send_at = '2027-02-01 00:00:00' WHERE id = ${id}`));
    await run.runCampaigns({ ...env(), DB: moved as D1Database }, deps({ now: at('2027-01-02T00:30:00Z') }));
    expect(campaign(id)).toMatchObject({ status: 'scheduled', send_at: '2027-02-01 00:00:00' });
    expect(q('SELECT 1 FROM email_sends')).toEqual([]);
  });

  it('L5/L6: a repeat called back and rescheduled between the read and the start makes no run; two runs at once make one', async () => {
    subscribe([['a@x.example', '2027-01-01 00:00:00']]);
    const tpl = due('2027-01-02 17:00:00', { repeat: 'week', local_at: '2027-01-02T09:00' });
    // Called back and scheduled again (same runs, same first time, now monthly).
    const resched = interleaved(DUE_READ, () => sqlite.exec(`UPDATE email_campaigns SET repeat = 'month' WHERE id = ${tpl}`));
    await run.runCampaigns({ ...env(), DB: resched as D1Database }, deps({ now: at('2027-01-02T17:30:00Z') }));
    expect(q(`SELECT 1 FROM email_campaigns WHERE parent_id = ${tpl}`)).toEqual([]);
    expect(campaign(tpl)).toMatchObject({ runs: 0, repeat: 'month' });
    // Two runs at once (the next hour: one is its full run, the other a later run): one occurrence, one run, one email.
    const now = at('2027-01-02T18:30:00Z');
    await Promise.all([run.runCampaigns(env(), deps({ now })), run.runCampaigns(env(), deps({ now }))]);
    expect(q(`SELECT 1 FROM email_campaigns WHERE parent_id = ${tpl}`)).toHaveLength(1);
    expect(sent).toHaveLength(1);
  });

  it('L6: another run that makes the occurrence between this run’s read and its batch: still one run', async () => {
    subscribe([['a@x.example', '2027-01-01 00:00:00']]);
    const tpl = due('2027-01-02 17:00:00', { repeat: 'week', local_at: '2027-01-02T09:00' });
    // Exactly what the other run's batch does: move the template on and make the occurrence's run.
    const other = interleaved(DUE_READ, () =>
      sqlite.exec(`UPDATE email_campaigns SET runs = 1, send_at = '2027-01-09 17:00:00' WHERE id = ${tpl};
        INSERT INTO email_campaigns (kind, subject, preheader, blocks_json, status, send_at, started_at, parent_id)
        VALUES ('campaign', 'Spring news', '', '[]', 'sending', '2027-01-02 17:00:00', '2027-01-02 17:30:00', ${tpl});`)
    );
    await run.runCampaigns({ ...env(), DB: other as D1Database }, deps({ now: at('2027-01-02T17:30:00Z') }));
    expect(q(`SELECT 1 FROM email_campaigns WHERE parent_id = ${tpl}`)).toHaveLength(1);
  });

  it('L7: a board answer held too long counts as none', async () => {
    subscribe([['a@x.example', '2027-01-01 00:00:00']]);
    due('2027-01-02 00:00:00');
    const now = at('2027-01-02T00:30:00Z');
    const old = await run.runCampaigns(env(), deps({ now, flagsAt: now.getTime() - run.FLAGS_STALE_MS - 1 }));
    // Stale: as good as no answer, so neither the add-on nor the records count.
    expect(old).toMatchObject({ ran: false, locks: [expect.objectContaining({ id: 'addon' }), expect.objectContaining({ id: 'records' })] });
    // No answer doesn't use up the hour (review #83): the claim is released, so the next 5-minute run is the full run,
    // asks again and, answered now, sends.
    expect(q(`SELECT opened, cap FROM email_send_hours`)).toEqual([{ opened: 0, cap: null }]);
    expect(await run.runCampaigns(env(), deps({ now: at('2027-01-02T00:34:00Z'), flagsAt: now.getTime() - 60_000 }))).toMatchObject({ ran: true, full: true });
  });

  it('review #83: a run that reaches the mail server’s restart window stops sending (nothing claimed)', async () => {
    subscribe([['a@x.example', '2027-01-01 00:00:00'], ['b@x.example', '2027-01-01 00:00:01'], ['c@x.example', '2027-01-01 00:00:02']]);
    due('2027-01-02 00:00:00');
    let t = 1_000_000;
    // Each send takes 10 seconds: from 00:34:45 the third would go at 00:35:05.
    const slow = { send: async (m: unknown) => (sent.push(m as Sent), (t += 10_000), { ok: true as const }) };
    const r = await run.runCampaigns(env(), deps({ now: at('2027-01-02T00:34:45Z'), sender: slow, clock: () => t }));
    expect(r).toMatchObject({ ran: true, sent: 2 });
    expect(sent.map((m) => m.to)).toEqual(['a@x.example', 'b@x.example']);
    expect(q(`SELECT email, status FROM email_sends ORDER BY email`)).toEqual([
      { email: 'a@x.example', status: 'sent' },
      { email: 'b@x.example', status: 'sent' },
      { email: 'c@x.example', status: 'queued' },
    ]);
    expect(q(`SELECT n FROM email_send_hours WHERE hour = '2027-01-02T00'`)).toEqual([{ n: 2 }]);
  });

  it('review #83 LOW: a failed ask releases the hour; a real answer that locks (the add-on off) keeps it closed', async () => {
    subscribe([['a@x.example', '2027-01-02 00:00:00']]);
    due('2027-01-02 00:00:00');
    const failed = await run.runCampaigns(env(), deps({ now: at('2027-01-02T00:30:00Z'), flags: async () => { throw new Error('board down'); } }));
    expect(failed).toMatchObject({ ran: false, locks: [expect.objectContaining({ id: 'addon' }), expect.objectContaining({ id: 'records' })] });
    expect(q(`SELECT opened, cap FROM email_send_hours`)).toEqual([{ opened: 0, cap: null }]);
    expect(await run.runCampaigns(env(), deps({ now: at('2027-01-02T00:34:00Z') }))).toMatchObject({ ran: true, full: true, sent: 1 });
    // The next hour, a real answer without the add-on: locked, and the hour's later runs don't ask again.
    const off = async (now: Date) => ({ addons: [] as never[], boardReportOff: false, ...openShare(now), mailReady: FROM_DOMAIN });
    expect(await run.runCampaigns(env(), deps({ now: at('2027-01-02T01:00:00Z'), flags: off }))).toMatchObject({ ran: false, locks: [expect.objectContaining({ id: 'addon' })] });
    expect(q(`SELECT opened FROM email_send_hours WHERE hour = '2027-01-02T01'`)).toEqual([{ opened: 1 }]);
    expect(await run.runCampaigns(env(), deps({ now: at('2027-01-02T01:05:00Z') }))).toEqual({ ran: false, locks: [], wait: 'closed' });
  });

  it('L7: the Worker remembers when it last had a verified answer, and a failed ask doesn’t refresh it', async () => {
    signed.resetFlagsMemo();
    expect(signed.flagsAnsweredAt()).toBe(0);
    const key = 'k'.repeat(64);
    const answer = async (_url: string, init?: RequestInit) => {
      const nonce = (init?.headers as Record<string, string>)['x-publish-nonce'];
      const body = signed.flagsBody({ addons: ['newsletters'], boardReportOff: false, ...openShare(new Date('2027-01-02T00:30:00Z')), mailReady: FROM_DOMAIN });
      return new Response(body, { headers: { 'x-publish-sig': await signed.signFlagsResponse(key, nonce, body) } });
    };
    await signed.fetchOwnFlags({ key, siteKey: 'testclub' }, 1_000_000, answer as typeof fetch);
    expect(signed.flagsAnsweredAt()).toBe(1_000_000);
    await signed.fetchOwnFlags({ key, siteKey: 'testclub' }, 9_000_000, (async () => { throw new Error('down'); }) as typeof fetch);
    expect(signed.flagsAnsweredAt()).toBe(1_000_000);
    signed.resetFlagsMemo();
  });
});

describe('the second re-review (#66)', () => {
  it('M2 in flight: another run finishing while a send is out does not mark the campaign sent; the requeued address still gets it', async () => {
    subscribe([['a@x.example', '2027-01-01 00:00:00']]);
    const id = due('2027-01-02 00:00:00');
    const now = at('2027-01-02T00:30:00Z');
    let duringB = '';
    // Run A's send is out (the row is 'sending') when run B runs to the end; then A's server says it never took it.
    const slowThenDown = {
      send: async () => {
        await run.runCampaigns(env(), deps({ now }));
        duringB = String(campaign(id).status);
        return { ok: false as const, error: 'unreachable', retryable: true };
      },
    };
    await run.runCampaigns(env(), deps({ now, sender: slowThenDown }));
    expect(duringB).toBe('sending');
    expect(campaign(id).status).toBe('sending');
    await run.runCampaigns(env(), deps({ now: at('2027-01-02T01:30:00Z') }));
    expect(sent.map((m) => m.to)).toEqual(['a@x.example']);
    expect(campaign(id).status).toBe('sent');
  });

  it('M2: a send put back in the queue reopens a campaign that was marked sent meanwhile', async () => {
    subscribe([['a@x.example', '2027-01-01 00:00:00']]);
    const id = due('2027-01-02 00:00:00');
    const down = {
      send: async () => {
        sqlite.exec(`UPDATE email_campaigns SET status = 'sent' WHERE id = ${id}`);
        return { ok: false as const, error: 'unreachable', retryable: true };
      },
    };
    await run.runCampaigns(env(), deps({ now: at('2027-01-02T00:30:00Z'), sender: down }));
    expect(campaign(id).status).toBe('sending');
    await run.runCampaigns(env(), deps({ now: at('2027-01-02T01:30:00Z') }));
    expect(sent.map((m) => m.to)).toEqual(['a@x.example']);
  });

  it('a send that never came back is shown as couldn’t be confirmed, after the hour’s grace', async () => {
    subscribe([['a@x.example', '2027-01-01 00:00:00'], ['b@x.example', '2027-01-01 00:00:00']]);
    const id = due('2027-01-02 00:00:00');
    await run.runCampaigns(env(), deps({ now: at('2027-01-02T00:30:00Z') }));
    sqlite.exec(`UPDATE email_sends SET status = 'sending', sent_at = datetime('now', '-2 hours') WHERE campaign_id = ${id} AND email = 'b@x.example'`);
    sqlite.exec(`UPDATE email_campaigns SET status = 'sent' WHERE id = ${id}`);
    const c = (await camp.getCampaign(db(), id))!;
    expect(c.unconfirmed).toBe(1);
  });

  it('LOW: the worst case stays inside the call budget: 5 campaigns of 40 class cards each', async () => {
    for (let i = 0; i < 40; i++) {
      sqlite.prepare(`INSERT INTO classes (slug, name, kind, seats, visible, price_cents) VALUES (?, ?, 'class', 8, 1, 1000)`).run(`c${i}`, `Class ${i}`);
      sqlite.exec(`INSERT INTO class_dates (class_id, starts_at, ends_at) VALUES (last_insert_rowid(), datetime('now', '+7 days'), datetime('now', '+7 days', '+2 hours'))`);
    }
    // A list short enough that every campaign gets its turn, so all five load their 40 cards and send too.
    subscribe(Array.from({ length: 40 }, (_, n) => [`p${n}@x.example`, '2027-01-01 00:00:00'] as [string, string]));
    // Each campaign its own content (cards are read once per distinct content in a run).
    // (40 blocks at most: a heading and 39 class cards.)
    const blocks = (n: number) => JSON.stringify([{ type: 'heading', text: `Issue ${n}` }, ...Array.from({ length: 39 }, (_, i) => ({ type: 'class', slug: `c${i}` }))]);
    for (let i = 0; i < 5; i++) sqlite.prepare(`INSERT INTO email_campaigns (subject, blocks_json, status, send_at) VALUES ('All classes', ?, 'scheduled', '2027-01-02 00:00:00')`).run(blocks(i));
    let calls = 0;
    let classReads = 0;
    const counted = new Proxy(d1(sqlite), {
      get(target, prop) {
        if (prop === 'batch') return async (s: unknown[]) => (calls++, target.batch(s as never));
        if (prop !== 'prepare') return Reflect.get(target, prop);
        return (sql: string) => {
          if (sql.startsWith('SELECT * FROM classes WHERE slug')) classReads++;
          const wrap = (st: ReturnType<typeof target.prepare>): ReturnType<typeof target.prepare> =>
            new Proxy(st, { get: (t, p) => (p === 'bind' ? (...a: unknown[]) => wrap(t.bind(...a)) : ['first', 'all', 'run'].includes(String(p)) ? (...a: unknown[]) => (calls++, (t[p as 'first'] as (...x: unknown[]) => unknown)(...a)) : Reflect.get(t, p)) });
          return wrap(target.prepare(sql));
        };
      },
    });
    const counting = { send: async (m: unknown) => (calls++, okSender.send(m)) };
    await run.runCampaigns({ ...env(), DB: counted as D1Database }, deps({ now: at('2027-01-02T00:30:00Z'), sender: counting }));
    expect(calls).toBeLessThanOrEqual(1000);
    expect(sent.length).toBeGreaterThan(0);
    // Cards are read only for campaigns that then send: none is read and wasted on one the budget can't serve.
    const served = q<{ n: number }>(`SELECT COUNT(DISTINCT campaign_id) AS n FROM email_sends WHERE status = 'sent'`)[0].n;
    expect(classReads).toBe(served * 39);
  }, 60_000);

  it('a repeat’s occurrence skipped as late says so on the email', async () => {
    const tpl = due('2027-01-02 17:00:00', { repeat: 'week', local_at: '2027-01-02T09:00' });
    await run.runCampaigns(env(), deps({ now: at('2027-01-05T17:30:00Z') }));
    expect((await camp.getCampaign(db(), tpl))!.failNote).toBe(run.repeatLateNote('2027-01-02T09:00'));
    // The next one that goes clears it.
    subscribe([['a@x.example', '2027-01-01 00:00:00']]);
    await run.runCampaigns(env(), deps({ now: at('2027-01-09T17:30:00Z') }));
    expect((await camp.getCampaign(db(), tpl))!.failNote).toBeNull();
  });
});

describe('late and failing', () => {
  it('a one-off that came due more than two days ago (sending was off) goes back to a draft with a plain line, unsent', async () => {
    subscribe([['a@x.example', '2027-01-01 00:00:00']]);
    const id = due('2027-01-02 00:00:00');
    await run.runCampaigns(env(), deps({ now: at('2027-01-04T01:00:00Z') }));
    expect(campaign(id)).toMatchObject({ status: 'draft', send_at: null, fail_note: run.LATE_NOTE });
    expect(sent).toEqual([]);
    expect((await camp.getCampaign(db(), id))!.failNote).toBe(run.LATE_NOTE);
  });

  it('a repeat’s occurrence that late is skipped; the next one goes', async () => {
    subscribe([['a@x.example', '2027-01-01 00:00:00']]);
    const tpl = due('2027-01-02 17:00:00', { repeat: 'week', local_at: '2027-01-02T09:00' });
    await run.runCampaigns(env(), deps({ now: at('2027-01-05T17:30:00Z') }));
    expect(q(`SELECT 1 FROM email_campaigns WHERE parent_id = ${tpl}`)).toEqual([]);
    expect(campaign(tpl)).toMatchObject({ runs: 1, send_at: '2027-01-09 17:00:00' });
    await run.runCampaigns(env(), deps({ now: at('2027-01-09T17:30:00Z') }));
    expect(sent).toHaveLength(1);
  });

  // A campaign stalled partway through (lib/campaign-stall.ts, owner 2026-12-13: "drop only if client paused").
  const answer = (over: Partial<import('@/lib/marketing-todo-items').MarketingFlags> = {}) =>
    deps({ flags: async (now: Date) => ({ addons: ['newsletters'], boardReportOff: false, ...openShare(now), mailReady: FROM_DOMAIN, ...over }) });
  const statuses = (id: number) => sends(id).map((s) => s.status);
  const sendState = () => q<Record<string, unknown>>(`SELECT client_lock_since, last_open_at, tracked_since FROM email_send_state`)[0];

  it('the client pauses the site for more than two days: the people not reached yet are dropped, with a plain line', async () => {
    subscribe([1, 2, 3, 4, 5].map((n) => [`p${n}@x.example`, '2027-01-02 00:00:00'] as [string, string]));
    const id = due('2027-01-02 00:00:00');
    await run.runCampaigns(env(), { ...answer({ mailCap: 2 }), now: at('2027-01-02T01:30:00Z') });
    expect(sent).toHaveLength(2);
    // The board says the site is paused: recorded the first time it is seen, nothing dropped yet.
    const paused = answer({ mailClosed: true, mailReady: undefined, mailCap: undefined, mailDay: undefined });
    expect(await run.runCampaigns(env(), { ...paused, now: at('2027-01-02T02:30:00Z') })).toMatchObject({ ran: false });
    expect(sendState().client_lock_since).toBe('2027-01-02 02:30:00');
    await run.runCampaigns(env(), { ...paused, now: at('2027-01-03T12:30:00Z') });
    expect(sendState().client_lock_since).toBe('2027-01-02 02:30:00');
    expect(statuses(id)).toEqual(['sent', 'sent', 'queued', 'queued', 'queued']);
    // More than two days of it: dropped, the campaign finished with the line.
    await run.runCampaigns(env(), { ...paused, now: at('2027-01-04T03:30:00Z') });
    expect(statuses(id)).toEqual(['sent', 'sent', 'skipped', 'skipped', 'skipped']);
    expect(campaign(id)).toMatchObject({ status: 'sent', fail_note: stall.clientDropNote(3) });
    expect(stall.clientDropNote(3)).toBe('Your site was paused, or Email newsletters was switched off, for more than two days while this was going out, so the 3 people it hadn’t reached yet didn’t get it.');
    // No advice to copy it to everyone again (that would mail the people already reached twice).
    expect(stall.clientDropNote(3)).not.toMatch(/copy/i);
    expect(stall.clientDropNote(1)).toContain('so the one person it hadn’t reached yet');
    // Back open: nothing more goes, and the lock time is cleared.
    await run.runCampaigns(env(), { ...answer(), now: at('2027-01-05T01:30:00Z') });
    expect(sent).toHaveLength(2);
    expect(sendState().client_lock_since).toBeNull();
    // The campaign page shows the line beside the numbers.
    const listed = (await camp.listCampaigns(db())).find((c) => c.id === id)!;
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { createElement } = await import('react');
    const { default: EmailCampaigns } = await import('@/components/admin-ui/EmailCampaigns');
    const html = renderToStaticMarkup(createElement(EmailCampaigns, { initial: [listed], locked: false, products: [], classes: [], timeZone: LA })).replace(/&#x27;|&rsquo;/g, '’');
    expect(html).toContain(`Sent to 2 · bounced 0 · left 0 · ${stall.clientDropNote(3)}`);
  });

  it('the client switches the add-on off for two days: dropped too; a pause shorter than two days drops nothing', async () => {
    subscribe([['a@x.example', '2027-01-02 00:00:00'], ['b@x.example', '2027-01-02 00:00:00']]);
    const id = due('2027-01-02 00:00:00');
    await run.runCampaigns(env(), { ...answer({ mailCap: 1 }), now: at('2027-01-02T01:30:00Z') });
    const off = answer({ addons: [], mailReady: undefined });
    await run.runCampaigns(env(), { ...off, now: at('2027-01-02T02:30:00Z') });
    // Switched back on within two days: the lock time is cleared and the rest goes.
    await run.runCampaigns(env(), { ...answer(), now: at('2027-01-03T02:30:00Z') });
    expect(sent).toHaveLength(2);
    expect(campaign(id)).toMatchObject({ status: 'sent', fail_note: null });
    // Another one, then off for more than two days.
    sqlite.exec(`DELETE FROM email_send_hours`);
    const id2 = due('2027-01-04 00:00:00');
    await run.runCampaigns(env(), { ...answer({ mailCap: 1 }), now: at('2027-01-04T01:30:00Z') });
    await run.runCampaigns(env(), { ...off, now: at('2027-01-04T02:30:00Z') });
    await run.runCampaigns(env(), { ...off, now: at('2027-01-06T03:30:00Z') });
    expect(statuses(id2)).toEqual(['sent', 'skipped']);
    expect(campaign(id2)).toMatchObject({ status: 'sent', fail_note: stall.clientDropNote(1) });
  });

  it('publiSH not answering for 49 hours is not the client: nothing dropped; held for the client to choose', async () => {
    subscribe([1, 2, 3].map((n) => [`p${n}@x.example`, '2027-01-02 00:00:00'] as [string, string]));
    const id = due('2027-01-02 00:00:00');
    await run.runCampaigns(env(), { ...answer({ mailCap: 1 }), now: at('2027-01-02T01:30:00Z') });
    const down = deps({ flags: async () => { throw new Error('down'); } });
    for (const t of ['2027-01-02T02:30:00Z', '2027-01-03T02:30:00Z', '2027-01-04T02:30:00Z']) await run.runCampaigns(env(), { ...down, now: at(t) });
    // Unknown, not the client: no lock time, nothing dropped.
    expect(sendState().client_lock_since).toBeNull();
    expect(statuses(id)).toEqual(['sent', 'queued', 'queued']);
    // publiSH answers again: before anything sends, the campaign is held; its rows stay queued and don't go.
    const r = await run.runCampaigns(env(), { ...answer(), now: at('2027-01-04T03:30:00Z') });
    expect(r).toMatchObject({ ran: true, sent: 0 });
    expect(statuses(id)).toEqual(['sent', 'queued', 'queued']);
    expect(campaign(id)).toMatchObject({ status: 'sending', held_at: '2027-01-04 03:30:00', fail_note: null });
    // Later runs of the hour don't wake up for it either.
    expect(await run.runCampaigns(env(), { ...answer(), now: at('2027-01-04T03:35:00Z') })).toMatchObject({ ran: false, wait: 'idle' });
    // Admin → Email shows it with the two choices.
    const listed = (await camp.listCampaigns(db())).find((c) => c.id === id)!;
    expect(listed).toMatchObject({ held: true, waiting: 2 });
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { createElement } = await import('react');
    const { default: EmailCampaigns } = await import('@/components/admin-ui/EmailCampaigns');
    const html = renderToStaticMarkup(createElement(EmailCampaigns, { initial: [listed], locked: false, products: [], classes: [], timeZone: LA })).replace(/&#x27;|&rsquo;|&#8220;|&#8221;/g, '’');
    expect(html).toContain('2 people still waiting from “Spring news”.');
    expect(html).toContain('>Send the rest</button>');
    expect(html).toContain('>Drop them</button>');
    expect(html).toContain('Waiting for you: 2 people not sent yet');
  });

  it('no share for two days (the warm-up budget) is not the client: held, never “sent to 0”', async () => {
    subscribe([['a@x.example', '2027-01-02 00:00:00'], ['b@x.example', '2027-01-02 00:00:00']]);
    const id = due('2027-01-02 00:00:00');
    // Exactly two days after it started: not yet. Past two days: held.
    for (const t of ['2027-01-02T00:30:00Z', '2027-01-03T00:30:00Z', '2027-01-04T00:30:00Z']) await run.runCampaigns(env(), { ...answer({ mailCap: 0 }), now: at(t) });
    expect(campaign(id).held_at).toBeNull();
    await run.runCampaigns(env(), { ...answer({ mailCap: 0 }), now: at('2027-01-04T01:30:00Z') });
    expect(sent).toEqual([]);
    expect(statuses(id)).toEqual(['queued', 'queued']);
    expect(campaign(id)).toMatchObject({ status: 'sending', held_at: '2027-01-04 01:30:00' });
    // A share again: still held until the client chooses (nothing stale goes out by itself).
    await run.runCampaigns(env(), { ...answer(), now: at('2027-01-04T02:30:00Z') });
    expect(sent).toEqual([]);
  });

  it('“Send the rest”: sends when it can and isn’t held again straight away; logged. A second click is refused', async () => {
    subscribe([['a@x.example', '2027-01-02 00:00:00'], ['b@x.example', '2027-01-02 00:00:00'], ['c@x.example', '2027-01-02 00:00:00']]);
    const id = due('2027-01-02 00:00:00');
    for (const t of ['2027-01-02T00:30:00Z', '2027-01-04T00:30:00Z', '2027-01-04T01:30:00Z']) await run.runCampaigns(env(), { ...answer({ mailCap: 0 }), now: at(t) });
    expect(campaign(id).held_at).not.toBeNull();
    expect(await stall.chooseHeld(db(), id, 'send', 'owner@testclub.example', at('2027-01-04T02:00:00Z'))).toEqual({ ok: true, dropped: 0 });
    expect(campaign(id)).toMatchObject({ held_at: null, released_at: '2027-01-04 02:00:00', held_choice: 'send', held_choice_at: '2027-01-04 02:00:00', held_choice_by: 'owner@testclub.example' });
    expect(await stall.chooseHeld(db(), id, 'send', 'x', at('2027-01-04T02:01:00Z'))).toMatchObject({ ok: false });
    expect(await stall.chooseHeld(db(), id, 'drop', 'x', at('2027-01-04T02:01:00Z'))).toMatchObject({ ok: false });
    // Still no share at the next full run: NOT held again (released less than two days ago), waits for a share.
    await run.runCampaigns(env(), { ...answer({ mailCap: 0 }), now: at('2027-01-04T02:30:00Z') });
    expect(campaign(id).held_at).toBeNull();
    // A share: the rest go.
    await run.runCampaigns(env(), { ...answer(), now: at('2027-01-04T03:30:00Z') });
    expect(sent.map((m) => m.to).sort()).toEqual(['a@x.example', 'b@x.example', 'c@x.example']);
    expect(campaign(id)).toMatchObject({ status: 'sent', fail_note: null });
  });

  it('“Drop them”: the rest skipped, the campaign finished with a plain line, logged', async () => {
    subscribe([['a@x.example', '2027-01-02 00:00:00'], ['b@x.example', '2027-01-02 00:00:00']]);
    const id = due('2027-01-02 00:00:00');
    for (const t of ['2027-01-02T00:30:00Z', '2027-01-04T00:30:00Z', '2027-01-04T01:30:00Z']) await run.runCampaigns(env(), { ...answer({ mailCap: 0 }), now: at(t) });
    expect(await stall.chooseHeld(db(), id, 'drop', 'owner@testclub.example', at('2027-01-04T02:00:00Z'))).toEqual({ ok: true, dropped: 2 });
    expect(statuses(id)).toEqual(['skipped', 'skipped']);
    expect(campaign(id)).toMatchObject({ status: 'sent', held_at: null, held_choice: 'drop', held_choice_by: 'owner@testclub.example', fail_note: stall.chosenDropNote(2) });
    expect(stall.chosenDropNote(2)).toBe('You chose not to send the rest, so the 2 people it hadn’t reached yet didn’t get it.');
    expect(await stall.chooseHeld(db(), id, 'drop', 'x')).toMatchObject({ ok: false });
    // A campaign that isn't held can't be chosen for.
    const other = due('2027-01-05 00:00:00');
    expect(await stall.chooseHeld(db(), other, 'send', 'x')).toMatchObject({ ok: false });
    expect(await stall.chooseHeld(db(), other, 'drop', 'x')).toMatchObject({ ok: false });
  });

  it('the route: admins only, same origin, only send or drop, 409 when not held', async () => {
    subscribe([['a@x.example', '2027-01-02 00:00:00']]);
    const id = due('2027-01-02 00:00:00');
    for (const t of ['2027-01-02T00:30:00Z', '2027-01-04T00:30:00Z', '2027-01-04T01:30:00Z']) await run.runCampaigns(env(), { ...answer({ mailCap: 0 }), now: at(t) });
    const post = (body: unknown, headers: Record<string, string> = { origin: 'http://localhost' }) => {
      const text = JSON.stringify(body);
      return heldRoute.POST(new Request(`http://localhost/api/admin/email/campaigns/${id}/held`, { method: 'POST', headers: { 'content-type': 'application/json', 'content-length': String(text.length), ...headers }, body: text }), { params: Promise.resolve({ id: String(id) }) });
    };
    expect((await post({ choice: 'send' }, { origin: 'https://elsewhere.example' })).status).toBe(403);
    expect((await post({ choice: 'maybe' })).status).toBe(400);
    session = null;
    expect((await post({ choice: 'send' })).status).toBe(401);
    session = { user: { id: '1', role: 'admin', email: 'owner@testclub.example' } };
    expect((await post({ choice: 'drop' })).status).toBe(200);
    expect(campaign(id)).toMatchObject({ held_choice: 'drop', held_choice_by: 'owner@testclub.example' });
    expect((await post({ choice: 'drop' })).status).toBe(409);
  });

  it('a slow campaign under a small share keeps going (a share every hour), and two campaigns go one after the other', async () => {
    subscribe([1, 2, 3, 4].map((n) => [`p${n}@x.example`, '2027-01-02 00:00:00'] as [string, string]));
    const a = due('2027-01-02 00:00:00');
    const b = due('2027-01-02 00:00:00');
    // One a day for 8 days, with a share every day: never held, nothing dropped.
    for (let d = 2; d <= 9; d++) await run.runCampaigns(env(), { ...answer({ mailCap: 1 }), now: at(`2027-01-${String(d).padStart(2, '0')}T01:30:00Z`) });
    expect(sent).toHaveLength(8);
    expect([campaign(a), campaign(b)].map((c) => [c.status, c.held_at, c.fail_note])).toEqual([['sent', null, null], ['sent', null, null]]);
  });

  it('a campaign already in flight when 0121 lands isn’t held for time before tracking started', async () => {
    subscribe([['a@x.example', '2027-01-02 00:00:00']]);
    const id = due('2027-01-02 00:00:00');
    // Started long ago, still queued; the first run after the migration has a share of 0.
    sqlite.exec(`UPDATE email_campaigns SET status = 'sending', started_at = '2026-12-01 00:00:00' WHERE id = ${id}`);
    sqlite.prepare(`INSERT INTO email_sends (campaign_id, email, leave_hash, status) VALUES (?, 'a@x.example', 'queued:x', 'queued')`).run(id);
    await run.runCampaigns(env(), { ...answer({ mailCap: 0 }), now: at('2027-01-10T00:30:00Z') });
    expect(campaign(id).held_at).toBeNull();
    expect(sendState()).toMatchObject({ tracked_since: '2027-01-10 00:30:00', last_open_at: null });
    await run.runCampaigns(env(), { ...answer(), now: at('2027-01-10T01:30:00Z') });
    expect(sent).toHaveLength(1);
  });

  it('P4: publiSH answering with everything off because of its own fault (mailUnchecked) is not the client: nothing dropped', async () => {
    subscribe([['a@x.example', '2027-01-02 00:00:00'], ['b@x.example', '2027-01-02 00:00:00']]);
    const id = due('2027-01-02 00:00:00');
    await run.runCampaigns(env(), { ...answer({ mailCap: 1 }), now: at('2027-01-02T01:30:00Z') });
    // The board's catch-all answer: no add-ons, unchecked.
    const fault = deps({ flags: async () => ({ addons: [], boardReportOff: false, mailUnchecked: true }) });
    for (const t of ['2027-01-02T02:30:00Z', '2027-01-03T02:30:00Z', '2027-01-04T03:30:00Z']) {
      const r = await run.runCampaigns(env(), { ...fault, now: at(t) });
      expect(r).toMatchObject({ ran: false });
    }
    expect(sendState().client_lock_since).toBeNull();
    expect(statuses(id)).toEqual(['sent', 'queued']);
    expect(campaign(id).status).toBe('sending');
  });

  it('P3: a failed check in the middle of a real pause doesn’t reset its clock: two days of pause still drops', async () => {
    subscribe([['a@x.example', '2027-01-02 00:00:00'], ['b@x.example', '2027-01-02 00:00:00']]);
    const id = due('2027-01-02 00:00:00');
    await run.runCampaigns(env(), { ...answer({ mailCap: 1 }), now: at('2027-01-02T01:30:00Z') });
    const paused = answer({ mailClosed: true, mailReady: undefined });
    await run.runCampaigns(env(), { ...paused, now: at('2027-01-02T02:30:00Z') });
    // A failed check (newsletters on, not closed, but unchecked): neither recorded nor cleared.
    await run.runCampaigns(env(), { ...answer({ mailUnchecked: true, mailReady: undefined }), now: at('2027-01-03T02:30:00Z') });
    expect(sendState().client_lock_since).toBe('2027-01-02 02:30:00');
    await run.runCampaigns(env(), { ...paused, now: at('2027-01-04T03:30:00Z') });
    expect(statuses(id)).toEqual(['sent', 'skipped']);
    expect(campaign(id).fail_note).toBe(stall.clientDropNote(1));
  });

  it('an answer held from earlier (not fresh) neither records nor clears the client lock', async () => {
    subscribe([['a@x.example', '2027-01-02 00:00:00']]);
    due('2027-01-02 00:00:00');
    const now = at('2027-01-02T01:30:00Z');
    await run.runCampaigns(env(), { ...answer({ mailClosed: true }), flagsAt: now.getTime() - 60_000, now });
    expect(sendState()?.client_lock_since ?? null).toBeNull();
    await run.runCampaigns(env(), { ...answer({ mailClosed: true }), now: at('2027-01-02T02:30:00Z') });
    expect(sendState().client_lock_since).toBe('2027-01-02 02:30:00');
    await run.runCampaigns(env(), { ...answer(), flagsAt: at('2027-01-02T03:30:00Z').getTime() - 60_000, now: at('2027-01-02T03:30:00Z') });
    expect(sendState().client_lock_since).toBe('2027-01-02 02:30:00');
  });

  it('the real flags ask: only a verified answer this run counts as fresh (none with no key, or publiSH down)', async () => {
    signed.resetFlagsMemo();
    const before = signed.flagsAnswerCount();
    // No REPORT_KEY: the empty answer, never fresh: nothing recorded about the client.
    subscribe([['a@x.example', '2027-01-02 00:00:00']]);
    due('2027-01-02 00:00:00');
    await run.runCampaigns(env(), { sender: okSender, now: at('2027-01-02T01:30:00Z') });
    expect(signed.flagsAnswerCount()).toBe(before);
    expect(sendState()?.client_lock_since ?? null).toBeNull();
  });

  it('P1: a held campaign whose rest goes while it waits (90-day aging) finishes with a line and isn’t shown as waiting', async () => {
    subscribe([['a@x.example', '2027-01-02 00:00:00'], ['b@x.example', '2027-01-02 00:00:00']]);
    const id = due('2027-01-02 00:00:00');
    for (const t of ['2027-01-02T00:30:00Z', '2027-01-04T00:30:00Z', '2027-01-04T01:30:00Z']) await run.runCampaigns(env(), { ...answer({ mailCap: 0 }), now: at(t) });
    expect(campaign(id).held_at).not.toBeNull();
    // The aging skips its queued rows (what lib/retention.ts does after 90 days).
    sqlite.exec(`UPDATE email_sends SET status = 'skipped' WHERE campaign_id = ${id} AND status = 'queued'`);
    await run.runCampaigns(env(), { ...answer({ mailCap: 0 }), now: at('2027-04-10T01:30:00Z') });
    expect(campaign(id)).toMatchObject({ status: 'sent', held_at: null, fail_note: run.HELD_GONE_NOTE });
    const listed = (await camp.listCampaigns(db())).find((c) => c.id === id)!;
    expect(listed).toMatchObject({ held: false, status: 'sent' });
    // Even a finished row that still had held_at set is never shown as waiting.
    sqlite.exec(`UPDATE email_campaigns SET held_at = '2027-01-04 01:30:00' WHERE id = ${id}`);
    expect((await camp.listCampaigns(db())).find((c) => c.id === id)!.held).toBe(false);
  });

  it('P8: “Send the rest” clears an old failing_since, so waiting for a share never turns it into “failed”', async () => {
    subscribe([['a@x.example', '2027-01-02 00:00:00']]);
    const id = due('2027-01-02 00:00:00');
    for (const t of ['2027-01-02T00:30:00Z', '2027-01-04T00:30:00Z', '2027-01-04T01:30:00Z']) await run.runCampaigns(env(), { ...answer({ mailCap: 0 }), now: at(t) });
    sqlite.exec(`UPDATE email_campaigns SET failing_since = '2027-01-01 00:00:00' WHERE id = ${id}`);
    await stall.chooseHeld(db(), id, 'send', 'owner@testclub.example', at('2027-01-04T02:00:00Z'));
    expect(campaign(id).failing_since).toBeNull();
    await run.runCampaigns(env(), { ...answer({ mailCap: 0 }), now: at('2027-01-05T02:30:00Z') });
    expect(campaign(id)).toMatchObject({ status: 'sending', fail_note: null });
    expect(statuses(id)).toEqual(['queued']);
  });

  it('a database without migration 0121: nothing held or dropped, sending as before', async () => {
    sqlite.exec(`DROP TABLE email_send_state`);
    for (const col of ['held_choice_by', 'held_choice_at', 'held_choice', 'released_at', 'held_at']) sqlite.exec(`ALTER TABLE email_campaigns DROP COLUMN ${col}`);
    subscribe([['a@x.example', '2027-01-02 00:00:00'], ['b@x.example', '2027-01-02 00:00:00']]);
    const id = due('2027-01-02 00:00:00');
    await run.runCampaigns(env(), { ...answer({ mailCap: 1 }), now: at('2027-01-02T00:30:00Z') });
    await run.runCampaigns(env(), { ...answer({ mailClosed: true }), now: at('2027-01-02T01:30:00Z') });
    await run.runCampaigns(env(), { ...answer({ mailClosed: true }), now: at('2027-01-05T01:30:00Z') });
    expect(statuses(id)).toEqual(['sent', 'queued']);
    await run.runCampaigns(env(), { ...answer(), now: at('2027-01-05T02:30:00Z') });
    expect(await run.runCampaigns(env(), { ...answer(), now: at('2027-01-05T02:35:00Z') })).toMatchObject({ ran: false });
    expect(sent).toHaveLength(2);
    expect((await camp.listCampaigns(db())).find((c) => c.id === id)).toMatchObject({ held: false, status: 'sent' });
  });

  it('the same refusal again and again stops the run for the hour', async () => {
    subscribe(Array.from({ length: 15 }, (_, n) => [`p${n}@x.example`, '2027-01-01 00:00:00'] as [string, string]));
    const id = due('2027-01-02 00:00:00');
    let tries = 0;
    const refusing = { send: async () => (tries++, { ok: false as const, error: 'relay denied' }) };
    await run.runCampaigns(env(), deps({ now: at('2027-01-02T00:30:00Z'), sender: refusing }));
    expect(tries).toBe(run.SAME_FAILURE_STOP);
    expect(campaign(id)).toMatchObject({ status: 'sending', failing_since: '2027-01-02 00:30:00' });
  });
});

describe('when the server fails', () => {
  it('a message the server never took goes back in the queue, and the run stops for this hour', async () => {
    subscribe([['a@x.example', '2027-01-01 00:00:00'], ['b@x.example', '2027-01-01 00:00:00']]);
    const id = due('2027-01-02 00:00:00');
    const tries: string[] = [];
    const down = { send: async (m: unknown) => (tries.push((m as Sent).to), { ok: false as const, error: 'unreachable', retryable: true }) };
    await run.runCampaigns(env(), deps({ now: at('2027-01-02T00:30:00Z'), sender: down }));
    expect(tries).toHaveLength(1);
    expect(sends(id).map((s) => s.status)).toEqual(['queued', 'queued']);
    expect(campaign(id)).toMatchObject({ status: 'sending', failing_since: '2027-01-02 00:30:00' });
    expect(q(`SELECT n FROM email_send_hours`)).toEqual([{ n: 0 }]);
    await run.runCampaigns(env(), deps({ now: at('2027-01-02T01:30:00Z') }));
    expect(sent.map((m) => m.to).sort()).toEqual(['a@x.example', 'b@x.example']);
    expect(campaign(id)).toMatchObject({ status: 'sent', failing_since: null });
  });

  it('after a day of that, the run is marked failed with one plain line; nobody gets it twice', async () => {
    subscribe([['a@x.example', '2027-01-01 00:00:00']]);
    const id = due('2027-01-02 00:00:00');
    const down = { send: async () => ({ ok: false as const, error: 'unreachable', retryable: true }) };
    await run.runCampaigns(env(), deps({ now: at('2027-01-02T00:30:00Z'), sender: down }));
    await run.runCampaigns(env(), deps({ now: at('2027-01-03T00:00:00Z'), sender: down }));
    expect(campaign(id).status).toBe('sending');
    await run.runCampaigns(env(), deps({ now: at('2027-01-03T01:00:00Z'), sender: down }));
    expect(campaign(id)).toMatchObject({ status: 'failed', fail_note: run.FAILED_NOTE });
    await run.runCampaigns(env(), deps({ now: at('2027-01-03T02:30:00Z') }));
    expect(sent).toEqual([]);
  });

  it('a message the server refused for good is marked failed and the others carry on', async () => {
    subscribe([['a@x.example', '2027-01-01 00:00:00'], ['b@x.example', '2027-01-01 00:00:00']]);
    const id = due('2027-01-02 00:00:00');
    const picky = { send: async (m: unknown) => ((m as Sent).to === 'a@x.example' ? { ok: false as const, error: 'mailbox unknown' } : okSender.send(m)) };
    await run.runCampaigns(env(), deps({ now: at('2027-01-02T00:30:00Z'), sender: picky }));
    expect(sends(id).map((s) => [s.email, s.status])).toEqual([['a@x.example', 'failed'], ['b@x.example', 'sent']]);
    expect(campaign(id).status).toBe('sent');
  });
});

describe('repeating campaigns', () => {
  it('each occurrence is its own run; the template moves on; missed ones are skipped, not sent in a burst', async () => {
    subscribe([['a@x.example', '2027-01-01 00:00:00']]);
    // Weekly at 09:00 Los Angeles from Saturday January 2, 2027 (17:00Z).
    const tpl = due('2027-01-02 17:00:00', { repeat: 'week', local_at: '2027-01-02T09:00' });
    await run.runCampaigns(env(), deps({ now: at('2027-01-02T17:30:00Z') }));
    const runs = () => q<{ id: number; status: string; send_at: string; parent_id: number }>(`SELECT id, status, send_at, parent_id FROM email_campaigns WHERE parent_id = ${tpl} ORDER BY id`);
    expect(runs()).toEqual([expect.objectContaining({ status: 'sent', send_at: '2027-01-02 17:00:00' })]);
    expect(campaign(tpl)).toMatchObject({ status: 'scheduled', runs: 1, send_at: '2027-01-09 17:00:00' });
    expect(sent).toHaveLength(1);
    // Three weeks pass with no run (locked): only the latest due occurrence goes.
    await run.runCampaigns(env(), deps({ now: at('2027-01-30T18:00:00Z') }));
    expect(runs().map((r) => r.send_at)).toEqual(['2027-01-02 17:00:00', '2027-01-30 17:00:00']);
    expect(campaign(tpl)).toMatchObject({ runs: 5, send_at: '2027-02-06 17:00:00' });
    expect(sent).toHaveLength(2);
    // Calling the repeat back stops future runs; the runs already made stay.
    expect(await camp.cancelSchedule(db(), tpl)).toBe(true);
    await run.runCampaigns(env(), deps({ now: at('2027-02-06T18:00:00Z') }));
    expect(runs()).toHaveLength(2);
  });

  it('a run already sending is not called back by cancelling the repeat', async () => {
    subscribe([1, 2, 3].map((n) => [`p${n}@x.example`, '2027-01-01 00:00:00'] as [string, string]));
    const tpl = due('2027-01-02 17:00:00', { repeat: 'month', local_at: '2027-01-02T09:00' });
    await run.runCampaigns(env(), deps({ now: at('2027-01-02T17:30:00Z'), flags: async (now: Date) => ({ addons: ['newsletters'], boardReportOff: false, ...openShare(now), mailReady: FROM_DOMAIN, mailCap: 1 }) }));
    await camp.cancelSchedule(db(), tpl);
    await run.runCampaigns(env(), deps({ now: at('2027-01-02T18:30:00Z') }));
    expect(sent).toHaveLength(3);
  });
});

describe('the owner-set cap', () => {
  it('travels in the signed flags, bounded; absent means the default', () => {
    expect(signed.readFlags(JSON.parse(signed.flagsBody({ addons: ['newsletters'], boardReportOff: false, ...openShare(new Date('2027-01-02T00:30:00Z')), mailReady: FROM_DOMAIN, mailCap: 500 })))).toEqual({ addons: ['newsletters'], boardReportOff: false, ...openShare(new Date('2027-01-02T00:30:00Z')), mailReady: FROM_DOMAIN, mailCap: 500 });
    // A share of 0 is real (no budget for it this hour): kept, so the site sends nothing.
    expect(signed.readFlags({ addons: [], mailCap: 0 }).mailCap).toBe(0);
    for (const bad of [-1, 2001, 5001, 1.5, '300', null]) expect(signed.readFlags({ addons: [], mailCap: bad }).mailCap, String(bad)).toBeUndefined();
    expect(signed.readFlags({ addons: [] })).toEqual({ addons: [], boardReportOff: false });
  });

  it('publiSH reads it from the board’s row', async () => {
    const { marketingFlagsFor } = await import('@/lib/marketing');
    sqlite.exec(`INSERT INTO marketing_clients (site_key, enabled, report_email, notes, own_mail, mail_cap) VALUES ('testclub', 1, '', '', 1, 400)`);
    // The own mail server alone doesn't unlock newsletters (2026-12-12): only the Email newsletters add-on does.
    expect(await marketingFlagsFor(db(), 'testclub')).toEqual({ addons: ['mail'], boardReportOff: false });
    sqlite.exec(`UPDATE marketing_clients SET newsletters = 1, own_mail = 0`);
    // No mail records on the board for it: not ready (lib/site-mail.ts sendingRecordsGreen), so no hourly number either
    // (its share of the shared budget: __tests__/newsletters-addon.test.tsx).
    expect(await marketingFlagsFor(db(), 'testclub')).toEqual({ addons: ['newsletters'], boardReportOff: false });
  });
});
