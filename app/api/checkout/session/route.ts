import { NextResponse } from 'next/server';
import { getD1 } from '@/lib/db';
import { getPiecesForCheckout, getSettings } from '@/lib/catalog';
import { orderSums, priceLine, toCents, type Fulfillment } from '@/lib/checkout/pricing';
import { MIN_CHARGE_CENTS } from '@/lib/checkout/discount';
import { evaluateCode } from '@/lib/discounts';
import { aggregateQtyByProduct, buildCheckoutRollback } from '@/lib/checkout/stock';
import { isValidLineQty, MAX_LINE_QTY } from '@/lib/checkout/line-qty';
import { createOrderPaymentIntent, hasStripeKeys, type ShippingDetails } from '@/lib/stripe';
import { bufferToHex } from '@/lib/auth/hex';
import { normalizeEmail, upsertCustomerByEmail } from '@/lib/customers';
import { auth } from '@/lib/auth/config';
import { limitByIp } from '@/lib/rate-limit';
import { isSameOrigin } from '@/lib/same-origin';
import { abandonOrder } from '@/lib/payments';
import { getShopStatus } from '@/lib/go-live';
import { privateLineOk } from '@/lib/private-listings';
import { calculateTax, getTaxSettings, pickupAddressComplete } from '@/lib/tax';
import type { ApiResponse } from '@/lib/types';
import { site } from '@/lib/site';

/**
 * POST /api/checkout/session
 *
 * Called when the buyer presses Pay, after Stripe's own fields (Link email, address, card) have
 * validated in the browser. Re-prices every line from the database, creates the order and a
 * PaymentIntent for the exact total, and returns its client secret; the browser then confirms
 * the payment with the card details it already holds. Stock is held for limited runs and
 * in-stock pieces until the payment fails or is cancelled (see the webhook); made-to-order
 * pieces have no stock to hold.
 */

interface Line {
  productId: number;
  qty: number;
  finish?: string;
  size?: string;
  text?: string;
  /** Private listing (Admin → Custom): the secret token from its /p/<token> link. */
  token?: string;
}

interface Body {
  items: Line[];
  fulfillment: Fulfillment;
  customer: { name: string; email: string; phone?: string };
  shipping?: ShippingDetails;
  notes?: string;
  /** An earlier unpaid order from this page that this one replaces. */
  replaces?: { orderId: number; viewToken: string };
  /** A discount code (lib/discounts.ts), checked again here. */
  discountCode?: string;
}

export interface CheckoutSession {
  orderId: number;
  viewToken: string;
  amountCents: number;
  clientSecret?: string;
  /** No Stripe keys (local development only): the page offers a simulated payment. */
  devMode?: boolean;
}

const MAX_LINES = 30;
const MAX_MADE_TO_ORDER = 10;

const bad = (error: string, status = 400) => NextResponse.json<ApiResponse<never>>({ success: false, error }, { status });

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export async function POST(req: Request) {
  if (!isSameOrigin(req)) return bad('Forbidden', 403);
  const limited = await limitByIp(req, 'checkout');
  if (limited) return limited;

  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return bad('Invalid JSON body');
  }

  // ── Shape ──────────────────────────────────────────────────────────
  const fulfillment: Fulfillment = body?.fulfillment === 'pickup' ? 'pickup' : 'ship';
  const name = str(body?.customer?.name, 120);
  const email = normalizeEmail(str(body?.customer?.email, 254));
  const phone = str(body?.customer?.phone, 40) || null;
  if (!name || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return bad('Add your name and email.');
  if (!Array.isArray(body.items) || body.items.length === 0) return bad('Your cart is empty.');
  if (body.items.length > MAX_LINES) return bad(`At most ${MAX_LINES} lines per order.`);
  for (const l of body.items) {
    if (!l || !Number.isInteger(l.productId) || l.productId < 1) return bad('Invalid cart line.');
    if (!isValidLineQty(l.qty)) return bad(`Quantities must be from 1 to ${MAX_LINE_QTY}.`);
  }

  let shipping: ShippingDetails | null = null;
  if (fulfillment === 'ship') {
    const a = body.shipping?.address;
    shipping = {
      name: str(body.shipping?.name, 120) || name,
      phone: str(body.shipping?.phone, 40) || phone,
      address: {
        line1: str(a?.line1, 200),
        line2: str(a?.line2, 200) || null,
        city: str(a?.city, 100),
        state: str(a?.state, 50),
        postal_code: str(a?.postal_code, 20),
        country: str(a?.country, 2).toUpperCase(),
      },
    };
    const ad = shipping.address;
    if (!ad.line1 || !ad.city || !ad.state || !ad.postal_code) return bad('Add a complete shipping address.');
    if (ad.country !== 'US') return bad('We ship within the US only for now.');
  }

  if (!hasStripeKeys() && process.env.NODE_ENV === 'production') return bad('Payments are temporarily unavailable', 503);

  const db = getD1();
  // Go Live switch: while the shop is offline only a signed-in admin can check out (to test it).
  if (!(await getShopStatus(db)).live && (await auth())?.user?.role !== 'admin') {
    return bad('The shop is offline right now, so orders are paused. Please try again later.', 503);
  }
  // Free the stock an earlier attempt from this page is holding before checking stock again.
  if (body.replaces && Number.isInteger(body.replaces.orderId) && typeof body.replaces.viewToken === 'string') {
    await abandonOrder(db, body.replaces.orderId, body.replaces.viewToken);
  }
  const settings = await getSettings(db);
  if (fulfillment === 'pickup' && !settings.pickupEnabled) return bad('Local pickup is not available right now.');

  // ── Lines, priced from the database ────────────────────────────────
  const pieces = await getPiecesForCheckout(db, body.items.map((l) => l.productId));
  const lines: { productId: number; name: string; qty: number; unitPrice: number; label: string; text: string | null; stocked: boolean }[] = [];
  for (const l of body.items) {
    const found = pieces.get(l.productId);
    // A menu piece must be on the current menu; a private listing needs its link's token and must not have expired.
    const privateOk = found?.privateToken
      ? privateLineOk({ private_token: found.privateToken, private_expires_at: found.privateExpiresAt }, l.token)
      : false;
    if (!found || (found.privateToken ? !privateOk : !found.onCurrentMenu)) {
      return bad('A piece in your cart is no longer available. Remove it and try again.', 410);
    }
    const priced = priceLine(found.piece, { finish: str(l.finish, 60), size: str(l.size, 60), text: str(l.text, 300) });
    if (!priced.ok) return bad(priced.error);
    lines.push({
      productId: found.piece.id,
      name: found.piece.name,
      qty: l.qty,
      unitPrice: priced.unitPrice,
      label: priced.label,
      text: priced.text,
      stocked: found.piece.stock.kind !== 'made-to-order',
    });
  }

  // Stock is per piece, so several lines of one piece (different finishes) draw on one count.
  const demand = aggregateQtyByProduct(lines);
  for (const [productId, qty] of demand) {
    const { piece } = pieces.get(productId)!;
    const s = piece.stock;
    const have = s.kind === 'limited' ? s.remaining : s.kind === 'in-stock' ? s.qty : MAX_MADE_TO_ORDER;
    if (qty > have) {
      return bad(have === 0 ? `"${piece.name}" just sold out.` : `Only ${have} of "${piece.name}" can be ordered right now.`, 409);
    }
  }

  const lineCents = lines.map((l) => toCents(l.unitPrice) * l.qty);
  // ── Discount code: checked again here, with the buyer's email ──────
  let code: { code: string; discountCents: number; freeShipping: boolean } | null = null;
  if (body.discountCode) {
    const r = await evaluateCode(db, body.discountCode, { subtotalCents: lineCents.reduce((s, c) => s + c, 0), email });
    if (!r.ok) return bad(r.error, 422);
    code = r.applied;
  }
  const sums = orderSums(lineCents, fulfillment, settings, code);
  const shippingAmount = sums.shippingCents / 100;
  if (code && sums.subtotalCents - sums.discountCents + sums.shippingCents < MIN_CHARGE_CENTS) {
    return bad('That code would bring this order under $0.50, the smallest card payment. Add something to the order, or remove the code.', 422);
  }
  // ── Sales tax (Stripe Tax; off unless turned on in Settings) ──────
  let taxCents = 0;
  let taxCalculationId: string | null = null;
  const tax = await getTaxSettings(db);
  if (tax.enabled) {
    const address = shipping
      ? { ...shipping.address, line2: shipping.address.line2 ?? null }
      : pickupAddressComplete(tax.pickupAddress) ? tax.pickupAddress : null;
    if (!address) return bad('Local pickup is not available right now.', 503);
    try {
      const q = await calculateTax(
        lines.map((l, i) => ({ amountCents: sums.taxableLines[i], reference: `piece-${l.productId}` })),
        toCents(shippingAmount),
        address
      );
      taxCents = q.taxCents;
      taxCalculationId = q.calculationId;
    } catch (err) {
      console.error('[checkout] tax calculation failed', err instanceof Error ? err.message : err);
      return bad('We could not work out the sales tax right now. Please try again in a minute.', 503);
    }
  }
  const totalCents = sums.subtotalCents - sums.discountCents + sums.shippingCents + taxCents;

  // ── Customer and order ─────────────────────────────────────────────
  const addressText = shipping
    ? [shipping.name, shipping.address.line1, shipping.address.line2, `${shipping.address.city}, ${shipping.address.state} ${shipping.address.postal_code}`]
        .filter(Boolean)
        .join('\n')
    : null;
  const customer = await upsertCustomerByEmail(db, { name, email, phone, address: addressText });
  if (!customer) return bad('Could not save your details. Please try again.', 500);
  // Profile fields only change for a signed-in owner of this customer row.
  const session = await auth();
  if (customer.existed && session?.user?.customerId === customer.id) {
    await db.prepare('UPDATE customers SET name = ?, phone = ?, address = COALESCE(?, address) WHERE id = ?').bind(name, phone, addressText, customer.id).run();
  }

  const viewToken = bufferToHex(crypto.getRandomValues(new Uint8Array(32)));
  const order = await db
    .prepare(
      `INSERT INTO orders (customer_id, status, shipping_address, total_amount, notes, view_token, fulfillment, shipping_amount,
         tax_amount, tax_calculation_id, discount_code, discount_amount)
       VALUES (?, 'pending_payment', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`
    )
    .bind(customer.id, addressText ?? ['Local pickup', name, phone].filter(Boolean).join('\n'), totalCents / 100, str(body.notes, 1000) || null, viewToken, fulfillment, shippingAmount, taxCents / 100, taxCalculationId, code?.code ?? null, sums.discountCents / 100)
    .first<{ id: number }>();
  if (!order) return bad('Could not create the order. Please try again.', 500);
  const orderId = order.id;

  // Items, then one conditional stock decrement per stocked piece, in one atomic batch.
  const stmts: D1PreparedStatement[] = lines.map((l) =>
    db
      .prepare('INSERT INTO order_items (order_id, product_id, quantity, unit_price, size, personalization, final_sale) VALUES (?, ?, ?, ?, ?, ?, 0)')
      .bind(orderId, l.productId, l.qty, l.unitPrice, l.label || null, l.text)
  );
  const decrements = [...demand]
    .filter(([pid]) => pieces.get(pid)!.piece.stock.kind !== 'made-to-order')
    .map(([productId, qty]) => ({ productId, qty }));
  const firstDecrement = stmts.length;
  for (const d of decrements) {
    stmts.push(
      db.prepare('UPDATE products SET stock_qty = stock_qty - ? WHERE id = ? AND stock_qty >= ?').bind(d.qty, d.productId, d.qty),
      db.prepare('INSERT INTO stock_movements (product_id, delta, reason, order_id) VALUES (?, ?, ?, ?)').bind(d.productId, -d.qty, `order:${orderId}`, orderId)
    );
  }

  let results: D1Result[];
  try {
    results = await db.batch(stmts);
  } catch (err) {
    console.error('[checkout] item/stock batch failed', orderId, err);
    await db.batch(buildCheckoutRollback(db, orderId, decrements.map((d) => ({ ...d, applied: false })))).catch(() => {});
    return bad('Could not create the order. Please try again.', 500);
  }
  const applied = decrements.map((d, k) => ({ ...d, applied: results[firstDecrement + k * 2]?.meta?.changes === 1 }));
  const lost = applied.find((d) => !d.applied);
  if (lost) {
    // Someone bought the last one between our check and the update.
    await db.batch(buildCheckoutRollback(db, orderId, applied)).catch((e) => console.error('[checkout] rollback failed', orderId, e));
    const piece = pieces.get(lost.productId)!.piece;
    return bad(`"${piece.name}" just sold out. Please update your cart.`, 409);
  }

  // ── Payment ────────────────────────────────────────────────────────
  if (!hasStripeKeys()) {
    return NextResponse.json<ApiResponse<CheckoutSession>>({ success: true, data: { orderId, viewToken, amountCents: totalCents, devMode: true } });
  }
  try {
    const intent = await createOrderPaymentIntent({
      amountCents: totalCents,
      orderId,
      customerId: customer.id,
      email,
      description: `${site().name} order #${orderId}`,
      idempotencyKey: `order-${orderId}-${viewToken.slice(0, 24)}`,
      discountCode: code?.code ?? null,
      // Stripe's Address Element attaches the shipping address when the browser confirms; setting it
      // here too (with the secret key) would make that confirm fail. The order row keeps its own copy.
      shipping: null,
    });
    await db.prepare('UPDATE orders SET stripe_payment_intent_id = ? WHERE id = ?').bind(intent.id, orderId).run();
    return NextResponse.json<ApiResponse<CheckoutSession>>({
      success: true,
      data: { orderId, viewToken, amountCents: totalCents, clientSecret: intent.client_secret },
    });
  } catch (err) {
    console.error('[checkout] payment setup failed', orderId, err);
    await db.batch(buildCheckoutRollback(db, orderId, applied)).catch((e) => console.error('[checkout] rollback failed', orderId, e));
    return bad('Payment could not be set up. Please try again.', 502);
  }
}
