import { getD1 } from '@/lib/db';
import { deleteMenu, getMenuById, saveMenu } from '@/lib/catalog';
import { validateMenu } from '@/lib/catalog-validate';
import { fail, guardWrite, idParam, ok, readJson } from '@/lib/admin-api';

type Ctx = { params: Promise<{ id: string }> };

// PUT /api/admin/menus/[id]
export async function PUT(req: Request, { params }: Ctx) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const id = await idParam(params);
  if (!id) return fail('Invalid id');
  const db = getD1();
  if (!(await getMenuById(db, id))) return fail('Menu not found', 404);
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const v = validateMenu(json.body);
  if (!v.ok) return fail(v.error);
  await saveMenu(db, v.value, id);
  return ok({ id });
}

// DELETE /api/admin/menus/[id]: its pieces are kept, unassigned.
export async function DELETE(req: Request, { params }: Ctx) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const id = await idParam(params);
  if (!id) return fail('Invalid id');
  await deleteMenu(getD1(), id);
  return ok({ id });
}
