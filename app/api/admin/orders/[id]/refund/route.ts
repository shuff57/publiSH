import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/guards';
import { isSessionOrigin } from '@/lib/same-origin';
import { getD1 } from '@/lib/db';
import { refundOrder, emailStatusUpdate, type EmailOutcome } from '@/lib/admin-orders';
import { reverseTaxForRefund } from '@/lib/tax';
import { later } from '@/lib/later';
import { sendRestockAlerts } from '@/lib/stock-notifications';
import type { ApiResponse } from '@/lib/types';

type RouteContext = { params: Promise<{ id: string }> };

interface RefundData {
  refundedAmount: number;
  fullyRefunded: boolean;
  restockedUnits: number;
  restockError: string | null;
  email: EmailOutcome | null;
}

// POST /api/admin/orders/[id]/refund
// body: { amount?: number (dollars, default = everything not yet refunded), restock?: boolean }.
// Refunds through Stripe, records refunded_amount (same units as the charge.refunded webhook) and,
// when the whole order is refunded, sets status to refunded and emails the customer.
export async function POST(req: Request, { params }: RouteContext) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.res;
  // Only from the admin's own address (lib/same-origin.ts isSessionOrigin): never another page of the same site.
  if (!isSessionOrigin(req)) return NextResponse.json<ApiResponse<never>>({ success: false, error: 'Forbidden' }, { status: 403 });

  const { id } = await params;
  const orderId = parseInt(id, 10);
  if (!Number.isFinite(orderId) || orderId <= 0) {
    return NextResponse.json<ApiResponse<never>>({ success: false, error: 'Invalid id' }, { status: 400 });
  }

  let body: { amount?: unknown; restock?: unknown; expectedRefunded?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json<ApiResponse<never>>({ success: false, error: 'Invalid JSON' }, { status: 400 });
  }

  const result = await refundOrder(getD1(), orderId, body);
  if (!result.ok) {
    return NextResponse.json<ApiResponse<never>>({ success: false, error: result.error }, { status: result.status });
  }

  if (result.restockedUnits > 0) void later(sendRestockAlerts(getD1()));

  // Sales tax: reverse the refunded share in Stripe's tax records (no-op when tax was off).
  await reverseTaxForRefund(getD1(), orderId, Math.round(result.refundedNow * 100), Math.round(result.refundedAmount * 100));

  // Full refund: the "refunded" status email. Partial: a "partial refund issued" email, so the
  // pages' "promptly" is backed by a message the customer actually gets.
  const email = result.fullyRefunded
    ? await emailStatusUpdate(orderId)
    : await emailStatusUpdate(orderId, {
        amount: result.refundedNow,
        totalRefunded: result.refundedAmount,
      });
  return NextResponse.json<ApiResponse<RefundData>>({
    success: true,
    data: {
      refundedAmount: result.refundedAmount,
      fullyRefunded: result.fullyRefunded,
      restockedUnits: result.restockedUnits,
      restockError: result.restockError ?? null,
      email,
    },
  });
}
