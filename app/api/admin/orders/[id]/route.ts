import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/guards';
import { getD1 } from '@/lib/db';
import { updateOrderFulfilment, emailStatusUpdate, type EmailOutcome } from '@/lib/admin-orders';
import type { ApiResponse, OrderStatus } from '@/lib/types';

type RouteContext = { params: Promise<{ id: string }> };

// PATCH /api/admin/orders/[id]
// body: { status?, carrier?, tracking? }. A status change emails the customer (via emailStatusUpdate,
// which carries the Returns link and, for shipped, the carrier and tracking number). Editing only
// carrier/tracking sends nothing, and neither does a move back to "pending" ("Order received" would be
// a confusing message at that point).
export async function PATCH(req: Request, { params }: RouteContext) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.res;

  const { id } = await params;
  const orderId = parseInt(id, 10);
  if (!Number.isFinite(orderId) || orderId <= 0) {
    return NextResponse.json<ApiResponse<never>>({ success: false, error: 'Invalid id' }, { status: 400 });
  }

  let body: { status?: unknown; carrier?: unknown; tracking?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json<ApiResponse<never>>({ success: false, error: 'Invalid JSON' }, { status: 400 });
  }

  const result = await updateOrderFulfilment(getD1(), orderId, body);
  if (!result.ok) {
    return NextResponse.json<ApiResponse<never>>({ success: false, error: result.error }, { status: result.status });
  }

  const email: EmailOutcome | null = result.statusChanged && result.status !== 'pending' ? await emailStatusUpdate(orderId) : null;
  return NextResponse.json<ApiResponse<{ status: OrderStatus; email: EmailOutcome | null }>>({
    success: true,
    data: { status: result.status, email },
  });
}
