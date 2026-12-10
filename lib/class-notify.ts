// After seats come free (a booking cancelled): tell the first person on the waiting list whose seats
// now fit (lib/classes.ts nextInLine). Never fails the cancellation it follows.
import { nextInLine, type BookingView } from './classes';
import { sendWaitlistSeat } from './email/send';
import { siteTimeZone } from './site';
import { formatWhen } from './zoned-time';

export async function tellWaitlist(db: D1Database, b: BookingView): Promise<void> {
  try {
    const dateId = b.cls.kind === 'class' ? (b.dates[0]?.id ?? null) : null;
    const next = await nextInLine(db, b.cls.id, dateId);
    if (!next) return;
    await sendWaitlistSeat(next.email, next.cls.name, next.cls.slug, next.date ? formatWhen(next.date.startsAt, siteTimeZone()) : null, next.seats);
  } catch (err) {
    console.error('[classes] waitlist notice failed', err);
  }
}
