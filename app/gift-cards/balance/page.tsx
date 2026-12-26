import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { sellsOrSold, site } from '@/lib/site';
import { GIFT_CARDS_SELLABLE } from '@/lib/gift-cards';
import { giftTerms } from '@/lib/email/templates/gift-card';
import BalanceForm from './BalanceForm';
import styles from '@/app/checkout/checkout.module.css';

// Checking a gift card's balance: the code in, the balance out, nothing else. Never indexed or cached.
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Gift card balance', robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default function GiftBalancePage() {
  if (!GIFT_CARDS_SELLABLE || !sellsOrSold() || site().showcase) notFound();
  return (
    <div className={`site-container ${styles.page}`}>
      <h1 className={styles.title}>Gift card balance</h1>
      <BalanceForm />
      <p className={styles.muted} style={{ marginTop: 18 }}>{giftTerms()}</p>
    </div>
  );
}
