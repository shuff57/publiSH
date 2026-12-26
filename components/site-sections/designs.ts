// Ready-made designs for the common kinds of section, picked by their picture in "Add a part". Each is only a
// section type with layout presets (lib/builder/layout.ts) and starting words and photos, so afterwards it is an
// ordinary section. The words are plainly placeholders; the photos are the templates' own CC0 ones
// (public/templates/CREDITS.md). Pure data.
import type { Content, LinkValue, SectionStarter } from '@/lib/builder/types';

const photo = (name: string) => `/templates/photos/${name}.webp`;
const link = (label = '', href = ''): LinkValue => ({ label, href });
const message = () => link('Send us a message', '/custom#form');
/** What each photo shows. Picking another photo replaces the description with that one's (Fields.tsx newPhoto). */
const SHOWS: Record<string, string> = {
  'flower-shop': 'Buckets of flowers outside a flower shop',
  'coffee-counter': 'A cup of coffee on a wooden counter by a window',
  'market-stalls': 'Colorful market stalls in the evening',
  'wood-hands': 'Hands smoothing a piece of wood with a plane',
  'plants-window': 'Plants and a black lamp in front of a window',
  'paint-jars': 'Jars of paint brushes on a workbench',
  'market-square': 'A town square lit up at night',
  'wine-lights': 'Warm lights reflected behind a bar',
  'flowers-posy': 'A posy of pink and cream flowers',
  'ceramics-cups': 'White cups and bowls on shelves',
  'ceramics-hands': 'Hands shaping a clay vase',
  'ceramics-wall': 'Pottery and a string of flags on two shelves',
  'bread-loaves': 'Bread loaves and a paper bag seen from above',
  'bread-flour': 'Flour falling onto a tall round loaf',
  'candle-jar': 'A lit candle in a jar with its lid beside it',
  'candle-tin': 'An unlit candle in a jar seen from above',
  'candle-glow': 'A glowing candle beside a closed jar',
  'candle-window': 'A lit candle on a wooden table by a window',
};

const banner = (name: string): (() => Content) => () => ({
  eyebrow: '', title: 'A new heading', text: 'One or two lines about it.', primary: link('See the menu', '/#menu'), secondary: link(), image: photo(name), imageAlt: SHOWS[name],
});
const beside = (name: string): (() => Content) => () => ({ title: 'A heading', lede: '', body: 'A few sentences about this.', link: link(), image: photo(name), imageAlt: SHOWS[name] });
const onePhoto = (name: string, caption = ''): (() => Content) => () => ({ image: photo(name), imageAlt: SHOWS[name], caption });
const photos = (names: string[]): (() => Content) => () => ({ title: '', photos: names.map((n) => ({ image: photo(n), alt: SHOWS[n], caption: '' })) });
const points = (numbered: boolean, images: string[] = []): (() => Content) => () => ({
  title: 'A heading',
  numbered,
  items: [1, 2, 3].map((n) => ({ title: `Point ${n}`, text: 'A line or two.', image: images[n - 1] ? photo(images[n - 1]) : '', link: link() })),
});
const reviews = (count: number): (() => Content) => () => ({
  title: 'What people say',
  items: Array.from({ length: count }, (_, i) => ({ text: 'A sentence or two a customer wrote about you.', name: `Customer ${i + 1}`, detail: '', stars: '5' })),
  link: link(),
});
const openingHours = (more: { note?: string; address?: string }, lines: [string, string][]): (() => Content) => () => ({
  title: 'Hours and location',
  hours: lines.map(([days, time]) => ({ days, time })),
  note: more.note ?? '',
  address: more.address ?? '',
  phone: '',
  pin: '',
});
const WEEK: [string, string][] = [['Monday – Friday', '11 AM to 9 PM'], ['Saturday – Sunday', '10 AM to 10 PM']];
const priceGroups = (): Content => ({
  title: 'Prices',
  intro: '',
  items: [
    { heading: 'First group', name: 'First item', text: 'A short line about it.', price: '$25' },
    { heading: '', name: 'Second item', text: 'A short line about it.', price: '$40' },
    { heading: 'Second group', name: 'Third item', text: 'A short line about it.', price: '$30' },
    { heading: '', name: 'Fourth item', text: 'A short line about it.', price: '$55' },
  ],
  note: '',
});

export interface Designs {
  /** The name of the kind's own plain start, shown as the first design. Left out: a new one shows nothing to
   *  picture (no photo yet), so only the ready-made designs are offered. */
  plain?: string;
  more: SectionStarter[];
}

export const DESIGNS: Record<string, Designs> = {
  hero: {
    plain: 'Words and button',
    more: [
      { id: 'photo-right', label: 'Photo on the right', description: 'A big heading with a photo beside it.', content: banner('flower-shop') },
      { id: 'photo-left', label: 'Photo on the left', description: 'A photo first, then the big heading.', layout: { imageSide: 'left' }, content: banner('coffee-counter') },
      { id: 'photo-behind', label: 'Big photo behind', description: 'The photo fills the width, with the words on top.', layout: { photo: 'behind', align: 'center' }, content: banner('market-stalls') },
    ],
  },
  text: {
    plain: 'Simple words',
    more: [
      { id: 'centred', label: 'Centered, shaded', description: 'Words in the middle, on a shaded band.', layout: { align: 'center', tone: 'soft', spacing: 'L' } },
      { id: 'big', label: 'Big words', description: 'Larger writing with more room.', layout: { textSize: 'L', width: 'wide', spacing: 'L' } },
    ],
  },
  imageText: {
    more: [
      { id: 'left', label: 'Photo on the left', description: 'A tall photo, then the words.', content: beside('wood-hands') },
      { id: 'right', label: 'Photo on the right', description: 'Words first, then a square photo.', layout: { imageSide: 'right', ratio: 'square' }, content: beside('plants-window') },
      { id: 'shaded', label: 'Wide photo, shaded', description: 'A wide photo beside the words, on a shaded band.', layout: { ratio: 'landscape', tone: 'soft', spacing: 'L' }, content: beside('paint-jars') },
    ],
  },
  photo: {
    more: [
      { id: 'wide', label: 'Wide photo', description: 'One photo across the page.', content: onePhoto('market-square') },
      { id: 'full', label: 'Edge to edge', description: 'One photo from side to side.', layout: { width: 'full', ratio: 'cinema', spacing: 'none' }, content: onePhoto('wine-lights') },
      { id: 'caption', label: 'Small, with a caption', description: 'A narrow photo with a line under it.', layout: { width: 'narrow' }, content: onePhoto('flowers-posy', 'A line about this photo.') },
    ],
  },
  gallery: {
    more: [
      { id: 'three', label: 'Three in a row', description: 'Three tall photos side by side.', content: photos(['ceramics-cups', 'ceramics-hands', 'ceramics-wall']) },
      { id: 'two', label: 'Two big ones', description: 'Two large photos.', layout: { columns: '2', ratio: 'landscape' }, content: photos(['bread-loaves', 'bread-flour']) },
      { id: 'squares', label: 'Four squares', description: 'Four small square photos in a row.', layout: { columns: '4', ratio: 'square' }, content: photos(['candle-jar', 'candle-tin', 'candle-glow', 'candle-window']) },
    ],
  },
  features: {
    plain: 'Three columns',
    more: [
      { id: 'steps', label: 'Numbered steps', description: 'Steps in order, one, two, three.', layout: { tone: 'soft' }, content: points(true) },
      { id: 'pictures', label: 'With photos', description: 'A photo on top of each column.', content: points(false, ['sewing-spools', 'sewing-machine', 'sewing-buttons']) },
    ],
  },
  reviews: {
    plain: 'Three shaded',
    more: [
      { id: 'one', label: 'One big review', description: 'A single review in the middle.', layout: { columns: '1', align: 'center', spacing: 'L' }, content: reviews(1) },
      { id: 'two', label: 'Two, plain', description: 'Two reviews side by side.', layout: { columns: '2', tone: 'plain' }, content: reviews(2) },
    ],
  },
  priceList: {
    plain: 'One list',
    more: [
      { id: 'groups', label: 'Two groups side by side', description: 'Prices in two columns with their own headings.', layout: { columns: '2', width: 'wide' }, content: priceGroups },
      { id: 'shaded', label: 'Centered, shaded', description: 'A list in the middle of a shaded band.', layout: { align: 'center', tone: 'soft', spacing: 'L' } },
    ],
  },
  faq: {
    plain: 'Simple list',
    more: [
      { id: 'shaded', label: 'Shaded', description: 'Questions on a shaded band.', layout: { tone: 'soft', spacing: 'L' } },
      { id: 'wide', label: 'Wide, with a line', description: 'Wider questions under a thin line.', layout: { width: 'wide', tone: 'lined' } },
    ],
  },
  hours: {
    plain: 'Simple list',
    more: [
      { id: 'note', label: 'Shaded, with a note', description: 'Hours on a shaded band with a line under them.', layout: { tone: 'soft', spacing: 'L' }, content: openingHours({ note: 'A line about holidays or last orders.' }, WEEK) },
      { id: 'days', label: 'Day by day', description: 'A line for each part of the week, under a thin line.', layout: { tone: 'lined' }, content: openingHours({}, [['Monday', 'Closed'], ['Tuesday – Thursday', '11 AM to 8 PM'], ['Friday', '11 AM to 10 PM'], ['Saturday', '10 AM to 10 PM'], ['Sunday', '10 AM to 4 PM']]) },
    ],
  },
  contact: {
    plain: 'Simple form',
    more: [
      { id: 'shaded', label: 'Shaded, with a line', description: 'The form on a shaded band with a line above it.', layout: { tone: 'soft', spacing: 'L' }, content: () => ({ title: 'Send us a message', text: 'A line about what to write to you about.', sub: '' }) },
      { id: 'wide', label: 'Wide, with a line', description: 'A wider form under a thin line.', layout: { width: 'wide', tone: 'lined' } },
    ],
  },
  newsletter: {
    plain: 'Centered, shaded',
    more: [
      { id: 'left', label: 'On the left', description: 'The sign-up lined up on the left.', layout: { align: 'left', tone: 'plain' } },
      { id: 'lined', label: 'Wide, with a line', description: 'A wider sign-up under a thin line.', layout: { width: 'wide', tone: 'lined' } },
    ],
  },
  cta: {
    plain: 'Centered, shaded',
    more: [
      { id: 'left', label: 'On the left', description: 'Heading and button lined up on the left.', layout: { align: 'left', tone: 'lined', spacing: 'M' } },
      {
        id: 'two', label: 'Two buttons', description: 'A line of words and two ways to go on.', layout: { tone: 'glow' },
        content: () => ({ title: 'Have something in mind?', text: 'A line about what happens next.', primary: message(), secondary: link('About us', '/maker') }),
      },
    ],
  },
  quote: {
    plain: 'Big, centred',
    more: [
      { id: 'left', label: 'On the left, shaded', description: 'A quote from the left edge, on a shaded band.', layout: { align: 'left', textSize: 'M', tone: 'soft' } },
    ],
  },
};
