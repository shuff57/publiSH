import { getD1 } from '@/lib/db';
import { fulfillShopOrder, orderIdValid, ownedShopOrder } from '@/lib/market-shop';
import { canRefundShopOrder, refundShopOrder, shopOrderStripeConfig, syncShopOrderDispute } from '@/lib/market-shop-checkout';
import { marketShopEnabled, shopOrderDetailsPath, shopSignInPath } from '@/lib/market-shop-pilot';
import { sessionSignIn } from '@/lib/market-cards';
import { refuse, see } from '@/app/api/publish/card/_shared';

export async function POST(req: Request) {
  if (!marketShopEnabled()) return new Response('Not found', { status: 404 });
  const denied = refuse(req);
  if (denied) return denied;
  const origin = new URL(req.url).origin;
  const db = getD1();
  const session = await sessionSignIn(db, req.headers.get('cookie'));
  if (!session) return see(origin, shopSignInPath());
  const form = await req.formData().catch(() => null);
  const id = form?.get('order');
  if (!orderIdValid(id)) return new Response('Order not found', { status: 404 });
  // Forms already open from the previous build submit fulfillment without an action.
  const action = form?.get('action') ?? 'fulfill';
  if (action !== 'refund' && action !== 'fulfill') return new Response('Unknown order action', { status: 400 });
  const details = shopOrderDetailsPath(id);
  const order = await ownedShopOrder(db, session.email, id);
  if (!order) return new Response('Order not found', { status: 404 });
  const config = shopOrderStripeConfig(order);
  if (action === 'refund') {
    if (order.refund_status === 'succeeded' || order.refund_status === 'pending') return see(origin, details);
    if (order.dispute_status) return see(origin, details);
    if (!config || !canRefundShopOrder(order, config)) return see(origin, details + '?notice=refund-unavailable');
    try {
      await refundShopOrder(db, order, config);
      return see(origin, details);
    } catch (error) {
      console.error('[market-shop] refund could not be confirmed', error instanceof Error ? error.message : error);
      return see(origin, details + '?notice=refund-error');
    }
  }
  if (order.state !== 'paid' || order.refund_status === 'succeeded' || order.refund_status === 'pending') {
    return new Response('Paid order not found', { status: 404 });
  }
  try {
    if (await syncShopOrderDispute(db, order, config)) return see(origin, details);
  } catch (error) {
    console.error('[market-shop] dispute status could not be checked', error instanceof Error ? error.message : 'error');
    return see(origin, details + '?notice=dispute-check');
  }
  if (!(await fulfillShopOrder(db, session.email, id))) {
    return see(origin, details);
  }
  return see(origin, details + '?notice=fulfilled');
}
