// Owner order tools (REMEDIATION_PLAN Step 1M/M2): fulfilment updates (status, carrier, tracking)
// and Stripe refunds. The /shipping, /returns, /orders and /privacy pages promise that these are
// done by hand; docs/RUNBOOK.md says how. Keep the three in step.

import { ORDER_STATUSES, type OrderStatus } from '@/lib/types';
import { createRefund } from '@/lib/stripe';
import { getOrderWithDetails } from '@/lib/orders';
import { sendStatusUpdate } from '@/lib/email/send';
import { adminStatusLabel, isPickupOrder } from '@/lib/order-labels';
import { DELAY_FLAG_DAYS } from '@/lib/owner-digest';
import { cardRefundedBefore, chargeHold, orderGift, refundToCard, splitRefund } from '@/lib/gift-redeem';
import { settleShare } from '@/lib/shop-fee-return';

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
  /** The gift card part of refunds (migration 0113); refunded_amount is Stripe's part. */
  card_refunded_amount: number | null;
  tracking_carrier: string | null;
  tracking_number: string | null;
  stripe_payment_intent_id: string | null;
  /** 4U3D (migration 0042). */
  fulfillment?: 'ship' | 'pickup' | null;
  /** Read with fulfillment by isPickupOrder: an older pickup order says so only here. */
  shipping_address?: string | null;
  /** publiSH's share of the sale, sent to Stripe as the application fee (migration 0133, lib/shop-fee.ts). */
  fee_cents: number | null;
}

async function loadOrder(db: D1Database, id: number): Promise<OrderRow | null> {
  return db
    .prepare(
      `SELECT id, status, total_amount, refunded_amount, card_refunded_amount, tracking_carrier, tracking_number,
              stripe_payment_intent_id, fulfillment, shipping_address, fee_cents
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

/** Refunded in all, in dollars: Stripe's part (refunded_amount) plus the gift card's (card_refunded_amount). */
export function refundedInAll(o: { refunded_amount?: number | null; card_refunded_amount?: number | null }): number {
  return (cents(o.refunded_amount) + cents(o.card_refunded_amount)) / 100;
}

const isFailure = (v: unknown): v is Failure => typeof v === 'object' && v !== null && 'ok' in v;

export type FulfilmentResult =
  | { ok: true; orderId: number; status: OrderStatus; statusChanged: boolean; pickup: boolean }
  | Failure;

export async function updateOrderFulfilment(
  db: D1Database,
  id: number,
  input: { status?: unknown; carrier?: unknown; tracking?: unknown },
  expectedStatus?: string,
): Promise<FulfilmentResult> {
  const row = await loadOrder(db, id);
  if (!row) return { ok: false, status: 404, error: 'Not found' };
  if (expectedStatus !== undefined && row.status !== expectedStatus) return orderChanged();
  if (row.status === 'pending_payment') {
    return { ok: false, status: 409, error: 'This order is not paid yet, so it cannot be fulfilled' };
  }

  // 4U3D: pickup orders are never shipped, and shipped orders are never "ready for pickup".
  const pickup = isPickupOrder(row.fulfillment, row.shipping_address);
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
    if (status === 'refunded' && !(cents(refundedInAll(row)) >= cents(row.total_amount) && cents(row.total_amount) > 0)) {
      return {
        ok: false,
        status: 400,
        error: refundedInAll(row) > 0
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
    .run().catch((err: unknown) => {
      if (err instanceof Error && err.message.includes('artist_pick_needs_choice')) return null;
      throw err;
    });
  if (!res) return { ok: false, status: 409, error: 'Save the artist’s choice and note before fulfilling this order.' };
  if (!res.meta?.changes) return orderChanged();

  return { ok: true, orderId: id, status, statusChanged: status !== row.status, pickup };
}

function orderChanged(): Failure {
  return {
    ok: false,
    status: 409,
    error: 'This order changed while you were editing it (for example it was refunded). Reload the page and check it.',
  };
}

export interface EmailOutcome {
  sent: boolean;
  error?: string;
}

/** Status email (carries the Returns link). Never throws: the order change has already been saved. */
export async function emailStatusUpdate(
  orderId: number,
  partialRefund?: { amount: number; totalRefunded: number },
  /** A local-pickup order (updateOrderFulfilment's result): "delivered" is worded as picked up. */
  pickup = false,
  pickupInstructions?: string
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
      ...(pickup ? { pickup } : {}),
      ...(details.order.status === 'ready_for_pickup' && pickupInstructions ? { pickupDetails: pickupInstructions } : {}),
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
  // A gift card part (lib/gift-redeem.ts): refunds go back the way the order was paid (owner, 2026-12-12), the card's
  // share onto the card. refunded_amount is Stripe's part only (what charge.refunded reports); the card's part is the
  // ledger's refund moves. A paid order whose card still shows "held" (its charge failed to land) is charged first.
  let g = await orderGift(db, id);
  if (g?.state === 'held') {
    await chargeHold(db, id);
    g = await orderGift(db, id);
    if (g?.state === 'held') {
      return { ok: false, status: 500, error: "This order's gift card part couldn't be settled yet. Nothing was refunded. Try again in a minute." };
    }
  }
  const giftPaidCents = g?.state === 'charged' ? g.cents : 0;
  if (!row.stripe_payment_intent_id && giftPaidCents === 0) {
    return {
      ok: false,
      status: 409,
      error: 'No Stripe payment is recorded on this order. Refund it in the Stripe dashboard.',
    };
  }

  const totalCents = cents(row.total_amount);
  const stripeDoneCents = cents(row.refunded_amount);
  const cardDoneStoredCents = cents(row.card_refunded_amount);
  // Both stored figures change only when a refund is saved (below), so a retry of a refund whose save failed sees the
  // same figure, and so the same keys.
  const alreadyCents = stripeDoneCents + cardDoneStoredCents;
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
  // What each side has left. The card's part counts the ledger too (this attempt's own credit, if a retry finds it,
  // left out): if an earlier refund credited the card but its save failed, the ledger is ahead of the stored figure, and
  // the card must never be credited past what it paid. A retry works out the same split, so Stripe's key is the same.
  const attemptKey = `${alreadyCents}-${amountCents}`;
  const cardDoneCents = g ? Math.max(cardDoneStoredCents, await cardRefundedBefore(db, id, attemptKey)) : 0;
  const left = {
    card: Math.max(0, giftPaidCents - cardDoneCents),
    stripe: Math.max(0, totalCents - giftPaidCents - stripeDoneCents),
  };
  if (amountCents > left.card + left.stripe) {
    return {
      ok: false,
      status: 409,
      error:
        `Only $${((left.card + left.stripe) / 100).toFixed(2)} of this order can still be refunded (an earlier refund was ` +
        'not fully saved). Nothing was sent to Stripe. Reload the order and refund at most that.',
    };
  }
  // Refunded in all once this one is saved, from each side as it will be saved (the card's counting the ledger).
  const cumulativeCents = stripeDoneCents + cardDoneCents + amountCents;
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

  const split = splitRefund(amountCents, left);
  try {
    if (split.stripe > 0 && row.stripe_payment_intent_id) {
      await createRefund({
        paymentIntentId: row.stripe_payment_intent_id,
        amountCents: split.stripe,
        idempotencyKey: `refund-order-${id}-${stripeDoneCents}-${split.stripe}`,
      });
    }
  } catch (err) {
    console.error('[admin-orders] stripe refund failed', { orderId: id, err });
    return {
      ok: false,
      status: 502,
      error: `Stripe refused the refund: ${err instanceof Error ? err.message : 'unknown error'}`,
    };
  }
  // The card's share, after Stripe's: keyed by the figures, so a retry credits the card once.
  if (split.card > 0) {
    try {
      await refundToCard(db, id, split.card, attemptKey);
    } catch (err) {
      console.error('[admin-orders] gift card refund not saved', { orderId: id, err });
      return {
        ok: false,
        status: 500,
        error:
          `The gift card part ($${(split.card / 100).toFixed(2)}) wasn't put back on the card yet. ` +
          'Press Refund again with the same amount: Stripe returns the same refund, and the card is credited once.',
      };
    }
  }

  // refunded_amount: Stripe's part, same units as the charge.refunded webhook (dollars, cumulative). MAX keeps the
  // larger value if the webhook already wrote it. The webhook (lib/refund-record.ts) uses MAX too, so neither writer can
  // move the number backwards. card_refunded_amount: the card's part, which only this function writes.
  try {
    await db
      .prepare(
        `UPDATE orders
            SET refunded_amount = MAX(COALESCE(refunded_amount, 0), ?),
                card_refunded_amount = MAX(COALESCE(card_refunded_amount, 0), ?),
                status = CASE WHEN ? = 1 AND status = ? THEN 'refunded' ELSE status END,
                updated_at = CURRENT_TIMESTAMP
          WHERE id = ?`
      )
      // The amount is always recorded (the money moved). The status flips only if nobody changed it since it was
      // loaded; otherwise the Fulfilment form offers "refunded" because refunds now cover the total.
      .bind((stripeDoneCents + split.stripe) / 100, (cardDoneCents + split.card) / 100, fullyRefunded ? 1 : 0, row.status, id)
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

  // publiSH's share on the goods this refund gave back to the card (lib/shop-fee-return.ts), exactly; never for the gift
  // card's part (its share was taken when the card was sold). Not given back yet (Stripe couldn't be asked): the
  // charge.refunded webhook and the scheduled job try again, and the order page says what is still due back.
  if (row.fee_cents != null && split.stripe > 0) {
    await settleShare(db, 'order', id, { reason: 'refund' }).catch((err) =>
      console.error('[admin-orders] share not given back yet', { orderId: id, err: err instanceof Error ? err.message : err })
    );
  }

  // The money has already moved and the status is saved. A failure here must not turn into a 500
  // that skips the refund email: report it as a warning instead. A retry of the button would stop at
  // "already fully refunded", so the owner restocks by hand (docs/RUNBOOK.md section 4).
  let restockedUnits = 0;
  let restockError: string | undefined;
  if (restock) {
    try {
      const { results: movements } = await db
        .prepare(`SELECT product_id, SUM(delta) AS delta FROM stock_movements WHERE order_id = ? GROUP BY product_id HAVING SUM(delta) < 0`)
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

// A pickup order waiting for its buyer is still open work, so it is listed with the rest.
export const OPEN_STATUSES: OrderStatus[] = ['pending', 'processing', 'ready_for_pickup', 'shipped', 'out_for_delivery'];
/** Orders that wait on the owner (to start or finish making). A ready pickup waits on the buyer, a shipped one on the carrier. */
export const NEEDS_YOU_STATUSES: OrderStatus[] = ['pending', 'processing'];
// Work still to do is listed oldest first, so the longest-waiting order is on top; finished ones, newest first.
const QUEUE_FILTERS = new Set<string>(['open', 'pending', 'processing', 'ready_for_pickup', 'shipped', 'out_for_delivery']);

export interface OrderListRow {
  id: number;
  status: string;
  total_amount: number;
  refunded_amount: number | null;
  card_refunded_amount: number | null;
  created_at: string;
  paid_at: string | null;
  tracking_carrier: string | null;
  tracking_number: string | null;
  customer_name: string | null;
  customer_email: string | null;
  fulfillment: 'ship' | 'pickup' | null;
  /** With fulfillment, tells an older pickup order apart (isPickupOrder). */
  shipping_address: string | null;
  /** What is in the order (filled in by listOrders). */
  items: { name: string | null; quantity: number }[];
}

/**
 * Orders list for /admin/orders. 'open' = paid and not yet delivered, a status name = that status,
 * anything else = all. Unpaid checkouts (pending_payment) are never listed.
 */
export async function listOrders(db: D1Database, filter: string, query = ''): Promise<OrderListRow[]> {
  let where = `o.status != 'pending_payment'`;
  const binds: string[] = [];
  if (filter === 'open') {
    where = `o.status IN (${OPEN_STATUSES.map(() => '?').join(',')})`;
    binds.push(...OPEN_STATUSES);
  } else if (filter !== 'pending_payment' && (ORDER_STATUSES as string[]).includes(filter)) {
    where = 'o.status = ?';
    binds.push(filter);
  }
  // Filter before the limit. #42 and 42 both mean order 42. For names and email addresses,
  // instr treats characters such as % and _ literally, even in a partial address.
  const term = query.trim();
  const number = /^#?\s*(\d+)$/.exec(term);
  if (number) {
    where += ' AND o.id = ?';
    binds.push(number[1]);
  } else if (term) {
    where += ' AND (instr(lower(c.name), lower(?)) > 0 OR instr(lower(c.email), lower(?)) > 0)';
    binds.push(term, term);
  }
  // Open: what needs the owner first (oldest first), then what is already on its way. Finished orders: newest first.
  const orderBy = filter === 'open'
    ? `CASE WHEN o.status IN (${NEEDS_YOU_STATUSES.map((s) => `'${s}'`).join(',')}) THEN 0 ELSE 1 END, o.created_at ASC, o.id ASC`
    : QUEUE_FILTERS.has(filter) ? 'o.created_at ASC, o.id ASC' : 'o.created_at DESC, o.id DESC';
  // The order rows and their item summaries must use exactly the same window.
  const windowSql = `FROM orders o LEFT JOIN customers c ON c.id = o.customer_id
                     WHERE ${where} ORDER BY ${orderBy} LIMIT 300`;
  const { results } = await db
    .prepare(
      `SELECT o.id, o.status, o.total_amount, o.refunded_amount, o.card_refunded_amount, o.created_at, o.paid_at,
              o.tracking_carrier, o.tracking_number, o.fulfillment, o.shipping_address,
              c.name AS customer_name, c.email AS customer_email
         ${windowSql}`
    )
    .bind(...binds)
    .all<Omit<OrderListRow, 'items'>>();
  if (results.length === 0) return [];
  // Item names for the same orders, in one read (a sub-select, so a long list stays under D1's bind limit).
  const { results: itemRows } = await db
    .prepare(
      `SELECT oi.order_id, p.name AS name, oi.quantity
         FROM order_items oi LEFT JOIN products p ON p.id = oi.product_id
        WHERE oi.order_id IN (SELECT o.id ${windowSql})
        ORDER BY oi.id`
    )
    .bind(...binds)
    .all<{ order_id: number; name: string | null; quantity: number }>();
  const byOrder = new Map<number, OrderListRow['items']>();
  for (const r of itemRows) byOrder.set(r.order_id, [...(byOrder.get(r.order_id) ?? []), { name: r.name, quantity: r.quantity }]);
  return results.map(r => ({ ...r, items: byOrder.get(r.id) ?? [] }));
}

/** Orders that wait on the buyer or the carrier, so "mark delivered" in bulk applies to them. */
export const BULK_CLOSABLE_STATUSES: OrderStatus[] = ['ready_for_pickup', 'shipped', 'out_for_delivery'];
export const BULK_CLOSE_MAX = 50;

type BulkOrderState = Pick<OrderRow, 'id' | 'status' | 'fulfillment' | 'shipping_address'>;

export type BulkCloseOutcome = {
  closed: number[];
  skipped: { id: number; reason: string; alreadyComplete?: true }[];
};
export type BulkCloseResult = ({ ok: true } & BulkCloseOutcome) | Failure;

/**
 * Marks the given orders delivered in one go. Sends no email: this is for clearing orders that are long
 * done (the buyer already has the thing), so nobody is told about an old order. Only orders that are
 * ready for pickup, shipped or out for delivery are touched; any other is skipped with a reason.
 */
export async function bulkMarkDelivered(db: D1Database, ids: unknown): Promise<BulkCloseResult> {
  if (!Array.isArray(ids) || ids.length === 0) return { ok: false, status: 400, error: 'Choose at least one order' };
  const clean = [...new Set(ids)];
  if (clean.length > BULK_CLOSE_MAX) return { ok: false, status: 400, error: `Choose at most ${BULK_CLOSE_MAX} orders at a time` };
  if (!clean.every((n): n is number => Number.isInteger(n) && n > 0)) return { ok: false, status: 400, error: 'Invalid order ids' };
  const { results } = await db
    .prepare(`SELECT id, status, fulfillment, shipping_address FROM orders WHERE id IN (${clean.map(() => '?').join(',')})`)
    .bind(...clean)
    .all<BulkOrderState>();
  const found = new Map(results.map(r => [r.id, r]));
  const closed: number[] = [];
  const skipped: BulkCloseOutcome['skipped'] = [];
  for (const id of clean) {
    const row = found.get(id);
    if (!row) { skipped.push({ id, reason: 'Not found' }); continue; }
    if (!(BULK_CLOSABLE_STATUSES as string[]).includes(row.status)) {
      skipped.push(alreadyAtStatus(row));
      continue;
    }
    // Another request can finish or refund an order while this batch works through earlier rows.
    const res = await updateOrderFulfilment(db, id, { status: 'delivered' }, row.status);
    if (res.ok) {
      closed.push(id);
    } else {
      const current = res.status === 409 ? await loadOrder(db, id) : null;
      skipped.push(current?.status === 'delivered' ? alreadyAtStatus(current) : { id, reason: res.error });
    }
  }
  return { ok: true, closed, skipped };
}

function alreadyAtStatus(order: BulkOrderState): BulkCloseOutcome['skipped'][number] {
  const label = adminStatusLabel(order.status, isPickupOrder(order.fulfillment, order.shipping_address));
  return { id: order.id, reason: `Already ${label.toLowerCase()}`, ...(order.status === 'delivered' && { alreadyComplete: true }) };
}
