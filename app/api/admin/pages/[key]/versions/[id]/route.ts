import { getD1 } from '@/lib/db';
import { fail, idParam, ok } from '@/lib/admin-api';
import { requireAdmin } from '@/lib/auth/guards';
import { getVersion } from '@/lib/builder/store';
import { getPageInfo } from '@/lib/site-pages';

// GET /api/admin/pages/<key>/versions/<id>: one earlier published version, to load into the editor.
export async function GET(_req: Request, ctx: { params: Promise<{ key: string; id: string }> }) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.res;
  const p = await ctx.params;
  const id = await idParam(Promise.resolve({ id: p.id }));
  const info = id ? await getPageInfo(getD1(), p.key) : null;
  if (!info || !id) return fail('Not found', 404);
  const doc = await getVersion(getD1(), info.key, id);
  return doc ? ok(doc) : fail('Not found', 404);
}
