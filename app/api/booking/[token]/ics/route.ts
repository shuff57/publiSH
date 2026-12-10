import { getD1 } from '@/lib/db';
import { limitByIp } from '@/lib/rate-limit';
import { bookingByToken, bookingIcs } from '@/lib/classes';
import { site } from '@/lib/site';

export const dynamic = 'force-dynamic';

// GET /api/booking/<token>/ics: the booking as a calendar file (one event per date).
export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const limited = await limitByIp(req, 'bookingLink', 'plain');
  if (limited) return limited;
  const b = await bookingByToken(getD1(), (await params).token);
  if (!b) return new Response('Not found', { status: 404 });
  const host = new URL(req.url).host;
  return new Response(bookingIcs(b, host, site().name), {
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': `attachment; filename="${b.cls.slug}.ics"`,
      'Cache-Control': 'no-store',
    },
  });
}
