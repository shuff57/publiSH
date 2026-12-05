import { getD1 } from '@/lib/db';
import { reorderPieces } from '@/lib/catalog';
import { fail, guardWrite, idParam, ok, readJson } from '@/lib/admin-api';

// POST /api/admin/menus/[id]/order  body: { ids: number[] } in the new order.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const id = await idParam(params);
  if (!id) return fail('Invalid id');
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const ids = (json.body as { ids?: unknown })?.ids;
  if (!Array.isArray(ids) || ids.length > 200 || !ids.every((n) => Number.isInteger(n) && n > 0)) {
    return fail('ids must be a list of piece ids');
  }
  await reorderPieces(getD1(), id, ids as number[]);
  return ok({ id });
}
