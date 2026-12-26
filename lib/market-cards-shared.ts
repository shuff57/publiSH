// The free card's limits and shapes (lib/market-cards.ts), with nothing server-side in them, so the editor
// (components/showcase/CardEditor.tsx) can use them too.
import type { CraftSlug } from './market-crafts';

export const CARD_PIECES_MAX = 8;

/** Where a card's photos are served (app/makers/photo/[...key]). */
export const CARD_PHOTO_PATH = '/makers/photo/';

export interface CardPiece {
  name: string;
  /** Dollars (or the currency's unit); null for no price shown. */
  price: number | null;
  currency: string;
  /** https; '' = the card's shop link. */
  url: string;
  photoKey: string;
}

export interface CardInput {
  name: string;
  craft: CraftSlug;
  town: string;
  blurb: string;
  shopUrl: string;
  toolsNote: string;
  pieces: CardPiece[];
}

export const CARD_LIMITS = { name: 80, town: 60, blurb: 600, toolsNote: 300, pieceName: 80 } as const;
