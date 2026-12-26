import { NextResponse } from 'next/server';
import { getD1 } from '@/lib/db';
import { limitByIp } from '@/lib/rate-limit';
import { isSameOrigin } from '@/lib/same-origin';
import { optOutByStopToken } from '@/lib/review-optout';
import type { ApiResponse } from '@/lib/types';

const answer = (status: number, body: ApiResponse<{ stopped: true }> | ApiResponse<never>) => NextResponse.json(body, { status, headers: { 'cache-control': 'no-store' } });

// POST /api/review/stop/[sig]: "Don't ask me again" from a Google review email (lib/review-optout.ts optOutByStopToken).
// The link in the email opens a page that asks first; only its button posts here, so a mail scanner fetching the link
// changes nothing. A visitor form: same origin (isSameOrigin) and limited per IP like the review form itself.
export async function POST(req: Request, { params }: { params: Promise<{ sig: string }> }) {
  if (!isSameOrigin(req)) return answer(403, { success: false, error: 'Forbidden' });
  const limited = await limitByIp(req, 'reviewCreate');
  if (limited) return limited;
  const r = await optOutByStopToken(getD1(), (await params).sig);
  if (r === 'unknown') return answer(404, { success: false, error: 'This link is not valid any more.' });
  if (r === 'nokey') return answer(503, { success: false, error: 'This can’t be saved just now. Please reply to the email instead and we’ll stop.' });
  return answer(200, { success: true, data: { stopped: true } });
}
