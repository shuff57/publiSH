import { getD1 } from '@/lib/db';
import { saveMenu } from '@/lib/catalog';
import { validateMenu } from '@/lib/catalog-validate';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';

// POST /api/admin/menus: create a menu. Making it current retires the previous current menu.
export async function POST(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const v = validateMenu(json.body);
  if (!v.ok) return fail(v.error);
  const id = await saveMenu(getD1(), v.value);
  return ok({ id });
}
