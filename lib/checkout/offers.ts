// What buyers are told about the shop's automatic discounts before checkout (customer tools 8, PR B; owner: a quiet line
// on the product page, a nudge in the cart, the saving named at checkout). Pure, for the server and the browser alike.
// Only the public face of a rule goes out: its words and its limits, never its uses, note or anything about a buyer.
// What actually comes off is decided at checkout (lib/checkout/auto-discount.ts: one discount per order, whichever
// leaves the lowest total). The cart's nudges ask that same chooser, so a nudge never promises what checkout won't give:
// a minimum not met, a $0.50 floor, free shipping lost to the discount, or another discount that saves more.
import { chooseDiscount, type AutoKind, type Chosen, type AutoRule, type DiscountLine } from './auto-discount';
import type { Fulfillment } from './pricing';
import type { ShopSettings } from '@/lib/catalog-types';

/** One automatic discount as buyers may see it. */
export interface PublicOffer {
  kind: Exclude<AutoKind, 'first_order'>;
  /** Percent, or cents for an amount off. */
  value: number;
  minOrderCents: number | null;
  /** buy_get: pieces bought for each free one. */
  buyQty: number | null;
  /** buy_get on one menu only: that menu's pieces (null: every piece). */
  pieceIds: number[] | null;
  /** buy_get on one menu only: that menu's name (the current menu's, already public). */
  menuTitle?: string | null;
  /** Its words: "10% off orders of $50 or more". */
  label: string;
}

/** A cart line as the nudges see it. */
export interface NudgeItem {
  productId: number;
  /** Dollars, as the cart holds them. */
  price: number;
  qty: number;
  /** A private listing (/p/): no automatic discount counts it. */
  private: boolean;
}

const usd = (cents: number) => `$${(cents / 100).toFixed(cents % 100 === 0 ? 0 : 2)}`;
const isSpend = (o: PublicOffer) => o.kind === 'spend_percent' || o.kind === 'spend_amount';
const short = (o: PublicOffer) => (o.kind === 'spend_percent' ? `${o.value}% off` : `${usd(o.value)} off`);
const covers = (o: PublicOffer, productId: number) => o.pieceIds === null || o.pieceIds.includes(productId);

/** The offers a piece's page mentions: every spend offer, and buy X get 1 when it covers this piece. */
export function offersForPiece(offers: readonly PublicOffer[], productId: number): string[] {
  return offers.filter((o) => isSpend(o) || covers(o, productId)).map((o) => o.label);
}

/** The product page's line: the offers, and that only the best one comes off (owner: one discount per order). */
export function pieceOfferLine(labels: readonly string[]): string | null {
  if (labels.length === 0) return null;
  if (labels.length === 1) return `${labels[0]}. Taken off at checkout when it saves you most, no code needed.`;
  return `${labels.join(' · ')}. One discount per order: the one that saves you most comes off at checkout, no code needed.`;
}

// The chooser sees a buy X get 1's pieces by menu. Here the offer carries its pieces, so its lines are marked with menu 1
// and the rule is set to menu 1; a line it doesn't cover (or the extra spending a nudge imagines) is menu 0.
const COVERED = 1;
const toRule = (o: PublicOffer, id: number): AutoRule => ({ id, kind: o.kind, value: o.value, minOrderCents: o.minOrderCents, buyQty: o.buyQty, menuId: o.kind === 'buy_get' ? COVERED : null });
const toLine = (buy: PublicOffer | undefined, i: NudgeItem): DiscountLine => {
  const unitCents = Math.round(i.price * 100);
  return { cents: unitCents * i.qty, unitCents, qty: i.qty, menuId: buy && covers(buy, i.productId) ? COVERED : 0, private: i.private };
};

/** The cart as checkout would price it (no code: the cart has none), with its nudges. Whole cents. */
export interface CartQuote {
  nudges: string[];
  subtotalCents: number;
  /** The automatic discount checkout would take now (0: none), and its words. */
  discountCents: number;
  discountLabel: string;
  /** Shipping as checkout counts it: free shipping looks at the order after its discount. */
  shippingCents: number;
  /**
   * Shipped and not free yet: how much more makes it free, checked with the chooser (the threshold counts the order after
   * its discount, so a percent off needs a little more). null: free already, picked up, never free, or no figure found.
   */
  toFreeCents: number | null;
}

/**
 * The cart priced as checkout would price it, and its nudges: the discount checkout would take now (only that one), the
 * nearest spending minimum that checkout would then really use, and whether one more piece frees another. Each is what
 * lib/checkout/auto-discount.ts would choose for that cart, with the cart's delivery and the shop's shipping.
 */
export function cartQuote(offers: readonly PublicOffer[], items: readonly NudgeItem[], fulfillment: Fulfillment, settings: ShopSettings): CartQuote {
  const out: string[] = [];
  const valid = items.filter((i) => i.qty > 0 && i.price >= 0);
  const counted = valid.filter((i) => !i.private);
  const cents = counted.reduce((s, i) => s + Math.round(i.price * 100) * i.qty, 0);

  // One buy X get 1 can be on at a time (migrations/0119 one-on index); ids are the offers' places, oldest first.
  const buyAt = offers.findIndex((o) => o.kind === 'buy_get' && !!o.buyQty);
  const buy = buyAt >= 0 ? offers[buyAt] : undefined;
  const rules = offers.map(toRule);
  const lines = valid.map((i) => toLine(buy, i));
  const chosenFor = (ls: DiscountLine[]) => chooseDiscount(ls, rules, null, fulfillment, settings).chosen;
  const extra = (c: number, menuId: number): DiscountLine => ({ cents: c, unitCents: c, qty: 1, menuId, private: false });
  // Spending a nudge imagines is a piece the buyer adds: one the buy X get 1 counts if it covers every piece; if it covers
  // one menu only, the piece may or may not be on it, so the nudge must hold either way.
  const extraMenus = !buy ? [0] : buy.pieceIds === null ? [COVERED] : [COVERED, 0];

  // What applies now.
  const now = chosenFor(lines);
  const nowAt = now.source === 'auto' ? (now.ruleId ?? -1) : -1;
  const quote: CartQuote = {
    nudges: out,
    subtotalCents: now.subtotalCents,
    discountCents: now.discountCents,
    discountLabel: nowAt >= 0 ? offers[nowAt].label : '',
    shippingCents: now.shippingCents,
    toFreeCents: null,
  };

  // Free shipping: how much more the chooser ships free. The threshold counts the order after its discount, and spending
  // more can bring a discount in on the way ($10 off from $50: $75 of pieces is $65), so step up by what is still short,
  // as that cart's discount counts it, trying a few cents lower each time (a percent rounds).
  if (fulfillment === 'ship' && settings.freeShippingOver !== null && now.shippingCents > 0 && valid.length > 0) {
    const over = Math.round(settings.freeShippingOver * 100);
    const pctOf = (c: Chosen) => (c.source === 'auto' && c.ruleId !== null && offers[c.ruleId]?.kind === 'spend_percent' ? offers[c.ruleId].value : 0);
    const stillShort = (c: Chosen) => Math.max(1, Math.ceil((over - (c.subtotalCents - c.discountCents)) / (1 - Math.min(pctOf(c), 99) / 100)));
    // Free, and never dearer than the amount it asks for: under buy X get 1 the added piece can become the free one, so
    // the discount drops by more than shipping saves; such an amount is no hint.
    const payable = (c: Chosen) => c.subtotalCents - c.discountCents + c.shippingCents;
    const freeAt = (more: number) =>
      extraMenus.every((m) => {
        const then = chosenFor([...lines, extra(more, m)]);
        return then.shippingCents === 0 && payable(then) <= payable(now) + more;
      });
    let more = stillShort(now);
    // An amount over four times the threshold (a discount near 100%) is no help: no hint. Counted on the whole cents tried.
    const cap = 4 * over;
    for (let step = 0; step < 8 && quote.toFreeCents === null && Math.max(1, more - 2) <= cap; step++) {
      for (let tryMore = Math.max(1, more - 2); tryMore <= Math.min(more, cap); tryMore++) {
        if (freeAt(tryMore)) {
          quote.toFreeCents = tryMore;
          break;
        }
      }
      more += Math.max(...extraMenus.map((m) => stillShort(chosenFor([...lines, extra(more, m)]))));
    }
  }
  if (cents <= 0 || offers.length === 0) return quote;

  const units = buy ? lines.reduce((s, l) => s + (l.menuId === COVERED && !l.private ? l.qty : 0), 0) : 0;
  const n = buy?.buyQty ?? 0;
  const free = buy ? Math.floor(units / (n + 1)) : 0;
  if (nowAt >= 0 && nowAt === buyAt) {
    out.push(`${free === 1 ? 'The cheapest piece is' : `The ${free} cheapest pieces are`} free at checkout (buy ${n}, get 1 free).`);
  } else if (nowAt >= 0) {
    out.push(`${offers[nowAt].label}: ${usd(now.discountCents)} off at checkout.`);
  }

  // Spending: the nearest minimum still ahead whose offer checkout would then use (on the cart plus that much more).
  const ahead = offers
    .map((o, at) => ({ o, at }))
    .filter(({ o }) => isSpend(o) && o.minOrderCents !== null && o.minOrderCents > cents)
    .sort((a, b) => a.o.minOrderCents! - b.o.minOrderCents!);
  for (const { o, at } of ahead) {
    const more = o.minOrderCents! - cents;
    const wins = extraMenus.every((m) => {
      const then = chosenFor([...lines, extra(more, m)]);
      return then.source === 'auto' && then.ruleId === at && then.discountCents > (nowAt >= 0 ? now.discountCents : 0);
    });
    if (wins) {
      out.push(`Add ${usd(more)} more for ${short(o)}.`);
      break;
    }
  }

  // Buy X get 1: one more of the cheapest piece it covers would free another, if checkout would then use it.
  if (buy && units % (n + 1) === n) {
    const cheapest = lines.filter((l) => l.menuId === COVERED && !l.private).reduce<number | null>((m, l) => (m === null || l.unitCents < m ? l.unitCents : m), null);
    if (cheapest !== null) {
      const then = chosenFor([...lines, extra(cheapest, COVERED)]);
      const from = buy.pieceIds !== null && buy.menuTitle ? ` from ${buy.menuTitle}` : '';
      if (then.source === 'auto' && then.ruleId === buyAt) out.push(`Add 1 more piece${from} and ${free ? 'another' : 'one'} is free: the cheapest.`);
    }
  }
  return quote;
}

/** The cart's nudges alone (cartQuote). */
export function cartNudges(offers: readonly PublicOffer[], items: readonly NudgeItem[], fulfillment: Fulfillment, settings: ShopSettings): string[] {
  return cartQuote(offers, items, fulfillment, settings).nudges;
}

/** Said once under the nudges: one discount per order, the best. */
export const ONE_DISCOUNT_NOTE = 'One discount per order: checkout takes whichever saves you most.';
