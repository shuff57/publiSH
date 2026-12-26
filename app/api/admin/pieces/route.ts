import { getD1 } from '@/lib/db';
import { savePiece } from '@/lib/catalog';
import { validatePiece } from '@/lib/catalog-validate';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';
import { putInShop, savedPiece } from '@/lib/piece-save';

// POST /api/admin/pieces: create a piece. Body: PieceInput (lib/catalog-validate.ts), and `intoShop` when the owner
// pressed "Put it in my shop" in a shop that has no collection yet (lib/piece-save.ts).
export async function POST(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const v = validatePiece(json.body);
  if (!v.ok) return fail(v.error);
  const db = getD1();
  const id = await savePiece(db, await putInShop(db, v.value, json.body));
  return ok(await savedPiece(db, id));
}
