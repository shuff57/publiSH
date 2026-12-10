// What a page's own sections need besides the shop data: the piece being shown, the past menu, the
// list of menus, or the page's fixed part (the checkout, the legal text). Filled in by each route
// (lib/page-context.ts); the editor's preview fills it with a sample.
import type { ReactNode } from 'react';
import type { Menu, MenuView, Piece } from '@/lib/catalog-types';
import type { PublicReview, Rating } from '@/lib/guest-book';

export interface PieceCtx {
  piece: Piece;
  menu: Menu;
  others: Piece[];
  available: boolean;
  stock: string;
  rating: Rating | null;
  reviews: PublicReview[];
  soldCount: number;
  soldMin: number;
  /** A signed-in buyer of this piece gets a link to review it. */
  reviewHref: string | null;
  menuHref: string;
  /** Plain shop words (lib/shop-words.ts): "About it", not 4U3D's "About this piece". */
  plain?: boolean;
}

export interface PageCtx {
  /** The page's fixed part, rendered by the route (the cart, the privacy policy, ...). */
  core?: ReactNode;
  /** What the fixed part is, shown in its place in the editor's preview. */
  coreLabel?: string;
  piece?: PieceCtx;
  pastMenu?: { view: MenuView; ratings: Record<number, Rating> };
  menus?: (Menu & { pieceCount: number })[];
  /** What one thing for sale is called on the menus list (lib/shop-words.ts): "3 dishes". 4U3D's pieces if unset. */
  items?: [string, string];
  /** Bespoke page: words put in the request form (from ?piece= or ?topic=repair). */
  bespokePrefill?: string;
  /** Answers the request form starts with (lib/sites.ts contactFields), e.g. the template a visitor picked. */
  contactValues?: Record<string, string>;
}
