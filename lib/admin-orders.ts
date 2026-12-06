// Owner order tools (REMEDIATION_PLAN Step 1M/M2): fulfilment updates (status, carrier, tracking)
// and Stripe refunds. The /shipping, /returns, /orders and /privacy pages promise that these are
// done by hand; docs/RUNBOOK.md says how. Keep the three in step.

import { ORDER_STATUSES, type OrderStatus } from '@/lib/types';
import { createRefund } from '@/lib/stripe';
import { getOrderWithDetails } from '@/lib/orders';
import { sendStatusUpdate } from '@/lib/email/send';
import { DELAY_FLAG_DAYS } from '@/lib/owner-digest';

/** Unshipped orders this old (from payment) get a "delay notice due" flag. Defined in owner-digest so the daily email uses the same number. */
export { DELAY_FLAG_DAYS };
export const CARRIER_MAX = 40;
export const TRACKING_MAX = 100;

export type Failure = { ok: false; status: number; error: string };

interface OrderRow {
  id: number;
  status: string;
  total_amount: number;
  refunded_amount: number | null;
  tracking_carrier: string | null;
  tracking_number: string | null;
  stripe_payment_intent_id: string | null;
  /** 4U3D (migration 0042). */
  fulfillment?: 'ship' | 'pickup' | null;
}

async function loadOrder(db: D1Database, id: number): Promise<OrderRow | null> {
  return db
    .prepare(
      `SELECT id, status, total_amount, refunded_amount, tracking_carrier, tracking_number,
              stripe_payment_intent_id, fulfillment
         FROM orders WHERE id = ?`
    )
    .bind(id)
    .first<OrderRow>();
}

/** undefined = leave alone, '' = clear, otherwise trimmed text within the cap. */
function textField(v: unknown, max: number, label: string): string | null | undefined | Failure {
  if (v === undefined) return undefined;
  if (v === null) return null;
  if (typeof v !== 'string') return { ok: false, status: 400, error: `${label} must be text` };
  const t = v.trim();
  if (t.length > max) return { ok: false, status: 400, error: `${label} must be at most ${max} characters` };
  return t === '' ? null : t;
}

const cents = (dollars: number | null | undefined) => Math.round(Number(dollars ?? 0) * 100);

const isFailure = (v: unknown): v is Failure => typeof v === 'object' && v !== null && 'ok' in v;

export type FulfilmentResult =
  | { ok: true; orderId: number; status: OrderStatus; statusChanged: boolean }
  | Failure;

export async function updateOrderFulfilment(
  db: D1Database,
  id: number,
  input: { status?: unknown; carrier?: unknown; tracking?: unknown }
): Promise<FulfilmentResult> {
  const row = await loadOrder(db, id);
  if (!row) return { ok: false, status: 404, error: 'Not found' };
  if (row.status === 'pending_payment') {
    return { ok: false, status: 409, error: 'This order is not paid yet, so it cannot be fulfilled' };
  }

  let status = row.status as OrderStatus;
  if (input.status !== undefined) {
    if (typeof input.status !== 'string' || !ORDER_STATUSES.includes(input.status as OrderStatus)) {
      return { ok: false, status: 400, error: `status must be one of: ${ORDER_STATUSES.join(', ')}` };
    }
    status = input.status as OrderStatus;
  }
  if (status !== row.status) {
    // Cancelled and refunded are final: the customer was told so, and a later "shipped" email would
    // contradict it.
    if (row.status === 'cancelled' || row.status === 'refunded') {
      return {
        ok: false,
        status: 409,
        error: `This order is ${row.status}, so its status cannot be changed. Place a new order if needed.`,
      };
    }
    // 4U3D: pickup orders are never shipped, and shipped orders are never "ready for pickup".
    const pickup = row.fulfillment === 'pickup';
    if (pickup && (status === 'shipped' || status === 'out_for_delivery')) {
      return { ok: false, status: 400, error: 'This is a pickup order. Mark it "Ready for pickup" instead.' };
    }
    if (!pickup && status === 'ready_for_pickup') {
      return { ok: false, status: 400, error: 'This order ships. Mark it "Shipped" with a tracking number instead.' };
    }
    // A paid order is cancelled by refunding it (Refund button), which sets "refunded". A bare
    // "cancelled" would email the customer but move no money and no stock.
    if (status === 'cancelled') {
      return {
        ok: false,
        status: 400,
        error: 'Paid orders are cancelled by refunding them. Use the Refund button.',
      };
    }
    // "refunded" records that ALL the money went back (the email says "in full"). For a refund made
    // in the Stripe dashboard the charge.refunded webhook fills refunded_amount.
    if (status === 'refunded' && !(cents(row.refunded_amount) >= cents(row.total_amount) && cents(row.total_amount) > 0)) {
      return {
        ok: false,
        status: 400,
        error: Number(row.refunded_amount) > 0
          ? 'Only part of this order is refunded. Refund the rest with the Refund button, which sets the status.'
          : 'No refund is recorded on this order. Use the Refund button.',
      };
    }
  }

  const carrier = textField(input.carrier, CARRIER_MAX, 'carrier');
  if (isFailure(carrier)) return carrier;
  const tracking = textField(input.tracking, TRACKING_MAX, 'tracking number');
  if (isFailure(tracking)) return tracking;

  const nextCarrier = carrier === undefined ? row.tracking_carrier : carrier;
  const nextTracking = tracking === undefined ? row.tracking_number : tracking;
  if (status === 'shipped' && (!nextCarrier || !nextTracking)) {
    return { ok: false, status: 400, error: 'Shipped orders need a carrier and a tracking number' };
  }

  // Conditional on the status we loaded: a refund (button or charge.refunded) that landed since
  // then must not be overwritten by a stale "shipped" (cancelled/refunded are final).
  const res = await db
    .prepare(
      `UPDATE orders SET status = ?, tracking_carrier = ?, tracking_number = ?,
              delivered_at = CASE WHEN ? = 'delivered' AND status != 'delivered' THEN CURRENT_TIMESTAMP ELSE delivered_at END,
              updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = ?`
    )
    .bind(status, nextCarrier, nextTracking, status, id, row.status)
    .run();
  if (!res.meta?.changes) {
    return {
      ok: false,
      status: 409,
      error: 'This order changed while you were editing it (for example it was refunded). Reload the page and check it.',
    };
  }

  return { ok: true, orderId: id, status, statusChanged: status !== row.status };
}

export interface EmailOutcome {
  sent: boolean;
  error?: string;
}

/** Status email (carries the Returns link). Never throws: the order change has already been saved. */
export async function emailStatusUpdate(
  orderId: number,
  partialRefund?: { amount: number; totalRefunded: number }
): Promise<EmailOutcome> {
  try {
    const details = await getOrderWithDetails(orderId);
    if (!details?.customer || details.customer.email.endsWith('@deleted.invalid')) {
      return { sent: false, error: 'No customer email on this order' };
    }
    const result = await sendStatusUpdate({
      customer: { name: details.customer.name, email: details.customer.email },
      order: {
        id: details.order.id,
        trackingCarrier: details.order.trackingCarrier,
        trackingNumber: details.order.trackingNumber,
      },
      newStatus: details.order.status,
      viewToken: details.order.viewToken,
      ...(partialRefund ? { partialRefund } : {}),
    });
    return result.success ? { sent: true } : { sent: false, error: result.error ?? 'Email failed' };
  } catch (err) {
    console.error('[admin-orders] status email failed', { orderId, err });
    return { sent: false, error: 'Email failed' };
  }
}

export type RefundResult =
  | {
      ok: true;
      orderId: number;
      refundedAmount: number;
      refundedNow: number;
      fullyRefunded: boolean;
      restockedUnits: number;
      /** Set when the refund went through but putting the stock back failed (the owner restocks by hand). */
      restockError?: string;
    }
  | Failure;

export async function refundOrder(
  db: D1Database,
  id: number,
  input: { amount?: unknown; restock?: unknown; expectedRefunded?: unknown }
): Promise<RefundResult> {
  const row = await loadOrder(db, id);
  if (!row) return { ok: false, status: 404, error: 'Not found' };
  // 'cancelled' is only ever set by the payment_intent.canceled webhook on an unpaid checkout (a paid
  // order is cancelled by refunding it, which sets 'refunded'), so Stripe has nothing to refund.
  if (row.status === 'pending_payment' || row.status === 'cancelled') {
    return { ok: false, status: 409, error: 'This order was never paid, so there is nothing to refund' };
  }
  if (!row.stripe_payment_intent_id) {
    return {
      ok: false,
      status: 409,
      error: 'No Stripe payment is recorded on this order. Refund it in the Stripe dashboard.',
    };
  }

  const totalCents = cents(row.total_amount);
  const alreadyCents = cents(row.refunded_amount);
  // The Stripe idempotency key below includes alreadyCents. If the screen the owner is looking at
  // shows a different refunded figure than the database (for example the charge.refunded webhook
  // landed after a failed save), a repeat press would get a NEW key and refund twice. The form
  // sends the figure it displayed; any mismatch stops here and asks for a reload.
  if (input.expectedRefunded !== undefined) {
    if (typeof input.expectedRefunded !== 'number' || !Number.isFinite(input.expectedRefunded)) {
      return { ok: false, status: 400, error: 'expectedRefunded must be a number of dollars' };
    }
    if (cents(input.expectedRefunded) !== alreadyCents) {
      return {
        ok: false,
        status: 409,
        error:
          `The refunded amount on this order changed (now $${(alreadyCents / 100).toFixed(2)}, your screen showed ` +
          `$${input.expectedRefunded.toFixed(2)}). Nothing was sent to Stripe. Reload the order and check before refunding again.`,
      };
    }
  }
  const remainingCents = totalCents - alreadyCents;
  if (remainingCents <= 0) {
    return {
      ok: false,
      status: 409,
      error:
        row.status === 'refunded'
          ? 'This order is already fully refunded'
          : 'The money is already fully refunded (recorded from Stripe), but the status is still "' +
            row.status +
            '". Set the status to refunded in the Fulfilment section, which also emails the customer.',
    };
  }

  let amountCents = remainingCents;
  // Only a missing amount means "everything not yet refunded". null, '' and strings are errors so
  // a mistyped form value can never turn into a full refund.
  if (input.amount !== undefined) {
    if (typeof input.amount !== 'number' || !Number.isFinite(input.amount) || input.amount <= 0) {
      return { ok: false, status: 400, error: 'amount must be a positive number of dollars' };
    }
    amountCents = Math.round(input.amount * 100);
    if (amountCents < 1 || amountCents > remainingCents) {
      return {
        ok: false,
        status: 400,
        error: `amount must be between $0.01 and $${(remainingCents / 100).toFixed(2)} (the part not yet refunded)`,
      };
    }
  }
  const cumulativeCents = alreadyCents + amountCents;
  const fullyRefunded = cumulativeCents >= totalCents;

  const restock = input.restock === true;
  if (restock) {
    if (!fullyRefunded) {
      return { ok: false, status: 400, error: 'Restocking is only available when the whole order is refunded' };
    }
    const done = await db
      .prepare(
        `SELECT COUNT(*) AS n FROM stock_movements
          WHERE order_id = ? AND delta > 0 AND (reason LIKE 'cancel:%' OR reason LIKE 'refund:%')`
      )
      .bind(id)
      .first<{ n: number }>();
    if (done && done.n > 0) {
      return { ok: false, status: 409, error: 'Stock for this order was already restored' };
    }
  }

  try {
    await createRefund({
      paymentIntentId: row.stripe_payment_intent_id,
      amountCents,
      idempotencyKey: `refund-order-${id}-${alreadyCents}-${amountCents}`,
    });
  } catch (err) {
    console.error('[admin-orders] stripe refund failed', { orderId: id, err });
    return {
      ok: false,
      status: 502,
      error: `Stripe refused the refund: ${err instanceof Error ? err.message : 'unknown error'}`,
    };
  }

  // Same units as the charge.refunded webhook (dollars, cumulative). MAX keeps the larger value if
  // the webhook already wrote it. The webhook (lib/refund-record.ts) uses MAX too, so neither writer
// can move the number backwards.
  try {
    await db
      .prepare(
        `UPDATE orders
            SET refunded_amount = MAX(COALESCE(refunded_amount, 0), ?),
                status = CASE WHEN ? = 1 AND status = ? THEN 'refunded' ELSE status END,
                updated_at = CURRENT_TIMESTAMP
          WHERE id = ?`
      )
      // The amount is always recorded (the money moved). The status flips only if nobody changed it since it was
      // loaded; otherwise the Fulfilment form offers "refunded" because refunds now cover the total.
      .bind(cumulativeCents / 100, fullyRefunded ? 1 : 0, row.status, id)
      .run();
  } catch (err) {
    console.error('[admin-orders] refund made but not saved', { orderId: id, err });
    return {
      ok: false,
      status: 500,
      error:
        `Stripe accepted the refund of $${(amountCents / 100).toFixed(2)}, but saving it on the order failed. ` +
        'Do not refund again by hand. Reload the order: if it shows the refund, set the status to refunded ' +
        '(Fulfilment section) when the whole order is refunded; if not, press Refund again with the same amount ' +
        '(Stripe returns the same refund, it is not charged twice).',
    };
  }

  // The money has already moved and the status is saved. A failure here must not turn into a 500
  // that skips the refund email: report it as a warning instead. A retry of the button would stop at
  // "already fully refunded", so the owner restocks by hand (docs/RUNBOOK.md section 4).
  let restockedUnits = 0;
  let restockError: string | undefined;
  if (restock) {
    try {
      const { results: movements } = await db
        .prepare(`SELECT product_id, delta FROM stock_movements WHERE order_id = ? AND delta < 0`)
        .bind(id)
        .all<{ product_id: number; delta: number }>();
      if (movements.length > 0) {
        await db.batch(
          movements.flatMap((m) => [
            db.prepare('UPDATE products SET stock_qty = stock_qty + ? WHERE id = ?').bind(-m.delta, m.product_id),
            db
              .prepare('INSERT INTO stock_movements (product_id, delta, reason, order_id) VALUES (?, ?, ?, ?)')
              .bind(m.product_id, -m.delta, `refund:${id}`, id),
          ])
        );
        restockedUnits = movements.reduce((n, m) => n - m.delta, 0);
      }
    } catch (err) {
      console.error('[admin-orders] refund made but restock failed', { orderId: id, err });
      restockError =
        'The refund went through and the customer is being emailed, but putting the items back in stock failed. ' +
        'Do not press Refund again. Restock the items by hand in the catalog.';
    }
  }

  return {
    ok: true,
    orderId: id,
    refundedAmount: cumulativeCents / 100,
    refundedNow: amountCents / 100,
    fullyRefunded,
    restockedUnits,
    ...(restockError ? { restockError } : {}),
  };
}

/** Whole days since a SQLite UTC timestamp ("YYYY-MM-DD HH:MM:SS"). */
export function ageInDays(createdAt: string, now: number = Date.now()): number {
  const t = Date.parse(createdAt.includes('T') ? createdAt : createdAt.replace(' ', 'T') + 'Z');
  return Number.isFinite(t) ? Math.max(0, Math.floor((now - t) / 86_400_000)) : 0;
}

/**
 * Paid but not yet shipped, and old enough that the delay notice should be going out. Pass the
 * payment time (orders.paid_at); orders paid before migration 0036 fall back to the order date.
 */
export function delayNoticeDue(status: string, paidAt: string, now: number = Date.now()): boolean {
  return (status === 'pending' || status === 'processing') && ageInDays(paidAt, now) >= DELAY_FLAG_DAYS;
}

/** Statuses that count as "not shipped yet" for the nav badge. */
export const UNSHIPPED_STATUSES: OrderStatus[] = ['pending', 'processing'];

/** Paid orders still waiting to be shipped (badge next to Orders in the admin nav). */
export async function countUnshipped(db: D1Database): Promise<number> {
  const row = await db
    .prepare(`SELECT COUNT(*) AS n FROM orders WHERE status IN (${UNSHIPPED_STATUSES.map(() => '?').join(',')})`)
    .bind(...UNSHIPPED_STATUSES)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

export const OPEN_STATUSES: OrderStatus[] = ['pending', 'processing', 'shipped', 'out_for_delivery'];

export interface OrderListRow {
  id: number;
  status: string;
  total_amount: number;
  refunded_amount: number | null;
  created_at: string;
  paid_at: string | null;
  tracking_carrier: string | null;
  tracking_number: string | null;
  customer_name: string | null;
  customer_email: string | null;
  fulfillment: 'ship' | 'pickup' | null;
}

/**
 * Orders list for /admin/orders. 'open' = paid and not yet delivered, a status name = that status,
 * anything else = all. Unpaid checkouts (pending_payment) are never listed. Oldest first.
 */
export async function listOrders(db: D1Database, filter: string): Promise<OrderListRow[]> {
  let where = `o.status != 'pending_payment'`;
  const binds: string[] = [];
  if (filter === 'open') {
    where = `o.status IN (${OPEN_STATUSES.map(() => '?').join(',')})`;
    binds.push(...OPEN_STATUSES);
  } else if (filter !== 'pending_payment' && (ORDER_STATUSES as string[]).includes(filter)) {
    where = 'o.status = ?';
    binds.push(filter);
  }
  const { results } = await db
    .prepare(
      `SELECT o.id, o.status, o.total_amount, o.refunded_amount, o.created_at, o.paid_at,
              o.tracking_carrier, o.tracking_number, o.fulfillment,
              c.name AS customer_name, c.email AS customer_email
         FROM orders o LEFT JOIN customers c ON c.id = o.customer_id
        WHERE ${where}
        ORDER BY o.created_at ASC, o.id ASC
        LIMIT 300`
    )
    .bind(...binds)
    .all<OrderListRow>();
  return results;
}
