import { getD1 } from '@/lib/db';
import { formatPrice } from '@/lib/utils';
import { ageInDays, BULK_CLOSABLE_STATUSES, BULK_CLOSE_MAX, delayNoticeDue, listOrders, refundedInAll, DELAY_FLAG_DAYS, NEEDS_YOU_STATUSES } from '@/lib/admin-orders';
import { isPickupOrder, itemsSummary } from '@/lib/order-labels';
import { orderLabel } from '@/lib/admin-order-label';
import { getShopStatus, goLiveProblems } from '@/lib/go-live';
import { ORDER_STATUSES } from '@/lib/types';
import ui from '../admin-ui.module.css';
import OrdersList, { type OrderListEntry } from '@/components/admin-ui/OrdersList';
import CartReminderCard, { cartReminderCard } from '@/components/admin-ui/CartReminderCard';
import GiftCardsCard from '@/components/admin-ui/GiftCardsCard';
import { getGiftSettings, giftCardsScheduled, GIFT_CARDS_SELLABLE } from '@/lib/gift-cards';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Orders' };

// The first VISIBLE_FILTERS are chips; the rest wait under "More statuses". A filter covers shipped and pickup orders
// alike, so "delivered" names both; each row's own badge says which (orderLabel).
const FILTERS = [
  { value: 'open', label: 'Open' },
  { value: 'all', label: 'All' },
  ...ORDER_STATUSES.map(value => ({ value, label: value === 'delivered' ? 'Delivered or picked up' : orderLabel(value) })),
];
const VISIBLE_FILTERS = 6;
const age = (days: number) => (days === 0 ? 'today' : days === 1 ? '1 day ago' : `${days} days ago`);

export default async function AdminOrdersPage({ searchParams }: { searchParams: Promise<{ filter?: string; q?: string }> }) {
  const params = await searchParams;
  const filter = FILTERS.find(f => f.value === params.filter)?.value ?? 'open';
  const query = typeof params.q === 'string' ? params.q.trim().slice(0, 254) : '';
  const db = getD1();
  const results = await listOrders(db, filter, query);
  const showsPaid = (order: typeof results[number]) =>
    !!order.paid_at && refundedInAll(order) === 0 && order.status !== 'refunded' && order.status !== 'cancelled';
  const explainSetup = results.some(showsPaid) && goLiveProblems().length > 0 && !(await getShopStatus(db)).live;
  const reminder = await cartReminderCard(db);
  // Gift cards (lib/gift-cards.ts): shown once they can be sold (redeeming at checkout shipped).
  const gifts = GIFT_CARDS_SELLABLE ? await getGiftSettings(db) : null;
  const rows: OrderListEntry[] = results.map(order => {
    const refunded = refundedInAll(order);
    const pickup = isPickupOrder(order.fulfillment, order.shipping_address);
    const badges: OrderListEntry['badges'] = [{ label: orderLabel(order.status, pickup), tone: order.status === 'pending' || order.status === 'processing' ? 'current' : undefined }];
    const updatePickup = pickup && order.status === 'processing';
    if (pickup) badges.push({ label: 'Pickup' });
    if (updatePickup) badges.push({ label: 'Update pickup' });
    if (showsPaid(order)) badges.push({ label: 'Paid' });
    if (delayNoticeDue(order.status, order.paid_at ?? order.created_at)) badges.push({ label: 'Delay notice due', tone: 'warning' });
    return {
      href: `/admin/orders/${order.id}${updatePickup ? '?task=update' : ''}`,
      reference: `#${order.id}`,
      title: order.customer_name ?? 'No customer',
      items: itemsSummary(order.items) || undefined,
      selectable: (BULK_CLOSABLE_STATUSES as string[]).includes(order.status),
      pickup,
      badges,
      date: new Date(order.created_at.replace(' ', 'T') + 'Z'),
      dateLabel: age(ageInDays(order.created_at)),
      context: [order.customer_email ?? '', order.tracking_number ? `${order.tracking_carrier ?? ''} ${order.tracking_number}`.trim() : ''].filter(Boolean),
      total: formatPrice(order.total_amount),
      refunded: refunded > 0 ? formatPrice(refunded) : undefined,
      // In the Open view, what waits on the owner is listed apart from what is already on its way.
      ...(filter === 'open' ? { group: (NEEDS_YOU_STATUSES as string[]).includes(order.status) ? 'Needs you' : 'Ready or on its way' } : {}),
    };
  });

  return (
    <div>
      <div className={ui.head}>
        <div>
          <h1 className={ui.title}>Orders</h1>
          <p className={ui.sub}>
            {filter === 'open'
              ? 'Orders that need you come first, longest waiting on top. '
              : ['pending', 'processing', 'ready_for_pickup', 'shipped', 'out_for_delivery'].includes(filter)
                ? 'Longest waiting first. '
                : 'Newest first. '}
            A paid order that is not sent after {DELAY_FLAG_DAYS} days gets a mark, so you can write to that customer.
          </p>
          {explainSetup && <p className={ui.sub}>You can finish paid orders now. Payment setup is for new orders.</p>}
        </div>
      </div>

      <CartReminderCard {...reminder} />
      {gifts && <GiftCardsCard initial={gifts} note={giftCardsScheduled() ? undefined : 'Buyers can send a card now or to themselves; “send on a date” needs this site’s daily job. Ask us.'} />}

      {/* New results start with no selection. A previous search must never leave hidden orders ticked. */}
      <OrdersList key={`${filter}:${query}`} basePath="/admin/orders" filters={FILTERS} selected={filter} query={query}
        rows={rows} visibleFilters={VISIBLE_FILTERS} bulkLimit={BULK_CLOSE_MAX} />
    </div>
  );
}
