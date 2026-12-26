import { NextResponse } from 'next/server';
import { getD1 } from '@/lib/db';
import { normEmail } from '@/lib/norm-email';
import { isOpenPreview } from '@/lib/preview';
import { limitByIp } from '@/lib/rate-limit';
import { requestRestockAlert } from '@/lib/restock-signup';
import { isSameOrigin } from '@/lib/same-origin';
import { site } from '@/lib/site';
import { isDropStore } from '@/lib/storefront';
import type { ApiResponse } from '@/lib/types';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const fail = (error: string, status = 400) => NextResponse.json<ApiResponse<never>>({ success: false, error }, { status });
const sent = () => NextResponse.json<ApiResponse<{ sent: true }>>({ success: true, data: { sent: true } }, { status: 201 });

// POST /api/pieces/[id]/notify  body: { email, website? }  "Email me when it's back" (lib/restock-signup.ts).
// Drop stores only. The answer is the same whether or not the address already waits, and whether or not the email could
// be sent. Limited per IP here and per mailbox there. `website` is a field people never see: a form that fills it in is
// a bot, and gets that answer with nothing stored.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isDropStore(site())) return fail('Not found', 404);
  if (!isSameOrigin(req)) return fail('Forbidden', 403);
  if (isOpenPreview()) return fail('This is a preview: restock alerts start working when the site launches.', 409);
  const limited = await limitByIp(req, 'notify');
  if (limited) return limited;

  const id = Number((await params).id);
  if (!Number.isInteger(id) || id < 1) return fail('Invalid id');
  let body: { email?: unknown; website?: unknown };
  try {
    body = ((await req.json()) ?? {}) as typeof body;
  } catch {
    return fail('Invalid JSON body');
  }
  if (typeof body.website === 'string' && body.website.trim()) return sent();
  const email = typeof body.email === 'string' ? normEmail(body.email) : '';
  if (!EMAIL_RE.test(email) || email.length > 254) return fail('Type an email address, like name@example.com.');

  let result;
  try {
    result = await requestRestockAlert(getD1(), id, email);
  } catch (err) {
    console.error('[restock] request failed', err);
    return fail('We couldn’t save that right now. Please try again later.', 500);
  }
  if (result === 'not-found') return fail('That piece isn’t on the shop.', 404);
  if (result === 'in-stock') return fail('This piece is in stock right now.');
  return sent();
}
