import { getD1 } from '@/lib/db';
import { fail, guardWrite, idParam, ok, readJson } from '@/lib/admin-api';
import { deleteRule, ONE_ON_MESSAGE, setRuleActive } from '@/lib/auto-discounts';

export const dynamic = 'force-dynamic';

// PATCH /api/admin/auto-discounts/:id { active }: switches an automatic discount on or off (on: only one of its kind).
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const id = await idParam(params);
  if (!id) return fail('Not found', 404);
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const active = (json.body as { active?: unknown } | null)?.active;
  if (typeof active !== 'boolean') return fail('Say whether it is on.');
  const r = await setRuleActive(getD1(), id, active);
  if (r === 'not_found') return fail('Not found', 404);
  if (r === 'one_on') return fail(ONE_ON_MESSAGE, 409);
  return ok({ active });
}

// DELETE /api/admin/auto-discounts/:id: deletes one no order used; one that was used is switched off and kept (its
// orders keep their own words either way).
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const id = await idParam(params);
  if (!id) return fail('Not found', 404);
  const r = await deleteRule(getD1(), id);
  if (r === 'not_found') return fail('Not found', 404);
  return ok({ result: r });
}
