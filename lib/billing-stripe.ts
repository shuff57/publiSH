// The three things the owner's board asks Stripe for (design: docs/self-serve-signup-design.md 6a):
import { readDollars } from '@/lib/owner-input';
// a setup-fee invoice, a subscription link for hosting, and a "update your card" link. Uses the OWNER's
// own Stripe account through its own key (PUBLISH_STRIPE_SECRET_KEY), never a shop's key. The key and
// `fetch` are passed in, so tests run it against a stand-in and no network call can happen by accident.
//
// Everything here only CREATES things the owner clicked a button for; nothing reads card details (Stripe
// holds those) and nothing charges anyone: an invoice and a Checkout link both wait for the customer.
import { HOSTING_NAME, hostingPrice, type HostingPlan, type Interval } from '@/lib/hosting-plans';

const API = 'https://api.stripe.com/v1';
const VERSION = '2025-02-24.acacia';

export interface StripeOpts {
  key: string;
  fetchImpl?: typeof fetch;
  now?: Date;
}

/** An answer from Stripe that was not a success. `message` is Stripe's own words, safe to show the owner. */
export class StripeError extends Error {
  constructor(readonly status: number, readonly detail: string) {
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

async function post<T>(o: StripeOpts, path: string, params: Record<string, string | number>, idempotency: string): Promise<T> {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) body.append(k, String(v));
  const res = await (o.fetchImpl ?? fetch)(`${API}${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${o.key}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      'Stripe-Version': VERSION,
      'Idempotency-Key': idempotency.slice(0, 250),
    },
    body,
  });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not JSON: reported below */
  }
  if (!res.ok) {
    const message = (json as { error?: { message?: string } } | null)?.error?.message;
    // Stripe masks keys in its own messages; this makes sure ours could never reach the board even if it did not.
    throw new StripeError(res.status, (message ?? 'no details').split(o.key).join('[key]').slice(0, 300));
  }
  if (!json || typeof json !== 'object') throw new StripeError(res.status, 'an answer that was not JSON');
  return json as T;
}

const clean = (s: string, max: number) => s.replace(/[\r\n]+/g, ' ').trim().slice(0, max);

/** The Stripe customer for a site: the one on record, or a new one made now. The caller keeps the id on the ledger. */
export async function ensureCustomer(o: StripeOpts, a: { siteKey: string; name: string; email: string; existingId: string }): Promise<string> {
  if (a.existingId) return a.existingId;
  const c = await post<{ id: string }>(o, '/customers', { name: clean(a.name, 120), email: a.email, 'metadata[site_key]': a.siteKey }, `customer:${a.siteKey}:${a.email}`);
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
  const id = `${a.siteKey}:${a.amountCents}:${bucket(o.now ?? new Date())}`;
  const meta = { 'metadata[site_key]': a.siteKey, 'metadata[kind]': 'setup' };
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
  a: { customerId: string; siteKey: string; siteName: string; plan: HostingPlan; interval: Interval; returnUrl: string; termsUrl?: string }
): Promise<{ sessionId: string; url: string }> {
  const cents = hostingPrice(a.plan, a.interval) * 100;
  const s = await post<{ id: string; url?: string | null }>(
    o,
    '/checkout/sessions',
    {
      mode: 'subscription',
      customer: a.customerId,
      client_reference_id: a.siteKey,
      'line_items[0][quantity]': 1,
      'line_items[0][price_data][currency]': 'usd',
      'line_items[0][price_data][unit_amount]': cents,
      'line_items[0][price_data][recurring][interval]': a.interval,
      'line_items[0][price_data][product_data][name]': `Hosting: ${HOSTING_NAME[a.plan]} plan (${a.siteName})`,
      'subscription_data[metadata][site_key]': a.siteKey,
      'subscription_data[metadata][plan]': a.plan,
      'metadata[site_key]': a.siteKey,
      // The line above the Subscribe button, only when the terms page is public.
      ...(a.termsUrl ? { 'custom_text[submit][message]': `By subscribing you agree to the hosting terms: ${a.termsUrl}` } : {}),
      success_url: `${a.returnUrl}?thanks=1`,
      cancel_url: a.returnUrl,
    },
    `checkout:${a.siteKey}:${a.plan}:${a.interval}:${bucket(o.now ?? new Date())}`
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
