import { NextResponse } from 'next/server';
import { getD1 } from '@/lib/db';
import { limitByIp } from '@/lib/rate-limit';
import { isSameOrigin } from '@/lib/same-origin';
import { stopCartReminders } from '@/lib/cart-reminders';
import type { ApiResponse } from '@/lib/types';

const answer = (status: number, body: ApiResponse<{ stopped: true }> | ApiResponse<never>) => NextResponse.json(body, { status, headers: { 'cache-control': 'no-store' } });

// POST /api/cart/stop/[sig]: "Don't send me these" from a cart reminder (lib/cart-reminders.ts stopCartReminders). The
// email's link opens a page that asks first; only its button posts here. A visitor form: same origin and IP-limited.
export async function POST(req: Request, { params }: { params: Promise<{ sig: string }> }) {
  if (!isSameOrigin(req)) return answer(403, { success: false, error: 'Forbidden' });
  const limited = await limitByIp(req, 'cartStop');
  if (limited) return limited;
  const r = await stopCartReminders(getD1(), (await params).sig);
  if (r === 'unknown') return answer(404, { success: false, error: 'This link is not valid any more.' });
  if (r === 'nokey') return answer(503, { success: false, error: 'This can’t be saved just now. Please reply to the email instead and we’ll stop.' });
  return answer(200, { success: true, data: { stopped: true } });
}
