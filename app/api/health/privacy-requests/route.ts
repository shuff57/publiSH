import { NextResponse } from 'next/server';
import { getD1 } from '@/lib/db';
import { privacyRequestsHealthy } from '@/lib/privacy-health';

// Uptime check for the data-request tables (migrations 0035 and 0037). 503 means /privacy/request
// and /admin/privacy-requests are broken until those migrations are applied to this database.
export const dynamic = 'force-dynamic';

export async function GET() {
  const ok = await privacyRequestsHealthy(getD1());
  return NextResponse.json({ ok }, { status: ok ? 200 : 503, headers: { 'Cache-Control': 'no-store' } });
}
