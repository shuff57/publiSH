import { NextResponse } from 'next/server';
import { getD1 } from '@/lib/db';
import { getPiecesForCheckout, getSettings } from '@/lib/catalog';
import { orderSums, priceLine, toCents, type Fulfillment } from '@/lib/checkout/pricing';
import { firstOrderBack } from '@/lib/checkout/first-order';
import { chooseDiscount, type DiscountLine } from '@/lib/checkout/auto-discount';
import { activeRules } from '@/lib/auto-discounts';
import type { AppliedDiscount } from '@/lib/checkout/discount';
import { evaluateCode } from '@/lib/discounts';
import { aggregateQtyByProduct, buildCheckoutRollback } from '@/lib/checkout/stock';
import { isValidLineQty, MAX_LINE_QTY } from '@/lib/checkout/line-qty';
import { canStartShopPayment, createOrderPaymentIntent, hasStripeKeys, stripeAccount, type ShippingDetails } from '@/lib/stripe';
import { bufferToHex } from '@/lib/auth/hex';
import { normalizeEmail, upsertCustomerByEmail } from '@/lib/customers';
import { auth } from '@/lib/auth/config';
import { limitByIp } from '@/lib/rate-limit';
import { CODE_TRIES_MESSAGE } from '@/lib/rate-limit-message';
import { passCovers } from '@/lib/checkout/code-token';
import { isSameOrigin, isSessionOrigin } from '@/lib/same-origin';
import { artistPickPriceIsCurrent, reserveArtistPick } from '@/lib/artist-picks';
import { artistPickTaxLine, readArtistPick, type ArtistPickInput } from '@/lib/artist-pick-pricing';
import { abandonOrder, expireArtistPickHolds } from '@/lib/payments';
import { getShopStatus } from '@/lib/go-live';
import { privateLineOk } from '@/lib/private-listings';
import { calculateTax, getTaxSettings, pickupAddressComplete } from '@/lib/tax';
import type { ApiResponse } from '@/lib/types';
import { site } from '@/lib/site';
import { later } from '@/lib/later';
import { sendRestockAlerts } from '@/lib/stock-notifications';
import { GIFT_CARDS_SELLABLE } from '@/lib/gift-cards';
import { giftPart, holdStatement, isExpired } from '@/lib/gift-redeem';
import { checkGiftCode } from '@/lib/gift-code-check';
import { markOrderPaid } from '@/lib/payments';
import { FEE_PRIOR_SQL, orderBasis, saleFee } from '@/lib/shop-fee';
import { connectConfig } from '@/lib/stripe-connect';
import { saleShareMonth } from '@/lib/shop-fee-return';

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
  artistPick?: ArtistPickInput;
  fulfillment: Fulfillment;
  customer: { name: string; email: string; phone?: string };
  shipping?: ShippingDetails;
  notes?: string;
  /** An earlier unpaid order from this page that this one replaces. */
  replaces?: { orderId: number; viewToken: string };
  /** A discount code (lib/discounts.ts), checked again here. */
  discountCode?: string;
  /** A gift card code (lib/gift-redeem.ts): pays as much of the total as it holds. Never stored with the order. */
  giftCode?: string;
  /** The total the page showed, sent only when it showed the gift card paying all of it: the card pays it all only then. */
  shownCents?: number;
  /** The code check's pass for that code (lib/checkout/code-token.ts): with it, checking the code again costs no try. */
  codePass?: string;
}

/** What the server charges, part by part: the checkout page shows this when its own total differs (never stuck). */
export interface SessionBreakdown {
  subtotalCents: number;
  source: 'none' | 'code' | 'auto';
  /** The rule's words, or the code. */
  label: string;
  /** A typed code that couldn't be used (used up, once per customer...), when a rule applied instead. */
  codeError: string | null;
  discountCents: number;
  shippingCents: number;
  taxCents: number;
  /** What a gift card pays of the total (after the discount, shipping and tax), when one does. Not a discount. */
  giftCents?: number;
}

export interface CheckoutSession {
  orderId: number;
  viewToken: string;
  amountCents: number;
  breakdown: SessionBreakdown;
  clientSecret?: string;
  /** No Stripe keys (local development only): the page offers a simulated payment. */
  devMode?: boolean;
  /** What a gift card pays of amountCents (the rest is the bank card's), and its last 4 characters. */
  giftCents?: number;
  giftLast4?: string;
  /** What the gift card can pay now (its spendable balance), so the page works its part out the way the server does. */
  giftBalanceCents?: number;
  /** The gift card paid the whole order: it is paid already, with nothing for Stripe. */
  paidByGiftCard?: boolean;
}

const MAX_LINES = 30;
const MAX_MADE_TO_ORDER = 10;

const bad = (error: string, status = 400) => NextResponse.json<ApiResponse<never>>({ success: false, error }, { status });

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export async function POST(req: Request) {
  if (!isSameOrigin(req)) return bad('Forbidden', 403);
  const limited = await limitByIp(req, 'checkout');
  if (limited) return limited;
  // Unpaid orders ended on the way to this one (`announce: false` below) give back stock it often takes again. Whoever
  // asked to hear when a piece is back (drop shops only, lib/stock-notifications.ts) is emailed once that is settled,
  // about what is still free.
  try {
    return await startCheckout(req);
  } finally {
    void later(sendRestockAlerts(getD1()));
  }
}

async function startCheckout(req: Request): Promise<Response> {
  if (site().noShop) return bad('This site doesn’t sell anything.', 404);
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
  const artistPick = readArtistPick(body.artistPick);
  if (body.artistPick !== undefined && (!artistPick || body.discountCode || body.giftCode || body.items?.length)) {
    return bad('Artist’s Pick is purchased separately at the collection price.');
  }
  if (!Array.isArray(body.items) || (!artistPick && body.items.length === 0)) return bad('Your cart is empty.');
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

  // Match the cart before replacing an earlier order, holding stock or reserving a place in the sales bands.
  if (!(await canStartShopPayment())) return bad('Payments are temporarily unavailable', 503);

  const db = getD1();
  // A visitor may check out from the site's public domain (isSameOrigin above); what a signed-in session adds (the
  // admin's offline test, a customer's profile) only from the sign-in address (lib/same-origin.ts isSessionOrigin).
  const session = isSessionOrigin(req) ? await auth() : null;
  if (artistPick && (!session?.user?.customerId || normalizeEmail(session.user.email ?? '') !== email)) {
    return bad('Use the email address on your account for Artist’s Pick.', 403);
  }
  if (artistPick && !(await artistPickPriceIsCurrent(db, artistPick))) {
    return bad('This collection or price changed. Return to the collection to check availability.', 409);
  }
  // Go Live switch: while the shop is offline only a signed-in admin can check out (to test it).
  if (!(await getShopStatus(db)).live && session?.user?.role !== 'admin') {
    return bad('The shop is offline right now, so orders are paused. Please try again later.', 503);
  }
  // Free the stock an earlier attempt from this page is holding before checking stock again.
  if (body.replaces && Number.isInteger(body.replaces.orderId) && typeof body.replaces.viewToken === 'string') {
    await abandonOrder(db, body.replaces.orderId, body.replaces.viewToken, { announce: false });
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

  const lineCents = artistPick ? [artistPick.baseCents] : lines.map((l) => toCents(l.unitPrice) * l.qty);
  // ── Discount code: checked again here, with the buyer's email ──────
  let typed: AppliedDiscount | null = null;
  let codeError: string | null = null;
  // Past the code check's own limit, the code isn't looked at: the order goes on without it (a rule, or no discount),
  // and the page shows that total before anything is charged. Never a 429 here, which would tell a guesser apart from
  // a code that works.
  let codeSkipped = false;
  if (body.discountCode) {
    // A code without the code check's pass for it counts against that check's own limit (20 an hour), so Pay is never a
    // roomier way to guess codes. With the pass it costs no code try: the code already worked under the limit. Known and
    // accepted: for a once-per-customer code, a pass holder can still learn whether an email has used it (a 422 here),
    // within the checkout limit (20 an hour, each press leaving an unpaid order), on top of the code check's 20.
    if (!(await passCovers(body.codePass, body.discountCode)) && (await limitByIp(req, 'discountCode'))) {
      codeSkipped = true;
      codeError = CODE_TRIES_MESSAGE;
    } else {
      const r = await evaluateCode(db, body.discountCode, { subtotalCents: lineCents.reduce((s, c) => s + c, 0), email });
      if (r.ok) typed = r.applied;
      else codeError = r.error;
    }
  }
  // ── The one discount: the shop's automatic rules and the code, whichever leaves the lowest total (lib/checkout/auto-discount.ts)
  const discountLines: DiscountLine[] = lines.map((l, i) => {
    const found = pieces.get(l.productId)!;
    return { cents: lineCents[i], unitCents: toCents(l.unitPrice), qty: l.qty, menuId: found.piece.menuId, private: !!found.privateToken };
  });
  const rules = artistPick ? [] : await activeRules(db);
  const choice = chooseDiscount(artistPick
    ? [{ cents: artistPick.baseCents, unitCents: artistPick.baseCents, qty: 1, menuId: artistPick.menuId, private: false }]
    : discountLines, rules, typed, fulfillment, settings);
  // A code that doesn't work (used up, once per customer, ended) only stops the order when no automatic rule applies
  // instead: a rule that wins anyway goes ahead, and the code is simply not used.
  if (codeError && !codeSkipped && choice.chosen.source !== 'auto') return bad(codeError, 422);
  if (choice.codeTooSmall && choice.chosen.source !== 'auto') {
    return bad('That code would bring this order under $0.50, the smallest card payment. Add something to the order, or remove the code.', 422);
  }
  const sums = choice.chosen;
  // A code that something else beat is not used, nor counted as used (its uses come from orders.discount_code).
  const code = sums.source === 'code' ? typed : null;
  const auto = sums.source === 'auto' ? { id: sums.ruleId, label: sums.label } : null;
  const shippingAmount = sums.shippingCents / 100;
  // ── Sales tax (Stripe Tax; off unless turned on in Settings) ──────
  let taxCents = 0;
  let shippingTaxCents = 0;
  let taxCalculationId: string | null = null;
  const tax = await getTaxSettings(db);
  if (tax.enabled) {
    const address = shipping
      ? { ...shipping.address, line2: shipping.address.line2 ?? null }
      : pickupAddressComplete(tax.pickupAddress) ? tax.pickupAddress : null;
    if (!address) return bad('Local pickup is not available right now.', 503);
    try {
      const q = await calculateTax(
        artistPick ? [artistPickTaxLine(artistPick)] : lines.map((l, i) => ({ amountCents: sums.taxableLines[i], reference: `piece-${l.productId}` })),
        toCents(shippingAmount),
        address
      );
      taxCents = q.taxCents;
      shippingTaxCents = q.shippingTaxCents ?? 0;
      taxCalculationId = q.calculationId;
    } catch (err) {
      console.error('[checkout] tax calculation failed', err instanceof Error ? err.message : err);
      return bad('We could not work out the sales tax right now. Please try again in a minute.', 503);
    }
  }
  const totalCents = sums.subtotalCents - sums.discountCents + sums.shippingCents + taxCents + (artistPick?.extraCents ?? 0);

  // ── Gift card: pays after discounts, shipping and tax; the bank card pays the rest (nothing, or at least 50 cents) ──
  let gift: { cardId: number; last4: string; cents: number; spendableCents: number } | null = null;
  if (typeof body.giftCode === 'string' && body.giftCode.trim()) {
    if (!GIFT_CARDS_SELLABLE || site().noShop) return bad('Gift cards can’t be used here.', 422);
    const found = await checkGiftCode(db, req, body.giftCode, { announce: false });
    if (!found.ok) return bad(found.error, found.status === 429 ? 429 : 422);
    if (isExpired(found.card)) return bad(`This promotional gift card expired on ${found.card.expiresAt}.`, 422);
    const cents = giftPart(totalCents, found.card.spendableCents);
    if (cents <= 0)
      return bad(found.card.balanceCents > 0 ? 'This gift card can be used an hour after it was bought. Please try again soon.' : 'This gift card has nothing left on it.', 422);
    gift = { cardId: found.card.id, last4: found.card.last4, cents, spendableCents: found.card.spendableCents };
  }
  const chargeCents = totalCents - (gift?.cents ?? 0);
  // ── publiSH's share of the sale (lib/shop-fee.ts): only on a card payment through the shop's own Stripe Connect account.
  // The basis is the goods (the total without sales tax and shipping, an Artist's Pick extra included) the CARD pays: a
  // gift card's part was counted when the card was sold (owner, 2026-12-19), so it takes no second share. An order the
  // gift card pays in full has no card payment, so it carries none and isn't counted.
  const share = chargeCents > 0 ? await saleShareMonth(db, { announce: false }) : undefined;
  if (share === 'unavailable') return bad('Payments are temporarily unavailable', 503);
  const feeBasisCents = share ? orderBasis(totalCents - taxCents - sums.shippingCents, chargeCents) : null;
  const feeMonthKey = share?.month ?? null;
  // ── First order (lib/checkout/first-order.ts): what it would give back, kept on the order and paid only once the order is
  // its address's first paid one (lib/first-order.ts). Never in this answer: it must not tell who has bought before.
  const firstRule = rules.find((r) => r.kind === 'first_order');
  const firstOffer = firstRule
    ? firstOrderBack(
        { percent: firstRule.value, minOrderCents: firstRule.minOrderCents },
        { lines: discountLines, chosen: sums, none: orderSums(lineCents, fulfillment, settings, null), taxCents, totalCents, shippingTaxCents }
      )
    : 0;

  // ── Customer and order ─────────────────────────────────────────────
  const addressText = shipping
    ? [shipping.name, shipping.address.line1, shipping.address.line2, `${shipping.address.city}, ${shipping.address.state} ${shipping.address.postal_code}`]
        .filter(Boolean)
        .join('\n')
    : null;
  const customer = artistPick && session?.user?.customerId ? { id: session.user.customerId, existed: true } : await upsertCustomerByEmail(db, { name, email, phone, address: addressText });
  if (!customer) return bad('Could not save your details. Please try again.', 500);
  // Profile fields only change for a signed-in owner of this customer row.
  if (customer.existed && session?.user?.customerId === customer.id) {
    await db.prepare('UPDATE customers SET name = ?, phone = ?, address = COALESCE(?, address) WHERE id = ?').bind(name, phone, addressText, customer.id).run();
  }

  const viewToken = bufferToHex(crypto.getRandomValues(new Uint8Array(32)));
  // An unused rule can be deleted while checkout is working out the total. Keep the offer only if the rule (and its
  // usage cap) still exists when the order is written. Switching the rule off does not withdraw a checkout's offer.
  const order = await db
    .prepare(
      `INSERT INTO orders (customer_id, status, shipping_address, total_amount, notes, view_token, fulfillment, shipping_amount,
         tax_amount, tax_calculation_id, discount_code, discount_amount, auto_discount_id, auto_discount_label, first_order_rule_id, first_order_offer_cents,
         fee_month, fee_basis_cents, fee_charge_cents, fee_prior_cents, connect_checkout)
       SELECT ?, 'pending_payment', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, offer.rule_id,
              CASE WHEN offer.rule_id IS NOT NULL THEN ? END,
              ?, ?, ?, CASE WHEN ? IS NULL THEN NULL ELSE ${FEE_PRIOR_SQL} END, ?
       FROM (SELECT (SELECT id FROM auto_discounts WHERE id = ? AND kind = 'first_order') AS rule_id) offer
       RETURNING id, fee_prior_cents`
    )
    .bind(customer.id, addressText ?? ['Local pickup', name, phone].filter(Boolean).join('\n'), totalCents / 100, str(body.notes, 1000) || null, viewToken, fulfillment, shippingAmount, taxCents / 100, taxCalculationId, code?.code ?? null, sums.discountCents / 100, auto?.id ?? null, auto?.label ?? null, firstOffer, feeMonthKey, feeBasisCents, feeBasisCents === null ? null : chargeCents, feeBasisCents, feeMonthKey, feeMonthKey, chargeCents > 0 && connectConfig() ? 1 : 0, firstOffer > 0 ? firstRule?.id ?? null : null)
    .first<{ id: number; fee_prior_cents: number | null }>();
  if (!order) return bad('Could not create the order. Please try again.', 500);
  const orderId = order.id;

  let applied: { productId: number; qty: number; applied: boolean }[] = [];
  if (artistPick) {
    try {
      await expireArtistPickHolds(db, artistPick.menuId, { announce: false });
      if (!(await reserveArtistPick(db, orderId, customer.id, artistPick))) {
        await db.prepare('DELETE FROM orders WHERE id = ?').bind(orderId).run();
        return bad('No new piece could be reserved. Check for an outstanding checkout or return to the collection to see what’s available.', 409);
      }
    } catch (err) {
      console.error('[checkout] Artist’s Pick reservation failed', orderId, err);
      await abandonOrder(db, orderId, viewToken).catch(console.error);
      return bad('Could not reserve an Artist’s Pick. Please try again.', 500);
    }
  } else {
    // Items, then one conditional stock decrement per stocked piece, in one atomic batch.
    // Each line keeps its share of the discount, so a refund of one line can be what was really paid for it.
    const stmts: D1PreparedStatement[] = lines.map((l, i) =>
      db
        .prepare('INSERT INTO order_items (order_id, product_id, quantity, unit_price, size, personalization, final_sale, discount_amount) VALUES (?, ?, ?, ?, ?, ?, 0, ?)')
        .bind(orderId, l.productId, l.qty, l.unitPrice, l.label || null, l.text, sums.shares[i] ? sums.shares[i] / 100 : null)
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
    // The gift card amount, held in the same batch: it lands only while the card still has it.
    const holdAt = stmts.length;
    if (gift) stmts.push(holdStatement(db, gift.cardId, orderId, gift.cents));

    let results: D1Result[];
    try {
      results = await db.batch(stmts);
    } catch (err) {
      await db.batch(buildCheckoutRollback(db, orderId, decrements.map((d) => ({ ...d, applied: false })), !!gift)).catch(() => {});
      if (err instanceof Error && err.message.includes('artist_pick_duplicate')) {
        return bad('A piece in your cart conflicts with an outstanding Artist’s Pick. Please check your collection or contact the maker.', 409);
      }
      console.error('[checkout] item/stock batch failed', orderId, err);
      return bad('Could not create the order. Please try again.', 500);
    }
    applied = decrements.map((d, k) => ({ ...d, applied: results[firstDecrement + k * 2]?.meta?.changes === 1 }));
    if (gift && results[holdAt]?.meta?.changes !== 1) {
      // Spent elsewhere between the check and the hold.
      await db.batch(buildCheckoutRollback(db, orderId, applied, !!gift)).catch((e) => console.error('[checkout] rollback failed', orderId, e));
      return bad('Your gift card’s balance just changed. Check it and press Pay again.', 409);
    }
    const lost = applied.find((d) => !d.applied);
    if (lost) {
      // Someone bought the last one between our check and the update.
      await db.batch(buildCheckoutRollback(db, orderId, applied, !!gift)).catch((e) => console.error('[checkout] rollback failed', orderId, e));
      const piece = pieces.get(lost.productId)!.piece;
      return bad(`"${piece.name}" just sold out. Please update your cart.`, 409);
    }
  }

  // ── Payment ────────────────────────────────────────────────────────
  // What the order came to, line by line, with the gift card's part (paid from the total after the discount, shipping
  // and tax; never a discount, so never sent to Stripe Tax as one).
  const breakdown: SessionBreakdown = { subtotalCents: sums.subtotalCents, source: sums.source, label: sums.source === 'code' ? code?.code ?? '' : sums.label, codeError, discountCents: sums.discountCents, shippingCents: sums.shippingCents, taxCents, ...(gift ? { giftCents: gift.cents } : {}) };
  const giftData = gift ? { giftCents: gift.cents, giftLast4: gift.last4, giftBalanceCents: gift.spendableCents } : {};
  // A gift card pays it all only when the page showed it paying all of this total (the page sends shownCents just then).
  // Otherwise (a different total, or none sent because the page showed the card paying part) nothing is paid: its
  // figures go back, the order stays unpaid (the page's next Pay replaces it, which gives the hold back; left alone, it
  // settles like any unpaid order).
  const shownOff = body.shownCents !== totalCents;
  if (gift && chargeCents === 0 && shownOff) {
    return NextResponse.json<ApiResponse<CheckoutSession>>({ success: true, data: { orderId, viewToken, amountCents: totalCents, breakdown, ...giftData } });
  }
  if (gift && chargeCents === 0) {
    // The gift card pays it all, the total the buyer saw: no Stripe. Paid now, the same way as any order (emails, sales
    // tax record, the hold turned into a sale).
    await markOrderPaid(db, orderId);
    return NextResponse.json<ApiResponse<CheckoutSession>>({ success: true, data: { orderId, viewToken, amountCents: totalCents, breakdown, ...giftData, paidByGiftCard: true } });
  }
  if (!hasStripeKeys()) {
    return NextResponse.json<ApiResponse<CheckoutSession>>({ success: true, data: { orderId, viewToken, amountCents: totalCents, breakdown, ...giftData, devMode: true } });
  }
  try {
    // The fee is settled from the month's total as it stood when the order was written (above, in the INSERT), stored
    // before Stripe is asked, and sent as the application fee on this payment.
    let feeCents = 0;
    if (feeBasisCents !== null && order.fee_prior_cents !== null) {
      feeCents = saleFee(order.fee_prior_cents, feeBasisCents, chargeCents);
      await db.prepare('UPDATE orders SET fee_cents = ? WHERE id = ?').bind(feeCents, orderId).run();
    }
    const intent = await createOrderPaymentIntent({
      amountCents: chargeCents,
      applicationFeeCents: feeCents,
      feeBasisCents: orderBasis(totalCents - taxCents - sums.shippingCents, chargeCents),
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
    // With the Stripe account and mode it was made in: a later "no such payment" is trusted only under the same one.
    const saved = await db.prepare(`UPDATE orders SET stripe_payment_intent_id = ?, stripe_account = ?,
      fee_cents = CASE WHEN fee_basis_cents IS NULL THEN NULL ELSE COALESCE(?, fee_cents) END
      WHERE id = ? AND status = 'pending_payment'`).bind(intent.id, await stripeAccount(), intent.publish_fee ?? null, orderId).run();
    if (saved.meta.changes !== 1) return bad('This checkout expired. Please start again.', 409);
    return NextResponse.json<ApiResponse<CheckoutSession>>({
      success: true,
      data: { orderId, viewToken, amountCents: totalCents, breakdown, ...giftData, clientSecret: intent.client_secret },
    });
  } catch (err) {
    console.error('[checkout] payment setup failed', orderId, err);
    if (artistPick) await abandonOrder(db, orderId, viewToken).catch(console.error);
    else await db.batch(buildCheckoutRollback(db, orderId, applied, !!gift)).catch((e) => console.error('[checkout] rollback failed', orderId, e));
    return bad('Payment could not be set up. Please try again.', 502);
  }
}
