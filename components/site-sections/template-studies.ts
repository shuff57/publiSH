import { CINEMATIC_ART, pictureScene, type CinematicArt, type SceneSpot } from './cinematic-scenes';
import { BOARD_STUDY_PRINTS, boardDefaults, type BoardMaterial } from './board-compositions';
import type { LinkValue, PageDoc } from '@/lib/builder/types';

type Study = { medium: string; image: string } & (
  | { kind: 'template' }
  | { kind: 'scene'; picture: { image: string; alt: string }; line: string; spots: SceneSpot[] }
  | { kind: 'board'; material: BoardMaterial; artwork: string }
);

const illustrated = (key: string, medium: string, alt: string, line: string, spots: SceneSpot[]): Study => ({
  kind: 'scene', medium, image: `/templates/studies/${key}.webp`,
  picture: { image: `/templates/studies/${key}.svg`, alt }, line, spots,
});
const board = (key: string, material: BoardMaterial, medium: string): Study => ({ kind: 'board', material, medium, image: `/templates/studies/${key}.webp`, artwork: `/templates/studies/${key}.svg` });
const template = (medium: string, image: string): Study => ({ kind: 'template', medium, image });
const sceneThumbnail = (art: CinematicArt) => CINEMATIC_ART[art].image.replace(/\.svg$/, '.webp');

const scene = (art: CinematicArt, medium: string, line: string, spots: SceneSpot[]): Study => ({
  kind: 'scene', picture: CINEMATIC_ART[art], medium, line, spots, image: sceneThumbnail(art),
});

/** Each gallery template has one art direction. The boards are interactive studies. */
export const TEMPLATE_STUDIES: Readonly<Partial<Record<string, Study>>> = {
  workbench: template('3D-printed miniature', sceneThumbnail('workbench')),
  hoops: template('Halftone basketball court', '/templates/cards/hoops.webp'),
  calculator: template('Graphing-calculator pixels', sceneThumbnail('calculator')),
  tutor: template('Colored pencil on indigo paper', sceneThumbnail('tutor')),
  kiln: scene('ceramics', 'Cinematic matte painting', 'Small-batch ceramics, thrown by hand and fired in a wood kiln.', [
    ['See new pieces', '#kiln-new', '43 60 12 18 48 54'],
    ['Visit the studio', '#kiln-studio', '89 47 9 19 47 59'],
    ['Order a piece', '#menu', '60 43 23 37 54 53'],
  ]),
  pantry: illustrated('pantry', 'Woodcut relief print', 'Honey jars, fruit and a bee in gold and rust woodcut ink.', 'Wildflower honey and small-batch preserves from our own harvest.', [
    ['Shop the pantry', '#menu', '60 29 24 53'],
    ['Our hives', '/maker', '76 4 15 20'],
    ['In the jars', '#pantry-jars', '43 64 17 29'],
  ]),
  greenhouse: illustrated('greenhouse', 'Botanical watercolor', 'A greenhouse of potted plants and fern fronds in green watercolor.', 'Houseplants for the rooms you actually live in.', [
    ['Shop plants', '#menu', '79 61 19 36'],
    ['Plant care', '#green-care', '58 31 21 38'],
    ['Browse the greenhouse', '#green-wall', '78 4 19 26'],
  ]),
  spoke: illustrated('spoke', 'Risograph print', 'A bicycle and workshop tools in blue and orange risograph ink.', 'Tune-ups, wheel builds and custom bicycles.', [
    ['Shop parts', '#menu', '54 3 33 17'],
    ['Book a service', '#spoke-cta', '79 39 19 45'],
    ['Workshop services', '#spoke-services', '40 23 32 34'],
  ]),
  grain: illustrated('grain', 'Woodburning', 'A workbench, plane and wooden bowl burned into a walnut panel.', 'Seasonal pieces in wood, made in small batches.', [
    ['See the menu', '#menu', '59 39 39 41'],
    ['Meet the maker', '#grain-maker', '50 11 30 27'],
    ['Commissions and repairs', '#grain-uses', '42 62 16 30'],
  ]),
  candles: scene('candles', 'Impasto oil on canvas', 'Soy candles poured by hand, one small batch at a time.', [
    ['Shop the scents', '#products', '50 38 26 51 59 56'],
    ['Pour your own', '#candle-class', '77 12 22 44 55 58'],
    ['Custom gifts', '#candle-cta', '76 59 23 38 53 63'],
  ]),
  bakery: scene('bakery', 'Papier-mâché miniature', 'Sourdough, buns and pastries from a wood-fired oven.', [
    ['See today’s bakes', '#bake-today', '45 54 34 23 62 49'],
    ['Our wood-fired oven', '#bake-oven', '59 29 20 24 54 71'],
    ['Opening hours', '#bake-hours', '79 9 16 54 41 62'],
  ]),
  roastery: illustrated('roastery', 'Charcoal and red chalk', 'A coffee roaster and cooling tray drawn with charcoal and red chalk.', 'Seasonal coffees, roasted in small batches.', [
    ['Shop coffee', '#menu', '41 69 55 28'],
    ['How we roast', '#roast-steps', '62 15 30 51'],
  ]),
  streetfood: illustrated('streetfood', '16-bit pixel art', 'A glowing food truck and lanterns on a pixel-art street at night.', 'Street food from the window, fresh off the grill.', [
    ['Find the truck', '#truck-where', '85 34 14 40'],
    ['What’s cooking', '#truck-food', '57 29 26 32'],
    ['Book the truck', '#truck-cta', '51 64 32 23'],
  ]),
  winebar: illustrated('winebar', 'Leaded stained glass', 'Bottles, a glass and curling vines in colored leaded glass.', 'A changing list of wines and small plates.', [
    ['Book a table', '/custom#form', '66 40 13 47'],
    ['Tonight’s list', '#wine-list', '80 10 17 62'],
    ['Private evenings', '#wine-private', '49 11 18 26'],
  ]),
  beerhall: illustrated('beerhall', 'Terracotta mosaic', 'A beer garden under a tree, pieced together from glazed tile.', 'Beer, food and long tables under the linden trees.', [
    ['See the menu', '#menu', '57 55 16 25'],
    ['What’s on tap', '#hall-tap', '45 51 12 29'],
    ['Plan a party', '#hall-cta', '75 31 24 40'],
  ]),
  florist: illustrated('florist', 'Embroidery and appliqué', 'A stitched bouquet made from thread, knots and layered fabric.', 'Seasonal flowers for weddings, weekly deliveries and gifts.', [
    ['Order flowers', '#flor-form', '58 38 23 40'],
    ['What we arrange', '#flor-services', '65 5 21 32'],
    ['See the bouquets', '#flor-wall', '84 44 15 41'],
  ]),
  barber: illustrated('barber', 'Black-and-white film', 'A barber’s chair and mirror cut by dramatic monochrome window light.', 'Cuts, trims and shaves by appointment.', [
    ['Book a chair', '/custom#form', '57 41 38 53'],
    ['Cuts and prices', '#barb-cuts', '58 9 34 31'],
  ]),
  photographer: illustrated('photographer', 'Instant-photo assemblage', 'Overlapping instant photographs and a strip of film on a tabletop.', 'Portraits of people, places and the moments between.', [
    ['Book a shoot', '/custom#form', '55 29 32 52'],
    ['See the work', '#photo-work', '41 8 26 18'],
    ['Packages', '#photo-packages', '80 80 18 16'],
  ]),
  mend: scene('alterations', 'Indigo ink engraving', 'Hems, zips, buttons and the jacket you want to keep wearing.', [
    ['Start a repair', '#mend-form', '83 17 16 69 57 39'],
    ['What we repair', '#mend-fix', '55 35 28 37 57 42'],
    ['How it works', '#mend-steps', '39 72 39 16 62 42'],
  ]),
  nightmarket: illustrated('nightmarket', 'Shadow-puppet theatre', 'Silhouettes of a night market below layered paper lanterns.', 'Food, makers and music under the lights.', [
    ['See the dates', '#market-dates', '45 20 36 25'],
    ['Get a stall', '#market-cta', '70 48 29 39'],
    ['See the last market', '#market-gallery', '38 49 30 32'],
  ]),
  workshop: board('workshop', 'chalkboard', 'Chalkboard'),
  launch: illustrated('launch', 'Op-art screen print', 'An orbital sunrise made from offset arcs and screen-printed dots.', 'Get the first update when we’re ready.', [
    ['Join the waitlist', '#launch-form', '43 25 44 45'],
  ]),
  gignight: illustrated('gignight', 'Photocopy and stencil', 'A microphone and amplifier in a rough photocopy-and-stencil collage.', 'A night of live music, from the first set to the last.', [
    ['Get tickets', '#gig-cta', '51 53 26 37'],
    ['See the line-up', '#gig-lineup', '78 20 17 53'],
    ['Last month’s show', '#gig-photo', '57 9 17 24'],
  ]),
  boosters: illustrated('boosters', 'Sewn felt diorama', 'A barn, tractor and sheep pen made from layered and embroidered felt.', 'Supporting students in agriculture, in the classroom and at the fair.', [
    ['Give', '#boost-give', '81 25 18 29'],
    ['What we support', '#boost-pays', '52 13 28 33'],
    ['At the fair', '#boost-fair', '46 51 36 40'],
  ]),
  shop: illustrated('shop', 'Hand-molded clay', 'A shop counter with miniature goods made from modeling clay.', 'Small-batch goods and gifts for every day.', [
    ['Shop the collection', '#menu', '48 15 43 40'],
    ['Our story', '/maker', '58 55 18 26'],
    ['Ask about an order', '#shop-cta', '78 61 19 26'],
  ]),
  studio: board('studio', 'whiteboard', 'Whiteboard'),
  portfolio: board('portfolio', 'corkboard', 'Corkboard'),
  local: illustrated('local', 'Soft pastel', 'A corner bakehouse at dusk drawn in blue and peach chalk pastel.', 'Fresh bakes, opening hours and a place to sit.', [
    ['Plan a visit', '#local-visit', '51 33 16 49'],
    ['See the bakehouse', '#local-place', '67 24 27 50'],
    ['Ask a question', '/custom#form', '74 77 20 17'],
  ]),
  soon: illustrated('soon', 'Sumi-e ink wash', 'Misty hills, a pine and a small dawn sun painted in ink.', 'Something new is taking shape here.', [
    ['Write to us', '/custom#form', '61 17 15 23'],
  ]),
};

function isLink(value: unknown): value is LinkValue {
  return !!value && typeof value === 'object' && 'label' in value && 'href' in value && typeof value.label === 'string' && typeof value.href === 'string';
}

/** Apply the study's opening while retaining the template's products, forms and other sections. */
export function studyDoc(doc: PageDoc, title: string, study: Study): PageDoc {
  if (study.kind === 'template') return doc;
  const [opening, ...rest] = doc.sections;
  const id = opening?.id ?? 'art-study-hero';
  if (study.kind === 'board') {
    const content = boardDefaults(study.material);
    content.image = study.artwork;
    if (Array.isArray(content.pieces)) {
      content.pieces = content.pieces.map((piece) => {
        const svg = typeof piece.image === 'string' ? BOARD_STUDY_PRINTS.get(piece.image) : undefined;
        return svg ? { ...piece, image: svg } : piece;
      });
    }
    if (isLink(opening?.content.primary)) content.action = opening.content.primary;
    return {
      ...doc,
      sections: [{
        id,
        anchor: opening?.anchor,
        type: 'movableBoard',
        content,
        layout: { width: 'full', tone: 'plain', spacing: 'none' },
      }, ...rest],
    };
  }
  const targets = new Set(study.spots.map(([, href]) => href).filter((href) => href.startsWith('#')));
  const sections = rest.map((sec) => targets.has(`#${sec.id}`) ? { ...sec, anchor: sec.anchor ?? sec.id } : sec);
  const openingScene = pictureScene(study.picture, id, title, study.line, study.spots);
  return { ...doc, sections: [{ ...openingScene, anchor: opening?.anchor }, ...sections] };
}
