// What a page's own sections need besides the shop data: the piece being shown, the past menu, the
// list of menus, or the page's fixed part (the checkout, the legal text). Filled in by each route
// (lib/page-context.ts); the editor's preview fills it with a sample.
import type { ReactNode } from 'react';
import type { Menu, MenuView, Piece } from '@/lib/catalog-types';
import type { PublicReview, Rating } from '@/lib/guest-book';
import type { ShareTarget } from '@/lib/share-buttons';
import type { VisitInfo } from '@/lib/visit';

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
  /** What the way back is called, e.g. "Back to the shop". Missing: the collection's own name. */
  menuLabel?: string;
  /** Plain shop words (lib/shop-words.ts): "About it", not 4U3D's "About this piece". */
  plain?: boolean;
  /** "Made with <partner>": accepted credits from publiSH's makers market (lib/credits-site.ts), each to the partner's page there. */
  madeWith?: { name: string; href: string }[];
  /** The shop's automatic discounts that cover this piece, in words (lib/checkout/offers.ts). */
  offers?: string[];
  /** The first-order discount's line (lib/checkout/first-order.ts), the same for every visitor; null: none. */
  firstOrder?: string | null;
}

export interface PageCtx {
  /** The page's fixed part, rendered by the route (the cart, the privacy policy, ...). */
  core?: ReactNode;
  /** What the fixed part is, shown in its place in the editor's preview. */
  coreLabel?: string;
  piece?: PieceCtx;
  /** A drop shop's own product page (lib/storefront.ts). */
  drop?: boolean;
  /** A drop shop's Copyright & Artwork page (lib/storefront.ts isCopyrightPage): its words are drawn as its policies are. */
  copyright?: boolean;
  pastMenu?: { view: MenuView; ratings: Record<number, Rating> };
  menus?: (Menu & { pieceCount: number })[];
  /** What one thing for sale is called on the menus list (lib/shop-words.ts): "3 dishes". 4U3D's pieces if unset. */
  items?: [string, string];
  /** "Page not found": "Did you mean Classes?", under the page's own heading (components/NearPage.tsx). */
  near?: ReactNode;
  /** Bespoke page: words put in the request form (from ?piece= or ?topic=repair). */
  bespokePrefill?: string;
  /** The product somebody wants to buy, from its page (?piece=): shown over the form, so they see it is about that. */
  wanted?: { name: string; choices: string; price: string; was?: string | null; image: string | null; href: string } | null;
  /** After a message is sent: one way on to something on the site (lib/next-stop.ts). */
  next?: { label: string; href: string } | null;
  /** The contact page: the address, phone and hours beside the form (lib/visit-site.ts). */
  visit?: VisitInfo | null;
  /**
   * Share buttons (lib/share-buttons.ts), set by the route only while they are on: what this page shares. `inline`:
   * a product page also shows them under Add to cart. `preview`: the editor, where the links go nowhere.
   */
  share?: { target: ShareTarget; inline?: boolean; preview?: boolean };
  /** The editor only: why a Share section shows nothing here (off in Settings, or a page that never shows them). */
  shareNote?: string;
  /** Answers the request form starts with (lib/sites.ts contactFields), e.g. the template a visitor picked. */
  contactValues?: Record<string, string>;
}
