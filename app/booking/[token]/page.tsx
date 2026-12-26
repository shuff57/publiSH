import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getD1 } from '@/lib/db';
import { beforeCutoff, bookingByToken, canMove, daysToMoveTo, firstStart } from '@/lib/classes';
import { syncBookingPayment } from '@/lib/class-payments';
import { bookingsOpen } from '@/lib/class-booking-open';
import { sendBookingConfirmation } from '@/lib/email/send';
import { site, siteTimeZone } from '@/lib/site';
import { contactPathOf } from '@/lib/contact-path';
import { formatPrice } from '@/lib/utils';
import { KeepBooking } from '@/components/MyBookings';
import { orderGift } from '@/lib/gift-redeem';
import { directionsHref } from '@/lib/visit';
import { formatDay, formatSpan, formatWhen, toSql } from '@/lib/zoned-time';
import { beforeYouCome, isShortDescription, whoCanCome } from '@/lib/class-words';
import CancelBox from './CancelBox';
import MoveDay from './MoveDay';
import styles from '../../classes/classes.module.css';

// The private page behind a booking's link (emailed when it was made): the dates, the online link if
// there is one, a calendar file, and Cancel. Never indexed.
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Your booking', robots: { index: false, follow: false } };

/** The hours stay on one line; a class that ends on another day is too long for that. */
const Hours = ({ text }: { text: string }) => <span className={text.includes(',') ? undefined : 'on-one-line'}>{text}</span>;

export default async function BookingPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { token } = await params;
  const q = await searchParams;
  const db = getD1();
  let b = await bookingByToken(db, token);
  if (!b) notFound();
  // Back from paying: ask Stripe now rather than wait for the webhook, and send the confirmation once.
  if (b.status === 'pending_payment' && q.paid) {
    const paid = await syncBookingPayment(db, b.id).catch(() => null);
    if (paid) {
      await sendBookingConfirmation(paid.booking, token).catch((err) => console.error('[classes] confirmation failed', err));
      b = paid.booking;
    }
  }
  const tz = siteTimeZone();
  const start = firstStart(b);
  const begun = !!start && start <= toSql(new Date());
  const cancelled = b.status === 'cancelled';
  const refundable = b.pay === 'online' && b.amountCents > 0 && beforeCutoff(b);
  const enc = encodeURIComponent(token);
  // A gift card part (lib/gift-redeem.ts): said as paid by it, and refunded back to it (the way it was paid).
  const gift = await orderGift(db, { bookingId: b.id });
  const totalCents = b.amountCents + b.taxCents;
  const giftCents = gift && gift.state !== 'released' ? Math.min(gift.cents, totalCents) : 0;
  const bankCents = totalCents - giftCents;
  const paidHow = !giftCents
    ? 'paid online'
    : bankCents > 0
      ? `paid online: ${formatPrice(giftCents / 100)} by gift card (••${gift!.last4}), ${formatPrice(bankCents / 100)} by bank card`
      : `paid by gift card (••${gift!.last4})`;
  const refundedCents = b.refundedCents + (gift?.refundedCents ?? 0);

  const fresh = (q.new || q.paid) && b.status === 'booked';
  const moved = Boolean(q.moved) && b.status === 'booked';
  const title = cancelled ? 'Your booking is cancelled' : moved ? `Moved to ${formatDay(b.dates[0].startsAt, tz)}` : fresh ? 'You’re booked!' : 'Your booking';
  const begins = start ? Date.parse(`${start.replace(' ', 'T')}Z`) : 0;
  const before = beforeYouCome(b.cls.description);
  // A site with its own CSS keeps what its page always said: a short description whole.
  const beforeAll = isShortDescription(b.cls.description) ? b.cls.description : whoCanCome(b.cls.description);
  const canCancel = !cancelled && b.status === 'booked' && !begun;
  // Another day: only where changing it changes nothing about money, and until the class's own limit.
  const movable = canCancel && canMove(b) && (await bookingsOpen(db));
  const inTime = beforeCutoff(b);
  const others = movable && inTime ? await daysToMoveTo(db, b) : [];

  return (
    <div className={`site-container ${styles.page}`} style={{ maxWidth: 760 }}>
      <KeepBooking booking={{ token, name: b.cls.name, when: b.dates[0] ? `${formatDay(b.dates[0].startsAt, tz)}, ${formatSpan(b.dates[0].startsAt, b.dates[0].endsAt, tz)}` : '', begins, change: canMove(b) }} fresh={Boolean(fresh)} cancelled={cancelled} />
      {(fresh || moved || (cancelled && q.cancelled)) && (
        <span className={cancelled ? `${styles.tick} plain-only` : styles.tick} data-quiet={cancelled || undefined} aria-hidden="true">
          {/* Cancelled: a calendar with the day crossed out. */}
          <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth={cancelled ? 1.8 : 2.5} strokeLinecap="round" strokeLinejoin="round"><path d={cancelled ? 'M5 6h14v14H5zM5 10h14M9 3.5V7M15 3.5V7M10 13l4 4M14 13l-4 4' : 'M5 12.5l4.5 4.5L19 7.5'} /></svg>
        </span>
      )}
      <h1 className={styles.title}>{title}</h1>
      {moved && <p className={styles.lede}>Thank you, {b.name}. We emailed the new day to {b.email}.</p>}
      {fresh && !moved && <p className={styles.lede}>Thank you, {b.name}. We emailed the details to {b.email}.</p>}
      {q.error && <p className={styles.error} role="alert">{q.error === 'gone' ? 'This booking could not be found.' : q.error}</p>}
      {b.status === 'pending_payment' && <p className={styles.note}>{q.paid ? 'Your payment is being confirmed. Refresh this page in a moment.' : 'Waiting for your payment. If you closed the payment page, book again.'}</p>}

      {cancelled ? (
        // Calm: what it was, any money that comes back, and one way on.
        <>
          <p className={styles.gone}>
            <strong>{b.cls.name}</strong>
            {b.dates.map((d) => <span key={d.id}>{formatDay(d.startsAt, tz)}, <Hours text={formatSpan(d.startsAt, d.endsAt, tz)} /></span>)}
            {b.pay === 'online' && b.amountCents > 0 && <span>{formatPrice(totalCents / 100)}, {paidHow}</span>}
            {b.pay !== 'online' && !b.passId && b.amountCents > 0 && <span className="plain-only">You don’t have to pay anything.</span>}
            {q.mailed && <span className="plain-only">We sent an email to {b.email}.</span>}
            {refundedCents > 0 && <span>Refunded: {formatPrice(refundedCents / 100)}</span>}
          </p>
          {/* Only someone who cancelled just now: a class the owner called off may be gone. */}
          <p>{q.cancelled ? <Link href={`/classes/${b.cls.slug}`} className="btn">Book another day</Link> : <Link href="/classes" className="btn">See the classes</Link>}</p>
        </>
      ) : (
      <div className={styles.panel}>
        <h2 className={styles.bookedName}>{b.cls.name}</h2>
        <dl className={styles.facts} style={{ marginTop: 0 }}>
          <dt>{b.dates.length > 1 ? 'Days' : 'When'}</dt>
          <dd>
            {b.dates.map((d) => (
              <span key={d.id} style={{ display: 'block' }}>
                <strong>{formatDay(d.startsAt, tz)}</strong>, <Hours text={formatSpan(d.startsAt, d.endsAt, tz)} />
              </span>
            ))}
          </dd>
          <dt>People</dt>
          <dd>{b.seats}</dd>
          <dt>Price</dt>
          <dd>
            {b.passId
              ? 'With your class pass'
              : b.amountCents
              ? `${formatPrice((b.amountCents + b.taxCents) / 100)}${b.taxCents ? ` (${formatPrice(b.taxCents / 100)} of it sales tax)` : ''}, ${b.pay === 'online' ? (b.status === 'booked' ? paidHow : 'to pay online') : 'to pay at the class'}`
              : 'Free'}
          </dd>
          {b.cls.place && (
            <>
              <dt>Where</dt>
              <dd>{b.cls.place}</dd>
            </>
          )}
        </dl>
        {b.status === 'booked' && [[before, 'plain-only'], [beforeAll, 'own-css-only']].map(([words, only]) => words && (
          <div key={only} className={`${styles.beforeYou} ${only}`}>
            <h3 className={styles.stepTitle}>Before you come</h3>
            <p>{words}</p>
          </div>
        ))}
        {b.status === 'booked' &&
          b.dates
            .filter((d) => d.onlineUrl)
            .map((d) => (
              <div key={d.id} className={styles.online}>
                <p className={styles.label} style={{ margin: '0 0 6px' }}>Join online{b.dates.length > 1 ? `, ${formatWhen(d.startsAt, tz)}` : ''}</p>
                <a href={d.onlineUrl!} rel="noopener noreferrer" target="_blank">
                  {d.onlineUrl}
                </a>
                <p className={styles.note} style={{ marginTop: 6 }}>Joining happens on that service, under its own privacy policy. Please don&rsquo;t share this link.</p>
              </div>
            ))}
        {b.status === 'booked' && (
          <div className={styles.actions}>
            <a className={`btn-outline ${styles.first}`} href={`/api/booking/${enc}/ics`} download>
              Add to my calendar
            </a>
            {/\d/.test(b.cls.place) && (
              <a className="btn-outline" href={directionsHref(b.cls.place)} target="_blank" rel="noopener noreferrer">
                Get directions
              </a>
            )}
          </div>
        )}
      </div>
      )}

      {movable && (others.length > 0 ? (
        <MoveDay
          key={b.dates[0].id}
          action={`/api/booking/${enc}/move`}
          days={others.map((d) => ({ id: d.id, day: formatDay(d.startsAt, tz), time: formatSpan(d.startsAt, d.endsAt, tz), left: d.left, online: d.online }))}
          now={formatDay(b.dates[0].startsAt, tz)}
          places={b.seats}
          open={q.day === '1'}
        />
      ) : (
        <p className={`${styles.note} ${styles.noDay}`}>
          {inTime
            ? b.seats === 1 ? 'There is no other day you can move to right now.' : `There is no other day with room for ${b.seats} people right now.`
            : <>It is less than {b.cls.cancelHours} hours to the class, so the day can’t be changed here. Need another day? <Link href={contactPathOf(site())}>Contact us</Link></>}
        </p>
      ))}

      {canCancel && (
        // Asks before it cancels, with no script needed: the button is inside what opens.
        <CancelBox className={styles.change} open={q.change === '1' && !others.length}>
          <summary>Can&rsquo;t come? Cancel my booking</summary>
          <div className={styles.changeBody}>
            {/* Which booking: on a phone the box above has scrolled away. */}
            <p className={`${styles.which} plain-only`}>{b.cls.name}{b.dates[0] && `, ${formatDay(b.dates[0].startsAt, tz)}`}, {b.seats === 1 ? '1 person' : `${b.seats} people`}</p>
            <p className={styles.note}>
              {b.passId
                ? beforeCutoff(b)
                  ? 'Cancel now and the class goes back on your pass.'
                  : `It is less than ${b.cls.cancelHours} hours to the class, so cancelling now frees your places but the class counts as used on your pass.`
                : b.pay === 'online' && b.amountCents > 0
                ? refundable
                  ? giftCents === 0
                    ? `Cancel now and your ${formatPrice(totalCents / 100)} goes back to your card.`
                    : bankCents > 0
                      ? `Cancel now and it goes back the way you paid: ${formatPrice(giftCents / 100)} to your gift card and ${formatPrice(bankCents / 100)} to your bank card.`
                      : `Cancel now and your ${formatPrice(totalCents / 100)} goes back to your gift card.`
                  : `It is less than ${b.cls.cancelHours} hours to the class, so cancelling now frees your places but is not refunded. Contact us if something came up.`
                : `If you cancel, someone else can have your ${b.seats === 1 ? 'place' : 'places'}.`}
              {!b.passId && !(b.pay === 'online' && b.amountCents > 0) && others.length > 0 && (
                <span className="own-css-only"> Want another day? Press “Change the day” instead.</span>
              )}
            </p>
            <form method="post" action={`/api/booking/${enc}/cancel`} className={styles.sure}>
              {/* Keeping it is met first, and stands clear of the one press that can't be taken back. */}
              <button type="button" data-keep="" className="btn-outline plain-only">No, keep my booking</button>
              <button type="submit" className={`btn-outline ${styles.danger}`}>Yes, cancel my booking</button>
            </form>
            {/* Under both answers: between the question and them it reads as a third one. */}
            {!b.passId && !(b.pay === 'online' && b.amountCents > 0) && others.length > 0 && (
              <p className={`${styles.note} plain-only`}>Want another day? <a className={styles.instead} href={`/booking/${enc}?day=1#day`}>Change the day instead</a></p>
            )}
          </div>
        </CancelBox>
      )}
      {(!cancelled || q.cancelled) && (
        <p className={`${styles.back} ${styles.all}`}>
          <Link href="/classes">See all classes</Link>
        </p>
      )}
    </div>
  );
}
