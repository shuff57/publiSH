// Automatic discounts (customer tools 8, owner 2026-12-13): rules a shop sets that apply at checkout without a code.
// Pure, in whole cents, so the checkout page's preview, the tax preview and the route that charges all choose the same
// way (the server is the authority). The rules are stored in lib/auto-discounts.ts.
//
// The owner's rules:
//   - at most ONE discount per order: the shop's automatic rules and a code the buyer typed are candidates, never added;
//   - the one that leaves the buyer the lowest total before tax wins (so a discount that would lose free shipping, which
//     counts the pieces after the discount, never makes an order cost more: "no discount" is a candidate too);
//   - a tie goes to the code (the buyer typed it), then to the rule made first;
//   - a discount comes off the pieces, before tax: buy X get 1 frees the cart's cheapest pieces (one for every X+1) and
//     puts each free piece's whole price on its own line; the
//     others are spread over the lines in proportion, so each line is taxed on what is really paid for it;
//   - private listings (/p/ quotes) are left out of automatic rules: their price was agreed one to one;
//   - a rule that would take the payment under Stripe's smallest charge is skipped, never an error;
//   - first order is never decided here (it is refunded after paying, a later PR: deciding it before payment would show
//     anyone who types an email whether that address has bought before).
import { discountOff, spreadDiscount, MIN_CHARGE_CENTS, type AppliedDiscount } from './discount';
import { orderSums, type Fulfillment } from './pricing';
import type { ShopSettings } from '@/lib/catalog-types';

export type AutoKind = 'spend_percent' | 'spend_amount' | 'buy_get' | 'first_order';
export const AUTO_KINDS: readonly AutoKind[] = ['spend_percent', 'spend_amount', 'buy_get', 'first_order'];

export interface AutoRule {
  id: number;
  kind: AutoKind;
  /** Percent (spend_percent, first_order), cents (spend_amount), 0 (buy_get). */
  value: number;
  minOrderCents: number | null;
  /** buy_get: pieces bought for each free one (1-9); the free ones are the cart's cheapest. */
  buyQty: number | null;
  /** buy_get: only this menu's pieces; null = all. */
  menuId: number | null;
  /** The menu's name, for the words ("on the Winter menu"). */
  menuTitle?: string | null;
}

/** One cart line as the rules see it. */
export interface DiscountLine {
  /** unitCents × qty. */
  cents: number;
  unitCents: number;
  qty: number;
  menuId: number | null;
  /** A private listing (/p/): never counted or discounted by a rule. */
  private: boolean;
}

const usd = (cents: number) => `$${(cents / 100).toFixed(cents % 100 === 0 ? 0 : 2)}`;

/** The rule in words, for checkout, the order and the receipt: "10% off orders of $50 or more". */
export function describeAuto(r: Pick<AutoRule, 'kind' | 'value' | 'minOrderCents' | 'buyQty' | 'menuTitle'>): string {
  const over = r.minOrderCents ? ` orders of ${usd(r.minOrderCents)} or more` : ' every order';
  if (r.kind === 'spend_percent') return `${r.value}% off${over}`;
  if (r.kind === 'spend_amount') return `${usd(r.value)} off${over}`;
  if (r.kind === 'buy_get') return `Buy ${r.buyQty ?? 1}, get 1 free${r.menuTitle ? ` on ${r.menuTitle}` : ''}${r.minOrderCents ? ` on orders of ${usd(r.minOrderCents)} or more` : ''} (the cheapest pieces are free)`;
  return `${r.value}% back on a first order${r.minOrderCents ? ` of ${usd(r.minOrderCents)} or more` : ''}, after paying`;
}

/**
 * What a rule takes off each line (cents, line by line), or null when the order doesn't qualify. Never more than a line
 * costs; private listings get nothing and count for nothing.
 */
export function ruleShares(rule: AutoRule, lines: readonly DiscountLine[]): number[] | null {
  const eligible = lines.map((l) => !l.private && (rule.kind !== 'buy_get' || rule.menuId === null || l.menuId === rule.menuId));
  const eligibleCents = lines.reduce((s, l, i) => s + (eligible[i] ? l.cents : 0), 0);
  if (eligibleCents <= 0) return null;
  if (rule.minOrderCents && eligibleCents < rule.minOrderCents) return null;
  if (rule.kind === 'spend_percent' || rule.kind === 'spend_amount') {
    const off = discountOff(rule.kind === 'spend_percent' ? 'percent' : 'amount', rule.value, eligibleCents);
    if (off <= 0) return null;
    const spread = spreadDiscount(lines.map((l, i) => (eligible[i] ? l.cents : 0)), off);
    return spread;
  }
  if (rule.kind === 'buy_get') {
    const n = rule.buyQty ?? 0;
    if (!Number.isInteger(n) || n < 1) return null;
    // The cheapest overall (owner, 2026-12-13): for every n+1 pieces, one is free, and the free ones are the cart's
    // cheapest pieces. $10, $9, $2, $1 with buy 1 get 1: the $2 and the $1 are free.
    const units: { line: number; cents: number }[] = [];
    lines.forEach((l, i) => {
      if (eligible[i]) for (let k = 0; k < l.qty; k++) units.push({ line: i, cents: l.unitCents });
    });
    const free = Math.floor(units.length / (n + 1));
    units.sort((a, b) => a.cents - b.cents || a.line - b.line);
    const shares = lines.map(() => 0);
    for (const u of units.slice(0, free)) shares[u.line] += u.cents;
    return shares.some((s) => s > 0) ? shares : null;
  }
  return null; // first_order: never at checkout
}

export type ChosenSource = 'none' | 'code' | 'auto';

export interface Chosen {
  source: ChosenSource;
  /** The rule chosen (auto). */
  ruleId: number | null;
  /** The code chosen (code). */
  code: string | null;
  /** What the buyer and the order see: "10% off orders of $50 or more", "SPRING15 (15% off)". */
  label: string;
  discountCents: number;
  freeShipping: boolean;
  /** Each line's share of the discount (cents). */
  shares: number[];
  subtotalCents: number;
  shippingCents: number;
  /** Each line's taxable amount after its share. */
  taxableLines: number[];
}

export interface Choice {
  chosen: Chosen;
  /** A code was typed and works, but something else leaves a lower total (it isn't used, nor counted as used). */
  codeLost: boolean;
  /** A code was typed but would take the payment under the smallest card charge. */
  codeTooSmall: boolean;
}

/**
 * The one discount for this order: the lowest total before tax among no discount, each rule, and the typed code (a
 * tie: code, then the earliest rule). `code` is one already checked (lib/discounts.ts evaluateCode), or null.
 */
export function chooseDiscount(
  lines: readonly DiscountLine[],
  rules: readonly AutoRule[],
  code: AppliedDiscount | null,
  fulfillment: Fulfillment,
  settings: ShopSettings
): Choice {
  const lineCents = lines.map((l) => l.cents);
  const make = (source: ChosenSource, applied: { discountCents: number; freeShipping: boolean; shares?: number[] }, extra: { ruleId?: number; code?: string; label: string }): Chosen => {
    const sums = orderSums(lineCents, fulfillment, settings, applied);
    const shares = lineCents.map((c, i) => c - sums.taxableLines[i]);
    return { source, ruleId: extra.ruleId ?? null, code: extra.code ?? null, label: extra.label, discountCents: sums.discountCents, freeShipping: applied.freeShipping, shares, subtotalCents: sums.subtotalCents, shippingCents: sums.shippingCents, taxableLines: sums.taxableLines };
  };
  const payable = (c: Chosen) => c.subtotalCents - c.discountCents + c.shippingCents;

  const none = make('none', { discountCents: 0, freeShipping: false }, { label: '' });
  let codeCandidate: Chosen | null = null;
  let codeTooSmall = false;
  if (code) {
    const c = make('code', { discountCents: code.discountCents, freeShipping: code.freeShipping }, { code: code.code, label: `${code.code} (${code.label})` });
    if (payable(c) < MIN_CHARGE_CENTS) codeTooSmall = true;
    else codeCandidate = c;
  }
  const autos: Chosen[] = [];
  for (const r of [...rules].sort((a, b) => a.id - b.id)) {
    if (r.kind === 'first_order') continue;
    const shares = ruleShares(r, lines);
    if (!shares) continue;
    const off = shares.reduce((s, x) => s + x, 0);
    // A rule never makes every piece free: there must be something left to pay for (and to tax).
    if (off >= lines.reduce((s, l) => s + l.cents, 0)) continue;
    const c = make('auto', { discountCents: off, freeShipping: false, shares }, { ruleId: r.id, label: describeAuto(r) });
    if (payable(c) >= MIN_CHARGE_CENTS) autos.push(c);
  }
  // Lowest total wins. Against no discount a tie goes to the discount; among discounts the earlier keeps it, so the tie
  // order is: code, then rules by age.
  let best = none;
  for (const c of [codeCandidate, ...autos].filter((c): c is Chosen => !!c)) {
    if (best === none ? payable(c) <= payable(best) : payable(c) < payable(best)) best = c;
  }
  return { chosen: best, codeLost: !!codeCandidate && best.source !== 'code', codeTooSmall };
}
