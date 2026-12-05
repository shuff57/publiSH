import { getD1 } from '@/lib/db';
import { getSettings } from '@/lib/catalog';
import CartClient from './CartClient';
import BuiltPage from '@/components/site-sections/BuiltPage';

export const metadata = { title: 'Your cart' };
export const dynamic = 'force-dynamic';

export default async function CartPage() {
  return (
    <BuiltPage pageKey="cart" title="Your cart">
      <CartClient settings={await getSettings(getD1())} />
    </BuiltPage>
  );
}
