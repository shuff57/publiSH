import { notFound } from 'next/navigation';
import { getD1 } from '@/lib/db';
import { site } from '@/lib/site';
import { GIFT_CARDS_SELLABLE } from '@/lib/gift-cards';
import { listCards } from '@/lib/gift-admin';
import { settleHolds } from '@/lib/gift-hold-sweep';
import { requestStripe } from '@/lib/gift-code-check';
import { hasStripeKeys, stripeAccount } from '@/lib/stripe';
import ui from '../admin-ui.module.css';
import GiftCardRow from './GiftCardRow';
import PromoForm from './PromoForm';
import styles from '../contacts/contacts.module.css';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Gift cards' };

// Admin → Gift cards (from Admin → Orders): every card, its balance and who it's for, and what can be done with it
// (lib/gift-admin.ts). Only the last 4 characters of a code are ever shown: the code itself is never kept.
export default async function AdminGiftCardsPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { q = '' } = await searchParams;
  if (!GIFT_CARDS_SELLABLE || site().noShop) notFound();
  const db = getD1();
  // Holds left by orders unpaid for two hours are settled first (most Workers have no daily job to do it).
  await settleHolds(db, requestStripe, { limit: 20 });
  const cards = await listCards(db, { q });
  // A key that can't read its own account (a restricted key) can't tell a payment that's gone from one under another
  // account, so a hold whose payment Stripe no longer has is never given back by itself.
  const accountUnknown = hasStripeKeys() && !(await stripeAccount());
  return (
    <div>
      <div className={ui.head}>
        <div>
          <h1 className={ui.title}>Gift cards</h1>
          <p className={ui.sub}>
            Newest first. A card&rsquo;s code is only ever in its email; here it shows by its last 4 characters. A lost card
            is replaced at no cost. A holder may ask for a balance under $15 to be paid out: pay it, then press Cash out.
          </p>
        </div>
      </div>
      <PromoForm />
      {accountUnknown && (
        <p className={ui.help} role="status">
          This site&rsquo;s Stripe key can&rsquo;t confirm which Stripe account it is, so money held for an order whose payment Stripe no
          longer has isn&rsquo;t given back by itself. Use Release hold on that card, and ask us to check the key.
        </p>
      )}
      <form className={styles.search} action="/admin/gift-cards" role="search">
        <label htmlFor="gift-q" className="sr-only">Search by the buyer’s or recipient’s email, or the code’s last 4 characters</label>
        <input id="gift-q" name="q" type="search" defaultValue={q} placeholder="Buyer’s or recipient’s email, or last 4" className={ui.input} maxLength={100} />
        <button type="submit" className={ui.secondary}>Search</button>
      </form>
      {cards.length === 0 ? (
        <p className={ui.help}>{q ? 'No gift cards match.' : 'No gift cards yet.'}</p>
      ) : (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 12 }}>
          {cards.map((c) => (
            <GiftCardRow key={c.id} c={c} />
          ))}
        </ul>
      )}
    </div>
  );
}
