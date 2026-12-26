// The "Email newsletters" add-on (owner, 2026-12-12; docs/research/email-campaigns-spec.md "Sender decision"): campaigns
// and automatic emails go through the shared mail server's newsletter-only address and need THIS add-on, not the own
// mail server (now only for keeping mailboxes apart). For sale since 2026-12-13 (the owner's yes); the tests below switch
// the flag both ways (ready) to check what it unlocks. Made-up sites only.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import { TEST_LEDGER_SQL } from './helpers/test-sites';

let sqlite: DatabaseSync;
let cookieHeader = '';
const ready = vi.hoisted(() => ({ newsletters: false, mail: false }));
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => null }));
vi.mock('next/headers', () => ({ headers: async () => new Headers(cookieHeader ? { cookie: cookieHeader } : {}) }));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('@/lib/hosting-plans', async (orig) => {
  const real = await orig<typeof import('@/lib/hosting-plans')>();
  return { ...real, get ADD_ON_READY() { return { ...real.ADD_ON_READY, newsletters: ready.newsletters, mail: ready.mail }; } };
});

const plans = await import('@/lib/hosting-plans');
const mk = await import('@/lib/marketing');
const locks = await import('@/lib/campaign-locks');
const signed = await import('@/lib/signed-flags');
const owner = await import('@/lib/publish-owner');
const marketingRoute = await import('@/app/api/publish/owner/marketing/route');
const { default: MarketingBoard } = await import('@/components/owner/MarketingBoard');
const { setSiteKey } = await import('@/lib/site');
const sm = await import('@/lib/site-mail');

const SESSION = 's'.repeat(48);
const ORIGIN = 'https://publish.lefthanddev.com';
const db = () => d1(sqlite);

beforeEach(async () => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  sqlite.exec(TEST_LEDGER_SQL);
  ready.newsletters = false;
  ready.mail = false;
  setSiteKey('showcase');
  vi.stubEnv('PUBLISH_OWNER_SESSION_SECRET', SESSION);
  cookieHeader = (await owner.ownerSessionCookie({ email: 'owner@example.com', name: 'Owner' }, SESSION)).split(';')[0];
});
afterEach(() => {
  vi.unstubAllEnvs();
  setSiteKey(undefined);
  cookieHeader = '';
});

const post = (body: Record<string, string>) =>
  marketingRoute.POST(new Request(`${ORIGIN}/api/publish/owner/marketing`, { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/x-www-form-urlencoded', cookie: cookieHeader }, body: new URLSearchParams(body) }));

describe('the Email newsletters add-on', () => {
  it('$15 setup, $3 a month, for sale (owner, 2026-12-13); the own mail server stays at $35 + $10 and not for sale', async () => {
    const real = await vi.importActual<typeof import('@/lib/hosting-plans')>('@/lib/hosting-plans');
    expect(plans.ADD_ONS.newsletters).toEqual({ name: 'Email newsletters', setup: 15, monthly: 3 });
    expect(plans.ADD_ONS.mail).toMatchObject({ setup: 35, monthly: 10 });
    expect(real.ADD_ON_READY).toMatchObject({ newsletters: true, mail: false });
  });

  it('the board saves its tick only while it is for sale, and the site reads it in its signed flags', async () => {
    await post({ site: 'testcandles', action: 'addons', newsletters: 'on' });
    expect((await mk.listMarketing(db())).get('testcandles')).toMatchObject({ newsletters: false });
    ready.newsletters = true;
    expect((await post({ site: 'testcandles', action: 'addons', newsletters: 'on' })).headers.get('location')).toContain('did=addons');
    expect((await mk.listMarketing(db())).get('testcandles')).toMatchObject({ newsletters: true, ownMail: false, enabled: true });
    expect(await mk.marketingFlagsFor(db(), 'testcandles')).toEqual({ addons: ['newsletters'], boardReportOff: false });
    const body = signed.flagsBody(await mk.marketingFlagsFor(db(), 'testcandles'));
    expect(signed.readFlags(JSON.parse(body))).toEqual({ addons: ['newsletters'], boardReportOff: false });
    // Unticking saves it off.
    await post({ site: 'testcandles', action: 'addons' });
    expect((await mk.listMarketing(db())).get('testcandles')?.newsletters).toBe(false);
  });

  it('the board shows the tick, disabled with "coming soon" until it is for sale', () => {
    const base = { url: 'https://c.example', reportEmail: '', editorEmail: '', notes: '', hashtag: false, ownMail: false, sentAt: null, error: null, reportOn: true, stage: 'preview' as const, live: false, report: null, minutes: [] };
    const board = () =>
      renderToStaticMarkup(<MarketingBoard owner={{ email: 'o@example.com', name: 'O' } as never} lastMonth="2026-11" today="2026-12-12" rateCents={3500} reportsOff cards={[{ ...base, key: 'testcandles', name: 'Candles', newsletters: true } as never]} />);
    expect(board()).toMatch(/<input type="checkbox" disabled="" name="newsletters" checked=""\/> Email newsletters/);
    expect(board()).toMatch(/Email newsletters <span[^>]*>· coming soon/);
    expect(board()).toContain('email newsletters');
    ready.newsletters = true;
    expect(board()).toMatch(/<input type="checkbox" name="newsletters" checked=""\/> Email newsletters <span[^>]*>· \$3 a month/);
  });

  it('the add-on lock asks for newsletters, not the own mail server', () => {
    const facts = { showcase: false, preview: false, sender: true, key: true, addon: false, records: true, address: true };
    expect(locks.locksFrom(facts)).toEqual([{ id: 'addon', line: 'Newsletters need the Email newsletters add-on.' }]);
    expect(locks.locksFrom({ ...facts, addon: true })).toEqual([]);
  });
});

describe('the records-green lock', () => {
  const NOW = new Date('2027-01-10T12:00:00Z');
  const d = 'candles.example';
  const n = `news.${d}`;
  // The newsletter setup's records (Phase 3): our MX, our SPF and two DKIM keys on news.<domain>.
  const newsRecords = [
    { type: 'MX' as const, name: n, value: '10 smtp.lefthanddev.com' },
    { type: 'TXT' as const, name: n, value: 'v=spf1 include:_spf.lefthanddev.com -all' },
    { type: 'TXT' as const, name: `rsa-t._domainkey.${n}`, value: 'v=DKIM1; k=rsa; p=MIIBtest' },
    { type: 'TXT' as const, name: `ed-t._domainkey.${n}`, value: 'v=DKIM1; k=ed25519; p=edtest' },
  ];
  const seenAll = () => Object.fromEntries(newsRecords.map((r) => [`${r.type} ${r.name}`, [sm.normalize(r.type, r.value)]]));
  type O = { seen?: Record<string, string[]>; mx?: string[]; spf?: string[]; dmarc?: string[]; newsDmarc?: string[]; at?: string; ok?: boolean; mainOk?: boolean; mainAt?: string; newsRecords?: typeof newsRecords; newsAt?: string };
  // Their own mail stays at Google: no mailbox records with us, and that doesn't matter for newsletters.
  const mail = (o: O = {}) => ({
    site: 'testcandles',
    mailDomain: d,
    records: [],
    moveOkAt: null,
    stalwartAt: null,
    checkedAt: NOW.toISOString(),
    lookup: { ok: o.mainOk ?? true, at: o.mainAt ?? NOW.toISOString(), mx: ['aspmx.l.google.com'], spf: ['v=spf1 include:_spf.google.com ~all'], dmarc: o.dmarc ?? ['v=DMARC1; p=none; rua=mailto:dmarc@candles.example'], seen: {} },
    newsRecords: o.newsRecords ?? newsRecords,
    newsLookup: { ok: o.ok ?? true, at: o.at ?? NOW.toISOString(), mx: o.mx ?? ['smtp.lefthanddev.com'], spf: o.spf ?? ['v=spf1 include:_spf.lefthanddev.com -all'], dmarc: o.newsDmarc ?? [], seen: o.seen ?? seenAll() },
    newsAt: o.newsAt ?? '2027-01-09T12:00:00.000Z',
  });

  it('SPF is read term by term: exactly ours on news.<domain>, nothing before it, nothing broader (re-review #77)', () => {
    for (const ok of ['v=spf1 include:_spf.lefthanddev.com -all', 'v=spf1 include:_spf.lefthanddev.com ~all', 'v=spf1 +include:_spf.lefthanddev.com -all', 'V=SPF1   INCLUDE:_spf.LeftHandDev.com   -ALL'])
      expect(sm.sendingRecordsGreen(mail({ spf: [ok] }), NOW), ok).toBe(true);
    for (const bad of [
      'v=spf1 +all include:_spf.lefthanddev.com -all',
      'v=spf1 all include:_spf.lefthanddev.com ~all',
      'v=spf1 ?all include:_spf.lefthanddev.com -all',
      'v=spf1 ip4:0.0.0.0/0 include:_spf.lefthanddev.com -all',
      'v=spf1 ip6:::/0 include:_spf.lefthanddev.com -all',
      'v=spf1 -include:_spf.lefthanddev.com include:_spf.lefthanddev.com -all',
      'v=spf1 ~include:_spf.lefthanddev.com -all',
      'v=spf1 redirect=evil.example include:_spf.lefthanddev.com -all',
      'v=spf1 include:%{d}.x include:_spf.lefthanddev.com -all',
      'v=spf1 include:_spf.lefthanddev.com include:evil.example -all',
      'v=spf1 include:_spf.lefthanddev.com ?all',
      'v=spf1 include:_spf.lefthanddev.com +all',
      'v=spf1 include:_spf.lefthanddev.com. -all',
      'v=spf1 include:_spf.lefthanddev.com -all exp=x.example',
    ])
      expect(sm.sendingRecordsGreen(mail({ spf: [bad] }), NOW), bad).toBe(false);
  });

  it('DMARC as receivers see it: for a mail domain below its organizational domain, the organizational one counts (re-review #77)', () => {
    expect([sm.orgDomain('shop.client.example'), sm.orgDomain('client.example'), sm.orgDomain('shop.club.co.uk'), sm.orgDomain('club.co.uk')]).toEqual(['client.example', 'client.example', 'club.co.uk', 'club.co.uk']);
    const sub = (main: string[], org: string[] | undefined, newsDmarc: string[] = []) => ({
      ...mail({ dmarc: main, newsDmarc }),
      mailDomain: 'shop.candles.example',
      newsRecords: newsRecords.map((r) => ({ ...r, name: r.name.replace(n, 'news.shop.candles.example') })),
      newsLookup: {
        ...mail({ newsDmarc }).newsLookup,
        seen: Object.fromEntries(newsRecords.map((r) => [`${r.type} ${r.name.replace(n, 'news.shop.candles.example')}`, [sm.normalize(r.type, r.value)]])),
        ...(org ? { orgDmarc: org } : {}),
      },
    });
    // shop.candles.example has a record, the organizational candles.example none: receivers find none.
    expect(sm.sendingRecordsGreen(sub(['v=DMARC1; p=none'], []), NOW)).toBe(false);
    expect(sm.sendingRecordsGreen(sub(['v=DMARC1; p=none'], undefined), NOW)).toBe(false);
    // The organizational domain's record counts, whatever the mail domain has.
    expect(sm.sendingRecordsGreen(sub([], ['v=DMARC1; p=reject']), NOW)).toBe(true);
    // news.<domain>'s own still wins.
    expect(sm.sendingRecordsGreen(sub([], [], ['v=DMARC1; p=none']), NOW)).toBe(true);
  });

  it('DMARC’s version must be exactly v=DMARC1, first (re-review #77)', () => {
    for (const bad of ['v=dmarc1; p=reject', 'V=DMARC1; p=reject', 'p=reject; v=DMARC1', 'v=DMARC1x; p=none'])
      expect(sm.dmarcPolicyOk(bad), bad).toBe(false);
    expect(sm.dmarcPolicyOk('  v=DMARC1;p=REJECT ')).toBe(true);
  });

  it('green with our MX, SPF and every DKIM key on news.<domain>, and DMARC on the main domain, wherever their own mail is', () => {
    expect(sm.newsDomain(d)).toBe(n);
    expect(sm.sendingRecordsGreen(mail(), NOW)).toBe(true);
    // Their own DMARC, whatever its policy.
    expect(sm.sendingRecordsGreen(mail({ dmarc: ['v=DMARC1; p=reject'] }), NOW)).toBe(true);
  });

  it('not green: a DKIM key missing, SPF without ours or doubled, an MX that isn’t ours, no DMARC, or no newsletter records', () => {
    const noDkim = seenAll();
    noDkim[`TXT ed-t._domainkey.${n}`] = [];
    expect(sm.sendingRecordsGreen(mail({ seen: noDkim }), NOW)).toBe(false);
    expect(sm.sendingRecordsGreen(mail({ spf: ['v=spf1 include:_spf.google.com ~all'] }), NOW)).toBe(false);
    expect(sm.sendingRecordsGreen(mail({ spf: ['v=spf1 include:_spf.lefthanddev.com -all', 'v=spf1 -all'] }), NOW)).toBe(false);
    // Bounces must come back to us: another MX beside ours, or none, isn't enough.
    expect(sm.sendingRecordsGreen(mail({ mx: ['smtp.lefthanddev.com', 'aspmx.l.google.com'] }), NOW)).toBe(false);
    expect(sm.sendingRecordsGreen(mail({ mx: [] }), NOW)).toBe(false);
    expect(sm.sendingRecordsGreen(mail({ dmarc: [] }), NOW)).toBe(false);
    expect(sm.sendingRecordsGreen(mail({ newsRecords: [] }), NOW)).toBe(false);
  });

  it('the main domain’s DMARC needs a real policy; strict alignment passes too (From, envelope and DKIM are all news.<client>)', () => {
    // Strict alignment passes too (Phase 3): From, envelope and DKIM d= are all news.<client>.
    for (const ok of ['v=DMARC1; p=none', 'v=DMARC1; p=quarantine; aspf=r; adkim=r', 'v=DMARC1;p=reject;rua=mailto:x@candles.example', 'v=DMARC1; p=none; aspf=s', 'v=DMARC1; p=reject; adkim=s; aspf=s', 'v=DMARC1; ADKIM=S; p=none'])
      expect(sm.sendingRecordsGreen(mail({ dmarc: [ok] }), NOW), ok).toBe(true);
    for (const bad of ['v=DMARC1; rua=mailto:x@candles.example', 'v=DMARC1; p=sometimes'])
      expect(sm.sendingRecordsGreen(mail({ dmarc: [bad] }), NOW), bad).toBe(false);
  });

  it('a DKIM rotation never stops sending: the set before still counts until DNS shows the new one', () => {
    const rotated = newsRecords.map((r) => (r.name.includes('._domainkey.') ? { ...r, name: r.name.replace('-t.', '-u.'), value: r.value + 'NEW' } : r));
    // New keys not in DNS yet, old ones still there: green on the old set.
    expect(sm.sendingRecordsGreen({ ...mail({ newsRecords: rotated }), newsPrevRecords: newsRecords }, NOW)).toBe(true);
    // Without the set before, not green.
    expect(sm.sendingRecordsGreen(mail({ newsRecords: rotated }), NOW)).toBe(false);
    // Half of either set is never enough.
    const half = seenAll();
    half[`TXT ed-t._domainkey.${n}`] = [];
    expect(sm.sendingRecordsGreen({ ...mail({ newsRecords: rotated, seen: half }), newsPrevRecords: newsRecords }, NOW)).toBe(false);
    // The set before counts for 7 days after the new one arrived, then no longer.
    const arrived = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
    expect(sm.sendingRecordsGreen({ ...mail({ newsRecords: rotated, newsAt: arrived(sm.PREVIOUS_KEYS_MS - 60_000) }), newsPrevRecords: newsRecords }, NOW)).toBe(true);
    expect(sm.sendingRecordsGreen({ ...mail({ newsRecords: rotated, newsAt: arrived(sm.PREVIOUS_KEYS_MS + 60_000) }), newsPrevRecords: newsRecords }, NOW)).toBe(false);
  });

  it('MX and SPF are judged on live DNS against our own server, never on what the script sent (review #77)', () => {
    // A stored MX naming another host, with that host live: not green.
    const evil = newsRecords.map((r) => (r.type === 'MX' ? { ...r, value: '10 mx.evil.example' } : r));
    expect(sm.sendingRecordsGreen(mail({ newsRecords: evil, mx: ['mx.evil.example'] }), NOW)).toBe(false);
    // A stored SPF of "-all", with "-all" live: not green (ours must be named).
    const none = newsRecords.map((r) => (r.type === 'TXT' && r.name === n ? { ...r, value: 'v=spf1 -all' } : r));
    expect(sm.sendingRecordsGreen(mail({ newsRecords: none, spf: ['v=spf1 -all'] }), NOW)).toBe(false);
    // Live is what counts: ours live, green whatever MX or SPF the script sent.
    expect(sm.sendingRecordsGreen(mail({ newsRecords: evil }), NOW)).toBe(true);
    // A second MX host, even one of ours by name, isn't OUR_MX.
    expect(sm.sendingRecordsGreen(mail({ mx: ['smtp.lefthanddev.com', 'smtp2.lefthanddev.com'] }), NOW)).toBe(false);
  });

  it('the live SPF must end in -all or ~all: +all, ?all or no all at all is never green (review #77)', () => {
    expect(sm.sendingRecordsGreen(mail({ spf: ['v=spf1 include:_spf.lefthanddev.com ~all'] }), NOW)).toBe(true);
    for (const bad of ['v=spf1 include:_spf.lefthanddev.com +all', 'v=spf1 include:_spf.lefthanddev.com ?all', 'v=spf1 include:_spf.lefthanddev.com', 'v=spf1 include:_spf.lefthanddev.com all', 'v=spf1 include:_spf.lefthanddev.com.evil.example -all'])
      expect(sm.sendingRecordsGreen(mail({ spf: [bad] }), NOW), bad).toBe(false);
  });

  it('no DKIM key among the records sent is never green', () => {
    const noDkim = newsRecords.filter((r) => !r.name.includes('._domainkey.'));
    expect(sm.sendingRecordsGreen(mail({ newsRecords: noDkim }), NOW)).toBe(false);
  });

  it('DMARC: exactly one record with a real policy and no tag twice; news.<domain>’s own record wins (review #77)', () => {
    expect(sm.sendingRecordsGreen(mail({ dmarc: ['v=DMARC1; p=none', 'v=DMARC1; p=reject'] }), NOW)).toBe(false);
    for (const bad of ['v=DMARC1; p=', 'v=DMARC1; p=maybe', 'v=DMARC1; p=none; p=reject', 'v=DMARC1; p=none; junk'])
      expect(sm.sendingRecordsGreen(mail({ dmarc: [bad] }), NOW), bad).toBe(false);
    // news.<domain> has its own: it is the one that counts, either way.
    expect(sm.sendingRecordsGreen(mail({ dmarc: ['v=DMARC1; p=none; p=reject'], newsDmarc: ['v=DMARC1; p=none'] }), NOW)).toBe(true);
    expect(sm.sendingRecordsGreen(mail({ dmarc: ['v=DMARC1; p=none'], newsDmarc: ['v=DMARC1; p='] }), NOW)).toBe(false);
  });

  it('a lookup dated in the future is refused (review #77)', () => {
    expect(sm.sendingRecordsGreen(mail({ at: new Date(NOW.getTime() + 60 * 60_000).toISOString() }), NOW)).toBe(false);
    expect(sm.sendingRecordsGreen(mail({ mainAt: new Date(NOW.getTime() + 60 * 60_000).toISOString() }), NOW)).toBe(false);
    expect(sm.sendingRecordsGreen(mail({ at: new Date(NOW.getTime() + 60_000).toISOString() }), NOW)).toBe(true);
  });

  it('either lookup failed or more than two days old: not green', () => {
    const old = new Date(NOW.getTime() - sm.SENDING_LOOKUP_MAX_AGE_MS - 1).toISOString();
    expect(sm.sendingRecordsGreen(mail({ ok: false }), NOW)).toBe(false);
    expect(sm.sendingRecordsGreen(mail({ mainOk: false }), NOW)).toBe(false);
    expect(sm.sendingRecordsGreen(mail({ at: old }), NOW)).toBe(false);
    expect(sm.sendingRecordsGreen(mail({ mainAt: old }), NOW)).toBe(false);
    expect(sm.sendingRecordsGreen(mail({ at: new Date(NOW.getTime() - sm.SENDING_LOOKUP_MAX_AGE_MS + 60_000).toISOString() }), NOW)).toBe(true);
  });

  it('the board sends news.<domain> only with the add-on on and the records green; the site reads only a plain domain', async () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    try {
      const m = mail();
      sqlite
        .prepare(`INSERT INTO site_mail (site, mail_domain, existing_json, checked_at, news_records_json, news_existing_json, news_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run('testcandles', d, JSON.stringify(m.lookup), m.checkedAt, JSON.stringify(m.newsRecords), JSON.stringify(m.newsLookup), m.newsAt);
      await mk.saveClient(db(), 'testcandles', { newsletters: false });
      expect(await mk.marketingFlagsFor(db(), 'testcandles')).toEqual({ addons: [], boardReportOff: false });
      await mk.saveClient(db(), 'testcandles', { newsletters: true });
      // Ready: always with its share of the shared budget (alone: all of week 1's 25 an hour and 100 a day).
      expect(await mk.marketingFlagsFor(db(), 'testcandles')).toEqual({ addons: ['newsletters'], boardReportOff: false, mailCap: 25, mailHourFor: NOW.toISOString().slice(0, 13), mailDay: 100, mailDayFor: NOW.toISOString().slice(0, 10), mailReady: n });
      const body = JSON.parse(signed.flagsBody(await mk.marketingFlagsFor(db(), 'testcandles')));
      expect(signed.readFlags(body)).toEqual({ addons: ['newsletters'], boardReportOff: false, mailCap: 25, mailHourFor: NOW.toISOString().slice(0, 13), mailDay: 100, mailDayFor: NOW.toISOString().slice(0, 10), mailReady: n });
      for (const bad of [true, 1, 'yes', null, 'News.candles.example', 'candles.example\nBcc: x', 'a@candles.example', '.example'])
        expect(signed.readFlags({ addons: ['newsletters'], mailReady: bad }).mailReady, String(bad)).toBeUndefined();
      // Records on file but not green (a DKIM key gone from DNS): no domain is sent.
      const red = { ...m.newsLookup, seen: { ...m.newsLookup.seen, [`TXT rsa-t._domainkey.${n}`]: [] } };
      sqlite.prepare('UPDATE site_mail SET news_existing_json = ? WHERE site = ?').run(JSON.stringify(red), 'testcandles');
      expect(await mk.marketingFlagsFor(db(), 'testcandles')).toEqual({ addons: ['newsletters'], boardReportOff: false });
      // Another site's records never count for this one.
      await mk.saveClient(db(), 'testdiner', { newsletters: true });
      expect((await mk.marketingFlagsFor(db(), 'testdiner')).mailReady).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it('the hourly run sends only From the green domain: green for another domain is still locked', async () => {
    const run = await import('@/lib/campaign-run');
    const sd = await import('@/lib/site-details');
    setSiteKey('testclub');
    await sd.saveSiteDetails(db(), { mailingAddress: '12 Main St, Chico, CA 95926' });
    await sd.loadSiteDetails(db(), true);
    ready.newsletters = true;
    const sender = { send: async () => ({ ok: true as const }), from: { email: 'news@news.club.example', name: 'Club' } };
    // Each as its own hour's full run (the one that asks the board).
    const go = (hour: number, mailReady?: string) =>
      run.runCampaigns(
        { DB: db(), AUTH_SECRET: 'test-auth-secret-'.padEnd(48, 'x'), NEXT_PUBLIC_SITE_URL: 'https://club.example' },
        {
          now: new Date(NOW.getTime() + hour * 3_600_000),
          sender,
          flags: async (now: Date) => ({ addons: ['newsletters'], boardReportOff: false, mailCap: 25, mailHourFor: now.toISOString().slice(0, 13), mailDay: 100, mailDayFor: now.toISOString().slice(0, 10), ...(mailReady ? { mailReady } : {}) }),
        }
      );
    expect(await go(0, 'news.other.example')).toMatchObject({ ran: false, locks: [expect.objectContaining({ id: 'records' })] });
    // The main domain isn't the sending domain.
    expect(await go(1, 'club.example')).toMatchObject({ ran: false, locks: [expect.objectContaining({ id: 'records' })] });
    expect(await go(2)).toMatchObject({ ran: false, locks: [expect.objectContaining({ id: 'records' })] });
    expect(await go(3, 'news.club.example')).toMatchObject({ ran: true });
  });

  it('the lock: no green records, no sending, with a plain line', () => {
    const facts = { showcase: false, preview: false, sender: true, key: true, addon: true, records: false, address: true };
    expect(locks.locksFrom(facts)).toEqual([{ id: 'records', line: 'Sending starts once your domain’s email records check out. We’ll let you know.' }]);
  });
});

describe('the newsletter setup’s records reach the board (signed)', () => {
  const MASTER = 'm'.repeat(40);
  async function send(body: Record<string, unknown>) {
    const smr = await import('@/lib/signed-mail-records');
    const route = await import('@/app/api/publish/mail-records/route');
    const raw = JSON.stringify(body);
    const headers = await smr.signMailRecords(await smr.siteMailKey(MASTER, String(body.site)), String(body.site), String(body.domain), raw);
    return route.POST(new Request('https://publish.lefthanddev.com/api/publish/mail-records', { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: raw }));
  }

  it('stored apart from the mailbox records, only under news.<domain>, only for the domain the owner saved', async () => {
    vi.stubEnv('PUBLISH_MAIL_SECRET', MASTER);
    sqlite.prepare(`INSERT INTO site_mail (site, mail_domain) VALUES ('testcandles', 'candles.example')`).run();
    const recs = [
      { type: 'MX', name: 'news.candles.example', value: '10 smtp.lefthanddev.com' },
      { type: 'TXT', name: 'news.candles.example', value: 'v=spf1 include:_spf.lefthanddev.com -all' },
      { type: 'TXT', name: 'k1._domainkey.news.candles.example', value: 'v=DKIM1; k=rsa; p=MIIBtest' },
    ];
    // A name outside news.<domain> refuses the whole list.
    expect((await send({ site: 'testcandles', domain: 'candles.example', for: 'newsletters', records: [...recs, { type: 'TXT', name: 'candles.example', value: 'v=spf1 -all' }] })).status).toBe(400);
    expect((await send({ site: 'testcandles', domain: 'candles.example', for: 'mailbox', records: recs })).status).toBe(400);
    const ok = await send({ site: 'testcandles', domain: 'candles.example', for: 'newsletters', records: recs });
    expect(ok.status).toBe(200);
    const m = (await sm.readMailOne(db(), 'testcandles'))!;
    expect(m.newsRecords).toHaveLength(3);
    expect(m.records).toEqual([]);
    expect(m.stalwartAt).toBeNull();
    expect(m.newsAt).not.toBeNull();
    // The mail domain can't change under it any more.
    expect(await sm.saveMailDomain(db(), 'testcandles', 'other.example', 'other.example')).toBe('mail_locked');
    // Not the domain the owner saved: refused.
    expect((await send({ site: 'testcandles', domain: 'elsewhere.example', for: 'newsletters', records: recs.map((r) => ({ ...r, name: r.name.replace('candles', 'elsewhere') })) })).status).toBe(409);
  });
});


describe('the From rule (Phase 3: news@news.<the site’s domain>)', () => {
  it('only on news.<the site’s own domain, or a parent of it>; never the domain itself, a lookalike, or the platform', async () => {
    const { fromAllowed } = await import('@/lib/campaign-sender');
    const site = 'https://club.example';
    expect(fromAllowed('news@news.club.example', site)).toBe(true);
    expect(fromAllowed('news@news.club.example', 'https://www.club.example')).toBe(true);
    // A shop on a subdomain sends from its mail domain's newsletter subdomain.
    expect(fromAllowed('news@news.club.example', 'https://shop.club.example')).toBe(true);
    // Exactly the news@ account (Phase 3: Stalwart holds From = envelope = it).
    for (const bad of ['hello@news.club.example', 'news+1@news.club.example', 'xnews@news.club.example'])
      expect(fromAllowed(bad, site), bad).toBe(false);
    expect(fromAllowed('NEWS@news.club.example', site)).toBe(true);
    for (const bad of ['news@club.example', 'news@news.other.example', 'news@news.evil-club.example', 'news@news.example', 'news@mail.club.example', 'news@news.shop.club.example.evil.example'])
      expect(fromAllowed(bad, site), bad).toBe(false);
    expect(fromAllowed('news@news.lefthanddev.com', 'https://lefthanddev.com')).toBe(false);
    expect(fromAllowed('news@news.club.lefthanddev.com', 'https://club.lefthanddev.com')).toBe(false);
    expect(fromAllowed('news@news.club.example', null)).toBe(false);
    // Never on a shared suffix (review #77): news@news.co.uk for club.co.uk, news@news.github.io for a GitHub Pages site.
    expect(fromAllowed('news@news.co.uk', 'https://club.co.uk')).toBe(false);
    expect(fromAllowed('news@news.club.co.uk', 'https://club.co.uk')).toBe(true);
    expect(fromAllowed('news@news.github.io', 'https://club.github.io')).toBe(false);
    expect(fromAllowed('news@news.club.github.io', 'https://club.github.io')).toBe(true);
  });
});

describe('the daily lookup checks the newsletter subdomain too', () => {
  it('looks news.<domain> up once its records were sent, and that lookup turns it green', async () => {
    const d = 'candles.example';
    const n = `news.${d}`;
    const recs = [
      { type: 'MX', name: n, value: '10 smtp.lefthanddev.com' },
      { type: 'TXT', name: n, value: 'v=spf1 include:_spf.lefthanddev.com -all' },
      { type: 'TXT', name: `k1._domainkey.${n}`, value: 'v=DKIM1; k=rsa; p=MIIBtest' },
    ];
    sqlite.prepare(`INSERT INTO site_mail (site, mail_domain) VALUES ('testcandles', ?)`).run(d);
    const answers: Record<string, string[]> = {
      [`MX ${d}`]: ['1 aspmx.l.google.com.'],
      [`TXT ${d}`]: ['"v=spf1 include:_spf.google.com ~all"'],
      [`TXT _dmarc.${d}`]: ['"v=DMARC1; p=none"'],
      [`MX ${n}`]: ['10 smtp.lefthanddev.com.'],
      [`TXT ${n}`]: ['"v=spf1 include:_spf.lefthanddev.com -all"'],
      [`TXT k1._domainkey.${n}`]: ['"v=DKIM1; k=rsa; p=MIIBtest"'],
    };
    const NUM: Record<string, number> = { MX: 15, TXT: 16 };
    const asked: string[] = [];
    const fetchImpl = (async (url: string | URL | Request) => {
      const u = new URL(String(url));
      const q = `${u.searchParams.get('type')} ${u.searchParams.get('name')}`;
      asked.push(q);
      const a = answers[q];
      return a ? Response.json({ Status: 0, Answer: a.map((data) => ({ type: NUM[u.searchParams.get('type') ?? ''], data })) }) : Response.json({ Status: 3 });
    }) as unknown as typeof fetch;
    // No newsletter records yet: the subdomain isn't asked about.
    await sm.checkMail(db(), 'testcandles', fetchImpl);
    expect(asked.some((q) => q.endsWith(` ${n}`))).toBe(false);
    expect(await sm.storeNewsRecords(db(), 'testcandles', d, recs as never)).toBe('ok');
    await sm.checkMail(db(), 'testcandles', fetchImpl);
    expect(asked).toEqual(expect.arrayContaining([`MX ${n}`, `TXT ${n}`, `TXT k1._domainkey.${n}`]));
    const m = (await sm.readMailOne(db(), 'testcandles'))!;
    expect(sm.sendingRecordsGreen(m)).toBe(true);
  });
});

describe('a DKIM rotation reaching the board', () => {
  it('keeps the set before (once: resending the same set doesn’t lose it); the daily lookup asks for both', async () => {
    const d = 'candles.example';
    const n = `news.${d}`;
    const set = (sel: string) => [
      { type: 'MX', name: n, value: '10 smtp.lefthanddev.com' },
      { type: 'TXT', name: n, value: 'v=spf1 include:_spf.lefthanddev.com -all' },
      { type: 'TXT', name: `${sel}._domainkey.${n}`, value: `v=DKIM1; k=rsa; p=${sel}` },
    ];
    sqlite.prepare(`INSERT INTO site_mail (site, mail_domain) VALUES ('testcandles', ?)`).run(d);
    await sm.storeNewsRecords(db(), 'testcandles', d, set('a') as never);
    await sm.storeNewsRecords(db(), 'testcandles', d, set('b') as never);
    await sm.storeNewsRecords(db(), 'testcandles', d, set('b') as never);
    const m = (await sm.readMailOne(db(), 'testcandles'))!;
    expect(m.newsRecords!.map((r) => r.name)).toContain(`b._domainkey.${n}`);
    expect(m.newsPrevRecords!.map((r) => r.name)).toContain(`a._domainkey.${n}`);
    const asked: string[] = [];
    const fetchImpl = (async (url: string | URL | Request) => {
      const u = new URL(String(url));
      asked.push(`${u.searchParams.get('type')} ${u.searchParams.get('name')}`);
      return Response.json({ Status: 3 });
    }) as unknown as typeof fetch;
    await sm.checkMail(db(), 'testcandles', fetchImpl);
    expect(asked).toEqual(expect.arrayContaining([`TXT a._domainkey.${n}`, `TXT b._domainkey.${n}`]));
    // The last lookup is kept when a new set arrives (green holds through a rotation); the same set again keeps news_at.
    const kept = sqlite.prepare(`SELECT news_existing_json AS j, news_at AS at FROM site_mail`).all() as { j: string; at: string }[];
    expect(kept[0].j).not.toBe('{}');
    await sm.storeNewsRecords(db(), 'testcandles', d, set('b') as never, new Date('2030-01-01T00:00:00Z'));
    expect((sqlite.prepare(`SELECT news_existing_json AS j, news_at AS at FROM site_mail`).all() as { j: string; at: string }[])[0]).toEqual(kept[0]);
    // A new mail domain starts clean, the set before included.
    sqlite.exec(`UPDATE site_mail SET news_at = NULL`);
    expect(await sm.saveMailDomain(db(), 'testcandles', 'other.example', 'other.example')).toBeNull();
    expect((await sm.readMailOne(db(), 'testcandles'))!.newsPrevRecords).toEqual([]);
    expect(sqlite.prepare(`SELECT news_prev_records_json AS j FROM site_mail`).all()).toEqual([{ j: '[]' }]);
  });
});

describe('the re-review’s rotation and re-check (#77)', () => {
  const D = 'candles.example';
  const N = `news.${D}`;
  const dk = (sel: string, p: string) => ({ type: 'TXT', name: `${sel}._domainkey.${N}`, value: `v=DKIM1; k=rsa; p=${p}` });
  const mx = { type: 'MX', name: N, value: '10 smtp.lefthanddev.com' };
  const spf = { type: 'TXT', name: N, value: 'v=spf1 include:_spf.lefthanddev.com -all' };
  const row = () => sqlite.prepare('SELECT news_records_json AS cur, news_prev_records_json AS prev, news_at AS at FROM site_mail').all()[0] as { cur: string; prev: string; at: string };
  const keysOf = (json: string) => (JSON.parse(json) as { name: string }[]).filter((r) => r.name.includes('._domainkey.')).map((r) => r.name).sort();

  it('a rotation is a change of keys only: the same keys again, in any order or with other records, keep the set before', async () => {
    sqlite.prepare(`INSERT INTO site_mail (site, mail_domain) VALUES ('testcandles', ?)`).run(D);
    const t0 = new Date('2027-01-01T00:00:00Z');
    const t1 = new Date('2027-01-02T00:00:00Z');
    const t2 = new Date('2027-01-02T01:00:00Z');
    await sm.storeNewsRecords(db(), 'testcandles', D, [mx, spf, dk('a', 'AAA')] as never, t0);
    await sm.storeNewsRecords(db(), 'testcandles', D, [mx, spf, dk('b', 'BBB'), dk('c', 'CCC')] as never, t1);
    expect(keysOf(row().prev)).toEqual([`a._domainkey.${N}`]);
    expect(row().at).toBe(t1.toISOString());
    // B again: reordered, and with a record more. Not a rotation: A stays the set before, the window stays t1.
    await sm.storeNewsRecords(db(), 'testcandles', D, [dk('c', 'CCC'), dk('b', 'BBB'), spf, mx, { ...mx, value: '20 smtp.lefthanddev.com' }] as never, t2);
    expect(keysOf(row().prev)).toEqual([`a._domainkey.${N}`]);
    expect(keysOf(row().cur)).toEqual([`b._domainkey.${N}`, `c._domainkey.${N}`]);
    expect(row().at).toBe(t1.toISOString());
    // A real new key: that's a rotation, and B becomes the set before.
    await sm.storeNewsRecords(db(), 'testcandles', D, [mx, spf, dk('d', 'DDD')] as never, t2);
    expect(keysOf(row().prev)).toEqual([`b._domainkey.${N}`, `c._domainkey.${N}`]);
    expect(row().at).toBe(t2.toISOString());
    // A key's value changing under the same name is a rotation too.
    await sm.storeNewsRecords(db(), 'testcandles', D, [mx, spf, dk('d', 'EEE')] as never, new Date('2027-01-03T00:00:00Z'));
    expect(keysOf(row().prev)).toEqual([`d._domainkey.${N}`]);
  });

  it('the daily re-check looks up newsletter domains first, then the rest, oldest first', async () => {
    const at = (min: number) => new Date(Date.parse('2027-01-10T12:00:00Z') - min * 60_000).toISOString();
    sqlite.prepare(`INSERT INTO site_mail (site, mail_domain, checked_at) VALUES ('old-mailbox', 'old.example', ?)`).run(at(5000));
    sqlite.prepare(`INSERT INTO site_mail (site, mail_domain, checked_at, news_records_json, news_at) VALUES ('newsy', 'newsy.example', ?, ?, ?)`).run(at(60), JSON.stringify([{ ...mx, name: 'news.newsy.example' }]), at(60));
    const asked: string[] = [];
    const fetchImpl = (async (url: string | URL | Request) => {
      asked.push(new URL(String(url)).searchParams.get('name') ?? '');
      return Response.json({ Status: 3 });
    }) as unknown as typeof fetch;
    expect(await sm.refreshMail(db(), await sm.readMail(db()), fetchImpl, new Date('2027-01-10T12:00:00Z'), 1)).toBe(1);
    expect(asked).toContain('newsy.example');
    expect(asked).not.toContain('old.example');
  });

  it('for a mail domain below its organizational domain, the lookup asks the organizational DMARC too; no answer is no green', async () => {
    sqlite.prepare(`INSERT INTO site_mail (site, mail_domain, news_records_json, news_at) VALUES ('testcandles', 'shop.candles.example', ?, ?)`).run(JSON.stringify([{ type: 'TXT', name: 'k._domainkey.news.shop.candles.example', value: 'v=DKIM1; p=K' }]), '2027-01-01');
    const asked: string[] = [];
    const answer = (fail: boolean) =>
      (async (url: string | URL | Request) => {
        const name = new URL(String(url)).searchParams.get('name') ?? '';
        asked.push(name);
        if (name === '_dmarc.candles.example') return fail ? new Response('down', { status: 502 }) : Response.json({ Status: 0, Answer: [{ type: 16, data: '"v=DMARC1; p=none"' }] });
        return Response.json({ Status: 3 });
      }) as unknown as typeof fetch;
    await sm.checkMail(db(), 'testcandles', answer(false));
    expect(asked).toContain('_dmarc.candles.example');
    expect((await sm.readMailOne(db(), 'testcandles'))!.newsLookup).toMatchObject({ orgDmarc: ['v=DMARC1; p=none'] });
    await sm.checkMail(db(), 'testcandles', answer(true));
    expect((await sm.readMailOne(db(), 'testcandles'))!.newsLookup).toMatchObject({ ok: false });
  });
});

describe('the shared newsletter budget', () => {
  const ORIGIN = 'https://publish.lefthanddev.com';
  const post = (body: Record<string, string>) =>
    marketingRoute.POST(new Request(`${ORIGIN}/api/publish/owner/marketing`, { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/x-www-form-urlencoded', cookie: cookieHeader }, body: new URLSearchParams(body) }));
  const NOW = new Date('2027-01-10T12:00:00Z');
  /** A client with newsletters on, its own cap, and green newsletter records on news.<its domain>. */
  async function greenClient(key: string, cap: number | null) {
    const d = `${key}.example`;
    const n = `news.${d}`;
    const records = [
      { type: 'MX', name: n, value: '10 smtp.lefthanddev.com' },
      { type: 'TXT', name: n, value: 'v=spf1 include:_spf.lefthanddev.com -all' },
      { type: 'TXT', name: `k1._domainkey.${n}`, value: 'v=DKIM1; k=rsa; p=MIIBtest' },
    ] as const;
    const seen = Object.fromEntries(records.map((r) => [`${r.type} ${r.name}`, [sm.normalize(r.type, r.value)]]));
    const news = { ok: true, at: NOW.toISOString(), mx: ['smtp.lefthanddev.com'], spf: [records[1].value], dmarc: [], seen };
    const main = { ok: true, at: NOW.toISOString(), mx: [], spf: [], dmarc: ['v=DMARC1; p=none'], seen: {} };
    sqlite
      .prepare(`INSERT INTO site_mail (site, mail_domain, existing_json, checked_at, news_records_json, news_existing_json, news_at) VALUES (?, ?, ?, ?, ?, ?, '2027-01-01')`)
      .run(key, d, JSON.stringify(main), NOW.toISOString(), JSON.stringify(records), JSON.stringify(news));
    await mk.saveClient(db(), key, { newsletters: true });
    if (cap !== null) await mk.saveMailCap(db(), key, cap);
  }

  it('each green client gets a share in proportion to its cap; together never more than the budget', async () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    try {
      await greenClient('testcandles', null); // the default 200
      await greenClient('testdiner', 500);
      await greenClient('testclub', 1000);
      // A client with the add-on on but no green records takes no share.
      await mk.saveClient(db(), 'madeup-red', { newsletters: true });
      // Week 1 of the warm-up until the owner sets others.
      expect(await mk.mailBudget(db())).toEqual({ hour: 25, day: 100 });
      // Day shares are fixed for the UTC day (review #80): each budget below is read on a day of its own.
      let day = 0;
      const shares = async () => {
        const at = new Date(NOW.getTime() + day++ * 86_400_000);
        return Promise.all(['testcandles', 'testdiner', 'testclub', 'madeup-red'].map((k) => mk.mailShare(db(), k, at)));
      };
      // 25 and 100 × 200/1700, × 500/1700, × 1000/1700, rounded down.
      expect(await shares()).toEqual([{ hour: 2, day: 11 }, { hour: 7, day: 29 }, { hour: 14, day: 58 }, { hour: 0, day: 0 }]);
      await mk.saveMailBudget(db(), { hour: 3400, day: 34000 });
      // The hour never above a client's own cap.
      expect((await shares()).map((x) => x.hour)).toEqual([200, 500, 1000, 0]);
      await mk.saveMailBudget(db(), { hour: 1000, day: 10000 });
      const got = await shares();
      expect(got).toEqual([{ hour: 117, day: 1176 }, { hour: 294, day: 2941 }, { hour: 588, day: 5882 }, { hour: 0, day: 0 }]);
      expect(got.reduce((a, b) => a + b.hour, 0)).toBeLessThanOrEqual(1000);
      expect(got.reduce((a, b) => a + b.day, 0)).toBeLessThanOrEqual(10000);
      // And in the flags, for the site: the shares fixed at the first ask in this hour and on this day (the 25 / 100 budget
      // then), stamped for that hour and day.
      expect(await mk.marketingFlagsFor(db(), 'testdiner')).toMatchObject({ mailCap: 7, mailHourFor: NOW.toISOString().slice(0, 13), mailDay: 29, mailDayFor: NOW.toISOString().slice(0, 10) });
      expect((await mk.marketingFlagsFor(db(), 'madeup-red')).mailCap).toBeUndefined();
      expect((await mk.marketingFlagsFor(db(), 'madeup-red')).mailDay).toBeUndefined();
      // The site reads the day's share only as a whole number from 0 to the most a day can be.
      for (const ok of [0, 100, 200000]) expect(signed.readFlags({ addons: ['newsletters'], mailDay: ok }).mailDay).toBe(ok);
      for (const bad of [-1, 200001, 1.5, '30', null]) expect(signed.readFlags({ addons: ['newsletters'], mailDay: bad }).mailDay, String(bad)).toBeUndefined();
      // The stamps only as a UTC hour and a UTC day.
      expect(signed.readFlags({ addons: [], mailHourFor: '2027-01-10T10', mailDayFor: '2027-01-10' })).toMatchObject({ mailHourFor: '2027-01-10T10', mailDayFor: '2027-01-10' });
      for (const bad of ['2027-01-10', '2027-01-10T10:00', 'today', 10, null]) expect(signed.readFlags({ addons: [], mailHourFor: bad }).mailHourFor, String(bad)).toBeUndefined();
      for (const bad of ['2027-01-10T10', '2027-1-10', 'yesterday', 20270110]) expect(signed.readFlags({ addons: [], mailDayFor: bad }).mailDayFor, String(bad)).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it('day shares are fixed for the UTC day: a client turning green later gets only what is left, never more than the budget (review #80)', async () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    try {
      await greenClient('testcandles', null);
      // Alone at 10:00: all of the day's 100.
      expect(await mk.mailShare(db(), 'testcandles', new Date('2027-01-10T10:00:00Z'))).toEqual({ hour: 25, day: 100 });
      // Another client turns green at 11:00: half the hour now, but nothing of today's day budget is left.
      await greenClient('testdiner', null);
      expect(await mk.mailShare(db(), 'testdiner', new Date('2027-01-10T11:00:00Z'))).toEqual({ hour: 12, day: 0 });
      // The first client keeps its day share all day; the day total stays 100.
      expect((await mk.mailShare(db(), 'testcandles', new Date('2027-01-10T12:00:00Z'))).day).toBe(100);
      expect(sqlite.prepare(`SELECT SUM(share) AS n FROM mail_shares WHERE period = 'D2027-01-10'`).all()).toEqual([{ n: 100 }]);
      // The next UTC day: shared out afresh.
      const next = new Date('2027-01-11T00:05:00Z');
      expect([(await mk.mailShare(db(), 'testcandles', next)).day, (await mk.mailShare(db(), 'testdiner', next)).day]).toEqual([50, 50]);
      // A budget raised mid-day applies from the next day.
      await mk.saveMailBudget(db(), { hour: 25, day: 1000 });
      expect((await mk.mailShare(db(), 'testcandles', new Date('2027-01-11T15:00:00Z'))).day).toBe(50);
      expect((await mk.mailShare(db(), 'testcandles', new Date('2027-01-12T00:05:00Z'))).day).toBe(500);
      // Old days go after a week.
      await mk.mailShare(db(), 'testcandles', new Date('2027-01-20T00:05:00Z'));
      expect(sqlite.prepare(`SELECT COUNT(*) AS n FROM mail_shares WHERE substr(period, 2, 10) < '2027-01-13'`).all()).toEqual([{ n: 0 }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('hour shares are fixed for the UTC hour too: a client turning green mid-hour never takes the hour past its budget (re-review #80)', async () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    try {
      await greenClient('testcandles', null);
      await greenClient('testdiner', null);
      // Budget 25 an hour: candles asks first at 10:00 and gets 12 (half).
      expect((await mk.mailShare(db(), 'testcandles', new Date('2027-01-10T10:00:01Z'))).hour).toBe(12);
      // A third client turns green; diner and club ask later in the same hour: shares come only out of what is left.
      await greenClient('testclub', null);
      const diner = (await mk.mailShare(db(), 'testdiner', new Date('2027-01-10T10:20:00Z'))).hour;
      const club = (await mk.mailShare(db(), 'testclub', new Date('2027-01-10T10:40:00Z'))).hour;
      expect(12 + diner + club).toBeLessThanOrEqual(25);
      expect(sqlite.prepare(`SELECT SUM(share) AS n FROM mail_shares WHERE period = 'H2027-01-10T10'`).all()).toEqual([{ n: 12 + diner + club }]);
      // candles keeps its 12 all hour; the next hour shares out afresh (25 × 200/600 each = 8).
      expect((await mk.mailShare(db(), 'testcandles', new Date('2027-01-10T10:59:00Z'))).hour).toBe(12);
      expect((await mk.mailShare(db(), 'testcandles', new Date('2027-01-10T11:00:00Z'))).hour).toBe(8);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a budget raised mid-day applies from the next day for everyone: a site turning green later gets its share of the day’s first budget', async () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    try {
      await greenClient('testcandles', null);
      expect((await mk.mailShare(db(), 'testcandles', new Date('2027-01-10T09:00:00Z'))).day).toBe(100);
      await mk.saveMailBudget(db(), { hour: 25, day: 1000 });
      await greenClient('testdiner', null);
      // The day's budget was fixed at 100 at its first allocation, all of it taken: nothing left today.
      expect((await mk.mailShare(db(), 'testdiner', new Date('2027-01-10T15:00:00Z'))).day).toBe(0);
      expect(sqlite.prepare(`SELECT budget FROM mail_share_budgets WHERE period = 'D2027-01-10'`).all()).toEqual([{ budget: 100 }]);
      // Tomorrow, the new budget for both.
      expect((await mk.mailShare(db(), 'testdiner', new Date('2027-01-11T00:00:00Z'))).day).toBe(500);
    } finally {
      vi.useRealTimers();
    }
  });

  it('the board’s warning reads the shares actually handed out: a client arriving after the period is used up is named', async () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    try {
      await greenClient('testcandles', null);
      // Alone, candles takes all of this hour's 25 and today's 100.
      await mk.mailShare(db(), 'testcandles', NOW);
      await greenClient('testdiner', null);
      // By proportion diner would get half; what is left is nothing, so it is named.
      expect(await mk.zeroShareClients(db(), NOW)).toEqual(['testdiner']);
      // Next day, both get a share again.
      expect(await mk.zeroShareClients(db(), new Date(NOW.getTime() + 86_400_000))).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('the board warns when the day budget is what gives a green client nothing', async () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    try {
      await greenClient('testcandles', 2000);
      await greenClient('testdiner', null);
      // Plenty an hour, but 10 a day × 200/2200 rounds down to 0.
      await mk.saveMailBudget(db(), { hour: 1000, day: 10 });
      expect(await mk.zeroShareClients(db())).toEqual(['testdiner']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('the board warns when the hour budget gives a green client nothing an hour', async () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    try {
      await greenClient('testcandles', 2000);
      await greenClient('testdiner', null);
      await mk.saveMailBudget(db(), { hour: 5, day: 100 });
      // 5 × 200/2200 rounds down to 0.
      expect(await mk.zeroShareClients(db())).toEqual(['testdiner']);
      ready.newsletters = true;
      const html = renderToStaticMarkup(<MarketingBoard owner={{ email: 'o@example.com', name: 'O' } as never} lastMonth="2026-11" today="2026-12-12" rateCents={3500} mailBudget={{ hour: 5, day: 100 }} zeroShares={['testdiner']} reportsOff cards={[]} />);
      expect(html).toContain('At 5 an hour and 100 a day, one client gets no sends (testdiner).');
    } finally {
      vi.useRealTimers();
    }
  });

  it('a site that isn’t open (paused, taken down, lapsed, trial over) sends nothing and takes no share; open again, it does', async () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    try {
      await greenClient('testcandles', null);
      await greenClient('testdiner', null);
      const ledger = (key: string, status: string, extra: { billing?: string; sub?: string; trialEnds?: string } = {}) =>
        sqlite
          .prepare(`INSERT INTO hosted_sites (site_key, client, status, billing, stripe_subscription_id, trial_ends_at) VALUES (?, ?, ?, ?, ?, ?)
                    ON CONFLICT(site_key) DO UPDATE SET status = excluded.status, billing = excluded.billing, stripe_subscription_id = excluded.stripe_subscription_id, trial_ends_at = excluded.trial_ends_at`)
          .run(key, key, status, extra.billing ?? '', extra.sub ?? '', extra.trialEnds ?? null);
      let hour = 0;
      /** Each read in an hour and day of its own, so the shares are worked out afresh. */
      const at = () => new Date(NOW.getTime() + hour++ * 86_400_000);
      const sharing = async () => [...(await mk.previewMailShares(db(), at())).keys()].sort();
      // Both open (a paying customer): both share.
      ledger('testcandles', 'customer', { billing: 'active', sub: 'sub_madeup1' });
      expect(await sharing()).toEqual(['testcandles', 'testdiner']);
      expect((await mk.marketingFlagsFor(db(), 'testcandles')).mailReady).toBe('news.testcandles.example');
      const closed: [string, Parameters<typeof ledger>[2]][] = [
        ['paused', { billing: 'active', sub: 'sub_madeup1' }],
        ['taken_down', { billing: 'active', sub: 'sub_madeup1' }],
        // Lapsed: overdue, then paused by the lapse clock. Its add-on stays billed (by design) but it sends nothing.
        ['paused', { billing: 'past_due', sub: 'sub_madeup1' }],
        // A trial past its last day is paused with no click.
        ['trial', { trialEnds: '2027-01-01' }],
      ];
      for (const [status, extra] of closed) {
        ledger('testcandles', status, extra);
        const why = `${status} ${JSON.stringify(extra)}`;
        // No share: the open client shares the whole budget.
        const t = at();
        expect([...(await mk.previewMailShares(db(), t)).keys()], why).toEqual(['testdiner']);
        expect(await mk.mailShare(db(), 'testcandles', t), why).toEqual({ hour: 0, day: 0 });
        expect(await mk.mailShare(db(), 'testdiner', t), why).toEqual({ hour: 25, day: 100 });
        // And no mailReady, so the site's own campaign lock holds, whatever its cron does.
        const f = await mk.marketingFlagsFor(db(), 'testcandles');
        expect(f.addons, why).toContain('newsletters');
        expect([f.mailReady, f.mailCap, f.mailDay], why).toEqual([undefined, undefined, undefined]);
        // And it is told why, so its Admin → Email names the pause, not the records.
        expect(f.mailClosed, why).toBe(true);
        // The board card says it is closed.
        expect((await mk.marketingSites(db(), t)).find((x) => x.key === 'testcandles')?.open, why).toBe(false);
      }
      // A past-due customer still in its grace (not paused) is open: billed and sending.
      ledger('testcandles', 'customer', { billing: 'past_due', sub: 'sub_madeup1' });
      expect(await sharing()).toEqual(['testcandles', 'testdiner']);
      // Back to open: sending and its share again.
      ledger('testcandles', 'customer', { billing: 'active', sub: 'sub_madeup1' });
      expect(await sharing()).toEqual(['testcandles', 'testdiner']);
      expect((await mk.marketingFlagsFor(db(), 'testcandles')).mailReady).toBe('news.testcandles.example');
      expect((await mk.marketingSites(db(), NOW)).find((x) => x.key === 'testcandles')?.open).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a paused site is told it is paused even while its records are red; an open one never is', async () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    try {
      // Add-on on, records never checked (red).
      await mk.saveClient(db(), 'testcandles', { newsletters: true });
      expect((await mk.marketingFlagsFor(db(), 'testcandles')).mailClosed).toBeUndefined();
      sqlite.prepare(`UPDATE hosted_sites SET status = 'paused' WHERE site_key = 'testcandles'`).run();
      expect(await mk.marketingFlagsFor(db(), 'testcandles')).toEqual({ addons: ['newsletters'], boardReportOff: false, mailClosed: true });
      // Without the add-on, nothing about sending at all.
      await mk.saveClient(db(), 'testcandles', { newsletters: false });
      expect((await mk.marketingFlagsFor(db(), 'testcandles')).mailClosed).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it('a failed ledger or shares read locks sending but keeps every add-on and the report switch in the answer', async () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    try {
      await greenClient('testcandles', null);
      await mk.saveClient(db(), 'testcandles', { hashtag: true, ownMail: true, seo: true, enabled: false });
      const whole = { addons: ['hashtag', 'newsletters', 'mail', 'seo'], boardReportOff: true };
      expect(await mk.marketingFlagsFor(db(), 'testcandles')).toMatchObject({ ...whole, mailReady: 'news.testcandles.example' });
      // The shares can't be handed out: locked, add-ons kept, and the site told it couldn't be checked (not the records).
      const unchecked = { ...whole, mailUnchecked: true };
      sqlite.exec('ALTER TABLE mail_shares RENAME TO mail_shares_gone');
      expect(await mk.marketingFlagsFor(db(), 'testcandles')).toEqual(unchecked);
      sqlite.exec('ALTER TABLE mail_shares_gone RENAME TO mail_shares');
      // The records can't be read: the same.
      sqlite.exec('ALTER TABLE site_mail RENAME TO site_mail_gone');
      expect(await mk.marketingFlagsFor(db(), 'testcandles')).toEqual(unchecked);
      sqlite.exec('ALTER TABLE site_mail_gone RENAME TO site_mail');
      // The ledger can't be read: the same.
      sqlite.exec('ALTER TABLE hosted_sites RENAME TO hosted_sites_gone');
      expect(await mk.marketingFlagsFor(db(), 'testcandles')).toEqual(unchecked);
      sqlite.exec('ALTER TABLE hosted_sites_gone RENAME TO hosted_sites');
      // Anything else (the client row itself can't be read): everything off, but unchecked, never "the client switched
      // it off" (lib/campaign-stall.ts would otherwise start the two-day clock).
      sqlite.exec('ALTER TABLE marketing_clients RENAME TO marketing_clients_gone');
      expect(await mk.marketingFlagsFor(db(), 'testcandles')).toEqual({ addons: [], boardReportOff: false, mailUnchecked: true });
    } finally {
      vi.useRealTimers();
    }
  });

  it('the paused flag goes through the signed answer, and the lock names the pause instead of the records', () => {
    expect(signed.readFlags(JSON.parse(signed.flagsBody({ addons: ['newsletters'], boardReportOff: false, mailClosed: true })))).toEqual({ addons: ['newsletters'], boardReportOff: false, mailClosed: true });
    expect(JSON.parse(signed.flagsBody({ addons: [], boardReportOff: false }))).not.toHaveProperty('mailClosed');
    for (const bad of ['true', 1, 'yes', null]) expect(signed.readFlags({ addons: [], mailClosed: bad }).mailClosed, String(bad)).toBeUndefined();
    const facts = { showcase: false, preview: false, sender: true, key: true, addon: true, records: false, address: true };
    expect(locks.locksFrom(facts).map((l) => l.id)).toEqual(['records']);
    expect(locks.locksFrom({ ...facts, paused: true })).toEqual([{ id: 'paused', line: 'Your site is paused, so sending is paused too. It starts again when your site is back.' }]);
    // Paused with green records: still locked, by the pause.
    expect(locks.locksFrom({ ...facts, records: true, paused: true }).map((l) => l.id)).toEqual(['paused']);
    // Couldn't be checked: a neutral line, not the records.
    expect(locks.locksFrom({ ...facts, unchecked: true })).toEqual([{ id: 'unchecked', line: 'We couldn’t check your sending just now. We’ll try again within the hour.' }]);
    expect(locks.locksFrom({ ...facts, unchecked: true, paused: true }).map((l) => l.id)).toEqual(['paused']);
    expect(signed.readFlags(JSON.parse(signed.flagsBody({ addons: [], boardReportOff: false, mailUnchecked: true }))).mailUnchecked).toBe(true);
    for (const bad of ['true', 1, null]) expect(signed.readFlags({ addons: [], mailUnchecked: bad }).mailUnchecked, String(bad)).toBeUndefined();
  });

  it('the setup prices line and the minutes log include Email newsletters and SEO tracking setup (0121)', async () => {
    const setup = mk.SETUP_PARTS.filter((p) => p.cents !== null).map((p) => [p.id, p.cents]);
    expect(setup).toEqual([
      ['site', plans.SETUP_FEE.site * 100],
      ['shop', plans.SETUP_FEE.shop * 100],
      ['google', plans.ADD_ONS.google.setup * 100],
      ['hashtag', plans.ADD_ONS.hashtag.setup * 100],
      ['mail', plans.ADD_ONS.mail.setup * 100],
      ['newsletters', plans.ADD_ONS.newsletters.setup * 100],
      ['seo', plans.ADD_ONS.seo.setup * 100],
    ]);
    expect(mk.partOf('newsletters').label).toBe('Email newsletters setup');
    expect(mk.partOf('seo').label).toBe('SEO tracking setup');
    const base = { url: 'https://c.example', reportEmail: '', editorEmail: '', notes: '', hashtag: false, ownMail: false, seo: false, seoCompetitor: '', seoLatest: null, sentAt: null, error: null, reportOn: true, stage: 'preview' as const, live: false, report: null, newsletters: false, mailCap: null };
    const html = renderToStaticMarkup(
      <MarketingBoard
        owner={{ email: 'o@example.com', name: 'O' } as never}
        lastMonth="2026-11"
        today="2026-12-13"
        rateCents={3500}
        reportsOff
        cards={[{ ...base, key: 'testcandles', name: 'Candles', minutes: [{ id: 1, key: 'testcandles', day: '2026-12-13', part: 'newsletters', minutes: 20, note: '' }] } as never]}
      />
    );
    expect(html).toContain('Setup prices are flat: Site $45, Shop $65, Google profile help $15, haSHtag $35, Own mail server $35, Email newsletters $15, SEO tracking $15.');
    expect(html).toMatch(/<option value="newsletters">Email newsletters setup/);
    expect(html).toMatch(/<option value="seo">SEO tracking setup/);
    expect(html).toContain('<strong>Email newsletters setup</strong> · 20 min logged');
    // The owner logs them on the board (0121 applied here, as in every test database).
    for (const part of ['newsletters', 'seo']) expect((await post({ site: 'testcandles', action: 'minutes', day: '2026-12-13', part, minutes: '25', note: '' })).headers.get('location'), part).toContain('did=minutes');
    expect((await mk.listMinutes(db())).map((m) => m.part).sort()).toEqual(['newsletters', 'seo']);
  });

  it('a failed read of the handed-out shares is an error, never “nothing handed out yet”', async () => {
    await greenClient('testcandles', null);
    sqlite.exec('DROP TABLE mail_shares');
    await expect(mk.previewMailShares(db(), NOW)).rejects.toThrow();
  });

  it('the board’s preview is what mailShare hands the site, and reading it hands nothing out', async () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    try {
      const KEYS = ['testcandles', 'testdiner', 'testclub', 'madeup-red', 'madeup-none'];
      const handed = () => sqlite.prepare('SELECT COUNT(*) AS n FROM mail_shares').all();
      /** For each client in turn: the preview, then what mailShare gives (which then stands for the period). */
      const check = async (at: Date) => {
        for (const k of KEYS) {
          const before = (await mk.previewMailShares(db(), at)).get(k);
          const got = await mk.mailShare(db(), k, at);
          expect(before ? { hour: before.hour, day: before.day } : { hour: 0, day: 0 }, `${k} ${at.toISOString()}`).toEqual(got);
          // And again once handed out: the same.
          const after = (await mk.previewMailShares(db(), at)).get(k);
          expect(after ? { hour: after.hour, day: after.day } : { hour: 0, day: 0 }, `${k} after`).toEqual(got);
        }
      };
      await greenClient('testcandles', null);
      await greenClient('testdiner', 500);
      await greenClient('testclub', 1000);
      await mk.saveClient(db(), 'madeup-red', { newsletters: true });
      // Reading the preview writes nothing.
      expect([...(await mk.previewMailShares(db(), NOW)).keys()].sort()).toEqual(['testcandles', 'testclub', 'testdiner']);
      expect(handed()).toEqual([{ n: 0 }]);
      // The weight (cap) the share is worked out from comes with it.
      expect((await mk.previewMailShares(db(), NOW)).get('testcandles')).toEqual({ cap: 200, hour: 2, day: 11 });
      await check(NOW);
      // A budget change mid-day, a client turning green later in the period, and the next hour and day.
      await mk.saveMailBudget(db(), { hour: 3400, day: 34000 });
      await greenClient('testlate', 2000);
      KEYS.push('testlate');
      await check(new Date('2027-01-10T12:30:00Z'));
      await check(new Date('2027-01-10T13:00:00Z'));
      await check(new Date('2027-01-11T00:05:00Z'));
    } finally {
      vi.useRealTimers();
    }
  });

  it('the cap card says it is a weight, and what it gives that client now, or why it gives nothing', () => {
    ready.newsletters = true;
    const base = { url: 'https://c.example', reportEmail: '', editorEmail: '', notes: '', hashtag: false, ownMail: false, seo: false, sentAt: null, error: null, reportOn: true, stage: 'preview' as const, live: false, report: null, minutes: [], newsletters: true };
    const board = (cards: object[]) =>
      renderToStaticMarkup(<MarketingBoard owner={{ email: 'o@example.com', name: 'O' } as never} lastMonth="2026-11" today="2026-12-12" rateCents={3500} mailBudget={{ hour: 25, day: 100 }} reportsOff cards={cards as never} />)
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ');
    const html = board([
      { ...base, key: 'testcandles', name: 'Candles', mailCap: null, mailShare: { cap: 200, hour: 2, day: 11 } },
      { ...base, key: 'testdiner', name: 'Diner', mailCap: 500, mailShare: { cap: 500, hour: 0, day: 0 } },
      { ...base, key: 'testclub', name: 'Club', mailCap: 1000, mailShare: null },
    ]);
    expect(html).toContain('Share of the newsletter budget');
    expect(html).not.toContain('Campaign emails an hour');
    expect(html).toContain('A weight, not a send rate. All clients share one newsletter budget (25 an hour, 100 a day), split in proportion to these numbers, and a client never sends more than its own number an hour.');
    expect(html).toContain('Weight 200, up to 200 an hour. Now about 2 an hour and 11 a day (this UTC hour and day).');
    expect(html).toContain('Weight 500, up to 500 an hour. Now about 0 an hour and 0 a day: its share of the budget rounds down to nothing, so it sends nothing.');
    expect(html).toContain('Weight 1,000, up to 1,000 an hour. Now 0: its sending records aren’t all green yet, so it gets no share of the budget.');
    // A site that isn't open: that is the reason given, not the records.
    expect(board([{ ...base, key: 'testcandles', name: 'Candles', mailCap: null, mailShare: null, open: false }])).toContain(
      'Weight 200, up to 200 an hour. Now 0: the site is paused or taken down, so it sends no newsletters and gets no share of the budget until it is open again.'
    );
    // The shares couldn't be read (mailShare left out): the card says nothing about them rather than something wrong.
    const unread = board([{ ...base, key: 'testcandles', name: 'Candles', mailCap: null }]);
    expect(unread).toContain('Share of the newsletter budget');
    expect(unread).not.toContain('Weight 200');
  });

  it('the owner sets the pair on the board: whole numbers, the day at least the hour, only while newsletters are for sale', async () => {
    expect((await post({ action: 'budget', budget: '50', day: '300' })).headers.get('location')).toContain('error=budget');
    ready.newsletters = true;
    for (const [hour, day] of [['0', '100'], ['-5', '100'], ['20001', '300000'], ['12.5', '100'], ['lots', '100'], ['', '100'], ['50', ''], ['50', '200001'], ['300', '100']])
      expect((await post({ action: 'budget', budget: hour, day })).headers.get('location'), `${hour}/${day}`).toContain('error=budget');
    expect(await mk.mailBudget(db())).toEqual({ hour: 25, day: 100 });
    expect((await post({ action: 'budget', budget: '1,000', day: '10,000' })).headers.get('location')).toContain('did=budget');
    expect(await mk.mailBudget(db())).toEqual({ hour: 1000, day: 10000 });
    // The hourly rate on the same settings row is left alone.
    await mk.saveHourlyRate(db(), 4000);
    await post({ action: 'budget', budget: '50', day: '300' });
    expect([await mk.mailBudget(db()), await mk.hourlyRate(db())]).toEqual([{ hour: 50, day: 300 }, 4000]);
  });

  it('the board shows the budget only while newsletters are for sale', () => {
    const board = (mailBudget?: { hour: number; day: number }) =>
      renderToStaticMarkup(<MarketingBoard owner={{ email: 'o@example.com', name: 'O' } as never} lastMonth="2026-11" today="2026-12-12" rateCents={3500} mailBudget={mailBudget} reportsOff cards={[]} />);
    expect(board({ hour: 120, day: 900 })).not.toContain('id="mk-budget"');
    ready.newsletters = true;
    expect(board({ hour: 120, day: 900 })).toContain('id="mk-budget"');
    expect(board({ hour: 120, day: 900 })).toMatch(/name="budget"[^>]*value="120"/);
    expect(board({ hour: 120, day: 900 })).toMatch(/name="day"[^>]*value="900"/);
    expect(board()).toMatch(/name="budget"[^>]*value="25"/);
    expect(board()).toMatch(/name="day"[^>]*value="100"/);
    // The warm-up beside it: week 1 live, then the owner's steps, each hour cap planned (owner, 2026-12-13).
    const row = (step: string, day: string, hour: string) => new RegExp(`>${step.replace(/[()]/g, '\\$&')}</th><td[^>]*>${day}</td><td[^>]*>${hour}</td></tr>`);
    const html = board();
    // The hour column is labelled planned (the day caps are the owner's), as in the runbook's §5 table.
    expect(html).toMatch(/>An hour \(planned\)<\/th>/);
    expect(html).toMatch(row('Week 1 (live)', '100', '25'));
    expect(html).toMatch(row('Step 2', '200', '50'));
    expect(html).toMatch(row('Step 3', '500', '100'));
    expect(html).toMatch(row('Step 4', '1,000', '150'));
    expect(html).toMatch(row('Step 5', '2,000', '300'));
    expect(html).toMatch(row('Step 6', '5,000', '625'));
    expect(html.match(/\(live\)/g)).toHaveLength(1);
    // The old weekly table is gone: no steady row, nothing past 5,000 a day, no week timing.
    for (const old of ['Steady', '10,000', 'Week 2', 'week 5', '2,500']) expect(html, old).not.toContain(old);
    // The help says each step is its own yes, the budget stays under the mail server's caps, and the 200-an-hour rule.
    expect(html).toContain('Never set them above the mail server’s caps: raise the two together, the mail server first.');
    expect(html).toContain('Each step below is its own yes, taken only while Postmaster and SNDS are green, complaints stay under 0.1% and hard bounces under 2%; nothing rises by itself.');
    expect(html).toContain('Every client stays at 200 an hour (the lowest weight) until Step 6, 5,000 a day: no client at 500 an hour or more before it.');
    expect(html).toContain('A planned hour cap is about 1/4 to 1/8 of its day cap and is set in that step’s yes.');
  });

  it('the warm-up data: the owner’s day caps, planned hour caps within 1/4 to 1/8 of each, week 1 the default budget', async () => {
    const items = await import('@/lib/marketing-todo-items');
    expect(items.MAIL_WARMUP).toEqual([
      { step: 'Week 1', day: 100, hour: 25, live: true },
      { step: 'Step 2', day: 200, hour: 50, live: false },
      { step: 'Step 3', day: 500, hour: 100, live: false },
      { step: 'Step 4', day: 1000, hour: 150, live: false },
      { step: 'Step 5', day: 2000, hour: 300, live: false },
      { step: 'Step 6', day: 5000, hour: 625, live: false },
    ]);
    // Only week 1 is live, and it is the budget until the owner sets another.
    expect(items.MAIL_WARMUP.filter((w) => w.live)).toEqual([{ step: 'Week 1', day: items.DEFAULT_MAIL_DAY_BUDGET, hour: items.DEFAULT_MAIL_BUDGET, live: true }]);
    for (const w of items.MAIL_WARMUP) {
      expect(w.hour, w.step).toBeGreaterThanOrEqual(w.day / 8);
      expect(w.hour, w.step).toBeLessThanOrEqual(w.day / 4);
    }
    // Every row fits what the board accepts.
    for (const w of items.MAIL_WARMUP) expect(mk.cleanMailBudgets(String(w.hour), String(w.day)), w.step).toEqual({ hour: w.hour, day: w.day });
  });
});
