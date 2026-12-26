// A class pass closed because a bank dispute on its payment was lost (lib/class-passes.ts recordPassDispute): its
// bookings for classes not yet begun are cancelled with it, so its holder doesn't keep seats the payment no longer
// covers. Each is cancelled as by the client (the class counts as used on the closed pass; nothing to refund, as a pass
// booking costs nothing), its holder is told why, and the waiting list hears of the seats. A client's refund of a pass
// keeps its bookings (the client chose it), and so does an open dispute: only a lost one cancels them, whether the pass
// was still active (it closes) or already refunded (owner decision, 2026-12-13: the bank took the payment back too).
import { cancelBooking } from './classes';
import { sendBookingCancelled } from './email/send';
import { tellWaitlist } from './class-notify';
import { toSql } from './zoned-time';

/**
 * Cancels the not-yet-begun bookings of the pass paid with this payment, once a dispute on it is lost (the pass closed
 * by it, or refunded before it). Returns
 * how many it cancelled. Safe to repeat (Stripe resends): a booking already cancelled is left, and told nothing again.
 * A database error throws (the webhook answers 500, so Stripe sends it again).
 */
export async function cancelLostDisputeBookings(db: D1Database, paymentIntentId: string, now = new Date()): Promise<number> {
  const { results } = await db
    .prepare(
      `SELECT b.id FROM bookings b JOIN class_passes p ON p.id = b.pass_id JOIN class_dates d ON d.id = b.date_id
        WHERE p.payment_intent_id = ? AND p.status IN ('closed', 'refunded') AND b.status = 'booked' AND d.starts_at > ?
          AND EXISTS (SELECT 1 FROM class_pass_disputes x WHERE x.payment_intent_id = p.payment_intent_id AND x.status = 'lost')
        ORDER BY d.starts_at`
    )
    .bind(paymentIntentId, toSql(now))
    .all<{ id: number }>();
  let n = 0;
  for (const r of results ?? []) {
    const c = await cancelBooking(db, r.id, { byOwner: true, passReason: 'pass closed', now });
    if (!c.ok) continue;
    n++;
    await sendBookingCancelled(c.booking, { byOwner: true, refunded: 0, refundFailed: false }).catch((err) =>
      console.error('[class-passes] cancel email failed', err instanceof Error ? err.message : err)
    );
    await tellWaitlist(db, c.booking).catch((err) => console.error('[class-passes] waiting list not told', err instanceof Error ? err.message : err));
  }
  return n;
}
