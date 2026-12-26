import { getD1 } from '@/lib/db';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';
import { requireAdmin } from '@/lib/auth/guards';
import { getEditableMenus, moveHeaderLink, saveMenusIfCurrent, validateMenus } from '@/lib/site-menus';

// The header menu and the footer's Studio column (Admin → Pages → Menus). Saved menus show at once.
export async function GET() {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.res;
  return ok(await getEditableMenus(getD1()));
}

// PATCH { move: { from, to } }: one header link to another place (dragged in the page editor's preview).
export async function PATCH(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const body = json.body as { move?: { from?: unknown; to?: unknown }; revision?: unknown } | null;
  const m = body?.move;
  if (!m || !Number.isInteger(m.from) || !Number.isInteger(m.to)) return fail('Say which link moves where.');
  if (typeof body?.revision !== 'string' || !body.revision || body.revision.length > 80) return fail('The menus changed. Reload the page and try again.', 409);
  const problem = await moveHeaderLink(getD1(), m.from as number, m.to as number, body.revision);
  if (problem) return fail(problem, 409);
  return ok(await getEditableMenus(getD1()));
}

export async function PUT(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const v = validateMenus(json.body);
  if (!v.ok) return fail(v.error);
  const revision = (json.body as { revision?: unknown } | null)?.revision;
  if (typeof revision !== 'string' || !revision || revision.length > 80) return fail('The menus changed. Your edits are still here. Copy anything you need, then reload to see the latest menus.', 409);
  const next = await saveMenusIfCurrent(getD1(), v.value, revision);
  if (!next) return fail('The menus changed in another tab. Your edits are still here. Copy anything you need, then reload to see the latest menus.', 409);
  return ok({ ...v.value, revision: next });
}
