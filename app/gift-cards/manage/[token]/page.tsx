import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getD1 } from '@/lib/db';
import { sellsOrSold } from '@/lib/site';
import { getPurchase, giftCardsScheduled, readManageToken, siteToday, GIFT_CARDS_SELLABLE, NOTE_MAX, SEND_AHEAD_DAYS } from '@/lib/gift-cards';
import { menuPrice } from '@/lib/format';
import ManageForm from './ManageForm';
import styles from '@/app/checkout/checkout.module.css';

// The buyer's link from their receipt (lib/gift-cards.ts manageToken): until the card goes, change who it's for, the note
// or the date, or send it now. Shows the buyer's own choices, never the code. Never indexed or cached; no Referer.
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Your gift card', robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default async function GiftManagePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!GIFT_CARDS_SELLABLE || !sellsOrSold()) notFound();
  const id = await readManageToken(token);
  const db = getD1();
  const p = id ? await getPurchase(db, id) : null;
  if (!p || p.status !== 'paid' || !p.card_id) notFound();
  const card = await db.prepare('SELECT delivered_at, sending_at FROM gift_cards WHERE id = ?').bind(p.card_id).first<{ delivered_at: string | null; sending_at: string | null }>();
  const sent = !!card?.delivered_at;
  return (
    <div className={`site-container ${styles.page}`}>
      <h1 className={styles.title}>Your {menuPrice(p.amount_cents / 100)} gift card</h1>
      {sent ? (
        <p className={styles.muted} role="status">This gift card has been sent, so this link no longer works.</p>
      ) : (
        <ManageForm
          token={token}
          initial={{ recipientName: p.recipient_name ?? '', recipientEmail: p.recipient_email ?? '', note: p.note ?? '', sendOn: p.send_on }}
          scheduled={giftCardsScheduled()}
          today={siteToday()}
          aheadDays={SEND_AHEAD_DAYS}
          noteMax={NOTE_MAX}
        />
      )}
    </div>
  );
}
