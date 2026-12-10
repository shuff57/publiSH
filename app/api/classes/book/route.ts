import { NextResponse } from 'next/server';
import { getD1 } from '@/lib/db';
import { isSameOrigin } from '@/lib/same-origin';
import { limitByIp } from '@/lib/rate-limit';
import { isOpenPreview } from '@/lib/preview';
import { getShopStatus } from '@/lib/go-live';
import { site } from '@/lib/site';
import { book, bookingById } from '@/lib/classes';
import { classesPolicy } from '@/lib/classes-policy';
import { sendBookingConfirmation } from '@/lib/email/send';
import { startBookingPayment } from '@/lib/class-payments';
import type { ApiResponse } from '@/lib/types';

export const dynamic = 'force-dynamic';

const no = (error: string, status: number) => NextResponse.json<ApiResponse<never>>({ success: false, error }, { status });

// POST /api/classes/book  body: { classId, dateId?, seats, name, email, phone?, note?, website? }
// Books seats on a class date or a course (lib/classes.ts). `website` is a field people never see:
// a bot that fills it in gets the same answer and books nothing.
export async function POST(req: Request) {
  if (!site().classes) return no('Not found', 404);
  if (!isSameOrigin(req)) return no('Forbidden', 403);
  if (isOpenPreview() || site().showcase) return no('This is a preview: booking starts working when the site launches.', 409);
  const db = getD1();
  if (!(await getShopStatus(db)).live) return no('Booking opens when the site goes live.', 409);
  const limited = await limitByIp(req, 'booking');
  if (limited) return limited;

  let b: Record<string, unknown>;
  try {
    b = (await req.json()) as Record<string, unknown>;
  } catch {
    return no('Invalid JSON body', 400);
  }
  if (typeof b.website === 'string' && b.website.trim()) return no('Something went wrong. Please try again.', 400);

  const r = await book(db, {
    classId: Number(b.classId),
    dateId: b.dateId == null ? null : Number(b.dateId),
    seats: Number(b.seats ?? 1),
    name: String(b.name ?? ''),
    email: String(b.email ?? ''),
    phone: typeof b.phone === 'string' ? b.phone : '',
    note: typeof b.note === 'string' ? b.note : '',
  });
  if (!r.ok) return no(r.error, r.status);
  // Paying online: the seats are held while the card is paid on the same page (lib/class-payments.ts).
  if (r.status === 'pending_payment') {
    const pay = await startBookingPayment(db, r.id, r.token);
    if (!pay.ok) return no(pay.error, pay.status);
    await classesPolicy(db, true);
    return NextResponse.json<ApiResponse<{ token: string; status: string; clientSecret: string; taxCents: number; totalCents: number }>>(
      { success: true, data: { token: r.token, status: r.status, clientSecret: pay.clientSecret, taxCents: pay.taxCents, totalCents: pay.totalCents } },
      { status: 201 }
    );
  }
  if (r.status === 'booked') {
    const view = await bookingById(db, r.id);
    if (view) await sendBookingConfirmation(view, r.token).catch((err) => console.error('[classes] confirmation failed', err));
    await classesPolicy(db, true);
  }
  return NextResponse.json<ApiResponse<{ token: string; status: string }>>({ success: true, data: { token: r.token, status: r.status } }, { status: 201 });
}
