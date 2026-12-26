import { getD1 } from '@/lib/db';
import { limitByIp } from '@/lib/rate-limit';
import { isSameOrigin } from '@/lib/same-origin';
import { bookingByToken, moveBooking } from '@/lib/classes';
import { bookingsOpen } from '@/lib/class-booking-open';
import { sendBookingMoved } from '@/lib/email/send';
import { tellWaitlist } from '@/lib/class-notify';

export const dynamic = 'force-dynamic';

// POST /api/booking/<token>/move  form: date. "Move my booking" on the private booking page: another open day of the same
// class, taken and the old one given up in one step (lib/classes.ts moveBooking). Emails the person and the owner, tells
// the old day's waiting list, and goes back to the booking page.
export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  if (!isSameOrigin(req)) return new Response('Forbidden', { status: 403 });
  const limited = await limitByIp(req, 'bookingLink', 'plain');
  if (limited) return limited;
  const { token } = await params;
  const db = getD1();
  const back = (q: string) => new Response(null, { status: 303, headers: { Location: `/booking/${encodeURIComponent(token)}?${q}` } });
  const no = (error: string) => back(`day=1&error=${encodeURIComponent(error)}`);
  const b = await bookingByToken(db, token);
  if (!b) return back('error=gone');
  if (!(await bookingsOpen(db))) return no('Booking is closed right now. Your booking has not changed.');
  const date = await req.formData().then((f) => Number(f.get('date')), () => 0);
  if (!Number.isInteger(date) || date < 1) return no('Pick a day.');
  const r = await moveBooking(db, b.id, date);
  if (!r.ok) return no(r.error);
  // Pressed twice: it moved the first time, and that sent the emails.
  if (r.from) {
    await sendBookingMoved(r.booking, r.from, token).catch((err) => console.error('[classes] move email failed', err));
    await tellWaitlist(db, { ...r.booking, dates: [r.from] });
  }
  return back('moved=1');
}
