// Email campaigns, step 6 (migration 0096): send records keep the address 90 days and their leave links keep working; the
// privacy policy names who sends and says the emails carry no tracking; the board's cap card (200 / 500 / 1,000 / 2,000);
// and the run every 5 minutes that reaches caps above 200 (owner, 2026-12-12). Made-up sites only.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import { TEST_LEDGER_SQL } from './helpers/test-sites';
// The fake senders here carry no From, so the run sends From the site's emailFrom (orders@lefthanddev.com): the board's
// records-green answer names that domain.
const FROM_DOMAIN = 'lefthanddev.com';
// The board always sends a green domain with its hour and day shares, each stamped for the UTC hour and day it is for
// (the run passes its own time); a test that isn't about the shares gets room.
const openShare = (now: Date) => ({ mailCap: 200, mailHourFor: now.toISOString().slice(0, 13), mailDay: 100000, mailDayFor: now.toISOString().slice(0, 10) });

let sqlite: DatabaseSync;
let cookieHeader = '';
const flags = vi.hoisted(() => ({ ready: true, sender: null as null | object }));
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => null }));
vi.mock('next/headers', () => ({ headers: async () => new Headers(cookieHeader ? { cookie: cookieHeader } : {}) }));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('@/lib/hosting-plans', async (orig) => {
  const real = await orig<typeof import('@/lib/hosting-plans')>();
  return { ...real, get ADD_ON_READY() { return { ...real.ADD_ON_READY, newsletters: flags.ready }; } };
});
vi.mock('@/lib/campaign-sender', async (orig) => ({ ...(await orig<typeof import('@/lib/campaign-sender')>()), campaignSender: () => flags.sender }));

const retention = await import('@/lib/retention');
const nl = await import('@/lib/newsletter');
const sup = await import('@/lib/email-suppression');
const acct = await import('@/lib/account-deletion');
const run = await import('@/lib/campaign-run');
const mk = await import('@/lib/marketing');
const items = await import('@/lib/marketing-todo-items');
const signed = await import('@/lib/signed-flags');
const owner = await import('@/lib/publish-owner');
const kinds = await import('@/lib/privacy-kinds');
const { PrivacyBody, loadPrivacyData } = await import('@/components/policies/PrivacyBody');
const { getSitePolicy } = await import('@/lib/privacy-policy');
const marketingRoute = await import('@/app/api/publish/owner/marketing/route');
const { default: MarketingBoard } = await import('@/components/owner/MarketingBoard');
const { setSiteKey } = await import('@/lib/site');
const sd = await import('@/lib/site-details');
const { hashToken } = await import('@/lib/token-hash');

const SECRET = 'test-auth-secret-'.padEnd(48, 'x');
const SESSION = 's'.repeat(48);
const db = () => d1(sqlite);
const q = <T,>(sql: string) => sqlite.prepare(sql).all() as T[];

beforeEach(async () => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  setSiteKey('testclub');
  delete process.env.PREVIEW;
  delete process.env.TRIAL;
  process.env.AUTH_SECRET = SECRET;
  flags.ready = true;
  flags.sender = null;
  await sd.saveSiteDetails(db(), { mailingAddress: '12 Main St, Chico, CA 95926' });
  await sd.loadSiteDetails(db(), true);
});
afterEach(() => {
  vi.unstubAllEnvs();
  setSiteKey(undefined);
  delete process.env.AUTH_SECRET;
  cookieHeader = '';
});

const fp = async (email: string) => `fp:${await sup.fingerprint(email)}`;
const listed = (email: string) => sqlite.prepare(`INSERT INTO newsletter_subscribers (email, confirmed_at) VALUES (?, datetime('now', '-200 days'))`).run(email);
function campaign(subject = 'News') {
  return Number(
    sqlite.prepare(`INSERT INTO email_campaigns (kind, subject, preheader, blocks_json, status, send_at, started_at) VALUES ('campaign', ?, '', '[{"type":"text","text":"x"}]', 'sent', datetime('now'), datetime('now')) RETURNING id`).all(subject)[0].id
  );
}
/** A send row with a known leave token, `ago` days old. */
async function sendRow(cid: number, email: string, ago: number, status = 'sent') {
  const token = `tok-${email}-${cid}`.padEnd(40, 'z');
  sqlite
    .prepare(`INSERT INTO email_sends (campaign_id, email, leave_hash, status, created_at, sent_at) VALUES (?, ?, ?, ?, datetime('now', ?), CASE WHEN ? = 'queued' THEN NULL ELSE datetime('now', ?) END)`)
    .run(cid, email, await hashToken(token), status, `-${ago} days`, status, `-${ago} days`);
  return token;
}

describe('send records keep the address 90 days', () => {
  it('older records get the fingerprint in place of the address; status, leave link and totals stay; newer ones and the list keep theirs', async () => {
    listed('a@x.example');
    const c1 = campaign();
    const c2 = campaign();
    sqlite.exec(`UPDATE email_campaigns SET sent_count = 2 WHERE id = ${c1}`);
    await sendRow(c1, 'a@x.example', 100);
    await sendRow(c1, 'b@x.example', 91, 'bounced');
    await sendRow(c2, 'a@x.example', 10);
    const before = q<{ leave_hash: string }>(`SELECT leave_hash FROM email_sends ORDER BY id`);
    expect(await retention.ageSendRecords(db(), SECRET)).toBe(2);
    expect(q(`SELECT campaign_id, email, status FROM email_sends ORDER BY id`)).toEqual([
      { campaign_id: c1, email: await fp('a@x.example'), status: 'sent' },
      { campaign_id: c1, email: await fp('b@x.example'), status: 'bounced' },
      { campaign_id: c2, email: 'a@x.example', status: 'sent' },
    ]);
    expect(q(`SELECT leave_hash FROM email_sends ORDER BY id`)).toEqual(before);
    expect(q(`SELECT email, email_hash FROM newsletter_subscribers`)).toEqual([{ email: 'a@x.example', email_hash: (await fp('a@x.example')).slice(3) }]);
    expect(q(`SELECT sent_count FROM email_campaigns WHERE id = ${c1}`)).toEqual([{ sent_count: 2 }]);
    // Nothing more to do the next day.
    expect(await retention.ageSendRecords(db(), SECRET)).toBe(0);
  });

  it('a row still queued after 90 days can never go: it is skipped and aged; a recent queued one is untouched', async () => {
    listed('a@x.example');
    const c = campaign();
    await sendRow(c, 'a@x.example', 95, 'queued');
    const c2 = campaign();
    await sendRow(c2, 'a@x.example', 1, 'queued');
    await retention.ageSendRecords(db(), SECRET);
    expect(q(`SELECT email, status FROM email_sends ORDER BY id`)).toEqual([
      { email: await fp('a@x.example'), status: 'skipped' },
      { email: 'a@x.example', status: 'queued' },
    ]);
  });

  it('without a fingerprint key nothing is aged (never replaced by something unkeyed), and the purge goes on', async () => {
    const c = campaign();
    await sendRow(c, 'a@x.example', 100);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    delete process.env.AUTH_SECRET;
    expect(await retention.ageSendRecords(db(), '')).toBe(0);
    expect(q(`SELECT email FROM email_sends`)).toEqual([{ email: 'a@x.example' }]);
    expect(errors.mock.calls.map((c) => String(c[0])).join(' ')).toContain('not aged');
    errors.mockRestore();
    process.env.AUTH_SECRET = SECRET;
    // The daily purge passes the Worker's secret.
    expect((await retention.purgeExpiredData(db(), { secret: SECRET })).emailSends).toBe(1);
    expect(q(`SELECT email FROM email_sends`)).toEqual([{ email: await fp('a@x.example') }]);
  });

  it('many addresses: in batches, all of them, within the day’s bound', async () => {
    const c = campaign();
    const n = retention.SEND_AGE_PER_BATCH * 2 + 7;
    for (let i = 0; i < n; i++) await sendRow(c, `p${i}@x.example`, 100);
    let batches = 0;
    const real = db();
    const counted = new Proxy(real, { get: (t, p) => (p === 'batch' ? (st: never) => (batches++, t.batch(st)) : Reflect.get(t, p)) });
    expect(await retention.ageSendRecords(counted as D1Database, SECRET)).toBe(n);
    expect(batches).toBe(3);
    expect(q(`SELECT COUNT(*) AS n FROM email_sends WHERE email NOT LIKE 'fp:%'`)).toEqual([{ n: 0 }]);
  });

  it('an older aged row of the same address in the same campaign never blocks the batch', async () => {
    const c = campaign();
    const aged = await fp('a@x.example');
    sqlite.prepare(`INSERT INTO email_sends (campaign_id, email, leave_hash, status, sent_at) VALUES (?, ?, 'old', 'sent', datetime('now', '-400 days'))`).run(c, aged);
    await sendRow(c, 'a@x.example', 100);
    await sendRow(campaign(), 'b@x.example', 100);
    expect(await retention.ageSendRecords(db(), SECRET)).toBe(2);
    expect(q(`SELECT COUNT(*) AS n FROM email_sends WHERE email NOT LIKE 'fp:%'`)).toEqual([{ n: 0 }]);
  });
});

describe('old leave links keep working', () => {
  it('leaving through an aged email’s link: suppressed, off the list, every send row gone, counted once', async () => {
    listed('a@x.example');
    listed('b@x.example');
    const c1 = campaign();
    const c2 = campaign();
    const old = await sendRow(c1, 'a@x.example', 100);
    await sendRow(c2, 'a@x.example', 5);
    await sendRow(c2, 'b@x.example', 5);
    await retention.ageSendRecords(db(), SECRET);
    expect(await nl.leaveBySend(db(), old)).toBe(true);
    expect(q(`SELECT email FROM newsletter_subscribers`)).toEqual([{ email: 'b@x.example' }]);
    expect(q(`SELECT email FROM email_sends`)).toEqual([{ email: 'b@x.example' }]);
    expect(await sup.suppressedReason(db(), await sup.fingerprint('a@x.example'))).toBe('left');
    expect(q(`SELECT left_count FROM email_campaigns WHERE id = ${c1}`)).toEqual([{ left_count: 1 }]);
    expect(await nl.leaveBySend(db(), old)).toBe(false);
  });

  it('works when the list row learned its fingerprint on confirming (no aging needed first)', async () => {
    const tokens: { confirmToken: string }[] = [];
    await nl.joinList(db(), { email: 'Ana@X.example' }, async (a) => (tokens.push(a), true));
    await nl.confirmJoin(db(), tokens[0].confirmToken);
    expect(q(`SELECT email_hash FROM newsletter_subscribers`)).toEqual([{ email_hash: (await fp('ana@x.example')).slice(3) }]);
    const c = campaign();
    const token = 'aged-link'.padEnd(40, 'q');
    sqlite.prepare(`INSERT INTO email_sends (campaign_id, email, leave_hash, status) VALUES (?, ?, ?, 'sent')`).run(c, await fp('ana@x.example'), await hashToken(token));
    expect(await nl.leaveBySend(db(), token)).toBe(true);
    expect(q(`SELECT 1 FROM newsletter_subscribers`)).toEqual([]);
  });

  it('leaving by the list link, being removed, bouncing or deleting your data takes the aged rows too', async () => {
    for (const how of ['remove', 'delete'] as const) {
      listed('a@x.example');
      await sendRow(campaign(), 'a@x.example', 100);
      await retention.ageSendRecords(db(), SECRET);
      expect(q(`SELECT COUNT(*) AS n FROM email_sends`), how).toEqual([{ n: 1 }]);
      if (how === 'remove') expect(await nl.removeFromList(db(), 'a@x.example')).toBe(true);
      else expect(await acct.deleteDataByEmail(db(), 'a@x.example')).toMatchObject({ ok: true });
      expect(q(`SELECT 1 FROM email_sends`), how).toEqual([]);
    }
  });
});

describe('the privacy policy', () => {
  const page = async () => renderToStaticMarkup(PrivacyBody(await loadPrivacyData(db(), await getSitePolicy(db()), null)));

  it('without the site sending: the generic email service; no tracking line and no send records (none exist)', async () => {
    listed('a@x.example');
    // The list turned on before the mail part last changed. Without this, the list turns on "today" (lib/newsletter-policy.ts
    // dates the policy by it), and the date below held only on the day the test was written (failing from 2026-12-13 on).
    sqlite.prepare(`INSERT INTO newsletter_state (id, is_on, changed_at) VALUES (1, 1, '2026-12-01')`).run();
    const html = await page();
    expect(html).toContain('<strong>An email service</strong>');
    expect(html).not.toContain(kinds.OWN_MAIL_SERVER);
    expect(html).not.toContain('no tracking');
    // Gated on the site sending (review #80): a site that never sends keeps no send records.
    expect(html).not.toContain('the record keeps the fingerprint of your address instead of the address');
    expect(html).toContain('When you leave, we keep only the fingerprint of your address described above, with no expiry.');
    expect(html).toContain(kinds.policyDate(kinds.MAIL_PART_UPDATED));
  });

  it('with the Email newsletters add-on and a sender: names Left Hand Dev’s mail server and says there is no tracking', async () => {
    listed('a@x.example');
    flags.sender = { send: async () => ({ ok: true }) };
    // The sender is our own mail server (MAIL_JMAP_URL's host).
    vi.stubEnv('MAIL_JMAP_URL', 'https://smtp.lefthanddev.com/jmap/');
    vi.stubEnv('MAIL_SEND_TOKEN', 't'.repeat(24));
    vi.stubEnv('MAIL_FROM', 'news@news.testclub.example');
    const html = await page();
    expect(html).toContain('90 days after it was sent, the record keeps the fingerprint of your address instead of the address, so the leave link in that email still works');
    expect(html).toContain(`<strong>${kinds.OWN_MAIL_SERVER}</strong>: only if you join our email list, and only to send you those emails.`);
    expect(html).not.toContain('<strong>An email service</strong>');
    expect(html).toContain('Our emails have no tracking: we don&#x27;t see whether you open them or which links you click.'.replace('&#x27;', '’'));
    // A sender that isn't our own mail server: the site still sends (no tracking, its records), but it isn't named ours.
    vi.stubEnv('MAIL_JMAP_URL', 'https://mail.elsewhere.example/jmap/');
    const other = await page();
    expect(other).not.toContain(kinds.OWN_MAIL_SERVER);
    expect(other).toContain('<strong>An email service</strong>');
    expect(other).toContain('no tracking');
    expect(other).toContain('the record keeps the fingerprint of your address instead of the address');
    // Not for sale yet: the generic line, whatever is set up.
    vi.stubEnv('MAIL_JMAP_URL', 'https://smtp.lefthanddev.com/jmap/');
    flags.ready = false;
    expect(await page()).toContain('<strong>An email service</strong>');
  });

  it('a site that has ever sent keeps the 90-day sentence, even with no sender set up now (its records still age)', async () => {
    listed('a@x.example');
    const c = campaign();
    await sendRow(c, 'a@x.example', 3);
    const html = await page();
    expect(html).toContain('the record keeps the fingerprint of your address instead of the address');
    // But it isn't named ours, and there's no tracking line, without a sender.
    expect(html).not.toContain(kinds.OWN_MAIL_SERVER);
    expect(html).not.toContain('no tracking');
  });

  it('no list, no email part at all', async () => {
    flags.sender = { send: async () => ({ ok: true }) };
    const html = await page();
    expect(html).not.toContain(kinds.OWN_MAIL_SERVER);
    expect(html).not.toContain('no tracking');
  });

  it('the campaign emails themselves carry no tracking: no pixel, no utm tags, links straight to the site', async () => {
    const { renderCampaign } = await import('@/lib/campaign-blocks');
    const email = renderCampaign(
      { subject: 'Hi', preheader: '', blocks: [{ type: 'heading', text: 'Hi' }, { type: 'button', label: 'Shop', href: '/shop' }, { type: 'image', src: '/images/a.jpg', alt: '' }] },
      { origin: 'https://testclub.example', siteName: 'Club', leaveUrl: 'https://testclub.example/api/newsletter/unsubscribe?token=t', pieces: {}, classes: {} } as never
    );
    expect(email.html).not.toMatch(/utm_|[?&]src=|width="1" height="1"|pixel|track/i);
    // Only the leave link carries a query: every other link is a plain address on the site (or its support email).
    const hrefs = [...email.html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
    expect(hrefs.filter((h) => h.includes('?') && !h.startsWith('https://testclub.example/api/newsletter/unsubscribe?token='))).toEqual([]);
  });
});

describe('the board’s cap card', () => {
  const ORIGIN = 'https://publish.lefthanddev.com';
  const post = (body: Record<string, string>) =>
    marketingRoute.POST(new Request(`${ORIGIN}/api/publish/owner/marketing`, { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/x-www-form-urlencoded', cookie: cookieHeader }, body: new URLSearchParams(body) }));
  beforeEach(async () => {
    sqlite.exec(TEST_LEDGER_SQL);
    setSiteKey('showcase');
    vi.stubEnv('PUBLISH_OWNER_SESSION_SECRET', SESSION);
    cookieHeader = (await owner.ownerSessionCookie({ email: 'owner@example.com', name: 'Owner' }, SESSION)).split(';')[0];
  });

  it('only the four steps, only with Email newsletters for sale and on; the board keeps it for the share', async () => {
    expect(items.MAIL_CAP_STEPS).toEqual([200, 500, 1000, 2000]);
    // Off for this client: refused, nothing saved (and no row made).
    expect((await post({ site: 'testcandles', action: 'mailcap', cap: '500' })).headers.get('location')).toContain('error=mailcap');
    expect(q('SELECT * FROM marketing_clients')).toEqual([]);
    // The own mail server alone isn't enough (2026-12-12: newsletters are their own add-on).
    await mk.saveClient(db(), 'testcandles', { ownMail: true });
    expect((await post({ site: 'testcandles', action: 'mailcap', cap: '500' })).headers.get('location')).toContain('error=mailcap');
    await mk.saveClient(db(), 'testcandles', { ownMail: false, newsletters: true });
    for (const cap of ['300', '5000', '0', '2000.5', 'lots', '']) expect((await post({ site: 'testcandles', action: 'mailcap', cap })).headers.get('location'), cap).toContain('error=mailcap');
    expect((await post({ site: 'testcandles', action: 'mailcap', cap: '1000' })).headers.get('location')).toContain('did=mailcap');
    expect((await mk.listMarketing(db())).get('testcandles')).toMatchObject({ mailCap: 1000, newsletters: true, enabled: true });
    // No green records yet: the site gets no hourly number (its share is worked out once it can send).
    expect(await mk.marketingFlagsFor(db(), 'testcandles')).toEqual({ addons: ['newsletters'], boardReportOff: false });
    // Not for sale: refused even for a client with it on.
    flags.ready = false;
    expect((await post({ site: 'testcandles', action: 'mailcap', cap: '2000' })).headers.get('location')).toContain('error=mailcap');
    expect((await mk.listMarketing(db())).get('testcandles')?.mailCap).toBe(1000);
  });

  it('a first save on a client with no row keeps the report on', async () => {
    await mk.saveMailCap(db(), 'testdiner', 500);
    expect((await mk.listMarketing(db())).get('testdiner')).toMatchObject({ enabled: true, mailCap: 500, ownMail: false });
  });

  it('the site reads its share as a whole number from 0 to the highest step; anything else is the default', () => {
    for (const ok of [0, 1, 37, 200, 2000]) expect(signed.readFlags({ addons: ['newsletters'], mailCap: ok }).mailCap).toBe(ok);
    for (const bad of [5000, 2001, -1, 1.5, '300', null]) expect(signed.readFlags({ addons: ['newsletters'], mailCap: bad }).mailCap, String(bad)).toBeUndefined();
  });

  it('the card shows only with the add-on for sale and on for that client, at its cap (200 when unset)', () => {
    const base = { url: 'https://c.example', reportEmail: '', editorEmail: '', notes: '', hashtag: false, sentAt: null, error: null, reportOn: true, stage: 'preview' as const, live: false, report: null, minutes: [] };
    const board = (cards: never[]) => renderToStaticMarkup(<MarketingBoard owner={{ email: 'o@example.com', name: 'O' } as never} lastMonth="2026-11" today="2026-12-12" rateCents={3500} reportsOff cards={cards} />);
    const on = { ...base, key: 'testcandles', name: 'Candles', newsletters: true, ownMail: false, mailCap: null } as never;
    const set = { ...base, key: 'testdiner', name: 'Diner', newsletters: true, ownMail: false, mailCap: 1000 } as never;
    // The own mail server alone: no cap card.
    const off = { ...base, key: 'testclub', name: 'Club', newsletters: false, ownMail: true, mailCap: 2000 } as never;
    const html = board([on, set, off]);
    expect(html.match(/name="action" value="mailcap"/g)).toHaveLength(2);
    expect(html).toContain('id="mk-cap-testcandles"');
    expect(html).not.toContain('id="mk-cap-testclub"');
    expect(html).toMatch(/id="mk-cap-testcandles"[^>]*>.*?<option value="200" selected/);
    expect(html).toMatch(/id="mk-cap-testdiner"[^>]*>.*?<option value="1000" selected/);
    expect(html).not.toContain('value="5000"');
    flags.ready = false;
    expect(board([on, set])).not.toContain('value="mailcap"');
  });
});

// Every run here passes its own clock (`now`), so these tests don't depend on the real time. What made them flaky (4
// failures in one full run on a loaded pc2, 2026-12-12) was a test going over the time limit: vitest marks it failed but
// can't stop it, so its runs carried on into the next tests, whose database, sent list and counters are the same
// variables reset (sqlite, sent, asked, polls), and sent their mail there. So the limit is generous (the heaviest test
// takes about 0.6 s), and every run is tracked: after each test, the next one waits until they have all finished,
// including runs a timed-out test keeps starting, so a slow test fails alone.
describe('the run every 5 minutes', { timeout: 30_000 }, () => {
  type Sent = { to: string };
  let sent: Sent[];
  let asked: number;
  let polls: number;
  const pending = new Set<Promise<unknown>>();
  const runCampaigns = (...a: Parameters<typeof run.runCampaigns>) => {
    const p = run.runCampaigns(...a);
    pending.add(p);
    p.finally(() => pending.delete(p)).catch(() => {});
    return p;
  };
  afterEach(async () => {
    while (pending.size) await Promise.allSettled([...pending]);
  }, 120_000);
  const mailbox = { list: async () => (polls++, { messages: [], calls: 1 }), destroy: async () => true, markSeen: async () => true };
  const okSender = { send: async (m: unknown) => (sent.push(m as Sent), { ok: true as const }), mailbox };
  const refusing = { send: async () => ({ ok: false as const, retryable: true, error: 'busy' }), mailbox };
  const env = () => ({ DB: db(), AUTH_SECRET: SECRET, NEXT_PUBLIC_SITE_URL: 'https://testclub.example' });
  const go = (iso: string, sender: object = okSender, cap?: number) =>
    runCampaigns(env(), { now: new Date(iso), sender: sender as never, flags: async (now: Date) => (asked++, { addons: ['newsletters' as const], boardReportOff: false, ...openShare(now), mailReady: FROM_DOMAIN, ...(cap ? { mailCap: cap } : {}) }) });
  function sending(n: number) {
    const cid = Number(sqlite.prepare(`INSERT INTO email_campaigns (kind, subject, preheader, blocks_json, status, send_at, started_at) VALUES ('campaign', 'News', '', '[{"type":"text","text":"x"}]', 'sending', '2027-01-10 09:00:00', '2027-01-10 09:00:00') RETURNING id`).all()[0].id);
    for (let i = 0; i < n; i++) {
      sqlite.prepare(`INSERT INTO newsletter_subscribers (email, confirmed_at) VALUES (?, '2027-01-01 00:00:00')`).run(`p${i}@x.example`);
      sqlite.prepare(`INSERT INTO email_sends (campaign_id, email, leave_hash, status) VALUES (?, ?, ?, 'queued')`).run(cid, `p${i}@x.example`, `queued:${i}`);
    }
    return cid;
  }
  beforeEach(() => {
    sent = [];
    asked = 0;
    polls = 0;
  });

  it('a cap above 200 is reached over the hour’s runs; the board and the inbox are asked once an hour', async () => {
    sending(800);
    // The full run's budget also pays for the inbox poll and the starts, so it sends a little under PER_RUN.
    const first = (await go('2027-01-10T10:00:00Z', okSender, 500)) as { full: boolean; sent: number };
    expect(first.full).toBe(true);
    expect(first.sent).toBeGreaterThan(150);
    expect(await go('2027-01-10T10:05:00Z', okSender, 2000)).toMatchObject({ ran: true, full: false, sent: run.PER_RUN });
    expect(await go('2027-01-10T10:10:00Z')).toMatchObject({ ran: true, full: false, sent: 500 - run.PER_RUN - first.sent });
    expect(await go('2027-01-10T10:15:00Z')).toMatchObject({ ran: true, full: false, sent: 0 });
    expect([asked, polls]).toEqual([1, 1]);
    expect(sent).toHaveLength(500);
    // The next hour: its full run asks again and sends under the new answer.
    const next = (await go('2027-01-10T11:00:00Z', okSender, 500)) as { full: boolean; sent: number };
    expect(next.full).toBe(true);
    expect([asked, polls]).toEqual([2, 2]);
    expect(q(`SELECT hour, n, cap FROM email_send_hours ORDER BY hour`)).toEqual([
      { hour: '2027-01-10T10', n: 500, cap: 500 },
      { hour: '2027-01-10T11', n: next.sent, cap: 500 },
    ]);
  });

  it('the day’s share holds across the hours and their runs; the next UTC day starts again', async () => {
    sending(100);
    const day = (iso: string, mailDay?: number) =>
      runCampaigns(env(), {
        now: new Date(iso),
        sender: okSender as never,
        flags: async (now: Date) => (asked++, { addons: ['newsletters' as const], boardReportOff: false, ...openShare(now), mailReady: FROM_DOMAIN, mailCap: 20, ...(mailDay !== undefined ? { mailDay } : {}) }),
      });
    expect(await day('2027-01-10T10:00:00Z', 30)).toMatchObject({ full: true, sent: 20 });
    // The hour's later run: the hour cap (20) is used up.
    expect(await day('2027-01-10T10:05:00Z', 30)).toMatchObject({ full: false, sent: 0 });
    // The next hour: only the day's last 10.
    expect(await day('2027-01-10T11:00:00Z', 30)).toMatchObject({ full: true, sent: 10 });
    expect(await day('2027-01-10T12:00:00Z', 30)).toMatchObject({ full: true, sent: 0 });
    // A later run reads the day cap the hour's full run recorded.
    expect(q(`SELECT hour, day_cap FROM email_send_hours WHERE hour = '2027-01-10T12'`)).toEqual([{ hour: '2027-01-10T12', day_cap: 30 }]);
    expect(await day('2027-01-10T12:05:00Z')).toMatchObject({ full: false, sent: 0 });
    // A new UTC day.
    expect(await day('2027-01-11T00:00:00Z', 30)).toMatchObject({ full: true, sent: 20 });
    expect(sent).toHaveLength(50);
    // A share of 0 for the day sends nothing at all.
    expect(await day('2027-01-12T00:00:00Z', 0)).toMatchObject({ full: true, sent: 0 });
  });

  it('shares: missing ones mean 0; one stamped for another day counts 0; an answer not stamped for this hour leaves the hour unclaimed (review #80)', async () => {
    sending(5);
    const run1 = (iso: string, extra: Record<string, number | string>) =>
      runCampaigns(env(), { now: new Date(iso), sender: okSender as never, flags: async () => (asked++, { addons: ['newsletters' as const], boardReportOff: false, mailReady: FROM_DOMAIN, ...extra }) });
    const stamped = (iso: string) => ({ mailHourFor: iso.slice(0, 13), mailDayFor: iso.slice(0, 10) });
    // Current answers whose shares are missing: recorded as 0, nothing sent.
    expect(await run1('2027-01-10T10:00:00Z', stamped('2027-01-10T10:00:00Z'))).toMatchObject({ full: true, sent: 0 });
    expect(await run1('2027-01-10T11:00:00Z', { ...stamped('2027-01-10T11:00:00Z'), mailCap: 200 })).toMatchObject({ full: true, sent: 0 });
    expect(q(`SELECT hour, cap, day_cap FROM email_send_hours WHERE hour = '2027-01-10T11'`)).toEqual([{ hour: '2027-01-10T11', cap: 200, day_cap: 0 }]);
    expect(await run1('2027-01-10T12:00:00Z', { ...stamped('2027-01-10T12:00:00Z'), mailDay: 100 })).toMatchObject({ full: true, sent: 0 });
    // This hour's share, but a day share stamped for yesterday: the day counts 0.
    expect(await run1('2027-01-11T00:00:00Z', { mailCap: 200, mailHourFor: '2027-01-11T00', mailDay: 100, mailDayFor: '2027-01-10' })).toMatchObject({ full: true, sent: 0 });
    expect(q(`SELECT hour, cap, day_cap FROM email_send_hours WHERE hour = '2027-01-11T00'`)).toEqual([{ hour: '2027-01-11T00', cap: 200, day_cap: 0 }]);
    // An answer stamped for the hour before (held over :00), or not stamped at all: nothing recorded, the hour left
    // unclaimed, and the next 5-minute run is the hour's full run and asks again.
    expect(await run1('2027-01-11T01:00:00Z', { mailCap: 200, mailHourFor: '2027-01-11T00', mailDay: 100, mailDayFor: '2027-01-11' })).toEqual({ ran: false, locks: [], wait: 'stale' });
    expect(q(`SELECT opened, cap FROM email_send_hours WHERE hour = '2027-01-11T01'`)).toEqual([{ opened: 0, cap: null }]);
    expect(await run1('2027-01-11T01:05:00Z', { mailCap: 200, mailDay: 100 })).toEqual({ ran: false, locks: [], wait: 'stale' });
    const before = asked;
    expect(await run1('2027-01-11T01:10:00Z', { ...stamped('2027-01-11T01:10:00Z'), mailCap: 200, mailDay: 100 })).toMatchObject({ full: true, sent: 5 });
    expect(asked).toBe(before + 1);
  });

  it('the campaign run asks the board fresh, never from the 60-second memo', async () => {
    const signed = await import('@/lib/signed-flags');
    signed.resetFlagsMemo();
    let calls = 0;
    const fetcher = (async () => (calls++, new Response('nope', { status: 503 }))) as unknown as typeof fetch;
    const opts = { key: 'k'.repeat(64), siteKey: 'testclub', base: 'https://board.example' };
    await signed.fetchOwnFlags(opts, 1_000, fetcher);
    await signed.fetchOwnFlags(opts, 2_000, fetcher);
    expect(calls).toBe(1);
    await signed.fetchOwnFlags({ ...opts, fresh: true }, 3_000, fetcher);
    expect(calls).toBe(2);
    const src = readFileSync(path.join(process.cwd(), 'lib/campaign-run.ts'), 'utf8');
    expect(src).toMatch(/fetchOwnFlags\(\{[^}]*fresh: true \}\)/);
  });

  it('with nothing queued, a later run stops after one query', async () => {
    await go('2027-01-10T10:00:00Z');
    let calls = 0;
    const real = db();
    const counted = new Proxy(real, { get: (t, p) => (p === 'prepare' ? (sql: string) => (calls++, t.prepare(sql)) : Reflect.get(t, p)) });
    const r = await runCampaigns({ ...env(), DB: counted as D1Database }, { now: new Date('2027-01-10T10:05:00Z'), sender: okSender as never, flags: async (now: Date) => (asked++, { addons: ['newsletters'], boardReportOff: false, ...openShare(now), mailReady: FROM_DOMAIN }) });
    expect(r).toEqual({ ran: false, locks: [], wait: 'idle' });
    // The hour's claim, then the one question.
    expect(calls).toBe(2);
  });

  it('the server refusing pauses the rest of the hour; the next hour tries again', async () => {
    sending(3);
    expect(await go('2027-01-10T10:00:00Z', refusing)).toMatchObject({ ran: true, requeued: 1 });
    expect(await go('2027-01-10T10:05:00Z')).toEqual({ ran: false, locks: [], wait: 'paused' });
    expect(await go('2027-01-10T10:55:00Z')).toEqual({ ran: false, locks: [], wait: 'paused' });
    expect(sent).toEqual([]);
    expect(await go('2027-01-10T11:00:00Z')).toMatchObject({ full: true, sent: 3 });
  });

  it('the same refusal again and again pauses the hour too', async () => {
    sending(run.SAME_FAILURE_STOP + 5);
    const hard = { send: async () => ({ ok: false as const, error: 'refused' }), mailbox };
    expect(await go('2027-01-10T10:00:00Z', hard)).toMatchObject({ failed: run.SAME_FAILURE_STOP });
    expect(await go('2027-01-10T10:05:00Z')).toEqual({ ran: false, locks: [], wait: 'paused' });
  });

  it('a lock at the hour’s full run closes the hour; nothing is asked or sent until the next', async () => {
    sending(3);
    const r = await runCampaigns(env(), { now: new Date('2027-01-10T10:00:00Z'), sender: okSender as never, flags: async () => (asked++, { addons: [], boardReportOff: false }) });
    expect(r).toMatchObject({ ran: false, locks: [expect.objectContaining({ id: 'addon' }), expect.objectContaining({ id: 'records' })] });
    expect(await go('2027-01-10T10:05:00Z')).toEqual({ ran: false, locks: [], wait: 'closed' });
    expect([asked, sent.length]).toEqual([1, 0]);
    expect(await go('2027-01-10T11:00:00Z')).toMatchObject({ full: true, sent: 3 });
  });

  it('a later run never starts anything: due campaigns and automatic emails wait for the hour’s full run', async () => {
    sending(1);
    await go('2027-01-10T10:00:00Z');
    sqlite.prepare(`INSERT INTO email_campaigns (kind, subject, preheader, blocks_json, status, send_at) VALUES ('campaign', 'Later', '', '[{"type":"text","text":"x"}]', 'scheduled', '2027-01-10 10:00:00')`).run();
    sqlite.prepare(`INSERT INTO email_sends (campaign_id, email, leave_hash, status) VALUES (1, 'late@x.example', 'queued:late', 'queued')`).run();
    expect(await go('2027-01-10T10:05:00Z')).toMatchObject({ full: false, started: 0, autoStarted: 0 });
    expect(await go('2027-01-10T11:00:00Z')).toMatchObject({ full: true, started: 1 });
  });

  it('only 4U3D production runs every 5 minutes; the daily jobs keep their own trigger', async () => {
    const { CAMPAIGN_CRON, DAILY_CRON } = await import('@/lib/crons');
    expect([CAMPAIGN_CRON, DAILY_CRON]).toEqual(['*/5 * * * *', '17 3 * * *']);
  });
});
