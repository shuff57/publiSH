import { getD1 } from '@/lib/db';
import { getSettings } from '@/lib/catalog';
import { getTaxSettings } from '@/lib/tax';
import { getStripeEnv } from '@/lib/stripe';
import CheckoutClient from './CheckoutClient';
import BuiltPage from '@/components/site-sections/BuiltPage';

export const metadata = { title: 'Checkout' };
export const dynamic = 'force-dynamic';

export default async function CheckoutPage({ searchParams }: { searchParams: Promise<{ f?: string }> }) {
  const settings = await getSettings(getD1());
  const tax = await getTaxSettings(getD1());
  const f = (await searchParams).f;
  return (
    <BuiltPage pageKey="checkout" title="Checkout">
      <CheckoutClient
        settings={settings}
        initialFulfillment={f === 'pickup' && settings.pickupEnabled ? 'pickup' : 'ship'}
        publishableKey={getStripeEnv().publishableKey}
        taxEnabled={tax.enabled}
      />
    </BuiltPage>
  );
}
