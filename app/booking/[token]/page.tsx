import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getD1 } from '@/lib/db';
import { beforeCutoff, bookingByToken, firstStart } from '@/lib/classes';
import { syncBookingPayment } from '@/lib/class-payments';
import { sendBookingConfirmation } from '@/lib/email/send';
import { siteTimeZone } from '@/lib/site';
import { formatPrice } from '@/lib/utils';
import { formatTime, formatWhen, toSql } from '@/lib/zoned-time';
import styles from '../../classes/classes.module.css';

// The private page behind a booking's link (emailed when it was made): the dates, the online link if
// there is one, a calendar file, and Cancel. Never indexed.
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Your booking', robots: { index: false, follow: false } };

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

  return (
    <div className={`site-container ${styles.page}`} style={{ maxWidth: 760 }}>
      <p className={styles.eyebrow}>{q.new ? 'Booked' : 'Your booking'}</p>
      <h1 className={styles.title}>{b.cls.name}</h1>
      {(q.new || q.paid) && b.status === 'booked' && <p className={styles.lede}>You&rsquo;re booked, {b.name}. A confirmation is on its way to {b.email}.</p>}
      {q.cancelled && <p className={styles.lede}>Your booking is cancelled and your seats are free for someone else.</p>}
      {q.error && <p className={styles.error} role="alert">{q.error === 'gone' ? 'This booking could not be found.' : q.error}</p>}
      {b.status === 'pending_payment' && <p className={styles.note}>{q.paid ? 'Your payment is being confirmed. Refresh this page in a moment.' : 'Waiting for your payment. If you closed the payment page, book again.'}</p>}

      <div className={styles.panel}>
        {cancelled && <p className={styles.cancelled}>Cancelled</p>}
        <dl className={styles.facts} style={{ marginTop: 0 }}>
          <dt>{b.dates.length > 1 ? 'Dates' : 'When'}</dt>
          <dd>
            {b.dates.map((d) => (
              <span key={d.id} style={{ display: 'block' }}>
                {formatWhen(d.startsAt, tz)} – {formatTime(d.endsAt, tz)}
              </span>
            ))}
          </dd>
          <dt>Seats</dt>
          <dd>{b.seats}</dd>
          <dt>Price</dt>
          <dd>
            {b.amountCents
              ? `${formatPrice((b.amountCents + b.taxCents) / 100)}${b.taxCents ? ` (${formatPrice(b.taxCents / 100)} of it sales tax)` : ''}, ${b.pay === 'online' ? (b.status === 'booked' || cancelled ? 'paid online' : 'to pay online') : 'paid at the class'}`
              : 'Free'}
          </dd>
          {b.refundedCents > 0 && (
            <>
              <dt>Refunded</dt>
              <dd>{formatPrice(b.refundedCents / 100)}</dd>
            </>
          )}
          {b.cls.place && (
            <>
              <dt>Where</dt>
              <dd>{b.cls.place}</dd>
            </>
          )}
        </dl>
        {!cancelled &&
          b.status === 'booked' &&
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
        {!cancelled && b.status === 'booked' && (
          <div className={styles.actions}>
            <a className="btn-outline" href={`/api/booking/${enc}/ics`} download>
              Add to calendar
            </a>
            {!begun && (
              <form method="post" action={`/api/booking/${enc}/cancel`}>
                <button type="submit" className="btn-outline">
                  Cancel booking
                </button>
              </form>
            )}
          </div>
        )}
        {!cancelled && b.status === 'booked' && !begun && (
          <p className={styles.note}>
            {b.pay === 'online' && b.amountCents > 0
              ? refundable
                ? `Cancel now and your ${formatPrice((b.amountCents + b.taxCents) / 100)} goes back to your card.`
                : `It is less than ${b.cls.cancelHours} hours to the class, so cancelling now frees your seats but is not refunded. Contact us if something came up.`
              : 'Cancelling frees your seats for someone else.'}
          </p>
        )}
      </div>
      <p className={styles.note} style={{ marginTop: 24 }}>
        <Link href="/classes">All classes</Link>
      </p>
    </div>
  );
}
