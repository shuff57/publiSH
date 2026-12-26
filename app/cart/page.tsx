import { getD1 } from '@/lib/db';
import { getSettings } from '@/lib/catalog';
import CartClient from './CartClient';
import BuiltPage from '@/components/site-sections/BuiltPage';
import { firstOrderRule, publicOffers } from '@/lib/auto-discounts';
import { firstOrderLine } from '@/lib/checkout/first-order';
import { stripeBrowserKeys } from '@/lib/stripe';
import { site } from '@/lib/site';
import { getTaxSettings } from '@/lib/tax';

export const metadata = { title: 'Your cart' };
export const dynamic = 'force-dynamic';

export default async function CartPage() {
  // The first-order discount: one line, the same for everyone (lib/checkout/first-order.ts).
  const first = await firstOrderRule(getD1()).catch(() => null);
  // The same question checkout asks: a shop with no payment key cannot take cards, and the cart should not promise them.
  const paymentsOpen = await stripeBrowserKeys().then((k) => Boolean(k.publishableKey), () => null);
  // A shop that quotes shipping afterwards words that note differently once checkout charges sales tax.
  const taxEnabled = site().shippingNote ? await getTaxSettings(getD1()).then((t) => t.enabled, () => false) : false;
  return (
    <BuiltPage pageKey="cart" title="Your cart">
      {/* The shop's automatic discounts, for the cart's nudges (lib/checkout/offers.ts); none if they can't be read. */}
      <CartClient settings={await getSettings(getD1())} offers={await publicOffers(getD1()).catch(() => [])} firstOrder={first ? firstOrderLine(first) : null} paymentsOpen={paymentsOpen} taxEnabled={taxEnabled} />
    </BuiltPage>
  );
}
