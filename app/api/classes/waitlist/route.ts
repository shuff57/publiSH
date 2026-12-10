import { NextResponse } from 'next/server';
import { getD1 } from '@/lib/db';
import { isSameOrigin } from '@/lib/same-origin';
import { limitByIp } from '@/lib/rate-limit';
import { isOpenPreview } from '@/lib/preview';
import { getShopStatus } from '@/lib/go-live';
import { site, siteTimeZone } from '@/lib/site';
import { joinWaitlist } from '@/lib/classes';
import { formatWhen } from '@/lib/zoned-time';
import { sendWaitlistJoined } from '@/lib/email/send';
import type { ApiResponse } from '@/lib/types';

export const dynamic = 'force-dynamic';
const no = (error: string, status: number) => NextResponse.json<ApiResponse<never>>({ success: false, error }, { status });

// POST /api/classes/waitlist  body: { classId, dateId?, seats, name, email, website? }: joins the waiting
// list of a full date or course (lib/classes.ts). The email carries the link to leave it.
export async function POST(req: Request) {
  if (!site().classes) return no('Not found', 404);
  if (!isSameOrigin(req)) return no('Forbidden', 403);
  if (isOpenPreview() || site().showcase) return no('This is a preview: booking starts working when the site launches.', 409);
  const db = getD1();
  if (!(await getShopStatus(db)).live) return no('Booking opens when the site goes live.', 409);
  const limited = await limitByIp(req, 'booking');
  if (limited) return limited;
  let b: Record<string, unknown>;
  try {
    b = (await req.json()) as Record<string, unknown>;
  } catch {
    return no('Invalid JSON body', 400);
  }
  if (typeof b.website === 'string' && b.website.trim()) return no('Something went wrong. Please try again.', 400);
  const r = await joinWaitlist(db, { classId: Number(b.classId), dateId: b.dateId == null ? null : Number(b.dateId), seats: Number(b.seats ?? 1), name: String(b.name ?? ''), email: String(b.email ?? '') });
  if (!r.ok) return no(r.error, r.status);
  const when = r.date ? formatWhen(r.date.startsAt, siteTimeZone()) : null;
  await sendWaitlistJoined(String(b.email).trim().toLowerCase(), r.cls.name, when, r.token).catch((err) => console.error('[classes] waitlist email failed', err));
  return NextResponse.json<ApiResponse<{ joined: true }>>({ success: true, data: { joined: true } }, { status: 201 });
}
