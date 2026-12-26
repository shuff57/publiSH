// The owner board's fourth council round (2026-12-20): every card fills one button, its own Next step's (Make a password
// while the message still has [password], in the note that names it; Copy message once nothing is left to fill), Copy
// message asks once before copying a blank; the card's blocks on one left edge and one width; and "Couldn't check" says
// when, with a Check again that asks that one site again (app/api/publish/owner/reach).
// Rendered from made-up cards (no database for the board, an in-memory one for the route); jsdom can't start here, so
// the browser parts are read from source.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import { TEST_LEDGER_SQL } from './helpers/test-sites';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from '@/components/owner/OwnerAdmin.module.css';
import type { HostedSite } from '@/lib/trials';
import { stageOf } from '@/lib/trials';
import type { OwnerSiteRow, Reach } from '@/lib/publish-owner-sites';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));

const { OwnerSites, cardFill } = await import('@/components/owner/OwnerAdmin');
type TrialCard = import('@/components/owner/OwnerAdmin').TrialCard;
const { agoShort } = await import('@/components/owner/ReachStatus');
const owner = await import('@/lib/publish-owner');
const { setSiteKey } = await import('@/lib/site');
const { showcaseGate } = await import('@/lib/showcase');
const { ownerSiteRows } = await import('@/lib/publish-owner-sites');
const reachRoute = await import('@/app/api/publish/owner/reach/route');

const read = (f: string) => readFileSync(path.join(process.cwd(), f), 'utf8');
const CSS = read('components/owner/OwnerAdmin.module.css');
const COPY = read('components/owner/CopyButton.tsx');
const REACH_SRC = read('components/owner/ReachStatus.tsx');
const NOW = new Date('2026-12-20T12:00:00Z');

const ledger = (key: string, o: Partial<HostedSite> = {}): HostedSite => ({
  key, client: `Client ${key}`, editorEmail: '', status: 'preview', trialStartedAt: null, trialEndsAt: null, plan: '', setupPaid: false, notes: '',
  stripeCustomerId: '', stripeSubscriptionId: '', billing: '', pastDueSince: null, pausedAt: null, billingEventAt: null, messageSentAt: null, messageSentKind: '',
  ...o,
} as HostedSite);
const BLANK = 'Hi! Your site is ready.\nPassword: [password]';
const READY = 'Hi! Your site is ready.\nPassword: maple-river-42';
const card = (key: string, o: Omit<Partial<TrialCard>, 'site'> & { site?: Partial<HostedSite> } = {}): TrialCard => {
  const site = ledger(key, o.site);
  const { site: _drop, ...rest } = o;
  void _drop;
  const stage = stageOf(site, NOW);
  return { key, name: key, url: `https://${key}.lefthanddev.com`, editorUrl: '', site, tracked: true, stage, message: stage.message ? BLANK : null, messageTitle: 'Message to send', endsOn: '', email: `${key}@x.test`, stageFromBoard: true, domainReady: true, ...rest };
};
const row = (key: string): OwnerSiteRow => ({ key, name: key, url: `https://${key}.lefthanddev.com`, open: 'handoff', staging: false });
const ownerSession = { email: 'owner@example.com', name: 'Owner' } as never;
const board = (cards: TrialCard[], extra: Record<string, unknown> = {}, reach: Reach = 'up') =>
  renderToStaticMarkup(<OwnerSites owner={ownerSession} rows={cards.map((c) => row(c.key))} reach={cards.map(() => reach)} error={null} cards={cards} now={NOW} {...extra} />);
const cardOf = (html: string, key: string) => {
  const from = html.indexOf(`id="site-${key}"`);
  const to = html.indexOf('id="site-', from + 10);
  return html.slice(from, to === -1 ? undefined : to);
};
const primaryButtons = (html: string) => (html.match(new RegExp(`<button[^>]*class="[^"]*\\b${ui.primary}\\b[^"]*"[^>]*>[^<]*`, 'g')) ?? []).map((b) => b.replace(/<[^>]*>/g, ''));
const count = (s: string, part: string) => s.split(part).length - 1;
const sentMark = (site: Partial<HostedSite>) => ({ messageSentAt: '2026-12-15T10:00:00Z', messageSentKind: stageOf(ledger('x', site), NOW).sentKey ?? '' });
/** A CSS rule's body, by its exact selector (the first one). */
const rule = (selector: string) => {
  const at = CSS.indexOf(`${selector} {`);
  return at === -1 ? '' : CSS.slice(at, CSS.indexOf('}', at) + 1);
};
const SETUP_NOTE = 'A setup fee of [amount].\nYour invoice: [invoice link]';
const PAYMENT_NOTE = 'The last payment didn’t go through. Update your card: [card link]';
const LIVE_SETUP = { status: 'customer' as const, plan: 'site' as const };
const PAST_DUE = { status: 'customer' as const, plan: 'site' as const, setupPaid: true, billing: 'past_due' as const, pastDueSince: '2026-12-18T00:00:00Z', stripeCustomerId: 'cus_1', stripeSubscriptionId: 'sub_1' };

describe('1. one filled button on every card: its Next step’s', () => {
  it('A client card: while the message has [password], Make a password is filled, inside the note that names the blank; Copy message is outlined', () => {
    const html = board([card('cn')]);
    const c = cardOf(html, 'cn');
    expect(primaryButtons(c)).toEqual(['Make a password']);
    const note = /<div class="[^"]*" data-kind="warn" data-part="blanks">[\s\S]*?<\/div>/.exec(c)?.[0] ?? '';
    expect(note).toContain('Still to fill in before you send: [password].');
    expect(note).toMatch(new RegExp(`<form[^>]*action="/api/publish/owner/preview-password"[^>]*><input type="hidden" name="site" value="cn"/><button type="submit" class="${ui.primary}"[^>]*>Make a password</button></form>`));
    // Proximity: the note and its button, then Copy message (outlined) under them.
    expect(c.indexOf('Still to fill in')).toBeLessThan(c.indexOf('>Make a password</button>'));
    expect(c.indexOf('>Make a password</button>')).toBeLessThan(c.indexOf('>Copy message</button>'));
    expect(c).toMatch(new RegExp(`<button type="button" class="${ui.secondary} ${styles.control}"[^>]*>Copy message</button>`));
    // One password form on the card, never two (the info rows show "None kept yet." without a second button).
    expect(count(c, 'action="/api/publish/owner/preview-password"')).toBe(1);
    expect(c).toContain('None kept yet.');
  });

  it('Juniper: once the message is complete, Copy message is filled; Mark as sent, Start the free trial and Open admin stay outlined', () => {
    const html = board([card('jn', { password: 'maple-river-42', message: READY })]);
    const c = cardOf(html, 'jn');
    expect(primaryButtons(c)).toEqual(['Copy message']);
    for (const label of ['Mark as sent', 'Start the free trial', 'Open admin ↗', 'Make a new password']) expect(c).toMatch(new RegExp(`<button[^>]*class="[^"]*${ui.secondary}[^"]*"[^>]*>${label}<`));
    expect(c).not.toContain('data-part="blanks"');
  });

  it('every card on a board fills exactly one, each its own step’s, not only the most urgent one', () => {
    const p = { status: 'preview' as const };
    const html = board([card('aa'), card('bb', { password: 'maple-river-42', message: READY }), card('cc', { site: { ...p, ...sentMark(p) }, password: 'maple-river-42', message: READY })]);
    expect(primaryButtons(cardOf(html, 'aa'))).toEqual(['Make a password']);
    expect(primaryButtons(cardOf(html, 'bb'))).toEqual(['Copy message']);
    expect(primaryButtons(cardOf(html, 'cc'))).toEqual(['Start the free trial']);
    // The Next line is said once, above the filled Start the free trial.
    expect(count(cardOf(html, 'cc'), 'You sent it. Next, start the free trial.')).toBe(1);
  });

  it('a blank only a disabled button could fill leaves Copy message filled (it asks before copying); a working fixer is filled', () => {
    // Setup-fee note, Stripe off: Create setup invoice is disabled, so it is not the filled one.
    const off = cardOf(board([card('ss', { site: LIVE_SETUP, message: SETUP_NOTE })]), 'ss');
    expect(primaryButtons(off)).toEqual(['Copy message']);
    expect(off).toMatch(/<button[^>]*disabled=""[^>]*>Create setup invoice/);
    // Stripe on: Create setup invoice under the note is filled (Billing's own one stays outlined), and it comes before Copy message.
    const on = cardOf(board([card('ss', { site: LIVE_SETUP, message: SETUP_NOTE })], { stripe: 'test' }), 'ss');
    expect(primaryButtons(on)).toEqual(['Create setup invoice']);
    expect(on.indexOf(`class="${ui.primary}" data-busy="Asking Stripe…">Create setup invoice`)).toBeLessThan(on.indexOf('>Copy message</button>'));
    // A payment reminder with a Stripe customer: Make the card link.
    const pay = cardOf(board([card('pp', { site: PAST_DUE, message: PAYMENT_NOTE })], { stripe: 'test' }), 'pp');
    expect(primaryButtons(pay)).toEqual(['Make the card link']);
  });

  it('nothing filled where the Next step has no button, on an untracked card, or on a card whose press just failed; Copy link leads after a link is made', () => {
    expect(primaryButtons(board([card('ll', { site: { status: 'customer', plan: 'site', setupPaid: true, billing: 'active' } })]))).toEqual([]);
    expect(primaryButtons(board([card('uu', { tracked: false })]))).toEqual([]);
    const failed = board([card('aa')], { error: 'The site didn’t make a password just now.', errorSite: 'aa', did: 'password' });
    expect(primaryButtons(cardOf(failed, 'aa'))).toEqual([]);
    // The password form is back with the info rows then, once.
    expect(count(cardOf(failed, 'aa'), 'action="/api/publish/owner/preview-password"')).toBe(1);
    const made = board([card('ss', { site: LIVE_SETUP, message: SETUP_NOTE })], { made: { url: 'https://pay.example/x', site: 'ss', kind: 'setup_invoice' }, stripe: 'test' });
    expect(primaryButtons(cardOf(made, 'ss'))).toEqual(['Copy link']);
  });

  it('no filled button is ever a disabled one', () => {
    const html = board([card('ss', { site: LIVE_SETUP, message: SETUP_NOTE }), card('pp', { site: { ...PAST_DUE, stripeCustomerId: '' }, message: PAYMENT_NOTE }), card('aa', { stageFromBoard: false })]);
    expect(html).not.toMatch(new RegExp(`<button[^>]*class="${ui.primary}"[^>]*disabled=""`));
    // A preview whose site makes no password here: Copy message, which asks first.
    expect(cardFill(card('aa', { stageFromBoard: false }), null)).toBe('copy');
  });

  it('Copy message carries the blanks it would copy, and only then', () => {
    const blank = cardOf(board([card('aa')]), 'aa');
    expect(blank).toMatch(/<button type="button"[^>]*data-blanks="\[password\]"[^>]*>Copy message</);
    const ready = cardOf(board([card('bb', { password: 'maple-river-42', message: READY })]), 'bb');
    expect(ready).not.toContain('data-blanks');
  });

  it('Copy message asks once, inline, before copying a blank; Ctrl/Cmd+Enter goes through the same question; no window.confirm', () => {
    expect(COPY).toMatch(/function press\(\) \{\s*if \(blanks\.length > 0\) setState\('confirm'\);\s*else void copy\(\);/);
    expect(COPY).toContain('onClick={press}');
    expect(COPY).toContain('pressRef.current();');
    expect(COPY).not.toMatch(/copyRef|onClick=\{copy\}/);
    expect(COPY).toContain('It still has {blanks.join(\', \')}. Copy anyway?');
    expect(COPY).toMatch(/>Copy anyway<\/button>/);
    expect(COPY).toMatch(/>Not yet<\/button>/);
    expect(COPY).not.toContain('confirm(');
  });
});

describe('2. one left edge and one width on the card', () => {
  it('Make a new password sits under the info rows on the card’s edge, not in the value column under a dashed rule', () => {
    const c = cardOf(board([card('jn', { password: 'maple-river-42', message: READY })]), 'jn');
    expect(c).toMatch(new RegExp(`<div class="${styles.info}"><dl class="${styles.facts}">[\\s\\S]*?</dl><form[^>]*action="/api/publish/owner/preview-password"`));
    expect(c).toContain('Need a different one? Making a new password means the old one stops working.');
    expect(rule('.pwForm')).not.toMatch(/dashed|border-top|padding-top/);
  });

  it('the go-live box, its checklist, the client form and the receipt email run the card’s width like the message box', () => {
    // .fields is shared with forms off the card (Add a site, Marketing, Policies), which keep their 640px; on a card it is lifted.
    expect(rule('.site .fields')).toContain('max-width: none');
    for (const sel of ['.liveBlock', '.launchCheck', '.jobWide']) {
      const rules = CSS.split(`\n${sel} {`).slice(1).concat(CSS.split(`\n  ${sel} {`).slice(1)).map((r) => r.slice(0, r.indexOf('}')));
      expect(rules.length, sel).toBeGreaterThan(0);
      // No cap narrower than the card (the phone's "max-width: none" is allowed).
      for (const r of rules) expect(r, sel).not.toMatch(/max-width: \d/);
    }
  });

  it('keeps the phone rules: the forward row never wraps into a second column, and nothing new is wider than the card', () => {
    const phone = CSS.slice(CSS.indexOf("/* Make it live's box fills the width; its button too. */"));
    expect(phone.slice(0, phone.indexOf('}\n}') + 3)).toMatch(/\.forward \{ flex-wrap: nowrap; \}/);
    expect(rule('.reachStatus')).toMatch(/flex-wrap: wrap/);
    expect(rule('.pwForm')).toMatch(/flex-wrap: wrap/);
  });
});

describe('3. “Couldn’t check” says when, with Check again', () => {
  it('a failed look shows how long ago and a Check again for that card, outlined; an answering site shows neither', () => {
    const html = board([card('jn', { password: 'maple-river-42', message: READY })], {}, 'unknown');
    const c = cardOf(html, 'jn');
    expect(c).toMatch(/data-reach="unknown" title="The site didn’t answer[^"]*" aria-live="polite">Couldn’t check, just now</);
    const form = /<form[^>]*action="\/api\/publish\/owner\/reach"[^>]*>[\s\S]*?<\/form>/.exec(c)?.[0] ?? '';
    expect(form).toContain('method="post"');
    expect(form).toContain('<input type="hidden" name="site" value="jn"/>');
    expect(form).toMatch(new RegExp(`<button type="submit" class="${ui.secondary} ${styles.small}"[^>]*>Check site again</button>`));
    expect(primaryButtons(c)).toEqual(['Copy message']);
    const up = cardOf(board([card('jn')], {}, 'up'), 'jn');
    expect(up).toMatch(/data-reach="up"[^>]*>Answering</);
    expect(up).not.toContain('/api/publish/owner/reach');
    // Not answering (a server error) gets the time and the button too; an untracked card as well.
    expect(cardOf(board([card('dd')], {}, 'down'), 'dd')).toContain('>Not answering, just now<');
    expect(cardOf(board([card('uu', { tracked: false })], {}, 'unknown'), 'uu')).toContain('>Check site again</button>');
  });

  it('counts the time in short words', () => {
    const at = '2026-12-20T12:00:00Z';
    const ms = (m: number) => NOW.getTime() + m * 60_000;
    expect(agoShort(at, ms(0))).toBe('just now');
    expect(agoShort(at, ms(1))).toBe('a minute ago');
    expect(agoShort(at, ms(2))).toBe('2 min ago');
    expect(agoShort(at, ms(125))).toBe('2 h ago');
    expect(agoShort(at, ms(60 * 24))).toBe('a day ago');
    expect(agoShort(at, ms(60 * 72))).toBe('3 days ago');
    expect(agoShort('not a date', ms(5))).toBe('just now');
  });

  it('the button asks the route for JSON, says Checking… at once, and the clock moves after the first render (no hydration mismatch)', () => {
    expect(REACH_SRC).toContain("headers: { accept: 'application/json' }");
    expect(REACH_SRC).toContain("busy ? 'Checking…'");
    expect(REACH_SRC).toMatch(/useSyncExternalStore\(subscribe, \(\) => Math\.floor\(Date\.now\(\) \/ STEP\), \(\) => serverStep\)/);
    // OwnerAdmin (a server module) imports components from this client file.
    expect(read('components/owner/OwnerAdmin.tsx')).toContain("import ReachStatus, { ReachCard, ReachDetail, ReachHelp } from './ReachStatus';");
  });
});

describe('3b. the Check again route', () => {
  const ORIGIN = 'https://publish.lefthanddev.com';
  const SESSION = 's'.repeat(48);
  let cookie = '';
  const post = (body: Record<string, string>, headers: Record<string, string> = {}) =>
    new Request(`${ORIGIN}/api/publish/owner/reach`, { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/x-www-form-urlencoded', cookie, ...headers }, body: new URLSearchParams(body) });
  const asked: string[] = [];
  let answer: () => Promise<Response> = async () => new Response(null, { status: 200 });
  beforeEach(async () => {
    sqlite = openMemoryDb();
    const dir = path.join(process.cwd(), 'migrations');
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
    sqlite.exec(TEST_LEDGER_SQL);
    setSiteKey('showcase');
    vi.stubEnv('PUBLISH_OWNER_SESSION_SECRET', SESSION);
    cookie = (await owner.ownerSessionCookie({ email: 'owner@example.com', name: 'Owner' }, SESSION)).split(';')[0];
    asked.length = 0;
    answer = async () => new Response(null, { status: 200 });
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => { asked.push(String(input)); return answer(); }));
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    setSiteKey('4u3d');
  });
  const JSON_ASK = { accept: 'application/json' };

  it('asks only that site, at the board’s own address for it, and answers its reach', async () => {
    const r = ownerSiteRows()[0];
    const res = await reachRoute.POST(post({ site: r.key }, JSON_ASK));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { reach: Reach; checkedAt: string };
    expect(body.reach).toBe('up');
    expect(Number.isFinite(Date.parse(body.checkedAt))).toBe(true);
    expect(asked).toEqual([`${r.url}/`]);
    answer = async () => { throw new Error('offline'); };
    expect(((await (await reachRoute.POST(post({ site: r.key }, JSON_ASK))).json()) as { reach: Reach }).reach).toBe('unknown');
    answer = async () => new Response(null, { status: 502 });
    expect(((await (await reachRoute.POST(post({ site: r.key }, JSON_ASK))).json()) as { reach: Reach }).reach).toBe('down');
  });

  it('never fetches an address the page sends, and an unknown key asks nobody', async () => {
    const res = await reachRoute.POST(post({ site: 'nope', url: 'https://evil.example' }, JSON_ASK));
    expect(res.status).toBe(404);
    expect(asked).toEqual([]);
  });

  it('a plain form post (no script) goes back to the card, where the board’s reload asks again', async () => {
    const r = ownerSiteRows()[0];
    const res = await reachRoute.POST(post({ site: r.key }));
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`${ORIGIN}/admin#site-${r.key}`);
    expect(asked).toEqual([]);
  });

  it('nobody on a site that is not publiSH, from another origin, or signed out; let through publiSH’s gate as a POST', async () => {
    const key = ownerSiteRows()[0].key;
    expect(showcaseGate(new Request(`${ORIGIN}/api/publish/owner/reach`, { method: 'POST' }))).toBeNull();
    expect((await reachRoute.POST(post({ site: key }, { origin: 'https://evil.example', ...JSON_ASK }))).status).toBe(403);
    cookie = '';
    expect((await reachRoute.POST(post({ site: key }, JSON_ASK))).status).toBe(401);
    expect((await reachRoute.POST(post({ site: key }))).headers.get('location')).toBe(`${ORIGIN}/admin?error=signed_out`);
    setSiteKey('4u3d');
    expect((await reachRoute.POST(post({ site: key }, JSON_ASK))).status).toBe(404);
    expect(asked).toEqual([]);
  });
});
