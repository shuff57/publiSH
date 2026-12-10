import { wrapHtml, escapeHtml, type EmailContent, textFooter } from './_layout';
import { site } from '@/lib/site';
import { formatPrice } from '@/lib/utils';
import { formatWhen, formatTime } from '@/lib/zoned-time';
import type { BookingView } from '@/lib/classes';

const BTN = 'display:inline-block; padding:12px 24px; background:#1a1a1a; color:#fff; text-decoration:none; font-size:11px; letter-spacing:0.14em; text-transform:uppercase; font-weight:600;';

/** One line per date: "Saturday, January 9, 10:00 AM to 12:00 PM, online". */
function whenLines(b: BookingView, tz: string): string[] {
  return b.dates.map((d) => `${formatWhen(d.startsAt, tz)} to ${formatTime(d.endsAt, tz)}${d.onlineUrl ? ', online' : ''}`);
}

function money(b: BookingView): string {
  if (!b.amountCents) return 'Free';
  if (b.pay === 'there') return `${formatPrice(b.amountCents / 100)}, paid there`;
  return `${formatPrice((b.amountCents + b.taxCents) / 100)}${b.taxCents ? ` (incl. ${formatPrice(b.taxCents / 100)} tax)` : ''}, paid`;
}

export interface BookingEmailInput {
  booking: BookingView;
  bookingUrl: string;
  tz: string;
}

/** To the person who booked: what, when, where, and their private link (calendar file, online link, cancel). */
export function bookingConfirmation({ booking: b, bookingUrl, tz }: BookingEmailInput): EmailContent {
  const subject = `You’re booked: ${b.cls.name}`;
  const lines = whenLines(b, tz);
  const online = b.dates.some((d) => d.onlineUrl);
  const html = wrapHtml(
    `
    <p style="margin:0 0 16px 0; font-size:15px;">Hi ${escapeHtml(b.name)}, you&rsquo;re booked for <strong>${escapeHtml(b.cls.name)}</strong>: ${b.seats} ${b.seats === 1 ? 'seat' : 'seats'}.</p>
    <ul style="margin:0 0 16px 18px; padding:0; font-size:14px;">${lines.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}</ul>
    ${b.cls.place ? `<p style="margin:0 0 8px 0; font-size:14px;">Where: ${escapeHtml(b.cls.place)}</p>` : ''}
    <p style="margin:0 0 16px 0; font-size:14px;">Price: ${escapeHtml(money(b))}</p>
    ${online ? '<p style="margin:0 0 16px 0; font-size:14px;">The link to join online is on your booking page.</p>' : ''}
    <p style="margin:24px 0 0 0;"><a href="${escapeHtml(bookingUrl)}" style="${BTN}">Your booking</a></p>
    <p style="margin:16px 0 0 0; font-size:12px; color:#666;">Your booking page has a calendar file and a Cancel button. Keep this email: the link is only for you.</p>
    `,
    subject
  );
  const text = [
    `Hi ${b.name}, you're booked for ${b.cls.name}: ${b.seats} ${b.seats === 1 ? 'seat' : 'seats'}.`,
    '',
    ...lines,
    ...(b.cls.place ? [`Where: ${b.cls.place}`] : []),
    `Price: ${money(b)}`,
    ...(online ? ['The link to join online is on your booking page.'] : []),
    '',
    `Your booking (calendar file, cancel): ${bookingUrl}`,
  ].join('\n');
  return { subject, html, text: text + textFooter() };
}

/** To the person whose booking was cancelled, by them or by the owner. */
export function bookingCancelled({ booking: b, tz, byOwner, refunded }: { booking: BookingView; tz: string; byOwner: boolean; refunded: number }): EmailContent {
  const subject = byOwner ? `Cancelled: ${b.cls.name}` : `Your booking is cancelled: ${b.cls.name}`;
  const lines = whenLines(b, tz);
  const why = byOwner ? `We&rsquo;re sorry: ${escapeHtml(site().name)} had to cancel this.` : 'You cancelled this booking, and your seats are free for someone else.';
  const refund = refunded > 0 ? `${formatPrice(refunded / 100)} is on its way back to your card (it can take a few days to show).` : '';
  const html = wrapHtml(
    `
    <p style="margin:0 0 16px 0; font-size:15px;">${why}</p>
    <p style="margin:0 0 8px 0; font-size:14px;"><strong>${escapeHtml(b.cls.name)}</strong></p>
    <ul style="margin:0 0 16px 18px; padding:0; font-size:14px;">${lines.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}</ul>
    ${refund ? `<p style="margin:0 0 16px 0; font-size:14px;">${escapeHtml(refund)}</p>` : ''}
    `,
    subject
  );
  const text = [byOwner ? `We're sorry: ${site().name} had to cancel this.` : 'You cancelled this booking, and your seats are free for someone else.', '', b.cls.name, ...lines, ...(refund ? ['', refund] : [])].join('\n');
  return { subject, html, text: text + textFooter() };
}

/** To the owner: a new booking, or one cancelled by its customer. */
export function bookingAlert({ booking: b, tz, adminUrl, cancelled, refundFailed }: { booking: BookingView; tz: string; adminUrl: string; cancelled?: boolean; refundFailed?: boolean }): EmailContent {
  const subject = `${cancelled ? 'Cancelled' : 'New booking'}: ${b.cls.name} (${b.seats} ${b.seats === 1 ? 'seat' : 'seats'})`;
  const lines = whenLines(b, tz);
  const html = wrapHtml(
    `
    <p style="margin:0 0 16px 0; font-size:15px;">${escapeHtml(b.name)} (${escapeHtml(b.email)}) ${cancelled ? 'cancelled' : 'booked'} ${b.seats} ${b.seats === 1 ? 'seat' : 'seats'} for <strong>${escapeHtml(b.cls.name)}</strong>.</p>
    <ul style="margin:0 0 16px 18px; padding:0; font-size:14px;">${lines.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}</ul>
    ${refundFailed ? '<p style="margin:0 0 16px 0; font-size:14px; color:#b42318;"><strong>The automatic refund failed.</strong> Refund it by hand in Stripe.</p>' : ''}
    <p style="margin:24px 0 0 0;"><a href="${escapeHtml(adminUrl)}" style="${BTN}">See the bookings</a></p>
    `,
    subject
  );
  const text = [`${b.name} (${b.email}) ${cancelled ? 'cancelled' : 'booked'} ${b.seats} for ${b.cls.name}.`, ...lines, ...(refundFailed ? ['', 'The automatic refund failed. Refund it by hand in Stripe.'] : []), '', adminUrl].join('\n');
  return { subject, html, text: text + textFooter() };
}

/** To someone who joined a waiting list: what they wait for, and how to leave it. */
export function waitlistJoined({ className, when, leaveUrl }: { className: string; when: string | null; leaveUrl: string }): EmailContent {
  const subject = `On the waiting list: ${className}`;
  const what = when ? `${className}, ${when}` : className;
  const html = wrapHtml(
    `
    <p style="margin:0 0 16px 0; font-size:15px;">You&rsquo;re on the waiting list for <strong>${escapeHtml(what)}</strong>. If seats free up, we&rsquo;ll email you; the first to book gets them.</p>
    <p style="margin:16px 0 0 0; font-size:12px; color:#666;">Changed your mind? <a href="${escapeHtml(leaveUrl)}" style="color:#666;">Leave the waiting list</a>.</p>
    `,
    subject
  );
  return { subject, html, text: [`You're on the waiting list for ${what}. If seats free up, we'll email you; the first to book gets them.`, '', `Leave the waiting list: ${leaveUrl}`].join('\n') + textFooter() };
}

/** Seats came free for someone on the waiting list. */
export function waitlistSeat({ className, when, bookUrl, seats }: { className: string; when: string | null; bookUrl: string; seats: number }): EmailContent {
  const subject = `A seat is free: ${className}`;
  const what = when ? `${className}, ${when}` : className;
  const html = wrapHtml(
    `
    <p style="margin:0 0 16px 0; font-size:15px;">Good news: ${seats === 1 ? 'a seat is' : 'seats are'} free for <strong>${escapeHtml(what)}</strong>. Whoever books first gets ${seats === 1 ? 'it' : 'them'}.</p>
    <p style="margin:24px 0 0 0;"><a href="${escapeHtml(bookUrl)}" style="${BTN}">Book now</a></p>
    `,
    subject
  );
  return { subject, html, text: [`Seats are free for ${what}. Whoever books first gets them.`, '', `Book now: ${bookUrl}`].join('\n') + textFooter() };
}
