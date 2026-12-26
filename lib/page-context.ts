// Loads what the piece and menu layouts need (components/site-sections/context.ts), for the real
// pages and for the editor's preview, which shows a sample piece and a sample past menu.
import { getMenuView, getPublicPiece, listPublicMenus } from './catalog';
import { isAvailable, stockLine } from './catalog-format';
import { ensureReviewToken, pieceRatings, pieceReviews, piecesSold, reviewableOrderFor, salesCountMin } from './guest-book';
import type { PieceCtx } from '@/components/site-sections/context';
import { site } from './site';
import { shopWords } from './shop-words';
import { pageCredits } from './credits-site';
import { firstOrderRule, publicOffers } from './auto-discounts';
import { offersForPiece } from './checkout/offers';
import { firstOrderLine } from './checkout/first-order';

type Found = NonNullable<Awaited<ReturnType<typeof getPublicPiece>>>;

/** `customerId`: a signed-in customer, who gets a review link if they bought this piece. */
export async function loadPieceCtx(db: D1Database, found: Found, customerId: number | null): Promise<PieceCtx> {
  const { piece, menu, others } = found;
  const available = isAvailable(piece, menu);
  const [ratings, reviews, sold, soldMin, credits, offers, firstOrder] = await Promise.all([
    pieceRatings(db, [piece.id]),
    pieceReviews(db, piece.id),
    piecesSold(db, [piece.id]),
    salesCountMin(db),
    // The shop's own copy of its "Made together" credits: never waits on publiSH, never throws.
    pageCredits(db),
    // Its automatic discounts, only for a piece that can be bought now (a past menu's can't).
    available ? publicOffers(db).catch(() => []) : Promise.resolve([]),
    // The first-order discount, the same line for everyone (owner, 2026-12-13): never says who has bought before.
    available ? firstOrderRule(db).catch(() => null) : Promise.resolve(null),
  ]);
  const reviewOrder = customerId ? await reviewableOrderFor(db, customerId, piece.id) : null;
  return {
    piece,
    menu,
    others,
    available,
    stock: stockLine(piece, menu, shopWords(site())),
    rating: ratings.get(piece.id) ?? null,
    reviews,
    soldCount: sold.get(piece.id) ?? 0,
    soldMin,
    reviewHref: reviewOrder ? `/review/${await ensureReviewToken(db, reviewOrder)}` : null,
    menuHref: menu.status === 'current' ? shopWords(site()).backHref : `/menus/${menu.slug}`,
    ...(menu.status === 'current' && site().shopWords !== 'menu' ? { menuLabel: shopWords(site()).backHome } : {}),
    plain: site().shopWords !== 'menu',
    madeWith: credits.sold.filter((c) => c.slug === piece.slug).map((c) => c.partner),
    offers: offersForPiece(offers, piece.id),
    firstOrder: firstOrder ? firstOrderLine(firstOrder) : null,
  };
}

/** A piece to show in the piece layout's preview: the current menu's first, or any shown piece. */
export async function samplePiece(db: D1Database): Promise<PieceCtx | null> {
  const row = await db
    .prepare(
      `SELECT p.slug FROM products p JOIN menus m ON m.id = p.menu_id
       WHERE p.visible = 1 AND p.archived_at IS NULL AND m.status != 'draft'
       ORDER BY m.status = 'current' DESC, p.position, p.id LIMIT 1`
    )
    .first<{ slug: string }>()
    .catch(() => null);
  const found = row ? await getPublicPiece(db, row.slug) : null;
  return found ? loadPieceCtx(db, found, null) : null;
}

/** A menu to show in the past menu layout's preview: the newest past one, or the current one. */
export async function samplePastMenu(db: D1Database) {
  const menus = await listPublicMenus(db);
  const m = menus.find((x) => x.status === 'past') ?? menus[0];
  const view = m ? await getMenuView(db, m.slug) : null;
  if (!view) return null;
  return { view, ratings: Object.fromEntries(await pieceRatings(db, view.pieces.map((p) => p.id))) };
}
