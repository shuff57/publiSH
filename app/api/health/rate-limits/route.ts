import { NextResponse } from 'next/server';
import { getD1 } from '@/lib/db';
import { rateLimitStoreHealthy } from '@/lib/rate-limit';

// Uptime check for the rate-limit counter store. The limiter fails open, so without this a
// missing migration (0033_rate_limits.sql) would silently turn every limit off. Point an
// uptime monitor at it; 503 means the limits are NOT being enforced.
export const dynamic = 'force-dynamic';

export async function GET() {
  const ok = await rateLimitStoreHealthy(getD1());
  return NextResponse.json({ ok }, { status: ok ? 200 : 503, headers: { 'Cache-Control': 'no-store' } });
}
