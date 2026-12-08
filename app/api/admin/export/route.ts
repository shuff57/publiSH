import { requireAdmin } from '@/lib/auth/guards';
import { getD1 } from '@/lib/db';
import { buildSiteExport, exportFilename } from '@/lib/site-export';
import { zipResponse } from '@/lib/zip';

export const dynamic = 'force-dynamic';

// GET /api/admin/export: the owner's site (pages, theme, menus, shop content, photos) as one zip.
// Customer data is not in it; that is /api/admin/export/customers.
export async function GET() {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.res;
  const now = new Date();
  const { entries } = await buildSiteExport(getD1(), now);
  return zipResponse(entries, exportFilename(now), { now });
}
