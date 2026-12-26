import { getD1 } from '@/lib/db';
import { site } from '@/lib/site';
import { marketShopEnabled } from '@/lib/market-shop-pilot';
import { orderIdValid, shopOrder } from '@/lib/market-shop';
import { shopOrderStripeConfig, shopReceipt, syncShopCheckout } from '@/lib/market-shop-checkout';
import { refuse, see } from '@/app/api/publish/card/_shared';

export async function POST(req: Request) {
  if (!site().showcase || !marketShopEnabled()) return new Response('Not found', { status: 404 });
  const denied = refuse(req);
  if (denied) return denied;
  const form = await req.formData().catch(() => null);
  const id = form?.get('order');
  const db = getD1();
  const order = orderIdValid(id) ? await shopOrder(db, id) : null;
  if (!order) return new Response('Not found', { status: 404 });
  const state = await syncShopCheckout(db, order, shopOrderStripeConfig(order), true).catch(() => 'open');
  return see(new URL(req.url).origin, shopReceipt(order) + (state === 'open' ? '&notice=failed' : ''));
}
