import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CardShell, cardStyles as styles } from '@/components/showcase/CardShell';
import { getD1 } from '@/lib/db';
import { makersLink } from '@/lib/makers-menu';
import { orderIdValid, shopOrder, shopOrderLines } from '@/lib/market-shop';
import { shopOrderStripeConfig, shopReceipt, syncShopCheckoutStatus, syncShopRefund } from '@/lib/market-shop-checkout';
import { MARKET_SHOP, SHOP_CART, marketShopEnabled } from '@/lib/market-shop-pilot';
import { dollars } from '@/lib/owner-input';
import { site } from '@/lib/site';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Test checkout status', robots: { index: false, follow: false } };

export default async function MarketReceipt({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ order?: string; notice?: string }> }) {
  if (!site().showcase || !marketShopEnabled()) notFound();
  const { slug } = await params;
  const query = await searchParams;
  const db = getD1();
  const order = orderIdValid(query.order) ? await shopOrder(db, query.order) : null;
  if (!order || order.shop_slug !== slug) notFound();
  const config = shopOrderStripeConfig(order);
  const [{ state, url }, refundStatus, lines] = await Promise.all([
    syncShopCheckoutStatus(db, order, config).catch(() => ({ state: order.state, url: null })),
    syncShopRefund(db, order, config).catch(() => order.refund_status),
    shopOrderLines(db, order),
  ]);
  const title = refundStatus === 'succeeded' ? 'Test order refunded'
    : refundStatus === 'pending' ? 'Test refund pending'
      : state === 'paid' ? 'Test order paid'
        : state === 'expired' ? 'Test checkout closed' : 'Awaiting test payment';
  return (
    <CardShell makers={await makersLink()}>
      <div className={styles.card}>
        <h1 className={styles.title}>{title}</h1>
        <ul aria-label="Order items">
          {lines.map(line => (
            <li key={line.listing_id}>{line.item_name} × {line.quantity} · {dollars(line.unit_cents * line.quantity)}</li>
          ))}
        </ul>
        <p className={styles.lead}>Total {dollars(order.amount_cents)} USD</p>
        {refundStatus === 'succeeded' && <p>Stripe confirmed the full {dollars(order.amount_cents)} test refund.</p>}
        {refundStatus === 'pending' && <p>Stripe is processing the test refund. <a href={shopReceipt(order)}>Check again</a></p>}
        {state === 'paid' && refundStatus !== 'succeeded' && refundStatus !== 'pending' && <p>Stripe confirmed the test payment.</p>}
        {query.notice === 'failed' && state !== 'paid' && <p role="status">We couldn’t confirm the checkout just now.</p>}
        {state === 'open' && (
          <>
            {url && <p><a href={url} className="btn">Continue to Stripe</a></p>}
            <p><a href={shopReceipt(order)}>Check payment status</a></p>
            {order.stripe_session && (
              <form method="post" action="/api/makers/shop/cancel">
                <input type="hidden" name="order" value={order.id} />
                <button type="submit" className="btn-outline">{order.cart_id ? 'Close checkout and keep cart' : 'Close this test checkout'}</button>
              </form>
            )}
          </>
        )}
        {order.cart_id && state !== 'paid' && <p><a href={SHOP_CART}>Back to your cart</a></p>}
        <p><Link href={`${MARKET_SHOP}/${slug}`}>Back to the shop</Link></p>
      </div>
    </CardShell>
  );
}
