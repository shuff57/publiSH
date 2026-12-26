import { NextResponse } from 'next/server';
import { getD1 } from '@/lib/db';
import { fail, guardWrite, idParam, ok, readJson } from '@/lib/admin-api';
import { siteTimeZone } from '@/lib/site';
import { plainDay, plainHours } from '@/lib/class-words';
import { addDate, addWeeklyDates, cancelCourse, cancelDate, setDateLink, type DateInput } from '@/lib/classes';
import { cancelWithRefund } from '@/lib/class-payments';
import { sendBookingCancelled } from '@/lib/email/send';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };

// POST: adds a date { start, end, onlineUrl } on the site's clock; with { weeks } above 1, the same every week. PATCH { dateId, onlineUrl }: changes
// its online link. DELETE { dateId } cancels a date, or { course: true } a whole course: everyone
// booked is told, and paid bookings are refunded in full.
export async function POST(req: Request, { params }: Ctx) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const id = await idParam(params);
  if (!id) return fail('Not found', 404);
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const tz = siteTimeZone();
  const body = (json.body ?? {}) as DateInput & { weeks?: unknown };
  if (body.weeks !== undefined && body.weeks !== 1) {
    const w = await addWeeklyDates(getD1(), id, body, body.weeks, tz);
    if (!w.ok) return NextResponse.json({ success: false, error: w.error, field: w.field }, { status: 400 });
    return ok({ added: w.added.length, skipped: w.skipped });
  }
  const r = await addDate(getD1(), id, body, tz);
  if (!r.ok) return NextResponse.json({ success: false, error: r.error, field: r.field }, { status: 400 });
  return ok({ id: r.id, when: `${plainDay(r.startsAt, tz)}, ${plainHours(r.startsAt, r.endsAt, tz)}` });
}

export async function PATCH(req: Request, { params }: Ctx) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  if (!(await idParam(params))) return fail('Not found', 404);
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const b = (json.body ?? {}) as { dateId?: unknown; onlineUrl?: unknown };
  const done = await setDateLink(getD1(), Number(b.dateId), String(b.onlineUrl ?? ''));
  return done ? ok({ saved: true }) : fail('Copy the whole link. It starts with https://');
}

export async function DELETE(req: Request, { params }: Ctx) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const id = await idParam(params);
  if (!id) return fail('Not found', 404);
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const b = (json.body ?? {}) as { dateId?: unknown; course?: unknown };
  const db = getD1();
  const cancelled = b.course === true ? await cancelCourse(db, id) : await cancelDate(db, Number(b.dateId));
  let failed = 0;
  for (const c of cancelled) {
    const refund = await cancelWithRefund(db, c.booking, { wasPaid: c.wasPaid, byOwner: true });
    if (refund.failed) failed++;
    await sendBookingCancelled(c.booking, { byOwner: true, refunded: refund.refunded, refundFailed: refund.failed }).catch((err) => console.error('[classes] cancel email failed', err));
  }
  return ok({ cancelled: cancelled.length, refundsFailed: failed });
}
