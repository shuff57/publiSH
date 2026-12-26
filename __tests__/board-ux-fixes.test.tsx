// The owner board's UX fixes of 2026-12-18 (docs/ux-council.md locks kept): the sign-in note in plain words and said once,
// "Next:" worded as an action, one name for sites not tracked, a retry beside the launch-check message, the own-domain fold,
// the new-password separation, bigger checkboxes, and the phone rows. Rendered from made-up cards, no database.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { OwnerSites, type TrialCard } from '@/components/owner/OwnerAdmin';
import type { HostedSite } from '@/lib/trials';
import { stageOf } from '@/lib/trials';
import type { OwnerSiteRow } from '@/lib/publish-owner-sites';
import { signInLine } from '@/lib/sign-in-status';

const CSS = readFileSync(path.join(process.cwd(), 'components/owner/OwnerAdmin.module.css'), 'utf8');
const NOW = new Date('2026-12-18T12:00:00Z');

const ledger = (key: string, o: Partial<HostedSite> = {}): HostedSite => ({
  key, client: `Client ${key}`, editorEmail: '', status: 'preview', trialStartedAt: null, trialEndsAt: null, plan: '', setupPaid: false, notes: '',
  stripeCustomerId: '', stripeSubscriptionId: '', billing: '', pastDueSince: null, pausedAt: null, billingEventAt: null, messageSentAt: null, messageSentKind: '',
  ...o,
} as HostedSite);
const card = (key: string, o: Omit<Partial<TrialCard>, 'site'> & { site?: Partial<HostedSite> } = {}): TrialCard => {
  const site = ledger(key, o.site);
  const { site: _drop, ...rest } = o;
  void _drop;
  return { key, name: key, url: `https://${key}.lefthanddev.com`, editorUrl: '', site, tracked: true, stage: stageOf(site, NOW), message: null, messageTitle: '', endsOn: '', email: `${key}@x.test`, stageFromBoard: true, domainReady: true, ...rest };
};
const row = (key: string): OwnerSiteRow => ({ key, name: key, url: `https://${key}.lefthanddev.com`, open: 'handoff', staging: false });
const owner = { email: 'owner@example.com', name: 'Owner' } as never;
const NO_SECRET = signInLine({ open: 'handoff', staging: false }, { kind: 'no-secret' });
const NO_ANSWER = signInLine({ open: 'handoff', staging: false }, { kind: 'no-answer' });
const OK = signInLine({ open: 'handoff', staging: false }, { kind: 'answered', signIn: { lhdOwn: false, password: true } });
const board = (cards: TrialCard[], signIn: (typeof NO_SECRET)[] = [], extra: Record<string, unknown> = {}) =>
  renderToStaticMarkup(<OwnerSites owner={owner} rows={cards.map((c) => row(c.key))} reach={cards.map(() => 'up' as const)} signIn={signIn} error={null} cards={cards} {...extra} />);
const cardOf = (html: string, key: string) => {
  const from = html.indexOf(`id="site-${key}"`);
  const to = html.indexOf('id="site-', from + 10);
  return html.slice(from, to === -1 ? undefined : to);
};

describe('the sign-in note', () => {
  it('two cards missing the same thing: said once under the tiles, in plain words, technical name behind Details, nothing on the cards', () => {
    const html = board([card('aa'), card('bb')], [NO_SECRET, NO_SECRET]);
    // One line that names the sites (each a link to its card), not "these 2 sites" (2026-12-20).
    expect(html).toContain('Open admin will ask you to sign in on <a href="#site-aa">Client aa</a> and <a href="#site-bb">Client bb</a>.');
    expect(html.match(/data-part="sign-in"/g)).toHaveLength(1);
    // The board note sits before the first card, and the technical name only inside a Details fold.
    expect(html.indexOf('data-part="sign-in"')).toBeLessThan(html.indexOf('id="site-aa"'));
    expect(html).toMatch(/<summary>Details<\/summary><p[^>]*>Client aa, Client bb: publiSH can’t sign you in to them yet\. Sign-in: publiSH has no PUBLISH_HANDOFF_SECRET/);
    const visible = html.replace(/<details[\s\S]*?<\/details>/g, '');
    expect(visible).not.toContain('PUBLISH_HANDOFF_SECRET');
    expect(cardOf(html, 'aa')).not.toContain('sign-in');
  });

  it('one card alone keeps its own note (plain words, Details); a card that differs keeps its own beside a shared one', () => {
    const one = board([card('aa'), card('bb')], [NO_SECRET, OK]);
    expect(cardOf(one, 'aa')).toContain('Open admin will ask you to sign in to this site');
    expect(cardOf(one, 'aa')).toContain('<summary>Details</summary>');
    expect(cardOf(one, 'bb')).toContain('Sign-in: LeftHandDev (through publiSH’s login page) · username and password on.');
    const mixed = board([card('aa'), card('bb'), card('cc')], [NO_SECRET, NO_SECRET, NO_ANSWER]);
    expect(mixed).toContain('Open admin will ask you to sign in on <a href="#site-aa">Client aa</a> and <a href="#site-bb">Client bb</a>.');
    expect(cardOf(mixed, 'aa')).not.toContain('data-part="sign-in"');
    expect(cardOf(mixed, 'cc')).toContain('Signing in through publiSH isn’t working on this site yet');
    expect(cardOf(mixed, 'cc').replace(/<details[\s\S]*?<\/details>/g, '')).not.toContain('PUBLISH_HANDOFF_SECRET');
  });
});

describe('the progress chip', () => {
  it('names the next step as an action, and a done step stays in the past', () => {
    const html = cardOf(board([card('aa')]), 'aa');
    expect(html).toContain('Next: send the preview');
    expect(html).not.toContain('Next: Preview sent');
    const trial = cardOf(board([card('bb', { site: { status: 'trial', trialStartedAt: '2026-12-01T00:00:00Z', trialEndsAt: '2027-02-01T00:00:00Z' } })]), 'bb');
    expect(trial).toContain('✓ Preview sent');
    expect(trial).toContain('✓ Free trial');
    expect(trial).toContain('Next: make it live');
  });
});

describe('one name for sites not tracked', () => {
  it('the tile and the section both say "Not tracked yet"', () => {
    const html = board([card('aa', { tracked: false })]);
    expect(html).not.toContain('Not on the board yet');
    // Section title, and the tile (its last word and arrow kept together).
    expect(html).toMatch(/<h2[^>]*>Not tracked yet <span/);
    expect(html).toMatch(/href="#stage-untracked"[\s\S]*?Not tracked <span class="[^"]*">yet\u00a0<span aria-hidden="true">→/);
  });
});

describe('the launch checks that could not be read', () => {
  it('has a Check again link that reloads the board at that card', () => {
    const html = cardOf(board([card('aa', { launch: null, site: { status: 'trial', trialStartedAt: '2026-12-01T00:00:00Z', trialEndsAt: '2027-02-01T00:00:00Z' } })]), 'aa');
    expect(html).toContain('The launch checks could not be read.');
    expect(html).toMatch(/<a href="\/admin\?recheck=aa#site-aa"[^>]*>Check again<\/a>/);
    expect(html).not.toContain('reload this board');
  });
});

describe('the own-domain fold', () => {
  it('one plain line shows; the bare-domain details sit behind a fold; a missing Cloudflare connection is one plain line', () => {
    const html = cardOf(board([card('aa', { domain: null })]), 'aa');
    expect(html).toContain('Usually the www address.');
    expect(html).toMatch(/<summary>Using a bare domain\?<\/summary>[\s\S]*CNAME flattening/);
    expect(html.replace(/<details class="[^"]*howto[^"]*">[\s\S]*?<\/details>/g, '')).not.toContain('CNAME flattening');
    const off = cardOf(board([card('aa', { domain: null, domainReady: false })]), 'aa');
    expect(off).toContain('Setup unavailable');
    expect(off).toContain('publiSH’s Cloudflare connection has to be set up first.');
    expect(off.indexOf('Cloudflare connection')).toBeLessThan(off.indexOf('name="hostname"'));
    const disabled = off.match(/<input[^>]*name="hostname"[^>]*>/)?.[0] ?? '';
    expect(disabled).toContain('disabled=""');
    expect(disabled).toContain('aria-describedby="domain-off-aa"');
    expect(disabled).toContain('placeholder="Domain setup unavailable"');
    expect(off).toContain('id="domain-off-aa"');
    expect(off).not.toMatch(/Usually the www address|Using a bare domain|CNAME flattening|placeholder="www.example.com"/);
    expect(off).toMatch(/<button[^>]*disabled=""[^>]*>Add the domain/);
    expect(html).not.toMatch(/domain-off-aa|Setup unavailable/);
  });
});

describe('Make a new password', () => {
  it('keeps the button, with the warning before it, apart from Copy', () => {
    const html = cardOf(board([card('aa', { password: 'maple-river-42' })]), 'aa');
    expect(html.indexOf('Copy</button>')).toBeLessThan(html.indexOf('Making a new password means the old one stops working'));
    expect(html.indexOf('Making a new password means the old one stops working')).toBeLessThan(html.indexOf('Make a new password</button>'));
    expect(html).not.toContain('confirm(');
    // Under the info rows on the card's left edge (council 4): no longer indented in the value column under a dashed rule.
    expect(html).toMatch(/<\/dl><form[^>]*action="\/api\/publish\/owner\/preview-password"/);
    expect(CSS).not.toMatch(/\.pwForm \{[^}]*dashed/);
  });
});

describe('phone and tap targets (CSS)', () => {
  it('checkbox rows are at least 32px tall and the box is larger than 13px', () => {
    expect(CSS).toMatch(/\.check \{[^}]*min-height: 32px/);
    expect(CSS).toMatch(/\.check input\[type='checkbox'\] \{[^}]*width: 20px; height: 20px/);
  });

  it('the links under the title are one wrapping row; each tile keeps its arrow with its last word', () => {
    const html = board([card('aa', { site: { status: 'trial', trialStartedAt: '2026-12-01T00:00:00Z', trialEndsAt: '2027-02-01T00:00:00Z' } })]);
    expect(html).toMatch(/<nav aria-label="Other owner pages"[^>]*>[\s\S]*Marketing →[\s\S]*Notes →[\s\S]*Policies →[\s\S]*Makers →<\/a><\/nav>/);
    expect(CSS).toMatch(/\.boardLinks \{[^}]*flex-wrap: wrap[^}]*justify-content: flex-start/);
    expect(html).toMatch(/Free <span class="[^"]*">trials\u00a0<span aria-hidden="true">→<\/span><\/span>/);
    expect(CSS).toMatch(/\.noBreak \{ white-space: nowrap; \}/);
    // The stage grid and sign-out controls both have to fit a 320px viewport.
    expect(CSS).toMatch(/\.overview \{[^}]*repeat\(auto-fit, minmax\(128px, 1fr\)\)/);
    expect(CSS).toMatch(/@media \(min-width: 380px\) and \(max-width: 640px\) \{\s*\.overview \{ grid-template-columns: repeat\(3, 1fr\)/);
    expect(CSS).toMatch(/@media \(max-width: 379px\) \{\s*\.tools \{[^}]*\}\s*\.tools form button \{[^}]*padding-inline: 4px/);
  });
});

describe('what stays as the owner locked it', () => {
  it('keeps the stage form values and the danger fold, and no new filled button', () => {
    const html = cardOf(board([card('aa', { site: { status: 'trial', trialStartedAt: '2026-12-01T00:00:00Z', trialEndsAt: '2027-02-01T00:00:00Z' } })]), 'aa');
    for (const v of ['customer', 'pause', 'takedown']) expect(html).toContain(`name="action" value="${v}"`);
    expect(html).toContain('<summary>Pause or take down</summary>');
  });
});
