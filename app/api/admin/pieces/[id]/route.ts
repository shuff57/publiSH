import { getD1 } from '@/lib/db';
import { archivePiece, getPieceById, getPublicPiece, savePiece, savePriceAndStock } from '@/lib/catalog';
import { validatePiece, validatePreviousSaleFields, validateQuickEdit } from '@/lib/catalog-validate';
import { fail, guardWrite, idParam, ok, readJson } from '@/lib/admin-api';
import { notePieceChanges } from '@/lib/credits-site';
import { later } from '@/lib/later';
import { sendRestockAlerts } from '@/lib/stock-notifications';
import { putInShop, savedPiece } from '@/lib/piece-save';

type Ctx = { params: Promise<{ id: string }> };
const changed = () => fail('This product changed. Reopen it from Products to check the latest price and stock.', 409);

// PUT /api/admin/pieces/[id]: replace a piece's details. A piece credited on publiSH's makers market ("Made together",
// lib/credits-site.ts) that goes off the shop, comes back on it, or changes its name or main photo, is sent to publiSH
// after the answer.
export async function PUT(req: Request, { params }: Ctx) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const id = await idParam(params);
  if (!id) return fail('Invalid id');
  const db = getD1();
  const before = await getPieceById(db, id);
  if (!before) return fail('Piece not found', 404);
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const v = validatePiece(json.body);
  if (!v.ok) return fail(v.error);
  const previous = (json.body as { previous?: unknown }).previous;
  const expected = previous === undefined ? { ok: true as const, value: before } : validatePreviousSaleFields(previous);
  if (!expected.ok) return fail(expected.error);
  const wasPublic = !!(await getPublicPiece(db, before.slug).catch(() => null));
  if (await savePiece(db, await putInShop(db, v.value, json.body), id, expected.value) === null) return changed();
  await notePieceChanges(db, [{ ...before, public: wasPublic }]);
  // Back in stock, or back on the shop: whoever asked is emailed after the answer.
  void later(sendRestockAlerts(db));
  return ok(await savedPiece(db, id));
}

export async function PATCH(req: Request, { params }: Ctx) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const id = await idParam(params);
  if (!id) return fail('Invalid id');
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const edit = validateQuickEdit(json.body);
  if (!edit.ok) return fail(edit.error);
  const db = getD1();
  const saved = await savePriceAndStock(db, id, edit.value, edit.previous);
  if (!saved) return changed();
  void later(sendRestockAlerts(db));
  return ok({ id });
}

// DELETE /api/admin/pieces/[id]: take a piece off the shop (archived, so old orders keep it).
export async function DELETE(req: Request, { params }: Ctx) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const id = await idParam(params);
  if (!id) return fail('Invalid id');
  const db = getD1();
  const before = await getPieceById(db, id);
  await archivePiece(db, id);
  if (before) await notePieceChanges(db, [before]);
  return ok({ id });
}
