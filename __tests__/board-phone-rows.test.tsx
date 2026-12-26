// The owner board on a phone (2026-12-20, docs/ux-council.md locks kept): a card's info rows (Editor login, Password with
// Show/Copy and Make a new password, Trial ends, Account, Checked, Their setup, Visits) sit under one "Login and details"
// fold, closed on a phone with a one-phrase status, and open with no summary on a wider screen. One copy of every control.
// Rendered from made-up cards (no database, no network); BoardKeys' width and Esc rules are checked at source level
// (jsdom can't start in this repo).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { OwnerSites, infoFolded, infoStatus, type TrialCard } from '@/components/owner/OwnerAdmin';
import { PHONE_QUERY, INFO_FOLD, escapeTarget } from '@/components/owner/BoardKeys';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import type { HostedSite } from '@/lib/trials';
import { stageOf } from '@/lib/trials';
import type { OwnerSiteRow } from '@/lib/publish-owner-sites';

const CSS = readFileSync(path.join(process.cwd(), 'components/owner/OwnerAdmin.module.css'), 'utf8');
const KEYS = readFileSync(path.join(process.cwd(), 'components/owner/BoardKeys.tsx'), 'utf8');
const NOW = new Date('2026-12-18T12:00:00Z');

const ledger = (key: string, o: Partial<HostedSite> = {}): HostedSite => ({
  key, client: `Client ${key}`, editorEmail: '', status: 'preview', trialStartedAt: null, trialEndsAt: null, plan: '', setupPaid: false, notes: '',
  stripeCustomerId: '', stripeSubscriptionId: '', billing: '', pastDueSince: null, pausedAt: null, billingEventAt: null, messageSentAt: null, messageSentKind: '',
  ...o,
} as HostedSite);
const INVITE = 'Hi! Your site is ready.\nPassword: [password]';
const card = (key: string, o: Omit<Partial<TrialCard>, 'site'> & { site?: Partial<HostedSite> } = {}): TrialCard => {
  const site = ledger(key, o.site);
  const { site: _drop, ...rest } = o;
  void _drop;
  const stage = stageOf(site, NOW);
  return { key, name: key, url: `https://${key}.lefthanddev.com`, editorUrl: '', site, tracked: true, stage, message: stage.message ? INVITE : null, messageTitle: 'Message to send', endsOn: '', email: `${key}@x.test`, stageFromBoard: true, domainReady: true, ...rest };
};
const row = (key: string): OwnerSiteRow => ({ key, name: key, url: `https://${key}.lefthanddev.com`, open: 'handoff', staging: false });
const owner = { email: 'owner@example.com', name: 'Owner' } as never;
const board = (cards: TrialCard[], extra: Record<string, unknown> = {}) =>
  renderToStaticMarkup(<OwnerSites owner={owner} rows={cards.map((c) => row(c.key))} reach={cards.map(() => 'up' as const)} error={null} cards={cards} now={NOW} {...extra} />);
const cardOf = (html: string, key: string) => {
  const from = html.indexOf(`id="site-${key}"`);
  const to = html.indexOf('id="site-', from + 10);
  return html.slice(from, to === -1 ? undefined : to);
};
const count = (s: string, part: string) => s.split(part).length - 1;
const primaryButtons = (html: string) => (html.match(new RegExp(`<button[^>]*class="[^"]*\\b${ui.primary}\\b[^"]*"[^>]*>[^<]*`, 'g')) ?? []).map((b) => b.replace(/<[^>]*>/g, ''));
/** The info fold's opening tag and summary on a card. */
const foldOf = (c: string) => /<details[^>]*data-fold="info"[^>]*>\s*<summary>[\s\S]*?<\/summary>/.exec(c)?.[0] ?? '';
const PW = 'sample-pass-word';
const SETUP = { stepsDone: 3, steps: 5, answered: 9, questions: 12 };
const TRIAL = { status: 'trial' as const, trialStartedAt: '2026-12-01T00:00:00Z', trialEndsAt: '2027-02-01T00:00:00Z' };

describe('the Login and details fold', () => {
  it('holds the info rows under one closed fold named for them, with a one-phrase status from the card', () => {
    const html = board([card('aa', { password: PW, setup: SETUP })]);
    const c = cardOf(html, 'aa');
    const fold = foldOf(c);
    expect(fold).toContain('<summary>Login and details<span');
    expect(fold).toContain('>Login ready, 9 of 12 answered</span>');
    expect(fold).not.toMatch(/<details[^>]*\sopen/);
    // Every info row is inside it, after the summary and before the fold closes.
    const body = c.slice(c.indexOf(fold), c.indexOf('</details>', c.indexOf(fold)));
    for (const dt of ['Editor login', 'Password', 'Their setup']) expect(body).toContain(`<dt>${dt}</dt>`);
  });

  it('says where things stand in a few words, only from data the card already has', () => {
    expect(infoStatus(card('aa', { password: PW, setup: SETUP }))).toBe('Login ready, 9 of 12 answered');
    expect(infoStatus(card('aa', { setup: null }))).toBe('No password yet, setup not read');
    expect(infoStatus(card('aa', { site: TRIAL, endsOn: 'February 1, 2027', visits: 40 }))).toBe('No password yet');
    expect(infoStatus(card('aa', { site: { status: 'customer', plan: 'site', setupPaid: true, billing: 'active' } }))).toBe('Subscription paid up');
    expect(infoStatus(card('aa', { site: { status: 'customer', plan: 'site', billing: 'past_due' } }))).toBe('Payment failed');
    expect(infoStatus(card('aa', { site: { status: 'paused', pausedAt: '2026-12-01T00:00:00Z', plan: 'site' } }))).toBe('No subscription yet');
  });

  it('a live site folds its Account and Checked rows too; a lone Editor login row (taken down) stays as it is, a fold would make it longer', () => {
    const live = cardOf(board([card('aa', { site: { status: 'customer', plan: 'shop', setupPaid: true, billing: 'active' } })]), 'aa');
    expect(foldOf(live)).toContain('>Subscription paid up</span>');
    expect(live.slice(live.indexOf('data-fold="info"'))).toMatch(/^[^]*?<dt>Account<\/dt>[^]*<dt>Checked<\/dt>[^]*?<\/details>/);
    const down = card('aa', { site: { status: 'taken_down', pausedAt: '2026-11-01T00:00:00Z' } });
    expect(infoFolded(down)).toBe(false);
    const c = cardOf(board([down]), 'aa');
    expect(c).not.toContain('data-fold="info"');
    expect(count(c, '<dt>Editor login</dt>')).toBe(1);
  });

  it('has one copy of every control: one password box, one Show, one Copy, one Make a new password form, one fold', () => {
    const html = board([card('aa', { password: PW, setup: SETUP }), card('bb', { setup: SETUP }), card('cc', { site: TRIAL, password: PW, visits: 3 })]);
    for (const k of ['aa', 'bb', 'cc']) {
      const c = cardOf(html, k);
      expect(count(c, 'data-fold="info"')).toBe(1);
      expect(count(c, '>Login and details<')).toBe(1);
      expect(count(c, '<dt>Editor login</dt>')).toBe(1);
      expect(count(c, '<dt>Password</dt>')).toBe(1);
      expect(count(c, 'action="/api/publish/owner/preview-password"')).toBe(1);
    }
    for (const k of ['aa', 'cc']) {
      const c = cardOf(html, k);
      expect(count(c, `id="pw-${k}"`)).toBe(1);
      expect(count(c, 'aria-label="Show the password for')).toBe(1);
      expect(count(c, '>Make a new password</button>')).toBe(1);
    }
    expect(count(html, 'id="pw-')).toBe(2);
  });

  it('the password form posts exactly as before: POST to the owner route, the site key its only field, the same button', () => {
    const c = cardOf(board([card('aa', { password: PW })]), 'aa');
    const form = /<form[^>]*action="\/api\/publish\/owner\/preview-password"[^>]*>[\s\S]*?<\/form>/.exec(c)?.[0] ?? '';
    const open = /^<form[^>]*>/.exec(form)?.[0] ?? '';
    expect(open).toContain('method="post"');
    expect(open).toContain('action="/api/publish/owner/preview-password"');
    expect(form.match(/name="[^"]*"/g)).toEqual(['name="site"']);
    expect(form).toContain('<input type="hidden" name="site" value="aa"/>');
    expect(form).toMatch(/<button type="submit"[^>]*data-busy="Making a password…"[^>]*>Make a new password<\/button>/);
  });

  it('opens on its own finish: a password just made, or one that failed; otherwise closed', () => {
    const made = cardOf(board([card('aa', { password: PW })], { saved: 'aa', did: 'password' }), 'aa');
    expect(foldOf(made)).toMatch(/<details[^>]*\sopen=""/);
    expect(made).toContain('new password made');
    const failed = cardOf(board([card('aa')], { error: 'The site didn’t answer.', errorSite: 'aa', did: 'password' }), 'aa');
    expect(foldOf(failed)).toMatch(/<details[^>]*\sopen=""/);
    const other = cardOf(board([card('aa', { site: TRIAL })], { saved: 'aa', did: 'start' }), 'aa');
    expect(foldOf(other)).not.toMatch(/\sopen=""/);
  });
});

describe('desktop is unchanged; the phone gets the fold', () => {
  it('wider than a phone the summary is hidden and the rows show open even while the fold is closed', () => {
    const wide = /@media \(min-width: 641px\) \{\n((?:  [^\n]*\n)+)\}/.exec(CSS)?.[1] ?? '';
    expect(wide).toContain('.infoFold > summary { display: none; }');
    expect(wide).toContain('.infoFold::details-content { content-visibility: visible; display: block; }');
    // On desktop the fold has no border or padding of its own, so the rows sit where they did.
    expect(wide).toContain('.infoFold { padding: 0; border-bottom: 0; }');
  });

  it('the phone breakpoint is the board’s own (max-width: 640px), and BoardKeys uses the same one', () => {
    expect(PHONE_QUERY).toBe('(max-width: 640px)');
    const phone = CSS.slice(CSS.lastIndexOf(`@media ${PHONE_QUERY} {`));
    expect(phone).toMatch(/\.infoFold \{ border-top: 1px solid var\(--border\); \}/);
    // A live card (no stage buttons under the fold): one rule between the fold and the next ones, not two.
    expect(phone).toMatch(/\.infoFold \+ \.panels \{ border-top: 0; margin-top: -12px; \}/);
    expect(KEYS).toContain('window.matchMedia(PHONE_QUERY)');
    expect(INFO_FOLD).toBe('details[data-fold="info"]');
  });

  it('BoardKeys opens the rows on a wider screen, closes them when it narrows, and Esc there passes over them', () => {
    expect(KEYS).toMatch(/if \(!phone\.matches\) folds\(\)\.forEach\(\(d\) => \(d\.open = true\)\)/);
    expect(KEYS).toMatch(/d\.open = !e\.matches/);
    expect(KEYS).toContain("phone.addEventListener('change', onWidth)");
    expect(KEYS).toContain("phone.removeEventListener('change', onWidth)");
    expect(KEYS).toContain('closest(escapeTarget(phone.matches))');
    expect(escapeTarget(false)).toBe('details[open]:not([data-fold="info"])');
    expect(escapeTarget(true)).toBe('details[open]');
  });
});

describe('what stays in view and what the owner locked', () => {
  it('above the fold: name, address, stage pill, Open admin, the progress chips with Next, the Next line, then the stage buttons outside it', () => {
    const html = board([card('aa', { password: PW, setup: SETUP, site: { status: 'preview', ...{ messageSentAt: '2026-12-15T10:00:00Z', messageSentKind: stageOf(ledger('x'), NOW).sentKey ?? '' } }, launch: null })]);
    const c = cardOf(html, 'aa');
    const fold = c.indexOf('data-fold="info"');
    const foldEnd = c.indexOf('</details>', fold);
    for (const part of ['Client aa', 'aa.lefthanddev.com', 'Open admin', 'Next:']) {
      expect(c.indexOf(part), part).toBeGreaterThan(-1);
      expect(c.indexOf(part), part).toBeLessThan(fold);
    }
    // The one filled button (Start the free trial here) is not inside the fold, and its Next line is said right above it.
    expect(primaryButtons(html)).toEqual(['Start the free trial']);
    const next = c.indexOf('You sent it. Next, start the free trial.');
    expect(next).toBeGreaterThan(foldEnd);
    expect(next).toBeLessThan(c.indexOf('>Start the free trial<'));
  });

  it('a card without the filled button keeps its “When you …” Next line above the fold', () => {
    const html = board([card('aa', { password: PW }), card('bb', { password: PW, setup: SETUP })]);
    const c = cardOf(html, 'bb');
    expect(c.indexOf('When you send it, start the free trial.')).toBeGreaterThan(-1);
    expect(c.indexOf('When you send it, start the free trial.')).toBeLessThan(c.indexOf('data-fold="info"'));
  });

  it('the message that is the Next step still opens first, above the fold; each card fills its step’s button', () => {
    const html = board([card('aa', { password: PW }), card('bb')]);
    const c = cardOf(html, 'aa');
    // aa keeps a password (the board puts it in), so copying is its step; bb has none yet, so Make a password is.
    expect(primaryButtons(c)).toEqual(['Copy message']);
    expect(primaryButtons(cardOf(html, 'bb'))).toEqual(['Make a password']);
    expect(c).toMatch(/<details[^>]*open=""[^>]*>\s*<summary>Message to send/);
    expect(c.indexOf('Message to send')).toBeLessThan(c.indexOf('data-fold="info"'));
  });

  it('stage form values, the danger fold last, other fold statuses, and the needs-a-look line are as they were', () => {
    const html = board([card('aa', { site: TRIAL, launch: { contact: 'form', domainRequested: false }, setup: SETUP })]);
    const c = cardOf(html, 'aa');
    for (const v of ['customer', 'pause', 'takedown']) expect(c).toContain(`name="action" value="${v}"`);
    expect(c.lastIndexOf('<summary>')).toBe(c.indexOf('<summary>Pause or take down</summary>'));
    expect(c).toMatch(/<summary>Client and billing<span class="[^"]*">No plan, setup fee unpaid<\/span><\/summary>/);
    expect(html).toContain('data-part="needs-look"');
    expect(primaryButtons(html).length).toBeLessThanOrEqual(1);
  });
});
