import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getD1 } from '@/lib/db';
import { CLASS_PASSES_SELLABLE, passForView } from '@/lib/class-passes';
import { syncPassPayment } from '@/lib/class-pass-pay';
import { passBase, sendPassMail } from '@/lib/class-pass-send';
import styles from '../../../classes.module.css';

// The page after paying for a class pass (Stripe sends the buyer back here). Its token only shows how the purchase went
// (lib/class-passes.ts passViewToken): no cancel, no new code, and not the holder's address in full. The pass's own page
// link comes with its code by email. Never cached or indexed, no Referer onward (next.config.ts).
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Thank you', robots: { index: false, follow: false }, referrer: 'no-referrer' };

/** r***@example.com: enough for the buyer to recognise, not enough to read off. */
const masked = (email: string) => email.replace(/^(.)[^@]*/, '$1***');

export default async function PassThanksPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  if (!CLASS_PASSES_SELLABLE) notFound();
  const { token } = await params;
  const q = await searchParams;
  const db = getD1();
  let p = await passForView(db, token);
  if (!p) notFound();
  // Back from paying: ask Stripe now rather than wait for the webhook (the code goes out once, whichever is first).
  if (p.status === 'pending_payment' && q.paid) {
    const base = passBase();
    if (base && (await syncPassPayment(db, p.id, sendPassMail, { base }).catch(() => false))) p = (await passForView(db, token)) ?? p;
  }
  const done = p.status !== 'pending_payment' && p.status !== 'cancelled';
  return (
    <div className={`site-container ${styles.page}`} style={{ maxWidth: 640 }}>
      <p className={styles.eyebrow}>Class passes</p>
      <h1 className={styles.title}>{done ? 'Thank you' : p.status === 'cancelled' ? 'Not paid' : 'Almost there'}</h1>
      {done && (
        <p className={styles.lede}>
          Your {p.name} is paid. Its code and the link to your pass page are on their way to {masked(p.holder_email)}. Check your spam folder too.
        </p>
      )}
      {p.status === 'pending_payment' && <p className={styles.lede}>{q.paid ? 'Your payment is being confirmed. Refresh this page in a moment.' : 'Waiting for your payment.'}</p>}
      {p.status === 'cancelled' && <p className={styles.lede}>This purchase wasn’t paid. You can buy a pass again.</p>}
      <p className={styles.note}>
        <Link href="/classes">All classes</Link> · <Link href="/classes/passes/lost">Didn’t get the email?</Link>
      </p>
    </div>
  );
}
