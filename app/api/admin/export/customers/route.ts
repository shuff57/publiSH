import { requireAdmin } from '@/lib/auth/guards';
import { getD1 } from '@/lib/db';
import { customersCsvEntries } from '@/lib/site-export';
import { site } from '@/lib/site';
import { zipResponse } from '@/lib/zip';

export const dynamic = 'force-dynamic';

// GET /api/admin/export/customers: customers and orders as CSV files in a zip. Personal data, so it
// is a separate download the owner asks for on purpose, never part of the site export.
export async function GET() {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.res;
  const now = new Date();
  const entries = await customersCsvEntries(getD1(), now);
  return zipResponse(entries, `${site().key}-customers-and-orders-${now.toISOString().slice(0, 10)}.zip`, { now });
}
