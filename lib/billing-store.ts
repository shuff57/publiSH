import { siteStatement } from './site-key-db';
// The few database writes the billing webhook makes (migration 0065). The rules that decide WHAT to
// write are in lib/billing.ts; this only writes a patch, and remembers which Stripe events it has seen.
import type { BillingPatch } from '@/lib/billing';
import type { Db } from '@/lib/trials';

/** A patch field to its column. Only these can ever be written, whatever a patch holds. */
const COLUMNS: Record<keyof BillingPatch, string> = {
  status: 'status',
  plan: 'plan',
  setupPaid: 'setup_paid',
  stripeCustomerId: 'stripe_customer_id',
  stripeSubscriptionId: 'stripe_subscription_id',
  billing: 'billing',
  pastDueSince: 'past_due_since',
  pausedAt: 'paused_at',
  billingEventAt: 'billing_event_at',
  currentPeriodEnd: 'current_period_end',
  billingInterval: 'billing_interval',
  cancelAtPeriodEnd: 'cancel_at_period_end',
};

/** Write a patch to a site's row (made first if the site has none). An empty patch writes nothing. */
export async function applyBillingPatch(db: Db, key: string, patch: BillingPatch, now: Date = new Date()): Promise<void> {
  const fields = (Object.keys(patch) as (keyof BillingPatch)[]).filter((f) => f in COLUMNS);
  if (fields.length === 0) return;
  await siteStatement(db, 'INSERT OR IGNORE INTO hosted_sites (site_key) VALUES (?site)', key).run();
  const values = fields.map((f) => {
    const v = patch[f];
    return typeof v === 'boolean' ? (v ? 1 : 0) : v;
  });
  await siteStatement(db, `UPDATE hosted_sites SET ${fields.map((f) => `${COLUMNS[f]} = ?`).join(', ')}, updated_at = ? WHERE site_key = ?site`, ...values, now.toISOString(), key)
    .run();
}

/** Whether a Stripe event id has been dealt with before (Stripe sends an event again if it hears nothing back in time). */
export async function eventSeen(db: Db, eventId: string): Promise<boolean> {
  return (await db.prepare('SELECT event_id FROM billing_events WHERE event_id = ?').bind(eventId).first<{ event_id: string }>()) !== null;
}

/** Remember an event as dealt with. Called after its change is written, so a crash in between means a retry, never a lost event. */
export async function recordEvent(db: Db, eventId: string): Promise<void> {
  // 0137 rejects implicit timestamps from pre-compatibility handlers. This
  // also protects requests whose legacy UPDATE matched no row after the move.
  await db.prepare('INSERT OR IGNORE INTO billing_events (event_id, received_at) VALUES (?, CURRENT_TIMESTAMP)').bind(eventId).run();
}
