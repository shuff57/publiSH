// Stripe's webhook events, boiled down to the few billing events lib/billing.ts understands, and told
// which hosted site each belongs to. Pure: no network, no database, no clock. The route that checks the
// signature and writes the result is app/api/publish/billing/webhook/route.ts.
//
// How an event finds its site: the owner's own invoices and checkout links carry `site_key` (and, for a
// subscription, `plan`) in their metadata (a later step makes them). After the first subscription event
// the ledger also remembers the Stripe subscription and customer ids, so later invoices find the site
// even when Stripe leaves the metadata off them.
import type { BillingEvent, BillingPatch } from '@/lib/billing';
import { addonOfProduct } from '@/lib/billing-addons';
import type { HostedSite } from '@/lib/trials';
import { resolveSiteKey } from '@/lib/sites';

/** The part of a Stripe event this file reads; everything else on it is ignored. */
export interface StripeEvent {
  id: string;
  type: string;
  /** Unix seconds. */
  created: number;
  data: { object: StripeObject };
}

interface StripeObject {
  id?: string;
  customer?: string | null;
  status?: string;
  metadata?: Record<string, string> | null;
  // Invoices: the subscription they bill, in the older shape and in the newer one.
  subscription?: string | null;
  parent?: { subscription_details?: { subscription?: string | null; metadata?: Record<string, string> | null } | null } | null;
  // Read for the renewal date only (periodOf): the subscription's period, its items, an invoice's lines. `unknown`
  // where the shape differs between Stripe API versions; periodOf checks each field before it trusts it.
  current_period_end?: unknown;
  cancel_at_period_end?: unknown;
  items?: { data?: unknown } | null;
  lines?: { data?: unknown } | null;
}

export type Mapped =
  /** `at`: when Stripe says it happened. `ordered`: it describes the subscription's state, so its time must move the site's watermark forward (the setup fee is a one-off and does not). */
  | { kind: 'apply'; key: string; event: BillingEvent; at: string; ordered: boolean }
  | { kind: 'ignore'; reason: string };

/**
 * The ledger field to write so an older event arriving later is ignored (migration 0066). Only a site
 * with a subscription on record, or one this event is starting, has a clock to protect: a customer billed
 * by hand is never written to by a stray event.
 */
export function watermarkFor(site: HostedSite, mapped: Extract<Mapped, { kind: 'apply' }>): { billingEventAt: string } | null {
  if (!mapped.ordered) return null;
  return site.stripeSubscriptionId || mapped.event.type === 'subscribed' ? { billingEventAt: mapped.at } : null;
}

/** The renewal fields an event says (migration 0134). A missing key means "leave it". */
export type Period = Pick<BillingPatch, 'currentPeriodEnd' | 'billingInterval' | 'cancelAtPeriodEnd'>;

/**
 * The renewal fields to write with an applied event, or null. Only where the event moves the site's watermark (so the
 * late-event rule protects them: an older event never overwrites a newer period end), and outside billingChange's rules,
 * because the events that carry a new period (a renewal's invoice.paid on a paid-up site, an "updated" with the same plan)
 * change nothing else.
 */
export function periodFor(site: HostedSite, mapped: Extract<Mapped, { kind: 'apply' }>, event: StripeEvent): Period | null {
  if (!watermarkFor(site, mapped)) return null;
  if (mapped.event.type === 'canceled') return { currentPeriodEnd: null, billingInterval: null, cancelAtPeriodEnd: false };
  const p = periodOf(event);
  if (mapped.event.type === 'payment_recovered') {
    if (site.billing === 'canceled') return null;
    // An older invoice can be paid after the current one. A subscription update can still shorten the period.
    if (p?.currentPeriodEnd && site.currentPeriodEnd && Date.parse(p.currentPeriodEnd) < Date.parse(site.currentPeriodEnd)) return null;
  }
  return p && Object.keys(p).length ? p : null;
}

const unixIso = (v: unknown): string | undefined => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? new Date(v * 1000).toISOString() : undefined);
const asInterval = (v: unknown): 'month' | 'year' | undefined => (v === 'month' || v === 'year' ? v : undefined);
const stripeId = (v: unknown): string | undefined => (typeof v === 'string' ? v : typeof (v as { id?: unknown } | null)?.id === 'string' ? (v as { id: string }).id : undefined);
/** The hosting item is the one whose Product is not one of our add-ons (the same test as lib/billing-addons.ts intervalOf). */
const isHosting = (product: string | undefined) => product !== undefined && addonOfProduct(product) === null;

interface InvoiceLine {
  type?: unknown;
  subscription_item?: unknown;
  parent?: { subscription_item_details?: { subscription_item?: unknown } | null } | null;
  amount?: unknown;
  period?: { end?: unknown } | null;
  price?: { product?: unknown } | null;
  pricing?: { price_details?: { product?: unknown } | null } | null;
}

/**
 * What a subscription or invoice event says about the hosting plan's current period, in either Stripe API shape. The
 * request header pins 2025-02-24.acacia (period end on the subscription), but a webhook's payload is rendered in the API
 * version set on the webhook endpoint, and from 2025-03-31.basil the period end lives on each item
 * (items.data[].current_period_end): the hosting item's own value wins when it is there.
 *
 * - customer.subscription.created/updated: period end, interval (hosting price's recurring.interval) and cancel_at_period_end.
 * - invoice.paid / invoice.payment_succeeded: the latest period.end of the hosting lines that charge (not a credit), never
 *   the invoice's own period_end (the period just billed in arrears, not the one paid for). Newer invoice lines carry no interval, so it is left alone.
 * Nothing it cannot read is written.
 */
export function periodOf(event: StripeEvent): Period | null {
  const obj = event.data?.object ?? {};
  if (event.type === 'customer.subscription.created' || event.type === 'customer.subscription.updated') {
    const items = Array.isArray(obj.items?.data) ? (obj.items.data as { current_period_end?: unknown; price?: { product?: unknown; recurring?: { interval?: unknown } | null } | null }[]) : [];
    const hosting = items.find((i) => isHosting(stripeId(i?.price?.product)));
    const out: Period = {};
    const end = unixIso(hosting?.current_period_end) ?? unixIso(obj.current_period_end);
    if (end) out.currentPeriodEnd = end;
    const interval = asInterval(hosting?.price?.recurring?.interval);
    if (interval) out.billingInterval = interval;
    if (typeof obj.cancel_at_period_end === 'boolean') out.cancelAtPeriodEnd = obj.cancel_at_period_end;
    return out;
  }
  if (event.type === 'invoice.paid' || event.type === 'invoice.payment_succeeded') {
    const lines = Array.isArray(obj.lines?.data) ? (obj.lines.data as InvoiceLine[]) : [];
    let end: number | undefined;
    for (const l of lines) {
      // Acacia prorations can have type invoiceitem but still identify the subscription item that generated them.
      if (l?.type !== 'subscription' && !stripeId(l?.subscription_item) && !stripeId(l?.parent?.subscription_item_details?.subscription_item)) continue;
      if (!isHosting(stripeId(l?.price?.product) ?? stripeId(l?.pricing?.price_details?.product))) continue;
      // A credit (a switch from yearly to monthly refunds the unused year) runs to the OLD period's end: not the one paid for.
      if (typeof l?.amount === 'number' && l.amount < 0) continue;
      const e = l?.period?.end;
      if (typeof e === 'number' && Number.isFinite(e) && (end === undefined || e > end)) end = e;
    }
    const at = unixIso(end);
    return at ? { currentPeriodEnd: at } : null;
  }
  return null;
}

const iso = (unix: number) => new Date(unix * 1000).toISOString();
const isPlan = (p: unknown): p is 'site' | 'shop' => p === 'site' || p === 'shop';

/**
 * What a Stripe event means for the ledger. `ledger` is every ledger row by site key; a key is only
 * trusted if it is in there (the route makes sure a site has a row before it asks), so a typo in a
 * metadata field can never create or change a site that is not one of ours.
 */
export function toBillingEvent(event: StripeEvent, ledger: Map<string, HostedSite>): Mapped {
  const obj = event.data?.object ?? {};
  const sub = obj.subscription ?? obj.parent?.subscription_details?.subscription ?? (event.type.startsWith('customer.subscription.') ? obj.id : null) ?? null;
  // An old key in metadata (a customer made while 4U3D was 3d4u) means the site under its current key.
  const metaKey = resolveSiteKey(obj.metadata?.site_key || obj.parent?.subscription_details?.metadata?.site_key || '');

  // The site: by its metadata, else by the subscription or customer the ledger already knows.
  let key = metaKey;
  if (!key && sub) key = [...ledger.values()].find((s) => s.stripeSubscriptionId === sub)?.key ?? '';
  if (!key && obj.customer) key = [...ledger.values()].find((s) => s.stripeCustomerId === obj.customer)?.key ?? '';
  const site = key ? ledger.get(key) : undefined;
  if (!key) return { kind: 'ignore', reason: 'no site on this event' };
  if (!site) return { kind: 'ignore', reason: 'a site that is not in the ledger' };

  // An older subscription's invoices and cancellation must never touch a site that has moved to a new one.
  const stale = Boolean(sub && site.stripeSubscriptionId && sub !== site.stripeSubscriptionId);
  const at = iso(event.created);
  // Stripe does not deliver in order. A state event older than the last one applied is dealt with: the
  // later one already said where things stand (a failed payment arriving after the payment that fixed it).
  const late = Boolean(site.billingEventAt && event.created * 1000 < Date.parse(site.billingEventAt));
  const apply = (e: BillingEvent): Mapped =>
    e.type !== 'setup_paid' && late ? { kind: 'ignore', reason: 'older than the last billing event on record' } : { kind: 'apply', key, event: e, at, ordered: e.type !== 'setup_paid' };

  switch (event.type) {
    case 'invoice.paid':
    case 'invoice.payment_succeeded':
      if (obj.metadata?.kind === 'setup') return apply({ type: 'setup_paid' });
      if (!sub) return { kind: 'ignore', reason: 'an invoice that is not for a subscription or the setup fee' };
      return stale ? { kind: 'ignore', reason: 'an older subscription' } : apply({ type: 'payment_recovered' });

    case 'invoice.payment_failed':
      if (obj.metadata?.kind === 'setup' || !sub) return { kind: 'ignore', reason: 'a failed payment that is not a subscription' };
      return stale ? { kind: 'ignore', reason: 'an older subscription' } : apply({ type: 'payment_failed', at: iso(event.created) });

    case 'customer.subscription.created':
    case 'customer.subscription.updated': {
      if (obj.status !== 'active' && obj.status !== 'trialing') return { kind: 'ignore', reason: `a subscription that is ${obj.status ?? 'in an unknown state'}` };
      const plan = obj.metadata?.plan;
      if (!isPlan(plan)) return { kind: 'ignore', reason: 'a subscription with no plan (site or shop) in its metadata' };
      if (!obj.id || !obj.customer) return { kind: 'ignore', reason: 'a subscription with no id or customer' };
      // "Created" always starts the customer. An "updated" does only when the site has no subscription on
      // record yet (Checkout makes it "incomplete" and then "updated" to active); after that the same
      // subscription changing only moves the plan, so Stripe's many "updated" events never switch a
      // paused site back on, and a late "updated" from an older subscription is ignored.
      if (event.type === 'customer.subscription.created' || !site.stripeSubscriptionId) return apply({ type: 'subscribed', plan, customerId: obj.customer, subscriptionId: obj.id });
      return obj.id === site.stripeSubscriptionId ? apply({ type: 'plan_changed', plan }) : { kind: 'ignore', reason: 'an older subscription' };
    }

    case 'customer.subscription.deleted':
      // Only the subscription on record can end it. A site with none (4U3D, billed by hand) is never touched.
      if (!site.stripeSubscriptionId) return { kind: 'ignore', reason: 'a cancellation for a site with no subscription on record' };
      return stale ? { kind: 'ignore', reason: 'an older subscription' } : apply({ type: 'canceled', at: iso(event.created) });

    default:
      return { kind: 'ignore', reason: 'an event this does not use' };
  }
}
