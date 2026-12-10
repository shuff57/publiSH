// Stripe's webhook events, boiled down to the few billing events lib/billing.ts understands, and told
// which hosted site each belongs to. Pure: no network, no database, no clock. The route that checks the
// signature and writes the result is app/api/publish/billing/webhook/route.ts.
//
// How an event finds its site: the owner's own invoices and checkout links carry `site_key` (and, for a
// subscription, `plan`) in their metadata (a later step makes them). After the first subscription event
// the ledger also remembers the Stripe subscription and customer ids, so later invoices find the site
// even when Stripe leaves the metadata off them.
import type { BillingEvent } from '@/lib/billing';
import type { HostedSite } from '@/lib/trials';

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
  const metaKey = obj.metadata?.site_key || obj.parent?.subscription_details?.metadata?.site_key || '';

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
