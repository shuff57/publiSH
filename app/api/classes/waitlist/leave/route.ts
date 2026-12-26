import { getD1 } from '@/lib/db';
import { limitByIp } from '@/lib/rate-limit';
import { leaveWaitlist } from '@/lib/classes';
import { buttonPage, linkPage, postedToken, safeToken } from '@/lib/newsletter-pages';

export const dynamic = 'force-dynamic';

// The "leave the waiting list" link. The GET only shows a button, so a mail scanner does nothing.
export async function GET(req: Request) {
  return buttonPage('Leave the waiting list', 'You will not be emailed when there is room again.', '/api/classes/waitlist/leave', 'Leave the waiting list', safeToken(req));
}

export async function POST(req: Request) {
  const limited = await limitByIp(req, 'bookingLink', 'plain');
  if (limited) return limited;
  await leaveWaitlist(getD1(), await postedToken(req)).catch((err) => console.error('[classes] leave waitlist failed', err));
  return linkPage('You have left the waiting list', '<h1 style="font-size:20px">You&rsquo;re off the waiting list</h1><p>We won&rsquo;t email you about it.</p><p><a href="/classes">All classes</a></p>');
}
