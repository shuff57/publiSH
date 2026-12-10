import { LEGAL } from '@/lib/legal';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import { getOrderWithDetails } from '@/lib/orders';
import { getD1 } from '@/lib/db';
import { formatPrice, withSize } from '@/lib/utils';
import { auth } from '@/lib/auth/config';
import { constantTimeEqual } from '@/lib/auth/hex';
import type { OrderStatus } from '@/lib/types';
import styles from './orders.module.css';

export const dynamic = 'force-dynamic';

interface PageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ view?: string }>;
}

// Fulfillment progression shown in the timeline. 'cancelled' is handled
// separately — a cancelled order shows a single terminal state, not a step.
const TIMELINE: OrderStatus[] = [
  'pending',
  'processing',
  'shipped',
  'out_for_delivery',
  'delivered',
];

const STATUS_LABEL: Record<OrderStatus, string> = {
  pending: 'Order Placed',
  processing: 'Being made',
  ready_for_pickup: 'Ready for pickup',
  shipped: 'Shipped',
  out_for_delivery: 'Out for Delivery',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
  refunded: 'Refunded',
};

export default async function OrderTrackingPage({ params, searchParams }: PageProps) {
  const [{ id }, { view }] = await Promise.all([params, searchParams]);
  const orderId = parseInt(id, 10);
  if (!Number.isFinite(orderId)) notFound();

  const [details, session] = await Promise.all([getOrderWithDetails(orderId), auth()]);
  if (!details) notFound();

  const { order, items } = details;
  const hasFinalSale = items.some((it) => it.finalSale);

  // Gate identical to the checkout success page: sequential order IDs would
  // otherwise let any visitor enumerate other customers' PII.
  let authorized = false;
  if (session?.user?.role === 'admin') {
    authorized = true;
  } else if (session?.user?.customerId != null && session.user.customerId === order.customerId) {
    authorized = true;
  } else if (view && order.viewToken && constantTimeEqual(view, order.viewToken)) {
    authorized = true;
  }
  if (!authorized) notFound();

  const charges = await getD1()
    .prepare('SELECT fulfillment, shipping_amount, tax_amount, discount_amount, discount_code FROM orders WHERE id = ?')
    .bind(orderId)
    .first<{ fulfillment: 'ship' | 'pickup' | null; shipping_amount: number | null; tax_amount: number | null; discount_amount: number | null; discount_code: string | null }>()
    .catch(() => null);

  const cancelled = order.status === 'cancelled' || order.status === 'refunded';
  const currentStep = TIMELINE.indexOf(order.status);

  return (
    <div className={`site-container ${styles.page}`}>
      <p className={styles.label}>Order Status</p>
      <h1 className={styles.heading}>
        Order <span className={styles.orderNum}>#{order.id}</span>
      </h1>
      <p className={styles.intro}>
        {cancelled
          ? order.status === 'refunded'
            ? 'This order has been refunded.'
            : 'This order has been cancelled.'
          : `Status: ${STATUS_LABEL[order.status]}.`}
      </p>

      <p className={styles.intro}>
        We update this page when we change your order&rsquo;s status, and we email you when we move it to processing, shipped, out for delivery, delivered or refunded (with the carrier and tracking number when it ships; no email if the order was only edited or the customer record was deleted). Nothing here follows the carrier, so it may not reflect every change right away. For questions about your order, email{' '}
        {LEGAL.supportEmail}.
      </p>

      {cancelled ? (
        <div className={styles.cancelledBox}>{STATUS_LABEL[order.status]}</div>
      ) : currentStep > 0 ? (
        <ol className={styles.timeline}>
          {TIMELINE.map((step, i) => {
            const state =
              i < currentStep ? 'done' : i === currentStep ? 'current' : 'upcoming';
            return (
              <li key={step} className={styles.step} data-state={state}>
                <span className={styles.dot} aria-hidden="true" />
                <span className={styles.stepLabel}>{STATUS_LABEL[step]}</span>
              </li>
            );
          })}
        </ol>
      ) : null}

      {(order.trackingCarrier || order.trackingNumber) && (
        <div className={styles.trackingBox}>
          <p className={`form-label ${styles.trackingLabel}`}>Shipment</p>
          <p className={styles.trackingVal}>
            {order.trackingCarrier && <span>{order.trackingCarrier}</span>}
            {order.trackingNumber && (
              <span className={styles.trackingNum}>{order.trackingNumber}</span>
            )}
          </p>
        </div>
      )}

      <div className={styles.itemsBox}>
        <ul className={styles.itemList}>
          {items.map((item) => (
            <li key={item.id} className={styles.item}>
              <span>
                {withSize(item.productName, item.size)} × {item.quantity}
                {item.finalSale && <em> &middot; final sale</em>}
              </span>
              <span>{formatPrice(item.unitPrice * item.quantity)}</span>
            </li>
          ))}
        </ul>
        {charges && (
          <>
            {(charges.discount_amount ?? 0) > 0 && (
              <div className={styles.item}>
                <span>Discount{charges.discount_code ? ` (${charges.discount_code})` : ''}</span>
                <span>−{formatPrice(charges.discount_amount!)}</span>
              </div>
            )}
            <div className={styles.item}>
              <span>{charges.fulfillment === 'pickup' ? 'Local pickup' : 'Shipping'}</span>
              <span>{charges.shipping_amount ? formatPrice(charges.shipping_amount) : 'Free'}</span>
            </div>
            {(charges.tax_amount ?? 0) > 0 && (
              <div className={styles.item}>
                <span>Sales tax</span>
                <span>{formatPrice(charges.tax_amount!)}</span>
              </div>
            )}
          </>
        )}
        <div className={styles.totalRow}>
          <span>Total</span>
          <span>{formatPrice(order.totalAmount)}</span>
        </div>
      </div>

      {hasFinalSale && (
        <p className={styles.intro}>
          Items marked final sale are not returnable unless they arrive damaged, defective or wrong. See our{' '}
          <Link href="/returns">Returns &amp; Refunds</Link> policy.
        </p>
      )}

      {order.shippingAddress && (
        <div className={styles.shipping}>
          <p className={`form-label ${styles.shipLabel}`}>Ship to</p>
          <p className={styles.shipAddr}>{order.shippingAddress}</p>
        </div>
      )}

      <div className={styles.actions}>
        {session?.user?.role === 'customer' ? (
          <Link href="/account" className="btn">
            Back to Account
          </Link>
        ) : (
          <Link href="/products" className="btn">
            Keep Browsing
          </Link>
        )}
      </div>
    </div>
  );
}
