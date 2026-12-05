// SAMPLE DATA loaded into the LOCAL database by `npm run seed:sample` (scripts/seed-sample.ts).
// Every name, price, count and photo is a placeholder. Never seed this into production.
//
// Photos are openly licensed 3D-printing placeholders in public/placeholders (credits in
// public/placeholders/CREDITS.md). Replace them with the maker's own photos before launch.

export type Stock =
  /** A fixed run. Shows "Only 12 made" and how many remain. */
  | { kind: 'limited'; total: number; remaining: number }
  /** Printed after the order. Shows the lead time. */
  | { kind: 'made-to-order'; leadDays: number }
  /** Already printed and ready to ship. */
  | { kind: 'in-stock'; qty: number };

export interface Finish {
  name: string;
  /** Swatch color shown on the button. */
  hex: string;
}

export interface SizeOption {
  label: string;
  /** e.g. "9 cm tall". */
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
  menu: string;
  course: string;
  /** One line, shown under the name on the menu card. */
  short: string;
  /** A few sentences for the piece page. */
  story: string;
  material: string;
  care: string;
  price: number;
  images: string[];
  finishes?: Finish[];
  sizes?: SizeOption[];
  personalization?: Personalization;
  stock: Stock;
}

export interface Menu {
  slug: string;
  title: string;
  /** e.g. "December 2026 to February 2027". */
  served: string;
  status: 'current' | 'past';
  /** The small seasonal accent the maker picks for this menu. */
  accent: string;
  note: string;
  cover: string;
  courses: { name: string; pieces: string[] }[];
}

const img = (name: string) => `/placeholders/${name}.jpg`;

const BRONZE: Finish = { name: 'Burnished bronze', hex: '#A9744A' };
const IVORY: Finish = { name: 'Ivory', hex: '#E9E1D0' };
const GRAPHITE: Finish = { name: 'Graphite', hex: '#3B3A38' };
const EVERGREEN: Finish = { name: 'Evergreen', hex: '#3F5E4C' };
const FROST: Finish = { name: 'Frost white', hex: '#F3F4F1' };
const GARNET: Finish = { name: 'Garnet', hex: '#7A2632' };

export const PIECES: Piece[] = [
  // ── The Winter Menu ──────────────────────────────────────────────────────
  {
    id: 101,
    slug: 'frost-lattice-ornament',
    name: 'Frost Lattice Ornament',
    menu: 'winter-2026',
    course: 'Ornaments',
    short: 'An open lattice that throws a snowflake shadow',
    story:
      'Printed in one piece with no supports, so the lattice stays clean all the way through. Hang it near a light and the pattern lands on the wall behind it.',
    material: 'Matte PLA, hand-sanded and sealed',
    care: 'Dust with a soft brush. Keep out of hot cars and direct summer sun.',
    price: 28,
    images: [img('lattice-shadow'), img('lattice-shadow-2'), img('spiral-lattice-vase')],
    finishes: [FROST, IVORY, BRONZE, EVERGREEN],
    sizes: [
      { label: 'Small', note: '7 cm', priceDelta: 0 },
      { label: 'Large', note: '11 cm', priceDelta: 10 },
    ],
    stock: { kind: 'made-to-order', leadDays: 7 },
  },
  {
    id: 102,
    slug: 'ember-star',
    name: 'Ember Star',
    menu: 'winter-2026',
    course: 'Ornaments',
    short: 'A faceted star with a warm metallic finish',
    story:
      'Twelve facets, each one angled to catch a different light. Finished by hand with a metallic wax so it reads like cast metal at a fraction of the weight.',
    material: 'PLA with a hand-rubbed metallic wax',
    care: 'Wipe with a dry cloth. Do not use cleaners.',
    price: 24,
    images: [img('ball-shadow'), img('lattice-centerpiece')],
    finishes: [BRONZE, GRAPHITE, GARNET],
    stock: { kind: 'in-stock', qty: 18 },
  },
  {
    id: 103,
    slug: 'named-bauble',
    name: 'Named Bauble',
    menu: 'winter-2026',
    course: 'Ornaments',
    short: 'A round bauble with a name set into the band',
    story:
      'The name is modeled into the band rather than painted on, so it will not wear off. Up to twelve letters. A good first-Christmas gift.',
    material: 'Satin PLA',
    care: 'Dust with a soft brush.',
    price: 32,
    images: [img('twisted-green'), img('octagon-vase')],
    finishes: [IVORY, GARNET, EVERGREEN, GRAPHITE],
    personalization: { label: 'Name on the band', maxLength: 12, price: 0, required: true },
    stock: { kind: 'made-to-order', leadDays: 10 },
  },
  {
    id: 104,
    slug: 'evergreen-lantern',
    name: 'Evergreen Lantern',
    menu: 'winter-2026',
    course: 'For the table',
    short: 'A pierced lantern for a tea light, shaped like a fir',
    story:
      'The walls are pierced in a pattern of needles. With a tea light inside it fills a dark table with small points of light. This one takes most of a day to print.',
    material: 'Heat-resistant PETG',
    care: 'Use LED tea lights only. Wipe with a damp cloth.',
    price: 95,
    images: [img('spiral-lattice-vase'), img('printing-vase'), img('printer-purple')],
    finishes: [EVERGREEN, IVORY, GRAPHITE],
    stock: { kind: 'limited', total: 12, remaining: 7 },
  },
  {
    id: 105,
    slug: 'spiral-candle-pair',
    name: 'Spiral Candle Holders',
    menu: 'winter-2026',
    course: 'For the table',
    short: 'A pair of twisted holders for taper candles',
    story:
      'Each holder is one continuous spiral, printed slowly so the layers read as a single surface. Sold as a pair.',
    material: 'PETG with a weighted base',
    care: 'Keep flames at least 5 cm above the holder. Wipe clean.',
    price: 58,
    images: [img('wave-vase-white'), img('hand-wave-vase')],
    finishes: [BRONZE, IVORY, GRAPHITE],
    sizes: [
      { label: 'Short', note: '9 cm', priceDelta: 0 },
      { label: 'Tall', note: '15 cm', priceDelta: 16 },
    ],
    stock: { kind: 'made-to-order', leadDays: 10 },
  },
  {
    id: 106,
    slug: 'snowfall-place-cards',
    name: 'Snowfall Place Cards',
    menu: 'winter-2026',
    course: 'For the table',
    short: 'Six standing place cards, each with a guest name',
    story:
      'A set of six. Add the names in the order you want them, separated by commas, and each card is printed with one.',
    material: 'Matte PLA',
    care: 'Dust with a soft brush.',
    price: 42,
    images: [img('octagon-vase'), img('filament-shelf')],
    finishes: [FROST, IVORY, BRONZE],
    personalization: { label: 'Six names, separated by commas', maxLength: 90, price: 0, required: true },
    stock: { kind: 'made-to-order', leadDays: 7 },
  },
  {
    id: 107,
    slug: 'the-winter-crown',
    name: 'The Winter Crown',
    menu: 'winter-2026',
    course: 'Signature',
    short: 'A branching centerpiece, printed in five sections',
    story:
      'The signature piece of the season. Five sections lock together into a ring of bare winter branches about 40 cm across. Only five will be made.',
    material: 'PLA, hand-finished in a metallic wax',
    care: 'Dust with a soft brush. Ships in a fitted box.',
    price: 240,
    images: [img('lattice-centerpiece'), img('tall-wave-vase'), img('spool-and-print')],
    finishes: [BRONZE, IVORY],
    stock: { kind: 'limited', total: 5, remaining: 2 },
  },

  // ── The Harvest Menu (past) ──────────────────────────────────────────────
  {
    id: 91,
    slug: 'gourd-trio',
    name: 'Gourd Trio',
    menu: 'harvest-2026',
    course: 'For the table',
    short: 'Three ribbed gourds in three heights',
    story: 'Three gourds for a Thanksgiving table.',
    material: 'Matte PLA',
    care: 'Dust with a soft brush.',
    price: 48,
    images: [img('orange-vase')],
    stock: { kind: 'limited', total: 15, remaining: 0 },
  },
  {
    id: 92,
    slug: 'harvest-napkin-rings',
    name: 'Wheat Napkin Rings',
    menu: 'harvest-2026',
    course: 'For the table',
    short: 'A set of four, woven like a wheat sheaf',
    story: 'A set of four napkin rings.',
    material: 'PLA',
    care: 'Wipe clean.',
    price: 36,
    images: [img('blue-gear')],
    stock: { kind: 'made-to-order', leadDays: 7 },
  },
  {
    id: 93,
    slug: 'the-cornucopia',
    name: 'The Cornucopia',
    menu: 'harvest-2026',
    course: 'Signature',
    short: 'A spiral horn of plenty, 30 cm long',
    story: 'The signature piece of the Harvest Menu.',
    material: 'PLA, hand-finished',
    care: 'Dust with a soft brush.',
    price: 180,
    images: [img('printer-orange')],
    stock: { kind: 'limited', total: 6, remaining: 0 },
  },
];

export const MENUS: Menu[] = [
  {
    slug: 'winter-2026',
    title: 'The Winter Menu',
    served: 'December 2026 to February 2027',
    status: 'current',
    accent: '#6F9180',
    note:
      'Seven pieces for the cold months, from ornaments to a centerpiece for the table. Most are printed when you order. A few are limited, and when they are gone they are gone.',
    cover: img('spool-and-print'),
    courses: [
      { name: 'Ornaments', pieces: ['frost-lattice-ornament', 'ember-star', 'named-bauble'] },
      { name: 'For the table', pieces: ['evergreen-lantern', 'spiral-candle-pair', 'snowfall-place-cards'] },
      { name: 'Signature', pieces: ['the-winter-crown'] },
    ],
  },
  {
    slug: 'harvest-2026',
    title: 'The Harvest Menu',
    served: 'November 2026',
    status: 'past',
    accent: '#C49A3A',
    note: 'Three pieces for the Thanksgiving table.',
    cover: img('orange-vase'),
    courses: [
      { name: 'For the table', pieces: ['gourd-trio', 'harvest-napkin-rings'] },
      { name: 'Signature', pieces: ['the-cornucopia'] },
    ],
  },
];
