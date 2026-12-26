import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/guards';
import { isSessionOrigin } from '@/lib/same-origin';
import { getD1 } from '@/lib/db';
import { bulkMarkDelivered, type BulkCloseOutcome } from '@/lib/admin-orders';
import type { ApiResponse } from '@/lib/types';

// POST /api/admin/orders/bulk
// body: { ids: number[] }. Marks those orders delivered (only ones ready for pickup, shipped or out for delivery).
// Sends NO email: this is for clearing orders that are long done, so buyers are not told about old orders.
export async function POST(req: Request) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.res;
  if (!isSessionOrigin(req)) return NextResponse.json<ApiResponse<never>>({ success: false, error: 'Forbidden' }, { status: 403 });

  let body: { ids?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json<ApiResponse<never>>({ success: false, error: 'Invalid JSON' }, { status: 400 });
  }
  const result = await bulkMarkDelivered(getD1(), body.ids);
  if (!result.ok) return NextResponse.json<ApiResponse<never>>({ success: false, error: result.error }, { status: result.status });
  return NextResponse.json<ApiResponse<BulkCloseOutcome>>({
    success: true,
    data: { closed: result.closed, skipped: result.skipped },
  });
}
