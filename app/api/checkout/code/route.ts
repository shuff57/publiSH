import { NextResponse } from 'next/server';
import { getD1 } from '@/lib/db';
import { evaluateCode } from '@/lib/discounts';
import { quoteLines } from '@/lib/checkout/quote-lines';
import { limitByIp } from '@/lib/rate-limit';
import { isSameOrigin } from '@/lib/same-origin';
import { codePass, passCovers } from '@/lib/checkout/code-token';
import type { AppliedDiscount } from '@/lib/checkout/discount';
import type { ApiResponse } from '@/lib/types';

// POST /api/checkout/code { code, items, email?, pass? }: whether a discount code works for this cart, and
// what it takes off, with a short-lived pass the checkout page's previews take in its place. A preview: the checkout checks the code again when the order is made.
const bad = (error: string, status = 400) => NextResponse.json<ApiResponse<never>>({ success: false, error }, { status });

export async function POST(req: Request) {
  if (!isSameOrigin(req)) return bad('Forbidden', 403);
  const body = (await req.json().catch(() => null)) as { code?: unknown; items?: unknown; email?: unknown; pass?: unknown } | null;
  // Checking again a code this page already holds a pass for (the cart changed) costs no code try: it already worked under
  // the limit. It counts against the roomier re-check limit instead, since each one prices the cart and looks the code up.
  // Not with an email, which would let a pass holder ask which emails have used it.
  const known = !!body && body.email === undefined && (await passCovers(body.pass, body.code));
  const limited = await limitByIp(req, known ? 'discountRecheck' : 'discountCode');
  if (limited) return limited;
  if (!body) return bad('Invalid JSON body');
  const db = getD1();
  const priced = await quoteLines(db, body.items);
  if (!priced.ok) return bad(priced.error, priced.status);
  const subtotalCents = priced.lines.reduce((s, l) => s + l.amountCents, 0);
  const r = await evaluateCode(db, body.code, { subtotalCents, email: typeof body.email === 'string' ? body.email : null });
  if (!r.ok) return bad(r.error, 422);
  // A pass for this checked code, which the checkout page's previews take instead of the code (lib/checkout/code-token.ts).
  const pass = await codePass(r.applied.code);
  return NextResponse.json<ApiResponse<AppliedDiscount & { pass: string | null }>>({ success: true, data: { ...r.applied, pass } });
}
