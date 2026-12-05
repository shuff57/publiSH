import { getD1 } from '@/lib/db';
import { archiveListing, getListing, saveListing } from '@/lib/private-listings';
import { validateListing } from '@/lib/catalog-validate';
import { fail, guardWrite, idParam, ok, readJson } from '@/lib/admin-api';

type Ctx = { params: Promise<{ id: string }> };

// PUT /api/admin/custom/[id]: edit a private listing (a paid one stays paid).
export async function PUT(req: Request, { params }: Ctx) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const id = await idParam(params);
  if (!id) return fail('Invalid id');
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const v = validateListing(json.body);
  if (!v.ok) return fail(v.error);
  const db = getD1();
  if (!(await getListing(db, id))) return fail('Not found', 404);
  await saveListing(db, v.value, id);
  return ok({ id });
}

// DELETE /api/admin/custom/[id]: archive it; the link stops working, past orders keep the line.
export async function DELETE(req: Request, { params }: Ctx) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const id = await idParam(params);
  if (!id) return fail('Invalid id');
  const db = getD1();
  if (!(await getListing(db, id))) return fail('Not found', 404);
  await archiveListing(db, id);
  return ok({ id });
}
