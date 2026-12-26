import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getD1 } from '@/lib/db';
import { stripeBrowserKeys } from '@/lib/stripe';
import { isOpenPreview } from '@/lib/preview';
import { site } from '@/lib/site';
import { getGiftSettings, giftCardsOffered, giftCardsScheduled, siteToday, NOTE_MAX, SEND_AHEAD_DAYS } from '@/lib/gift-cards';
import { giftTerms } from '@/lib/email/templates/gift-card';
import GiftBuy from './GiftBuy';
import styles from '@/app/checkout/checkout.module.css';

// Buying a gift card (lib/gift-cards.ts): an amount, who it's for, and when it goes; paid by card on the site. The code
// is only ever emailed, never shown here.
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Gift cards' };

export default async function GiftCardsPage() {
  const db = getD1();
  if (!(await giftCardsOffered(db)) || isOpenPreview()) notFound();
  const s = await getGiftSettings(db);
  const today = siteToday();
  const stripe = await stripeBrowserKeys();
  return (
    <div className={`site-container ${styles.page}`}>
      <h1 className={styles.title}>Gift cards</h1>
      <p className={styles.muted} style={{ marginBottom: 18 }}>
        A gift card for {site().name}, sent by email. {giftTerms()}
      </p>
      <GiftBuy
        amounts={s.amounts}
        other={s.other}
        scheduled={giftCardsScheduled()}
        today={today}
        aheadDays={SEND_AHEAD_DAYS}
        noteMax={NOTE_MAX}
        publishableKey={stripe.publishableKey}
        stripeAccount={stripe.connectedAccount}
      />
    </div>
  );
}
