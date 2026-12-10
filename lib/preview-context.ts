// What the editor's preview shows for a page's own part: a sample piece, a sample past menu, the
// list of menus, or a note in place of a fixed part (cart, checkout, policy text).
import { listPublicMenus } from './catalog';
import { site } from './site';
import { shopWords } from './shop-words';
import { samplePastMenu, samplePiece } from './page-context';
import type { PageCtx } from '@/components/site-sections/context';
import type { PageInfo } from './site-pages';

export async function previewCtx(db: D1Database, info: PageInfo): Promise<PageCtx> {
  switch (info.kind) {
    case 'piece': {
      const piece = await samplePiece(db);
      return piece ? { piece } : {};
    }
    case 'pastMenu': {
      const pastMenu = await samplePastMenu(db);
      return pastMenu ? { pastMenu } : {};
    }
    case 'menus':
      return { menus: await listPublicMenus(db), items: shopWords(site()).items };
    case 'fixed':
      return { coreLabel: info.core };
    default:
      return {};
  }
}

/** Where "View page" goes for a layout: a real piece or past menu that uses it. */
export function viewPath(info: PageInfo, ctx: PageCtx): string {
  if (info.kind === 'piece') return ctx.piece ? `/piece/${ctx.piece.piece.slug}` : '/';
  if (info.kind === 'pastMenu') return ctx.pastMenu ? `/menus/${ctx.pastMenu.view.menu.slug}` : '/menus';
  return info.path;
}
