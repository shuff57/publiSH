import { getD1 } from '@/lib/db';
import { deleteMenu, getMenuById, saveMenu } from '@/lib/catalog';
import { validateMenu } from '@/lib/catalog-validate';
import { fail, guardWrite, idParam, ok, readJson } from '@/lib/admin-api';
import { notePieceChanges, piecesOfMenu } from '@/lib/credits-site';
import { later } from '@/lib/later';
import { sendRestockAlerts } from '@/lib/stock-notifications';

type Ctx = { params: Promise<{ id: string }> };

// PUT /api/admin/menus/[id]. A menu set to draft, or deleted, takes its pieces off the shop: any of them credited on
// publiSH's makers market are sent to publiSH after the answer (lib/credits-site.ts).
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
  const before = await piecesOfMenu(db, id);
  await saveMenu(db, v.value, id);
  await notePieceChanges(db, before);
  // Making a menu current can put a restocked piece back on sale.
  void later(sendRestockAlerts(db));
  return ok({ id });
}

// DELETE /api/admin/menus/[id]: its pieces are kept, unassigned.
export async function DELETE(req: Request, { params }: Ctx) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const id = await idParam(params);
  if (!id) return fail('Invalid id');
  const db = getD1();
  const picks = await db.prepare('SELECT 1 FROM artist_pick_orders WHERE menu_id = ? LIMIT 1').bind(id).first();
  if (picks) return fail('This menu has Artist’s Pick orders. Move it to past menus to keep collection history.', 409);
  const before = await piecesOfMenu(db, id);
  await deleteMenu(db, id);
  await notePieceChanges(db, before);
  return ok({ id });
}
