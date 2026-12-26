// The designed templates: whole pages, each with its own look (palette, fonts, buttons),
// photos and sample words, for four kinds of business. Picking one in the editor loads the page and
// its look into the draft; both reach visitors when the page is published (PageDoc.look).
// Photos are CC0 (public/templates/photos, credits in public/templates/CREDITS.md). Sample names
// appear only in the gallery's previews; a site's own name goes in the headings.
import type { PageDoc } from '@/lib/builder/types';
import { DOC_VERSION } from '@/lib/builder/types';
import type { SiteTheme } from '@/lib/site-theme';
import { cinematicScene } from './cinematic-scenes';

type Section = PageDoc['sections'][number];
const link = (label = '', href = '') => ({ label, href });
const sec = (id: string, type: string, content: Record<string, unknown>, layout: Record<string, string>, anchor?: string) => ({ id, type, content, layout, ...(anchor ? { anchor } : {}) }) as Section;
const ph = (name: string) => `/templates/photos/${name}.webp`;
const item = (title: string, text: string, image = '', l = link()) => ({ title, text, image: image ? ph(image) : '', link: l });
const shot = (name: string, caption = '') => ({ image: ph(name), alt: '', caption });
const qa = (q: string, a: string) => ({ q, a });
const look = (palette: string, fonts: string, buttons: string, accent: string | null = null): SiteTheme => ({ palette, accent, fonts, buttons });

export type DesignCategory = 'shops' | 'food' | 'services' | 'events';

export interface DesignedTemplate {
  key: string;
  label: string;
  category: DesignCategory;
  /** The sample business the gallery preview shows. */
  sample: string;
  description: string;
  look: SiteTheme;
  build: (name: string) => Section[];
}

export const DESIGNED: DesignedTemplate[] = [
  // ── Shops and makers ──────────────────────────────────────────────────────────────────────
  {
    key: 'kiln',
    label: 'Ceramics',
    category: 'shops',
    sample: 'Kiln & Co',
    description: 'Calm and light: a big photo beside the name, new pieces in a row, the studio, the collection.',
    look: look('clay', 'editorial', 'soft'),
    build: (name) => [
      sec('kiln-hero', 'hero', { eyebrow: 'Small-batch ceramics', title: name, text: 'Mugs, bowls and vases thrown by hand, glazed in small runs and fired twice.', primary: link('Shop new pieces', '/#menu'), secondary: link('Visit the studio', '/maker'), image: ph('ceramics-shelves'), imageAlt: 'Shelves of handmade bowls and cups' }, { photo: 'beside', imageSide: 'right', height: 'L', align: 'left', tone: 'plain', spacing: 'M' }),
      sec('kiln-new', 'features', { title: 'New from the kiln', numbered: false, items: [item('Everyday cups', 'Sized for a proper pour, with a thumb rest on the handle.', 'ceramics-cups'), item('Serving bowls', 'Wide and shallow, glazed inside, raw clay outside.', 'ceramics-wall'), item('Bud vases', 'One stem at a time. Each one leans a little differently.', 'ceramics-hands')] }, { columns: '3', ratio: 'portrait', rhythm: 'stepped', align: 'left', tone: 'plain', spacing: 'L' }),
      sec('kiln-menu', 'menuCard', {}, { tone: 'soft', spacing: 'L' }),
      sec('kiln-studio', 'imageText', { title: 'Made at one wheel', lede: 'Every piece starts as a lump of clay on the same wheel.', body: 'It takes time, and no two come out quite the same.', link: link('Read the story', '/maker'), image: ph('ceramics-wheel'), imageAlt: 'Hands shaping clay on a wheel' }, { imageSide: 'left', ratio: 'square', valign: 'center', tone: 'soft', spacing: 'L' }),
      sec('kiln-quote', 'quote', { text: 'The mug I reach for first, every morning.', cite: 'A happy customer', primary: link(), secondary: link() }, { textSize: 'M', align: 'center', tone: 'plain', spacing: 'L' }),
    ],
  },
  {
    key: 'workbench',
    label: '3D printing studio',
    category: 'shops',
    sample: 'Layer & Line',
    description: 'A print studio with a working printer, a tray of sample pieces, a laptop for commissions and a phone for inquiries.',
    look: look('ink', 'modern', 'soft'),
    build: (name) => [
      cinematicScene('workbench', 'workbench-scene', name, 'Seasonal pieces, one-off prints and small repairs, made at a single bench.', [
        ['See what we make', '#workbench-pieces', '69.5 79 22.5 18 50 53'],
        ['Plan a custom print', '#workbench-custom', '13 49 40 48 43 63'],
        ['Meet the maker', '#workbench-maker', '85 24 14 38 51 55'],
        ['Materials and finishes', '#workbench-materials', '82 64 16 15 53 54'],
        ['Write to us', '#workbench-request', '54.5 75 13 20 52 46'],
      ]),
      sec('workbench-pieces', 'features', { title: 'From the printer', numbered: false, items: [
        item('Objects for the home', 'Vases, planters and organizers printed in small runs.'),
        item('Custom parts', 'Bring a drawing or tell us what the piece has to fit.'),
        item('Prototypes', 'Check the shape and fit before committing to a full run.'),
      ] }, { columns: '3', tone: 'soft', spacing: 'L' }, 'workbench-pieces'),
      sec('workbench-custom', 'text', { title: 'Plan a custom print', body: 'Send a link to your model, a sketch or the dimensions of the part you need. Tell us what it has to fit so we can check the design before printing.', link: link('Describe your project', '#workbench-request') }, { width: 'narrow', tone: 'plain', spacing: 'M' }, 'workbench-custom'),
      sec('workbench-maker', 'text', { title: 'At the workbench', body: 'Every print starts with a sketch or model. We choose a material, make a test piece and tune the fit before the final run.', link: link() }, { width: 'narrow', tone: 'plain', spacing: 'M' }, 'workbench-maker'),
      sec('workbench-materials', 'text', { title: 'Materials and finishes', body: 'Tell us where the piece will be used and whether it needs to stand up to heat, moisture or wear. We can help you choose a filament, color and finish that suit the job.', link: link() }, { width: 'narrow', tone: 'soft', spacing: 'M' }, 'workbench-materials'),
      sec('workbench-request', 'contact', { title: 'Write to us', text: 'Tell us what it needs to do, how big it should be and when you need it.' }, { width: 'narrow', tone: 'soft', spacing: 'L' }, 'workbench-request'),
    ],
  },
  {
    key: 'pantry',
    label: 'Pantry goods',
    category: 'shops',
    sample: 'Hive & Hearth',
    description: 'Warm and bold: a photo behind the words, what is in the jars, questions about delivery.',
    look: look('citrus', 'bold', 'pill'),
    build: (name) => [
      sec('pantry-hero', 'hero', { eyebrow: 'Raw honey and preserves', title: name, text: 'Honey from our own hives, jams from the summer fruit, sealed by hand.', primary: link('Shop the pantry', '/#menu'), secondary: link('Our hives', '/maker'), image: ph('honey-jars'), imageAlt: 'Jars of golden honey' }, { photo: 'behind', imageSide: 'right', height: 'L', align: 'left', tone: 'plain', spacing: 'M' }),
      sec('pantry-jars', 'features', { title: 'In the jars this season', numbered: false, items: [item('Wildflower honey', 'Light and floral, from the spring meadows.', 'honey-pot'), item('Comb honey', 'Cut straight from the frame, wax and all.', 'honeycomb'), item('Strawberry jam', 'Three ingredients and a long slow boil.', 'jam-strawberry'), item('Dark forest honey', 'Rich, almost smoky. Good on cheese.', 'honey-jar-dark')] }, { columns: '4', ratio: 'square', rhythm: 'even', align: 'left', tone: 'plain', spacing: 'L' }),
      sec('pantry-menu', 'menuCard', {}, { tone: 'glow', spacing: 'L' }),
      sec('pantry-faq', 'faq', { title: 'Before you order', items: [qa('How is it packed?', 'With care, so it arrives in one piece.'), qa('Does honey go off?', 'No. Keep the lid on and it lasts for years. If it sets, stand the jar in warm water.'), qa('Can I pick up instead?', 'Send us a message and we will let you know.')] }, { width: 'narrow', tone: 'soft', spacing: 'M' }),
      sec('pantry-cta', 'cta', { title: 'Gift boxes for any occasion', text: 'Pick three jars and we wrap them for you.', primary: link('Ask about a gift box', '/custom#form'), secondary: link() }, { align: 'center', tone: 'plain', spacing: 'L' }),
    ],
  },
  {
    key: 'greenhouse',
    label: 'Plant shop',
    category: 'shops',
    sample: 'Greenroom',
    description: 'Fresh and airy: a wordmark heading, a wall of plants, care tips in steps.',
    look: look('sage', 'modern', 'pill'),
    build: (name) => [
      sec('green-mark', 'text', { title: name, body: 'Houseplants for real rooms: low light, busy weeks, small spaces. Chosen, potted and delivered by people who keep plants alive for a living.', link: link('Shop plants', '/#menu') }, { width: 'wide', align: 'left', textSize: 'XL', tone: 'plain', spacing: 'L' }),
      sec('green-wall', 'gallery', { title: '', photos: [shot('plants-window'), shot('plant-pot'), shot('succulents'), shot('plant-books'), shot('plants-ledge'), shot('plant-wall')] }, { columns: '3', ratio: 'portrait', width: 'wide', tone: 'plain', spacing: 'M' }),
      sec('green-care', 'features', { title: 'Keeping it alive', numbered: true, items: [item('Find its light', 'Some plants love a sunny window and some like the shade. Ask us which is which.'), item('Water less', 'Most plants are lost to too much love.'), item('Feed in spring', 'A little food when new leaves appear.')] }, { columns: '3', ratio: 'landscape', rhythm: 'even', align: 'left', tone: 'soft', spacing: 'L' }),
      sec('green-menu', 'menuCard', {}, { tone: 'plain', spacing: 'L' }),
      sec('green-cta', 'cta', { title: 'Not sure which plant?', text: 'Tell us about the room and we will pick one for you.', primary: link('Ask us', '/custom#form'), secondary: link() }, { align: 'center', tone: 'soft', spacing: 'L' }),
    ],
  },
  {
    key: 'spoke',
    label: 'Bike workshop',
    category: 'shops',
    sample: 'Spoke & Chain',
    description: 'Dark and loud: a full-screen photo, big poster type, parts and servicing.',
    look: look('noir', 'poster', 'square'),
    build: (name) => [
      sec('spoke-hero', 'hero', { eyebrow: 'Parts, builds and repairs', title: name, text: 'A small workshop for people who ride every day.', primary: link('Shop parts', '/#menu'), secondary: link('Book a service', '/custom#form'), image: ph('bike-street'), imageAlt: 'A bicycle leaning in a quiet street' }, { photo: 'behind', imageSide: 'right', height: 'screen', align: 'left', tone: 'plain', spacing: 'none' }),
      sec('spoke-services', 'features', { title: 'In the workshop', numbered: false, items: [item('Tune-up', 'Gears, brakes and a check over in a day.', 'bike-cassette'), item('Wheel building', 'Laced and trued by hand.', 'bike-wheel'), item('Custom builds', 'From frame to first ride.', 'bike-bars')] }, { columns: '3', ratio: 'landscape', rhythm: 'even', align: 'left', tone: 'plain', spacing: 'L' }),
      sec('spoke-menu', 'menuCard', {}, { tone: 'glow', spacing: 'L' }),
      sec('spoke-photo', 'photo', { image: ph('bike-lane'), imageAlt: 'A painted bike lane', caption: 'Out the door and back on the road.' }, { width: 'full', ratio: 'cinema', tone: 'plain', spacing: 'M' }),
      sec('spoke-cta', 'cta', { title: 'Bring it in', text: 'Walk-ins welcome. Booked services jump the queue.', primary: link('Book a service', '/custom#form'), secondary: link() }, { align: 'left', tone: 'plain', spacing: 'L' }),
    ],
  },
  {
    // Inspired by 4U3D's own home page (a seasonal menu of pieces, the maker, past menus), for any maker
    // who sells in seasons. Its own business, words, photos and look.
    key: 'grain',
    label: 'Woodworker',
    category: 'shops',
    sample: 'Grain & Gather',
    description: 'Candle-lit and printed: a seasonal menu of pieces with prices, a closer look, the maker’s bench, past menus.',
    look: look('ink', 'editorial', 'soft'),
    build: (name) => [
      sec('grain-hero', 'menuHero', { button: 'See the menu', betweenTitle: 'A new menu is on the bench', betweenText: 'The next season’s pieces are being made. The past menus are still here to browse.' }, { imageSide: 'right', height: 'L', tone: 'plain', spacing: 'M' }),
      sec('grain-menu', 'menuCard', {}, { tone: 'glow', spacing: 'L' }),
      sec('grain-uses', 'features', { title: `What ${name} makes`, numbered: false, items: [item('For the kitchen', 'Boards, bowls and spoons made to be used every day.', '', link('See the menu', '/#menu')), item('Commissions', 'A shelf, a stool or a table, made to fit.', '', link('Ask about one', '/custom')), item('Repairs', 'A wobbly chair or a split board, put right.', '', link('Ask about a repair', '/custom?topic=repair')), item('Gifts', 'Each piece can carry a name or a date.', '', link('This season', '/#menu'))] }, { columns: '4', ratio: 'landscape', rhythm: 'even', align: 'left', tone: 'lined', spacing: 'L' }),
      sec('grain-gallery', 'pieceGallery', { title: 'A closer look' }, { tone: 'plain', spacing: 'M' }),
      sec('grain-maker', 'imageText', { title: 'One bench, one pair of hands', lede: 'Every piece starts as a rough board.', body: 'From there it is made by hand, one piece at a time, until it feels right to touch.', link: link('Meet the maker', '/maker'), image: ph('wood-hands'), imageAlt: 'Hands planing a board at a workbench' }, { imageSide: 'left', ratio: 'portrait', valign: 'center', tone: 'soft', spacing: 'L' }),
      sec('grain-quote', 'quote', { text: 'It has been on the table every day for a year, and it only looks better.', cite: 'A buyer', primary: link(), secondary: link() }, { textSize: 'M', align: 'center', tone: 'plain', spacing: 'L' }),
      sec('grain-past', 'pastMenus', { title: 'Past menus', linkLabel: 'All past menus' }, { tone: 'plain', spacing: 'L' }),
    ],
  },

  {
    // For candle makers who pour in seasons and also teach: the scents as an ordinary shop grid, two
    // sizes, a workshop and candle care. Warm ivory and classic type, like a label on a jar.
    key: 'candles',
    label: 'Candle maker',
    category: 'shops',
    sample: 'Wick & Willow',
    description: 'Warm and quiet: the scents as a shop grid, jars and tins, a pour-your-own workshop, candle care.',
    look: look('ivory', 'classic', 'soft'),
    build: (name) => [
      sec('candle-hero', 'hero', { eyebrow: 'Handmade candles', title: name, text: 'We make every candle by hand, a few at a time.', primary: link('See our candles', '/#products'), secondary: link('Candle-making classes', '#candle-class-title'), image: ph('candle-window'), imageAlt: 'A lit candle in a glass jar on a wooden table by a window' }, { photo: 'beside', imageSide: 'right', height: 'L', align: 'left', tone: 'plain', spacing: 'M' }),
      sec('candle-shop', 'products', { title: 'Our candles', intro: 'Made by hand from soy wax. When one is sold out, it is gone until next year.' }, { columns: '3', ratio: 'square', tone: 'soft', spacing: 'L' }),
      sec('candle-sizes', 'features', { title: 'Which one is right for you?', numbered: false, items: [item('The jar', 'For the table or the nightstand. One jar lasts many slow evenings.', 'candle-jar', link('See the jars', '/#products')), item('The tin', 'Small enough for a bag or a desk. A good first one to try.', 'candle-tin', link('See the tins', '/#products')), item('As a gift', 'Wrapped and tagged, ready to hand over.', 'candle-gifts', link('See the gifts', '/#products'))] }, { columns: '3', ratio: 'portrait', rhythm: 'stepped', align: 'left', tone: 'plain', spacing: 'L' }),
      sec('candle-class', 'imageText', { title: 'Pour your own', lede: 'A cozy evening, and your own candle to take home.', body: 'Choose a smell you like, melt the wax and pour your own candle. We show you every step, so you don’t need to know anything first.', link: link('Ask about a class', '/custom#form'), image: ph('candle-glow'), imageAlt: 'A candle glowing in a jar beside a closed tin' }, { imageSide: 'left', ratio: 'portrait', valign: 'center', tone: 'soft', spacing: 'L' }),
      sec('candle-care', 'faq', { title: 'Candle care', items: [qa('How long should the first burn be?', 'Until the melted wax reaches the edge of the jar, about two to three hours. Then it burns evenly next time.'), qa('Do I trim the wick?', 'Yes, to about a quarter inch before every light.'), qa('How long can it burn at a time?', 'Up to four hours, then let it cool. Never leave a lit candle alone.')] }, { width: 'narrow', tone: 'plain', spacing: 'L' }),
      sec('candle-cta', 'cta', { title: 'Candles for a wedding or a party?', text: 'Tell us what you need and when. We write back with a price.', primary: link('Ask us', '/custom#form'), secondary: link() }, { align: 'center', tone: 'soft', spacing: 'L' }),
    ],
  },

  // ── Food and drink ────────────────────────────────────────────────────────────────────────
  {
    key: 'bakery',
    label: 'Bakery',
    category: 'food',
    sample: 'Rise',
    description: 'Soft and friendly: today’s bakes with photos, the ovens, opening hours.',
    look: look('blush', 'bold', 'pill'),
    build: (name) => [
      sec('bake-hero', 'hero', { eyebrow: 'Baked before sunrise', title: name, text: 'Sourdough, buns and pastries from a wood-fired oven, every morning but Monday.', primary: link('See today’s bakes', '#bake-today-title'), secondary: link('Order for pickup', '/custom#form'), image: ph('bread-loaves'), imageAlt: 'Fresh loaves and rolls' }, { photo: 'beside', imageSide: 'left', height: 'L', align: 'left', tone: 'plain', spacing: 'M' }),
      sec('bake-today', 'features', { title: 'On the counter today', numbered: false, items: [item('Country sourdough', 'Two-day ferment, dark crust.', 'bread-shelf'), item('Braided brioche', 'Butter-rich, sold by the loaf.', 'bread-braided'), item('Sesame bagels', 'Boiled, then baked hot.', 'bagels'), item('Fruit loaf', 'Dusted and dense, best toasted.', 'bread-flour')] }, { columns: '4', ratio: 'portrait', rhythm: 'stepped', align: 'left', tone: 'soft', spacing: 'L' }),
      sec('bake-oven', 'imageText', { title: 'The oven sets the day', lede: 'Fire at three, first loaves out at six.', body: 'Come in, take a look, and ask us what is good today.', link: link('Meet the bakers', '/maker'), image: ph('bakery-baskets'), imageAlt: 'Baskets of bread on a bakery counter' }, { imageSide: 'right', ratio: 'landscape', valign: 'center', tone: 'plain', spacing: 'L' }),
      sec('bake-hours', 'features', { title: 'Opening hours', numbered: false, items: [item('Tuesday to Friday', '7 to 3, or until we sell out.'), item('Weekends', '8 to 2. Come early for croissants.'), item('Monday', 'Closed. The dough is resting.')] }, { columns: '3', ratio: 'landscape', rhythm: 'even', align: 'left', tone: 'lined', spacing: 'M' }),
      sec('bake-cta', 'cta', { title: 'Big order for an event?', text: 'Give us two days and we will bake it fresh.', primary: link('Ask about catering', '/custom#form'), secondary: link() }, { align: 'center', tone: 'soft', spacing: 'L' }),
    ],
  },
  {
    key: 'roastery',
    label: 'Coffee roaster',
    category: 'food',
    sample: 'Ember Roasting',
    description: 'Dark and rich: beans behind the words, how it is roasted, a quote, the shop.',
    look: look('bronze', 'modern', 'square', '#C9894E'),
    build: (name) => [
      sec('roast-hero', 'hero', { eyebrow: 'Small-batch coffee', title: name, text: 'Roasted on Thursdays, at the door by the weekend.', primary: link('Shop coffee', '/#menu'), secondary: link('How we roast', '#roast-steps-title'), image: ph('coffee-beans'), imageAlt: 'Roasted coffee beans' }, { photo: 'behind', imageSide: 'right', height: 'L', align: 'left', tone: 'plain', spacing: 'M' }),
      sec('roast-steps', 'features', { title: 'From farm to cup', numbered: true, items: [item('Sourced direct', 'It all starts with good beans.', 'coffee-hand'), item('Roasted light', 'So you can taste where the coffee grew.', 'coffee-counter'), item('Brewed your way', 'Whole bean or ground for your method.', 'coffee-pour')] }, { columns: '3', ratio: 'square', rhythm: 'stepped', align: 'left', tone: 'plain', spacing: 'L' }),
      sec('roast-quote', 'quote', { text: 'Bright, sweet and gone by Wednesday.', cite: 'A subscriber', primary: link(), secondary: link() }, { textSize: 'XL', align: 'center', tone: 'soft', spacing: 'L' }),
      sec('roast-menu', 'menuCard', {}, { tone: 'glow', spacing: 'L' }),
      sec('roast-bar', 'imageText', { title: 'The coffee bar', lede: '', body: 'Pull up a seat and try what is on today. Ask us anything about the beans.', link: link(), image: ph('coffee-latte'), imageAlt: 'A latte with leaf art' }, { imageSide: 'left', ratio: 'landscape', valign: 'center', tone: 'plain', spacing: 'L' }),
    ],
  },
  {
    key: 'streetfood',
    label: 'Food truck',
    category: 'food',
    sample: 'Night Bite',
    description: 'Loud and late: poster type, the menu in photos, where to find the truck this week.',
    look: look('midnight', 'poster', 'pill'),
    build: (name) => [
      sec('truck-hero', 'hero', { eyebrow: 'Street food after dark', title: name, text: 'Tacos, waffles and whatever we dreamed up this week.', primary: link('Find the truck', '#truck-where-title'), secondary: link('Book us', '/custom#form'), image: ph('truck-night'), imageAlt: 'A lit-up food truck at night' }, { photo: 'behind', imageSide: 'right', height: 'screen', align: 'left', tone: 'plain', spacing: 'none' }),
      sec('truck-food', 'gallery', { title: 'What is cooking', photos: [shot('tacos-plate', 'Fish tacos'), shot('waffle-cones', 'Bubble waffles'), shot('tacos-dark', 'Street tacos'), shot('street-sandwich', 'The big sandwich')] }, { columns: '4', ratio: 'square', width: 'wide', tone: 'plain', spacing: 'L' }),
      sec('truck-where', 'features', { title: 'Where we park', numbered: false, items: [item('Thursday', 'Main Street lot, 5 till late.'), item('Friday', 'The brewery yard, 6 till midnight.'), item('Saturday', 'Night market, all evening.')] }, { columns: '3', ratio: 'landscape', rhythm: 'even', align: 'left', tone: 'lined', spacing: 'L' }),
      sec('truck-cta', 'cta', { title: 'Feed your party', text: 'Weddings, birthdays, office nights. We bring the truck.', primary: link('Book the truck', '/custom#form'), secondary: link() }, { align: 'center', tone: 'soft', spacing: 'L' }),
    ],
  },
  {
    key: 'winebar',
    label: 'Wine bar',
    category: 'food',
    sample: 'The Cellar',
    description: 'Low light and elegant: a candle-lit photo, the list, private evenings.',
    look: look('oxblood', 'classic', 'square'),
    build: (name) => [
      sec('wine-hero', 'hero', { eyebrow: 'Wine bar and small plates', title: name, text: 'Forty bottles open by the glass, and a kitchen that cooks for them.', primary: link('Book a table', '/custom#form'), secondary: link('Tonight’s list', '#wine-list-title'), image: ph('wine-lights'), imageAlt: 'Glasses glowing on a bar' }, { photo: 'behind', imageSide: 'right', height: 'L', align: 'center', tone: 'plain', spacing: 'M' }),
      sec('wine-intro', 'text', { title: 'Pour slowly', body: 'A quiet room, good glasses and time to talk. Tell us what you like and we will pour something to match.', link: link() }, { width: 'narrow', align: 'center', textSize: 'L', tone: 'plain', spacing: 'L' }),
      sec('wine-list', 'features', { title: 'By the glass', numbered: false, items: [item('Something sparkling', 'Crisp, cold and good to start with.', 'wine-glasses'), item('A white for the table', 'Fresh and easy, made for sharing.', 'wine-bottles'), item('A red to linger over', 'Deep and soft, for a long evening.', 'wine-pour')] }, { columns: '3', ratio: 'portrait', rhythm: 'even', align: 'center', tone: 'soft', spacing: 'L' }),
      sec('wine-private', 'imageText', { title: 'Private evenings', lede: 'The back room seats twelve.', body: 'Tastings, birthdays and long dinners. Tell us the day and how many people, and we will write back.', link: link('Ask about the room', '/custom#form'), image: ph('wine-barrels'), imageAlt: 'A wine bar with barrel tables' }, { imageSide: 'right', ratio: 'landscape', valign: 'center', tone: 'plain', spacing: 'L' }),
    ],
  },

  {
    // A beer hall or German restaurant: the printed menu with prices, what is on tap, the garden,
    // festivals and catering. Its own made-up business, words, photos and look.
    key: 'beerhall',
    label: 'Beer hall',
    category: 'food',
    sample: 'The Linden Garden',
    description: 'Warm and hearty: the menu with prices, what is on tap, the garden, festivals and catering.',
    look: look('forest', 'bold', 'soft', '#E3A93F'),
    build: (name) => [
      sec('hall-hero', 'hero', { eyebrow: 'Beer garden and kitchen', title: name, text: 'Schnitzel, sausages and pretzels from the kitchen, cold beer from the tap, and long tables out under the trees.', primary: link('See the menu', '#menu'), secondary: link('Plan a party', '/custom#form'), image: ph('hall-stein'), imageAlt: 'A mug of beer on a garden table' }, { photo: 'behind', imageSide: 'right', height: 'L', align: 'left', tone: 'plain', spacing: 'M' }),
      sec('hall-menu', 'menuCard', {}, { tone: 'glow', spacing: 'L' }),
      sec('hall-tap', 'features', { title: 'On tap', numbered: false, items: [item('Helles', 'Light and malty, poured into a proper glass.', 'hall-tap'), item('Hefeweizen', 'Cloudy wheat beer, banana and clove.', 'hall-wheat'), item('Dunkel', 'A dark lager that tastes of bread crust.', 'hall-pint'), item('Radler', 'Half beer, half lemonade, for long afternoons.', 'hall-cheers')] }, { columns: '4', ratio: 'portrait', rhythm: 'even', align: 'left', tone: 'soft', spacing: 'L' }),
      sec('hall-garden', 'imageText', { title: 'The garden', lede: 'Long tables, string lights and room for everyone.', body: 'Bring the family, find a table and stay a while.', link: link(), image: ph('hall-patio'), imageAlt: 'A busy patio under string lights at night' }, { imageSide: 'right', ratio: 'landscape', valign: 'center', tone: 'plain', spacing: 'L' }),
      sec('hall-quote', 'quote', { text: 'Big plates, cold beer, and the owners stop by every table.', cite: 'A regular', primary: link(), secondary: link() }, { textSize: 'M', align: 'center', tone: 'soft', spacing: 'L' }),
      sec('hall-fest', 'imageText', { title: 'Festivals and parties', lede: 'Every autumn, two bands and a full hall.', body: 'Thinking of a birthday or a team night? Tell us the day and how many people.', link: link('Ask about a party', '/custom#form'), image: ph('hall-wurst-stand'), imageAlt: 'A sausage stand lit up at night' }, { imageSide: 'left', ratio: 'landscape', valign: 'center', tone: 'plain', spacing: 'L' }),
      sec('hall-visit', 'features', { title: 'Visit', numbered: false, items: [item('Kitchen', 'Tuesday to Sunday, eleven till nine.'), item('Beer garden', 'Open from noon when the weather is kind.'), item('Find us', 'Send us a message and we will tell you how to find us.')] }, { columns: '3', ratio: 'landscape', rhythm: 'even', align: 'left', tone: 'lined', spacing: 'M' }),
      sec('hall-cta', 'cta', { title: 'Feeding a crowd?', text: 'Catering from twenty plates to four hundred, picked up or delivered hot.', primary: link('Ask about catering', '/custom#form'), secondary: link() }, { align: 'center', tone: 'soft', spacing: 'L' }),
    ],
  },

  // ── Services and studios ──────────────────────────────────────────────────────────────────
  {
    key: 'florist',
    label: 'Florist',
    category: 'services',
    sample: 'Petal & Stem',
    description: 'Romantic and soft: a wordmark, a wall of bouquets, weddings and weekly flowers.',
    look: look('blush', 'editorial', 'pill'),
    build: (name) => [
      sec('flor-mark', 'text', { title: name, body: 'Seasonal flowers for tables, weddings and the days in between. Arranged by hand and delivered the same day.', link: link('Order flowers', '/custom#form') }, { width: 'wide', align: 'center', textSize: 'XL', tone: 'plain', spacing: 'L' }),
      sec('flor-wall', 'gallery', { title: '', photos: [shot('flowers-roses'), shot('flowers-daisies'), shot('flowers-cream'), shot('flowers-posy'), shot('flowers-blue'), shot('flowers-wrapped')] }, { columns: '3', ratio: 'square', width: 'wide', tone: 'plain', spacing: 'M' }),
      sec('flor-services', 'features', { title: 'What we arrange', numbered: false, items: [item('Weekly flowers', 'A fresh vase for your home or desk, every week.'), item('Weddings', 'From one bouquet to the whole room.'), item('Gifts', 'Wrapped, carded and on their doorstep.')] }, { columns: '3', ratio: 'landscape', rhythm: 'even', align: 'center', tone: 'soft', spacing: 'L' }),
      sec('flor-shop', 'imageText', { title: 'Come by the shop', lede: 'Open six days, full of whatever is in season.', body: 'Buckets of loose stems by the door. Pick a few, or let us choose for you.', link: link(), image: ph('flower-shop'), imageAlt: 'A flower shop doorway full of buckets' }, { imageSide: 'left', ratio: 'portrait', valign: 'center', tone: 'plain', spacing: 'L' }),
      sec('flor-form', 'contact', { title: 'Plan your flowers', text: 'Tell us the date, the colors and the budget.' }, { width: 'narrow', tone: 'soft', spacing: 'L' }),
    ],
  },
  {
    key: 'barber',
    label: 'Barber',
    category: 'services',
    sample: 'Sharp Line',
    description: 'Dark and sharp: poster type, the cuts with prices, booking up front.',
    look: look('slate', 'poster', 'square', '#D9A441'),
    build: (name) => [
      sec('barb-hero', 'hero', { eyebrow: 'Cuts and shaves', title: name, text: 'Walk in or book ahead. Hot towel with every shave.', primary: link('Book a chair', '/custom#form'), secondary: link('Prices', '#barb-cuts-title'), image: ph('barber-cut'), imageAlt: 'A barber trimming a beard' }, { photo: 'beside', imageSide: 'right', height: 'L', align: 'left', tone: 'plain', spacing: 'M' }),
      sec('barb-cuts', 'features', { title: 'The chair', numbered: false, items: [item('Classic cut', '$30. Scissors and clippers, finished with a wash.', 'barber-scissors'), item('Skin fade', '$35. Sharp and tight.', 'barber-comb'), item('Hot towel shave', '$40. Straight razor, the full ritual.', 'barber-tools')] }, { columns: '3', ratio: 'square', rhythm: 'even', align: 'left', tone: 'plain', spacing: 'L' }),
      sec('barb-quote', 'quote', { text: 'Best fade in town, and the coffee is good too.', cite: 'A regular', primary: link(), secondary: link() }, { textSize: 'L', align: 'left', tone: 'soft', spacing: 'L' }),
      sec('barb-photo', 'photo', { image: ph('barber-chair'), imageAlt: 'A barber at work in the shop', caption: '' }, { width: 'full', ratio: 'cinema', tone: 'plain', spacing: 'none' }),
      sec('barb-faq', 'faq', { title: 'Good to know', items: [qa('Do you take walk-ins?', 'Booking is the best way to be sure of a chair. Send us a message first.'), qa('How do I pay?', 'Ask us when you book and we will tell you.'), qa('Can I bring my kid?', 'Tell us when you book and we will let you know.')] }, { width: 'narrow', tone: 'plain', spacing: 'L' }),
    ],
  },
  {
    key: 'photographer',
    label: 'Photographer',
    category: 'services',
    sample: 'Frame & Field',
    description: 'Minimal and gallery-first: big photos, a short story, packages.',
    look: look('paper', 'modern', 'square'),
    build: (name) => [
      sec('photo-intro', 'hero', { eyebrow: 'Photographer', title: name, text: 'Portraits, places and the small moments in between.', primary: link('Book a shoot', '/custom#form'), secondary: link('See the work', '#photo-work-title'), image: '', imageAlt: '' }, { photo: 'beside', imageSide: 'right', height: 'M', align: 'left', tone: 'plain', spacing: 'L' }),
      sec('photo-work', 'gallery', { title: 'Recent work', photos: [shot('market-glow'), shot('bike-brick'), shot('coffee-art'), shot('market-square'), shot('plants-window'), shot('bike-lane')] }, { columns: '3', ratio: 'landscape', width: 'full', tone: 'plain', spacing: 'M' }),
      sec('photo-about', 'imageText', { title: 'Behind the camera', lede: 'Ten years of chasing good light.', body: 'Weddings, families and quiet mornings. Tell me what you have in mind.', link: link('About me', '/maker'), image: ph('camera-hands'), imageAlt: 'A photographer holding a camera' }, { imageSide: 'left', ratio: 'portrait', valign: 'center', tone: 'soft', spacing: 'L' }),
      sec('photo-packages', 'features', { title: 'Packages', numbered: false, items: [item('Portrait hour', 'One location, twenty edited photos.'), item('Half day', 'Two locations, sixty edited photos.'), item('Events', 'Priced by the hour. Ask for a quote.', '', link('Ask', '/custom#form'))] }, { columns: '3', ratio: 'landscape', rhythm: 'even', align: 'left', tone: 'lined', spacing: 'L' }),
    ],
  },
  {
    key: 'mend',
    label: 'Repairs and alterations',
    category: 'services',
    sample: 'Mend',
    description: 'Practical and friendly: how it works in steps, what we fix, a request form.',
    look: look('sage', 'classic', 'soft'),
    build: (name) => [
      sec('mend-hero', 'hero', { eyebrow: 'Repairs and alterations', title: name, text: 'Hems, zips, buttons and the jacket you cannot give up on.', primary: link('Start a repair', '/custom#form'), secondary: link('How it works', '#mend-steps-title'), image: ph('sewing-threads'), imageAlt: 'Rows of thread spools' }, { photo: 'beside', imageSide: 'left', height: 'L', align: 'left', tone: 'plain', spacing: 'M' }),
      sec('mend-steps', 'features', { title: 'How it works', numbered: true, items: [item('Tell us what is wrong', 'A photo and a sentence is enough.', 'sewing-scissors'), item('Get a price', 'Fixed before we start, no surprises.', 'sewing-buttons'), item('Wear it again', 'Most repairs are back within a week.', 'sewing-machine')] }, { columns: '3', ratio: 'landscape', rhythm: 'stepped', align: 'left', tone: 'soft', spacing: 'L' }),
      sec('mend-fix', 'imageText', { title: 'If it can be fixed, we fix it', lede: '', body: 'Clothes, bags, shoes and small things around the house. Not sure about yours? Ask us.', link: link(), image: ph('repair-bench'), imageAlt: 'A repair bench with tools' }, { imageSide: 'right', ratio: 'landscape', valign: 'center', tone: 'plain', spacing: 'L' }),
      sec('mend-faq', 'faq', { title: 'Questions', items: [qa('How long does it take?', 'It depends on the repair. We tell you before we start.'), qa('What if it cannot be fixed?', 'We tell you so, plainly.'), qa('Can I post it to you?', 'Send us a message first and we will tell you how.')] }, { width: 'narrow', tone: 'plain', spacing: 'M' }),
      sec('mend-form', 'contact', { title: 'Start a repair', text: 'Tell us what is broken. We write back with a price.' }, { width: 'narrow', tone: 'soft', spacing: 'L' }),
    ],
  },

  {
    key: 'hoops',
    label: 'Basketball coaching',
    category: 'services',
    sample: 'Eastside Hoops',
    description: 'An open community court in halftone. Click the hoop, ball or sneakers to explore coaching.',
    look: { ...look('noir', 'poster', 'square', '#FF6A13'), buttonStyle: 'offset' },
    build: (name) => [
      cinematicScene('hoops', 'hoops-scene', name, 'One-on-one basketball coaching on your court or ours. Tighten your handles, finish through contact and make your first step count.', [
        ['Book a session', '#book', '86 74.5 10 16 51 52'],
        ['What we work on', '#hoops-skills', '81.5 5 13.5 23.5 47 66'],
        ['How a session goes', '#hoops-session', '59.2 35 17.1 18.7 92 20'],
        ['Sessions and prices', '#prices', '72 59 12 19 51 49'],
        ['Before you book', '#faq', '52.5 56 18 19.5 48 58'],
      ]),
      sec('hoops-skills', 'features', { title: 'What we work on', numbered: false, items: [item('Handles', 'Tight dribble moves you can pull off at game speed.', 'hoops-dribble'), item('Finishing', 'Layups and floaters through contact, with either hand.', 'hoops-reach'), item('Shooting', 'Form, balance and a release that repeats.', 'hoops-sunset'), item('Footwork', 'Pivots, spacing and the first step that gets you open.', 'hoops-line')] }, { columns: '4', ratio: 'portrait', rhythm: 'stepped', align: 'left', tone: 'plain', spacing: 'L' }, 'hoops-skills'),
      sec('hoops-photo', 'photo', { image: ph('hoops-gym'), imageAlt: 'An empty gym with one player shooting alone', caption: 'Early sessions, empty gym.' }, { width: 'full', ratio: 'cinema', tone: 'plain', spacing: 'none' }),
      sec('hoops-session', 'features', { title: 'How a session goes', numbered: true, items: [item('Warm up', 'Ten minutes of ball-handling and footwork to get loose.'), item('Drill', 'One skill, broken down, then sped up until it holds.'), item('Live reps', 'Game situations against me, so it works when someone is guarding you.'), item('Homework', 'A short routine to run on your own before next time.')] }, { columns: '4', ratio: 'landscape', rhythm: 'even', align: 'left', tone: 'lined', spacing: 'L' }, 'hoops-session'),
      sec('hoops-prices', 'priceList', { title: 'Sessions', intro: 'Sixty minutes, one player. Bring water and your own ball.', items: [{ heading: 'Private', name: 'Single session', text: 'One hour, one player, one coach.', price: '$60' }, { heading: '', name: 'Five sessions', text: 'Use them within ten weeks.', price: '$275' }, { heading: 'Small group', name: 'Two or three players', text: 'Friends or teammates, per player.', price: '$40' }], note: 'Questions about a session? Send a message.' }, { columns: '2', width: 'wide', align: 'left', tone: 'soft', spacing: 'L' }, 'prices'),
      sec('hoops-quote', 'quote', { text: 'Cut in ninth grade. Starting by senior year.', cite: 'A former player', primary: link(), secondary: link() }, { textSize: 'M', align: 'center', tone: 'plain', spacing: 'L' }),
      sec('hoops-faq', 'faq', { title: 'Before you book', items: [qa('What age and level?', 'Tell us yours and we will say if we are a good match.'), qa('Where do we train?', 'Ask when you book and we will tell you where.'), qa('What should I bring?', 'Water, and shoes you can run in.')] }, { width: 'narrow', tone: 'soft', spacing: 'M' }, 'faq'),
      sec('hoops-form', 'contact', { title: 'Book a session', text: 'Tell us the player’s age, their level and when they can train.' }, { width: 'narrow', tone: 'plain', spacing: 'L' }, 'book'),
    ],
  },
  {
    key: 'tutor',
    label: 'Tutoring',
    category: 'services',
    sample: 'Brightpath Tutoring',
    description: 'A tutor’s desk drawn in colored pencil. Click the chalkboard, notebook or calendar to explore lessons.',
    look: look('cobalt', 'editorial', 'soft'),
    build: (name) => [
      cinematicScene('tutor', 'tutor-scene', name, 'One-on-one tutoring in maths, reading and writing, at the pace that makes it click.', [
        ['Book a first session', '#book', '71.5 15 13.5 22'],
        ['What we cover', '#tutor-subjects', '45.5 15 21.5 29.5'],
        ['How it works', '#tutor-steps', '42 66.5 37 25.5 55 49'],
        ['How I teach', '#approach', '38 50.5 11 16'],
        ['Sessions and prices', '#prices', '68.5 39.5 15.5 23 33 56'],
        ['Questions', '#faq', '79.5 59 20 24.5'],
      ]),
      sec('tutor-subjects', 'features', { title: 'What we cover', numbered: false, items: [item('Maths', 'From fractions to calculus, worked through on the whiteboard.', 'tutor-whiteboard'), item('Reading and writing', 'Understanding what you read and saying what you mean.', 'tutor-writing'), item('Test prep', 'Practice papers, timing and the habits that calm nerves.', 'tutor-book')] }, { columns: '3', ratio: 'landscape', rhythm: 'even', align: 'left', tone: 'plain', spacing: 'L' }, 'tutor-subjects'),
      sec('tutor-steps', 'features', { title: 'How it works', numbered: true, items: [item('A free intro call', 'Tell me where your student is stuck and what the next test looks like.'), item('A plan for them', 'A few clear goals, so you can see progress week to week.'), item('Regular sessions', 'Weekly, one-on-one, in person or online, with notes sent after.')] }, { columns: '3', ratio: 'landscape', rhythm: 'even', align: 'left', tone: 'lined', spacing: 'L' }, 'tutor-steps'),
      sec('tutor-style', 'imageText', { title: 'Patient, never pushy', lede: 'Most students are not behind. They missed one step.', body: 'We find that step, explain it a second way, and practise until it feels easy.', link: link('Ask a question', '/custom#form'), image: ph('tutor-child'), imageAlt: 'A child working at a table beside a tutor' }, { imageSide: 'left', ratio: 'landscape', valign: 'center', tone: 'soft', spacing: 'L' }, 'approach'),
      sec('tutor-prices', 'priceList', { title: 'Sessions and prices', intro: 'One student per session, so every minute is theirs.', items: [{ heading: 'Weekly', name: 'One hour', text: 'A single one-on-one session.', price: '$55' }, { heading: '', name: 'Block of four', text: 'Four hours, used within eight weeks.', price: '$200' }, { heading: 'Exams', name: 'Exam crash course', text: 'Three focused sessions before the test.', price: '$150' }], note: 'Not sure what you need? Send a message and we will work it out together.' }, { columns: '2', width: 'wide', align: 'left', tone: 'plain', spacing: 'L' }, 'prices'),
      sec('tutor-quote', 'quote', { text: 'She finally says maths makes sense. Her grade went up two letters.', cite: 'A parent', primary: link(), secondary: link() }, { textSize: 'M', align: 'center', tone: 'soft', spacing: 'L' }),
      sec('tutor-faq', 'faq', { title: 'Questions', items: [qa('What ages and subjects?', 'Tell us the grade and the subject, and we will say if we can help.'), qa('In person or online?', 'Tell us which suits you when you write.'), qa('What if we need to cancel?', 'Send us a message as soon as you know, and we will find another time.')] }, { width: 'narrow', tone: 'plain', spacing: 'M' }, 'faq'),
      sec('tutor-form', 'contact', { title: 'Book a first session', text: 'Tell me the student’s grade, the subject and what feels hardest.' }, { width: 'narrow', tone: 'soft', spacing: 'L' }, 'book'),
    ],
  },

  {
    // An app, a website or a class tool: one opening that shows it at work, then what it does and what it costs.
    // Its colours are set exactly, by day and by night, so the page matches the calculator in the picture.
    key: 'calculator',
    label: 'App or online tool',
    category: 'services',
    sample: 'Plotwell',
    description: 'A graphing calculator drawn in square pixels. Press its keys to see what the app does, how it works and what it costs.',
    look: {
      ...look('custom', 'modern', 'square'),
      colors: { light: { bg: '#FFFFFF', text: '#171717', accent: '#4E6E8E' }, dark: { bg: '#171717', text: '#D9D9D9', accent: '#7A9BBF' } },
    },
    build: (name) => [
      cinematicScene('calculator', 'calc-scene', name, 'Type in your numbers and see the graph right away. Works in any browser.', [
        ['Get started', '#calc-start', '38.5 15.5 30 52'],
        ['What it does', '#calc-does', '73.2 4.4 25 28.4'],
        ['How it works', '#calc-steps', '81.8 35.5 16.4 12.9'],
        ['Plans and prices', '#calc-prices', '73.2 51 25 44.2 33 32'],
        ['Questions', '#calc-faq', '38.5 73.4 30 10 24 58'],
      ]),
      sec('calc-does', 'features', { title: 'What it does', numbered: false, items: [item('Draws as you type', 'Every graph changes the moment a number does.'), item('Shows its work', 'Each answer comes with the steps behind it.'), item('Goes where you go', 'The same page on a laptop, a tablet or a phone.')] }, { columns: '3', ratio: 'landscape', rhythm: 'even', align: 'left', tone: 'lined', spacing: 'L' }, 'calc-does'),
      sec('calc-steps', 'features', { title: 'How it works', numbered: true, items: [item('Add your numbers', 'Type them, paste them or open a file.'), item('Pick a graph', 'Choose the one that shows your numbers best.'), item('Share the result', 'Save a picture or send a link.')] }, { columns: '3', ratio: 'landscape', rhythm: 'even', align: 'left', tone: 'soft', spacing: 'L' }, 'calc-steps'),
      sec('calc-prices', 'priceList', { title: 'Plans and prices', intro: 'Start free and pay when you need more.', items: [{ heading: 'For one person', name: 'Free', text: 'The basics, for as long as you like.', price: '$0' }, { heading: '', name: 'Full version', text: 'Every tool, for one person.', price: '$4 a month' }, { heading: 'For a group', name: 'Class or team', text: 'One bill, and one place to add people.', price: '$60 a year' }], note: 'Questions about a plan? Send a message.' }, { columns: '2', width: 'wide', align: 'left', tone: 'plain', spacing: 'L' }, 'calc-prices'),
      sec('calc-quote', 'quote', { text: 'I finally see what my numbers are doing.', cite: 'A student', primary: link(), secondary: link() }, { textSize: 'M', align: 'center', tone: 'soft', spacing: 'L' }),
      sec('calc-faq', 'faq', { title: 'Questions', items: [qa('Do I need to install anything?', 'No. It works in your web browser.'), qa('What happens to my data?', 'Ask us and we will tell you what is saved and how to delete it.'), qa('Can a school or company buy it?', 'Yes. Send us a message about a plan for your group.')] }, { width: 'narrow', tone: 'plain', spacing: 'M' }, 'calc-faq'),
      sec('calc-form', 'contact', { title: 'Get started', text: 'Tell us what you want to use it for and we will write back.' }, { width: 'narrow', tone: 'soft', spacing: 'L' }, 'calc-start'),
    ],
  },

  // ── Events and coming soon ────────────────────────────────────────────────────────────────
  {
    key: 'nightmarket',
    label: 'Night market',
    category: 'events',
    sample: 'After Hours Market',
    description: 'Electric: a full-screen photo, the dates, who is selling, how to get a stall.',
    look: look('noir', 'poster', 'pill'),
    build: (name) => [
      sec('market-hero', 'hero', { eyebrow: 'Every second Friday', title: name, text: 'Food, makers and music under the lights. Free to get in.', primary: link('See the dates', '#market-dates-title'), secondary: link('Get a stall', '/custom#form'), image: ph('market-street'), imageAlt: 'A street market glowing at night' }, { photo: 'behind', imageSide: 'right', height: 'screen', align: 'left', tone: 'plain', spacing: 'none' }),
      sec('market-dates', 'features', { title: 'Next dates', numbered: false, items: [item('June 14', 'Summer opener, 5 till 11.'), item('June 28', 'Makers night, with live music.'), item('July 12', 'Street food special.')] }, { columns: '3', ratio: 'landscape', rhythm: 'even', align: 'left', tone: 'lined', spacing: 'L' }),
      sec('market-gallery', 'gallery', { title: 'Last time', photos: [shot('market-stalls'), shot('market-truck'), shot('market-glow'), shot('market-square')] }, { columns: '4', ratio: 'portrait', width: 'full', tone: 'plain', spacing: 'M' }),
      sec('market-cta', 'cta', { title: 'Want a stall?', text: 'Food, crafts and vintage welcome. Pitches go fast.', primary: link('Apply for a stall', '/custom#form'), secondary: link() }, { align: 'center', tone: 'soft', spacing: 'L' }),
    ],
  },
  {
    key: 'workshop',
    label: 'Workshop or class',
    category: 'events',
    sample: 'Open Studio',
    description: 'Bright and hands-on: what you will make, the schedule in steps, questions, sign-up.',
    look: look('cobalt', 'modern', 'pill'),
    build: (name) => [
      sec('class-hero', 'hero', { eyebrow: 'Painting classes for beginners', title: name, text: 'Two hours, all materials included, and a painting to take home.', primary: link('Book a seat', '/custom#form'), secondary: link('What to expect', '#class-steps-title'), image: ph('paint-yellow'), imageAlt: 'Paint brushes on a yellow background' }, { photo: 'beside', imageSide: 'right', height: 'L', align: 'left', tone: 'plain', spacing: 'M' }),
      sec('class-steps', 'features', { title: 'What to expect', numbered: true, items: [item('Arrive and settle in', 'Coffee, aprons and a quick hello.', 'paint-cup'), item('Learn one technique', 'Shown step by step, at an easy pace.', 'paint-palette'), item('Paint your own', 'Take it home dry the same evening.', 'paint-blocks')] }, { columns: '3', ratio: 'square', rhythm: 'even', align: 'left', tone: 'soft', spacing: 'L' }),
      sec('class-photo', 'photo', { image: ph('paint-jars'), imageAlt: 'A studio table full of brushes and paint', caption: 'The studio table, ready for Thursday.' }, { width: 'wide', ratio: 'cinema', tone: 'plain', spacing: 'M' }),
      sec('class-faq', 'faq', { title: 'Questions', items: [qa('Do I need experience?', 'None at all.'), qa('What should I wear?', 'Something comfortable that can get a little messy.'), qa('Can I book for a group?', 'Send us a message with how many people and a few days that suit you.')] }, { width: 'narrow', tone: 'plain', spacing: 'M' }),
      sec('class-form', 'contact', { title: 'Book a seat', text: 'Tell us which date and how many people.' }, { width: 'narrow', tone: 'soft', spacing: 'L' }),
    ],
  },
  {
    key: 'launch',
    label: 'Launch and waitlist',
    category: 'events',
    sample: 'Northlight',
    description: 'One clean screen: a wordmark, what is coming, and a form to hear first.',
    look: look('cobalt', 'bold', 'pill'),
    build: (name) => [
      sec('launch-mark', 'text', { title: name, body: 'Something new is on its way. Leave your email and you will be the first to know when the doors open.', link: link() }, { width: 'wide', align: 'left', textSize: 'XL', tone: 'plain', spacing: 'L' }),
      sec('launch-photo', 'photo', { image: ph('desk-minimal'), imageAlt: 'A clean desk with a small plant', caption: '' }, { width: 'wide', ratio: 'cinema', tone: 'plain', spacing: 'S' }),
      sec('launch-form', 'contact', { title: 'Hear about it first', text: 'One email when we open. Nothing else.' }, { width: 'narrow', tone: 'soft', spacing: 'L' }),
    ],
  },
  {
    key: 'gignight',
    label: 'Music night',
    category: 'events',
    sample: 'Low Tide Sessions',
    description: 'Neon and night: a stage photo behind poster type, the line-up, tickets.',
    look: look('midnight', 'poster', 'square'),
    build: (name) => [
      sec('gig-hero', 'hero', { eyebrow: 'Live music, last Saturday monthly', title: name, text: 'Three bands, one small room, doors at eight.', primary: link('Get tickets', '/custom#form'), secondary: link('Line-up', '#gig-lineup-title'), image: ph('gig-stage'), imageAlt: 'A crowd in front of a lit stage' }, { photo: 'behind', imageSide: 'right', height: 'screen', align: 'center', tone: 'plain', spacing: 'none' }),
      sec('gig-lineup', 'features', { title: 'The line-up', numbered: false, items: [item('Headliner', 'The one everybody is coming to see.', 'gig-lights'), item('Support', 'A band worth arriving early for.', 'gig-guitar'), item('Opener', 'Someone new from the local scene.', 'gig-pedals')] }, { columns: '3', ratio: 'square', rhythm: 'even', align: 'center', tone: 'plain', spacing: 'L' }),
      sec('gig-quote', 'quote', { text: 'Sweaty, loud and exactly right.', cite: 'Last month’s crowd', primary: link(), secondary: link() }, { textSize: 'XL', align: 'center', tone: 'soft', spacing: 'L' }),
      sec('gig-photo', 'photo', { image: ph('gig-confetti'), imageAlt: 'Confetti over a dancing crowd', caption: '' }, { width: 'full', ratio: 'cinema', tone: 'plain', spacing: 'none' }),
      sec('gig-cta', 'cta', { title: 'Tickets go fast', text: 'Capacity is 150. No tickets on the door once we sell out.', primary: link('Get tickets', '/custom#form'), secondary: link() }, { align: 'center', tone: 'plain', spacing: 'L' }),
    ],
  },
  {
    // A school booster club (ag, FFA, 4-H, band, a team): what the money pays for, the year's
    // fundraisers, the fair auction, ways to give, and an open invitation to the next meeting.
    // Gifts go through whatever the club already uses (a donation page, a sponsor form): the buttons link out.
    key: 'boosters',
    label: 'Booster club',
    category: 'events',
    sample: 'Cedar Valley Ag Boosters',
    description: 'Proud and plain-spoken: what your support pays for, the year’s fundraisers, ways to give, the next meeting.',
    look: look('ink', 'bold', 'soft', '#E8B931'),
    build: (name) => [
      sec('boost-hero', 'hero', { eyebrow: 'Supporting the ag program', title: name, text: 'Parents, alumni and neighbors raising money so students can raise animals, show at the fair and learn to lead.', primary: link('Give', '#boost-give-title'), secondary: link('This year’s events', '#boost-dates-title'), image: ph('ag-sheep-barn'), imageAlt: 'Sheep looking out from a barn' }, { photo: 'behind', imageSide: 'right', height: 'L', align: 'left', tone: 'plain', spacing: 'M' }),
      sec('boost-pays', 'features', { title: 'What your support pays for', numbered: false, items: [item('Fair projects', 'Feed, pens and entry fees for animals raised by students.', 'ag-calf'), item('Contests and conferences', 'Travel and entry for judging teams and leadership events.', 'ag-ewe'), item('Scholarships', 'Help for seniors going on to college or a trade.', 'ag-wheat'), item('The school farm', 'Seed, tools and repairs for the land students work.', 'ag-fields')] }, { columns: '4', ratio: 'portrait', rhythm: 'even', align: 'left', tone: 'plain', spacing: 'L' }),
      sec('boost-dates', 'features', { title: 'This year', numbered: false, items: [item('Fall fruit and nut sale', 'Look out for it in the fall.'), item('Back to School Night', 'Come and say hello.'), item('Fair and auction', 'Meet the students and see a year of work.'), item('Awards banquet', 'An evening to celebrate the year.')] }, { columns: '4', ratio: 'landscape', rhythm: 'even', align: 'left', tone: 'lined', spacing: 'L' }),
      sec('boost-fair', 'imageText', { title: 'At the fair', lede: 'A year of early mornings, sold in a few minutes.', body: 'Students raise their animals all year for the junior livestock auction. Want to bid, or add to a student’s sale? Send us a message and we will tell you how.', link: link('Ask about buying', '/custom#form'), image: ph('ag-fair-night'), imageAlt: 'A fair ride lit up at night' }, { imageSide: 'right', ratio: 'landscape', valign: 'center', tone: 'soft', spacing: 'L' }),
      sec('boost-give', 'priceList', { title: 'Ways to give', intro: 'Every gift stays with the program. Pick a level, or give any amount.', items: [{ heading: 'Members', name: 'Friend', text: 'A thank-you in the newsletter.', price: '$25' }, { heading: '', name: 'Family', text: 'A booster membership for your household.', price: '$50' }, { heading: 'Sponsors', name: 'Barn sponsor', text: 'Your business on the banner at the fair.', price: '$250' }, { heading: '', name: 'Gold sponsor', text: 'The banner, the banquet program and this page.', price: '$500' }], note: 'Questions about giving? Send us a message.' }, { columns: '2', width: 'wide', align: 'left', tone: 'plain', spacing: 'L' }),
      sec('boost-buttons', 'buttons', { items: [{ link: link('Give online', '/custom#form'), style: 'solid' }, { link: link('Become a sponsor', '/custom#form'), style: 'outline' }], place: 'center' }, { width: 'wide', tone: 'plain', spacing: 'S' }),
      sec('boost-quote', 'quote', { text: 'The boosters bought my first feed. Four years later I sold my steer at the fair.', cite: 'A former member', primary: link(), secondary: link() }, { textSize: 'M', align: 'center', tone: 'soft', spacing: 'L' }),
      sec('boost-gallery', 'gallery', { title: 'Around the program', photos: [shot('ag-pigs'), shot('ag-lambs'), shot('ag-pumpkins'), shot('ag-ferris')] }, { columns: '4', ratio: 'square', width: 'wide', tone: 'plain', spacing: 'M' }),
      sec('boost-cta', 'cta', { title: 'Come to a meeting', text: 'Boosters meet once a month. Parents, alumni and neighbors are all welcome.', primary: link('Get in touch', '/custom#form'), secondary: link() }, { align: 'center', tone: 'soft', spacing: 'L' }),
    ],
  },
];

export function designedDoc(t: DesignedTemplate, name: string): PageDoc {
  // The category is also the kind of business for the privacy policy (lib/privacy-kinds.ts).
  return { version: DOC_VERSION, sections: t.build(name), look: { ...t.look }, policy: t.category };
}
