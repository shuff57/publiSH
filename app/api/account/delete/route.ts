import { NextResponse } from 'next/server';
import { limitByIp } from '@/lib/rate-limit';
import { auth } from '@/lib/auth/config';
import { getD1 } from '@/lib/db';
import { deleteCustomerAccount } from '@/lib/account-deletion';
import { imagesBucketOrNull } from '@/lib/r2';
import { LEGAL } from '@/lib/legal';
import { isSessionOrigin } from '@/lib/same-origin';
import type { ApiResponse } from '@/lib/types';

const fail = (error: string, status: number) =>
  NextResponse.json<ApiResponse<never>>({ success: false, error }, { status });

// Deletes the signed-in customer's own account. The target is always the session's customerId,
// never a client-supplied id. The body must confirm with the account email, retyped: LeftHandDev
// customers have no shop password to ask for (and the shop never sees their LeftHandDev one). Admins
// have no customer record and are refused (401).
export async function POST(req: Request) {
  if (!isSessionOrigin(req)) return fail('Forbidden', 403);

  const session = await auth();
  const customerId = session?.user?.customerId;
  if (session?.user?.role !== 'customer' || !customerId) return fail('Unauthorized', 401);
  const limited = await limitByIp(req, 'accountDelete');
  if (limited) return limited;

  let body: { confirmEmail?: unknown };
  try {
    body = (await req.json()) as { confirmEmail?: unknown };
  } catch {
    return fail('Invalid JSON body', 400);
  }
  const confirm = typeof body.confirmEmail === 'string' ? body.confirmEmail.trim().toLowerCase() : '';
  if (!confirm || confirm !== (session.user.email ?? '').trim().toLowerCase()) {
    return fail('Type your account email to confirm', 400);
  }

  const result = await deleteCustomerAccount(getD1(), customerId, imagesBucketOrNull());
  if (!result.ok) {
    if (result.reason === 'not_found') return fail('Account not found', 404);
    return fail(
      `We can't delete the account yet because it has an order that is still in progress. Email ${LEGAL.supportEmail} and we'll help.`,
      409
    );
  }

  return NextResponse.json<ApiResponse<{ deleted: true }>>({ success: true, data: { deleted: true } });
}
