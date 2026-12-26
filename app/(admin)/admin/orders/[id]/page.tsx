import Link from 'next/link';
import { ArrowLeft } from '@phosphor-icons/react/dist/ssr';
import { notFound } from 'next/navigation';
import ui from '../../admin-ui.module.css';
import styles from '../orders.module.css';
import Choices from '@/components/admin-ui/Choices';
import Tasks from '@/components/admin-ui/Tasks';
import { getSettings } from '@/lib/catalog';
import { getShopStatus } from '@/lib/go-live';
import { pickupInstructions } from '@/lib/email/templates/status-update';
import { orderLabel } from '@/lib/admin-order-label';
import s from './order.module.css';
import { emailKindLabel, isPickupOrder, orderDate, orderDateTime } from '@/lib/order-labels';
import { getD1 } from '@/lib/db';
import { getOrderWithDetails } from '@/lib/orders';
import { formatPrice } from '@/lib/utils';
import FulfilmentForm from './FulfilmentForm';
import ArtistPickForm from './ArtistPickForm';
import { getArtistPickOrder } from '@/lib/artist-picks';
import RefundForm from './RefundForm';
import { site } from '@/lib/site';
import { orderGift } from '@/lib/gift-redeem';
import { firstOrderClaim, settleFirstOrder } from '@/lib/first-order';
import { connectConfig } from '@/lib/stripe-connect';
import { refundedInAll } from '@/lib/admin-orders';
import { refundedGoods, shareDue } from '@/lib/shop-fee';
import OrderItems from '@/components/admin-ui/OrderItems';

export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ id: string }>; searchParams?: Promise<{ pick?: string; task?: string }> };

interface EmailRow {
  kind: string;
  success: number;
  error: string | null;
  created_at: string;
}

export default async function AdminOrderPage({ params, searchParams }: RouteContext) {
  const { id } = await params;
  const query = await searchParams;
  const orderId = parseInt(id, 10);
  if (!Number.isFinite(orderId)) notFound();

  const details = await getOrderWithDetails(orderId, { showArtistPiece: true });
  if (!details) notFound();
  const { order, customer, items } = details;

  const db = getD1();
  const artistPick = details.artistPick ? await getArtistPickOrder(db, orderId) : null;
  const extra = await db
    .prepare('SELECT stripe_payment_intent_id AS pi, refunded_amount, card_refunded_amount, paid_at, delivered_at, fulfillment, shipping_amount, tax_amount, tax_calculation_id, tax_transaction_id, discount_amount, COALESCE(discount_code, auto_discount_label) AS discount_code, fee_cents, fee_basis_cents, fee_charge_cents, fee_refunded_basis_cents FROM orders WHERE id = ?')
    .bind(orderId)
    .first<{ fee_cents: number | null; fee_basis_cents: number | null; fee_charge_cents: number | null; fee_refunded_basis_cents: number | null; pi: string | null; refunded_amount: number | null; card_refunded_amount: number | null; paid_at: string | null; delivered_at: string | null; fulfillment: 'ship' | 'pickup' | null; shipping_amount: number | null; tax_amount: number | null; tax_calculation_id: string | null; tax_transaction_id: string | null; discount_amount: number | null; discount_code: string | null }>();
  const gift = await orderGift(db, orderId);
  // The first-order discount given back after paying (lib/first-order.ts): it shows in the refunded figures, so say so.
  // A claim still waiting is tried again here too: a site without the daily trigger has no other retry.
  await settleFirstOrder(db, orderId).catch(() => null);
  const first = await firstOrderClaim(db, orderId);
  const { results: texts } = await db
    .prepare('SELECT id, personalization FROM order_items WHERE order_id = ? AND personalization IS NOT NULL')
    .bind(orderId)
    .all<{ id: number; personalization: string }>();
  const textById = new Map(texts.map((t) => [t.id, t.personalization]));
  // Each line's share of the order's discount (migration 0119), so a refund of one line can be what was paid for it.
  const { results: shares } = await db
    .prepare('SELECT id, discount_amount FROM order_items WHERE order_id = ? AND discount_amount > 0')
    .bind(orderId)
    .all<{ id: number; discount_amount: number }>()
    .catch(() => ({ results: [] as { id: number; discount_amount: number }[] }));
  const shareById = new Map(shares.map((r) => [r.id, r.discount_amount]));
  const { results: emails } = await db
    .prepare('SELECT kind, success, error, created_at FROM email_log WHERE order_id = ? ORDER BY id DESC LIMIT 20')
    .bind(orderId)
    .all<EmailRow>();

  const disputes = connectConfig()
    ? (await db.prepare('SELECT dispute_id, status FROM stripe_connect_disputes WHERE order_id = ?')
      .bind(orderId).all<{ dispute_id: string; status: string }>()).results
    : [];
  const refunded = extra ? refundedInAll(extra) : 0;
  // 'cancelled' only comes from Stripe cancelling an unpaid checkout (payment_intent.canceled).
  const unpaid = order.status === ('pending_payment' as string) || order.status === 'cancelled';
  // The same rule as the buyer's page and the status email (an older pickup order has no saved method).
  const pickup = isPickupOrder(extra?.fulfillment, order.shippingAddress);
  // publiSH's share of this sale (lib/shop-fee.ts), shown only on a paid order that carried one. What has come back is
  // what Stripe's application-fee refunds gave back (shop_fee_refunds, one row per refund: lib/shop-fee-return.ts), never
  // an estimate; what is still due back (goods refunded, or a chargeback lost, whose share Stripe couldn't be asked for
  // yet) is said apart, and is tried again by the webhook and the scheduled job.
  const shareCents = !unpaid && Number(extra?.fee_cents) > 0 ? Number(extra!.fee_cents) : 0;
  const shareBack = shareCents > 0
    ? Number((await db.prepare('SELECT COALESCE(SUM(amount_cents), 0) AS c FROM shop_fee_refunds WHERE order_id = ?').bind(orderId).first<{ c: number }>())?.c ?? 0)
    : 0;
  const shareOwed = shareCents > 0
    ? Math.max(0, shareDue(shareCents, Number(extra?.fee_basis_cents ?? 0), Math.max(Number(extra?.fee_refunded_basis_cents ?? 0), refundedGoods(Number(extra?.fee_basis_cents ?? 0), extra?.fee_charge_cents, Math.round((extra?.refunded_amount ?? 0) * 100))), disputes.some((d) => d.status === 'lost')) - shareBack)
    : 0;

  const [settings, shopStatus] = pickup && !unpaid
    ? await Promise.all([getSettings(db).catch(() => null), getShopStatus(db)])
    : [null, null];
  const recipient = customer && !customer.email.endsWith('@deleted.invalid')
    ? { name: customer.name, email: customer.email }
    : null;

  return (
    <div className={styles.detail}>
      <div className="admin-page-header--tight">
        <div className={styles.orderHeading}>
          <Link href="/admin/orders" aria-label="Back to orders" className={ui.back}>
            <ArrowLeft size={14} aria-hidden="true" /> Orders
          </Link>
          <h1 className={ui.title}>Order #{order.id}</h1>
        </div>
        {customer?.name && <strong>{customer.name}</strong>}
        <p className={s.status}>
          <span className={s.badge}>{orderLabel(order.status, pickup)}</span>
          <span>{pickup ? 'Local pickup' : 'Shipping'}</span>
          <span>Total {formatPrice(order.totalAmount)}</span>
          <span>{extra?.paid_at ? 'Paid' : 'Not paid'}</span>
          {refunded > 0 && <span>Refunded {formatPrice(refunded)}</span>}
        </p>
      </div>

      <Tasks
        key={query?.task}
        initialIndex={!unpaid && query?.task === 'update' ? 1 : 0}
        label="Order tasks"
        names={unpaid ? ['Order', 'Emails'] : ['Order', 'Update', 'History']}
      >
        <div className={styles.taskBody}>
          {disputes.map(dispute => (
            <p key={dispute.dispute_id}>Stripe dispute: {dispute.status.replaceAll('_', ' ')}. <a href="https://dashboard.stripe.com/">View in Stripe</a></p>
          ))}
          <h2 className={ui.sectionTitle}>Customer</h2>
          {customer ? (
            <p>
              {customer.name} &middot; <a href={`mailto:${customer.email}?subject=${encodeURIComponent(`Your ${site().name} order #${order.id}`)}`}>{customer.email}</a>
              {customer.phone ? ` · ${customer.phone}` : ''}
            </p>
          ) : (
            <p>No customer on this order.</p>
          )}
          <p style={{ whiteSpace: 'pre-wrap' }}>
            {pickup ? (
              <><strong>Local pickup:</strong> {order.shippingAddress?.replace(/^Local pickup\n?/, '') || 'no name on file'}</>
            ) : (
              <><strong>Ship to:</strong> {order.shippingAddress ?? 'none on file'}</>
            )}
            <br />
            <strong>Shipping charged:</strong> {extra?.shipping_amount ? formatPrice(extra.shipping_amount) : 'none'}
            {gift && (
              <>
                <br />
                <strong>Gift card:</strong> ••{gift.last4} {gift.state === 'released' ? 'held' : 'paid'} {formatPrice(gift.cents / 100)}
                {gift.state === 'released' ? ' (given back: the order wasn’t paid)' : gift.state === 'held' ? ' (held until the payment goes through)' : ''}
                {gift.refundedCents > 0 ? `; ${formatPrice(gift.refundedCents / 100)} put back on it by refunds` : ''}. A refund goes back the way it was paid.
              </>
            )}
            {first && first.cents > 0 && (
              <>
                <br />
                <strong>First-order discount:</strong> {formatPrice(first.cents / 100)} given back after paying
                {first.giftCents > 0 ? ` (${formatPrice(first.giftCents / 100)} of it on the gift card)` : ''}
                {first.state === 'done'
                  ? '. It is included in the refunded total.'
                  : first.state === 'superseded'
                    ? `: not paid, ${first.lastError ?? 'the order was refunded by hand first'}`
                    : `, not through yet: tried again when this page or the buyer’s confirmation page is opened (at most every 10 minutes), and each day for 60 days where the daily job runs${first.lastError ? ` (last try: ${first.lastError})` : ''}.`}
              </>
            )}
            {shareCents > 0 && (
              <>
                <br />
                <strong>publiSH&rsquo;s share of this sale:</strong> {formatPrice(shareCents / 100)}
                {shareBack > 0 && <>, {formatPrice(shareBack / 100)} given back</>}
                {shareOwed > 0 && <> ({formatPrice(shareOwed / 100)} more is due back and is being sent again)</>}
              </>
            )}
            {(extra?.discount_amount ?? 0) > 0 && (
              <>
                <br />
                <strong>Discount:</strong> {extra!.discount_code} took {formatPrice(extra!.discount_amount!)} off the pieces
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

          {artistPick && <ArtistPickForm order={artistPick} message={query?.pick} reservedName={items[0]?.productName} />}
          <h2 className={ui.sectionTitle}>Items</h2>
          <OrderItems items={items.map(item => {
            const share = shareById.get(item.id);
            return {
              id: item.id,
              name: item.productName + (item.size ? ` (${item.size})` : ''),
              quantity: item.quantity,
              unitPrice: formatPrice(item.unitPrice),
              totalAfterDiscount: share === undefined ? undefined : formatPrice(Math.max(0, Math.round((item.unitPrice * item.quantity - share) * 100) / 100)),
              finalSale: item.finalSale,
              personalization: textById.get(item.id),
            };
          })} />

          {unpaid && <p>This checkout was never paid (or Stripe cancelled it), so there is nothing to fulfil or refund.</p>}
        </div>
        {!unpaid && (
          <div className={styles.taskBody} role="group" aria-label="Fulfilment">
            {artistPick && !artistPick.chosen_at && !artistPick.revealed_at && (
              <p className={ui.help}>Save the artist’s choice and note in the Order tab before fulfilling this order.</p>
            )}
            <FulfilmentForm
              key={order.id + (order.status === 'refunded' ? '-final' : '-active')}
              fulfillment={pickup ? 'pickup' : 'ship'}
              instructions={pickup ? pickupInstructions(settings?.pickupDetails) : undefined}
              offlinePickup={shopStatus?.live === false}
              recipient={recipient}
              orderId={order.id}
              status={order.status}
              carrier={order.trackingCarrier ?? ''}
              tracking={order.trackingNumber ?? ''}
              fullyRefunded={Math.round(refunded * 100) >= Math.round(order.totalAmount * 100) && order.totalAmount > 0}
            />
          </div>
        )}
        <div className={styles.taskBody}>
          {!unpaid && (
            <details className={s.refund} open={refunded > 0}>
              <summary>Refund this order</summary>
              {shareCents > 0 && (
                <p className="admin-subtitle">
                  publiSH&rsquo;s share of this sale: {formatPrice(shareCents / 100)}. A refund to the card gives back the share on the goods
                  refunded (a refund is split between goods, sales tax and shipping in proportion, as the sales tax record splits it), the same whether it is made here or in Stripe
                  {shareBack > 0 ? `; ${formatPrice(shareBack / 100)} has come back so far` : ''}.
                </p>
              )}
              <RefundForm
                orderId={order.id}
                total={order.totalAmount}
                refunded={refunded}
                hasPayment={Boolean(extra?.pi) || gift?.state === 'charged'}
                via={gift?.state === 'charged' ? (extra?.pi ? 'both' : 'card') : 'stripe'}
              />
            </details>
          )}
          <details>
            <summary>Order dates</summary>
            <p>Placed {orderDate(order.createdAt)}</p>
            {extra?.paid_at && <p>Paid {orderDate(extra.paid_at)}</p>}
            {extra?.delivered_at && (
              <p>{pickup ? 'Picked up' : 'Delivered'} {orderDate(extra.delivered_at)}. The 7-day return window counts from the {pickup ? 'pickup' : 'delivery'} date.</p>
            )}
          </details>
          <h2 className={ui.sectionTitle}>Emails sent for this order</h2>
          {emails.length === 0 ? (
            <p>None logged.</p>
          ) : (
            <Choices as="ul" noun="emails" className={s.emails}>
              {emails.map((e, i) => (
                <li key={i}>
                  <span>{emailKindLabel(e.kind)} &mdash; {e.success ? 'sent' : <span className={s.failed}>failed ({e.error ?? 'unknown'})</span>}</span>
                  <time>{orderDateTime(e.created_at)}</time>
                </li>
              ))}
            </Choices>
          )}
        </div>
      </Tasks>
    </div>
  );
}
