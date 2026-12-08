import { NextResponse } from 'next/server';
import { getD1 } from '@/lib/db';
import { isSameOrigin } from '@/lib/same-origin';
import { limitByIp } from '@/lib/rate-limit';
import { isOpenPreview } from '@/lib/preview';
import { site } from '@/lib/site';
import { joinList, listPolicy, NOT_HERE } from '@/lib/newsletter';
import { sendNewsletterConfirm } from '@/lib/email/send';
import type { ApiResponse } from '@/lib/types';


const no = (error: string, status: number) => NextResponse.json<ApiResponse<never>>({ success: false, error }, { status });

// POST /api/newsletter  body: { email, page?, website? }
// Stores a pending sign-up and emails the confirmation link (lib/newsletter.ts). The answer is the same
// whether or not the address is already on the list. `website` is a field people never see: a form
// that fills it in is a bot, and gets the same answer with nothing stored.
export async function POST(req: Request) {
  if (!isSameOrigin(req)) return no('Forbidden', 403);
  if (isOpenPreview() || site().showcase) return no(NOT_HERE, 409);
  const limited = await limitByIp(req, 'newsletter');
  if (limited) return limited;

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return no('Invalid JSON body', 400);
  }
  if (typeof body.website === 'string' && body.website.trim()) {
    return NextResponse.json<ApiResponse<{ sent: true }>>({ success: true, data: { sent: true } }, { status: 201 });
  }

  const db = getD1();
  let result;
  try {
    result = await joinList(db, body, async (args) => (await sendNewsletterConfirm(args)).success);
  } catch (err) {
    console.error('[newsletter] sign-up failed', err);
    return no('We couldn’t sign you up right now. Please try again later.', 500);
  }
  if (!result.ok) return no(result.error, result.status);
  // Someone is now waiting on the list: the privacy policy describes it from today if it didn't yet.
  await listPolicy(db);
  return NextResponse.json<ApiResponse<{ sent: true }>>({ success: true, data: { sent: true } }, { status: 201 });
}
