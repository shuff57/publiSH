import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/guards';
import { getD1 } from '@/lib/db';
import { createPrivacyRequest } from '@/lib/privacy-requests';
import type { ApiResponse } from '@/lib/types';

// POST /api/admin/privacy-requests
// body: { email, type, details?, receivedAt? } - logs a data request that arrived by email.
export async function POST(req: Request) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.res;

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json<ApiResponse<never>>({ success: false, error: 'Invalid JSON' }, { status: 400 });
  }

  const result = await createPrivacyRequest(getD1(), body);
  if (!result.ok) {
    return NextResponse.json<ApiResponse<never>>({ success: false, error: result.error }, { status: result.status });
  }
  return NextResponse.json<ApiResponse<{ id: number }>>({ success: true, data: { id: result.id } }, { status: 201 });
}
