import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/guards';
import { isSessionOrigin } from '@/lib/same-origin';
import { getD1 } from '@/lib/db';
import { deleteDataByEmail } from '@/lib/account-deletion';
import { imagesBucketOrNull } from '@/lib/r2';
import { completePrivacyRequest } from '@/lib/privacy-requests';
import type { ApiResponse } from '@/lib/types';

type RouteContext = { params: Promise<{ id: string }> };

const REFUSALS = {
  has_account: 'This address has an account with a sign-in. Ask the person to use Delete my account (runbook section 8 step 4).',
  open_orders: 'They have an order in progress, a class still to come, a class pass still in use, or an unpaid checkout from the last 48 hours. Finish or refund it first.',
} as const;

// POST /api/admin/privacy-requests/[id]/delete-data
// Carries out an open 'delete' request by email (lib/account-deletion.ts deleteDataByEmail) and marks it done.
export async function POST(req: Request, { params }: RouteContext) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.res;
  // Only from the admin's own address (lib/same-origin.ts isSessionOrigin): never another page of the same site.
  if (!isSessionOrigin(req)) return NextResponse.json<ApiResponse<never>>({ success: false, error: 'Forbidden' }, { status: 403 });

  const { id } = await params;
  const rid = parseInt(id, 10);
  if (!Number.isFinite(rid) || rid <= 0) {
    return NextResponse.json<ApiResponse<never>>({ success: false, error: 'Invalid id' }, { status: 400 });
  }
  const db = getD1();
  const row = await db
    .prepare(`SELECT email, request_type, status FROM privacy_requests WHERE id = ?`)
    .bind(rid)
    .first<{ email: string; request_type: string; status: string }>();
  if (!row || row.status !== 'open') {
    return NextResponse.json<ApiResponse<never>>({ success: false, error: 'Not found, or already done' }, { status: 404 });
  }
  if (row.request_type !== 'delete') {
    return NextResponse.json<ApiResponse<never>>({ success: false, error: 'Only a delete request can be carried out here' }, { status: 400 });
  }

  // Deleting blanks every logged request for the address (scrubPrivacyRequests), so a separate open
  // request for it (typically a copy of the data) would be left unfulfillable. Finish it first.
  const others = await db
    .prepare(`SELECT id, request_type FROM privacy_requests WHERE lower(email) = ? AND status = 'open' AND id != ? ORDER BY id`)
    .bind(row.email.trim().toLowerCase(), rid)
    .all<{ id: number; request_type: string }>();
  if (others.results.length > 0) {
    const list = others.results.map((o) => `#${o.id} (${o.request_type})`).join(', ');
    return NextResponse.json<ApiResponse<never>>(
      { success: false, error: `Another request for this address is still open: ${list}. Finish it first (deleting blanks it), then delete.` },
      { status: 409 }
    );
  }

  const result = await deleteDataByEmail(db, row.email, imagesBucketOrNull());
  if (!result.ok) {
    return NextResponse.json<ApiResponse<never>>({ success: false, error: REFUSALS[result.reason] }, { status: 409 });
  }
  await completePrivacyRequest(
    db,
    rid,
    result.kind === 'customer'
      ? 'Deleted with the account-deletion code (customer record emptied, orders kept for tax).'
      : 'Deleted with the account-deletion code (no customer record; email-keyed data removed).'
  );
  return NextResponse.json<ApiResponse<never>>({ success: true });
}
