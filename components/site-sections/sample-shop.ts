// Sample products for the shop templates, so a template shown with its sample business (gallery
// cards, the publiSH demos) has a menu card of its own instead of the real site's pieces or nothing.
// Words and prices are made up; photos are the templates' own CC0 ones (public/templates/photos).
import type { Course, MenuView, Piece } from '@/lib/catalog-types';
import type { ShopData } from '@/lib/site-pages';

type Item = [name: string, short: string, price: number, photo: string];

interface SampleMenu {
  title: string;
  served: string;
  note: string;
  accent: string;
  courses: { name: string; items: Item[] }[];
  /** Earlier menus, for templates with a Past menus section. */
  past?: { title: string; served: string; accent: string; cover: string; pieceCount: number }[];
}

const SAMPLE_MENUS: Record<string, SampleMenu> = {
  kiln: {
    title: 'The Winter Firing',
    served: 'Out of the kiln this month',
    note: 'One firing, a few dozen pieces. When a glaze is gone, it is gone until spring.',
    accent: '#B5643C',
    courses: [
      { name: 'Cups and mugs', items: [['Everyday cup', 'Holds a proper pour, thumb rest on the handle', 34, 'ceramics-cups'], ['Tall mug', 'Speckled white glaze over raw clay', 38, 'ceramics-shelves']] },
      { name: 'For the table', items: [['Serving bowl', 'Wide and shallow, glazed inside', 72, 'ceramics-wall'], ['Bud vase', 'One stem at a time', 28, 'ceramics-hands']] },
    ],
  },
  pantry: {
    title: 'This Season’s Jars',
    served: 'Harvested late summer',
    note: 'Raw, unheated honey from hives on three farms nearby, jarred by hand.',
    accent: '#C98A12',
    courses: [
      { name: 'Honey', items: [['Wildflower honey', 'Light and floral, 340 g', 14, 'honey-jars'], ['Dark buckwheat', 'Deep and malty, 340 g', 16, 'honey-jar-dark'], ['Cut comb', 'A square of comb, straight from the frame', 18, 'honeycomb']] },
      { name: 'From the kitchen', items: [['Strawberry jam', 'Small batch, low sugar', 9, 'jam-strawberry'], ['Gift box', 'Three jars and a wooden dipper', 42, 'honey-dipper']] },
    ],
  },
  greenhouse: {
    title: 'In the Greenroom',
    served: 'Potted this week',
    note: 'Every plant is grown on here for a month before it goes home with you.',
    accent: '#4F7A5A',
    courses: [
      { name: 'Easy going', items: [['Snake plant', 'Forgets about water before you do', 32, 'plant-pot'], ['Succulent trio', 'Three small pots on a tray', 24, 'succulents']] },
      { name: 'Statement plants', items: [['Fiddle leaf fig', 'About a metre tall, bright corner wanted', 85, 'plants-window'], ['Trailing pothos', 'For the top of a bookshelf', 28, 'plant-books']] },
    ],
  },
  spoke: {
    title: 'The Workshop Board',
    served: 'Booked by the day',
    note: 'Drop your bike off in the morning and collect it ready to ride.',
    accent: '#D9452B',
    courses: [
      { name: 'Services', items: [['Safety check', 'Brakes, gears, tyres and bolts', 35, 'bike-wheel'], ['Full service', 'Stripped, cleaned and rebuilt', 140, 'bike-cassette']] },
      { name: 'Parts', items: [['Commuter wheel set', 'Fitted while you wait', 220, 'bike-street'], ['Flat bars', 'Swapped and taped', 60, 'bike-bars']] },
    ],
  },
  roastery: {
    title: 'On the Roaster',
    served: 'Roasted Tuesday and Friday',
    note: 'Small lots, roasted to order and posted the same day.',
    accent: '#C9894E',
    courses: [
      { name: 'Single origin', items: [['Huila, Colombia', 'Caramel, red apple, cocoa', 18, 'coffee-beans'], ['Sidamo, Ethiopia', 'Blueberry, jasmine, lemon', 21, 'coffee-pour']] },
      { name: 'Blends and gear', items: [['House espresso', 'Dark chocolate and hazelnut', 16, 'coffee-latte'], ['Pour-over kit', 'Dripper, filters and a bag of beans', 48, 'coffee-hand']] },
    ],
  },
  grain: {
    title: 'The Winter Bench',
    served: 'December to February',
    note: 'Made from one walnut and two oaks that came down nearby. When a board is gone, it is gone.',
    accent: '#C8A45A',
    courses: [
      { name: 'For the kitchen', items: [['Carved spoon', 'Cherry, oiled, one of a kind', 28, 'wood-spoon'], ['Serving bowl', 'Turned from a single block of walnut', 95, 'wood-bowl']] },
      { name: 'For the home', items: [['Drawer pulls', 'A set of four, turned to match', 48, 'wood-calipers'], ['Workshop stool', 'Oak legs, painted feet', 180, 'wood-stool'], ['Wall shelf', 'Reclaimed oak, hidden brackets', 140, 'wood-planks']] },
      { name: 'Signature', items: [['The Long Board', 'End-grain serving board with a bowl and spoon', 240, 'wood-board']] },
    ],
    past: [
      { title: 'The Autumn Bench', served: 'September to November', accent: '#B4753A', cover: 'wood-workshop', pieceCount: 7 },
      { title: 'The Summer Bench', served: 'June to August', accent: '#8FA35A', cover: 'wood-shavings', pieceCount: 5 },
    ],
  },
  candles: {
    title: 'The Autumn Pour',
    served: 'Poured this month',
    note: 'Soy wax, poured by hand in small batches. When a scent is gone, it is gone until next year.',
    accent: '#B4753A',
    courses: [
      { name: 'Jars', items: [['Cedar & Smoke', '8 oz jar, about 45 hours', 22, 'candle-window'], ['Fig & Black Tea', '8 oz jar, about 45 hours', 22, 'candle-jar']] },
      { name: 'Tins', items: [['Orchard Pear', '4 oz tin, about 20 hours', 12, 'candle-tin'], ['Warm Linen', '4 oz tin, about 20 hours', 12, 'candle-books']] },
      { name: 'Gifts', items: [['Trio of tins', 'Three scents, wrapped and tagged', 32, 'candle-gifts']] },
    ],
    past: [
      { title: 'The Summer Pour', served: 'June to August', accent: '#C98A12', cover: 'candle-melter', pieceCount: 5 },
      { title: 'The Winter Pour', served: 'December to February', accent: '#8A5A33', cover: 'candle-tapers', pieceCount: 6 },
    ],
  },
  beerhall: {
    title: 'The Dinner Menu',
    served: 'Served daily from five',
    note: 'Every plate comes with one side and one salad: potato salad, red cabbage, sauerkraut or fries.',
    accent: '#E3A93F',
    courses: [
      { name: 'To start', items: [['Soft pretzel', 'Baked here, with sweet mustard', 8, 'hall-pretzels'], ['Sausage board', 'Two kinds of sausage, rye bread and pickles', 14, 'hall-sausages']] },
      { name: 'From the grill', items: [['Bratwurst pair', 'Two bratwurst, sauerkraut and mustard', 18, 'hall-grill'], ['Pork schnitzel', 'Pounded thin, fried golden, lemon on the side', 21, 'hall-kitchen']] },
      { name: 'From the tap', items: [['Helles, half litre', 'Light and malty', 7, 'hall-tap'], ['Hefeweizen, half litre', 'Cloudy, banana and clove', 8, 'hall-wheat']] },
    ],
  },
  shop: {
    title: 'The Collection',
    served: 'Ready to ship',
    note: 'A handful of things, made in small numbers.',
    accent: '#6E6A62',
    courses: [
      { name: 'New in', items: [['Painted cup', 'Hand painted, never the same twice', 26, 'paint-cup'], ['Paint set', 'Six colours in a tin', 32, 'paint-jars']] },
      { name: 'For the desk', items: [['Desk tray', 'Holds the small things', 22, 'desk-minimal'], ['Colour blocks', 'A set of five', 18, 'paint-blocks']] },
    ],
  },
};

export function hasSampleMenu(key: string): boolean {
  return Object.prototype.hasOwnProperty.call(SAMPLE_MENUS, key);
}

/** The shop data a template is shown with beside its sample business: its own products, no reviews. */
export function sampleShopData(key: string, brand: string): ShopData {
  const m = SAMPLE_MENUS[key];
  let id = 0;
  const courses: Course[] = m
    ? m.courses.map((c) => ({
        name: c.name,
        pieces: c.items.map(([name, short, price, photo]): Piece => {
          id += 1;
          return {
            id,
            slug: `sample-${id}`,
            name,
            menuId: 1,
            course: c.name,
            short,
            story: '',
            material: '',
            care: '',
            price,
            images: [`/templates/photos/${photo}.webp`],
            finishes: [],
            optionNames: { first: '', second: '' },
            sizes: [],
            personalization: null,
            stock: { kind: 'in-stock', qty: 10 },
            visible: true,
            position: id,
          };
        }),
      }))
    : [];
  const view: MenuView | null = m
    ? {
        menu: { id: 1, slug: 'sample', title: m.title, served: m.served, status: 'current', accent: m.accent, note: m.note, cover: null, courses: m.courses.map((c) => c.name) },
        courses,
        pieces: courses.flatMap((c) => c.pieces),
      }
    : null;
  const past = (m?.past ?? []).map((p, i) => ({
    id: 100 + i,
    slug: `sample-past-${i + 1}`,
    title: p.title,
    served: p.served,
    status: 'past' as const,
    accent: p.accent,
    note: '',
    cover: `/templates/photos/${p.cover}.webp`,
    courses: [],
    pieceCount: p.pieceCount,
  }));
  return { view, ratings: {}, shop: { average: 0, count: 0 }, quotes: [], orders: 0, soldMin: Number.MAX_SAFE_INTEGER, past, brand, sample: true };
}
