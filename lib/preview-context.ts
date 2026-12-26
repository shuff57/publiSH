// What the editor's preview shows for a page's own part: a sample piece, a sample past menu, the
// list of menus, or a note in place of a fixed part (cart, checkout, policy text).
import { listPublicMenus } from './catalog';
import { site } from './site';
import { shopWords } from './shop-words';
import { getShareSettings } from './share-buttons';
import { shareTarget } from './share-target';
import { visitInfo } from './visit-site';
import { samplePastMenu, samplePiece } from './page-context';
import type { PageCtx } from '@/components/site-sections/context';
import type { PageInfo } from './site-pages';
import { isCopyrightPage, isDropStore, piecePath } from './storefront';

export async function previewCtx(db: D1Database, info: PageInfo): Promise<PageCtx> {
  const [ctx, share] = await Promise.all([ownPart(db, info), previewShare(db, info)]);
  return { ...ctx, ...share, ...(isDropStore(site()) ? { drop: true } : {}), ...(isCopyrightPage(site(), info.path) ? { copyright: true } : {}) };
}

/**
 * The cart, checkout, account and policy pages, and Page not found, never pass a share address (their routes have
 * none worth sharing), so a Share section there shows nothing; the editor says so.
 */
const NO_SHARE_NOTE = 'Share buttons don’t show on this page.';

/** Share buttons as the page will show them (lib/share-buttons.ts), with links that go nowhere; a note while they can't show. */
async function previewShare(db: D1Database, info: PageInfo): Promise<Pick<PageCtx, 'share' | 'shareNote'>> {
  if (info.kind === 'fixed' || info.key === 'notFound') return { shareNote: NO_SHARE_NOTE };
  const settings = await getShareSettings(db);
  if (!settings.on) return {};
  const target = await shareTarget(db, { path: '/', title: site().name });
  return target ? { share: { target, inline: info.kind === 'piece' && settings.products, preview: true } } : {};
}

async function ownPart(db: D1Database, info: PageInfo): Promise<PageCtx> {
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
    case 'custom':
      return { visit: await visitInfo(db) };
    case 'fixed':
      return { coreLabel: info.core };
    default:
      return {};
  }
}

/** Where "View page" goes for a layout: a real piece or past menu that uses it. */
export function viewPath(info: PageInfo, ctx: PageCtx): string {
  if (info.kind === 'piece') return ctx.piece ? piecePath(site(), ctx.piece.piece.slug) : '/';
  if (info.kind === 'pastMenu') return ctx.pastMenu ? `/menus/${ctx.pastMenu.view.menu.slug}` : '/menus';
  return info.path;
}
