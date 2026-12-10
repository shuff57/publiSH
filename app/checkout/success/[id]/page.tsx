import { notFound } from 'next/navigation';
import Link from 'next/link';
import { getD1 } from '@/lib/db';
import { getOrderWithDetails } from '@/lib/orders';
import { syncOrderPayment } from '@/lib/payments';
import { menuPrice } from '@/lib/format';
import CartClearOnMount from '@/components/CartClearOnMount';
import { auth } from '@/lib/auth/config';
import { constantTimeEqual } from '@/lib/auth/hex';
import styles from './success.module.css';
import { site } from '@/lib/site';
import { shopWords } from '@/lib/shop-words';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Order confirmed' };

interface PageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ view?: string }>;
}

export default async function CheckoutSuccessPage({ params, searchParams }: PageProps) {
  const [{ id }, { view }] = await Promise.all([params, searchParams]);
  const orderId = Number(id);
  if (!Number.isInteger(orderId) || orderId <= 0) notFound();

  const db = getD1();
  const [details, session] = await Promise.all([getOrderWithDetails(orderId), auth()]);
  if (!details) notFound();
  const { order, customer, items } = details;

  // Order ids are sequential, so the page needs the per-order token (or the owner / admin).
  const authorized =
    session?.user?.role === 'admin' ||
    (session?.user?.customerId != null && session.user.customerId === order.customerId) ||
    Boolean(view && order.viewToken && constantTimeEqual(view, order.viewToken));
  if (!authorized) notFound();

  // Marks the order paid if Stripe says so and the webhook has not arrived yet.
  const status = (await syncOrderPayment(db, orderId)) ?? order.status;
  const extra = await db
    .prepare('SELECT fulfillment, shipping_amount, tax_amount, discount_amount, discount_code FROM orders WHERE id = ?')
    .bind(orderId)
    .first<{ fulfillment: 'ship' | 'pickup'; shipping_amount: number; tax_amount: number | null; discount_amount: number | null; discount_code: string | null }>();
  const pickup = extra?.fulfillment === 'pickup';
  const paid = status !== 'pending_payment' && status !== 'cancelled';
  const subtotal = items.reduce((s, it) => s + it.unitPrice * it.quantity, 0);

  return (
    <div className={`site-container ${styles.page}`}>
      {paid && <CartClearOnMount />}

      <p className={styles.label}>{paid ? `Order #${order.id}` : status === 'cancelled' ? 'Order cancelled' : 'Payment processing'}</p>
      <h1 className={styles.heading}>
        {paid ? `Thank you${customer ? `, ${customer.name.split(' ')[0]}` : ''}.` : status === 'cancelled' ? 'This order was cancelled.' : 'Almost there.'}
      </h1>
      <p className={styles.intro}>
        {paid
          ? pickup
            ? `Your order is in. We will email ${customer?.email ?? 'you'} when it is ready to pick up.`
            : `Your order is in. A receipt is on its way to ${customer?.email ?? 'your inbox'}, and we will email you when it ships.`
          : status === 'cancelled'
            ? 'No payment was taken. Your cart is still saved if you want to try again.'
            : 'Your bank is still confirming the payment. This page will show the order once it does; refresh in a minute.'}
      </p>

      <div className={styles.box}>
        <ul className={styles.items}>
          {items.map((it) => (
            <li key={it.id} className={styles.item}>
              <span>
                <span className={styles.name}>{it.productName}</span>
                {it.size && <span className={styles.opts}>{it.size}</span>}
                {it.quantity > 1 && <span className={styles.opts}>Quantity {it.quantity}</span>}
              </span>
              <span>{menuPrice(it.unitPrice * it.quantity)}</span>
            </li>
          ))}
        </ul>
        <dl className={styles.sums}>
          <div><dt>Subtotal</dt><dd>{menuPrice(subtotal)}</dd></div>
          {(extra?.discount_amount ?? 0) > 0 && <div><dt>Discount{extra!.discount_code ? ` (${extra!.discount_code})` : ''}</dt><dd>−{menuPrice(extra!.discount_amount!)}</dd></div>}
          <div><dt>{pickup ? 'Local pickup' : 'Shipping'}</dt><dd>{(extra?.shipping_amount ?? 0) === 0 ? 'Free' : menuPrice(extra!.shipping_amount)}</dd></div>
          {(extra?.tax_amount ?? 0) > 0 && <div><dt>Sales tax</dt><dd>{menuPrice(extra!.tax_amount!)}</dd></div>}
          <div className={styles.total}><dt>Total</dt><dd>{menuPrice(order.totalAmount)}</dd></div>
        </dl>
        {!pickup && order.shippingAddress && (
          <div className={styles.ship}>
            <p className={styles.shipLabel}>Shipping to</p>
            <p className={styles.shipAddr}>{order.shippingAddress}</p>
          </div>
        )}
      </div>

      <div className={styles.actions}>
        <Link href={shopWords(site()).backHref} className="btn">{shopWords(site()).backHome}</Link>
        <Link href="/custom" className="btn-outline">{shopWords(site()).ask}</Link>
      </div>
    </div>
  );
}
