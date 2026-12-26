import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import OrdersList, { type OrderListEntry } from '@/components/admin-ui/OrdersList';
import { CardShell, cardStyles as styles } from '@/components/showcase/CardShell';
import { getD1 } from '@/lib/db';
import { sessionSignIn } from '@/lib/market-cards';
import { makersLink } from '@/lib/makers-menu';
import { openShopOrder, ownedMarketShop, SHOP_ORDER_FILTERS, shopOrderFilter,
  shopOrderReference, shopOrders, shopOrderStatus, shopSales } from '@/lib/market-shop';
import { shopOrderStripeConfig, syncShopCheckout, syncShopDisputes } from '@/lib/market-shop-checkout';
import { MARKET_SHOP, SHOP_ORDERS, marketShopEnabled, shopOrderDetailsPath, shopSignInPath } from '@/lib/market-shop-pilot';
import { dollars } from '@/lib/owner-input';
import { site } from '@/lib/site';
import { ShopNavigation } from '../shop-ui';
import css from '../shop.module.css';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Makers Market orders', robots: { index: false, follow: false } };

const date = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' });

export default async function MarketShopOrders({ searchParams }: { searchParams: Promise<{ filter?: string }> }) {
  if (!site().showcase || !marketShopEnabled()) notFound();
  const db = getD1();
  const session = await sessionSignIn(db, (await headers()).get('cookie'));
  if (!session) redirect(shopSignInPath());
  const shop = await ownedMarketShop(db, session.email);
  if (!shop) redirect(MARKET_SHOP);
  const active = await openShopOrder(db, shop.slug);
  if (active) await syncShopCheckout(db, active, shopOrderStripeConfig(active)).catch(() => null);
  const disputesChecked = await syncShopDisputes(db, shop.slug).then(() => true, error => {
    console.error('[market-shop] dispute list could not be refreshed', error instanceof Error ? error.message : 'error');
    return false;
  });
  const filter = shopOrderFilter((await searchParams).filter);
  const [orders, sales, makers] = await Promise.all([shopOrders(db, shop.slug, filter), shopSales(db, shop.slug), makersLink()]);
  const rows: OrderListEntry[] = orders.map(order => {
    const placed = new Date(order.created_at * 1000);
    const status = shopOrderStatus(order);
    return {
      href: shopOrderDetailsPath(order.id),
      reference: shopOrderReference(order.id),
      title: order.item_name,
      badges: [{ label: status, tone: order.dispute_status ? 'warning' : status === 'Paid' ? 'current' : undefined }],
      date: placed,
      dateLabel: date.format(placed),
      total: dollars(order.amount_cents),
    };
  });
  return (
    <CardShell wide makers={makers}>
      <section className={styles.card}>
        <h1 className={styles.title}>Orders</h1>
        <ShopNavigation current="orders" />
        <p>{dollars(sales.cents)} in test sales this month. Example platform fees total {dollars(sales.fees)}.</p>
        {!disputesChecked && <p role="status">Stripe dispute status couldn’t be refreshed.</p>}
        <OrdersList basePath={SHOP_ORDERS} filters={SHOP_ORDER_FILTERS} selected={filter} rows={rows} />
        <details className={css.details}>
          <summary>Example platform fees</summary>
          <p>Each UTC month, 4% on the first $1,000 in item sales, 2.5% on the next $4,000, and 1.5% above $5,000.</p>
        </details>
      </section>
    </CardShell>
  );
}
