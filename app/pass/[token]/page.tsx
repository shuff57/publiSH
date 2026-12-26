import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getD1 } from '@/lib/db';
import { siteTimeZone } from '@/lib/site';
import { formatPrice } from '@/lib/utils';
import { formatWhen, fromSql } from '@/lib/zoned-time';
import { CLASS_PASSES_SELLABLE, passBalance, passForLink, passFrozen, refundQuote, siteToday } from '@/lib/class-passes';
import { syncPassPayment } from '@/lib/class-pass-pay';
import { passBase, sendPassMail } from '@/lib/class-pass-send';
import { longDate, passSize, passTerms } from '@/lib/email/templates/class-pass';
import styles from '../../classes/classes.module.css';

// The holder's private page for a class pass (its link is emailed with the code): what's left, what's booked with it,
// the 5-business-day Cancel, and "Send me a new code". Never cached or indexed, no Referer onward (next.config.ts). The
// code itself is never shown here.
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Your class pass', robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default async function PassPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  if (!CLASS_PASSES_SELLABLE) notFound();
  const { token } = await params;
  const q = await searchParams;
  const db = getD1();
  let p = await passForLink(db, token);
  if (!p) notFound();
  // Back from paying: ask Stripe now rather than wait for the webhook (the code goes out once, whichever is first).
  if (p.status === 'pending_payment' && q.paid) {
    const base = passBase();
    if (base && (await syncPassPayment(db, p.id, sendPassMail, { base }).catch(() => false))) p = (await passForLink(db, token)) ?? p;
  }
  const tz = siteTimeZone();
  const now = new Date();
  const frozen = await passFrozen(db, p);
  const left = p.kind === 'pack' ? Math.max(0, await passBalance(db, p.id)) : null;
  const quote = p.status === 'active' ? await refundQuote(db, p, now, tz) : null;
  const canCancel = !!quote?.coolingOff && !frozen;
  const ended = p.kind === 'term' && !!p.ends_at && fromSql(p.ends_at) <= now;
  const booked =
    (
      await db
        .prepare(
          `SELECT b.id, b.seats, b.status, c.name, d.starts_at FROM bookings b JOIN classes c ON c.id = b.class_id LEFT JOIN class_dates d ON d.id = b.date_id
            WHERE b.pass_id = ? ORDER BY d.starts_at DESC LIMIT 50`
        )
        .bind(p.id)
        .all<{ id: number; seats: number; status: string; name: string; starts_at: string | null }>()
    ).results ?? [];
  const enc = encodeURIComponent(token);
  const paid = p.price_cents + p.tax_cents;

  return (
    <div className={`site-container ${styles.page}`} style={{ maxWidth: 760 }}>
      <p className={styles.eyebrow}>Your class pass</p>
      <h1 className={styles.title}>{p.name}</h1>
      {q.paid && p.status === 'active' && <p className={styles.lede}>Thank you, {p.holder_name}. Your pass and its code are on their way to {p.holder_email}.</p>}
      {q.cancelled && <p className={styles.lede}>Your pass is cancelled and refunded to the card you paid with. It can take 5 to 10 days to show.</p>}
      {q.error && <p className={styles.error} role="alert">{q.error}</p>}
      {p.status === 'pending_payment' && <p className={styles.note}>{q.paid ? 'Your payment is being confirmed. Refresh this page in a moment.' : 'Waiting for your payment. If you closed the payment page, buy the pass again.'}</p>}

      <div className={styles.panel}>
        {p.status === 'cancelled' && <p className={styles.cancelled}>Not paid</p>}
        {p.status === 'refunding' && <p className={styles.note}>Your refund is on its way.</p>}
        {p.status === 'refunded' && <p className={styles.cancelled}>Refunded</p>}
        {p.status === 'closed' && <p className={styles.cancelled}>Closed</p>}
        {frozen && p.status === 'active' && <p className={styles.error}>This pass’s payment is being looked at by the bank, so it can’t be used until that’s settled. Please contact us if you have questions.</p>}
        <dl className={styles.facts} style={{ marginTop: 0 }}>
          <dt>Pass</dt>
          <dd>{passSize(p.kind, p.credits, p.term_days)}</dd>
          {p.kind === 'pack' && p.status === 'active' && (
            <>
              <dt>Classes left</dt>
              <dd>{left}</dd>
            </>
          )}
          {p.kind === 'term' && p.ends_at && (
            <>
              <dt>{ended ? 'Ended' : 'Good until'}</dt>
              <dd>{formatWhen(p.ends_at, tz)}</dd>
            </>
          )}
          <dt>Paid</dt>
          <dd>
            {formatPrice(paid / 100)}
            {p.tax_cents ? ` (${formatPrice(p.tax_cents / 100)} of it sales tax)` : ''}
          </dd>
          {p.refunded_cents > 0 && (
            <>
              <dt>Refunded</dt>
              <dd>{formatPrice(p.refunded_cents / 100)}</dd>
            </>
          )}
          {p.last4 && (
            <>
              <dt>Code ends in</dt>
              <dd>{p.last4}</dd>
            </>
          )}
        </dl>
        {booked.length > 0 && (
          <div>
            <p className={styles.label} style={{ margin: '0 0 6px' }}>Booked with this pass</p>
            <ul className={styles.dates}>
              {booked.map((b) => (
                <li key={b.id} className={styles.note}>
                  {b.name}
                  {b.starts_at ? `, ${formatWhen(b.starts_at, tz)}` : ''}
                  {b.seats > 1 ? `, ${b.seats} places` : ''}
                  {b.status === 'cancelled' ? ' (cancelled)' : ''}
                </li>
              ))}
            </ul>
          </div>
        )}
        {p.status === 'active' && (
          <div className={styles.actions}>
            <Link className="btn-outline" href="/classes">
              Book a class
            </Link>
            {canCancel && (
              <form method="post" action={`/api/class-passes/${enc}/cancel`}>
                <button type="submit" className="btn-outline">
                  Cancel and refund {formatPrice((quote?.cents ?? 0) / 100)}
                </button>
              </form>
            )}
            <form method="post" action={`/api/class-passes/${enc}/resend`}>
              <button type="submit" className="btn-outline">
                Send me a new code
              </button>
            </form>
          </div>
        )}
        {p.status === 'active' && p.cancel_by && (
          <p className={styles.note}>
            {canCancel
              ? `You can cancel this pass for a full refund until the end of ${longDate(p.cancel_by)}, as long as you haven’t booked with it.`
              : siteToday(now, tz) <= p.cancel_by && !frozen
                ? 'You have booked with this pass, so it can no longer be cancelled here. Contact us about a refund of the part you haven’t used.'
                : 'The 5 business days to cancel are over. Contact us about a refund of the part you haven’t used.'}
          </p>
        )}
        {p.status === 'active' && <p className={styles.note}>“Send me a new code” emails a new code and a new link to this page; the old ones stop working.</p>}
      </div>
      <p className={styles.note} style={{ marginTop: 16 }}>{passTerms(p.kind, p.term_days, p.cancel_by)}</p>
      <p className={styles.note} style={{ marginTop: 24 }}>
        <Link href="/classes">All classes</Link>
      </p>
    </div>
  );
}
