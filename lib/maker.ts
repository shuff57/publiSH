// The maker's words and photos as they were set in the old Maker page settings (one D1 row, migration
// 0044). Since the page builder (Admin → Pages), they only seed the built-in Home and Maker layouts
// (components/site-sections/defaults.ts); once a page is published, it keeps its own copy.
import type { MakerPage, MakerStep } from './catalog-types';

/** Shown only if the row is missing (a database without migration 0044). Same copy the migration seeds. */
export const SAMPLE_MAKER: MakerPage = {
  name: 'The maker',
  portrait: '/placeholders/printer-tall.jpg',
  teaser:
    'Each season starts with a short list of ideas and ends with a handful of pieces. Everything else gets cut. What is left is printed slowly, then sanded, sealed and checked by hand before it ships.',
  intro: 'A one-person studio with a small menu of pieces each season, and a few bespoke pieces and repairs alongside it.',
  story: [
    'This is placeholder text for the maker’s story: how they started printing, what they like to make, and why the menu stays small.',
    'A season begins with sketches and test prints. Most ideas do not make it. The pieces that do are the ones the maker would want on their own table.',
    'Every piece is printed on the maker’s own machines, then finished by hand. Supports are removed, edges are sanded and the surface is sealed or waxed before it is packed.',
  ],
  process: [
    { title: 'Designed', text: 'Each piece is modeled from scratch for the season, then test-printed until the details hold up.', image: '/placeholders/filament-shelf.jpg' },
    { title: 'Printed', text: 'Printed slowly, at fine layer heights, in materials picked for each piece.', image: '/placeholders/printing-vase.jpg' },
    { title: 'Finished', text: 'Sanded, sealed or waxed, and checked by hand before it is boxed.', image: '/placeholders/hand-wave-vase.jpg' },
  ],
  quote: 'I would rather make seven things well than seventy things fast.',
};

function parse<T>(json: unknown, fallback: T): T {
  if (typeof json !== 'string') return fallback;
  try {
    return JSON.parse(json) as T;
  } catch {
    return fallback;
  }
}

export async function getMakerPage(db: D1Database): Promise<MakerPage> {
  let row: Record<string, unknown> | null = null;
  try {
    row = await db.prepare('SELECT * FROM maker_page WHERE id = 1').first<Record<string, unknown>>();
  } catch (err) {
    // The public pages must render even if the table is not there yet.
    console.error('[maker] read failed', err);
  }
  if (!row) return SAMPLE_MAKER;
  return {
    name: String(row.name ?? ''),
    portrait: String(row.portrait ?? ''),
    teaser: String(row.teaser ?? ''),
    intro: String(row.intro ?? ''),
    story: parse<string[]>(row.story, []),
    process: parse<MakerStep[]>(row.process, []),
    quote: String(row.quote ?? ''),
  };
}
