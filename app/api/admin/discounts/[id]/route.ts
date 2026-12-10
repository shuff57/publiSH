import { getD1 } from '@/lib/db';
import { fail, guardWrite, idParam, ok, readJson } from '@/lib/admin-api';
import { deleteUnusedCode, setActive } from '@/lib/discounts';

export const dynamic = 'force-dynamic';

// PATCH /api/admin/discounts/:id { active }: switches a code on or off.
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const id = await idParam(params);
  if (!id) return fail('Not found', 404);
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const active = (json.body as { active?: unknown } | null)?.active;
  if (typeof active !== 'boolean') return fail('Say whether the code is on.');
  if (!(await setActive(getD1(), id, active))) return fail('Not found', 404);
  return ok({ active });
}

// DELETE /api/admin/discounts/:id: only a code no order used (its orders keep its name).
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const id = await idParam(params);
  if (!id) return fail('Not found', 404);
  const r = await deleteUnusedCode(getD1(), id);
  if (r === 'missing') return fail('Not found', 404);
  if (r === 'used') return fail('Orders used this code, so it stays. Switch it off instead.', 409);
  return ok({ deleted: true });
}
