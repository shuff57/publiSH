// Catalog types shared by the shop pages, the admin forms and the API. No server imports
// here, so client components can use them.

export type StockKind = 'limited' | 'made-to-order' | 'in-stock';

export type Stock =
  /** A fixed run. Shows "Only 12 made" and how many remain. */
  | { kind: 'limited'; total: number; remaining: number }
  /** Printed after the order. Shows the lead time. */
  | { kind: 'made-to-order'; leadDays: number }
  /** Already printed and ready to ship. */
  | { kind: 'in-stock'; qty: number };

export interface Finish {
  name: string;
  /** Swatch color shown on the button; '' for a choice without a colour (a scent, a flavour). */
  hex: string;
  /** Added to the base price, like a size's (absent or 0 for none). */
  priceDelta?: number;
}

/** The owner's names for a product's two choices; '' keeps "Finish" and "Size". */
export interface OptionNames {
  first: string;
  second: string;
}

/** What a choice is called on the product page: the owner's word, else Finish / Size. */
export function optionName(names: OptionNames | undefined, which: 1 | 2): string {
  const own = (which === 1 ? names?.first : names?.second)?.trim();
  return own || (which === 1 ? 'Finish' : 'Size');
}

export interface SizeOption {
  label: string;
  /** e.g. "9 cm". */
  note?: string;
  /** Added to the base price. */
  priceDelta: number;
}

export interface Personalization {
  label: string;
  maxLength: number;
  /** Extra charge, 0 for free. */
  price: number;
  /** The piece cannot be ordered without it (e.g. a name bauble). */
  required?: boolean;
}

export interface Piece {
  id: number;
  slug: string;
  name: string;
  menuId: number | null;
  course: string;
  /** One line, shown under the name on the menu card. */
  short: string;
  /** A few sentences for the piece page. */
  story: string;
  material: string;
  care: string;
  price: number;
  /** A higher price it used to sell at, shown crossed out (lib/was-price.ts). */
  wasPrice?: number | null;
  images: string[];
  finishes: Finish[];
  sizes: SizeOption[];
  /** The owner's names for the two choices (optionName). */
  optionNames: OptionNames;
  /** The short line under Add to cart and the facts listed on the piece (a drop shop's look shows both). */
  note?: string;
  quickFacts?: string[];
  personalization: Personalization | null;
  stock: Stock;
  /** false = hidden draft, only visible in admin. */
  visible: boolean;
  position: number;
}

export type MenuStatus = 'draft' | 'current' | 'past';

export interface Menu {
  id: number;
  slug: string;
  title: string;
  /** e.g. "December 2026 to February 2027". */
  served: string;
  status: MenuStatus;
  /** The small seasonal accent the maker picks for this menu. */
  accent: string;
  note: string;
  cover: string | null;
  /** Course names in menu order. */
  courses: string[];
}

export interface Course {
  name: string;
  pieces: Piece[];
}

/** A menu with its visible pieces grouped by course, in order. */
export interface MenuView {
  menu: Menu;
  courses: Course[];
  pieces: Piece[];
}

export interface ShopSettings {
  shippingFlat: number;
  /** null = shipping is never free. */
  freeShippingOver: number | null;
  pickupEnabled: boolean;
  pickupNote: string;
  /** Gets new-order alerts; buyer emails reply to it. */
  makerEmail: string | null;
  /** Private: only emailed to a buyer when their pickup order is ready. */
  pickupDetails: string;
  /** "23 sold" and the shop's order count show only from this number (Guest Book). */
  salesCountMin: number;
}

/** Seasonal accents offered in admin. The maker can also pick any color. */
export const ACCENT_PRESETS: { name: string; hex: string }[] = [
  { name: 'Evergreen', hex: '#6F9180' },
  { name: 'Holly red', hex: '#B4545A' },
  { name: 'Frost', hex: '#8FA9B8' },
  { name: 'Rose', hex: '#C48A96' },
  { name: 'Spring sage', hex: '#94A877' },
  { name: 'Harvest gold', hex: '#C49A3A' },
  { name: 'Pumpkin', hex: '#C2733F' },
  { name: 'Lavender', hex: '#9B8BB8' },
];

export interface MakerStep {
  title: string;
  text: string;
  image: string;
}

/** The maker page (/maker) and the maker section on the home page. */
export interface MakerPage {
  name: string;
  portrait: string;
  /** Home page, next to the portrait. */
  teaser: string;
  /** /maker, the italic line under the title. */
  intro: string;
  story: string[];
  /** "How a piece is made". */
  process: MakerStep[];
  /** Empty = no quote block. */
  quote: string;
}

/** The story under "About it", without the short line when it begins with that whole sentence: the line is shown right above it. */
export function storyAfter(short: string, story: string): string {
  const [line, all] = [short.trim(), story.trim()];
  if (!line || !all.startsWith(line)) return all;
  const rest = all.slice(line.length);
  const end = /^[.!?]*(?=\s|$)/.exec(rest);
  // "Soft cotton" does not end a sentence in "Soft cotton, washed twice".
  if (!end || !(end[0] || /[.!?]$/.test(line) || /^\s*$|^[ \t]*\n/.test(rest))) return all;
  return rest.slice(end[0].length).trim();
}
