import { getD1 } from '@/lib/db';
import { getSettings } from '@/lib/catalog';
import { getTaxSettings } from '@/lib/tax';
import { stripeBrowserKeys } from '@/lib/stripe';
import CheckoutClient from './CheckoutClient';
import { notFound, redirect } from 'next/navigation';
import { auth } from '@/lib/auth/config';
import { currentArtistCollection } from '@/lib/artist-picks';
import BuiltPage from '@/components/site-sections/BuiltPage';
import { remindersOffered } from '@/lib/cart-reminders';
import { giftCardsUsable } from '@/lib/gift-redeem';

export const metadata = { title: 'Checkout' };
export const dynamic = 'force-dynamic';

export default async function CheckoutPage({ searchParams }: { searchParams: Promise<{ f?: string; pick?: string }> }) {
  const db = getD1();
  const [settings, tax] = await Promise.all([getSettings(db), getTaxSettings(db)]);
  const { f, pick } = await searchParams;
  let artist;
  if (pick) {
    const collection = await currentArtistCollection(db);
    if (!collection || collection.slug !== pick) notFound();
    const session = await auth();
    if (!session?.user.customerId) redirect(`/login?callbackUrl=${encodeURIComponent(`/checkout?pick=${pick}`)}`);
    artist = {
      menuId: collection.menu_id, baseCents: collection.price_cents, title: collection.title,
      slug: collection.slug, email: session.user.email,
    };
  }
  // The unticked "Email me a reminder if I don't finish" box: only while the client has cart reminders on.
  const remind = await remindersOffered(db);
  // The "Gift card" field: only where a card can be used (switched on, or a card with money left on it).
  const giftCards = await giftCardsUsable(db);
  const stripe = await stripeBrowserKeys();
  return (
    <BuiltPage pageKey="checkout" title="Checkout">
      <CheckoutClient
        key={`${stripe.connectedAccount ?? 'standalone'}:${artist?.menuId ?? 'cart'}`}
        settings={settings}
        initialFulfillment={f === 'pickup' && settings.pickupEnabled ? 'pickup' : 'ship'}
        publishableKey={stripe.publishableKey}
        stripeAccount={stripe.connectedAccount}
        taxEnabled={tax.enabled}
        remind={remind}
        giftCards={giftCards}
        artist={artist}
      />
    </BuiltPage>
  );
}
