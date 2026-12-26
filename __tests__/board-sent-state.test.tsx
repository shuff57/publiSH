// The owner board after Mark as sent on a preview (2026-12-20 test-site check): the press is a form post that comes back
// to a fresh server render, so the card's status badge and its progress chips have to read the sent record too, the same
// one its Next line already reads ("You sent it."). And on a phone, Copy message's "Copy anyway?" question lines up with
// the button's left edge. Rendered from made-up cards; jsdom can't start here, so the CSS and CopyButton are read from source.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import type { HostedSite } from '@/lib/trials';
import { messageSent, stageOf } from '@/lib/trials';
import type { OwnerSiteRow } from '@/lib/publish-owner-sites';

const { OwnerSites, cardFill } = await import('@/components/owner/OwnerAdmin');
type TrialCard = import('@/components/owner/OwnerAdmin').TrialCard;

const read = (f: string) => readFileSync(path.join(process.cwd(), f), 'utf8');
const CSS = read('components/owner/OwnerAdmin.module.css');
const COPY = read('components/owner/CopyButton.tsx');
const NOW = new Date('2026-12-20T12:00:00Z');

const ledger = (key: string, o: Partial<HostedSite> = {}): HostedSite => ({
  key, client: `Client ${key}`, editorEmail: '', status: 'preview', trialStartedAt: null, trialEndsAt: null, plan: '', setupPaid: false, notes: '',
  stripeCustomerId: '', stripeSubscriptionId: '', billing: '', pastDueSince: null, pausedAt: null, billingEventAt: null, messageSentAt: null, messageSentKind: '',
  ...o,
} as HostedSite);
const READY = 'Hi! Your site is ready.\nPassword: maple-river-42';
const card = (key: string, site: Partial<HostedSite> = {}): TrialCard => {
  const s = ledger(key, site);
  const stage = stageOf(s, NOW);
  return { key, name: key, url: `https://${key}.lefthanddev.com`, editorUrl: '', site: s, tracked: true, stage, message: stage.message ? READY : null, messageTitle: 'Message to send', endsOn: '', email: `${key}@x.test`, stageFromBoard: true, domainReady: true, password: 'maple-river-42' };
};
const row = (key: string): OwnerSiteRow => ({ key, name: key, url: `https://${key}.lefthanddev.com`, open: 'handoff', staging: false });
const ownerSession = { email: 'owner@example.com', name: 'Owner' } as never;
const board = (cards: TrialCard[], extra: Record<string, unknown> = {}) =>
  renderToStaticMarkup(<OwnerSites owner={ownerSession} rows={cards.map((c) => row(c.key))} reach={cards.map(() => 'up' as const)} error={null} cards={cards} now={NOW} {...extra} />);
const cardOf = (html: string, key: string) => {
  const from = html.indexOf(`id="site-${key}"`);
  const to = html.indexOf('id="site-', from + 10);
  return html.slice(from, to === -1 ? undefined : to);
};
const primaryButtons = (html: string) => (html.match(new RegExp(`<button[^>]*class="[^"]*\\b${ui.primary}\\b[^"]*"[^>]*>[^<]*`, 'g')) ?? []).map((b) => b.replace(/<[^>]*>/g, ''));
/** Marked sent the way the trial route does it: the kind is the stage's own sentKey at that moment (lib/trials.ts markSent). */
const sentMark = (site: Partial<HostedSite>) => ({ messageSentAt: '2026-12-19T10:00:00Z', messageSentKind: stageOf(ledger('x', site), NOW).sentKey ?? '' });
/** The rule bodies for a selector, every place it appears (the base rule, then any phone override). */
const rules = (selector: string) => CSS.split(`${selector} {`).slice(1).map((r) => r.slice(0, r.indexOf('}')));
const phoneBlocks = () => CSS.split('@media (max-width: 640px) {').slice(1).join('\n');

describe('1. Mark as sent on a preview: status, progress and Next agree', () => {
  it('before the press: "Preview, not sent" and "Next: send the preview"', () => {
    const c = cardOf(board([card('pv')]), 'pv');
    expect(c).toContain('>Preview, not sent</span>');
    expect(c).toContain('Next: send the preview');
    expect(c).not.toContain('You sent it.');
  });

  it('after the press (did=sent): the badge says Preview sent, the chip ticks, and Next moves to the free trial', () => {
    const cd = card('pv', sentMark({}));
    expect(messageSent(cd.site, cd.stage)).toBe(true);
    const html = board([cd], { saved: 'pv', did: 'sent' });
    const c = cardOf(html, 'pv');
    expect(c).toContain('noted.');
    expect(c).not.toContain('Preview, not sent');
    expect(c).not.toContain('Next: send the preview');
    expect(c).toContain('>Preview sent</span>');
    expect(c).toContain('<li data-done="true">✓ Preview sent</li>');
    expect(c).toMatch(/<li data-next="true"><a href="#start-pv" data-jump="">Next: start the free trial<\/a><\/li>/);
    expect(c).toContain('1 of 5 done');
    expect(c).toContain('You sent it. Next, start the free trial.');
  });

  it('keeps one filled button on the card: Start the free trial', () => {
    const cd = card('pv', sentMark({}));
    expect(cardFill(cd, null)).toBe('start');
    expect(primaryButtons(cardOf(board([cd]), 'pv'))).toEqual(['Start the free trial']);
  });

  it('a trial card keeps its stage label: the badge override is for a preview only', () => {
    const cd = card('tr', { status: 'trial', trialStartedAt: '2026-12-01T00:00:00Z', trialEndsAt: '2027-02-01T00:00:00Z' });
    expect(cardOf(board([cd]), 'tr')).toContain(`Free trial · ${cd.stage.label}`);
  });
});

describe('1b. there is no un-mark: going back to a preview after a trial brings "not sent" back', () => {
  it('a preview marked sent, then started and put back to a preview, reads as not sent again (its message is a new one)', () => {
    // Marked sent as a preview (kind "invite:" with no trial end), then Start the free trial, then Back to preview: the
    // trial's end date is kept for the record, so the invite's key is "invite:<date>" and the old mark no longer matches.
    const back = card('pv', { messageSentAt: '2026-12-01T10:00:00Z', messageSentKind: 'invite:', trialStartedAt: '2026-12-02T00:00:00Z', trialEndsAt: '2027-02-02T00:00:00Z' });
    expect(messageSent(back.site, back.stage)).toBe(false);
    const c = cardOf(board([back]), 'pv');
    expect(c).toContain('>Preview, not sent</span>');
    expect(c).not.toContain('<li data-done="true">✓ Preview sent</li>');
    expect(c).not.toContain('You sent it.');
  });
});

describe('2. Copy message’s "Copy anyway?" lines up with the button on a phone', () => {
  it('CopyButton sets no left margin on the question inline (an inline style would beat the board’s CSS)', () => {
    const confirm = /data-part="copy-confirm" style=\{\{([^}]*)\}\}/.exec(COPY)?.[1] ?? '';
    expect(confirm).toContain("display: 'inline-flex'");
    expect(confirm).not.toMatch(/margin/i);
  });

  it('the board keeps the 10px gap on a wide screen and puts it flush left under the button on a phone', () => {
    const [wide, phone] = rules(".messageActions [data-part='copy-confirm']");
    expect(wide).toMatch(/margin-left: 10px/);
    expect(phone).toMatch(/margin-left: 0/);
    expect(phoneBlocks()).toContain(".messageActions [data-part='copy-confirm'] { margin-left: 0;");
  });

  it('the Copied note takes the same spacing from the board CSS, not an inline margin', () => {
    const [wide, phone] = rules(".messageActions [data-part='copied']");
    expect(wide).toMatch(/margin-left: 10px/);
    expect(phone).toMatch(/margin-left: 0/);
    expect(readFileSync(path.join(process.cwd(), 'components/owner/CopyButton.tsx'), 'utf8')).not.toMatch(/marginLeft/);
  });

  it('leaves the locked phone rules alone', () => {
    expect(phoneBlocks()).toMatch(/\.forward \{[^}]*flex-wrap: nowrap/);
  });
});
