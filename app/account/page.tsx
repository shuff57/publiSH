import Link from 'next/link';
import BuiltPage from '@/components/site-sections/BuiltPage';
import { auth } from '@/lib/auth/config';
import { accountRedirect } from '@/lib/auth/landing';
import SignOutButton from '@/components/SignOutButton';
import { redirect } from 'next/navigation';
import { getD1, dbOrderToOrder, dbOrderItemToOrderItem } from '@/lib/db';
import type { Order, OrderItem } from '@/lib/types';
import { formatPrice, withSize } from '@/lib/utils';
import { orderItemDisplayName } from '@/lib/orders';
import DeleteAccountForm from '@/components/DeleteAccountForm';
import { LEGAL } from '@/lib/legal';
import styles from './account.module.css';
import { quoteLineName, quoteLines } from '@/lib/quotes';
import { isPickupOrder } from '@/lib/order-labels';

interface ReceiptItem extends OrderItem {
  displayName: string;
}

interface Receipt {
  order: Order;
  items: ReceiptItem[];
  /** A local-pickup order (isPickupOrder): its "delivered" reads Picked up, as on its order page. */
  pickup: boolean;
}

async function getCustomerReceipts(customerId: number): Promise<Receipt[]> {
  const db = getD1();

  const { results: orderRows } = await db
    .prepare(
      // DELIBERATE exception to NOT_PAID_SQL_LIST (lib/types.ts): the customer's own history and
      // receipts still list refunded orders (/orders/[id] shows "refunded"); only unpaid and
      // cancelled ones are hidden. Guarded by a test in __tests__/api/admin-orders-ui.test.tsx.
      `SELECT * FROM orders
       WHERE customer_id = ?
         AND status NOT IN ('pending_payment', 'cancelled')
       ORDER BY datetime(created_at) DESC, id DESC`
    )
    .bind(customerId)
    .all<Record<string, unknown>>();

  if (orderRows.length === 0) return [];

  const orderIds = orderRows.map((row) => row.id as number);
  const placeholders = orderIds.map(() => '?').join(',');

  const { results: itemRows } = await db
    .prepare(
      `SELECT order_items.*,
              CASE WHEN artist_pick_orders.order_id IS NULL THEN products.name
                ELSE 'Artist’s Pick · ' || menus.title END AS product_name
       FROM order_items
       LEFT JOIN products ON products.id = order_items.product_id
       LEFT JOIN artist_pick_orders ON artist_pick_orders.order_id = order_items.order_id
       LEFT JOIN menus ON menus.id = artist_pick_orders.menu_id
       WHERE order_items.order_id IN (${placeholders})`
    )
    .bind(...orderIds)
    .all<Record<string, unknown>>();

  const itemsByOrderId = new Map<number, ReceiptItem[]>();
  for (const row of itemRows) {
    const base = dbOrderItemToOrderItem(row);
    const displayName = orderItemDisplayName({
      productId: (row.product_id as number | null) ?? null,
      productName: (row.product_name as string | null) ?? null,
    });
    const list = itemsByOrderId.get(base.orderId) ?? [];
    list.push({ ...base, displayName });
    itemsByOrderId.set(base.orderId, list);
  }

  // An order made from a quote has no lines of its own (lib/quotes.ts): it shows the quote as one.
  const quotes = await quoteLines(db, orderRows.filter((r) => r.quote_id && !itemsByOrderId.has(r.id as number)).map((r) => r.id as number));
  for (const [orderId, q] of quotes) {
    itemsByOrderId.set(orderId, [{ id: 0, orderId, productId: 0, quantity: 1, unitPrice: q.amount, size: null, displayName: quoteLineName(q.description) }]);
  }

  return orderRows.map((row) => ({
    order: dbOrderToOrder(row),
    items: itemsByOrderId.get(row.id as number) ?? [],
    pickup: isPickupOrder(row.fulfillment as string | null, row.shipping_address as string | null),
  }));
}

function formatOrderDate(iso: string): string {
  const d = new Date(iso.includes('T') ? iso : iso.replace(' ', 'T') + 'Z');
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function formatStatus(status: string): string {
  return status
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export default async function AccountPage() {
  const session = await auth();
  // LeftHandDev lands admins and shoppers here alike; the admin goes on to the catalog.
  const sendTo = accountRedirect(session?.user?.role);
  if (sendTo || !session) redirect(sendTo ?? '/login?callbackUrl=/account');

  const customerId = session.user.customerId;
  const receipts = customerId ? await getCustomerReceipts(customerId) : [];

  return (
    <BuiltPage pageKey="account" title="Your account">
      <div className={styles.page}>
        <h1 className={styles.title}>Account</h1>

        <p className={styles.email}>
          Signed in as <strong>{session?.user?.email}</strong>.
        </p>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
          <Link href="/account/collection" className="btn">My collection</Link>
          <SignOutButton className="btn-outline" />
        </div>

        <section className={styles.receiptsSection}>
          <h2 className={styles.subtitle}>Past Orders</h2>
          {receipts.length === 0 ? (
            <p className={styles.empty}>You haven&apos;t placed any orders yet.</p>
          ) : (
            <ul className={styles.receiptList}>
              {receipts.map(({ order, items, pickup }) => (
                <li key={order.id} className={styles.receipt}>
                  <header className={styles.receiptHeader}>
                    <div>
                      <p className={styles.orderNum}><Link href={`/orders/${order.id}`} className={styles.orderLink}>Order #{order.id}</Link></p>
                      <p className={styles.orderMeta}>
                        {formatOrderDate(order.createdAt)} · {pickup && order.status === 'delivered' ? 'Picked up' : formatStatus(order.status)}
                      </p>
                    </div>
                    <p className={styles.orderTotal}>{formatPrice(order.totalAmount)}</p>
                  </header>
                  {items.length > 0 && (
                    <ul className={styles.itemList}>
                      {items.map((item) => (
                        <li key={item.id} className={styles.item}>
                          <span>
                            {withSize(item.displayName, item.size)} × {item.quantity}
                          </span>
                          <span>{formatPrice(item.unitPrice * item.quantity)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                  <p className={styles.viewOrder}><Link href={`/orders/${order.id}`}>View order and its status</Link></p>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className={styles.receiptsSection}>
          <h2 className={styles.subtitle}>Your Data</h2>
          <p className={styles.dataNote}>
            To get a copy of the personal data we hold about you,{' '}
            <a
              href={`mailto:${LEGAL.supportEmail}?subject=${encodeURIComponent('Data request')}&body=${encodeURIComponent(`Please send me a copy of the personal data you hold for ${session.user.email ?? 'my account'}.`)}`}
            >
              email {LEGAL.supportEmail}
            </a>
            , or use the <Link href="/privacy/request">data request form</Link>. We prepare exports by hand and aim to reply within 45 days. See the{' '}
            <Link href="/privacy">Privacy Policy</Link>.
          </p>
          <DeleteAccountForm email={session.user.email ?? ''} />
        </section>
      </div>
    </BuiltPage>
  );
}
