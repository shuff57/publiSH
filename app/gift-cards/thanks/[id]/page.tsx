import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getD1 } from '@/lib/db';
import { constantTimeEqual } from '@/lib/auth/hex';
import { retrievePaymentIntent } from '@/lib/stripe';
import { sellsOrSold } from '@/lib/site';
import { getPurchase, markGiftPurchasePaid, GIFT_CARDS_SELLABLE } from '@/lib/gift-cards';
import { giftBase, sendGiftMail } from '@/lib/gift-card-send';
import { menuPrice } from '@/lib/format';
import styles from '@/app/checkout/checkout.module.css';

// After paying for a gift card: its own view token (only the paying page has it). Asks Stripe if the webhook hasn't
// arrived. Shows where the card goes, never the code (that only ever goes by email).
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Thank you', robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default async function GiftThanksPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ view?: string }> }) {
  const [{ id }, { view }] = await Promise.all([params, searchParams]);
  const purchaseId = Number(id);
  if (!GIFT_CARDS_SELLABLE || !sellsOrSold() || !Number.isInteger(purchaseId) || purchaseId <= 0) notFound();
  const db = getD1();
  let p = await getPurchase(db, purchaseId);
  if (!p || !view || !p.view_token || !constantTimeEqual(view, p.view_token)) notFound();
  if (p.status === 'pending_payment' && p.payment_intent_id) {
    const pi = await retrievePaymentIntent(p.payment_intent_id).catch(() => null);
    const base = giftBase();
    if (pi?.status === 'succeeded' && pi.metadata?.giftPurchaseId === String(purchaseId) && base) {
      await markGiftPurchasePaid(db, purchaseId, sendGiftMail, { base });
      p = (await getPurchase(db, purchaseId)) ?? p;
    }
  }
  const amount = menuPrice(p.amount_cents / 100);
  const when = p.send_on ? new Date(`${p.send_on}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : null;
  const where =
    p.kind === 'load'
      ? 'It is on the card now.'
      : p.delivery === 'self'
        ? 'It is on its way to your email.'
        : when
          ? `It goes to ${p.recipient_name} by email on ${when}.`
          : `It is on its way to ${p.recipient_name} by email.`;
  return (
    <div className={`site-container ${styles.page}`}>
      <h1 className={styles.title}>{p.status === 'paid' ? 'Thank you.' : p.status === 'cancelled' ? 'This gift card wasn’t bought.' : 'Almost there.'}</h1>
      <p className={styles.muted} role="status">
        {p.status === 'paid'
          ? `${p.kind === 'load' ? `Your ${amount} top-up` : `Your ${amount} gift card`} is paid. ${where} Your receipt is on its way too.`
          : p.status === 'cancelled'
            ? 'No payment was taken.'
            : 'Your bank is still confirming the payment. Refresh in a minute.'}
      </p>
    </div>
  );
}
