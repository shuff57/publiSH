import { stableSiteKey } from './sites';
// The three things the owner's board asks Stripe for (design: docs/self-serve-signup-design.md 6a):
// Relative imports only: the add-on sync (lib/billing-addons.ts) also runs from the Worker entry's daily job.
import { readDollars } from './owner-input';
// a setup-fee invoice, a subscription link for hosting, and a "update your card" link. Uses the OWNER's
// own Stripe account through its own key (PUBLISH_STRIPE_SECRET_KEY), never a shop's key. The key and
// `fetch` are passed in, so tests run it against a stand-in and no network call can happen by accident.
//
// Everything here only CREATES things the owner clicked a button for; nothing reads card details (Stripe
// holds those) and nothing charges anyone: an invoice and a Checkout link both wait for the customer.
import { ADD_ONS, HOSTING_NAME, addOnPrice, hostingPrice, type AddOn, type HostingPlan, type Interval } from './hosting-plans';

const API = 'https://api.stripe.com/v1';
const VERSION = '2025-02-24.acacia';

export interface StripeOpts {
  key: string;
  fetchImpl?: typeof fetch;
  now?: Date;
}

/** An answer from Stripe that was not a success. `message` is Stripe's own words, safe to show the owner; `code` is Stripe's error code ('' if none). */
export class StripeError extends Error {
  constructor(readonly status: number, readonly detail: string, readonly code: string = '') {
    super(`Stripe ${status}: ${detail}`);
  }
}

/** Test mode or live, from the key itself: the board says which so the owner never guesses. null: not a key we recognise. */
export function stripeMode(key: string | undefined): 'test' | 'live' | null {
  if (!key) return null;
  if (/^(sk|rk)_test_/.test(key)) return 'test';
  if (/^(sk|rk)_live_/.test(key)) return 'live';
  return null;
}

/**
 * Whether an address is one of the three Stripe pages the board makes links to (an invoice, a Checkout
 * page, the card portal). The board shows nothing else as a link, whatever is put in its address.
 */
export function isStripeLink(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && ['invoice.stripe.com', 'checkout.stripe.com', 'billing.stripe.com'].includes(u.hostname);
  } catch {
    return false;
  }
}

/** "1500", "1,500.50", "$250", "250 dollars" or "1 500" to whole cents; null for anything else, zero, or more than $10,000 (a typo guard). One reader for the board and the route: lib/owner-input.ts. */
export const parseDollars = (input: string): number | null => readDollars(input);

/** The same click twice within ten minutes asks Stripe the same question, so it answers with the same thing, not a second one. */
const bucket = (now: Date) => Math.floor(now.getTime() / 600_000);

/**
 * One Stripe request. A POST carries an Idempotency-Key; a GET or DELETE sends its params in the address. `onHeaders` sees
 * the answer's headers (Stripe's own clock is in its Date header).
 */
async function call<T>(o: StripeOpts, method: 'POST' | 'GET' | 'DELETE', path: string, params: Record<string, string | number>, idempotency = '', onHeaders?: (h: Headers) => void): Promise<T> {
  const form = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) form.append(k, String(v));
  const query = method !== 'POST' && [...form].length ? `?${form}` : '';
  const res = await (o.fetchImpl ?? fetch)(`${API}${path}${query}`, {
    method,
    headers: {
      Authorization: `Bearer ${o.key}`,
      'Stripe-Version': VERSION,
      ...(method === 'POST' ? { 'Content-Type': 'application/x-www-form-urlencoded', 'Idempotency-Key': idempotency.slice(0, 250) } : {}),
    },
    ...(method === 'POST' ? { body: form } : {}),
  });
  onHeaders?.(res.headers);
  const text = await res.text();
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not JSON: reported below */
  }
  if (!res.ok) {
    const err = (json as { error?: { message?: string; code?: string } } | null)?.error;
    // Stripe masks keys in its own messages; this makes sure ours could never reach the board even if it did not.
    throw new StripeError(res.status, (err?.message ?? 'no details').split(o.key).join('[key]').slice(0, 300), typeof err?.code === 'string' ? err.code.slice(0, 60) : '');
  }
  if (!json || typeof json !== 'object') throw new StripeError(res.status, 'an answer that was not JSON');
  return json as T;
}

const post = <T,>(o: StripeOpts, path: string, params: Record<string, string | number>, idempotency: string) => call<T>(o, 'POST', path, params, idempotency);

const clean = (s: string, max: number) => s.replace(/[\r\n]+/g, ' ').trim().slice(0, max);

/** The Stripe customer for a site: the one on record, or a new one made now. The caller keeps the id on the ledger. */
export async function ensureCustomer(o: StripeOpts, a: { siteKey: string; name: string; email: string; existingId: string }): Promise<string> {
  if (a.existingId) return a.existingId;
  const siteKey = stableSiteKey(a.siteKey);
  const c = await post<{ id: string }>(o, '/customers', { name: clean(a.name, 120), email: a.email, 'metadata[site_key]': siteKey }, `customer:${siteKey}:${a.email}`);
  return c.id;
}

/**
 * A setup-fee invoice the customer pays by card or bank transfer from Stripe's own page. Made as a draft
 * first and the fee added to THAT invoice, so a failure part-way leaves an empty draft (never charged,
 * deletable in the dashboard) rather than a loose invoice item that a retry would bill twice.
 */
export async function createSetupInvoice(
  o: StripeOpts,
  a: { customerId: string; siteKey: string; siteName: string; amountCents: number; termsUrl?: string }
): Promise<{ invoiceId: string; url: string }> {
  const siteKey = stableSiteKey(a.siteKey);
  const id = `${siteKey}:${a.amountCents}:${bucket(o.now ?? new Date())}`;
  const meta = { 'metadata[site_key]': siteKey, 'metadata[kind]': 'setup' };
  const draft = await post<{ id: string }>(
    o,
    '/invoices',
    {
      customer: a.customerId,
      collection_method: 'send_invoice',
      days_until_due: 14,
      pending_invoice_items_behavior: 'exclude',
      auto_advance: 'false',
      // Only when the terms page is public (lib/hosting-terms.ts termsPublic): a link never points at a 404.
      ...(a.termsUrl ? { footer: `Hosting terms: ${a.termsUrl}` } : {}),
      ...meta,
    },
    `invoice:${id}`
  );
  await post(o, '/invoiceitems', { customer: a.customerId, invoice: draft.id, amount: a.amountCents, currency: 'usd', description: clean(`Setup for ${a.siteName}`, 200), ...meta }, `item:${id}:${draft.id}`);
  const done = await post<{ id: string; hosted_invoice_url?: string | null }>(o, `/invoices/${encodeURIComponent(draft.id)}/finalize`, {}, `finalize:${draft.id}`);
  if (!done.hosted_invoice_url) throw new StripeError(200, 'the invoice has no payment page');
  return { invoiceId: done.id, url: done.hosted_invoice_url };
}

/**
 * A Checkout page for the hosting subscription. `site_key` and `plan` go under subscription_data: that
 * is the only place Stripe copies them onto the subscription, and the webhook (lib/billing-events.ts)
 * finds the site by them. The link is good for 24 hours; make another when it runs out.
 */
export async function createSubscriptionLink(
  o: StripeOpts,
  a: { customerId: string; siteKey: string; siteName: string; plan: HostingPlan; interval: Interval; returnUrl: string; termsUrl?: string; addOns?: AddOn[] }
): Promise<{ sessionId: string; url: string }> {
  const siteKey = stableSiteKey(a.siteKey);
  const cents = hostingPrice(a.plan, a.interval) * 100;
  // Monthly add-ons ticked on the board (only ready ones: the caller's job) ride on the same subscription, one line each,
  // on their own Product (ensureAddonProduct, made first), so billing starts with hosting (owner, 2026-12-12).
  const addOns = [...new Set(a.addOns ?? [])].filter((x) => addOnPrice(x, a.interval) !== null).sort();
  const addOnLines: Record<string, string | number> = {};
  addOns.forEach((x, i) => {
    const n = i + 1;
    addOnLines[`line_items[${n}][quantity]`] = 1;
    addOnLines[`line_items[${n}][price_data][currency]`] = 'usd';
    addOnLines[`line_items[${n}][price_data][unit_amount]`] = addOnPrice(x, a.interval)! * 100;
    addOnLines[`line_items[${n}][price_data][recurring][interval]`] = a.interval;
    addOnLines[`line_items[${n}][price_data][product]`] = addonProductId(x);
  });
  const s = await post<{ id: string; url?: string | null }>(
    o,
    '/checkout/sessions',
    {
      mode: 'subscription',
      customer: a.customerId,
      client_reference_id: siteKey,
      'line_items[0][quantity]': 1,
      'line_items[0][price_data][currency]': 'usd',
      'line_items[0][price_data][unit_amount]': cents,
      'line_items[0][price_data][recurring][interval]': a.interval,
      'line_items[0][price_data][product_data][name]': `Hosting: ${HOSTING_NAME[a.plan]} plan (${a.siteName})`,
      ...addOnLines,
      'subscription_data[metadata][site_key]': siteKey,
      'subscription_data[metadata][plan]': a.plan,
      'metadata[site_key]': siteKey,
      // The line above the Subscribe button, only when the terms page is public.
      ...(a.termsUrl ? { 'custom_text[submit][message]': `By subscribing you agree to the hosting terms: ${a.termsUrl}` } : {}),
      // A paid checkout comes back to Pricing with ?thanks=1, which shows the confirmation (components/showcase/CheckoutThanks.tsx);
      // a cancelled one comes back with nothing, so the page is exactly as it was.
      success_url: `${a.returnUrl}?thanks=1`,
      cancel_url: a.returnUrl,
    },
    `checkout:${siteKey}:${a.plan}:${a.interval}:${addOns.join('+')}:${bucket(o.now ?? new Date())}`
  );
  if (!s.url) throw new StripeError(200, 'the checkout page has no address');
  return { sessionId: s.id, url: s.url };
}

/** Stripe's page where a customer updates their card or cancels. Needs the customer portal switched on in Stripe's dashboard once. */
export async function createCardLink(o: StripeOpts, a: { customerId: string; returnUrl: string }): Promise<{ url: string }> {
  const s = await post<{ url?: string | null }>(o, '/billing_portal/sessions', { customer: a.customerId, return_url: a.returnUrl }, `portal:${a.customerId}:${bucket(o.now ?? new Date())}`);
  if (!s.url) throw new StripeError(200, 'the portal has no address');
  return { url: s.url };
}

// Monthly add-ons on the hosting subscription (lib/billing-addons.ts decides which; this only asks Stripe). A subscription
// item's price_data needs a Product id, so each add-on has one Product with a fixed id, made once.

/** The fixed Stripe Product id of an add-on. */
export const addonProductId = (a: AddOn) => `publish_addon_${a}`;

/** The add-on's Product, made if Stripe doesn't have it (or switched back on if it was archived). Returns its id. */
export async function ensureAddonProduct(o: StripeOpts, a: AddOn): Promise<string> {
  const id = addonProductId(a);
  try {
    const p = await call<{ id: string; active?: boolean }>(o, 'GET', `/products/${id}`, {});
    if (p.active === false) await post(o, `/products/${id}`, { active: 'true' }, `product-on:${id}:${bucket(o.now ?? new Date())}`);
    return id;
  } catch (e) {
    if (!(e instanceof StripeError) || e.status !== 404) throw e;
  }
  try {
    await post(o, '/products', { id, name: `${ADD_ONS[a].name} (add-on)`, 'metadata[addon]': a }, `product:${id}`);
  } catch (e) {
    // Made meanwhile by another click: just as good.
    if (!(e instanceof StripeError) || e.code !== 'resource_already_exists') throw e;
  }
  return id;
}

/** A subscription item as read back: its id, its Product, its interval and its price in cents (null if Stripe didn't say). */
export interface SubItem {
  id: string;
  product: string;
  interval: string;
  amount: number | null;
}

/**
 * A hosting subscription's state and items (Stripe lists up to 10 items, more than a site ever has), and `at`: when Stripe
 * answered, by its own clock (Unix seconds, from the Date header; null if it sent none).
 */
export async function getSubscription(o: StripeOpts, id: string): Promise<{ id: string; status: string; items: SubItem[]; at: number | null }> {
  let at: number | null = null;
  const s = await call<{ id?: string; status?: string; items?: { data?: unknown[] } }>(o, 'GET', `/subscriptions/${encodeURIComponent(id)}`, {}, '', (h) => {
    const ms = Date.parse(h.get('date') ?? '');
    at = Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
  });
  return { id: String(s.id ?? id), status: String(s.status ?? ''), items: subItems(s.items?.data), at };
}

/** Subscription items from Stripe's JSON (an event's object or a GET), keeping only well-formed ones. */
export function subItems(data: unknown): SubItem[] {
  if (!Array.isArray(data)) return [];
  const out: SubItem[] = [];
  for (const d of data) {
    const item = d as { id?: unknown; price?: { product?: unknown; unit_amount?: unknown; recurring?: { interval?: unknown } | null } | null };
    const product = typeof item?.price?.product === 'string' ? item.price.product : (item?.price?.product as { id?: unknown } | undefined)?.id;
    const amount = typeof item?.price?.unit_amount === 'number' ? item.price.unit_amount : null;
    if (typeof item?.id === 'string' && typeof product === 'string') out.push({ id: item.id, product, interval: String(item.price?.recurring?.interval ?? ''), amount });
  }
  return out;
}

/**
 * Adds an add-on to a subscription at today's price for that interval, with Stripe's proration: the part of the period
 * left goes on the next regular invoice, never a charge of its own (owner, 2026-12-12). `attempt` names this one try
 * (lib/billing-addons.ts keeps it on the 'adding' row): the same attempt again gets the same item back from Stripe, and a
 * new attempt (after the add-on was removed, say) makes a new item rather than replaying an old one (review #114).
 */
export async function addSubscriptionItem(o: StripeOpts, a: { subscriptionId: string; addOn: AddOn; interval: Interval; siteKey: string; attempt: string }): Promise<{ id: string }> {
  const siteKey = stableSiteKey(a.siteKey);
  const dollars = addOnPrice(a.addOn, a.interval);
  if (dollars === null) throw new StripeError(400, 'that add-on has no monthly price');
  const item = await post<{ id?: string }>(
    o,
    '/subscription_items',
    {
      subscription: a.subscriptionId,
      quantity: 1,
      'price_data[currency]': 'usd',
      'price_data[product]': addonProductId(a.addOn),
      'price_data[unit_amount]': dollars * 100,
      'price_data[recurring][interval]': a.interval,
      proration_behavior: 'create_prorations',
      'metadata[addon]': a.addOn,
      'metadata[site_key]': siteKey,
    },
    `addon:${a.subscriptionId}:${a.addOn}:${a.interval}:${a.attempt}`
  );
  if (typeof item.id !== 'string') throw new StripeError(200, 'the item has no id');
  return { id: item.id };
}

/** Removes an add-on's item, crediting the part of the period left on the next regular invoice (Stripe's proration). */
export async function removeSubscriptionItem(o: StripeOpts, itemId: string): Promise<void> {
  try {
    await call(o, 'DELETE', `/subscription_items/${encodeURIComponent(itemId)}`, { proration_behavior: 'create_prorations' });
  } catch (e) {
    // Already gone: what was wanted.
    if (!(e instanceof StripeError) || e.status !== 404) throw e;
  }
}
