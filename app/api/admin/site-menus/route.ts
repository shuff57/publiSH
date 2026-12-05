import { getD1 } from '@/lib/db';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';
import { requireAdmin } from '@/lib/auth/guards';
import { getSiteMenus, moveHeaderLink, resetMenusCache, saveSiteMenus, validateMenus } from '@/lib/site-menus';

// The header menu and the footer's Studio column (Admin → Pages → Menus). Saved menus show at once.
export async function GET() {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.res;
  resetMenusCache();
  return ok(await getSiteMenus(getD1()));
}

// PATCH { move: { from, to } }: one header link to another place (dragged in the page editor's preview).
export async function PATCH(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const m = (json.body as { move?: { from?: unknown; to?: unknown } } | null)?.move;
  if (!m || !Number.isInteger(m.from) || !Number.isInteger(m.to)) return fail('Say which link moves where.');
  const problem = await moveHeaderLink(getD1(), m.from as number, m.to as number);
  if (problem) return fail(problem, 409);
  return ok(await getSiteMenus(getD1()));
}

export async function PUT(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const v = validateMenus(json.body);
  if (!v.ok) return fail(v.error);
  await saveSiteMenus(getD1(), v.value);
  return ok(v.value);
}
