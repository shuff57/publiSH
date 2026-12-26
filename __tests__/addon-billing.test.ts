// Monthly add-ons billed inside the hosting subscription (lib/billing-addons.ts, owner 2026-12-12): the rules, the Stripe
// calls against a stand-in Stripe kept in memory (no network, no account), the board's routes and the webhook.
// Made-up sites only (tryout-*), never a client's key.
import { createHmac } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import type { AddOn } from '@/lib/hosting-plans';
import type { RowState, Present } from '@/lib/billing-addons';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));

const { setSiteKey } = await import('@/lib/site');
const plans = await import('@/lib/hosting-plans');
const stripe = await import('@/lib/billing-stripe');
const ab = await import('@/lib/billing-addons');
const mk = await import('@/lib/marketing');
const owner = await import('@/lib/publish-owner');
const marketingRoute = await import('@/app/api/publish/owner/marketing/route');
const trialRoute = await import('@/app/api/publish/owner/trial/route');
const billingRoute = await import('@/app/api/publish/owner/billing/route');
const webhook = await import('@/app/api/publish/billing/webhook/route');
const { HOSTING_TERMS } = await import('@/lib/hosting-terms');

const KEY = 'tryout-b1';
const KEY2 = 'tryout-b2';
const BOARD = 'https://publish.lefthanddev.com';
const SESSION = 's'.repeat(48);
const SK = 'sk_test_' + 'b'.repeat(24);
const WHSEC = 'whsec_test_addon_billing';
const ready = plans.ADD_ON_READY as Record<string, boolean>;
const db = () => d1(sqlite);
const q = <T,>(sql: string) => sqlite.prepare(sql).all() as T[];
const ALL: Record<AddOn, boolean> = { google: true, hashtag: true, newsletters: true, mail: true, seo: true };

type Item = { id: string; price: { product: string; unit_amount: number | null; recurring: { interval: string } } };
/**
 * A Stripe kept in memory: subscriptions with items, products, Checkout sessions. Records every request. Like Stripe, a
 * POST with an Idempotency-Key it has seen before gets the first answer back (success or failure) and changes nothing.
 */
function memoryStripe() {
  const calls: { method: string; path: string; form: Record<string, string>; idem: string }[] = [];
  const subs = new Map<string, { status: string; items: Item[] }>();
  const products = new Map<string, { active: boolean }>();
  const replays = new Map<string, { status: number; body: string }>();
  const fail: { path?: RegExp; status?: number; code?: string } = {};
  /** What prorations would put on the next invoice, in cents: an item added or removed `fraction` of the way through. */
  const money = { fraction: 0.5, prorations: 0 };
  /** Runs once, during the next subscription read, after its answer is made (another writer at that moment). */
  const hooks: { onGet?: () => Promise<void>; onPost?: () => Promise<void> } = {};
  /** Stripe's clock for its Date header (ms), or null: no Date header. */
  const clock: { now: number | null } = { now: null };
  const inFlight = new Set<string>();
  let n = 0;
  const answer = (method: string, p: string, form: Record<string, string>): [number, unknown] => {
    if (fail.path?.test(p)) return [fail.status ?? 500, { error: { message: 'Stripe is having a moment', code: fail.code } }];
    let m: RegExpExecArray | null;
    if ((m = /^\/subscriptions\/(.+)$/.exec(p)) && method === 'GET') {
      const s = subs.get(decodeURIComponent(m[1]));
      return s ? [200, { id: m[1], status: s.status, items: { data: s.items } }] : [404, { error: { message: 'No such subscription', code: 'resource_missing' } }];
    }
    if (p === '/subscription_items' && method === 'POST') {
      if (!products.has(form['price_data[product]'])) return [400, { error: { message: `No such product: '${form['price_data[product]']}'`, code: 'resource_missing' } }];
      const s = subs.get(form.subscription)!;
      const item: Item = { id: `si_${++n}`, price: { product: form['price_data[product]'], unit_amount: Number(form['price_data[unit_amount]']), recurring: { interval: form['price_data[recurring][interval]'] } } };
      s.items.push(item);
      if (form.proration_behavior === 'create_prorations') money.prorations += item.price.unit_amount! * money.fraction;
      return [200, item];
    }
    if ((m = /^\/subscription_items\/(.+)$/.exec(p)) && method === 'DELETE') {
      for (const s of subs.values()) {
        const i = s.items.findIndex((x) => x.id === m![1]);
        if (i >= 0) {
          if (form.proration_behavior === 'create_prorations') money.prorations -= (s.items[i].price.unit_amount ?? 0) * money.fraction;
          s.items.splice(i, 1);
          return [200, { id: m[1], deleted: true }];
        }
      }
      return [404, { error: { message: 'No such item', code: 'resource_missing' } }];
    }
    if ((m = /^\/products\/(.+)$/.exec(p))) {
      const pr = products.get(m[1]);
      if (!pr) return [404, { error: { message: 'No such product', code: 'resource_missing' } }];
      if (method === 'POST') pr.active = form.active === 'true';
      return [200, { id: m[1], active: pr.active }];
    }
    if (p === '/products' && method === 'POST') {
      if (products.has(form.id)) return [400, { error: { message: 'exists', code: 'resource_already_exists' } }];
      products.set(form.id, { active: true });
      return [200, { id: form.id, active: true }];
    }
    if (p === '/checkout/sessions') {
      const missing = Object.entries(form).find(([k, v]) => /\[price_data\]\[product\]$/.test(k) && !products.has(v));
      if (missing) return [400, { error: { message: `No such product: '${missing[1]}'`, code: 'resource_missing' } }];
      return [200, { id: 'cs_1', url: 'https://checkout.stripe.com/c/pay/cs_1' }];
    }
    if (p === '/customers') return [200, { id: 'cus_new' }];
    return [404, { error: { message: `no answer for ${method} ${p}` } }];
  };
  const fetchImpl = (async (url: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(url));
    const p = u.pathname.replace('/v1', '');
    const method = init?.method ?? 'GET';
    const form = method === 'POST' ? Object.fromEntries(new URLSearchParams(String(init?.body))) : Object.fromEntries(u.searchParams);
    const idem = (init?.headers as Record<string, string>)?.['Idempotency-Key'] ?? '';
    calls.push({ method, path: p, form, idem });
    const headers = clock.now === null ? undefined : { date: new Date(clock.now).toUTCString() };
    const seen = method === 'POST' && idem ? replays.get(idem) : undefined;
    if (seen) return new Response(seen.body, { status: seen.status, headers });
    // Like Stripe: the same key again while its first request is still running is refused, and nothing is saved for it.
    if (method === 'POST' && idem && inFlight.has(idem)) return new Response(JSON.stringify({ error: { message: 'There is currently another in-progress request using this Idempotent Key', code: 'idempotency_key_in_use' } }), { status: 409, headers });
    if (method === 'POST' && idem) inFlight.add(idem);
    if (method === 'POST' && p === '/subscription_items' && hooks.onPost) {
      const h = hooks.onPost;
      hooks.onPost = undefined;
      await h();
    }
    const [status, body] = answer(method, p, form);
    inFlight.delete(idem);
    const text = JSON.stringify(body);
    if (method === 'GET' && p.startsWith('/subscriptions/') && hooks.onGet) {
      const h = hooks.onGet;
      hooks.onGet = undefined;
      await h();
    }
    if (method === 'POST' && idem) replays.set(idem, { status, body: text });
    return new Response(text, { status, headers });
  }) as typeof fetch;
  const hosting = (id: string, interval = 'month'): Item => ({ id, price: { product: 'prod_hosting', unit_amount: 3900, recurring: { interval } } });
  const addon = (id: string, a: AddOn, interval = 'month', cents = plans.addOnPrice(a, interval as 'month' | 'year')! * 100): Item => ({ id, price: { product: `publish_addon_${a}`, unit_amount: cents, recurring: { interval } } });
  return { calls, subs, products, fail, money, hooks, clock, fetchImpl, o: { key: SK, fetchImpl } as import('@/lib/billing-stripe').StripeOpts, hosting, addon };
}

function ledger(status: string, billing: string, sub = 'sub_1', plan = 'shop', key = KEY) {
  sqlite.prepare('UPDATE hosted_sites SET status = ?, billing = ?, stripe_subscription_id = ?, stripe_customer_id = ?, plan = ? WHERE site_key = ?').run(status, billing, sub, sub ? 'cus_1' : '', plan, key);
}
const rows = (key = KEY) => q<{ addon: string; state: string; item_id: string }>(`SELECT addon, state, item_id FROM billing_addons WHERE site_key = '${key}' ORDER BY addon`);
const items = (s: ReturnType<typeof memoryStripe>, id = 'sub_1') => s.subs.get(id)!.items.map((i) => i.price.product).sort();
const tick = (t: Partial<{ newsletters: boolean; seo: boolean; hashtag: boolean }>, key = KEY) => mk.saveClient(db(), key, t);
const ev = (type: string, created: number, object: Record<string, unknown>) => ({ type, created, data: { object } });

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  for (const k of [KEY, KEY2]) sqlite.prepare("INSERT INTO hosted_sites (site_key, client, status) VALUES (?, 'Tryout Bakery', 'preview')").run(k);
  ready.newsletters = true;
  ready.seo = true;
});
afterEach(() => {
  ready.newsletters = false;
  ready.seo = false;
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  setSiteKey(undefined);
});

describe('prices: one place, yearly at ten months', () => {
  it('a monthly add-on on a yearly plan is billed yearly at YEARLY_MONTHS months, like hosting; a one-time one has no price', () => {
    expect(plans.YEARLY_MONTHS).toBe(10);
    expect(plans.addOnPrice('newsletters', 'month')).toBe(plans.ADD_ONS.newsletters.monthly);
    expect(plans.addOnPrice('newsletters', 'year')).toBe(plans.ADD_ONS.newsletters.monthly! * plans.YEARLY_MONTHS);
    expect(plans.addOnPrice('seo', 'year')).toBe(plans.ADD_ONS.seo.monthly! * 10);
    expect(plans.addOnPrice('google', 'month')).toBeNull();
    expect(plans.hostingPrice('shop', 'year')).toBe(plans.HOSTING_MONTHLY.shop * plans.YEARLY_MONTHS);
    expect(ab.BILLED_ADDONS).toEqual(['hashtag', 'newsletters', 'mail', 'seo']);
  });

  it('the terms and the Pricing page say how: on the same bill, yearly at ten months’ price, the difference on the next bill', async () => {
    const t = JSON.stringify(HOSTING_TERMS);
    expect(t).toContain('A monthly add-on is billed with your plan, on the same bill; on a yearly plan it is billed yearly, at 10 months’ price.');
    expect(t).toContain('the difference is added to or taken off your next bill');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { createElement } = await import('react');
    const { default: PlanTable } = await import('@/components/showcase/PlanTable');
    expect(renderToStaticMarkup(createElement(PlanTable)).replace(/<!-- -->/g, '')).toContain('on a yearly plan, yearly at 10 months’ price');
  });
});

describe('the rules', () => {
  const live = { status: 'customer' as const, billing: 'active' as const, stripeSubscriptionId: 'sub_1' };
  const p = (addon: AddOn, itemId: string, interval = 'month', amount: number | null = plans.addOnPrice(addon, interval as 'month' | 'year')! * 100): Present => ({ addon, itemId, interval, amount });

  it('wanted: ready and ticked, only for a paying customer with a subscription (grace too); never in a trial, paused or taken down', () => {
    expect(ab.wantedAddons(live, ['newsletters', 'seo', 'hashtag'], { ...ALL, hashtag: false })).toEqual(['newsletters', 'seo']);
    expect(ab.wantedAddons({ ...live, billing: 'past_due' }, ['newsletters'], ALL)).toEqual(['newsletters']);
    for (const s of [{ ...live, status: 'trial' as const }, { ...live, status: 'paused' as const }, { ...live, status: 'taken_down' as const }, { ...live, billing: 'canceled' as const }, { ...live, billing: '' as const }, { ...live, stripeSubscriptionId: '' }])
      expect(ab.wantedAddons(s, ['newsletters'], ALL), JSON.stringify(s)).toEqual([]);
    expect(ab.tickedAddons({ hashtag: false, newsletters: true, ownMail: true, seo: false })).toEqual(['newsletters', 'mail']);
  });

  it('planSync: adds what is missing, notes what is there, drops duplicates, removes what isn’t wanted; never re-adds a held one', () => {
    expect(ab.planSync(['newsletters'], ['newsletters'], [], [], 'month')).toEqual([{ do: 'add', addon: 'newsletters' }]);
    expect(ab.planSync(['newsletters'], ['newsletters'], [p('newsletters', 'si_1')], [], 'month')).toEqual([{ do: 'mark', addon: 'newsletters', itemId: 'si_1' }]);
    expect(ab.planSync(['newsletters'], ['newsletters'], [p('newsletters', 'si_1')], [{ addon: 'newsletters', state: 'billed', itemId: 'si_1' }], 'month')).toEqual([]);
    expect(ab.planSync(['newsletters'], ['newsletters'], [p('newsletters', 'si_1'), p('newsletters', 'si_2')], [{ addon: 'newsletters', state: 'billed', itemId: 'si_1' }], 'month')).toEqual([{ do: 'drop', addon: 'newsletters', itemId: 'si_2' }]);
    expect(ab.planSync([], [], [p('seo', 'si_3')], [{ addon: 'seo', state: 'billed', itemId: 'si_3' }], 'month')).toEqual([{ do: 'remove', addon: 'seo', itemId: 'si_3' }]);
    const held = [{ addon: 'newsletters' as const, state: 'held' as const, itemId: '' }];
    expect(ab.planSync(['newsletters'], ['newsletters'], [], held, 'month')).toEqual([]);
    expect(ab.planSync([], ['newsletters'], [], held, 'month')).toEqual([]);
    expect(ab.planSync([], [], [], held, 'month')).toEqual([{ do: 'forget', addon: 'newsletters' }]);
    expect(ab.planSync([], [], [], [{ addon: 'seo', state: 'billed', itemId: 'si_9' }], 'month')).toEqual([{ do: 'forget', addon: 'seo' }]);
  });

  it('owner’s answer 5: an old price is kept until “Apply new prices”; a month/year switch is followed at once (duplicates dropped)', () => {
    const billed = [{ addon: 'seo' as const, state: 'billed' as const, itemId: 'si_1' }];
    expect(ab.planSync(['seo'], ['seo'], [p('seo', 'si_1', 'month', 400)], billed, 'month')).toEqual([]);
    expect(ab.planSync(['seo'], ['seo'], [p('seo', 'si_1', 'month', 400)], billed, 'month', { applyPrices: true })).toEqual([{ do: 'replace', addon: 'seo', itemId: 'si_1' }]);
    expect(ab.planSync(['seo'], ['seo'], [p('seo', 'si_1', 'month', null)], billed, 'month', { applyPrices: true })).toEqual([{ do: 'replace', addon: 'seo', itemId: 'si_1' }]);
    // The subscription moved to yearly: the monthly item is replaced by a yearly one at ten months.
    expect(ab.planSync(['seo'], ['seo'], [p('seo', 'si_1', 'month')], billed, 'year')).toEqual([{ do: 'replace', addon: 'seo', itemId: 'si_1' }]);
    expect(ab.planSync(['seo'], ['seo'], [p('seo', 'si_1', 'year')], billed, 'year')).toEqual([]);
    // The right amount on the wrong interval (a monthly item at the yearly price) is still replaced.
    expect(ab.planSync(['seo'], ['seo'], [p('seo', 'si_1', 'month', 5000)], billed, 'year')).toEqual([{ do: 'replace', addon: 'seo', itemId: 'si_1' }]);
    expect(ab.planSync(['seo'], ['seo'], [p('seo', 'si_1', 'month', 400), p('seo', 'si_2', 'year')], billed, 'month')).toEqual([{ do: 'drop', addon: 'seo', itemId: 'si_2' }]);
    // Review #114 LOW: a replacement that failed half-way left both: the one already right is kept, the other dropped.
    expect(ab.planSync(['seo'], ['seo'], [p('seo', 'si_old', 'month'), p('seo', 'si_new', 'year')], billed, 'year')).toEqual([
      { do: 'mark', addon: 'seo', itemId: 'si_new' },
      { do: 'drop', addon: 'seo', itemId: 'si_old' },
    ]);
    expect(ab.planSync(['seo'], ['seo'], [p('seo', 'si_old', 'month', 400), p('seo', 'si_new', 'month')], billed, 'month', { applyPrices: true })).toEqual([
      { do: 'mark', addon: 'seo', itemId: 'si_new' },
      { do: 'drop', addon: 'seo', itemId: 'si_old' },
    ]);
  });

  it('review #114 MED: a billed add-on whose item is gone is held, never re-added; only no row, adding or removing is added', () => {
    expect(ab.planSync(['seo'], ['seo'], [], [{ addon: 'seo', state: 'billed', itemId: 'si_1' }], 'month')).toEqual([{ do: 'hold', addon: 'seo', itemId: 'si_1' }]);
    for (const state of ['adding', 'removing'] as const) expect(ab.planSync(['seo'], ['seo'], [], [{ addon: 'seo', state, itemId: '' }], 'month'), state).toEqual([{ do: 'add', addon: 'seo' }]);
  });

  it('owner, after review #114: overdue (the lapse clock paused the site), a ticked add-on is left exactly as it is; an untick still comes off', () => {
    const billed = [{ addon: 'seo' as const, state: 'billed' as const, itemId: 'si_1' }];
    // Paused, so not wanted: without the overdue rule this would remove it.
    expect(ab.planSync([], ['seo'], [p('seo', 'si_1')], billed, 'month')).toEqual([{ do: 'remove', addon: 'seo', itemId: 'si_1' }]);
    expect(ab.planSync([], ['seo'], [p('seo', 'si_1')], billed, 'month', { overdue: true })).toEqual([]);
    // Nothing added either, nor a hold, nor a duplicate dropped.
    expect(ab.planSync([], ['seo'], [], billed, 'month', { overdue: true })).toEqual([]);
    expect(ab.planSync([], ['seo'], [p('seo', 'si_1'), p('seo', 'si_2')], billed, 'month', { overdue: true })).toEqual([]);
    expect(ab.planSync([], [], [p('seo', 'si_1')], billed, 'month', { overdue: true })).toEqual([{ do: 'remove', addon: 'seo', itemId: 'si_1' }]);
    expect(ab.lapsedSite({ status: 'paused', billing: 'past_due' })).toBe(true);
    expect(ab.lapsedSite({ status: 'taken_down', billing: 'past_due' })).toBe(true);
    for (const site of [{ status: 'customer' as const, billing: 'past_due' as const }, { status: 'paused' as const, billing: 'active' as const }, { status: 'paused' as const, billing: 'canceled' as const }]) expect(ab.lapsedSite(site), JSON.stringify(site)).toBe(false);
  });

  it('afterStripeItems: adopts an item, holds one that vanished, finishes a removal, leaves an add in flight', () => {
    expect(ab.afterStripeItems([], [{ addon: 'seo', itemId: 'si_1' }])).toEqual([{ do: 'mark', addon: 'seo', itemId: 'si_1' }]);
    expect(ab.afterStripeItems([{ addon: 'seo', state: 'held', itemId: '' }], [{ addon: 'seo', itemId: 'si_1' }])).toEqual([{ do: 'mark', addon: 'seo', itemId: 'si_1' }]);
    expect(ab.afterStripeItems([{ addon: 'seo', state: 'billed', itemId: 'si_1' }], [])).toEqual([{ do: 'hold', addon: 'seo', itemId: 'si_1' }]);
    expect(ab.afterStripeItems([{ addon: 'seo', state: 'removing', itemId: 'si_1' }], [])).toEqual([{ do: 'forget', addon: 'seo' }]);
    expect(ab.afterStripeItems([{ addon: 'seo', state: 'removing', itemId: 'si_1' }], [{ addon: 'seo', itemId: 'si_1' }])).toEqual([]);
    expect(ab.afterStripeItems([{ addon: 'seo', state: 'adding', itemId: '' }], [])).toEqual([]);
    expect(ab.afterStripeItems([{ addon: 'seo', state: 'billed', itemId: 'si_1' }], [{ addon: 'seo', itemId: 'si_1' }])).toEqual([]);
  });

  it('review #114 MED: itemsEvent reads any event about a site’s current subscription, past due too; never an older subscription', () => {
    const ledger = new Map([[KEY, { key: KEY, stripeSubscriptionId: 'sub_1' }]]);
    const data = [{ id: 'si_h', price: { product: 'prod_hosting', unit_amount: 3900, recurring: { interval: 'month' } } }];
    for (const status of ['active', 'trialing', 'past_due'])
      expect(ab.itemsEvent(ev('customer.subscription.updated', 100, { id: 'sub_1', status, items: { data } }), ledger), status).toMatchObject({ key: KEY, subscriptionId: 'sub_1', ended: false, at: 100, items: [{ id: 'si_h' }] });
    for (const status of ['incomplete', 'unpaid', 'paused']) expect(ab.itemsEvent(ev('customer.subscription.updated', 100, { id: 'sub_1', status, items: { data } }), ledger), status).toBeNull();
    expect(ab.itemsEvent(ev('customer.subscription.deleted', 100, { id: 'sub_1', status: 'canceled', items: { data } }), ledger)).toMatchObject({ ended: true, items: [] });
    expect(ab.itemsEvent(ev('customer.subscription.updated', 100, { id: 'sub_1', status: 'canceled', items: { data } }), ledger)).toMatchObject({ ended: true });
    expect(ab.itemsEvent(ev('customer.subscription.updated', 100, { id: 'sub_old', status: 'active', items: { data } }), ledger)).toBeNull();
    // The event that starts a subscription: known from the hosting rules' answer, before the ledger has it.
    expect(ab.itemsEvent(ev('customer.subscription.created', 100, { id: 'sub_new', status: 'active', items: { data } }), ledger, { key: KEY, subscriptionId: 'sub_new' })).toMatchObject({ key: KEY, subscriptionId: 'sub_new' });
    expect(ab.itemsEvent(ev('customer.subscription.created', 100, { id: 'sub_new', status: 'active' }), ledger, { key: KEY, subscriptionId: 'sub_other' })).toBeNull();
    for (const type of ['invoice.paid', 'customer.updated', 'customer.subscription.paused']) expect(ab.itemsEvent(ev(type, 100, { id: 'sub_1', status: 'active' }), ledger), type).toBeNull();
    expect(ab.itemsEvent(ev('customer.subscription.updated', 100, { status: 'active' }), ledger)).toBeNull();
  });

  it('the board’s view: free in a trial, by hand for a customer with no subscription, the real total, held and pending billable', () => {
    const c = { hashtag: false, newsletters: true, ownMail: false, seo: true };
    const r = (state: RowState, addon: AddOn = 'newsletters') => ({ addon, state, itemId: state === 'billed' ? 'si_1' : '' });
    expect(ab.addonBilling({ status: 'trial', billing: '', plan: 'shop', stripeSubscriptionId: '' }, c, [], null, ALL)).toMatchObject({ total: null, canBill: false, lines: [{ addon: 'newsletters', state: 'free' }, { addon: 'seo', state: 'free' }] });
    // Review #114 INFO: a customer billed by hand (4U3D) isn't "free until they subscribe".
    expect(ab.addonBilling({ status: 'customer', billing: '', plan: 'shop', stripeSubscriptionId: '' }, c, [], null, ALL)).toMatchObject({ canBill: false, lines: [{ state: 'manual' }, { state: 'manual' }] });
    const site = { status: 'customer' as const, billing: 'active' as const, plan: 'shop' as const, stripeSubscriptionId: 'sub_1' };
    expect(ab.addonBilling(site, c, [r('billed'), r('billed', 'seo')], 'month', ALL)).toMatchObject({ hosting: 19, total: 19 + 3 + 5, canBill: false });
    expect(ab.addonBilling(site, c, [r('billed'), r('held', 'seo')], 'year', ALL)).toMatchObject({ hosting: 190, total: 190 + 30, canBill: true, lines: [{ addon: 'newsletters', price: 30, state: 'billed' }, { addon: 'seo', price: 50, state: 'held' }] });
    expect(ab.addonBilling(site, c, [], 'month', ALL)).toMatchObject({ total: 19, canBill: true, lines: [{ state: 'pending' }, { state: 'pending' }] });
    expect(ab.addonBilling({ ...site, status: 'paused' }, c, [], 'month', ALL)).toMatchObject({ total: 19, canBill: false, lines: [{ state: 'paused' }, { state: 'paused' }] });
    // Overdue and paused by the lapse clock: what's on the bill stays on it, and counts in the total.
    expect(ab.addonBilling({ ...site, status: 'paused', billing: 'past_due' }, c, [r('billed')], 'month', ALL)).toMatchObject({ total: 19 + 3, canBill: false, lines: [{ addon: 'newsletters', state: 'overdue' }, { addon: 'seo', state: 'paused' }] });
    expect(ab.addonBilling(site, c, [], 'month', { ...ALL, seo: false }).lines.map((l) => l.addon)).toEqual(['newsletters']);
  });
});

describe('the Stripe calls', () => {
  it('an item: the add-on’s Product, its price for the interval, Stripe’s default proration, the attempt as its key; removed the same way', async () => {
    const s = memoryStripe();
    s.products.set('publish_addon_newsletters', { active: true });
    s.subs.set('sub_1', { status: 'active', items: [s.hosting('si_h', 'year')] });
    await stripe.addSubscriptionItem(s.o, { subscriptionId: 'sub_1', addOn: 'newsletters', interval: 'year', siteKey: KEY, attempt: 'att-1' });
    const add = s.calls.find((c) => c.path === '/subscription_items')!;
    expect(add.form).toMatchObject({ subscription: 'sub_1', quantity: '1', 'price_data[currency]': 'usd', 'price_data[product]': 'publish_addon_newsletters', 'price_data[unit_amount]': '3000', 'price_data[recurring][interval]': 'year', proration_behavior: 'create_prorations', 'metadata[addon]': 'newsletters', 'metadata[site_key]': KEY });
    expect(add.idem).toBe('addon:sub_1:newsletters:year:att-1');
    await stripe.removeSubscriptionItem(s.o, s.subs.get('sub_1')!.items[1].id);
    expect(s.calls.find((c) => c.method === 'DELETE')).toMatchObject({ path: '/subscription_items/si_1', form: { proration_behavior: 'create_prorations' } });
    await expect(stripe.removeSubscriptionItem(s.o, 'si_gone')).resolves.toBeUndefined();
    s.fail.path = /subscription_items/;
    await expect(stripe.removeSubscriptionItem(s.o, 'si_x')).rejects.toBeInstanceOf(stripe.StripeError);
    await expect(stripe.addSubscriptionItem(s.o, { subscriptionId: 'sub_1', addOn: 'google', interval: 'month', siteKey: KEY, attempt: 'a' })).rejects.toThrow('no monthly price');
  });

  it('a Product per add-on with a fixed id, made once; switched back on if archived; a race to make it is fine', async () => {
    const s = memoryStripe();
    expect(await stripe.ensureAddonProduct(s.o, 'seo')).toBe('publish_addon_seo');
    expect(s.calls.map((c) => `${c.method} ${c.path}`)).toEqual(['GET /products/publish_addon_seo', 'POST /products']);
    expect(s.calls[1].form).toMatchObject({ id: 'publish_addon_seo', name: 'SEO tracking (add-on)', 'metadata[addon]': 'seo' });
    s.calls.length = 0;
    await stripe.ensureAddonProduct(s.o, 'seo');
    expect(s.calls.map((c) => `${c.method} ${c.path}`)).toEqual(['GET /products/publish_addon_seo']);
    s.products.get('publish_addon_seo')!.active = false;
    s.calls.length = 0;
    await stripe.ensureAddonProduct({ ...s.o, now: new Date('2027-01-05T12:00:00Z') }, 'seo');
    expect(s.calls.map((c) => `${c.method} ${c.path}`)).toEqual(['GET /products/publish_addon_seo', 'POST /products/publish_addon_seo']);
    expect(s.products.get('publish_addon_seo')!.active).toBe(true);
    const race = memoryStripe();
    const real = race.fetchImpl;
    race.o.fetchImpl = (async (u: RequestInfo | URL, i?: RequestInit) => {
      if (String(u).endsWith('/products') && i?.method === 'POST') return new Response(JSON.stringify({ error: { message: 'exists', code: 'resource_already_exists' } }), { status: 400 });
      return real(u, i);
    }) as typeof fetch;
    await expect(stripe.ensureAddonProduct(race.o, 'seo')).resolves.toBe('publish_addon_seo');
    race.fail.path = /products/;
    race.fail.status = 500;
    await expect(stripe.ensureAddonProduct(race.o, 'seo')).rejects.toBeInstanceOf(stripe.StripeError);
  });

  it('the subscription link carries ticked add-ons as lines on their Products, priced for the interval, in the idempotency key', async () => {
    const s = memoryStripe();
    for (const a of ['newsletters', 'seo']) s.products.set(`publish_addon_${a}`, { active: true });
    await stripe.createSubscriptionLink({ ...s.o, now: new Date('2027-01-05T12:00:00Z') }, { customerId: 'cus_1', siteKey: KEY, siteName: 'Tryout Bakery', plan: 'site', interval: 'year', returnUrl: `${BOARD}/pricing`, addOns: ['seo', 'newsletters', 'seo', 'google'] });
    const f = s.calls[0].form;
    expect(f['line_items[0][price_data][unit_amount]']).toBe('19000');
    expect([f['line_items[1][price_data][product]'], f['line_items[1][price_data][unit_amount]'], f['line_items[1][price_data][recurring][interval]']]).toEqual(['publish_addon_newsletters', '3000', 'year']);
    expect([f['line_items[2][price_data][product]'], f['line_items[2][price_data][unit_amount]']]).toEqual(['publish_addon_seo', '5000']);
    expect(f['line_items[3][quantity]']).toBeUndefined();
    expect(s.calls[0].idem).toMatch(/^checkout:tryout-b1:site:year:newsletters\+seo:\d+$/);
    s.calls.length = 0;
    await stripe.createSubscriptionLink(s.o, { customerId: 'cus_1', siteKey: KEY, siteName: 'Tryout Bakery', plan: 'site', interval: 'month', returnUrl: `${BOARD}/pricing` });
    expect(s.calls[0].form['line_items[1][quantity]']).toBeUndefined();
    expect(s.calls[0].idem).toMatch(/^checkout:tryout-b1:site:month::\d+$/);
  });

  it('the interval is the hosting item’s, whatever the add-on items say; with no hosting item, the first item’s', () => {
    const it_ = (id: string, product: string, interval: string) => ({ id, product, interval, amount: 300 });
    expect(ab.intervalOf([it_('si_a', 'publish_addon_seo', 'month'), it_('si_h', 'prod_hosting', 'year')])).toBe('year');
    expect(ab.intervalOf([it_('si_a', 'publish_addon_seo', 'month')])).toBe('month');
    expect(ab.intervalOf([it_('si_h', 'prod_hosting', 'week')])).toBeNull();
    expect(ab.intervalOf([])).toBeNull();
  });

  it('subItems reads only well-formed items, the product as an id or an expanded object, and the price', () => {
    expect(stripe.subItems([{ id: 'si_1', price: { product: 'p1', unit_amount: 300, recurring: { interval: 'month' } } }, { id: 'si_2', price: { product: { id: 'p2' }, recurring: null } }, { id: 3 }, null, { price: {} }])).toEqual([
      { id: 'si_1', product: 'p1', interval: 'month', amount: 300 },
      { id: 'si_2', product: 'p2', interval: '', amount: null },
    ]);
    expect(stripe.subItems('nope')).toEqual([]);
  });
});

describe('syncing a site', () => {
  it('adds the ticked add-on once (twice is a no-op), notes the interval, and removes it when unticked', async () => {
    const s = memoryStripe();
    s.subs.set('sub_1', { status: 'active', items: [s.hosting('si_h')] });
    ledger('customer', 'active');
    await tick({ newsletters: true });
    expect(await ab.syncAddonItems(db(), s.o, KEY)).toEqual({ skipped: '', overdue: false, waiting: false, added: ['newsletters'], removed: [], replaced: [] });
    expect(items(s)).toEqual(['prod_hosting', 'publish_addon_newsletters']);
    expect(rows()).toEqual([{ addon: 'newsletters', state: 'billed', item_id: 'si_1' }]);
    expect(q(`SELECT subscription_id, billing_interval FROM billing_subscriptions`)).toEqual([{ subscription_id: 'sub_1', billing_interval: 'month' }]);
    s.calls.length = 0;
    expect(await ab.syncAddonItems(db(), s.o, KEY)).toMatchObject({ added: [], removed: [] });
    expect(s.calls.map((c) => c.method)).toEqual(['GET']);
    await tick({ newsletters: false });
    expect(await ab.syncAddonItems(db(), s.o, KEY)).toMatchObject({ removed: ['newsletters'] });
    expect(items(s)).toEqual(['prod_hosting']);
    expect(s.calls.find((c) => c.method === 'DELETE')!.form.proration_behavior).toBe('create_prorations');
    expect(rows()).toEqual([]);
  });

  it('review #114 MED (blocking): tick, untick, tick again within minutes bills it again; Stripe never replays the old item', async () => {
    const s = memoryStripe();
    s.subs.set('sub_1', { status: 'active', items: [s.hosting('si_h')] });
    ledger('customer', 'active');
    for (const round of [1, 2, 3]) {
      await tick({ newsletters: true });
      await ab.syncAddonItems(db(), s.o, KEY);
      expect(items(s), `round ${round}`).toEqual(['prod_hosting', 'publish_addon_newsletters']);
      const [row] = rows();
      expect(row.state, `round ${round}`).toBe('billed');
      expect(s.subs.get('sub_1')!.items.some((i) => i.id === row.item_id), `round ${round}: the row names the live item`).toBe(true);
      await tick({ newsletters: false });
      await ab.syncAddonItems(db(), s.o, KEY);
      expect(items(s), `round ${round}`).toEqual(['prod_hosting']);
    }
    const keys = s.calls.filter((c) => c.path === '/subscription_items' && c.method === 'POST').map((c) => c.idem);
    expect(new Set(keys).size).toBe(3);
  });

  it('a double click (two syncs at once) bills once: both use the same attempt, and Stripe hands both the same item', async () => {
    const s = memoryStripe();
    s.subs.set('sub_1', { status: 'active', items: [s.hosting('si_h')] });
    ledger('customer', 'active');
    await tick({ newsletters: true });
    await Promise.all([ab.syncAddonItems(db(), s.o, KEY), ab.syncAddonItems(db(), s.o, KEY)]);
    expect(items(s)).toEqual(['prod_hosting', 'publish_addon_newsletters']);
    expect(rows()).toEqual([{ addon: 'newsletters', state: 'billed', item_id: 'si_1' }]);
  });

  it('a definite refusal (a 4xx) part-way: the next sync finishes under a NEW attempt (Stripe would replay the refusal), nothing billed twice', async () => {
    const s = memoryStripe();
    s.subs.set('sub_1', { status: 'active', items: [s.hosting('si_h')] });
    ledger('customer', 'active');
    await tick({ newsletters: true, seo: true });
    s.fail.path = /subscription_items/;
    s.fail.status = 400;
    await expect(ab.syncAddonItems(db(), s.o, KEY)).rejects.toBeInstanceOf(stripe.StripeError);
    expect(rows()).toEqual([{ addon: 'newsletters', state: 'adding', item_id: '' }]);
    expect(q(`SELECT attempt FROM billing_addons`)).toEqual([{ attempt: '' }]);
    delete s.fail.path;
    await ab.syncAddonItems(db(), s.o, KEY);
    expect(items(s)).toEqual(['prod_hosting', 'publish_addon_newsletters', 'publish_addon_seo']);
    expect(rows().map((r) => r.state)).toEqual(['billed', 'billed']);
  });

  it('an old \'adding\' try (a crash long ago) is not reused; a recent one is', async () => {
    const s = memoryStripe();
    s.subs.set('sub_1', { status: 'active', items: [s.hosting('si_h')] });
    ledger('customer', 'active');
    await tick({ newsletters: true });
    sqlite.prepare("INSERT INTO billing_addons (site_key, addon, state, item_id, attempt, updated_at) VALUES (?, 'newsletters', 'adding', '', 'stale', ?)").run(KEY, new Date(Date.now() - 11 * 60_000).toISOString());
    await ab.syncAddonItems(db(), s.o, KEY);
    expect(s.calls.find((c) => c.path === '/subscription_items')!.idem).not.toContain('stale');
    await tick({ newsletters: false });
    await ab.syncAddonItems(db(), s.o, KEY);
    await tick({ newsletters: true });
    sqlite.prepare("INSERT INTO billing_addons (site_key, addon, state, item_id, attempt, updated_at) VALUES (?, 'newsletters', 'adding', '', 'recent', ?)").run(KEY, new Date().toISOString());
    s.calls.length = 0;
    await ab.syncAddonItems(db(), s.o, KEY);
    expect(s.calls.find((c) => c.path === '/subscription_items')!.idem).toBe('addon:sub_1:newsletters:month:recent');
  });

  it('a yearly subscription gets the yearly price; an add-on not for sale is never added (one put there by hand is removed)', async () => {
    const s = memoryStripe();
    s.subs.set('sub_1', { status: 'active', items: [s.hosting('si_h', 'year'), s.addon('si_hand', 'hashtag', 'year')] });
    s.products.set('publish_addon_hashtag', { active: true });
    ledger('customer', 'active');
    await tick({ seo: true, hashtag: true });
    await ab.syncAddonItems(db(), s.o, KEY);
    expect(s.calls.find((c) => c.path === '/subscription_items')!.form['price_data[unit_amount]']).toBe('5000');
    expect(items(s)).toEqual(['prod_hosting', 'publish_addon_seo']);
  });

  it('owner’s answer 5: an item at an old price stays until applied; then it is replaced at today’s, the old removed with proration', async () => {
    const s = memoryStripe();
    s.subs.set('sub_1', { status: 'active', items: [s.hosting('si_h'), s.addon('si_old', 'seo', 'month', 400)] });
    s.products.set('publish_addon_seo', { active: true });
    ledger('customer', 'active');
    await tick({ seo: true });
    await ab.syncAddonItems(db(), s.o, KEY);
    expect(s.subs.get('sub_1')!.items.map((i) => [i.id, i.price.unit_amount])).toEqual([['si_h', 3900], ['si_old', 400]]);
    expect(rows()).toEqual([{ addon: 'seo', state: 'billed', item_id: 'si_old' }]);
    expect(await ab.syncAddonItems(db(), s.o, KEY, { applyPrices: true })).toMatchObject({ replaced: ['seo'] });
    expect(s.subs.get('sub_1')!.items.map((i) => [i.id, i.price.unit_amount])).toEqual([['si_h', 3900], ['si_1', 500]]);
    expect(s.calls.find((c) => c.method === 'DELETE')).toMatchObject({ path: '/subscription_items/si_old', form: { proration_behavior: 'create_prorations' } });
    expect(rows()).toEqual([{ addon: 'seo', state: 'billed', item_id: 'si_1' }]);
  });

  it('no subscription: nothing asked of Stripe; paused or taken down: the items go; customer again: back; ended: nothing tried', async () => {
    const s = memoryStripe();
    sqlite.prepare("UPDATE hosted_sites SET status = 'trial' WHERE site_key = ?").run(KEY);
    await tick({ newsletters: true });
    expect(await ab.syncAddonItems(db(), s.o, KEY)).toMatchObject({ skipped: 'no_subscription' });
    expect(s.calls).toEqual([]);
    s.subs.set('sub_1', { status: 'active', items: [s.hosting('si_h')] });
    ledger('customer', 'active');
    await ab.syncAddonItems(db(), s.o, KEY);
    for (const status of ['paused', 'taken_down']) {
      ledger(status, 'active');
      await ab.syncAddonItems(db(), s.o, KEY);
      expect(items(s), status).toEqual(['prod_hosting']);
      ledger('customer', 'active');
      await ab.syncAddonItems(db(), s.o, KEY);
      expect(items(s), status).toEqual(['prod_hosting', 'publish_addon_newsletters']);
    }
    s.subs.get('sub_1')!.status = 'canceled';
    s.calls.length = 0;
    expect(await ab.syncAddonItems(db(), s.o, KEY)).toMatchObject({ skipped: 'not_live' });
    expect(s.calls.map((c) => c.method)).toEqual(['GET']);
  });

  it('owner, after review #114: overdue and paused by the lapse clock, the add-on stays on the bill; unticked meanwhile it comes off, prorated', async () => {
    const s = memoryStripe();
    s.subs.set('sub_1', { status: 'past_due', items: [s.hosting('si_h')] });
    ledger('customer', 'past_due');
    await tick({ newsletters: true, seo: true });
    await ab.syncAddonItems(db(), s.o, KEY);
    expect(items(s)).toEqual(['prod_hosting', 'publish_addon_newsletters', 'publish_addon_seo']);
    for (const status of ['paused', 'taken_down']) {
      ledger(status, 'past_due');
      s.calls.length = 0;
      await ab.syncAddonItems(db(), s.o, KEY);
      expect(items(s), status).toEqual(['prod_hosting', 'publish_addon_newsletters', 'publish_addon_seo']);
      expect(s.calls.map((c) => c.method), status).toEqual(['GET']);
    }
    await tick({ seo: false });
    await ab.syncAddonItems(db(), s.o, KEY);
    expect(items(s)).toEqual(['prod_hosting', 'publish_addon_newsletters']);
    expect(s.calls.find((c) => c.method === 'DELETE')!.form.proration_behavior).toBe('create_prorations');
    // The owner's own Pause of a paid-up customer still takes them off, prorated.
    s.subs.get('sub_1')!.status = 'active';
    ledger('paused', 'active');
    await ab.syncAddonItems(db(), s.o, KEY);
    expect(items(s)).toEqual(['prod_hosting']);
  });

  it('a duplicate item (two clicks that raced long ago) is dropped, keeping the first', async () => {
    const s = memoryStripe();
    s.subs.set('sub_1', { status: 'active', items: [s.hosting('si_h'), s.addon('si_a', 'newsletters'), s.addon('si_b', 'newsletters')] });
    ledger('customer', 'active');
    await tick({ newsletters: true });
    await ab.syncAddonItems(db(), s.o, KEY);
    expect(s.subs.get('sub_1')!.items.map((i) => i.id)).toEqual(['si_h', 'si_a']);
    expect(rows()).toEqual([{ addon: 'newsletters', state: 'billed', item_id: 'si_a' }]);
  });

  it('removed in Stripe’s dashboard: held, never added back by a sync, a pause or a resume; “Bill it again” bills it; unticking forgets it', async () => {
    const s = memoryStripe();
    s.subs.set('sub_1', { status: 'active', items: [s.hosting('si_h')] });
    ledger('customer', 'active');
    await tick({ newsletters: true });
    await ab.syncAddonItems(db(), s.o, KEY);
    const later = () => Math.floor(Date.now() / 1000) + 60;
    s.subs.get('sub_1')!.items.pop();
    await ab.recordStripeItems(db(), { key: KEY, subscriptionId: 'sub_1', items: stripe.subItems(s.subs.get('sub_1')!.items), ended: false, at: later() });
    expect(rows()).toEqual([{ addon: 'newsletters', state: 'held', item_id: '' }]);
    for (const status of ['customer', 'paused', 'customer']) {
      ledger(status, 'active');
      await ab.syncAddonItems(db(), s.o, KEY);
      expect(items(s), status).toEqual(['prod_hosting']);
      expect(rows()[0]?.state, status).toBe('held');
    }
    await ab.clearHolds(db(), KEY);
    await ab.syncAddonItems(db(), s.o, KEY);
    expect(items(s)).toEqual(['prod_hosting', 'publish_addon_newsletters']);
    s.subs.get('sub_1')!.items.pop();
    await ab.recordStripeItems(db(), { key: KEY, subscriptionId: 'sub_1', items: stripe.subItems(s.subs.get('sub_1')!.items), ended: false, at: later() + 60 });
    await tick({ newsletters: false });
    await ab.syncAddonItems(db(), s.o, KEY);
    expect(rows()).toEqual([]);
    await tick({ newsletters: true });
    await ab.syncAddonItems(db(), s.o, KEY);
    await ab.recordStripeItems(db(), { key: KEY, subscriptionId: 'sub_1', items: [], ended: true, at: later() + 120 });
    expect(rows()).toEqual([]);
  });

  it('review #114 MED: an event older than the newest look at the subscription is not written; a newer one is; a new subscription starts afresh', async () => {
    const base = { key: KEY, subscriptionId: 'sub_1', ended: false };
    const nl = stripe.subItems([{ id: 'si_n', price: { product: 'publish_addon_newsletters', unit_amount: 300, recurring: { interval: 'month' } } }]);
    expect(await ab.recordStripeItems(db(), { ...base, items: nl, at: 200 })).toBe(true);
    expect(rows()).toEqual([{ addon: 'newsletters', state: 'billed', item_id: 'si_n' }]);
    expect(await ab.recordStripeItems(db(), { ...base, items: [], at: 150 })).toBe(false);
    expect(rows()).toEqual([{ addon: 'newsletters', state: 'billed', item_id: 'si_n' }]);
    expect(await ab.recordStripeItems(db(), { ...base, items: [], at: 200 })).toBe(false);
    expect(await ab.recordStripeItems(db(), { ...base, items: [], at: 201 })).toBe(true);
    expect(rows()).toEqual([{ addon: 'newsletters', state: 'held', item_id: '' }]);
    expect(await ab.recordStripeItems(db(), { ...base, subscriptionId: 'sub_2', items: nl, at: 10 })).toBe(true);
    expect(q(`SELECT subscription_id, items_event_at FROM billing_subscriptions`)).toEqual([{ subscription_id: 'sub_2', items_event_at: 10 }]);
    // A sync's look counts too: an event from before it isn't written over it.
    const s = memoryStripe();
    s.subs.set('sub_2', { status: 'active', items: [s.hosting('si_h'), s.addon('si_n', 'newsletters')] });
    ledger('customer', 'active', 'sub_2');
    await tick({ newsletters: true });
    await ab.syncAddonItems(db(), s.o, KEY, { now: () => 5_000_000 });
    expect(await ab.recordStripeItems(db(), { ...base, subscriptionId: 'sub_2', items: [], at: 4_000 })).toBe(false);
    expect(rows()).toEqual([{ addon: 'newsletters', state: 'billed', item_id: 'si_n' }]);
    // The clock never goes back: a sync whose look was older than an event already written leaves the event's time.
    expect(await ab.recordStripeItems(db(), { ...base, subscriptionId: 'sub_2', items: nl, at: 9_000 })).toBe(true);
    await ab.syncAddonItems(db(), s.o, KEY, { now: () => 6_000_000 });
    expect(q(`SELECT items_event_at FROM billing_subscriptions`)).toEqual([{ items_event_at: 9_000 }]);
    expect(await ab.recordStripeItems(db(), { ...base, subscriptionId: 'sub_2', items: [], at: 8_000 })).toBe(false);
  });

  it('the daily pass syncs every subscription (an overdue one left as it is), one failing never stops the rest', async () => {
    const s = memoryStripe();
    s.subs.set('sub_1', { status: 'past_due', items: [s.hosting('si_h'), s.addon('si_n', 'newsletters')] });
    s.subs.set('sub_2', { status: 'active', items: [s.hosting('si_h2')] });
    ledger('paused', 'past_due', 'sub_1', 'shop', KEY);
    ledger('customer', 'active', 'sub_2', 'site', KEY2);
    await tick({ newsletters: true }, KEY);
    await tick({ seo: true }, KEY2);
    expect(await ab.syncAllAddonItems(db(), s.o)).toEqual({ synced: 2, failed: 0, waiting: 0 });
    expect(items(s, 'sub_1')).toEqual(['prod_hosting', 'publish_addon_newsletters']);
    expect(s.calls.filter((c) => c.method === 'DELETE')).toEqual([]);
    expect(items(s, 'sub_2')).toEqual(['prod_hosting', 'publish_addon_seo']);
    s.subs.delete('sub_1');
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await ab.syncAllAddonItems(db(), s.o)).toEqual({ synced: 1, failed: 1, waiting: 0 });
    err.mockRestore();
    expect(await ab.syncAllAddonItems(db(), null)).toEqual({ synced: 0, failed: 0, waiting: 0 });
    expect(ab.ownerStripe({ PUBLISH_STRIPE_SECRET_KEY: SK })).toEqual({ key: SK });
    expect(ab.ownerStripe({ PUBLISH_STRIPE_SECRET_KEY: 'pk_test_x' })).toBeNull();
    expect(ab.ownerStripe({})).toBeNull();
  });
});

describe('the re-check’s races (review #114)', () => {
  const nl = (id: string) => stripe.subItems([{ id, price: { product: 'publish_addon_newsletters', unit_amount: 300, recurring: { interval: 'month' } } }]);

  it('a late webhook: a sync after a dashboard removal holds it (no re-add); the removal’s event, older than the sync, changes nothing', async () => {
    const s = memoryStripe();
    s.subs.set('sub_1', { status: 'active', items: [s.hosting('si_h')] });
    ledger('customer', 'active');
    await tick({ newsletters: true });
    await ab.syncAddonItems(db(), s.o, KEY, { now: () => 1_000_000 });
    // Removed in the dashboard at t=1,100 s; the next sync runs before its event arrives.
    s.subs.get('sub_1')!.items.pop();
    await ab.syncAddonItems(db(), s.o, KEY, { now: () => 1_200_000 });
    expect(items(s)).toEqual(['prod_hosting']);
    expect(rows()).toEqual([{ addon: 'newsletters', state: 'held', item_id: '' }]);
    expect(await ab.recordStripeItems(db(), { key: KEY, subscriptionId: 'sub_1', items: stripe.subItems(s.subs.get('sub_1')!.items), ended: false, at: 1_100 })).toBe(false);
    await ab.syncAddonItems(db(), s.o, KEY, { now: () => 1_300_000 });
    expect(items(s)).toEqual(['prod_hosting']);
    expect(rows()[0].state).toBe('held');
  });

  it('a webhook mid-sync: the hold it writes after the sync’s read is never written over, and the next sync adds nothing', async () => {
    const s = memoryStripe();
    s.subs.set('sub_1', { status: 'active', items: [s.hosting('si_h')] });
    ledger('customer', 'active');
    await tick({ newsletters: true });
    await ab.syncAddonItems(db(), s.o, KEY);
    const live = rows()[0].item_id;
    // The read answers with the item; right then the owner removes it in Stripe and its event lands.
    s.hooks.onGet = async () => {
      s.subs.get('sub_1')!.items.pop();
      await ab.recordStripeItems(db(), { key: KEY, subscriptionId: 'sub_1', items: stripe.subItems(s.subs.get('sub_1')!.items), ended: false, at: Math.floor(Date.now() / 1000) + 5 });
    };
    await ab.syncAddonItems(db(), s.o, KEY);
    expect(rows()).toEqual([{ addon: 'newsletters', state: 'held', item_id: '' }]);
    await ab.syncAddonItems(db(), s.o, KEY);
    expect(items(s)).toEqual(['prod_hosting']);
    expect(live).toBe('si_1');
  });

  it('a mark the sync planned is not written over a hold that landed meanwhile (compare-and-set)', async () => {
    const s = memoryStripe();
    s.subs.set('sub_1', { status: 'active', items: [s.hosting('si_h'), s.addon('si_c', 'newsletters')] });
    ledger('customer', 'active');
    await tick({ newsletters: true });
    // No row yet (a Checkout item): the sync plans to mark it billed; meanwhile a webhook writes a hold.
    s.hooks.onGet = async () => {
      sqlite.prepare("INSERT INTO billing_addons (site_key, addon, state, item_id, updated_at) VALUES (?, 'newsletters', 'held', '', 'x')").run(KEY);
    };
    await ab.syncAddonItems(db(), s.o, KEY);
    expect(rows()).toEqual([{ addon: 'newsletters', state: 'held', item_id: '' }]);
  });

  it('the same second, both ways: an event at or before the last look changes no row (no lifted hold, no false mark); a later one does', async () => {
    const base = { key: KEY, subscriptionId: 'sub_1', ended: false };
    await ab.recordStripeItems(db(), { ...base, items: nl('si_1'), at: 500 });
    await ab.recordStripeItems(db(), { ...base, items: [], at: 600 });
    expect(rows()).toEqual([{ addon: 'newsletters', state: 'held', item_id: '' }]);
    expect(await ab.recordStripeItems(db(), { ...base, items: nl('si_1'), at: 600 })).toBe(false);
    expect(rows()).toEqual([{ addon: 'newsletters', state: 'held', item_id: '' }]);
    await ab.recordStripeItems(db(), { ...base, items: nl('si_2'), at: 601 });
    expect(rows()).toEqual([{ addon: 'newsletters', state: 'billed', item_id: 'si_2' }]);
    // A stale event that still shows a removed item, from the second of the last look, can't mark it billed again.
    sqlite.exec('DELETE FROM billing_addons');
    expect(await ab.recordStripeItems(db(), { ...base, items: nl('si_2'), at: 601 })).toBe(false);
    expect(rows()).toEqual([]);
  });

  it('untick, then a same-second stale event still showing the item, then re-tick: no false hold, it bills again', async () => {
    const s = memoryStripe();
    s.subs.set('sub_1', { status: 'active', items: [s.hosting('si_h')] });
    ledger('customer', 'active');
    await tick({ newsletters: true });
    await ab.syncAddonItems(db(), s.o, KEY, { now: () => 2_000_000 });
    const first = rows()[0].item_id;
    await tick({ newsletters: false });
    await ab.syncAddonItems(db(), s.o, KEY, { now: () => 2_000_000 });
    expect(rows()).toEqual([]);
    // The add's own event, from that same second, arrives late: it still lists the item.
    expect(await ab.recordStripeItems(db(), { key: KEY, subscriptionId: 'sub_1', items: nl(first), ended: false, at: 2_000 })).toBe(false);
    expect(rows()).toEqual([]);
    await tick({ newsletters: true });
    await ab.syncAddonItems(db(), s.o, KEY, { now: () => 2_000_000 });
    expect(items(s)).toEqual(['prod_hosting', 'publish_addon_newsletters']);
    expect(rows()[0].state).toBe('billed');
  });

  it('a new subscription starts with no rows: an old one’s billed row can’t hold the new one’s add-on', async () => {
    const s = memoryStripe();
    s.subs.set('sub_1', { status: 'active', items: [s.hosting('si_h')] });
    ledger('customer', 'active');
    await tick({ newsletters: true });
    await ab.syncAddonItems(db(), s.o, KEY);
    expect(rows()[0].state).toBe('billed');
    // A second Checkout: the ledger moves to sub_2, which has only the hosting.
    s.subs.set('sub_2', { status: 'active', items: [s.hosting('si_h2')] });
    ledger('customer', 'active', 'sub_2');
    await ab.syncAddonItems(db(), s.o, KEY);
    expect(items(s, 'sub_2')).toEqual(['prod_hosting', 'publish_addon_newsletters']);
    expect(rows()[0].state).toBe('billed');
    // The webhook side too: a first event for another subscription clears the old rows, then writes its own (kept).
    await ab.recordStripeItems(db(), { key: KEY, subscriptionId: 'sub_3', items: [], ended: false, at: 1 });
    expect(rows()).toEqual([]);
    await ab.recordStripeItems(db(), { key: KEY, subscriptionId: 'sub_3', items: nl('si_s3'), ended: false, at: 2 });
    sqlite.prepare("INSERT INTO billing_addons (site_key, addon, state, item_id, updated_at) VALUES (?, 'seo', 'billed', 'si_old', 'x')").run(KEY);
    await ab.recordStripeItems(db(), { key: KEY, subscriptionId: 'sub_4', items: nl('si_s4'), ended: false, at: 1 });
    expect(rows()).toEqual([{ addon: 'newsletters', state: 'billed', item_id: 'si_s4' }]);
  });

  it('two syncs: one that finished while the other was reading is never added to twice (the claim refuses a billed row)', async () => {
    const s = memoryStripe();
    s.subs.set('sub_1', { status: 'active', items: [s.hosting('si_h')] });
    ledger('customer', 'active');
    await tick({ newsletters: true });
    // Sync B reads (no row, no item); before it acts, sync A runs to the end.
    s.hooks.onGet = async () => {
      await ab.syncAddonItems(db(), s.o, KEY);
    };
    await ab.syncAddonItems(db(), s.o, KEY);
    expect(items(s)).toEqual(['prod_hosting', 'publish_addon_newsletters']);
    expect(s.calls.filter((c) => c.path === '/subscription_items' && c.method === 'POST')).toHaveLength(1);
  });

  it('overdue, paused, pay, customer again: the add-on is never touched, so the client pays exactly one period (no proration at all)', async () => {
    const s = memoryStripe();
    s.subs.set('sub_1', { status: 'active', items: [s.hosting('si_h', 'year')] });
    ledger('customer', 'active');
    await tick({ newsletters: true });
    await ab.syncAddonItems(db(), s.o, KEY);
    const item = rows()[0].item_id;
    s.money.prorations = 0;
    s.calls.length = 0;
    // The renewal invoice (with the add-on on it) fails; the grace runs out; the lapse clock pauses, then takes down.
    s.subs.get('sub_1')!.status = 'past_due';
    for (const status of ['customer', 'paused', 'taken_down']) {
      ledger(status, 'past_due');
      await ab.syncAllAddonItems(db(), s.o);
    }
    // The client pays that invoice: a customer again; the daily pass and any sync find it as it was.
    s.subs.get('sub_1')!.status = 'active';
    ledger('customer', 'active');
    await ab.syncAllAddonItems(db(), s.o);
    expect(items(s)).toEqual(['prod_hosting', 'publish_addon_newsletters']);
    expect(rows()).toEqual([{ addon: 'newsletters', state: 'billed', item_id: item }]);
    expect(s.calls.filter((c) => c.method !== 'GET')).toEqual([]);
    expect(s.money.prorations).toBe(0);
  });

  it('a switch to yearly is followed at today’s yearly price, prorated; a duplicate is dropped, prorated', async () => {
    const s = memoryStripe();
    s.subs.set('sub_1', { status: 'active', items: [s.hosting('si_h'), s.addon('si_a', 'newsletters'), s.addon('si_b', 'newsletters')] });
    ledger('customer', 'active');
    await tick({ newsletters: true });
    await ab.syncAddonItems(db(), s.o, KEY);
    expect(s.calls.filter((c) => c.method === 'DELETE').map((c) => [c.path, c.form.proration_behavior])).toEqual([['/subscription_items/si_b', 'create_prorations']]);
    s.subs.get('sub_1')!.items[0].price.recurring.interval = 'year';
    s.calls.length = 0;
    expect(await ab.syncAddonItems(db(), s.o, KEY)).toMatchObject({ replaced: ['newsletters'] });
    const add = s.calls.find((c) => c.method === 'POST' && c.path === '/subscription_items')!;
    expect([add.form['price_data[unit_amount]'], add.form['price_data[recurring][interval]'], add.form.proration_behavior]).toEqual(['3000', 'year', 'create_prorations']);
    expect(s.calls.find((c) => c.method === 'DELETE')!.form.proration_behavior).toBe('create_prorations');
  });

  it('a half-finished “Apply new prices” (old and today’s items both on) is never undone by the daily pass: today’s is kept', async () => {
    const s = memoryStripe();
    s.subs.set('sub_1', { status: 'active', items: [s.hosting('si_h'), s.addon('si_old', 'seo', 'month', 400), s.addon('si_new', 'seo')] });
    ledger('customer', 'active');
    await tick({ seo: true });
    await ab.syncAllAddonItems(db(), s.o);
    expect(s.subs.get('sub_1')!.items.map((i) => i.id)).toEqual(['si_h', 'si_new']);
    expect(rows()).toEqual([{ addon: 'seo', state: 'billed', item_id: 'si_new' }]);
  });

  it('“Bill it again” after a hold bills today’s price, whatever the removed item cost', async () => {
    const s = memoryStripe();
    s.subs.set('sub_1', { status: 'active', items: [s.hosting('si_h'), s.addon('si_old', 'seo', 'month', 400)] });
    s.products.set('publish_addon_seo', { active: true });
    ledger('customer', 'active');
    await tick({ seo: true });
    await ab.syncAddonItems(db(), s.o, KEY);
    s.subs.get('sub_1')!.items.pop();
    await ab.syncAddonItems(db(), s.o, KEY);
    expect(rows()).toEqual([{ addon: 'seo', state: 'held', item_id: '' }]);
    await ab.clearHolds(db(), KEY);
    await ab.syncAddonItems(db(), s.o, KEY);
    expect(s.subs.get('sub_1')!.items.map((i) => i.price.unit_amount)).toEqual([3900, 500]);
  });
});

describe('the follow-up (review #114, round 4)', () => {
  const nl = (id: string) => stripe.subItems([{ id, price: { product: 'publish_addon_newsletters', unit_amount: 300, recurring: { interval: 'month' } } }]);

  it('LOW: a sync that borrowed a try and got Stripe’s 409 (still in flight) never drops it, so a third sync can’t make a second item', async () => {
    const s = memoryStripe();
    s.subs.set('sub_1', { status: 'active', items: [s.hosting('si_h')] });
    ledger('customer', 'active');
    await tick({ newsletters: true });
    // While sync A's add is in flight at Stripe: sync B borrows A's try and gets 409; then sync C runs too.
    let b: unknown = null;
    let c: unknown = null;
    s.hooks.onPost = async () => {
      b = await ab.syncAddonItems(db(), s.o, KEY).catch((e) => e);
      c = await ab.syncAddonItems(db(), s.o, KEY).catch((e) => e);
    };
    await ab.syncAddonItems(db(), s.o, KEY);
    expect(b).toBeInstanceOf(stripe.StripeError);
    expect((b as InstanceType<typeof stripe.StripeError>).status).toBe(409);
    expect(c).toBeInstanceOf(stripe.StripeError);
    expect(items(s)).toEqual(['prod_hosting', 'publish_addon_newsletters']);
    expect(s.calls.filter((x) => x.method === 'POST' && x.path === '/subscription_items').map((x) => x.idem).every((k, _, all) => k === all[0])).toBe(true);
    expect(rows()).toEqual([{ addon: 'newsletters', state: 'billed', item_id: 'si_1' }]);
  });

  it('LOW: a borrowed try that fails (not 409) is left to its owner; the owner’s own failure drops it', async () => {
    const s = memoryStripe();
    s.subs.set('sub_1', { status: 'active', items: [s.hosting('si_h')] });
    ledger('customer', 'active');
    await tick({ newsletters: true });
    sqlite.prepare("INSERT INTO billing_addons (site_key, addon, state, item_id, attempt, updated_at) VALUES (?, 'newsletters', 'adding', '', 'other-sync', ?)").run(KEY, new Date().toISOString());
    s.fail.path = /subscription_items/;
    // The refusal first: Stripe replays the first answer under a key, so a later status would never be seen.
    for (const status of [400, 500]) {
      s.fail.status = status;
      await expect(ab.syncAddonItems(db(), s.o, KEY), String(status)).rejects.toBeInstanceOf(stripe.StripeError);
      expect(q(`SELECT attempt FROM billing_addons`), String(status)).toEqual([{ attempt: 'other-sync' }]);
    }
    sqlite.exec('DELETE FROM billing_addons');
    s.fail.status = 402;
    await expect(ab.syncAddonItems(db(), s.o, KEY)).rejects.toBeInstanceOf(stripe.StripeError);
    expect(q(`SELECT attempt FROM billing_addons`)).toEqual([{ attempt: '' }]);
  });

  it('LOW: even this sync’s own try is kept on a 409 (its request retried on the way, still running at Stripe)', async () => {
    const s = memoryStripe();
    s.subs.set('sub_1', { status: 'active', items: [s.hosting('si_h')] });
    ledger('customer', 'active');
    await tick({ newsletters: true });
    s.fail.path = /subscription_items/;
    s.fail.status = 409;
    s.fail.code = 'idempotency_key_in_use';
    await expect(ab.syncAddonItems(db(), s.o, KEY)).rejects.toMatchObject({ status: 409 });
    const [row] = q<{ state: string; attempt: string }>(`SELECT state, attempt FROM billing_addons`);
    expect(row.state).toBe('adding');
    expect(row.attempt).not.toBe('');
  });

  it('“Apply new prices” notes every site first, so one Stripe refuses mid-move is finished by the daily pass', async () => {
    const s = memoryStripe();
    s.subs.set('sub_1', { status: 'active', items: [s.hosting('si_h'), s.addon('si_old', 'seo', 'month', 400)] });
    s.products.set('publish_addon_seo', { active: true });
    ledger('customer', 'active');
    await tick({ seo: true });
    s.fail.path = /subscription_items/;
    s.fail.status = 400;
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await ab.applyNewPrices(db(), s.o)).toEqual({ synced: 0, failed: 1, waiting: 0 });
    err.mockRestore();
    expect(q(`SELECT site_key FROM addon_price_moves`)).toEqual([{ site_key: KEY }]);
    delete s.fail.path;
    await ab.syncAllAddonItems(db(), s.o);
    expect(s.subs.get('sub_1')!.items.map((i) => i.price.unit_amount)).toEqual([3900, 500]);
    expect(q(`SELECT site_key FROM addon_price_moves`)).toEqual([]);
  });

  it('review #122 MED: a waiting price move lands only at the prices the owner applied; a newer change under notice leaves the site where it is', async () => {
    const s = memoryStripe();
    s.subs.set('sub_1', { status: 'past_due', items: [s.hosting('si_h'), s.addon('si_s', 'seo', 'month', 400)] });
    s.products.set('publish_addon_seo', { active: true });
    ledger('paused', 'past_due');
    await tick({ seo: true });
    const real = plans.ADD_ONS.seo.monthly;
    try {
      // The owner applies $5 while the site is overdue: the move waits, at the $5 table.
      expect(await ab.applyNewPrices(db(), s.o)).toMatchObject({ waiting: 1 });
      expect(q<{ prices: string }>(`SELECT prices FROM addon_price_moves`)[0].prices).toBe(ab.priceTable());
      // Then $9 is deployed (its notice still running, not applied). The client pays.
      (plans.ADD_ONS.seo as { monthly: number }).monthly = 9;
      s.subs.get('sub_1')!.status = 'active';
      ledger('customer', 'active');
      await ab.syncAllAddonItems(db(), s.o);
      expect(s.subs.get('sub_1')!.items.map((i) => i.price.unit_amount)).toEqual([3900, 400]);
      expect(q(`SELECT site_key FROM addon_price_moves`)).toEqual([]);
      // Applied at $9 now (the notice over): it moves.
      await ab.applyNewPrices(db(), s.o);
      expect(s.subs.get('sub_1')!.items.map((i) => i.price.unit_amount)).toEqual([3900, 900]);
      // Overdue again: applied at $9, then $7 is deployed and applied too before the client pays: the note is $7's.
      s.subs.get('sub_1')!.items[1].price.unit_amount = 400;
      s.subs.get('sub_1')!.status = 'past_due';
      ledger('paused', 'past_due');
      await ab.applyNewPrices(db(), s.o);
      (plans.ADD_ONS.seo as { monthly: number }).monthly = 7;
      await ab.applyNewPrices(db(), s.o);
      expect(q<{ prices: string }>(`SELECT prices FROM addon_price_moves`)[0].prices).toBe(ab.priceTable());
      s.subs.get('sub_1')!.status = 'active';
      ledger('customer', 'active');
      await ab.syncAllAddonItems(db(), s.o);
      expect(s.subs.get('sub_1')!.items.map((i) => i.price.unit_amount)).toEqual([3900, 700]);
    } finally {
      (plans.ADD_ONS.seo as { monthly: number }).monthly = real;
    }
  });

  it('review #122 re-check MED: a waiting move survives another add-on’s price change and a new add-on; only its own changed price stops it', async () => {
    const s = memoryStripe();
    s.subs.set('sub_1', { status: 'past_due', items: [s.hosting('si_h'), s.addon('si_s', 'seo', 'month', 400), s.addon('si_n', 'newsletters', 'month', 200)] });
    s.products.set('publish_addon_seo', { active: true }).set('publish_addon_newsletters', { active: true });
    ledger('paused', 'past_due');
    await tick({ seo: true, newsletters: true });
    const realMail = plans.ADD_ONS.mail.monthly;
    const realNews = plans.ADD_ONS.newsletters.monthly;
    try {
      // Applied while overdue: seo to $5, newsletters to $3.
      await ab.applyNewPrices(db(), s.o);
      // Then the mail server's price changes (not applied), and newsletters' too (not applied).
      (plans.ADD_ONS.mail as { monthly: number }).monthly = 12;
      (plans.ADD_ONS.newsletters as { monthly: number }).monthly = 4;
      // A note written before some add-on existed (no entry for it) still works for the others.
      const note = JSON.parse(q<{ prices: string }>(`SELECT prices FROM addon_price_moves`)[0].prices) as Record<string, unknown>;
      delete note.hashtag;
      sqlite.prepare('UPDATE addon_price_moves SET prices = ?').run(JSON.stringify(Object.fromEntries(Object.entries(note).reverse())));
      // The client pays: seo moves to $5; newsletters (its price changed since) stays at $2; the note is done.
      s.subs.get('sub_1')!.status = 'active';
      ledger('customer', 'active');
      await ab.syncAllAddonItems(db(), s.o);
      const prices = Object.fromEntries(s.subs.get('sub_1')!.items.map((i) => [i.price.product, i.price.unit_amount]));
      expect(prices).toEqual({ prod_hosting: 3900, publish_addon_seo: 500, publish_addon_newsletters: 200 });
      expect(q(`SELECT site_key FROM addon_price_moves`)).toEqual([]);
    } finally {
      (plans.ADD_ONS.mail as { monthly: number }).monthly = realMail;
      (plans.ADD_ONS.newsletters as { monthly: number }).monthly = realNews;
    }
  });

  it('review #122 re-check: a move planned but not made (another writer changed the row) stays noted; a stale one is dropped', async () => {
    const s = memoryStripe();
    // seo is at an old price (its note entry is today's); newsletters is on the wrong interval (its entry is stale).
    s.subs.set('sub_1', { status: 'active', items: [s.hosting('si_h'), s.addon('si_s', 'seo', 'month', 400), s.addon('si_n', 'newsletters', 'year', 3000)] });
    s.products.set('publish_addon_seo', { active: true }).set('publish_addon_newsletters', { active: true });
    ledger('customer', 'active');
    await tick({ seo: true, newsletters: true });
    sqlite.prepare("INSERT INTO billing_addons (site_key, addon, state, item_id, updated_at) VALUES (?, 'seo', 'billed', 'si_s', 'x'), (?, 'newsletters', 'billed', 'si_n', 'x')").run(KEY, KEY);
    const note = JSON.parse(ab.priceTable()) as Record<string, number[]>;
    note.newsletters = [200, 2000];
    sqlite.prepare('INSERT INTO addon_price_moves (site_key, prices, requested_at) VALUES (?, ?, ?)').run(KEY, JSON.stringify(note), 'x');
    // Right after the sync's read, another writer changes both rows: neither replace can claim its row.
    s.hooks.onGet = async () => {
      sqlite.exec("UPDATE billing_addons SET item_id = 'si_other'");
    };
    expect(await ab.syncAddonItems(db(), s.o, KEY)).toMatchObject({ replaced: [] });
    expect(s.calls.filter((c) => c.method === 'POST' && c.path === '/subscription_items')).toEqual([]);
    const left = JSON.parse(q<{ prices: string }>(`SELECT prices FROM addon_price_moves`)[0].prices) as Record<string, number[]>;
    expect(left).toEqual({ seo: [500, 5000] });
  });

  it('review #122 final: a sync that read an old note never wipes the fresh one Apply wrote meanwhile; the fresh one applies', async () => {
    const s = memoryStripe();
    s.subs.set('sub_1', { status: 'active', items: [s.hosting('si_h'), s.addon('si_s', 'seo', 'month', 400)] });
    s.products.set('publish_addon_seo', { active: true });
    ledger('customer', 'active');
    await tick({ seo: true });
    // A leftover note (seo at a price that's no longer today's): this sync reads it and will drop it.
    const leftover = JSON.stringify({ seo: [450, 4500] });
    sqlite.prepare('INSERT INTO addon_price_moves (site_key, prices, requested_at) VALUES (?, ?, ?)').run(KEY, leftover, 'x');
    // While it's reading Stripe, "Apply new prices" writes a fresh note.
    s.hooks.onGet = async () => {
      sqlite.prepare('UPDATE addon_price_moves SET prices = ? WHERE site_key = ?').run(ab.priceTable(), KEY);
    };
    await ab.syncAddonItems(db(), s.o, KEY);
    expect(s.subs.get('sub_1')!.items.map((i) => i.price.unit_amount)).toEqual([3900, 400]);
    expect(q<{ prices: string }>(`SELECT prices FROM addon_price_moves`)).toEqual([{ prices: ab.priceTable() }]);
    // The next sync applies the fresh one, and only then is it gone.
    await ab.syncAddonItems(db(), s.o, KEY);
    expect(s.subs.get('sub_1')!.items.map((i) => i.price.unit_amount)).toEqual([3900, 500]);
    expect(q(`SELECT site_key FROM addon_price_moves`)).toEqual([]);
  });

  it('review #122 final: a note another sync finished is never brought back; an unreadable note is dropped', async () => {
    const s = memoryStripe();
    s.subs.set('sub_1', { status: 'active', items: [s.hosting('si_h'), s.addon('si_s', 'seo', 'month', 400)] });
    s.products.set('publish_addon_seo', { active: true });
    ledger('customer', 'active');
    await tick({ seo: true });
    sqlite.prepare("INSERT INTO billing_addons (site_key, addon, state, item_id, updated_at) VALUES (?, 'seo', 'billed', 'si_s', 'x')").run(KEY);
    sqlite.prepare('INSERT INTO addon_price_moves (site_key, prices, requested_at) VALUES (?, ?, ?)').run(KEY, ab.priceTable(), 'x');
    // This sync's replace is refused (another writer changes the row) so it would keep the note; meanwhile another sync
    // finishes the move and deletes it.
    s.hooks.onGet = async () => {
      sqlite.exec("UPDATE billing_addons SET item_id = 'si_other'");
      sqlite.exec('DELETE FROM addon_price_moves');
    };
    await ab.syncAddonItems(db(), s.o, KEY);
    expect(q(`SELECT site_key FROM addon_price_moves`)).toEqual([]);
    // A note that can't be read: dropped, nothing moved.
    sqlite.exec("UPDATE billing_addons SET item_id = 'si_s'");
    sqlite.prepare('INSERT INTO addon_price_moves (site_key, prices, requested_at) VALUES (?, ?, ?)').run(KEY, 'not json', 'x');
    await ab.syncAddonItems(db(), s.o, KEY);
    expect(s.subs.get('sub_1')!.items.map((i) => i.price.unit_amount)).toEqual([3900, 400]);
    expect(q(`SELECT site_key FROM addon_price_moves`)).toEqual([]);
  });

  it('review #122 re-check: a note whose yearly price changed since (month the same) doesn’t move the add-on', async () => {
    const s = memoryStripe();
    s.subs.set('sub_1', { status: 'active', items: [s.hosting('si_h'), s.addon('si_s', 'seo', 'month', 400)] });
    s.products.set('publish_addon_seo', { active: true });
    ledger('customer', 'active');
    await tick({ seo: true });
    const note = JSON.parse(ab.priceTable()) as Record<string, number[]>;
    note.seo = [500, 4000];
    sqlite.prepare('INSERT INTO addon_price_moves (site_key, prices, requested_at) VALUES (?, ?, ?)').run(KEY, JSON.stringify(note), 'x');
    await ab.syncAddonItems(db(), s.o, KEY);
    expect(s.subs.get('sub_1')!.items.map((i) => i.price.unit_amount)).toEqual([3900, 400]);
    expect(q(`SELECT site_key FROM addon_price_moves`)).toEqual([]);
  });

  it('review #122 re-check LOW-MED: two Apply syncs at once make one new item (a replace never takes over a live add)', async () => {
    const s = memoryStripe();
    s.subs.set('sub_1', { status: 'active', items: [s.hosting('si_h'), s.addon('si_old', 'seo', 'month', 400)] });
    s.products.set('publish_addon_seo', { active: true });
    ledger('customer', 'active');
    await tick({ seo: true });
    await ab.syncAddonItems(db(), s.o, KEY);
    // While the first Apply's new item is in flight at Stripe, a second Apply runs.
    let second: unknown = null;
    s.hooks.onPost = async () => {
      second = await ab.syncAddonItems(db(), s.o, KEY, { applyPrices: true }).catch((e) => e);
    };
    await ab.syncAddonItems(db(), s.o, KEY, { applyPrices: true });
    expect(second).toBeInstanceOf(stripe.StripeError);
    expect((second as InstanceType<typeof stripe.StripeError>).status).toBe(409);
    expect(s.subs.get('sub_1')!.items.map((i) => [i.price.product, i.price.unit_amount])).toEqual([['prod_hosting', 3900], ['publish_addon_seo', 500]]);
  });

  it('review #122 LOW: a lost answer or a 5xx keeps the creator’s try (it may have made the item); it ages out after ten minutes', async () => {
    const s = memoryStripe();
    s.subs.set('sub_1', { status: 'active', items: [s.hosting('si_h')] });
    ledger('customer', 'active');
    await tick({ newsletters: true });
    // The answer is lost on the way back: Stripe made the item.
    const real = s.o.fetchImpl!;
    let lose = true;
    s.o.fetchImpl = (async (u: RequestInfo | URL, i?: RequestInit) => {
      const r = await real(u, i);
      if (lose && String(u).endsWith('/subscription_items') && i?.method === 'POST') {
        lose = false;
        throw new TypeError('network connection lost');
      }
      return r;
    }) as typeof fetch;
    await expect(ab.syncAddonItems(db(), s.o, KEY)).rejects.toBeInstanceOf(TypeError);
    const [kept] = q<{ attempt: string }>(`SELECT attempt FROM billing_addons`);
    expect(kept.attempt).not.toBe('');
    // Another sync now sees the item and notes it: one item, never a second.
    await ab.syncAddonItems(db(), s.o, KEY);
    expect(items(s)).toEqual(['prod_hosting', 'publish_addon_newsletters']);
    expect(rows()).toEqual([{ addon: 'newsletters', state: 'billed', item_id: 'si_1' }]);
    // A 5xx (Stripe would replay it under the same name): kept; a retry within ten minutes replays it; after, a new name.
    await tick({ newsletters: false });
    await ab.syncAddonItems(db(), s.o, KEY);
    await tick({ newsletters: true });
    s.fail.path = /subscription_items/;
    s.fail.status = 503;
    await expect(ab.syncAddonItems(db(), s.o, KEY)).rejects.toMatchObject({ status: 503 });
    const name = q<{ attempt: string }>(`SELECT attempt FROM billing_addons`)[0].attempt;
    expect(name).not.toBe('');
    delete s.fail.path;
    await expect(ab.syncAddonItems(db(), s.o, KEY)).rejects.toMatchObject({ status: 503 });
    sqlite.prepare('UPDATE billing_addons SET updated_at = ?').run(new Date(Date.now() - 11 * 60_000).toISOString());
    await ab.syncAddonItems(db(), s.o, KEY);
    expect(items(s)).toEqual(['prod_hosting', 'publish_addon_newsletters']);
  });

  it('review #122 LOW: a Date header more than a day off the Worker’s clock is not trusted (it would freeze the clock)', async () => {
    const s = memoryStripe();
    // Far in the past, on a subscription with no look yet: the Worker's time is written, not Stripe's.
    s.subs.set('sub_0', { status: 'active', items: [s.hosting('si_h0')] });
    ledger('customer', 'active', 'sub_0');
    s.clock.now = 5_000_000 - 86_401_000;
    await ab.syncAddonItems(db(), s.o, KEY, { now: () => 5_000_000 });
    expect(q(`SELECT items_event_at FROM billing_subscriptions`)).toEqual([{ items_event_at: 5_000 }]);
    sqlite.exec('DELETE FROM billing_subscriptions');
    s.subs.set('sub_1', { status: 'active', items: [s.hosting('si_h')] });
    ledger('customer', 'active');
    s.clock.now = 10_000_000_000;
    await ab.syncAddonItems(db(), s.o, KEY, { now: () => 1_000_000 });
    expect(q(`SELECT items_event_at FROM billing_subscriptions`)).toEqual([{ items_event_at: 1_000 }]);
    s.clock.now = 1_000_000 + 86_400_000;
    await ab.syncAddonItems(db(), s.o, KEY, { now: () => 1_000_000 });
    expect(q(`SELECT items_event_at FROM billing_subscriptions`)).toEqual([{ items_event_at: 1_000 + 86_400 }]);
    s.clock.now = 1_000_000 - 86_401_000;
    await ab.syncAddonItems(db(), s.o, KEY, { now: () => 2_000_000 });
    expect(q(`SELECT items_event_at FROM billing_subscriptions`)).toEqual([{ items_event_at: 1_000 + 86_400 }]);
  });

  it('owner: a free trial restarted on an overdue site isn’t overdue: its add-ons come off, prorated', async () => {
    const s = memoryStripe();
    s.subs.set('sub_1', { status: 'past_due', items: [s.hosting('si_h'), s.addon('si_n', 'newsletters')] });
    ledger('trial', 'past_due');
    await tick({ newsletters: true });
    expect(await ab.syncAddonItems(db(), s.o, KEY)).toMatchObject({ overdue: false, removed: ['newsletters'] });
    expect(s.calls.find((c) => c.method === 'DELETE')!.form.proration_behavior).toBe('create_prorations');
    expect(ab.lapsedSite({ status: 'trial', billing: 'past_due' })).toBe(false);
    expect(ab.lapsedSite({ status: 'preview', billing: 'past_due' })).toBe(false);
  });

  it('owner: a re-tick after an untick bills today’s price, whatever the removed item cost', async () => {
    const s = memoryStripe();
    s.subs.set('sub_1', { status: 'active', items: [s.hosting('si_h'), s.addon('si_old', 'seo', 'month', 400)] });
    s.products.set('publish_addon_seo', { active: true });
    ledger('customer', 'active');
    await tick({ seo: true });
    await ab.syncAddonItems(db(), s.o, KEY);
    await tick({ seo: false });
    await ab.syncAddonItems(db(), s.o, KEY);
    await tick({ seo: true });
    await ab.syncAddonItems(db(), s.o, KEY);
    expect(s.subs.get('sub_1')!.items.map((i) => i.price.unit_amount)).toEqual([3900, 500]);
  });

  it('a new-prices move waits while overdue and lands on the first sync after payment (the daily pass too); a cut-short one finishes there', async () => {
    const s = memoryStripe();
    s.subs.set('sub_1', { status: 'past_due', items: [s.hosting('si_h'), s.addon('si_old', 'seo', 'month', 400)] });
    s.products.set('publish_addon_seo', { active: true });
    ledger('paused', 'past_due');
    await tick({ seo: true });
    expect(await ab.syncAddonItems(db(), s.o, KEY, { applyPrices: true })).toMatchObject({ overdue: true, replaced: [] });
    expect(q(`SELECT site_key FROM addon_price_moves`)).toEqual([{ site_key: KEY }]);
    s.subs.get('sub_1')!.status = 'active';
    ledger('customer', 'active');
    expect(await ab.syncAllAddonItems(db(), s.o)).toEqual({ synced: 1, failed: 0, waiting: 0 });
    expect(s.subs.get('sub_1')!.items.map((i) => i.price.unit_amount)).toEqual([3900, 500]);
    expect(q(`SELECT site_key FROM addon_price_moves`)).toEqual([]);
    // Stripe said no part-way: the note stays, and the next pass finishes the move.
    s.subs.get('sub_1')!.items[1].price.unit_amount = 400;
    sqlite.prepare("INSERT INTO addon_price_moves (site_key, prices, requested_at) VALUES (?, ?, 'x')").run(KEY, ab.priceTable());
    s.fail.path = /subscription_items/;
    s.fail.status = 400;
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await ab.syncAllAddonItems(db(), s.o)).toMatchObject({ failed: 1 });
    err.mockRestore();
    expect(q(`SELECT site_key FROM addon_price_moves`)).toEqual([{ site_key: KEY }]);
    delete s.fail.path;
    await ab.syncAllAddonItems(db(), s.o);
    expect(s.subs.get('sub_1')!.items.at(-1)!.price.unit_amount).toBe(500);
    expect(q(`SELECT site_key FROM addon_price_moves`)).toEqual([]);
    // No subscription any more: nothing to move, the note goes.
    sqlite.prepare("INSERT INTO addon_price_moves (site_key, prices, requested_at) VALUES (?, ?, 'x')").run(KEY, ab.priceTable());
    ledger('customer', '', '');
    await ab.syncAddonItems(db(), s.o, KEY);
    expect(q(`SELECT site_key FROM addon_price_moves`)).toEqual([]);
  });

  it('INFO: the look’s time is Stripe’s (its Date header), so a slow Worker clock can’t let an older event through', async () => {
    const s = memoryStripe();
    s.subs.set('sub_1', { status: 'active', items: [s.hosting('si_h'), s.addon('si_n', 'newsletters')] });
    ledger('customer', 'active');
    await tick({ newsletters: true });
    s.clock.now = 5_000_000;
    await ab.syncAddonItems(db(), s.o, KEY, { now: () => 1_000_000 });
    expect(q(`SELECT items_event_at FROM billing_subscriptions`)).toEqual([{ items_event_at: 5_000 }]);
    expect(await ab.recordStripeItems(db(), { key: KEY, subscriptionId: 'sub_1', items: [], ended: false, at: 3_000 })).toBe(false);
    expect(rows()).toEqual([{ addon: 'newsletters', state: 'billed', item_id: 'si_n' }]);
    // Without the header: the Worker's.
    s.clock.now = null;
    await ab.syncAddonItems(db(), s.o, KEY, { now: () => 9_000_000 });
    expect(q(`SELECT items_event_at FROM billing_subscriptions`)).toEqual([{ items_event_at: 9_000 }]);
  });

  it('INFO: a cancellation clears the rows whatever the clock says (applied before the older-event skip)', async () => {
    await ab.recordStripeItems(db(), { key: KEY, subscriptionId: 'sub_1', items: nl('si_1'), ended: false, at: 500 });
    expect(await ab.recordStripeItems(db(), { key: KEY, subscriptionId: 'sub_1', items: [], ended: true, at: 400 })).toBe(true);
    expect(rows()).toEqual([]);
    expect(q(`SELECT items_event_at FROM billing_subscriptions`)).toEqual([{ items_event_at: 500 }]);
  });
});

describe('the board’s routes', () => {
  let cookie = '';
  let s: ReturnType<typeof memoryStripe>;
  const post = (route: { POST: (r: Request) => Promise<Response> }, p: string, body: Record<string, string>) =>
    route.POST(new Request(`${BOARD}${p}`, { method: 'POST', headers: { origin: BOARD, 'content-type': 'application/x-www-form-urlencoded', cookie }, body: new URLSearchParams(body) }));
  beforeEach(async () => {
    setSiteKey('showcase');
    vi.stubEnv('PUBLISH_OWNER_SESSION_SECRET', SESSION);
    vi.stubEnv('PUBLISH_STRIPE_SECRET_KEY', SK);
    cookie = (await owner.ownerSessionCookie({ email: 'owner@example.com', name: 'Owner' }, SESSION)).split(';')[0];
    s = memoryStripe();
    vi.stubGlobal('fetch', s.fetchImpl);
    s.subs.set('sub_1', { status: 'active', items: [s.hosting('si_h')] });
  });

  it('ticking on the Marketing tab bills it; unticking removes it; a Stripe failure saves the tick and says so', async () => {
    ledger('customer', 'active');
    const res = await post(marketingRoute, '/api/publish/owner/marketing', { action: 'addons', site: KEY, newsletters: 'on' });
    expect(res.headers.get('location')).toContain('did=addons');
    expect(items(s)).toEqual(['prod_hosting', 'publish_addon_newsletters']);
    await post(marketingRoute, '/api/publish/owner/marketing', { action: 'addons', site: KEY });
    expect(items(s)).toEqual(['prod_hosting']);
    s.fail.path = /subscription_items/;
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failed = await post(marketingRoute, '/api/publish/owner/marketing', { action: 'addons', site: KEY, seo: 'on' });
    err.mockRestore();
    expect(failed.headers.get('location')).toContain('error=billing');
    expect((await mk.clientOf(db(), KEY)).seo).toBe(true);
  });

  it('“Bill it again” forgets the hold and bills; with no Stripe key it says billing is off', async () => {
    ledger('customer', 'active');
    await mk.saveClient(db(), KEY, { newsletters: true });
    sqlite.prepare("INSERT INTO billing_addons (site_key, addon, state, item_id, updated_at) VALUES (?, 'newsletters', 'held', '', 'x')").run(KEY);
    expect((await post(marketingRoute, '/api/publish/owner/marketing', { action: 'bill', site: KEY })).headers.get('location')).toContain('did=bill');
    expect(items(s)).toEqual(['prod_hosting', 'publish_addon_newsletters']);
    vi.stubEnv('PUBLISH_STRIPE_SECRET_KEY', '');
    expect((await post(marketingRoute, '/api/publish/owner/marketing', { action: 'bill', site: KEY })).headers.get('location')).toContain('error=billing_off');
    cookie = '';
    expect((await post(marketingRoute, '/api/publish/owner/marketing', { action: 'bill', site: KEY })).headers.get('location')).toContain('error=signed_out');
  });

  it('Pause, Take down and Customer follow through to the subscription; other actions don’t touch Stripe', async () => {
    ledger('customer', 'active');
    await mk.saveClient(db(), KEY, { newsletters: true });
    await post(trialRoute, '/api/publish/owner/trial', { action: 'customer', site: KEY });
    expect(items(s)).toEqual(['prod_hosting', 'publish_addon_newsletters']);
    await post(trialRoute, '/api/publish/owner/trial', { action: 'pause', site: KEY });
    expect(items(s)).toEqual(['prod_hosting']);
    await post(trialRoute, '/api/publish/owner/trial', { action: 'customer', site: KEY });
    await post(trialRoute, '/api/publish/owner/trial', { action: 'takedown', site: KEY });
    expect(items(s)).toEqual(['prod_hosting']);
    s.calls.length = 0;
    await post(trialRoute, '/api/publish/owner/trial', { action: 'track', site: KEY });
    expect(s.calls).toEqual([]);
    s.fail.path = /subscriptions/;
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await post(trialRoute, '/api/publish/owner/trial', { action: 'customer', site: KEY });
    err.mockRestore();
    expect(res.headers.get('location')).toContain('error=billing_addons');
    expect(q<{ status: string }>(`SELECT status FROM hosted_sites WHERE site_key = '${KEY}'`)).toEqual([{ status: 'customer' }]);
  });

  it('owner’s answer 5: “Apply new prices” moves every subscriber only with the box ticked; the board names how many', async () => {
    s.subs.set('sub_2', { status: 'active', items: [s.hosting('si_h2'), s.addon('si_old2', 'seo', 'month', 400)] });
    s.subs.get('sub_1')!.items.push(s.addon('si_old1', 'newsletters', 'month', 200));
    s.products.set('publish_addon_seo', { active: true }).set('publish_addon_newsletters', { active: true });
    ledger('customer', 'active', 'sub_1', 'shop', KEY);
    ledger('customer', 'active', 'sub_2', 'site', KEY2);
    await tick({ newsletters: true }, KEY);
    await tick({ seo: true }, KEY2);
    expect(await ab.syncAllAddonItems(db(), s.o)).toEqual({ synced: 2, failed: 0, waiting: 0 });
    expect(await ab.billedSiteCount(db())).toBe(2);
    // A site whose add-on is only held (not on its subscription) isn't one of them.
    sqlite.prepare("INSERT INTO billing_addons (site_key, addon, state, item_id, updated_at) VALUES ('tryout-b3', 'seo', 'held', '', 'x')").run();
    expect(await ab.billedSiteCount(db())).toBe(2);
    // The board's form names them.
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { createElement } = await import('react');
    const { default: MarketingBoard } = await import('@/components/owner/MarketingBoard');
    const html = renderToStaticMarkup(createElement(MarketingBoard, { owner: { email: 'o@example.com', name: 'O', exp: 0 } as never, lastMonth: '2026-11', today: '2026-12-10', rateCents: 4000, cards: [], reportsOff: false, billedSites: 2 })).replace(/<!-- -->/g, '');
    expect(html).toContain('Move all 2 subscribers to today’s add-on prices');
    expect(html).toMatch(/<input type="checkbox" required="" name="confirm"\/>/);
    // Without the box: nothing asked of Stripe.
    s.calls.length = 0;
    expect((await post(marketingRoute, '/api/publish/owner/marketing', { action: 'apply_prices' })).headers.get('location')).toContain('error=prices_confirm');
    expect(s.calls).toEqual([]);
    expect((await post(marketingRoute, '/api/publish/owner/marketing', { action: 'apply_prices', confirm: 'on' })).headers.get('location')).toContain('did=apply_prices');
    expect(s.subs.get('sub_1')!.items.map((i) => i.price.unit_amount)).toEqual([3900, 300]);
    expect(s.subs.get('sub_2')!.items.map((i) => i.price.unit_amount)).toEqual([3900, 500]);
    // From another origin, or signed out: refused.
    cookie = '';
    expect((await post(marketingRoute, '/api/publish/owner/marketing', { action: 'apply_prices', confirm: 'on' })).headers.get('location')).toContain('error=signed_out');
  });

  it('follow-up: on an overdue site the owner’s changes say they wait (“it takes effect once they pay”)', async () => {
    s.subs.get('sub_1')!.status = 'past_due';
    ledger('paused', 'past_due');
    expect((await post(marketingRoute, '/api/publish/owner/marketing', { action: 'addons', site: KEY, newsletters: 'on' })).headers.get('location')).toContain('did=addons_later');
    expect((await post(marketingRoute, '/api/publish/owner/marketing', { action: 'bill', site: KEY })).headers.get('location')).toContain('did=bill_later');
    s.subs.get('sub_1')!.items.push(s.addon('si_n', 'newsletters', 'month', 200));
    sqlite.prepare("INSERT INTO billing_addons (site_key, addon, state, item_id, updated_at) VALUES (?, 'newsletters', 'billed', 'si_n', 'x')").run(KEY);
    expect((await post(marketingRoute, '/api/publish/owner/marketing', { action: 'apply_prices', confirm: 'on' })).headers.get('location')).toContain('did=prices_later');
    // Review #122 LOW: what happened at once isn't "put off": an untick on the overdue site comes off, and says done.
    expect((await post(marketingRoute, '/api/publish/owner/marketing', { action: 'addons', site: KEY })).headers.get('location')).toContain('did=addons');
    expect(items(s)).toEqual(['prod_hosting']);
    expect(s.calls.filter((c) => c.method === 'POST')).toEqual([]);
    // The board's words.
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { createElement } = await import('react');
    const { default: MarketingBoard } = await import('@/components/owner/MarketingBoard');
    const html = renderToStaticMarkup(createElement(MarketingBoard, { owner: { email: 'o@example.com', name: 'O', exp: 0 } as never, lastMonth: '2026-11', today: '2026-12-10', rateCents: 4000, cards: [], reportsOff: false, billedSites: 1, did: 'prices_later' }));
    expect(html).toContain('it takes effect for them once they pay');
  });

  it('review #122 INFO: without its table (migration 0109) “Apply new prices” says so on the board, never a 500', async () => {
    ledger('customer', 'active');
    sqlite.exec('DROP TABLE addon_price_moves');
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await post(marketingRoute, '/api/publish/owner/marketing', { action: 'apply_prices', confirm: 'on' });
    err.mockRestore();
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toContain('error=prices_off');
    // A sync still runs without it (no move waiting).
    await mk.saveClient(db(), KEY, { newsletters: true });
    expect(await ab.syncAddonItems(db(), s.o, KEY)).toMatchObject({ added: ['newsletters'] });
  });

  it('follow-up: a second subscription link while one is live is refused, with nothing asked of Stripe', async () => {
    for (const billing of ['active', 'past_due']) {
      ledger('customer', billing);
      s.calls.length = 0;
      const res = await post(billingRoute, '/api/publish/owner/billing', { action: 'subscribe_link', site: KEY, plan: 'shop', interval: 'month' });
      expect(res.headers.get('location'), billing).toContain('error=billing_live');
      expect(s.calls, billing).toEqual([]);
    }
    // A cancelled one on record: a new link may be made.
    ledger('paused', 'canceled');
    expect((await post(billingRoute, '/api/publish/owner/billing', { action: 'subscribe_link', site: KEY, plan: 'shop', interval: 'month' })).headers.get('location')).not.toContain('error=');
    const { ownerError } = await import('@/components/owner/OwnerAdmin');
    expect(ownerError('billing_live')).toContain('already has a live subscription');
  });

  it('the subscription link includes the ticked, ready add-ons, their Products made first; not-ready ones stay off it', async () => {
    sqlite.prepare("UPDATE hosted_sites SET status = 'trial', plan = 'shop' WHERE site_key = ?").run(KEY);
    await mk.saveClient(db(), KEY, { newsletters: true, seo: true, hashtag: true });
    ready.seo = false;
    const res = await post(billingRoute, '/api/publish/owner/billing', { action: 'subscribe_link', site: KEY, plan: 'shop', interval: 'month', email: 'baker@example.com' });
    expect(res.headers.get('location')).toContain('/admin?');
    expect(s.calls.map((c) => `${c.method} ${c.path}`)).toEqual(['POST /customers', 'GET /products/publish_addon_newsletters', 'POST /products', 'POST /checkout/sessions']);
    const f = s.calls.at(-1)!.form;
    expect([f['line_items[1][price_data][product]'], f['line_items[1][price_data][unit_amount]']]).toEqual(['publish_addon_newsletters', '300']);
    expect(f['line_items[2][quantity]']).toBeUndefined();
  });

  it('SEO tracking on sale (2026-12-13): ticked, it goes on the subscription link at $5, its Product made first', async () => {
    sqlite.prepare("UPDATE hosted_sites SET status = 'trial', plan = 'shop' WHERE site_key = ?").run(KEY);
    await mk.saveClient(db(), KEY, { seo: true, hashtag: true });
    expect(ready.seo).toBe(true);
    await post(billingRoute, '/api/publish/owner/billing', { action: 'subscribe_link', site: KEY, plan: 'shop', interval: 'month', email: 'baker@example.com' });
    expect(s.calls.map((c) => `${c.method} ${c.path}`)).toEqual(['POST /customers', 'GET /products/publish_addon_seo', 'POST /products', 'POST /checkout/sessions']);
    const f = s.calls.at(-1)!.form;
    expect([f['line_items[1][price_data][product]'], f['line_items[1][price_data][unit_amount]']]).toEqual(['publish_addon_seo', '500']);
    expect(f['line_items[2][quantity]']).toBeUndefined();
  });
});

describe('the webhook', () => {
  let n = 0;
  let s: ReturnType<typeof memoryStripe>;
  const send = (type: string, object: Record<string, unknown>, created = 1_800_000_000 + ++n) => {
    const body = JSON.stringify({ id: `evt_ab_${++n}`, object: 'event', type, created, data: { object } });
    const ts = Math.floor(Date.now() / 1000);
    const sig = `t=${ts},v1=${createHmac('sha256', WHSEC).update(`${ts}.${body}`).digest('hex')}`;
    return webhook.POST(new Request(`${BOARD}/api/publish/billing/webhook`, { method: 'POST', headers: { 'stripe-signature': sig }, body }));
  };
  const sub = (itemsData: unknown[], over: Record<string, unknown> = {}) => ({ id: 'sub_1', object: 'subscription', customer: 'cus_1', status: 'active', metadata: { site_key: KEY, plan: 'shop' }, items: { data: itemsData }, ...over });
  const item = (id: string, product: string, interval = 'year', unit_amount = product === 'publish_addon_newsletters' ? (interval === 'year' ? 3000 : 300) : product === 'publish_addon_seo' ? (interval === 'year' ? 5000 : 500) : 39000) => ({ id, price: { product, unit_amount, recurring: { interval } } });
  const invoice = (over: Record<string, unknown> = {}) => ({ id: 'in_1', object: 'invoice', customer: 'cus_1', subscription: 'sub_1', metadata: {}, ...over });
  beforeEach(() => {
    setSiteKey('showcase');
    vi.stubEnv('PUBLISH_STRIPE_WEBHOOK_SECRET', WHSEC);
    vi.stubEnv('PUBLISH_STRIPE_SECRET_KEY', SK);
    s = memoryStripe();
    vi.stubGlobal('fetch', s.fetchImpl);
  });

  it('a new subscription from Checkout: its add-on items are noted as billed, with the interval', async () => {
    await mk.saveClient(db(), KEY, { newsletters: true });
    s.subs.set('sub_1', { status: 'active', items: [item('si_h', 'prod_h') as Item, item('si_n', 'publish_addon_newsletters') as Item] });
    expect((await send('customer.subscription.created', sub([item('si_h', 'prod_h'), item('si_n', 'publish_addon_newsletters')]))).status).toBe(200);
    expect(rows()).toEqual([{ addon: 'newsletters', state: 'billed', item_id: 'si_n' }]);
    expect(q(`SELECT billing_interval FROM billing_subscriptions WHERE site_key = '${KEY}'`)).toEqual([{ billing_interval: 'year' }]);
  });

  it('review #114 LOW: an add-on unticked after the Checkout link was sent comes off when the subscription starts', async () => {
    s.subs.set('sub_1', { status: 'active', items: [item('si_h', 'prod_h') as Item, item('si_n', 'publish_addon_newsletters') as Item] });
    await send('customer.subscription.created', sub([item('si_h', 'prod_h'), item('si_n', 'publish_addon_newsletters')]));
    expect(items(s)).toEqual(['prod_h']);
    expect(rows()).toEqual([]);
  });

  it('review #114 MED: past due, an item removed in Stripe is held (not re-added by the next sync); put back: billed; cancelled: no rows', async () => {
    await mk.saveClient(db(), KEY, { newsletters: true });
    s.subs.set('sub_1', { status: 'active', items: [item('si_h', 'prod_h') as Item, item('si_n', 'publish_addon_newsletters') as Item] });
    await send('customer.subscription.created', sub([item('si_h', 'prod_h'), item('si_n', 'publish_addon_newsletters')]));
    await send('invoice.payment_failed', invoice());
    expect(q<{ billing: string }>(`SELECT billing FROM hosted_sites WHERE site_key = '${KEY}'`)).toEqual([{ billing: 'past_due' }]);
    s.subs.get('sub_1')!.status = 'past_due';
    s.subs.get('sub_1')!.items.pop();
    await send('customer.subscription.updated', sub([item('si_h', 'prod_h')], { status: 'past_due' }));
    expect(rows()).toEqual([{ addon: 'newsletters', state: 'held', item_id: '' }]);
    await ab.syncAddonItems(db(), s.o, KEY);
    expect(items(s)).toEqual(['prod_h']);
    await send('customer.subscription.updated', sub([item('si_h', 'prod_h'), item('si_n2', 'publish_addon_newsletters')], { status: 'past_due' }));
    expect(rows()).toEqual([{ addon: 'newsletters', state: 'billed', item_id: 'si_n2' }]);
    await send('customer.subscription.deleted', sub([], { status: 'canceled' }));
    expect(rows()).toEqual([]);
  });

  it('review #114 MED: a hosting event older than the last one still updates the items, on the subscription’s own clock', async () => {
    s.subs.set('sub_1', { status: 'active', items: [item('si_h', 'prod_h') as Item, item('si_n', 'publish_addon_newsletters') as Item] });
    await mk.saveClient(db(), KEY, { newsletters: true });
    await send('customer.subscription.created', sub([item('si_h', 'prod_h'), item('si_n', 'publish_addon_newsletters')]), 1_900_000_000);
    // A payment made later in Stripe's time moves the hosting watermark past the next event.
    await send('invoice.paid', invoice(), 1_950_000_000);
    await send('customer.subscription.updated', sub([item('si_h', 'prod_h')]), 1_920_000_000);
    expect(rows()).toEqual([{ addon: 'newsletters', state: 'held', item_id: '' }]);
    // Older than the last look at the items: not written.
    await send('customer.subscription.updated', sub([item('si_h', 'prod_h'), item('si_n', 'publish_addon_newsletters')]), 1_910_000_000);
    expect(rows()).toEqual([{ addon: 'newsletters', state: 'held', item_id: '' }]);
    // Another subscription's event: not ours to read.
    await send('customer.subscription.updated', sub([item('si_h', 'prod_h'), item('si_x', 'publish_addon_newsletters')], { id: 'sub_old' }), 1_990_000_000);
    expect(rows()).toEqual([{ addon: 'newsletters', state: 'held', item_id: '' }]);
  });

  it('a recovered payment (paid, then succeeded) syncs once and charges nothing: the add-ons stayed on the bill', async () => {
    s.subs.set('sub_1', { status: 'past_due', items: [item('si_h', 'prod_h', 'month') as Item, item('si_n', 'publish_addon_newsletters', 'month') as Item] });
    await mk.saveClient(db(), KEY, { newsletters: true });
    sqlite.prepare("UPDATE hosted_sites SET status = 'paused', billing = 'past_due', paused_at = '2027-01-20T00:00:00Z', past_due_since = '2027-01-01T00:00:00Z', stripe_subscription_id = 'sub_1', stripe_customer_id = 'cus_1', plan = 'shop' WHERE site_key = ?").run(KEY);
    sqlite.prepare("INSERT INTO billing_addons (site_key, addon, state, item_id, updated_at) VALUES (?, 'newsletters', 'billed', 'si_n', 'x')").run(KEY);
    s.subs.get('sub_1')!.status = 'active';
    await send('invoice.paid', invoice());
    await send('invoice.payment_succeeded', invoice());
    expect(q<{ status: string }>(`SELECT status FROM hosted_sites WHERE site_key = '${KEY}'`)).toEqual([{ status: 'customer' }]);
    expect(s.calls.map((c) => `${c.method} ${c.path}`)).toEqual(['GET /subscriptions/sub_1']);
    expect(rows()).toEqual([{ addon: 'newsletters', state: 'billed', item_id: 'si_n' }]);
  });

  it('follow-up: what the owner did while overdue (re-tick, Bill it again, new prices) happens on the payment that ends it, at today’s prices', async () => {
    s.subs.set('sub_1', { status: 'past_due', items: [item('si_h', 'prod_h', 'month') as Item, item('si_s', 'publish_addon_seo', 'month', 400) as Item] });
    s.products.set('publish_addon_newsletters', { active: true }).set('publish_addon_seo', { active: true });
    await mk.saveClient(db(), KEY, { seo: true });
    sqlite.prepare("UPDATE hosted_sites SET status = 'paused', billing = 'past_due', paused_at = '2027-01-20T00:00:00Z', past_due_since = '2027-01-01T00:00:00Z', stripe_subscription_id = 'sub_1', stripe_customer_id = 'cus_1', plan = 'shop' WHERE site_key = ?").run(KEY);
    sqlite.prepare("INSERT INTO billing_addons (site_key, addon, state, item_id, updated_at) VALUES (?, 'seo', 'billed', 'si_s', 'x')").run(KEY);
    // While overdue: a tick and new prices; nothing moves.
    await mk.saveClient(db(), KEY, { newsletters: true });
    expect(await ab.applyNewPrices(db(), s.o)).toEqual({ synced: 1, failed: 0, waiting: 1 });
    expect(s.calls.filter((c) => c.method !== 'GET')).toEqual([]);
    expect(q(`SELECT site_key FROM addon_price_moves`)).toEqual([{ site_key: KEY }]);
    // The client pays: the waiting changes happen now, at today's prices.
    s.subs.get('sub_1')!.status = 'active';
    await send('invoice.paid', invoice());
    expect(s.subs.get('sub_1')!.items.map((i) => [i.price.product, i.price.unit_amount])).toEqual([['prod_h', 39000], ['publish_addon_newsletters', 300], ['publish_addon_seo', 500]]);
    expect(q(`SELECT site_key FROM addon_price_moves`)).toEqual([]);
  });
});
