// The checkout previews' way to the one discount (the tax preview, and the checkout page's own total): the same chooser
// the route that charges uses (lib/checkout/auto-discount.ts), from lines priced on the server (quote-lines.ts). A typed
// code counts only as a pass from the code check, and without the buyer's email; the route that charges checks the code
// again with it.
import { evaluateCode } from '@/lib/discounts';
import { activeRules } from '@/lib/auto-discounts';
import { codeFromPass } from './code-token';
import { chooseDiscount, type Choice, type DiscountLine } from './auto-discount';
import type { QuotedLine } from './quote-lines';
import type { Fulfillment } from './pricing';
import type { ShopSettings } from '@/lib/catalog-types';

export const asDiscountLines = (lines: readonly QuotedLine[]): DiscountLine[] =>
  lines.map((l) => ({ cents: l.amountCents, unitCents: l.unitCents, qty: l.qty, menuId: l.menuId, private: l.private }));

/**
 * `codePass`: a pass from the code check (lib/checkout/code-token.ts), never a typed code, so a preview is never a
 * roomier way to try codes. A missing, expired or false pass counts as no code.
 */
export async function previewChoice(db: D1Database, lines: readonly QuotedLine[], codePassValue: unknown, fulfillment: Fulfillment, settings: ShopSettings): Promise<Choice & { codeError: string | null }> {
  const subtotalCents = lines.reduce((s, l) => s + l.amountCents, 0);
  const passed = await codeFromPass(codePassValue);
  const code = passed ? await evaluateCode(db, passed, { subtotalCents }) : null;
  const choice = chooseDiscount(asDiscountLines(lines), await activeRules(db), code?.ok ? code.applied : null, fulfillment, settings);
  return { ...choice, codeError: code && !code.ok ? code.error : null };
}
