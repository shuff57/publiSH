// The owner board's second batch of UX fixes (2026-12-18, docs/ux-council.md locks kept): the "needs a look" line that always
// answers, one filled button on the most urgent card, the Next step's message first and open, a status on each closed fold,
// the launch checks' count in one boxed block, a draft that is true for a preview, the masked password, billing said once,
// and the stage legend's marker. Rendered from made-up cards (no database, no network).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { OwnerSites, attentionOf, type TrialCard } from '@/components/owner/OwnerAdmin';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import type { HostedSite } from '@/lib/trials';
import { messageFor, stageOf } from '@/lib/trials';
import type { OwnerSiteRow } from '@/lib/publish-owner-sites';
import type { SiteDomain } from '@/lib/custom-domains';

const CSS = readFileSync(path.join(process.cwd(), 'components/owner/OwnerAdmin.module.css'), 'utf8');
const NOW = new Date('2026-12-18T12:00:00Z');

const ledger = (key: string, o: Partial<HostedSite> = {}): HostedSite => ({
  key, client: `Client ${key}`, editorEmail: '', status: 'preview', trialStartedAt: null, trialEndsAt: null, plan: '', setupPaid: false, notes: '',
  stripeCustomerId: '', stripeSubscriptionId: '', billing: '', pastDueSince: null, pausedAt: null, billingEventAt: null, messageSentAt: null, messageSentKind: '',
  ...o,
} as HostedSite);
const INVITE = 'Hi! Your site is ready.\nPassword: [password]';
/** A card with the message its stage would offer (a preview: the invite), like the page builds it. */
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
const strip = (html: string) => /data-part="needs-look"[^>]*>[\s\S]*?<\/p>/.exec(html)?.[0] ?? '';
const TRIAL = { status: 'trial' as const, trialStartedAt: '2026-12-01T00:00:00Z', trialEndsAt: '2027-02-01T00:00:00Z' };
const primaryButtons = (html: string) => (html.match(new RegExp(`<button[^>]*class="[^"]*\\b${ui.primary}\\b[^"]*"[^>]*>[^<]*`, 'g')) ?? []).map((b) => b.replace(/<[^>]*>/g, ''));
const sentMark = (site: Partial<HostedSite>) => {
  const stage = stageOf(ledger('x', site), NOW);
  return { messageSentAt: '2026-12-15T10:00:00Z', messageSentKind: stage.sentKey ?? '' };
};

describe('1. which site needs me', () => {
  it('names every unsent preview, with why, each a link to its card (a quiet preview used to count as nothing)', () => {
    const html = board([card('aa'), card('bb'), card('cc')]);
    const line = strip(html);
    expect(line).toContain('3 sites need a look: ');
    for (const k of ['aa', 'bb', 'cc']) expect(line).toMatch(new RegExp(`<a href="#site-${k}">Client ${k}</a> \\(preview not sent\\)`));
  });

  it('answers “Nothing needs you.” when nothing is waiting (a healthy trial, a healthy live site, an untracked one)', () => {
    const html = board([card('aa', { site: { ...TRIAL, trialEndsAt: '2027-02-01T00:00:00Z' } }), card('bb', { site: { status: 'customer', plan: 'site', setupPaid: true, billing: 'active' } }), card('cc', { tracked: false })]);
    expect(strip(html)).toContain('Nothing needs you.');
    expect(html).not.toContain('need a look');
  });

  it('a preview that was sent but whose trial has not started still counts, so the board agrees with the card’s Next step', () => {
    const p = { status: 'preview' as const };
    const html = board([card('aa', { site: { ...p, ...sentMark(p) } })]);
    expect(strip(html)).toContain('(preview sent, trial not started)');
  });

  it('a failed payment stays listed after its reminder is marked sent; paying brings it off', () => {
    const late = { status: 'customer' as const, plan: 'site' as const, setupPaid: true, billing: 'past_due' as const, pastDueSince: '2026-12-15T00:00:00Z' };
    expect(attentionOf(card('aa', { site: late }))).toEqual(['payment failed, reminder not sent']);
    expect(attentionOf(card('aa', { site: { ...late, ...sentMark(late) } }))).toEqual(['payment failed']);
  });

  it('the line sits directly under the stage tiles, before the shared sign-in note', () => {
    const html = board([card('aa')]);
    expect(html.indexOf('aria-label="Sites by stage"')).toBeLessThan(html.indexOf('data-part="needs-look"'));
    expect(html.indexOf('data-part="needs-look"')).toBeLessThan(html.indexOf('id="site-aa"'));
  });

  it('counts a client who answered every setup question, unreadable launch checks, a paused site and a message not sent', () => {
    const sent = { status: 'preview' as const };
    const answered = card('aa', { site: { ...sent, ...sentMark(sent) }, setup: { stepsDone: 6, steps: 6, answered: 12, questions: 12 } });
    expect(attentionOf(answered)).toEqual(['preview sent, trial not started', 'answered all 12 setup questions']);
    const partial = card('pp', { site: { ...sent, ...sentMark(sent) }, setup: { stepsDone: 1, steps: 6, answered: 9, questions: 12 } });
    expect(attentionOf(partial)).toEqual(['preview sent, trial not started']);
    expect(attentionOf(card('bb', { site: { ...TRIAL }, launch: null }))).toEqual(['launch checks couldn’t be read']);
    expect(attentionOf(card('cc', { site: { status: 'paused' } }))).toEqual(['paused']);
    expect(attentionOf(card('dd', { site: { status: 'paused', billing: 'canceled' } }))).toEqual([]);
    expect(attentionOf(card('ee', { site: { status: 'customer', plan: 'site' } }))).toEqual(['setup fee not paid, note not sent']);
    expect(attentionOf(card('ff', { tracked: false }))).toEqual([]);
    const html = board([answered, card('bb', { site: { ...TRIAL }, launch: null })]);
    expect(strip(html)).toContain('2 sites need a look: ');
    expect(strip(html)).toContain('and answered all 12 setup questions)');
    expect(strip(html)).toContain('(launch checks couldn’t be read)');
  });

  it('puts the alert before the warning before a quiet preview', () => {
    const late = { status: 'trial' as const, trialStartedAt: '2026-10-01T00:00:00Z', trialEndsAt: '2026-12-15T00:00:00Z' };
    const html = board([card('aa'), card('zz', { site: late })]);
    const line = strip(html);
    expect(line.indexOf('site-zz')).toBeLessThan(line.indexOf('site-aa'));
    expect(line).toContain('trial ended, note not sent');
  });
});

describe('2. one filled button', () => {
  it('each card fills one button, its step’s (council 4, 2026-12-20); every Start the free trial before the message is sent stays outlined', () => {
    const html = board([card('aa'), card('bb', { message: 'Hi! Your site is ready.\nPassword: maple-river-42' }), card('cc')]);
    for (const k of ['aa', 'bb', 'cc']) expect(primaryButtons(cardOf(html, k))).toHaveLength(1);
    expect(primaryButtons(cardOf(html, 'aa'))).toEqual(['Make a password']);
    expect(primaryButtons(cardOf(html, 'bb'))).toEqual(['Copy message']);
    for (const k of ['aa', 'bb', 'cc']) expect(cardOf(html, k)).toMatch(/<button[^>]*class="[^"]*secondary[^"]*"[^>]*>Start the free trial/);
  });

  it('once the message is sent, the one filled button is Start the free trial, with the Next line above it and what it does under it', () => {
    const p = { status: 'preview' as const };
    const html = board([card('aa', { site: { ...p, ...sentMark(p) }, launch: null })]);
    expect(primaryButtons(html)).toEqual(['Start the free trial']);
    const c = cardOf(html, 'aa');
    const next = c.indexOf('You sent it. Next, start the free trial.');
    expect(next).toBeGreaterThan(-1);
    expect(next).toBeLessThan(c.indexOf('>Start the free trial<'));
    expect(c.indexOf('>Start the free trial<')).toBeLessThan(c.indexOf('Starts the two free months, and the site becomes findable'));
    expect(c.split('You sent it. Next, start the free trial.')).toHaveLength(2);
    expect(c).toContain('Starts the two free months, and the site becomes findable within a minute or two. Nothing is emailed.');
  });

  it('a site that does not take its stage from the board does not promise findability', () => {
    const p = { status: 'preview' as const };
    const c = cardOf(board([card('aa', { site: { ...p, ...sentMark(p) }, stageFromBoard: false })]), 'aa');
    expect(c).toContain('Starts the two free months on the board. Nothing is emailed.');
    expect(c).not.toContain('findable');
  });

  it('no filled button when a Stripe link was just made (Copy link leads), and none on a board with nothing waiting', () => {
    const html = board([card('aa')], { made: { url: 'https://pay.example/x', site: 'aa', kind: 'setup_invoice' }, stripe: 'test' });
    expect(primaryButtons(html)).toEqual(['Copy link']);
    expect(primaryButtons(board([card('bb', { site: { status: 'customer', plan: 'site', setupPaid: true } })]))).toEqual([]);
  });

  it('keeps the stage buttons’ meanings and form values', () => {
    const html = cardOf(board([card('aa', { launch: { contact: 'form', domainRequested: false } })]), 'aa');
    for (const v of ['start', 'customer']) expect(html).toContain(`name="action" value="${v}"`);
    expect(html).toContain('>Make it live<');
  });
});

describe('the “Mark as sent” finish line is true about the list', () => {
  const sentCard = (o: Omit<Partial<TrialCard>, 'site'> & { site?: Partial<HostedSite> } = {}) => {
    const site = { status: 'trial' as const, trialStartedAt: '2026-11-20T00:00:00Z', trialEndsAt: '2026-12-28T00:00:00Z', ...o.site };
    return card('aa', { ...o, site: { ...site, ...sentMark(site) } });
  };
  it('says it is off the list only when nothing else keeps it there', () => {
    const done = board([sentCard()], { saved: 'aa', site: 'aa', did: 'sent' });
    expect(cardOf(done, 'aa')).toContain('It’s off the needs-a-look list until the stage or the message changes.');
    const kept = board([sentCard({ launch: null })], { saved: 'aa', site: 'aa', did: 'sent' });
    expect(cardOf(kept, 'aa')).toContain('It stays on the needs-a-look list for another reason: launch checks couldn’t be read.');
    expect(cardOf(kept, 'aa')).not.toContain('off the needs-a-look list');
  });
});

describe('3. the Next step’s message first and open', () => {
  it('opens the message under the progress chips, before the facts and the stage buttons, with Mark as sent in reach', () => {
    const c = cardOf(board([card('aa', { password: 'maple-river-42' })]), 'aa');
    expect(c).toMatch(/<details[^>]* open="">\s*<summary>Message to send/);
    expect(c.indexOf('steps done')).toBeLessThan(c.indexOf('Message to send'));
    expect(c.indexOf('When you send it, start the free trial.')).toBeLessThan(c.indexOf('Message to send'));
    expect(c.indexOf('Message to send')).toBeLessThan(c.indexOf('Editor login'));
    expect(c.indexOf('>Mark as sent<')).toBeLessThan(c.indexOf('>Start the free trial<'));
    expect(c.indexOf('>Copy message<')).toBeLessThan(c.indexOf('>Mark as sent<'));
    expect(c).toContain('Copying only puts the text on your clipboard');
  });

  it('opens on a card that is not first too (the Next step is the message), but only the first has the filled button', () => {
    const html = board([card('aa'), card('bb')]);
    expect(cardOf(html, 'bb')).toMatch(/<details[^>]* open="">\s*<summary>Message to send/);
    expect(cardOf(html, 'bb')).not.toContain('Copying only puts the text');
  });

  it('stays closed when the Next step is not the message (a sent preview)', () => {
    const p = { status: 'preview' as const };
    expect(cardOf(board([card('aa', { site: { ...p, ...sentMark(p) } })]), 'aa')).not.toMatch(/<details[^>]* open="">\s*<summary>Message to send/);
  });
});

describe('4. a status on each closed fold', () => {
  it('Message to send says Not sent, then Sent N days ago', () => {
    expect(cardOf(board([card('aa')]), 'aa')).toMatch(/<summary>Message to send<span class="[^"]*">Not sent<\/span><\/summary>/);
    const p = { status: 'preview' as const };
    const html = cardOf(board([card('aa', { site: { ...p, ...sentMark(p) } })]), 'aa');
    expect(html).toMatch(/<summary>Message to send<span class="[^"]*">Sent 3 days ago<\/span><\/summary>/);
  });

  it('Client and billing says the plan, the setup fee and the subscription from the ledger row', () => {
    const html = board([card('aa'), card('bb', { site: { status: 'customer', plan: 'shop', setupPaid: true, billing: 'active', stripeSubscriptionId: 'sub_1' } })]);
    expect(cardOf(html, 'aa')).toMatch(/<summary>Client and billing<span class="[^"]*">No plan, setup fee unpaid<\/span>/);
    expect(cardOf(html, 'bb')).toMatch(/<summary>Client and billing<span class="[^"]*">Shop plan, setup fee paid, subscription paid up<\/span>/);
  });

  it('Own domain says No domain, Waiting for DNS, Verified, Live, or Not working', () => {
    const dom = (o: Partial<SiteDomain>): SiteDomain => ({ site: 'aa', hostname: 'www.example.com', cfId: 'cf', status: 'pending', records: [], problem: '', verifiedAt: null, inUseAt: null, checkedAt: null, ...o });
    const own = (d: SiteDomain | null) => cardOf(board([card('aa', { domain: d })]), 'aa');
    expect(own(null)).toMatch(/<summary>Own domain<span class="[^"]*">No domain<\/span>/);
    expect(own(dom({}))).toMatch(/<summary>Own domain<span[^>]*>Waiting for DNS<\/span>/);
    expect(own(dom({ status: 'verified' }))).toMatch(/<summary>Own domain<span[^>]*>Verified<\/span>/);
    expect(own(dom({ status: 'verified', inUseAt: '2026-12-11T10:00:00Z' }))).toMatch(/<summary>Own domain<span[^>]*>Live<\/span>/);
    expect(own(dom({ inUseAt: '2026-12-11T10:00:00Z' }))).toMatch(/<summary>Own domain<span[^>]*>Not working<\/span>/);
  });
});

describe('5. before going live', () => {
  const launch = { contact: 'form' as const, domainRequested: true };
  it('shows 0 of 2 checked above the boxes and beside Make it live, in one box with the checks and the button, apart from Start the free trial', () => {
    const c = cardOf(board([card('aa', { launch })]), 'aa');
    const block = /<div class="[^"]*liveBlock[^"]*"[\s\S]*?data-part="live-wait"[^>]*>[^<]*<\/span><\/div><\/div>/.exec(c)?.[0] ?? '';
    expect(block).toContain('Before going live');
    expect(block).toContain('0 of 2 checked');
    expect(block).toContain('Waiting: 0 of 2 checked');
    expect(block.indexOf('0 of 2 checked')).toBeLessThan(block.indexOf('name="contact_tested"'));
    expect(block.indexOf('name="hosted_approved"')).toBeLessThan(block.indexOf('>Make it live<'));
    expect(block).not.toContain('Start the free trial');
    expect(c.indexOf('>Start the free trial<')).toBeLessThan(c.indexOf('Before going live'));
  });

  it('leaves Make it live as it was: enabled, the boxes still required, same form values', () => {
    const c = cardOf(board([card('aa', { launch })]), 'aa');
    expect(c).toMatch(/<button[^>]*data-busy="Making it live…"(?![^>]*disabled)[^>]*>Make it live<\/button>/);
    expect(c.match(/<input type="checkbox" required="" name="(contact_tested|hosted_approved)"/g)).toHaveLength(2);
    expect(c).toContain('name="action" value="customer"');
  });

  it('counts one box when only one is asked, and keeps the disabled button and the Check again link when the checks could not be read', () => {
    const one = cardOf(board([card('aa', { launch: { contact: 'email', domainRequested: false } })]), 'aa');
    expect(one).toContain('0 of 1 checked');
    const unread = cardOf(board([card('aa', { launch: null })]), 'aa');
    expect(unread).toMatch(/<button[^>]*disabled=""[^>]*>Make it live<\/button>/);
    expect(unread).toContain('Check again</a>');
    expect(unread).toMatch(/liveBlock/);
  });
});

describe('6. the draft', () => {
  const m = { siteName: 'Test Candle Co', url: 'https://t.example', editorUrl: 'https://t.example/admin', email: 't@preview.example', endsAt: null };
  it('a preview’s invite says nothing that is not true yet: not live, no date, but the login is there', () => {
    const t = messageFor('invite', { ...m, status: 'preview' });
    expect(t).not.toContain('It’s live');
    expect(t).not.toMatch(/until|live and free/);
    expect(t).toContain('the two months start when I switch your trial on');
    for (const part of [m.url, m.editorUrl, m.email, '[password]']) expect(t).toContain(part);
  });
  it('a trial’s invite still says it is live, with the end date (the page passes the card’s status)', () => {
    expect(messageFor('invite', { ...m, status: 'trial', endsAt: '2027-02-09T12:00:00Z' })).toContain('live and free for two months, until February 9, 2027');
    expect(messageFor('invite', { ...m, endsAt: '2027-02-09T12:00:00Z' })).toContain('live and free for two months');
    expect(readFileSync(path.join(process.cwd(), 'app/(admin)/admin/page.tsx'), 'utf8')).toContain('plan: s.plan, status: s.status,');
  });
});

describe('7. the kept password', () => {
  it('is not in the page until Show is pressed; Show and Copy are buttons, Make a new password stays', () => {
    const c = cardOf(board([card('aa', { password: 'maple-river-42' })]), 'aa');
    expect(c).not.toContain('maple-river-42');
    expect(c).toContain('••••••••••');
    expect(c).toMatch(/<button[^>]*aria-pressed="false"[^>]*aria-label="Show the password for Client aa"[^>]*>Show<\/button>/);
    expect(c).toContain('>Copy</button>');
    expect(c).toContain('Make a new password</button>');
    expect(c).toContain('Making a new password means the old one stops working');
  });
});

describe('8. billing off, said once', () => {
  it('the top line stays; the per-card repeat goes; the billing buttons stay disabled and say why in their title', () => {
    const html = board([card('aa'), card('bb')], { stripe: null });
    expect(html.match(/Billing is off: Stripe isn’t connected yet/g)).toHaveLength(1);
    expect(html).not.toContain('Off until Stripe is connected; the buttons wake up once it is.');
    const c = cardOf(html, 'aa');
    expect(c).toMatch(/<button[^>]*disabled=""[^>]*title="Off until Stripe is connected; this button wakes up once it is\."[^>]*>Create setup invoice<\/button>/);
    expect(c).toMatch(/<button[^>]*disabled=""[^>]*title="Off until Stripe is connected[^"]*"[^>]*>Create subscription link<\/button>/);
  });
  it('with Stripe on, the card keeps its own line', () => {
    expect(cardOf(board([card('aa')], { stripe: 'test' }), 'aa')).toContain('Stripe test mode: nothing real is charged.');
  });
});

describe('9. the stage legend and the untracked group', () => {
  it('What the stages mean has a visible ▸ marker', () => {
    expect(board([card('aa')])).toContain('What the stages mean');
    expect(CSS).toMatch(/\.legend summary::before \{[^}]*content: '▸'/);
    expect(CSS).toMatch(/\.legend\[open\] > summary::before \{[^}]*rotate\(90deg\)/);
  });
  it('Not tracked yet says what tracking does; a site that follows the board’s stage is told honestly', () => {
    const plain = board([card('aa', { tracked: false, stageFromBoard: false })]);
    expect(plain).toContain('Tracking adds it to the board as a preview. Nothing changes on the site.');
    const follows = board([card('aa', { tracked: false, stageFromBoard: true })]);
    expect(follows).toContain('Tracking adds it to the board as a preview.');
    expect(follows).not.toContain('Nothing changes on the site.');
    expect(cardOf(follows, 'aa')).toContain('takes its stage from the board');
  });
});

describe('what stays as the owner locked it', () => {
  it('the danger fold, the stage form values, and no second filled button on a trial', () => {
    const html = board([card('aa', { site: TRIAL, launch: { contact: 'form', domainRequested: false } })]);
    const c = cardOf(html, 'aa');
    for (const v of ['customer', 'pause', 'takedown']) expect(c).toContain(`name="action" value="${v}"`);
    expect(c).toContain('<summary>Pause or take down</summary>');
    expect(primaryButtons(html).length).toBeLessThanOrEqual(1);
  });
});
