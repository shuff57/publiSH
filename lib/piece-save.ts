// What the two product save routes (app/api/admin/pieces) share around savePiece.
import { getPieceById, getPublicPiece, shopMenuId } from './catalog';
import type { PieceInput } from './catalog-validate';
import { productGroup } from './shop-words';
import { site } from './site';

/** "Put it in my shop" with no collection to choose from: give the piece one, so customers really see it. */
export async function putInShop(db: D1Database, piece: PieceInput, body: unknown): Promise<PieceInput> {
  if (!piece.visible || piece.menuId !== null || (body as { intoShop?: unknown }).intoShop !== true) return piece;
  return { ...piece, menuId: await shopMenuId(db, productGroup(site()).noun === 'menu' ? 'Menu' : 'Shop') };
}

/** The answer after a save: where the piece's public page is, and whether customers can buy it now. */
export async function savedPiece(db: D1Database, id: number) {
  const slug = (await getPieceById(db, id))?.slug;
  const found = slug ? await getPublicPiece(db, slug) : null;
  return { id, slug, inShop: found?.menu.status === 'current' };
}
