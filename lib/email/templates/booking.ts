import { wrapHtml, escapeHtml, type EmailContent, textFooter } from './_layout';
import { site } from '@/lib/site';
import { formatPrice } from '@/lib/utils';
import { formatDay, formatSpan } from '@/lib/zoned-time';
import { canMove, type BookingView, type ClassDate } from '@/lib/classes';

const BTN = 'display:inline-block; padding:12px 24px; background:#1a1a1a; color:#fff; text-decoration:none; font-size:11px; letter-spacing:0.14em; text-transform:uppercase; font-weight:600;';

/** One line per date: "Saturday, January 9, 10 AM to noon, online". */
function whenLines(b: Pick<BookingView, 'dates'>, tz: string): string[] {
  return b.dates.map((d) => `${formatDay(d.startsAt, tz)}, ${formatSpan(d.startsAt, d.endsAt, tz)}${d.onlineUrl ? ', online' : ''}`);
}

function money(b: BookingView, giftCents = 0): string {
  if (b.passId) return 'With your class pass';
  if (!b.amountCents) return 'Free';
  if (b.pay === 'there') return `${formatPrice(b.amountCents / 100)}, paid there`;
  // A gift card part (lib/gift-redeem.ts): how much of it the card paid.
  const gift = giftCents > 0 ? `, ${formatPrice(giftCents / 100)} of it by gift card` : '';
  return `${formatPrice((b.amountCents + b.taxCents) / 100)}${b.taxCents ? ` (incl. ${formatPrice(b.taxCents / 100)} tax)` : ''}, paid${gift}`;
}

export interface BookingEmailInput {
  booking: BookingView;
  bookingUrl: string;
  tz: string;
  /** What a gift card paid of it, in cents. */
  giftCents?: number;
}

/** To the person who booked: what, when, where, and their private link (calendar file, online link, cancel). */
export function bookingConfirmation({ booking: b, bookingUrl, tz, giftCents = 0 }: BookingEmailInput): EmailContent {
  const subject = `You’re booked: ${b.cls.name}`;
  const lines = whenLines(b, tz);
  const online = b.dates.some((d) => d.onlineUrl);
  const [see, what] = canMove(b) ? ['See, change or cancel', 'add it to your calendar, change the day or cancel'] : ['See or cancel', 'add it to your calendar or cancel'];
  const html = wrapHtml(
    `
    <p style="margin:0 0 16px 0; font-size:15px;">Hi ${escapeHtml(b.name)}, you&rsquo;re booked for <strong>${escapeHtml(b.cls.name)}</strong>: ${b.seats} ${b.seats === 1 ? 'place' : 'places'}.</p>
    <ul style="margin:0 0 16px 18px; padding:0; font-size:14px;">${lines.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}</ul>
    ${b.cls.place ? `<p style="margin:0 0 8px 0; font-size:14px;">Where: ${escapeHtml(b.cls.place)}</p>` : ''}
    <p style="margin:0 0 16px 0; font-size:14px;">Price: ${escapeHtml(money(b, giftCents))}</p>
    ${online ? '<p style="margin:0 0 16px 0; font-size:14px;">The link to join online is on your booking page.</p>' : ''}
    <p style="margin:24px 0 0 0;"><a href="${escapeHtml(bookingUrl)}" style="${BTN}">${see}</a></p>
    <p style="margin:16px 0 0 0; font-size:12px; color:#666;">There you can ${what}. Keep this email: the link is only for you.</p>
    `,
    subject
  );
  const text = [
    `Hi ${b.name}, you're booked for ${b.cls.name}: ${b.seats} ${b.seats === 1 ? 'place' : 'places'}.`,
    '',
    ...lines,
    ...(b.cls.place ? [`Where: ${b.cls.place}`] : []),
    `Price: ${money(b, giftCents)}`,
    ...(online ? ['The link to join online is on your booking page.'] : []),
    '',
    `${see}: ${bookingUrl}`,
  ].join('\n');
  return { subject, html, text: text + textFooter() };
}

/** After a booking moved to another day: to its person (with their link), or to the owner (`adminUrl`). */
export function bookingMoved({ booking: b, from, tz, bookingUrl, adminUrl }: { booking: BookingView; from: ClassDate; tz: string } & ({ bookingUrl: string; adminUrl?: undefined } | { adminUrl: string; bookingUrl?: undefined })): EmailContent {
  const day = formatDay(b.dates[0].startsAt, tz);
  const [now] = whenLines(b, tz);
  const [old] = whenLines({ dates: [{ ...from, onlineUrl: null }] }, tz);
  const places = `${b.seats} ${b.seats === 1 ? 'place' : 'places'}`;
  const subject = bookingUrl ? `Your booking moved to ${day}: ${b.cls.name}` : `Moved to ${day}: ${b.cls.name} (${places})`;
  const said = bookingUrl ? `Hi ${b.name}, your booking for ${b.cls.name} moved to ${day}: ${places}.` : `${b.name} (${b.email}) moved ${places} for ${b.cls.name} to another day.`;
  const online = bookingUrl && b.dates[0].onlineUrl ? 'The link to join online is on your booking page.' : '';
  const calendar = bookingUrl ? 'Is the old day in your calendar? Take it out, and add the new one from your booking page.' : '';
  const facts = [`New day: ${now}`, `Before: ${old}`, ...(bookingUrl && b.cls.place ? [`Where: ${b.cls.place}`] : [])];
  const [url, button] = bookingUrl ? [bookingUrl, 'See, change or cancel'] : [adminUrl!, 'See the bookings'];
  const html = wrapHtml(
    `
    <p style="margin:0 0 16px 0; font-size:15px;">${escapeHtml(said)}</p>
    <ul style="margin:0 0 16px 18px; padding:0; font-size:14px;">${facts.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}</ul>
    ${[online, calendar].filter(Boolean).map((l) => `<p style="margin:0 0 16px 0; font-size:14px;">${l}</p>`).join('')}
    <p style="margin:24px 0 0 0;"><a href="${escapeHtml(url)}" style="${BTN}">${button}</a></p>
    `,
    subject
  );
  const text = [said, '', ...facts, ...[online, calendar].filter(Boolean), '', `${button}: ${url}`].join('\n');
  return { subject, html, text: text + textFooter() };
}

/** To the person whose booking was cancelled, by them or by the owner. */
export function bookingCancelled({ booking: b, tz, byOwner, refunded }: { booking: BookingView; tz: string; byOwner: boolean; refunded: number }): EmailContent {
  const subject = byOwner ? `Cancelled: ${b.cls.name}` : `Your booking is cancelled: ${b.cls.name}`;
  const lines = whenLines(b, tz);
  // A booking made with a class pass that has since closed (lib/class-pass-close.ts) is cancelled with it.
  const passClosed = byOwner && b.passSettle === 'pass closed';
  const whyText = passClosed
    ? 'This booking was made with a class pass that is now closed, so it is cancelled and its places are free for someone else.'
    : byOwner
      ? `We're sorry: ${site().name} had to cancel this.`
      : 'You cancelled this booking, and your places are free for someone else.';
  const why = passClosed || !byOwner ? escapeHtml(whyText) : `We&rsquo;re sorry: ${escapeHtml(site().name)} had to cancel this.`;
  const refund =
    refunded > 0
      ? `${formatPrice(refunded / 100)} is on its way back to your card (it can take a few days to show).`
      : b.passSettle === 'released' || b.passSettle === 'given back'
        ? 'It doesn’t count against your class pass.'
        : b.passSettle === 'used'
          ? `It was less than ${b.cls.cancelHours} hours before the class, so it counts as used on your class pass.`
          : b.passSettle === 'pass inactive'
            ? 'Your class pass is no longer active, so this doesn’t change it.'
            : '';
  const html = wrapHtml(
    `
    <p style="margin:0 0 16px 0; font-size:15px;">${why}</p>
    <p style="margin:0 0 8px 0; font-size:14px;"><strong>${escapeHtml(b.cls.name)}</strong></p>
    <ul style="margin:0 0 16px 18px; padding:0; font-size:14px;">${lines.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}</ul>
    ${refund ? `<p style="margin:0 0 16px 0; font-size:14px;">${escapeHtml(refund)}</p>` : ''}
    `,
    subject
  );
  const text = [whyText, '', b.cls.name, ...lines, ...(refund ? ['', refund] : [])].join('\n');
  return { subject, html, text: text + textFooter() };
}

/** To the owner: a new booking, or one cancelled by its customer. */
export function bookingAlert({ booking: b, tz, adminUrl, cancelled, refundFailed }: { booking: BookingView; tz: string; adminUrl: string; cancelled?: boolean; refundFailed?: boolean }): EmailContent {
  const subject = `${cancelled ? 'Cancelled' : 'New booking'}: ${b.cls.name} (${b.seats} ${b.seats === 1 ? 'place' : 'places'})`;
  const lines = whenLines(b, tz);
  const html = wrapHtml(
    `
    <p style="margin:0 0 16px 0; font-size:15px;">${escapeHtml(b.name)} (${escapeHtml(b.email)}) ${cancelled ? 'cancelled' : 'booked'} ${b.seats} ${b.seats === 1 ? 'place' : 'places'} for <strong>${escapeHtml(b.cls.name)}</strong>.</p>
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
    <p style="margin:0 0 16px 0; font-size:15px;">You&rsquo;re on the waiting list for <strong>${escapeHtml(what)}</strong>. If there is room again, we&rsquo;ll email you. The first to book gets it.</p>
    <p style="margin:16px 0 0 0; font-size:12px; color:#666;">Changed your mind? <a href="${escapeHtml(leaveUrl)}" style="color:#666;">Leave the waiting list</a>.</p>
    `,
    subject
  );
  return { subject, html, text: [`You're on the waiting list for ${what}. If there is room again, we'll email you. The first to book gets it.`, '', `Leave the waiting list: ${leaveUrl}`].join('\n') + textFooter() };
}

/** Seats came free for someone on the waiting list. */
export function waitlistSeat({ className, when, bookUrl, seats }: { className: string; when: string | null; bookUrl: string; seats: number }): EmailContent {
  const subject = `There is room now: ${className}`;
  const what = when ? `${className}, ${when}` : className;
  const html = wrapHtml(
    `
    <p style="margin:0 0 16px 0; font-size:15px;">Good news: ${seats === 1 ? 'a place is' : 'places are'} free for <strong>${escapeHtml(what)}</strong>. Whoever books first gets ${seats === 1 ? 'it' : 'them'}.</p>
    <p style="margin:24px 0 0 0;"><a href="${escapeHtml(bookUrl)}" style="${BTN}">Book now</a></p>
    `,
    subject
  );
  return { subject, html, text: [`There is room in ${what}. Whoever books first gets it.`, '', `Book now: ${bookUrl}`].join('\n') + textFooter() };
}
