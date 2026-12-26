import Link from 'next/link';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import OrderItems from '@/components/admin-ui/OrderItems';
import { CardShell, cardStyles as styles } from '@/components/showcase/CardShell';
import { getD1 } from '@/lib/db';
import { sessionSignIn } from '@/lib/market-cards';
import { makersLink } from '@/lib/makers-menu';
import { orderIdValid, ownedShopOrder, shopOrderLines, shopOrderReference, shopOrderStatus } from '@/lib/market-shop';
import { canRefundShopOrder, shopOrderStripeConfig, shopReceipt, syncShopCheckout, syncShopOrderDispute, syncShopRefund } from '@/lib/market-shop-checkout';
import { SHOP_ORDERS, marketShopEnabled, shopOrderDetailsPath, shopSignInPath } from '@/lib/market-shop-pilot';
import { dollars } from '@/lib/owner-input';
import { site } from '@/lib/site';
import { ShopNavigation } from '../../shop-ui';
import css from '../../shop.module.css';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Makers Market order', robots: { index: false, follow: false } };

const date = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' });

export default async function MarketShopOrderDetails({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ notice?: string }>;
}) {
  const { id } = await params;
  if (!site().showcase || !marketShopEnabled() || !orderIdValid(id)) notFound();
  const db = getD1();
  const session = await sessionSignIn(db, (await headers()).get('cookie'));
  if (!session) redirect(shopSignInPath());
  const order = await ownedShopOrder(db, session.email, id);
  if (!order) notFound();
  const config = shopOrderStripeConfig(order);
  const [state, refundStatus, lines, makers, { notice }] = await Promise.all([
    syncShopCheckout(db, order, config).catch(() => order.state),
    syncShopRefund(db, order, config).catch(() => order.refund_status),
    shopOrderLines(db, order),
    makersLink(),
    searchParams,
  ]);
  const dispute = await syncShopOrderDispute(db, { ...order, state }, config).then(
    status => ({ status, checked: true }),
    error => {
      console.error('[market-shop] dispute status could not be checked', error instanceof Error ? error.message : 'error');
      return { status: order.dispute_status, checked: false };
    },
  );
  const currentOrder = { ...order, state, refund_status: refundStatus, dispute_status: dispute.status };
  const placed = new Date(order.created_at * 1000);
  const fulfilled = order.fulfilled_at ? new Date(order.fulfilled_at * 1000) : null;
  return (
    <CardShell wide makers={makers}>
      <section className={styles.card}>
        <header className={css.heading}>
          <h1 className={styles.title}>Order {shopOrderReference(order.id)}</h1>
          <Link href={SHOP_ORDERS}>Back to orders</Link>
        </header>
        <ShopNavigation current="orders" />
        <p className={styles.lead}>{shopOrderStatus(currentOrder)} · {dollars(order.amount_cents)} USD</p>
        <p>Placed <time dateTime={placed.toISOString()}>{date.format(placed)} UTC</time></p>

        <h2 className={styles.sub}>Items</h2>
        <OrderItems items={lines.map((line, i) => ({
          id: i,
          name: line.item_name,
          unitPrice: dollars(line.unit_cents),
          quantity: line.quantity,
        }))} />

        <h2 className={styles.sub}>Fulfillment</h2>
        {dispute.status && <p role="status">This payment has a dispute. Fulfillment and refunds are unavailable. Review the dispute in Stripe.</p>}
        {(!dispute.checked || notice === 'dispute-check') && (
          <p role="status">Fulfillment and refunds require a confirmed Stripe dispute status. Refresh to check again.</p>
        )}
        {fulfilled ? (
          <>
            {notice === 'fulfilled' && <p role="status">Order marked fulfilled.</p>}
            <p>Fulfilled <time dateTime={fulfilled.toISOString()}>{date.format(fulfilled)} UTC</time></p>
          </>
        ) : dispute.status || !dispute.checked ? null : state === 'paid' && (refundStatus === null || refundStatus === 'failed') ? (
          <form method="post" action="/api/makers/shop/orders">
            <input type="hidden" name="order" value={order.id} />
            <button type="submit" name="action" value="fulfill" className="btn">Mark fulfilled</button>
          </form>
        ) : state !== 'paid' ? (
          <p>{state === 'expired' ? 'This checkout closed before payment.' : 'Fulfillment is available once payment is confirmed.'}</p>
        ) : <p>{refundStatus === 'succeeded' ? 'Order refunded.' : 'Refund pending.'}</p>}
        {notice === 'refund-error' && <p role="status">We couldn’t confirm the refund. Check the order or try again.</p>}
        {notice === 'refund-unavailable' && <p role="status">A refund is unavailable for this order.</p>}
        {refundStatus === 'failed' && <p role="status">Stripe didn’t complete the refund. You can try again.</p>}
        {refundStatus === 'pending' && <p role="status">Stripe is processing the refund. <Link href={shopOrderDetailsPath(id)}>Check refund status</Link></p>}
        {refundStatus === 'succeeded' && <p role="status">Stripe confirmed the full {dollars(order.amount_cents)} test refund.</p>}
        {dispute.checked && canRefundShopOrder(currentOrder, config) && (
          <details className={css.details}>
            <summary>Refund order</summary>
            <form method="post" action="/api/makers/shop/orders">
              <input type="hidden" name="order" value={order.id} />
              <p>Return {dollars(order.amount_cents)} to the buyer’s original test payment method.
                {config?.account && !!order.fee_cents && ' The platform fee is also returned to the seller.'}
              </p>
              <button type="submit" name="action" value="refund" className="btn-outline">
                Confirm {dollars(order.amount_cents)} refund
              </button>
            </form>
          </details>
        )}
        <p><Link href={shopReceipt(order)}>View buyer receipt</Link></p>
      </section>
    </CardShell>
  );
}
