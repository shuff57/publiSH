// The owner board's polish round (docs/ux-council.md, "Done 2026-12-10"): the Saved line at the card's top, the
// phone widths and Back to preview's target, the setup invoice under its note, and Mark as sent (migration 0073).
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import { TEST_LEDGER_SQL } from './helpers/test-sites';

let sqlite: DatabaseSync;
let cookieHeader = '';
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => null }));
vi.mock('next/headers', () => ({ headers: async () => new Headers(cookieHeader ? { cookie: cookieHeader } : {}) }));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error('NEXT_REDIRECT'), { to });
  },
}));

const owner = await import('@/lib/publish-owner');
const { setSiteKey } = await import('@/lib/site');
const trials = await import('@/lib/trials');
const trialRoute = await import('@/app/api/publish/owner/trial/route');
const billingRoute = await import('@/app/api/publish/owner/billing/route');
const { default: AdminPage } = await import('@/app/(admin)/admin/page');

const ORIGIN = 'https://publish.lefthanddev.com';
const SESSION = 's'.repeat(48);
const KEY = 'sk_test_' + 'k'.repeat(24);
const DAY = 86_400_000;
const CSS = readFileSync(path.join(process.cwd(), 'components/owner/OwnerAdmin.module.css'), 'utf8');

const migrations = (skip: string[] = []) => {
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql') && !skip.includes(n)).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  if (!skip.includes('0063_hosted_sites.sql')) sqlite.exec(TEST_LEDGER_SQL);
};
const post = (url: string, body: Record<string, string>) =>
  new Request(`${ORIGIN}${url}`, { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/x-www-form-urlencoded', cookie: cookieHeader }, body: new URLSearchParams(body) });
const postForm = (url: string, entries: [string, string][]) =>
  new Request(`${ORIGIN}${url}`, { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/x-www-form-urlencoded', cookie: cookieHeader }, body: new URLSearchParams(entries) });
const where = (res: Response) => res.headers.get('location') ?? '';
const row = (key: string) => sqlite.prepare('SELECT * FROM hosted_sites WHERE site_key = ?').all(key)[0] as Record<string, unknown>;
const render = async (q: Record<string, string> = {}) => renderToStaticMarkup((await AdminPage({ searchParams: Promise.resolve(q) })) as ReactElement);
const cardOf = (html: string, key = 'testcandles') => {
  // From this card's address to the next card's (or the end of its stage section): the progress steps are <li>s too.
  const from = html.indexOf(`id="site-${key}"`);
  const ends = [html.indexOf('id="site-', from + 1), html.indexOf('</section>', from)].filter((i) => i > from);
  return html.slice(from, Math.min(...ends));
};
/** The "N sites need a look: …" notice, or '' when there is none. */
const needsALook = (html: string) => /needs? a look: [\s\S]*?<\/p>/.exec(html)?.[0] ?? '';
// The strip names the site and why. This fixture's trial can't read its launch checks, so it stays listed for that: Mark as sent
// only takes away the reason that was its message ("reminder not sent", "note not sent").
const messageWaiting = (html: string) => /Test Candle Co<\/a> \([^)]*(reminder|note) not sent/.test(needsALook(html));
const iso = (ms: number) => new Date(Date.now() + ms).toISOString();

let stripeCalls: { path: string; form: Record<string, string> }[] = [];
beforeEach(async () => {
  sqlite = openMemoryDb();
  migrations();
  setSiteKey('showcase');
  vi.stubEnv('PUBLISH_OWNER_SESSION_SECRET', SESSION);
  vi.stubEnv('PUBLISH_STRIPE_SECRET_KEY', KEY);
  stripeCalls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith('https://api.stripe.com/v1')) {
        const p = url.replace('https://api.stripe.com/v1', '');
        stripeCalls.push({ path: p, form: Object.fromEntries(new URLSearchParams(String(init?.body))) });
        if (p === '/customers') return Response.json({ id: 'cus_new' });
        if (p === '/invoices') return Response.json({ id: 'in_1' });
        if (p === '/invoiceitems') return Response.json({ id: 'ii_1' });
        if (p === '/invoices/in_1/finalize') return Response.json({ id: 'in_1', hosted_invoice_url: 'https://invoice.stripe.com/i/acct_1/test_inv' });
      }
      throw new Error('offline');
    })
  );
  cookieHeader = (await owner.ownerSessionCookie({ email: 'owner@example.com', name: 'Owner' }, SESSION)).split(';')[0];
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  setSiteKey('4u3d');
});

describe('the Saved line where the page lands', () => {
  it('a card’s top clears the sticky header (60px) when the page comes back to #site-<key>', () => {
    const site = /\n\.site \{[^}]*\}/.exec(CSS)?.[0] ?? '';
    const margin = Number(/scroll-margin-top:\s*(\d+)px/.exec(site)?.[1] ?? 0);
    expect(margin).toBeGreaterThanOrEqual(76);
  });

  it('after Save, says so at the card’s top (announced there), and still beside Save', async () => {
    const card = cardOf(await render({ saved: 'testcandles', site: 'testcandles', did: 'save' }));
    const top = card.indexOf('role="status">✓ Saved Test Candle Co’s client details.');
    expect(top).toBeGreaterThan(0);
    // Above the progress line, the facts and every fold.
    expect(top).toBeLessThan(card.indexOf('steps done'));
    expect(top).toBeLessThan(card.indexOf('<details'));
    // The line beside Save stays (Phase A lock), without a second announcement.
    expect(card.split('Saved Test Candle Co’s client details.')).toHaveLength(3);
    expect(card.match(/role="status"[^>]*>[^<]*Saved Test Candle Co/g)).toHaveLength(1);
    // Another card, or a stage change, shows no Saved line.
    expect(cardOf(await render({ saved: 'testcandles', site: 'testcandles', did: 'save' }), 'testdiner')).not.toContain('Saved');
    expect(cardOf(await render({ saved: 'testcandles', site: 'testcandles', did: 'start' }))).not.toContain('client details.');
  });
});

describe('targets and phone widths', () => {
  it('Back to preview is a button-sized target, set apart from Make it live', () => {
    const quiet = /\.quietAction \{([^}]*)\}/.exec(CSS)?.[1] ?? '';
    expect(Number(/min-height:\s*(\d+)px/.exec(quiet)?.[1] ?? 0)).toBeGreaterThanOrEqual(32);
    expect(CSS).toMatch(/\.forward form \+ form:has\(\.quietAction\) \{[^}]*margin-left:\s*\d+px/);
  });

  it('on a phone, Copy message, Mark as sent and the stage buttons fill the width', () => {
    const phone = CSS.slice(CSS.lastIndexOf('@media (max-width: 640px)'));
    expect(phone).toMatch(/\.forward button, \.forward form \{[^}]*width: 100%/);
    expect(phone).toMatch(/\.messageActions \{[^}]*flex-direction: column/);
    expect(phone).toMatch(/\.messageActions > span, \.messageActions > form, \.messageActions button \{[^}]*width: 100%/);
    // The gap beside Make it live is a desktop thing: none once the buttons stack.
    expect(phone).toMatch(/\.forward form \+ form:has\(\.quietAction\) \{[^}]*margin-left: 0/);
  });

  it('every selector in the module names one of its own classes (CSS modules refuse bare element selectors)', () => {
    // Split a selector list on its top-level commas only (not the ones inside :is(…) or :has(…)).
    const topLevel = (list: string) => {
      const out = [''];
      let depth = 0;
      for (const ch of list) {
        if (ch === '(') depth++;
        if (ch === ')') depth--;
        if (ch === ',' && depth === 0) out.push('');
        else out[out.length - 1] += ch;
      }
      return out;
    };
    const selectors = CSS.replace(/\/\*[\s\S]*?\*\//g, '')
      .split('}')
      .map((block) => block.split('{').slice(-2, -1)[0] ?? '')
      .flatMap(topLevel)
      .map((sel) => sel.trim())
      .filter((sel) => sel && !sel.startsWith('@'));
    for (const sel of selectors) expect(sel, sel).toMatch(/\.[A-Za-z]/);
  });
});

describe('the setup invoice where its blank is', () => {
  const setupNote = () => sqlite.exec("UPDATE hosted_sites SET status = 'customer', plan = 'site', setup_paid = 0 WHERE site_key = 'testcandles'");

  it('sits under the setup-fee note, joined to Billing’s own form by its id', async () => {
    setupNote();
    const card = cardOf(await render());
    const note = card.indexOf('Still to fill in before you send');
    const job = card.indexOf('<button type="submit" form="setup-testcandles"');
    expect(note).toBeGreaterThan(0);
    expect(job).toBeGreaterThan(note);
    // The note suggests the Pricing page's setup fee for the plan; the amount is still the owner's to type.
    const { SETUP_FEE } = await import('@/lib/hosting-plans');
    expect(card).toContain(`[amount] is the setup fee you agreed: $${SETUP_FEE.site} for a Site plan, plus any add-on setup.`);
    // Before Client and billing (where the same form lives), and that form is still there, once.
    expect(job).toBeLessThan(card.indexOf('Client and billing'));
    expect(card.match(/id="setup-testcandles"/g)).toHaveLength(1);
    expect(card).toMatch(/<form id="setup-testcandles"[^>]*>[\s\S]*?Create setup invoice<\/button>/);
    // Two amount boxes, one form, neither required (an empty one must not block the filled one).
    const amounts = card.match(/<input[^>]*name="amount"[^>]*>/g) ?? [];
    expect(amounts).toHaveLength(2);
    expect(amounts[0]).toContain('form="setup-testcandles"');
    for (const a of amounts) expect(a).not.toMatch(/\brequired\b/);
    // No <div>, <form> or <details> inside a <p> or a <span>.
    expect(card).not.toMatch(/<p[^>]*>(?:(?!<\/p>)[\s\S])*<(div|form|details)\b/);
  });

  it('is off, with the reason, until Stripe is connected; gone once the fee is paid or the link is in the note', async () => {
    setupNote();
    vi.stubEnv('PUBLISH_STRIPE_SECRET_KEY', '');
    const off = cardOf(await render());
    expect(off).toMatch(/<button type="submit" form="setup-testcandles"[^>]*disabled=""[^>]*>Create setup invoice/);
    expect(off).toContain('Needs Stripe connected first.');
    vi.stubEnv('PUBLISH_STRIPE_SECRET_KEY', KEY);
    sqlite.exec("UPDATE hosted_sites SET setup_paid = 1 WHERE site_key = 'testcandles'");
    expect(cardOf(await render())).not.toContain('<button type="submit" form="setup-testcandles"');
    // A site with no setup-fee note has no job in its message (Billing keeps its own).
    sqlite.exec("UPDATE hosted_sites SET status = 'preview', setup_paid = 0 WHERE site_key = 'testcandles'");
    const preview = cardOf(await render());
    expect(preview).not.toContain('<button type="submit" form="setup-testcandles"');
    expect(preview).toContain('id="setup-testcandles"');
  });

  it('the route takes the amount that was filled in, whichever of the two boxes it was', async () => {
    setupNote();
    const ask = async (amounts: string[]) => {
      stripeCalls = [];
      return where(await billingRoute.POST(postForm('/api/publish/owner/billing', [['site', 'testcandles'], ['action', 'setup_invoice'], ...amounts.map((a): [string, string] => ['amount', a]), ['email', 'client@example.com']])));
    };
    expect(await ask(['', '300'])).not.toContain('error=');
    expect(stripeCalls.find((c) => c.path === '/invoiceitems')?.form.amount).toBe('30000');
    expect(await ask(['250', ''])).not.toContain('error=');
    expect(stripeCalls.find((c) => c.path === '/invoiceitems')?.form.amount).toBe('25000');
    // A refused one in the other box doesn't win over a readable one.
    expect(await ask(['two fifty', '300'])).not.toContain('error=');
    expect(stripeCalls.find((c) => c.path === '/invoiceitems')?.form.amount).toBe('30000');
    // Both empty, or nothing readable: refused and put back, Stripe not asked.
    expect(await ask(['', ''])).toContain('error=billing_amount');
    expect(await ask(['two fifty', ''])).toContain('amount=two%20fifty');
    expect(stripeCalls).toHaveLength(0);
  });
});

describe('Mark as sent', () => {
  const remindAt = (daysLeft: number) => sqlite.exec(`UPDATE hosted_sites SET status = 'trial', trial_started_at = '${iso(-50 * DAY)}', trial_ends_at = '${iso(daysLeft * DAY - 3_600_000)}' WHERE site_key = 'testcandles'`);
  const markSent = async () => where(await trialRoute.POST(post('/api/publish/owner/trial', { site: 'testcandles', action: 'sent' })));

  it('is offered beside Copy message, as a POST to the trial route', async () => {
    remindAt(12);
    const card = cardOf(await render());
    expect(card).toMatch(/Copy message<\/button>[\s\S]*?<form action="\/api\/publish\/owner\/trial" method="post"><input type="hidden" name="site" value="testcandles"\/><input type="hidden" name="action" value="sent"\/><button[^>]*data-busy="Saving…"[^>]*>Mark as sent<\/button>/);
  });

  it('saves which message was sent and when, comes back to the card, and takes the site off needs-a-look', async () => {
    remindAt(12);
    const before = await render();
    expect(messageWaiting(before)).toBe(true);
    expect(cardOf(before)).toContain('Reminder to send');

    expect(await markSent()).toBe(`${ORIGIN}/admin?saved=testcandles&site=testcandles&did=sent#site-testcandles`);
    const r = row('testcandles');
    expect(String(r.message_sent_at)).toMatch(/^\d{4}-\d\d-\d\dT/);
    expect(String(r.message_sent_kind)).toMatch(/^reminder:first:/);

    const after = await render({ saved: 'testcandles', site: 'testcandles', did: 'sent' });
    expect(messageWaiting(after)).toBe(false);
    const card = cardOf(after);
    const today = trials.longDate(String(r.message_sent_at));
    expect(card).toContain(`✓ Sent ${today}`);
    expect(card).toContain(`✓ Reminder sent ${today}.`);
    expect(card).toContain('reminder sent, noted.');
    // Its "Send the reminder." step is done, so it no longer asks for it.
    expect(card).not.toContain('Send the reminder.');
    expect(card).not.toContain('>Mark as sent</button>');
  });

  it('a new message (the last reminder after the first) brings needs-a-look back', async () => {
    remindAt(12);
    await markSent();
    expect(messageWaiting(await render())).toBe(false);
    // Days pass: the 5-day reminder is a different message, so the card needs a look again.
    remindAt(4);
    const html = await render();
    expect(messageWaiting(html)).toBe(true);
    expect(cardOf(html)).toContain('>Mark as sent</button>');
    expect(cardOf(html)).not.toContain('✓ Sent');
  });

  it('a stage change (the trial runs out, the site goes live) brings it back too', async () => {
    remindAt(4);
    await markSent();
    expect(messageWaiting(await render())).toBe(false);
    sqlite.exec(`UPDATE hosted_sites SET trial_ends_at = '${iso(-2 * DAY)}' WHERE site_key = 'testcandles'`);
    expect(messageWaiting(await render())).toBe(true);
    await markSent();
    expect(messageWaiting(await render())).toBe(false);
    sqlite.exec("UPDATE hosted_sites SET status = 'customer', plan = 'site', setup_paid = 0 WHERE site_key = 'testcandles'");
    expect(needsALook(await render())).toContain('Test Candle Co');
  });

  it('is refused with nothing to send, for an untracked site, and signed out; nothing is saved', async () => {
    sqlite.exec("UPDATE hosted_sites SET status = 'paused' WHERE site_key = 'testcandles'");
    expect(await markSent()).toContain('error=trial_failed&site=testcandles&did=sent');
    expect(row('testcandles').message_sent_at).toBeNull();
    expect(where(await trialRoute.POST(post('/api/publish/owner/trial', { site: 'example', action: 'sent' })))).toContain('error=trial_failed');
    expect(row('example')).toBeUndefined();
    cookieHeader = '';
    expect(await markSent()).toBe(`${ORIGIN}/admin?error=signed_out`);
  });

  it('every other button keeps working before migration 0073 is applied', async () => {
    sqlite = openMemoryDb();
    migrations(['0073_message_sent.sql']);
    const db = d1(sqlite);
    for (const action of ['start', 'pause', 'takedown', 'customer', 'preview'] as const) await trials.applyAction(db, 'testcandles', action, null);
    expect((await trials.readLedger(db)).get('testcandles')).toMatchObject({ status: 'preview', messageSentAt: null, messageSentKind: '' });
  });
});

describe('which message was sent (lib/trials.ts)', () => {
  const now = new Date('2027-01-01T12:00:00Z');
  const trial = (ends: string) => ({ ...trials.blankSite('x'), status: 'trial' as const, trialStartedAt: '2026-11-01T12:00:00Z', trialEndsAt: `${ends}T12:00:00Z` });

  it('tells the first reminder from the last, and a restarted trial from the old one', () => {
    const first = trials.stageOf(trial('2027-01-14'), now).sentKey;
    const last = trials.stageOf(trial('2027-01-04'), now).sentKey;
    expect(first).toMatch(/^reminder:first:/);
    expect(last).toMatch(/^reminder:last:/);
    expect(trials.stageOf(trial('2027-03-04'), new Date('2027-02-28T12:00:00Z')).sentKey).not.toBe(last);
    // Nothing to send, no key.
    expect(trials.stageOf({ ...trials.blankSite('x'), status: 'paused' }, now).sentKey).toBeUndefined();
  });

  it('counts as sent only for the message it was marked for', () => {
    const s = trial('2027-01-14');
    const stage = trials.stageOf(s, now);
    expect(trials.messageSent(s, stage)).toBe(false);
    const marked = { ...s, messageSentAt: now.toISOString(), messageSentKind: stage.sentKey ?? '' };
    expect(trials.messageSent(marked, stage)).toBe(true);
    expect(trials.messageSent(marked, trials.stageOf(marked, new Date('2027-01-10T12:00:00Z')))).toBe(false);
    // A second failed payment months later is a new message.
    const lapsed = { ...trials.blankSite('x'), status: 'customer' as const, plan: 'site' as const, setupPaid: true, billing: 'past_due' as const, pastDueSince: '2026-12-28T12:00:00Z' };
    const k1 = trials.stageOf(lapsed, now).sentKey;
    expect(trials.stageOf({ ...lapsed, pastDueSince: '2026-12-29T12:00:00Z' }, now).sentKey).not.toBe(k1);
  });
});
