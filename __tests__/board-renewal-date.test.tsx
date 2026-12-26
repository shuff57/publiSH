// The owner board shows when a live site's plan renews (owner, 2026-12-19). The billing webhook stores the hosting item's
// period end, its interval and whether it is set to end there (migration 0134, lib/billing-events.ts periodOf/periodFor)
// under the ledger's late-event rule, and the card's Account line says it in plain words. The events are written by hand
// in the shapes Stripe's docs show for both API versions: 2025-02-24.acacia (period on the subscription, invoice lines
// with `price`) and 2025-03-31.basil onward (period on each item, invoice lines with `pricing.price_details`). No Stripe
// account is called. Every site here is made up.
import { createHmac } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import { TEST_LEDGER_SQL } from './helpers/test-sites';
import type { HostedSite } from '@/lib/trials';
import type { OwnerSiteRow } from '@/lib/publish-owner-sites';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: vi.fn(() => d1(sqlite)) }));

const { setSiteKey } = await import('@/lib/site');
const { POST } = await import('@/app/api/publish/billing/webhook/route');
const { periodOf } = await import('@/lib/billing-events');
const { BILLED_ADDONS } = await import('@/lib/billing-addons');
const { addonProductId } = await import('@/lib/billing-stripe');
const { readLedger, blankSite, stageOf } = await import('@/lib/trials');
const { OwnerSites, accountLine, renewalPhrase } = await import('@/components/owner/OwnerAdmin');

const SECRET = 'whsec_test_publish_billing';
const URL_ = 'https://publish.lefthanddev.com/api/publish/billing/webhook';
const KEY = 'testcandles';
const ADDON_PRODUCT = addonProductId(BILLED_ADDONS[0]);
const HOSTING_PRODUCT = 'prod_hosting_shop';
const u = (iso: string) => Date.parse(iso) / 1000;
const T0 = u('2027-01-03T12:00:00Z');

let n = 0;
type Obj = Record<string, unknown>;
const event = (type: string, object: Obj, created = T0) => ({ id: `evt_${++n}`, object: 'event', api_version: '2025-02-24.acacia', type, created, data: { object } });
const sign = (body: string) => {
  const ts = Math.floor(Date.now() / 1000);
  return `t=${ts},v1=${createHmac('sha256', SECRET).update(`${ts}.${body}`).digest('hex')}`;
};
const send = async (evt: unknown) => {
  const body = JSON.stringify(evt);
  const res = await POST(new Request(URL_, { method: 'POST', headers: { 'stripe-signature': sign(body) }, body }));
  expect(res.status).toBe(200);
  return res.json() as Promise<Record<string, unknown>>;
};
const row = () => sqlite.prepare('SELECT current_period_end, billing_interval, cancel_at_period_end, billing, status FROM hosted_sites WHERE site_key = ?').all(KEY)[0] as Record<string, unknown>;
const site = async () => (await readLedger(d1(sqlite) as never)).get(KEY)!;

const price = (product: string, interval: string, unit = 1900) => ({ id: `price_${product}_${interval}`, object: 'price', product, unit_amount: unit, recurring: { interval, interval_count: 1, usage_type: 'licensed' } });
/** A subscription as 2025-02-24.acacia renders it: the period on the subscription, none on the items. */
const subAcacia = (o: { end: string; interval?: string; cancel?: boolean; status?: string } = { end: '2027-02-03T12:00:00Z' }) => ({
  id: 'sub_1', object: 'subscription', customer: 'cus_1', status: o.status ?? 'active', cancel_at_period_end: o.cancel ?? false,
  current_period_start: u('2027-01-03T12:00:00Z'), current_period_end: u(o.end),
  metadata: { site_key: KEY, plan: 'shop' },
  items: { object: 'list', data: [
    { id: 'si_addon', object: 'subscription_item', price: price(ADDON_PRODUCT, o.interval ?? 'month', 1500) },
    { id: 'si_host', object: 'subscription_item', price: price(HOSTING_PRODUCT, o.interval ?? 'month') },
  ] },
});
/** The same from 2025-03-31.basil: no period on the subscription, each item carries its own (an add-on's may differ). */
const subBasil = (o: { end: string; interval?: string; cancel?: boolean; topEnd?: string } = { end: '2027-02-03T12:00:00Z' }) => ({
  id: 'sub_1', object: 'subscription', customer: 'cus_1', status: 'active', cancel_at_period_end: o.cancel ?? false,
  ...(o.topEnd ? { current_period_end: u(o.topEnd) } : {}),
  metadata: { site_key: KEY, plan: 'shop' },
  items: { object: 'list', data: [
    { id: 'si_addon', object: 'subscription_item', current_period_start: u('2027-01-20T00:00:00Z'), current_period_end: u('2027-02-20T00:00:00Z'), price: price(ADDON_PRODUCT, o.interval ?? 'month', 1500) },
    { id: 'si_host', object: 'subscription_item', current_period_start: u('2027-01-03T12:00:00Z'), current_period_end: u(o.end), price: price(HOSTING_PRODUCT, o.interval ?? 'month') },
  ] },
});
/** A renewal invoice, older shape: the invoice's own period_end is the period just ended; the line's period is the one paid for. */
const invoiceAcacia = (lineEnd: string) => ({
  id: 'in_r1', object: 'invoice', customer: 'cus_1', subscription: 'sub_1', billing_reason: 'subscription_cycle', metadata: {},
  period_start: u('2027-01-03T12:00:00Z'), period_end: u('2027-02-03T12:00:00Z'),
  lines: { object: 'list', data: [
    { id: 'il_1', object: 'line_item', type: 'subscription', subscription: 'sub_1', subscription_item: 'si_host', period: { start: u('2027-02-03T12:00:00Z'), end: u(lineEnd) }, price: price(HOSTING_PRODUCT, 'month') },
    { id: 'il_2', object: 'line_item', type: 'subscription', subscription: 'sub_1', subscription_item: 'si_addon', period: { start: u('2027-02-03T12:00:00Z'), end: u('2027-09-09T00:00:00Z') }, price: price(ADDON_PRODUCT, 'month', 1500) },
  ] },
});
/** The same from basil: the subscription under parent, a line's product under pricing.price_details, no interval on a line. */
const invoiceBasil = (lineEnd: string) => ({
  id: 'in_r2', object: 'invoice', customer: 'cus_1', billing_reason: 'subscription_cycle', metadata: {},
  parent: { type: 'subscription_details', subscription_details: { subscription: 'sub_1', metadata: {} } },
  period_start: u('2027-01-03T12:00:00Z'), period_end: u('2027-02-03T12:00:00Z'),
  lines: { object: 'list', data: [
    { id: 'il_3', object: 'line_item', period: { start: u('2027-02-03T12:00:00Z'), end: u(lineEnd) }, pricing: { type: 'price_details', price_details: { price: 'price_h', product: HOSTING_PRODUCT } }, parent: { type: 'subscription_item_details', subscription_item_details: { subscription: 'sub_1', subscription_item: 'si_host' } } },
    { id: 'il_4', object: 'line_item', period: { start: u('2027-02-03T12:00:00Z'), end: u('2027-09-09T00:00:00Z') }, pricing: { type: 'price_details', price_details: { price: 'price_a', product: ADDON_PRODUCT } } },
  ] },
});

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  sqlite.exec(TEST_LEDGER_SQL);
  setSiteKey('showcase');
  vi.stubEnv('PUBLISH_STRIPE_WEBHOOK_SECRET', SECRET);
});
afterEach(() => {
  vi.unstubAllEnvs();
  setSiteKey('4u3d');
});

describe('the webhook stores when the hosting plan renews', () => {
  it('a site no Stripe event has spoken about yet has no date (the columns start empty, nothing backfilled)', async () => {
    expect(row()?.current_period_end ?? null).toBeNull();
    const s = await site();
    expect([s?.currentPeriodEnd ?? null, s?.billingInterval ?? null, s?.cancelAtPeriodEnd ?? false]).toEqual([null, null, false]);
    expect([blankSite('x').currentPeriodEnd, blankSite('x').billingInterval, blankSite('x').cancelAtPeriodEnd]).toEqual([null, null, false]);
  });

  it('acacia shape: the period from the subscription, the interval from the hosting item (not the add-on)', async () => {
    await send(event('customer.subscription.created', subAcacia({ end: '2027-02-03T12:00:00Z' })));
    expect(row()).toMatchObject({ current_period_end: '2027-02-03T12:00:00.000Z', billing_interval: 'month', cancel_at_period_end: 0, billing: 'active' });
    const s = await site();
    expect([s.currentPeriodEnd, s.billingInterval, s.cancelAtPeriodEnd]).toEqual(['2027-02-03T12:00:00.000Z', 'month', false]);
  });

  it('basil shape: the hosting item’s own period end, never the add-on item’s, and it wins over a subscription-level one', async () => {
    await send(event('customer.subscription.created', subBasil({ end: '2027-02-03T12:00:00Z' })));
    expect(row()).toMatchObject({ current_period_end: '2027-02-03T12:00:00.000Z', billing_interval: 'month' });
    // Both present (a payload mid-migration): the item's value is preferred.
    const both = periodOf(event('customer.subscription.updated', subBasil({ end: '2027-03-03T12:00:00Z', topEnd: '2027-01-01T00:00:00Z' })) as never);
    expect(both).toEqual({ currentPeriodEnd: '2027-03-03T12:00:00.000Z', billingInterval: 'month', cancelAtPeriodEnd: false });
  });

  it('a renewal’s invoice.paid moves the date on a paid-up site (both shapes), reading the hosting line, not the invoice’s own period_end', async () => {
    await send(event('customer.subscription.created', subAcacia({ end: '2027-02-03T12:00:00Z' })));
    const r1 = await send(event('invoice.paid', invoiceAcacia('2027-03-03T12:00:00Z'), T0 + 60));
    expect(r1.changed).toContain('currentPeriodEnd');
    expect(row()).toMatchObject({ current_period_end: '2027-03-03T12:00:00.000Z', billing_interval: 'month', billing: 'active' });
    await send(event('invoice.paid', invoiceBasil('2027-04-03T12:00:00Z'), T0 + 120));
    // The basil line carries no interval, so the stored one is left as it was.
    expect(row()).toMatchObject({ current_period_end: '2027-04-03T12:00:00.000Z', billing_interval: 'month' });
  });

  it('uses the hosting period even when the invoice includes a one-off item with a later service date', () => {
    const period = { start: u('2027-02-03T12:00:00Z'), end: u('2027-09-01T12:00:00Z') };
    const acacia = invoiceAcacia('2027-03-03T12:00:00Z');
    const basil = invoiceBasil('2027-03-03T12:00:00Z');
    const withOneOff = [
      { ...acacia, lines: { data: [...acacia.lines.data, { type: 'invoiceitem', subscription_item: null, amount: 2500, period, price: price('prod_one_off', 'month') }] } },
      { ...basil, lines: { data: [...basil.lines.data, { parent: { type: 'invoice_item_details' }, amount: 2500, period, pricing: { price_details: { product: 'prod_one_off' } } }] } },
    ];
    for (const invoice of withOneOff) {
      expect(periodOf(event('invoice.paid', invoice))).toEqual({ currentPeriodEnd: '2027-03-03T12:00:00.000Z' });
    }
  });

  it('paying an old invoice later does not move the known renewal backwards', async () => {
    await send(event('customer.subscription.created', subBasil({ end: '2027-04-03T12:00:00Z' }), T0));
    await send(event('invoice.paid', invoiceBasil('2027-03-03T12:00:00Z'), T0 + 120));
    expect(row()).toMatchObject({ current_period_end: '2027-04-03T12:00:00.000Z' });
  });

  it('a switch from yearly to monthly: the credit for the unused year is not the date (both shapes)', async () => {
    const line = (amount: number, end: string, acacia: boolean) => ({
      id: `il_${amount}`, object: 'line_item', amount, period: { start: u('2027-01-03T12:00:00Z'), end: u(end) },
      ...(acacia
        ? { type: 'invoiceitem', subscription_item: 'si_host', price: price(HOSTING_PRODUCT, amount < 0 ? 'year' : 'month') }
        : { parent: { type: 'subscription_item_details', subscription_item_details: { subscription_item: 'si_host' } }, pricing: { type: 'price_details', price_details: { price: 'price_h', product: HOSTING_PRODUCT } } }),
    });
    for (const acacia of [true, false]) {
      const inv = { ...(acacia ? invoiceAcacia('2027-02-03T12:00:00Z') : invoiceBasil('2027-02-03T12:00:00Z')), lines: { data: [line(-17000, '2028-01-03T12:00:00Z', acacia), line(1900, '2027-02-03T12:00:00Z', acacia)] } };
      expect(periodOf(event('invoice.paid', inv) as never)).toEqual({ currentPeriodEnd: '2027-02-03T12:00:00.000Z' });
    }
    await send(event('customer.subscription.created', subAcacia({ end: '2028-01-03T12:00:00Z', interval: 'year' }), T0));
    await send(event('customer.subscription.updated', subAcacia({ end: '2027-02-03T12:00:00Z', interval: 'month' }), T0 + 60));
    await send(event('invoice.paid', { ...invoiceAcacia('2027-02-03T12:00:00Z'), lines: { data: [line(-17000, '2028-01-03T12:00:00Z', true), line(1900, '2027-02-03T12:00:00Z', true)] } }, T0 + 60));
    expect(row()).toMatchObject({ current_period_end: '2027-02-03T12:00:00.000Z', billing_interval: 'month' });
  });

  it('an older event arriving late never overwrites a newer period end', async () => {
    await send(event('customer.subscription.created', subAcacia({ end: '2027-02-03T12:00:00Z' }), T0));
    await send(event('customer.subscription.updated', subBasil({ end: '2027-03-03T12:00:00Z' }), T0 + 1000));
    // Older than the last applied: ignored, whether an invoice or a subscription update.
    const late1 = await send(event('invoice.paid', invoiceAcacia('2027-02-03T12:00:00Z'), T0 + 500));
    const late2 = await send(event('customer.subscription.updated', subAcacia({ end: '2027-02-03T12:00:00Z', interval: 'year' }), T0 + 900));
    expect(late1.ignored).toMatch(/older/);
    expect(late2.ignored).toMatch(/older/);
    expect(row()).toMatchObject({ current_period_end: '2027-03-03T12:00:00.000Z', billing_interval: 'month' });
  });

  it('two events in the same second both apply, in the order they arrive (the late rule is strictly older)', async () => {
    await send(event('customer.subscription.created', subAcacia({ end: '2027-02-03T12:00:00Z' }), T0));
    await send(event('customer.subscription.updated', subAcacia({ end: '2027-02-10T12:00:00Z' }), T0));
    expect(row().current_period_end).toBe('2027-02-10T12:00:00.000Z');
  });

  it('set to cancel at the period’s end: kept as "ends"; then cancelled: the date is cleared', async () => {
    await send(event('customer.subscription.created', subAcacia({ end: '2027-02-03T12:00:00Z' }), T0));
    await send(event('customer.subscription.updated', subBasil({ end: '2027-02-03T12:00:00Z', cancel: true }), T0 + 10));
    expect(row()).toMatchObject({ current_period_end: '2027-02-03T12:00:00.000Z', cancel_at_period_end: 1, billing: 'active' });
    expect(renewalPhrase(await site())).toBe('ends February 3');
    // Changed their mind: renews again.
    await send(event('customer.subscription.updated', subBasil({ end: '2027-02-03T12:00:00Z', cancel: false }), T0 + 20));
    expect(row().cancel_at_period_end).toBe(0);
    await send(event('customer.subscription.updated', subBasil({ end: '2027-02-03T12:00:00Z', cancel: true }), T0 + 30));
    await send(event('customer.subscription.deleted', subAcacia({ end: '2027-02-03T12:00:00Z', cancel: true, status: 'canceled' }), u('2027-02-03T12:00:05Z')));
    expect(row()).toMatchObject({ current_period_end: null, billing_interval: null, cancel_at_period_end: 0, billing: 'canceled', status: 'paused' });
    expect(renewalPhrase(await site())).toBe('');
    await send(event('invoice.paid', invoiceAcacia('2027-03-03T12:00:00Z'), u('2027-02-03T12:01:00Z')));
    expect(row()).toMatchObject({ current_period_end: null, billing: 'canceled' });
  });

  it('a yearly plan stores "year"', async () => {
    await send(event('customer.subscription.created', subAcacia({ end: '2028-01-03T12:00:00Z', interval: 'year' })));
    expect(row()).toMatchObject({ current_period_end: '2028-01-03T12:00:00.000Z', billing_interval: 'year' });
    expect(renewalPhrase(await site())).toBe('renews yearly on January 3, 2028');
  });

  it('a site with no subscription on record (billed by hand) is never given a date by a stray invoice', async () => {
    const r = await send(event('invoice.paid', { ...invoiceAcacia('2027-03-03T12:00:00Z'), metadata: { site_key: KEY } }));
    expect(r.site).toBe(KEY);
    expect(row()?.current_period_end ?? null).toBeNull();
  });

  it('writes nothing it cannot read: no hosting item or line, no number', () => {
    const onlyAddon = { ...subBasil(), items: { data: [{ id: 'si_addon', current_period_end: u('2027-02-20T00:00:00Z'), price: price(ADDON_PRODUCT, 'month') }] } };
    expect(periodOf(event('customer.subscription.updated', onlyAddon) as never)).toEqual({ cancelAtPeriodEnd: false });
    expect(periodOf(event('invoice.paid', { ...invoiceBasil('2027-03-03T12:00:00Z'), lines: { data: [] } }) as never)).toBeNull();
    expect(periodOf(event('customer.subscription.updated', { id: 'sub_1', current_period_end: 'soon', items: { data: [{ price: { product: HOSTING_PRODUCT, recurring: { interval: 'week' } } }] } }) as never)).toEqual({});
    expect(periodOf(event('invoice.payment_failed', invoiceAcacia('2027-03-03T12:00:00Z')) as never)).toBeNull();
  });
});

describe('the card’s Account line says when it renews', () => {
  const NOW = new Date('2026-12-18T12:00:00Z');
  const ledger = (o: Partial<HostedSite> = {}): HostedSite => ({ ...blankSite('aa'), client: 'Client aa', status: 'customer', plan: 'shop', setupPaid: true, billing: 'active', stripeSubscriptionId: 'sub_1', billingEventAt: '2026-12-12T08:00:00Z', ...o });
  const card = (o: Partial<HostedSite> = {}) => {
    const s = ledger(o);
    return { key: 'aa', name: 'aa', url: 'https://aa.lefthanddev.com', editorUrl: '', site: s, tracked: true, stage: stageOf(s, NOW), message: null, messageTitle: '', endsOn: '', email: 'aa@x.test', stageFromBoard: true, domainReady: true, domain: null };
  };

  it('monthly, yearly, ending, and unknown', () => {
    expect(accountLine(card({ currentPeriodEnd: '2027-01-12T09:00:00Z', billingInterval: 'month' }))).toBe('Shop plan, subscription paid up, renews January 12');
    expect(accountLine(card({ currentPeriodEnd: '2027-01-12T09:00:00Z', billingInterval: 'year' }))).toBe('Shop plan, subscription paid up, renews yearly on January 12, 2027');
    expect(accountLine(card({ currentPeriodEnd: '2027-01-12T09:00:00Z', billingInterval: 'month', cancelAtPeriodEnd: true }))).toBe('Shop plan, subscription paid up, ends January 12');
    expect(accountLine(card({ currentPeriodEnd: '2027-01-12T09:00:00Z', billingInterval: 'year', cancelAtPeriodEnd: true }))).toBe('Shop plan, subscription paid up, ends January 12, 2027');
    // A date with no interval known says the full date, never a guessed "monthly" or "yearly".
    expect(accountLine(card({ currentPeriodEnd: '2027-01-12T09:00:00Z' }))).toBe('Shop plan, subscription paid up, renews January 12, 2027');
    // No date: #184's line exactly.
    expect(accountLine(card())).toBe('Shop plan, subscription paid up (Stripe’s last update December 12, 2026)');
    expect(accountLine(card({ currentPeriodEnd: 'not a date', billingInterval: 'month' }))).toBe('Shop plan, subscription paid up (Stripe’s last update December 12, 2026)');
  });

  it('the date uses UTC, like the board’s other dates (a period ending late on the 11th in the Americas is still the 12th)', () => {
    expect(renewalPhrase(ledger({ currentPeriodEnd: '2027-01-12T00:30:00Z', billingInterval: 'month' }))).toBe('renews January 12');
  });

  it('says no date when the subscription is not paid up, and keeps the paused prefix', () => {
    const date = { currentPeriodEnd: '2027-01-12T09:00:00Z', billingInterval: 'month' as const };
    expect(accountLine(card({ ...date, billing: 'past_due', pastDueSince: '2026-12-15T00:00:00Z' }))).toBe('Shop plan, payment failed on December 15, 2026');
    expect(accountLine(card({ ...date, billing: 'canceled', billingEventAt: '2026-12-10T00:00:00Z' }))).toBe('Shop plan, subscription cancelled December 10, 2026');
    expect(accountLine(card({ ...date, status: 'paused', pausedAt: '2026-12-11T00:00:00Z' }))).toBe('Paused since December 11, 2026. Shop plan, subscription paid up, renews January 12');
  });

  it('renders as the same quiet fact on the card: plain text, no button, no colour', () => {
    const row: OwnerSiteRow = { key: 'aa', name: 'aa', url: 'https://aa.lefthanddev.com', open: 'handoff', staging: false };
    const html = renderToStaticMarkup(
      <OwnerSites owner={{ email: 'owner@example.com', name: 'Owner' } as never} rows={[row]} reach={['up']} error={null} cards={[card({ currentPeriodEnd: '2027-01-12T09:00:00Z', billingInterval: 'month' })]} now={NOW} />
    );
    expect(html).toContain('<dt>Account</dt><dd data-part="account">Shop plan, subscription paid up, renews January 12</dd>');
  });
});
