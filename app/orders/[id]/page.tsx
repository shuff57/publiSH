import { LEGAL } from '@/lib/legal';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft } from '@phosphor-icons/react/dist/ssr';
import { getOrderWithDetails } from '@/lib/orders';
import { getD1 } from '@/lib/db';
import { site } from '@/lib/site';
import { orderShipping } from '@/lib/order-shipping';
import { isDropStore } from '@/lib/storefront';
import { formatPrice, withSize } from '@/lib/utils';
import { auth } from '@/lib/auth/config';
import { constantTimeEqual } from '@/lib/auth/hex';
import { buyerStatusLabel, buyerSteps, isPickupOrder } from '@/lib/order-labels';
import styles from './orders.module.css';

export const dynamic = 'force-dynamic';

interface PageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ view?: string }>;
}

// The timeline's steps and words (shipped or pickup) come from lib/order-labels.ts. A cancelled or refunded
// order shows a single final state, not a step.

export default async function OrderTrackingPage({ params, searchParams }: PageProps) {
  const [{ id }, { view }] = await Promise.all([params, searchParams]);
  const orderId = parseInt(id, 10);
  if (!Number.isFinite(orderId)) notFound();

  const [details, session] = await Promise.all([getOrderWithDetails(orderId), auth()]);
  if (!details) notFound();

  const { order, items, artistPick } = details;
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
    .prepare('SELECT fulfillment, shipping_amount, tax_amount, discount_amount, COALESCE(discount_code, auto_discount_label) AS discount_code FROM orders WHERE id = ?')
    .bind(orderId)
    .first<{ fulfillment: 'ship' | 'pickup' | null; shipping_amount: number | null; tax_amount: number | null; discount_amount: number | null; discount_code: string | null }>()
    .catch(() => null);

  const cancelled = order.status === 'cancelled' || order.status === 'refunded';
  // A pickup order also saves "Local pickup" (and the buyer's name and phone) where a shipped one keeps its address
  // (app/api/checkout/session/route.ts, lib/quote-pay.ts), so the heading is right even if the charges lookup fails.
  const pickup = isPickupOrder(charges?.fulfillment, order.shippingAddress);
  // A shop that quotes shipping afterwards says so where "Free" would be.
  const { quoted, included } = await orderShipping(getD1(), order.id, { shippingAmount: charges?.shipping_amount, taxAmount: charges?.tax_amount, pickup });
  // A drop shop prints nothing to order: its orders are "Processing", as its status email says.
  const drop = isDropStore(site());
  const words = (label: string) => (drop && label === 'Being made' ? 'Processing' : label);
  const steps = cancelled ? null : buyerSteps(order.status, pickup);

  return (
    <div className={`site-container ${styles.page}`}>
      {session?.user?.role === 'customer' && (
        <Link href="/account" className={styles.back}>
          <ArrowLeft size={14} weight="light" aria-hidden="true" /> Account
        </Link>
      )}
      <p className={styles.label}>Order Status</p>
      <h1 className={styles.heading}>
        Order <span className={styles.orderNum}>#{order.id}</span>
      </h1>
      <p className={styles.intro}>
        {cancelled
          ? order.status === 'refunded'
            ? 'This order has been refunded.'
            : 'This order has been cancelled.'
          : `Status: ${words(buyerStatusLabel(order.status, pickup))}.`}
      </p>

      <p className={styles.intro}>
        We email you each time your order moves. Questions? Email{' '}
        {LEGAL.supportEmail}.
      </p>
      <details className={styles.how}>
        <summary>How updates work</summary>
        <p className={styles.intro}>
          {pickup
            ? 'We update this page when we change your order’s status, and we email you when it is being made, ready for pickup, picked up or refunded (no email if the order was only edited or the customer record was deleted).'
            : 'We update this page when we change your order’s status, and we email you when we move it to processing, shipped, out for delivery, delivered or refunded (with the carrier and tracking number when it ships; no email if the order was only edited or the customer record was deleted). Nothing here follows the carrier, so it may not reflect every change right away.'}
        </p>
      </details>

      {cancelled ? (
        <div className={styles.cancelledBox}>{words(buyerStatusLabel(order.status, pickup))}</div>
      ) : steps ? (
        <ol className={styles.timeline}>
          {steps.map((step) => (
            <li key={step.status} className={styles.step} data-state={step.state}>
              <span className={styles.dot} aria-hidden="true" />
              <span className={styles.stepLabel}>{words(step.label)}</span>
            </li>
          ))}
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
        {Boolean(artistPick?.extraCents) && (
          <div className={styles.item}><span>Proud to Pay <span className={styles.note}>(your extra for the artist)</span></span><span>{formatPrice(artistPick!.extraCents / 100)}</span></div>
        )}
        {charges && (
          <>
            {(charges.discount_amount ?? 0) > 0 && (
              <div className={styles.item}>
                <span>Discount{charges.discount_code ? ` (${charges.discount_code})` : ''}</span>
                <span>−{formatPrice(charges.discount_amount!)}</span>
              </div>
            )}
            {quoted ? <p>{quoted}</p> : (
              <div className={styles.item}>
                <span>{pickup ? 'Local pickup' : 'Shipping'}</span>
                <span>{charges.shipping_amount ? formatPrice(charges.shipping_amount) : included ? 'Included' : 'Free'}</span>
              </div>
            )}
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
          <p className={`form-label ${styles.shipLabel}`}>{pickup ? 'Pickup' : 'Ship to'}</p>
          <p className={styles.shipAddr}>{order.shippingAddress}</p>
        </div>
      )}

      <div className={styles.actions}>
        {session?.user?.role === 'customer' ? (
          // An Artist's Pick order leads to the shelf where the piece will appear; going back is the quieter choice.
          artistPick ? (
            <>
              <Link href="/account/collection" className="btn">
                My collection
              </Link>
              <Link href="/account" className="btn-outline">
                Back to account
              </Link>
            </>
          ) : (
            <Link href="/account" className="btn">
              Back to Account
            </Link>
          )
        ) : (
          <Link href="/products" className="btn">
            Keep Browsing
          </Link>
        )}
      </div>
    </div>
  );
}
