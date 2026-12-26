import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/guards';
import { isSessionOrigin } from '@/lib/same-origin';
import { getD1 } from '@/lib/db';
import { completePrivacyRequest } from '@/lib/privacy-requests';
import type { ApiResponse } from '@/lib/types';

type RouteContext = { params: Promise<{ id: string }> };

// PATCH /api/admin/privacy-requests/[id]
// body: { note? } - marks the request done.
export async function PATCH(req: Request, { params }: RouteContext) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.res;
  // Only from the admin's own address (lib/same-origin.ts isSessionOrigin): never another page of the same site.
  if (!isSessionOrigin(req)) return NextResponse.json<ApiResponse<never>>({ success: false, error: 'Forbidden' }, { status: 403 });

  const { id } = await params;
  const rid = parseInt(id, 10);
  if (!Number.isFinite(rid) || rid <= 0) {
    return NextResponse.json<ApiResponse<never>>({ success: false, error: 'Invalid id' }, { status: 400 });
  }
  let body: { note?: unknown } = {};
  try {
    body = (await req.json()) as typeof body;
  } catch {
    // an empty body is fine: the note is optional
  }
  const result = await completePrivacyRequest(getD1(), rid, body.note);
  if (!result.ok) {
    return NextResponse.json<ApiResponse<never>>({ success: false, error: result.error }, { status: result.status });
  }
  return NextResponse.json<ApiResponse<never>>({ success: true });
}
