import { getD1 } from '@/lib/db';
import { fail, guardWrite, idParam, ok, readJson } from '@/lib/admin-api';
import { site } from '@/lib/site';
import { archivePassType, checkPassType, savePassType } from '@/lib/class-passes';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

// PUT /api/admin/class-passes/types/<id>  body: pass type fields. Changes a kind of pass (passes sold keep what they were).
export async function PUT(req: Request, { params }: Ctx) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  if (!site().classes) return fail('Not found', 404);
  const id = await idParam(params);
  if (!id) return fail('Not found', 404);
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const t = checkPassType(json.body);
  if (!t.ok) return fail(t.error);
  const r = await savePassType(getD1(), id, t.value);
  return r.ok ? ok({ id: r.id }) : fail(r.error);
}

// DELETE /api/admin/class-passes/types/<id>: takes a kind of pass off sale for good. Passes already sold keep working.
export async function DELETE(req: Request, { params }: Ctx) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  if (!site().classes) return fail('Not found', 404);
  const id = await idParam(params);
  if (!id) return fail('Not found', 404);
  return (await archivePassType(getD1(), id)) ? ok({ archived: true }) : fail('That pass is gone or archived already.', 404);
}
