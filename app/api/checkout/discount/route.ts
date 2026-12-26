import { NextResponse } from 'next/server';
import { getD1 } from '@/lib/db';
import { getSettings } from '@/lib/catalog';
import { quoteLines } from '@/lib/checkout/quote-lines';
import { previewChoice } from '@/lib/checkout/discount-choice';
import { limitByIp } from '@/lib/rate-limit';
import { isSameOrigin } from '@/lib/same-origin';
import type { ApiResponse } from '@/lib/types';

// POST /api/checkout/discount { items, fulfillment, codePass? }: the one discount this cart gets, so the checkout page shows
// the total that will be charged: the shop's automatic rules and the typed code, whichever leaves the lowest total
// (lib/checkout/auto-discount.ts). A preview: the checkout chooses again when the order is made. It never looks at who
// is buying (no email is taken), so it says nothing about anyone's past orders.
export interface DiscountPreview {
  source: 'none' | 'code' | 'auto';
  label: string;
  discountCents: number;
  shippingCents: number;
  /** A typed code works, but something else leaves a lower total. */
  codeLost: boolean;
  /** A typed code would take the payment under the smallest card charge. */
  codeTooSmall: boolean;
}

const bad = (error: string, status = 400) => NextResponse.json<ApiResponse<never>>({ success: false, error }, { status });

export async function POST(req: Request) {
  if (!isSameOrigin(req)) return bad('Forbidden', 403);
  const limited = await limitByIp(req, 'discountPreview');
  if (limited) return limited;
  const body = (await req.json().catch(() => null)) as { items?: unknown; fulfillment?: unknown; codePass?: unknown } | null;
  if (!body) return bad('Invalid JSON body');
  const db = getD1();
  const priced = await quoteLines(db, body.items);
  if (!priced.ok) return bad(priced.error, priced.status);
  // A code counts only as the code check's pass (lib/checkout/code-token.ts): this is never a second way to try codes.
  const choice = await previewChoice(db, priced.lines, body.codePass, body.fulfillment === 'pickup' ? 'pickup' : 'ship', await getSettings(db));
  const c = choice.chosen;
  return NextResponse.json<ApiResponse<DiscountPreview>>({
    success: true,
    data: { source: c.source, label: c.label, discountCents: c.discountCents, shippingCents: c.shippingCents, codeLost: choice.codeLost, codeTooSmall: choice.codeTooSmall },
  });
}
