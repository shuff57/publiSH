import { getD1 } from '@/lib/db';
import { archivePiece, getPieceById, savePiece } from '@/lib/catalog';
import { validatePiece } from '@/lib/catalog-validate';
import { fail, guardWrite, idParam, ok, readJson } from '@/lib/admin-api';

type Ctx = { params: Promise<{ id: string }> };

// PUT /api/admin/pieces/[id]: replace a piece's details.
export async function PUT(req: Request, { params }: Ctx) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const id = await idParam(params);
  if (!id) return fail('Invalid id');
  const db = getD1();
  if (!(await getPieceById(db, id))) return fail('Piece not found', 404);
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const v = validatePiece(json.body);
  if (!v.ok) return fail(v.error);
  await savePiece(db, v.value, id);
  return ok({ id });
}

// DELETE /api/admin/pieces/[id]: take a piece off the shop (archived, so old orders keep it).
export async function DELETE(req: Request, { params }: Ctx) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const id = await idParam(params);
  if (!id) return fail('Invalid id');
  await archivePiece(getD1(), id);
  return ok({ id });
}
