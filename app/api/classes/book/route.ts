import { NextResponse } from 'next/server';
import { getD1 } from '@/lib/db';
import { isSameOrigin } from '@/lib/same-origin';
import { checkRateLimit, clientIp, isRateLimited, limitByIp } from '@/lib/rate-limit';
import { isOpenPreview } from '@/lib/preview';
import { getShopStatus } from '@/lib/go-live';
import { site } from '@/lib/site';
import { book, bookingById } from '@/lib/classes';
import { classesPolicy } from '@/lib/classes-policy';
import { sendBookingConfirmation } from '@/lib/email/send';
import { markBookingPaid, startBookingPayment, type BookingGift } from '@/lib/class-payments';
import { GIFT_CARDS_SELLABLE } from '@/lib/gift-cards';
import { checkGiftCode } from '@/lib/gift-code-check';
import { isExpired } from '@/lib/gift-redeem';
import { saveClassTick } from '@/lib/cart-reminders';
import type { ApiResponse } from '@/lib/types';
import { passesUsable } from '@/lib/class-passes';
import { holdPass, passForCode, passProblem, type PassTarget } from '@/lib/class-pass-booking';
import type { PassRow } from '@/lib/class-passes';

export const dynamic = 'force-dynamic';

const no = (error: string, status: number) => NextResponse.json<ApiResponse<never>>({ success: false, error }, { status });

// POST /api/classes/book  body: { classId, dateId?, seats, name, email, phone?, note?, website?, remind?, passCode? }
// `passCode`: book with a class pass (lib/class-pass-booking.ts) instead of paying: the code and this email must be the
// pass's. A code and email that don't match answer the same whatever the reason, and count against the address (passMiss).
// `remind`: the unticked "Email me a reminder if I don't finish" box was ticked (lib/cart-reminders.ts). Kept only with a
// booking that waits for an online payment, and only while the client has switched cart reminders on.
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

  // A booking is paid with a class pass or a gift card (or a card), never a pass and a gift card at once.
  if (typeof b.giftCode === 'string' && b.giftCode.trim() && typeof b.passCode === 'string' && b.passCode.trim())
    return no('Book with a class pass or a gift card, not both.', 422);
  // A gift card (lib/gift-redeem.ts), checked before anything is booked: it pays what it holds of an online payment.
  let gift: BookingGift | null = null;
  if (typeof b.giftCode === 'string' && b.giftCode.trim()) {
    if (!GIFT_CARDS_SELLABLE || site().noShop) return no('Gift cards can’t be used here.', 422);
    const found = await checkGiftCode(db, req, b.giftCode);
    if (!found.ok) return no(found.error, found.status === 429 ? 429 : 422);
    if (isExpired(found.card)) return no(`This promotional gift card expired on ${found.card.expiresAt}.`, 422);
    // What can be spent now (money bought onto it in the last hour waits), as at checkout.
    if (found.card.spendableCents <= 0)
      return no(found.card.balanceCents > 0 ? 'This gift card can be used an hour after it was bought. Please try again soon.' : 'This gift card has nothing left on it.', 422);
    gift = { cardId: found.card.id, last4: found.card.last4, balanceCents: found.card.spendableCents };
  }

  // A class pass: its holder is checked before anything is booked, and its rules again as it is held.
  let pass: PassRow | null = null;
  let target: PassTarget | null = null;
  if (typeof b.passCode === 'string' && b.passCode.trim()) {
    if (!(await passesUsable(db))) return no('Class passes aren’t used here.', 409);
    const ip = clientIp(req);
    if (ip && !(await isRateLimited(db, 'passMiss', ip)).allowed) return no('Too many pass codes that didn’t match. Please try again in an hour.', 429);
    try {
      pass = await passForCode(db, b.passCode, b.email);
    } catch (err) {
      console.error('[class-passes] pass lookup failed', err instanceof Error ? err.message : err);
      return no('Something went wrong checking the pass. Please try again.', 500);
    }
    if (!pass) {
      if (ip) await checkRateLimit(db, 'passMiss', ip);
      return no('That pass code and email don’t match a pass. Use the email the pass was bought with.', 403);
    }
    const cls = await db.prepare('SELECT id, kind, price_cents FROM classes WHERE id = ? AND archived_at IS NULL').bind(Number(b.classId)).first<{ id: number; kind: 'class' | 'course'; price_cents: number }>();
    if (!cls) return no('That class is not open for booking.', 404);
    const date = b.dateId == null ? null : await db.prepare('SELECT id, starts_at, ends_at FROM class_dates WHERE id = ? AND class_id = ?').bind(Number(b.dateId), cls.id).first<{ id: number; starts_at: string; ends_at: string }>();
    target = { classId: cls.id, kind: cls.kind, priceCents: cls.price_cents, dateId: date?.id ?? null, startsAt: date?.starts_at ?? null, endsAt: date?.ends_at ?? null, seats: Math.floor(Number(b.seats ?? 1)) };
    const why = await passProblem(db, pass, target);
    if (why) return no(why, 409);
  }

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
  if (pass && target) {
    // Booked with the pass, or not at all: if the pass couldn't hold it after all (used meanwhile), or the hold failed,
    // the booking goes (it never left its payment wait, so it holds no seats for long either way).
    const drop = () => db.prepare(`UPDATE bookings SET status = 'cancelled', cancelled_at = CURRENT_TIMESTAMP WHERE id = ? AND pass_id IS NULL`).bind(r.id).run();
    let held: boolean;
    try {
      held = await holdPass(db, pass.id, r.id, target);
    } catch (err) {
      console.error('[class-passes] hold failed', err instanceof Error ? err.message : err);
      await drop().catch(() => null);
      return no('Something went wrong booking with this pass. Please try again.', 500);
    }
    if (!held) {
      await drop();
      return no('This pass can’t book that any more. Please refresh the page and try again.', 409);
    }
    const view = await bookingById(db, r.id);
    if (view) await sendBookingConfirmation(view, r.token).catch((err) => console.error('[classes] confirmation failed', err));
    await classesPolicy(db, true);
    return NextResponse.json<ApiResponse<{ token: string; status: string }>>({ success: true, data: { token: r.token, status: 'booked' } }, { status: 201 });
  }
  // Paying online: the seats are held while the card is paid on the same page (lib/class-payments.ts).
  if (r.status === 'pending_payment') {
    const pay = await startBookingPayment(db, r.id, r.token, gift);
    if (!pay.ok) return no(pay.error, pay.status);
    // The gift card paid it all: booked now, and confirmed like any paid booking.
    if (pay.paidByGiftCard) {
      const done = await markBookingPaid(db, r.id);
      if (done?.token) await sendBookingConfirmation(done.booking, done.token).catch((err) => console.error('[classes] confirmation failed', err));
      await classesPolicy(db, true);
      return NextResponse.json<ApiResponse<{ token: string; status: string; giftCents?: number; paidByGiftCard: true }>>(
        { success: true, data: { token: r.token, status: 'booked', giftCents: pay.giftCents, paidByGiftCard: true } },
        { status: 201 }
      );
    }
    if (b.remind === true) {
      await saveClassTick(db, { bookingId: r.id, classId: r.cls.id, dateId: b.dateId == null ? null : Number(b.dateId), seats: Number(b.seats ?? 1), email: String(b.email ?? '') }).catch(() => false);
    }
    await classesPolicy(db, true);
    return NextResponse.json<ApiResponse<{ token: string; status: string; clientSecret: string; taxCents: number; totalCents: number; giftCents?: number }>>(
      { success: true, data: { token: r.token, status: r.status, clientSecret: pay.clientSecret, taxCents: pay.taxCents, totalCents: pay.totalCents, giftCents: pay.giftCents } },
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
