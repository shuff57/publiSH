import { getD1 } from '@/lib/db';
import { requireAdmin } from '@/lib/auth/guards';
import { fail, guardWrite, idParam, ok, readJson } from '@/lib/admin-api';
import { adminGetClass, book, bookingById, cancelBooking } from '@/lib/classes';
import { cancelWithRefund } from '@/lib/class-payments';
import { csvCell } from '@/lib/newsletter';
import { sendBookingCancelled, sendBookingConfirmation } from '@/lib/email/send';
import { tellWaitlist } from '@/lib/class-notify';
import { siteTimeZone } from '@/lib/site';
import { formatWhen } from '@/lib/zoned-time';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };

// GET: everyone booked, as CSV. POST: the owner books someone (phone or walk-in; pay there), past the
// seat limit only with { force: true }. DELETE { bookingId }: the owner cancels one booking.
export async function GET(_req: Request, { params }: Ctx) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.res;
  const id = await idParam(params);
  const c = id ? await adminGetClass(getD1(), id) : null;
  if (!c) return fail('Not found', 404);
  const tz = siteTimeZone();
  const when = new Map(c.dates.map((d) => [d.id, formatWhen(d.startsAt, tz, { year: true })]));
  const rows = [['date', 'name', 'email', 'phone', 'people', 'status', 'paid', 'note']];
  for (const b of c.bookings) rows.push([b.dateId ? when.get(b.dateId) ?? '' : 'All days', b.name, b.email, b.phone ?? '', String(b.seats), b.status, b.pay === 'online' ? 'online' : 'there', b.note ?? '']);
  return new Response('﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n', {
    headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${c.slug}-bookings.csv"`, 'Cache-Control': 'no-store' },
  });
}

export async function POST(req: Request, { params }: Ctx) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const id = await idParam(params);
  if (!id) return fail('Not found', 404);
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const b = (json.body ?? {}) as Record<string, unknown>;
  const db = getD1();
  const r = await book(
    db,
    { classId: id, dateId: b.dateId == null ? null : Number(b.dateId), seats: Number(b.seats ?? 1), name: String(b.name ?? ''), email: String(b.email ?? ''), phone: String(b.phone ?? ''), note: String(b.note ?? '') },
    { source: 'owner', force: b.force === true }
  );
  if (!r.ok) return fail(r.error, r.status);
  // They get the same confirmation (their private link: calendar file, online link, cancel).
  if (b.notify !== false) {
    const view = await bookingById(db, r.id);
    if (view) await sendBookingConfirmation(view, r.token).catch((err) => console.error('[classes] confirmation failed', err));
  }
  return ok({ id: r.id });
}

export async function DELETE(req: Request, { params }: Ctx) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  if (!(await idParam(params))) return fail('Not found', 404);
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const db = getD1();
  const r = await cancelBooking(db, Number((json.body as { bookingId?: unknown } | null)?.bookingId), { byOwner: true });
  if (!r.ok) return fail(r.error);
  const refund = await cancelWithRefund(db, r.booking, { wasPaid: r.wasPaid, byOwner: true });
  await sendBookingCancelled(r.booking, { byOwner: true, refunded: refund.refunded, refundFailed: refund.failed }).catch((err) => console.error('[classes] cancel email failed', err));
  await tellWaitlist(db, r.booking);
  return ok({ cancelled: true, refunded: refund.refunded, refundFailed: refund.failed });
}

/** Finish a failed cancellation refund without cancelling the booking or notifying its waitlist again. */
export async function PATCH(req: Request, { params }: Ctx) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const classId = await idParam(params);
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const { bookingId } = (json.body ?? {}) as { bookingId?: number };
  if (!classId || !Number.isSafeInteger(bookingId) || !bookingId || bookingId <= 0) return fail('Invalid booking');
  const db = getD1();
  const failed = await db.prepare(`SELECT id FROM bookings
    WHERE id = ? AND class_id = ? AND status = 'cancelled' AND pay = 'online' AND refund_failed = 1`)
    .bind(bookingId, classId).first();
  const booking = failed ? await bookingById(db, bookingId) : null;
  if (!booking) return fail('This booking has no failed refund to finish.', 409);
  const refund = await cancelWithRefund(db, booking, { wasPaid: true, byOwner: true });
  if (refund.failed) return fail('The refund is still unresolved. Reconcile it in Stripe before retrying.', 502);
  return ok({ refunded: refund.refunded });
}
