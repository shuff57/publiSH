import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/guards';
import { isSessionOrigin } from '@/lib/same-origin';
import { getD1 } from '@/lib/db';
import { updateOrderFulfilment, emailStatusUpdate, type EmailOutcome } from '@/lib/admin-orders';
import type { ApiResponse, OrderStatus } from '@/lib/types';

type RouteContext = { params: Promise<{ id: string }> };

// PATCH /api/admin/orders/[id]
// The optional pickupInstructions apply only to this notification. A status change emails the customer (via emailStatusUpdate,
// which carries the Returns link and, for shipped, the carrier and tracking number). Editing only
// carrier/tracking sends nothing, and neither does a move back to "pending" ("Order received" would be
// a confusing message at that point).
export async function PATCH(req: Request, { params }: RouteContext) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.res;
  // Only from the admin's own address (lib/same-origin.ts isSessionOrigin): never another page of the same site.
  if (!isSessionOrigin(req)) return NextResponse.json<ApiResponse<never>>({ success: false, error: 'Forbidden' }, { status: 403 });

  const { id } = await params;
  const orderId = parseInt(id, 10);
  if (!Number.isFinite(orderId) || orderId <= 0) {
    return NextResponse.json<ApiResponse<never>>({ success: false, error: 'Invalid id' }, { status: 400 });
  }

  let body: { status?: unknown; carrier?: unknown; tracking?: unknown; pickupInstructions?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json<ApiResponse<never>>({ success: false, error: 'Invalid JSON' }, { status: 400 });
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json<ApiResponse<never>>({ success: false, error: 'Invalid order update' }, { status: 400 });
  }
  const instructions = body.pickupInstructions;
  if (instructions !== undefined && (
    body.status !== 'ready_for_pickup' || typeof instructions !== 'string' ||
    !instructions.trim() || instructions.length > 1000
  )) {
    return NextResponse.json<ApiResponse<never>>({ success: false, error: 'Use 1 to 1,000 characters for pickup instructions.' }, { status: 400 });
  }
  const result = await updateOrderFulfilment(getD1(), orderId, body);
  if (!result.ok) {
    return NextResponse.json<ApiResponse<never>>({ success: false, error: result.error }, { status: result.status });
  }

  const email: EmailOutcome | null = result.statusChanged && result.status !== 'pending'
    ? await emailStatusUpdate(orderId, undefined, result.pickup, instructions?.trim())
    : null;
  return NextResponse.json<ApiResponse<{ status: OrderStatus; email: EmailOutcome | null }>>({
    success: true,
    data: { status: result.status, email },
  });
}
