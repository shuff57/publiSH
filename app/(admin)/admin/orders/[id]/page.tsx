import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getD1 } from '@/lib/db';
import { getOrderWithDetails } from '@/lib/orders';
import { formatPrice } from '@/lib/utils';
import FulfilmentForm from './FulfilmentForm';
import RefundForm from './RefundForm';
import { site } from '@/lib/site';

export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ id: string }> };

interface EmailRow {
  kind: string;
  success: number;
  error: string | null;
  created_at: string;
}

export default async function AdminOrderPage({ params }: RouteContext) {
  const { id } = await params;
  const orderId = parseInt(id, 10);
  if (!Number.isFinite(orderId)) notFound();

  const details = await getOrderWithDetails(orderId);
  if (!details) notFound();
  const { order, customer, items } = details;

  const db = getD1();
  const extra = await db
    .prepare('SELECT stripe_payment_intent_id AS pi, refunded_amount AS refunded, paid_at, delivered_at, fulfillment, shipping_amount, tax_amount, tax_calculation_id, tax_transaction_id, discount_amount, discount_code FROM orders WHERE id = ?')
    .bind(orderId)
    .first<{ pi: string | null; refunded: number | null; paid_at: string | null; delivered_at: string | null; fulfillment: 'ship' | 'pickup' | null; shipping_amount: number | null; tax_amount: number | null; tax_calculation_id: string | null; tax_transaction_id: string | null; discount_amount: number | null; discount_code: string | null }>();
  const { results: texts } = await db
    .prepare('SELECT id, personalization FROM order_items WHERE order_id = ? AND personalization IS NOT NULL')
    .bind(orderId)
    .all<{ id: number; personalization: string }>();
  const textById = new Map(texts.map((t) => [t.id, t.personalization]));
  const { results: emails } = await db
    .prepare('SELECT kind, success, error, created_at FROM email_log WHERE order_id = ? ORDER BY id DESC LIMIT 20')
    .bind(orderId)
    .all<EmailRow>();

  const refunded = extra?.refunded ?? 0;
  // 'cancelled' only comes from Stripe cancelling an unpaid checkout (payment_intent.canceled).
  const unpaid = order.status === ('pending_payment' as string) || order.status === 'cancelled';

  return (
    <div>
      <div className="admin-page-header--tight">
        <p>
          <Link href="/admin/orders" className="btn-outline">
            Back to orders
          </Link>
        </p>
        <h1 className="admin-h1">Order #{order.id}</h1>
        <p className="admin-subtitle">
          {order.status.replace(/_/g, ' ')} &middot; placed {order.createdAt} &middot; paid {extra?.paid_at ?? 'unknown'} &middot;{extra?.delivered_at ? ` delivered ${extra.delivered_at} (the 7-day return window counts from here) \u00b7` : ''} total {formatPrice(order.totalAmount)}
          {refunded > 0 ? ` · refunded ${formatPrice(refunded)}` : ''}
        </p>
      </div>

      <h2 className="admin-h2">Customer</h2>
      {customer ? (
        <p>
          {customer.name} &middot; <a href={`mailto:${customer.email}?subject=${encodeURIComponent(`Your ${site().name} order #${order.id}`)}`}>{customer.email}</a>
          {customer.phone ? ` · ${customer.phone}` : ''}
        </p>
      ) : (
        <p>No customer on this order.</p>
      )}
      <p style={{ whiteSpace: 'pre-wrap' }}>
        {extra?.fulfillment === 'pickup' ? (
          <><strong>Local pickup:</strong> {order.shippingAddress?.replace(/^Local pickup\n?/, '') || 'no name on file'}</>
        ) : (
          <><strong>Ship to:</strong> {order.shippingAddress ?? 'none on file'}</>
        )}
        <br />
        <strong>Shipping charged:</strong> {extra?.shipping_amount ? formatPrice(extra.shipping_amount) : 'none'}
        {(extra?.discount_amount ?? 0) > 0 && (
          <>
            <br />
            <strong>Discount code:</strong> {extra!.discount_code} took {formatPrice(extra!.discount_amount!)} off the pieces
          </>
        )}
        {extra?.tax_calculation_id && (
          <>
            <br />
            <strong>Sales tax:</strong> {formatPrice(extra.tax_amount ?? 0)}
            {/* Paid orders record the tax in Stripe for the tax reports; say so if that failed. */}
            {extra.paid_at && !extra.tax_transaction_id && (
              <span style={{ color: 'var(--warn-text)' }}> (not recorded in Stripe Tax: tell your web host)</span>
            )}
          </>
        )}
      </p>
      {order.notes && (
        <p style={{ whiteSpace: 'pre-wrap' }}>
          <strong>Notes:</strong> {order.notes}
        </p>
      )}

      <h2 className="admin-h2">Items</h2>
      <ul>
        {items.map((it) => (
          <li key={it.id}>
            {it.quantity} &times; {it.productName}
            {it.size ? ` (${it.size})` : ''} &mdash; {formatPrice(it.unitPrice)} each
            {it.finalSale ? ' · final sale' : ''}
            {textById.get(it.id) && (
              <>
                <br />
                <strong>Print exactly:</strong> <code>{textById.get(it.id)}</code>
              </>
            )}
          </li>
        ))}
      </ul>

      {unpaid ? (
        <p>This checkout was never paid (or Stripe cancelled it), so there is nothing to fulfil or refund.</p>
      ) : (
        <>
          <h2 className="admin-h2">Fulfilment</h2>
          <p className="admin-subtitle">
            Changing the status emails the customer (with the Returns link, and the carrier and tracking number
            for shipped). Saving only carrier or tracking sends nothing.
          </p>
          <FulfilmentForm
            fulfillment={extra?.fulfillment ?? 'ship'}
            orderId={order.id}
            status={order.status}
            carrier={order.trackingCarrier ?? ''}
            tracking={order.trackingNumber ?? ''}
            fullyRefunded={Math.round(refunded * 100) >= Math.round(order.totalAmount * 100) && order.totalAmount > 0}
          />

          <h2 className="admin-h2">Refund</h2>
          <RefundForm
            orderId={order.id}
            total={order.totalAmount}
            refunded={refunded}
            hasPayment={Boolean(extra?.pi)}
          />
        </>
      )}

      <h2 className="admin-h2">Emails sent for this order</h2>
      {emails.length === 0 ? (
        <p>None logged.</p>
      ) : (
        <ul>
          {emails.map((e, i) => (
            <li key={i}>
              {e.created_at} &mdash; {e.kind} &mdash; {e.success ? 'sent' : `failed (${e.error ?? 'unknown'})`}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
