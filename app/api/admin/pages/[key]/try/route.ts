import { getD1 } from '@/lib/db';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';
import { requireAdmin } from '@/lib/auth/guards';
import { IMAGE_URL } from '@/lib/catalog-validate';
import { getPageInfo } from '@/lib/site-pages';
import { SECTION_DEFS } from '@/components/site-sections/defs';
import { startTry, tryOverview } from '@/lib/try-admin';

// Try-it tests on one page (the editor's Try it panel; lib/try-tests.ts):
//   GET                   the running test and its result, tests that ended in the last 90 days, and which sections can be tried
//   POST { sectionId, b } start a test of that section with version B ({ content, layout })
// Keep A, Keep B and Stop are in ./[id].
type Ctx = { params: Promise<{ key: string }> };

export async function GET(_req: Request, ctx: Ctx) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.res;
  const db = getD1();
  const info = await getPageInfo(db, (await ctx.params).key);
  if (!info) return fail('No such page', 404);
  return ok(await tryOverview(db, info, SECTION_DEFS));
}

export async function POST(req: Request, ctx: Ctx) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const db = getD1();
  const info = await getPageInfo(db, (await ctx.params).key);
  if (!info) return fail('No such page', 404);
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const body = (json.body ?? {}) as { sectionId?: unknown; b?: unknown };
  const r = await startTry(db, info, body.sectionId, body.b, SECTION_DEFS, { isImageUrl: (u) => IMAGE_URL.test(u) });
  if (!r.ok) return fail(r.error, r.status);
  return ok(await tryOverview(db, info, SECTION_DEFS));
}
