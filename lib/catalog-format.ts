// Plain-language helpers for pieces. Pure functions, safe on client and server.
import type { Menu, Piece } from './catalog-types';
import type { ShopWords } from './shop-words';

/** Can this piece be added to a cart right now? */
export function isAvailable(piece: Piece, menu: Menu | null | undefined): boolean {
  if (!piece.visible || menu?.status !== 'current') return false;
  const s = piece.stock;
  if (s.kind === 'limited') return s.remaining > 0;
  if (s.kind === 'in-stock') return s.qty > 0;
  return true;
}

/** Use the same shipping promise in the editor preview and on the product page. */
export function madeToOrderLine(days: number): string {
  return `Made when you order. Ships in about ${days} ${days === 1 ? 'day' : 'days'}.`;
}

/** The stock line shown on the piece page. */
export function stockLine(piece: Piece, menu: Menu | null | undefined, words?: Pick<ShopWords, 'noLonger'>): string {
  if (menu?.status !== 'current') return words ? words.noLonger(menu?.title ?? '') : `From ${menu?.title ?? 'a past menu'}. No longer available.`;
  const s = piece.stock;
  switch (s.kind) {
    case 'limited':
      return s.remaining > 0 ? `Only ${s.total} made. ${s.remaining} remain.` : `All ${s.total} are gone.`;
    case 'made-to-order':
      return madeToOrderLine(s.leadDays);
    case 'in-stock':
      return s.qty > 0 ? 'Ready to ship.' : 'Sold out.';
  }
}

/** Short version for the menu card and gallery. Only limited runs get one. */
export function stockShort(piece: Piece): string | null {
  const s = piece.stock;
  if (s.kind === 'limited') return s.remaining > 0 ? `${s.remaining} of ${s.total} remain` : 'Gone';
  if (s.kind === 'in-stock' && s.qty <= 0) return 'Sold out';
  return null;
}

/** Most a buyer can put in the cart at once. */
export function maxOrderQty(piece: Piece): number {
  const s = piece.stock;
  if (s.kind === 'limited') return s.remaining;
  if (s.kind === 'in-stock') return s.qty;
  return 10;
}
