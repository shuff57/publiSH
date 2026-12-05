import { NextResponse } from 'next/server';
import { getD1 } from '@/lib/db';
import { isSameOrigin } from '@/lib/same-origin';
import { limitByIp } from '@/lib/rate-limit';
import { startPrivacyRequest } from '@/lib/privacy-confirmation';
import { sendPrivacyRequestConfirm } from '@/lib/email/send';
import type { ApiResponse } from '@/lib/types';

// POST /api/privacy/request  body: { email, type: 'export' | 'delete', details? }
// Emails a confirmation link to the address. The answer is the same whether or not we hold any data
// for it, so the form cannot be used to probe
// which addresses are customers. The status is 'throttled' when a link went out in the last hour.
export async function POST(req: Request) {
  if (!isSameOrigin(req)) {
    return NextResponse.json<ApiResponse<never>>({ success: false, error: 'Forbidden' }, { status: 403 });
  }
  const limited = await limitByIp(req, 'privacyRequest');
  if (limited) return limited;

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json<ApiResponse<never>>({ success: false, error: 'Invalid JSON body' }, { status: 400 });
  }

  let result;
  try {
    result = await startPrivacyRequest(getD1(), body, async (args) => (await sendPrivacyRequestConfirm(args)).success);
  } catch (err) {
    // e.g. migration 0037 not applied: answer with JSON so the form shows a real message
    console.error('[privacy-request] failed', err);
    return NextResponse.json<ApiResponse<never>>(
      { success: false, error: 'We couldn’t record your request right now. Please try again later or email us.' },
      { status: 500 }
    );
  }
  if (!result.ok) {
    return NextResponse.json<ApiResponse<never>>({ success: false, error: result.error }, { status: result.status });
  }
  // 'throttled' = a link for this address and type went out in the last hour, so none was sent now.
  // Only the requester can tell (it reveals nothing about whether we hold data for the address).
  return NextResponse.json<ApiResponse<{ status: 'sent' | 'throttled' }>>(
    { success: true, data: { status: result.status } },
    { status: 201 }
  );
}
