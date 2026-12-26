import { getD1 } from '@/lib/db';
import { limitByIp } from '@/lib/rate-limit';
import { bookingByToken, cancelBooking } from '@/lib/classes';
import { cancelWithRefund } from '@/lib/class-payments';
import { sendBookingCancelled } from '@/lib/email/send';
import { canSendEmail } from '@/lib/email/transport';
import { tellWaitlist } from '@/lib/class-notify';

export const dynamic = 'force-dynamic';

// POST /api/booking/<token>/cancel: the Cancel button on the private booking page. Frees the seats,
// refunds a paid booking before the class's cut-off (lib/class-payments.ts), emails the person and the
// owner, and goes back to the booking page.
export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const limited = await limitByIp(req, 'bookingLink', 'plain');
  if (limited) return limited;
  const { token } = await params;
  const db = getD1();
  const back = (q: string) => new Response(null, { status: 303, headers: { Location: `/booking/${encodeURIComponent(token)}?${q}` } });
  const b = await bookingByToken(db, token);
  if (!b) return back('error=gone');
  const r = await cancelBooking(db, b.id);
  if (!r.ok) return back(`error=${encodeURIComponent(r.error)}`);
  const refund = await cancelWithRefund(db, r.booking, { wasPaid: r.wasPaid });
  // The page says "We sent an email" only when one went.
  const mail = await sendBookingCancelled(r.booking, { byOwner: false, refunded: refund.refunded, refundFailed: refund.failed }).catch((err) => console.error('[classes] cancel email failed', err));
  await tellWaitlist(db, r.booking);
  return back(mail?.success && canSendEmail() ? 'cancelled=1&mailed=1' : 'cancelled=1');
}
