import { getD1 } from '@/lib/db';
import { savePiece } from '@/lib/catalog';
import { validatePiece } from '@/lib/catalog-validate';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';

// POST /api/admin/pieces: create a piece. Body: PieceInput (lib/catalog-validate.ts).
export async function POST(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const v = validatePiece(json.body);
  if (!v.ok) return fail(v.error);
  const id = await savePiece(getD1(), v.value);
  return ok({ id });
}
