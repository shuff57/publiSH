import { getD1 } from '@/lib/db';
import { fail, guardWrite, idParam, ok, readJson } from '@/lib/admin-api';
import { getPageInfo } from '@/lib/site-pages';
import { SECTION_DEFS } from '@/components/site-sections/defs';
import { endTry, isTryAction, tryOverview } from '@/lib/try-admin';

// POST /api/admin/pages/<key>/try/<id>  { action: 'keep-a' | 'keep-b' | 'stop' }: the owner ends a try-it test
// (lib/try-tests.ts). Keep B publishes B in the page; the others leave the page as it is. The numbers stay 90 days.
export async function POST(req: Request, ctx: { params: Promise<{ key: string; id: string }> }) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const p = await ctx.params;
  const id = await idParam(Promise.resolve({ id: p.id }));
  const db = getD1();
  const info = id ? await getPageInfo(db, p.key) : null;
  if (!info || !id) return fail('Not found', 404);
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const action = (json.body as { action?: unknown } | null)?.action;
  if (!isTryAction(action)) return fail('Unknown action');
  const r = await endTry(db, info.key, id, action);
  if (!r.ok) return fail(r.error, r.status);
  return ok(await tryOverview(db, info, SECTION_DEFS));
}
