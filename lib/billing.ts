// The billing rules for hosted sites (design: docs/self-serve-signup-design.md 6a). Pure: a normalised
// billing event plus a ledger row go in, the change to make comes out, with no Stripe call, no database
// and no clock but the one passed in. The webhook that turns Stripe's events into these (and writes the
// result) comes in a later step; so does the daily check that acts on lapseChange().
//
// Decided 2026-12-09: a customer whose payment fails gets a reminder, 14 days' grace, then the site is
// paused, and after a longer hold taken down. Nothing is deleted, and paying again brings it back.
// Decided 2026-12-13: a cancellation is not a failed payment. A cancelled site is paused and nothing is
// deleted, but no non-payment clock runs against it, so the daily check never takes it down.
import type { HostedSite, Plan } from '@/lib/trials';

/** Days after the first failed payment before the site is paused. */
export const LAPSE_GRACE_DAYS = 14;
/** Days a paused site is held before it is taken down. Decided 2026-12-09: 14 (the owner chose it over 30, 60 and "I decide each time"). */
export const LAPSE_HOLD_DAYS = 14;
const DAY = 86_400_000;

/** What Stripe told us, boiled down to the five things the rules care about. Times are ISO strings. */
export type BillingEvent =
  | { type: 'setup_paid' }
  | { type: 'subscribed'; plan: Exclude<Plan, ''>; customerId: string; subscriptionId: string }
  | { type: 'plan_changed'; plan: Exclude<Plan, ''> }
  | { type: 'payment_failed'; at: string }
  | { type: 'payment_recovered' }
  | { type: 'canceled'; at: string };

/** The ledger fields an event may change; a missing key means "leave it". */
export type BillingPatch = Partial<Pick<HostedSite, 'status' | 'plan' | 'setupPaid' | 'stripeCustomerId' | 'stripeSubscriptionId' | 'billing' | 'pastDueSince' | 'pausedAt' | 'billingEventAt' | 'currentPeriodEnd' | 'billingInterval' | 'cancelAtPeriodEnd'>>;

/**
 * What one event changes. Applying the same event twice gives the same row (Stripe repeats events), and
 * an event that makes no sense for the row's state (a failed payment on a site with no subscription)
 * changes nothing, so a stray event can never pause someone who is billed by hand.
 */
export function billingChange(site: HostedSite, event: BillingEvent): BillingPatch {
  switch (event.type) {
    case 'setup_paid':
      return site.setupPaid ? {} : { setupPaid: true };

    case 'subscribed':
      // A subscription makes the site a customer on that plan, from any earlier state (a trial, a lapse, a take-down).
      return {
        status: 'customer',
        plan: event.plan,
        stripeCustomerId: event.customerId,
        stripeSubscriptionId: event.subscriptionId,
        billing: 'active',
        pastDueSince: null,
        pausedAt: null,
      };

    case 'plan_changed':
      // Moving between Site and Shop on the same subscription changes the plan only: never the status, so it can't switch on a site the owner paused.
      return site.plan === event.plan ? {} : { plan: event.plan };

    case 'payment_failed':
      // Only a paid-up subscription can start to lapse; a second failure keeps the first date, so the clock never restarts.
      return site.billing === 'active' ? { billing: 'past_due', pastDueSince: event.at } : {};

    case 'payment_recovered': {
      // Only a failed payment is cleared here. A cancelled subscription is NOT resumed by a payment: Stripe sends
      // invoice.paid for the final invoice it left open, and treating that as a resumption would leave a site that
      // Stripe will never bill again marked paid up, publicly live and free (decided 2026-12-13). A cancelled site
      // comes back through a new subscription (`subscribed`, above) or by the owner's hand.
      if (site.billing !== 'past_due') return {};
      const patch: BillingPatch = { billing: 'active', pastDueSince: null };
      // Back on the air only if billing is what paused it (pausedAt is set by lapseChange and cancellation, never by the owner's own Pause).
      if (site.pausedAt && (site.status === 'paused' || site.status === 'taken_down')) {
        patch.status = 'customer';
        patch.pausedAt = null;
      }
      return patch;
    }

    case 'canceled': {
      // Only a subscription we know about can end: a stray cancellation must never pause (and so start the take-down clock on) a customer billed by hand.
      if (site.billing !== 'active' && site.billing !== 'past_due') return {};
      const patch: BillingPatch = { billing: 'canceled', pastDueSince: null };
      if (site.status === 'customer') {
        // Paused, and nothing is deleted. pausedAt records when the board's "Cancelled" state began.
        patch.status = 'paused';
        patch.pausedAt = event.at;
      }
      return patch;
    }
  }
}

const daysSince = (iso: string, now: Date) => Math.floor((now.getTime() - new Date(iso).getTime()) / DAY);

export type LapseStage = 'none' | 'grace' | 'pause_due' | 'held' | 'takedown_due';
export interface Lapse {
  stage: LapseStage;
  /** Whole days since the first failed payment (0 when not past due). */
  daysPastDue: number;
  /** Days of grace left before the site is paused (0 once it is due). */
  graceLeft: number;
  /** Days left in the hold before take-down (0 once it is due); null unless the site is paused for billing. */
  holdLeft: number | null;
}

/** The few ledger fields the lapse clock reads, so the daily job (lib/billing-lapse.ts) needs no more than these. */
export type LapseInput = Pick<HostedSite, 'status' | 'billing' | 'pastDueSince' | 'pausedAt'>;

/** Where a customer stands on the lapse clock. A cancellation is not a lapse: it gets no clock at all. */
export function lapseOf(site: LapseInput, now: Date): Lapse {
  const none: Lapse = { stage: 'none', daysPastDue: 0, graceLeft: 0, holdLeft: null };
  if (site.pausedAt && site.status === 'paused' && site.billing === 'past_due') {
    const left = Math.max(0, LAPSE_HOLD_DAYS - daysSince(site.pausedAt, now));
    return { stage: left === 0 ? 'takedown_due' : 'held', daysPastDue: site.pastDueSince ? daysSince(site.pastDueSince, now) : 0, graceLeft: 0, holdLeft: left };
  }
  if (site.status === 'customer' && site.billing === 'past_due' && site.pastDueSince) {
    const days = daysSince(site.pastDueSince, now);
    const graceLeft = Math.max(0, LAPSE_GRACE_DAYS - days);
    return { stage: graceLeft === 0 ? 'pause_due' : 'grace', daysPastDue: days, graceLeft, holdLeft: null };
  }
  return none;
}

/**
 * What the daily check should do to this row right now: pause a customer whose grace has run out, take
 * down a site whose hold has run out, otherwise nothing. Never deletes anything.
 */
export function lapseChange(site: LapseInput, now: Date): BillingPatch {
  const { stage } = lapseOf(site, now);
  if (stage === 'pause_due') return { status: 'paused', pausedAt: now.toISOString() };
  if (stage === 'takedown_due') return { status: 'taken_down' };
  return {};
}
