import { NextResponse } from 'next/server';
import { getD1 } from '@/lib/db';
import { evaluateCode } from '@/lib/discounts';
import { quoteLines } from '@/lib/checkout/quote-lines';
import { limitByIp } from '@/lib/rate-limit';
import { isSameOrigin } from '@/lib/same-origin';
import type { AppliedDiscount } from '@/lib/checkout/discount';
import type { ApiResponse } from '@/lib/types';

// POST /api/checkout/code { code, items, email? }: whether a discount code works for this cart, and
// what it takes off. A preview: the checkout checks the code again when the order is made.
const bad = (error: string, status = 400) => NextResponse.json<ApiResponse<never>>({ success: false, error }, { status });

export async function POST(req: Request) {
  if (!isSameOrigin(req)) return bad('Forbidden', 403);
  const limited = await limitByIp(req, 'discountCode');
  if (limited) return limited;
  const body = (await req.json().catch(() => null)) as { code?: unknown; items?: unknown; email?: unknown } | null;
  if (!body) return bad('Invalid JSON body');
  const db = getD1();
  const priced = await quoteLines(db, body.items);
  if (!priced.ok) return bad(priced.error, priced.status);
  const subtotalCents = priced.lines.reduce((s, l) => s + l.amountCents, 0);
  const r = await evaluateCode(db, body.code, { subtotalCents, email: typeof body.email === 'string' ? body.email : null });
  if (!r.ok) return bad(r.error, 422);
  return NextResponse.json<ApiResponse<AppliedDiscount>>({ success: true, data: r.applied });
}
