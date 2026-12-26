// The owner board's third council round (2026-12-20, docs/ux-council.md locks kept): Copy message outlined off the lead
// card, one neutral sign-in line that names the sites, the Stripe reason inside Billing, live sites with an open step on the
// needs-a-look line, a Next chip that goes somewhere, Make it live that looks disabled until ticked, and the password row.
// Rendered from made-up cards (no database, no network); jsdom can't start here, so the browser parts are read from source.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { OwnerSites, attentionOf, subscriptionDone, type TrialCard } from '@/components/owner/OwnerAdmin';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from '@/components/owner/OwnerAdmin.module.css';
import type { HostedSite } from '@/lib/trials';
import { stageOf } from '@/lib/trials';
import { signInLine } from '@/lib/sign-in-status';
import type { OwnerSiteRow } from '@/lib/publish-owner-sites';

const CSS = readFileSync(path.join(process.cwd(), 'components/owner/OwnerAdmin.module.css'), 'utf8');
const KEYS = readFileSync(path.join(process.cwd(), 'components/owner/BoardKeys.tsx'), 'utf8');
const NOW = new Date('2026-12-20T12:00:00Z');

const ledger = (key: string, o: Partial<HostedSite> = {}): HostedSite => ({
  key, client: `Client ${key}`, editorEmail: '', status: 'preview', trialStartedAt: null, trialEndsAt: null, plan: '', setupPaid: false, notes: '',
  stripeCustomerId: '', stripeSubscriptionId: '', billing: '', pastDueSince: null, pausedAt: null, billingEventAt: null, messageSentAt: null, messageSentKind: '',
  ...o,
} as HostedSite);
const INVITE = 'Hi! Your site is ready.\nPassword: [password]';
/** The same invite with its password put in, as the page does when the board keeps one. */
const READY = 'Hi! Your site is ready.\nPassword: maple-river-42';
const card = (key: string, o: Omit<Partial<TrialCard>, 'site'> & { site?: Partial<HostedSite> } = {}): TrialCard => {
  const site = ledger(key, o.site);
  const { site: _drop, ...rest } = o;
  void _drop;
  const stage = stageOf(site, NOW);
  return { key, name: key, url: `https://${key}.lefthanddev.com`, editorUrl: '', site, tracked: true, stage, message: stage.message ? INVITE : null, messageTitle: 'Message to send', endsOn: '', email: `${key}@x.test`, stageFromBoard: true, domainReady: true, ...rest };
};
const row = (key: string): OwnerSiteRow => ({ key, name: key, url: `https://${key}.lefthanddev.com`, open: 'handoff', staging: false });
const owner = { email: 'owner@example.com', name: 'Owner' } as never;
type Line = ReturnType<typeof signInLine>;
const board = (cards: TrialCard[], extra: Record<string, unknown> = {}, signIn: Line[] = []) =>
  renderToStaticMarkup(<OwnerSites owner={owner} rows={cards.map((c) => row(c.key))} reach={cards.map(() => 'up' as const)} signIn={signIn} error={null} cards={cards} now={NOW} {...extra} />);
const cardOf = (html: string, key: string) => {
  const from = html.indexOf(`id="site-${key}"`);
  const to = html.indexOf('id="site-', from + 10);
  return html.slice(from, to === -1 ? undefined : to);
};
const strip = (html: string) => /data-part="needs-look"[^>]*>[\s\S]*?<\/p>/.exec(html)?.[0] ?? '';
const primaryButtons = (html: string) => (html.match(new RegExp(`<button[^>]*class="[^"]*\\b${ui.primary}\\b[^"]*"[^>]*>[^<]*`, 'g')) ?? []).map((b) => b.replace(/<[^>]*>/g, ''));
const copyButtonClass = (c: string) => /<button type="button" class="([^"]*)"[^>]*>Copy message</.exec(c)?.[1];
const TRIAL = { status: 'trial' as const, trialStartedAt: '2026-12-01T00:00:00Z', trialEndsAt: '2027-02-01T00:00:00Z' };
const LIVE_UNSUBSCRIBED = { status: 'customer' as const, plan: 'shop' as const, setupPaid: true };
const NO_SECRET = signInLine({ open: 'handoff', staging: false }, { kind: 'no-secret' });
const NO_LOGIN = signInLine({ open: 'link', staging: false }, null);
/** A CSS rule's body, by its exact selector (the first one). */
const rule = (selector: string) => {
  const at = CSS.indexOf(`${selector} {`);
  return at === -1 ? '' : CSS.slice(at, CSS.indexOf('}', at) + 1);
};

describe('1. Copy message when it is not the card’s step', () => {
  // Since 2026-12-20 (council 4) every card fills its own step's button: Copy message once the message is complete, Make a
  // password while [password] is still in it. Off its step, Copy message is the same outlined button as Mark as sent.
  it('is the same outlined button as Mark as sent, never a lighter look; a complete message fills it', () => {
    const html = board([card('aa', { message: READY }), card('bb')]);
    expect(copyButtonClass(cardOf(html, 'aa'))).toBe(ui.primary);
    expect(copyButtonClass(cardOf(html, 'bb'))).toBe(`${ui.secondary} ${styles.control}`);
    expect(cardOf(html, 'bb')).toContain(`class="${ui.secondary} ${styles.control}" data-busy="Saving…">Mark as sent`);
    expect(primaryButtons(html)).toEqual(['Copy message', 'Make a password']);
  });

  it('keeps “Copied <date>” (CopyButton remember) on every Copy message', () => {
    const src = readFileSync(path.join(process.cwd(), 'components/owner/OwnerAdmin.tsx'), 'utf8');
    expect(src).toMatch(/<CopyButton text=\{c\.message\}[^>]*remember>Copy message<\/CopyButton>/);
  });
});

describe('2. one neutral sign-in line that names the sites', () => {
  it('two shared reasons become ONE line naming every site (each a link), one Details fold with each reason, not red', () => {
    const cards = [card('aa'), card('bb'), card('cc', { tracked: false }), card('dd', { tracked: false })];
    const html = board(cards, {}, [NO_SECRET, NO_SECRET, NO_LOGIN, NO_LOGIN]);
    const lines = html.match(/<div class="[^"]*" data-part="sign-in"[^>]*>/g) ?? [];
    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toContain('data-kind');
    expect(html).toContain('Open admin will ask you to sign in on <a href="#site-aa">Client aa</a>, <a href="#site-bb">Client bb</a>, <a href="#site-cc">cc</a> and <a href="#site-dd">dd</a>.');
    expect(html).not.toMatch(/these \d+ sites/);
    const fold = /data-shared=""[\s\S]*?<summary>Details<\/summary>([\s\S]*?)<\/details>/.exec(html)?.[1] ?? '';
    expect(fold.match(/<p /g)).toHaveLength(2);
    expect(fold).toContain('Client aa, Client bb: publiSH can’t sign you in to them yet. Sign-in: publiSH has no PUBLISH_HANDOFF_SECRET');
    expect(fold).toContain('cc, dd: Open admin goes to each site’s own sign-in page. Sign-in: LeftHandDev through publiSH isn’t set up');
    // Nothing technical outside the fold, and nothing on the cards.
    expect(html.replace(/<details[\s\S]*?<\/details>/g, '')).not.toMatch(/PUBLISH_HANDOFF_SECRET|publishLogin/);
    for (const k of ['aa', 'bb', 'cc', 'dd']) expect(cardOf(html, k)).not.toContain('data-part="sign-in"');
  });

  it('a card alone with its reason keeps its own line, also neutral; red stays for real failures', () => {
    const html = board([card('aa'), card('bb')], {}, [NO_SECRET, null]);
    const own = /<div class="[^"]*"( data-kind="[^"]*")? data-part="sign-in"/.exec(cardOf(html, 'aa'));
    expect(own).not.toBeNull();
    expect(own?.[1]).toBeUndefined();
    // A failed stage change is still an alert.
    const failed = board([card('aa')], { error: 'x', errorSite: 'aa', did: 'start' });
    expect(cardOf(failed, 'aa')).toContain('data-kind="alert" role="alert">Start the free trial didn’t go through');
  });
});

describe('3. reasons where the block is', () => {
  it('Stripe off: Billing says so in place, with the same How to connect Stripe fold as the top line; the buttons stay disabled', () => {
    const c = cardOf(board([card('aa')]), 'aa');
    const billing = c.slice(c.indexOf('id="billing-aa"'));
    expect(billing).toMatch(/data-part="billing-off">Stripe isn’t connected yet\. <details[^>]*><summary>How to connect Stripe<\/summary>/);
    expect(billing).toMatch(/disabled="" title="Off until Stripe is connected; this button wakes up once it is\."[^>]*>Create setup invoice/);
    // The top line stays as it was.
    expect(board([card('aa')])).toContain('Billing is off: Stripe isn’t connected yet');
  });

  it('Stripe on: no such line', () => {
    expect(board([card('aa')], { stripe: 'test' })).not.toContain('data-part="billing-off"');
  });
});

describe('4. live sites with the owner’s step on the needs-a-look line', () => {
  it('names a live site with no subscription yet, or a cancelled one; not one that is paid up or has a subscription', () => {
    expect(attentionOf(card('aa', { site: LIVE_UNSUBSCRIBED }))).toEqual(['no subscription yet']);
    expect(attentionOf(card('aa', { site: { ...LIVE_UNSUBSCRIBED, billing: 'canceled', stripeSubscriptionId: 'sub_1' } }))).toEqual(['subscription cancelled']);
    expect(attentionOf(card('aa', { site: { ...LIVE_UNSUBSCRIBED, billing: 'active' } }))).toEqual([]);
    expect(attentionOf(card('aa', { site: { ...LIVE_UNSUBSCRIBED, stripeSubscriptionId: 'sub_1' } }))).toEqual([]);
    // A failed payment and an unpaid setup fee keep their own single reason.
    expect(attentionOf(card('aa', { site: { ...LIVE_UNSUBSCRIBED, billing: 'past_due', pastDueSince: '2026-12-18T00:00:00Z' } }))).toEqual(['payment failed, reminder not sent']);
    expect(attentionOf(card('aa', { site: { status: 'customer', plan: 'site' } }))).toEqual(['setup fee not paid, note not sent']);
  });

  it('agrees with the card’s progress chips: the reason shows exactly when Subscription is the Next step', () => {
    for (const site of [LIVE_UNSUBSCRIBED, { ...LIVE_UNSUBSCRIBED, billing: 'active' as const }, { ...LIVE_UNSUBSCRIBED, stripeSubscriptionId: 'sub_1' }, { ...LIVE_UNSUBSCRIBED, billing: 'canceled' as const, stripeSubscriptionId: 'sub_1' }]) {
      const c = card('aa', { site });
      const chipNext = cardOf(board([c]), 'aa').includes('Next: set up the subscription');
      expect(chipNext).toBe(!subscriptionDone(c.site));
      expect(attentionOf(c).length > 0).toBe(chipNext);
    }
  });

  it('on the board line with a link and its reason; the preview keeps its one filled button', () => {
    const html = board([card('live', { site: LIVE_UNSUBSCRIBED }), card('pp', { message: READY })]);
    expect(strip(html)).toContain('<a href="#site-live">Client live</a> (no subscription yet)');
    expect(primaryButtons(html)).toEqual(['Copy message']);
    expect(copyButtonClass(cardOf(html, 'pp'))).toBe(ui.primary);
    // Alone on the board it has no filled button (nothing on it to press until Stripe is connected).
    expect(primaryButtons(board([card('live', { site: LIVE_UNSUBSCRIBED })]))).toEqual([]);
  });
});

describe('5. the Next chip goes somewhere', () => {
  const cases: [string, Partial<HostedSite>, string][] = [
    ['preview', {}, 'send the preview'],
    ['paused', { status: 'paused' }, 'start the free trial'],
    ['trial', TRIAL, 'make it live'],
    ['fee', { status: 'customer', plan: 'site' }, 'get the setup fee paid'],
    ['sub', LIVE_UNSUBSCRIBED, 'set up the subscription'],
  ];
  for (const [key, site, todo] of cases) {
    it(`“Next: ${todo}” links to a target inside the same card`, () => {
      const c = cardOf(board([card(key, { site })]), key);
      const m = new RegExp(`<li data-next="true"><a href="#([^"]+)" data-jump="">Next: ${todo}</a></li>`).exec(c);
      expect(m).not.toBeNull();
      expect(c).toContain(`id="${m![1]}"`);
      expect(c).not.toContain('data-flat');
    });
  }

  it('goes to the right thing: the message fold, the stage form, the Client and billing fold', () => {
    expect(cardOf(board([card('aa')]), 'aa')).toMatch(/<details id="message-aa"[^>]*><summary>Message to send/);
    expect(cardOf(board([card('aa', { site: { status: 'paused' } })]), 'aa')).toMatch(/<form id="start-aa"[^>]*><input type="hidden" name="site" value="aa"\/><input type="hidden" name="action" value="start"\/>/);
    expect(cardOf(board([card('aa', { site: TRIAL })]), 'aa')).toMatch(/<form id="live-aa"[^>]*><input type="hidden" name="site" value="aa"\/><input type="hidden" name="action" value="customer"\/>/);
    expect(cardOf(board([card('aa', { site: LIVE_UNSUBSCRIBED })]), 'aa')).toMatch(/<details id="billing-aa"[^>]*><summary>Client and billing/);
  });

  it('with nothing on the card to press it is a flat label, not a link', () => {
    const c = cardOf(board([card('aa', { message: null })]), 'aa');
    expect(c).toContain('<li data-next="true" data-flat="true">Next: send the preview</li>');
    expect(c).not.toContain('data-jump');
    expect(rule('.steps li[data-flat]')).toContain('border-color: var(--border)');
  });

  it('BoardKeys opens the folds around the target and the target fold itself, then focuses it (no reliance on the browser)', () => {
    expect(KEYS).toMatch(/closest\?\.\('a\[data-jump\]'\)/);
    expect(KEYS).toMatch(/for \(let d = target\.closest\('details'\); d; d = d\.parentElement\?\.closest\('details'\) \?\? null\) d\.open = true;/);
    expect(KEYS).toMatch(/if \(target instanceof HTMLDetailsElement\) target\.open = true;/);
    expect(KEYS).toContain("document.addEventListener('click', onClick)");
    expect(KEYS).toContain("document.removeEventListener('click', onClick)");
  });
});

describe('6. Make it live while boxes are unticked', () => {
  it('looks disabled (dashed, faded) by CSS only: the button stays enabled, the boxes stay required, the form value is the same', () => {
    const c = cardOf(board([card('aa', { site: TRIAL, launch: { contact: 'form', domainRequested: false } })]), 'aa');
    const block = c.slice(c.indexOf(`class="${styles.liveBlock}"`));
    expect(c).toMatch(new RegExp(`<div class="${styles.liveBlock}">`)); // no data-ready before a tick
    expect(block).toMatch(/<button type="submit" class="[^"]*" data-busy="Making it live…">Make it live<\/button>/);
    expect(block.match(/<input type="checkbox"[^>]*required=""/g)?.length).toBeGreaterThan(0);
    expect(c).toContain('name="action" value="customer"');
    const look = rule('.liveBlock:not([data-ready]) .liveRow button:not(:disabled)');
    expect(look).toContain('border-style: dashed');
    expect(look).toContain('opacity: 0.45');
  });
});

describe('7. the password row', () => {
  it('the label sits on the masked field’s line (baseline), and the value column can shrink without pushing the card wide', () => {
    const facts = rule('.facts');
    expect(facts).toContain('grid-template-columns: max-content minmax(0, 1fr)');
    expect(facts).toContain('align-items: baseline');
    expect(rule('.facts dd')).toContain('min-width: 0');
  });

  it('the masked value stays on one line; Show and Copy wrap under it; on a phone it takes the free width', () => {
    expect(rule('.secret')).toMatch(/display: flex; flex-wrap: wrap/);
    const code = rule('.secret code');
    for (const d of ['white-space: nowrap', 'min-width: 0', 'max-width: 100%', 'overflow-x: auto']) expect(code).toContain(d);
    expect(code).not.toContain('flex: 1');
    const at = CSS.indexOf('/* The masked password takes the row');
    expect(CSS.slice(at)).toMatch(/^[^}]*\.secret code \{ flex: 1 1 auto; \}/);
    // ...inside the phone media query, not on desktop (where it would stretch into a wide box of dots).
    const before = CSS.slice(0, at);
    expect(before.lastIndexOf('@media (max-width: 640px)')).toBeGreaterThan(before.lastIndexOf('\n}\n'));
  });
});
