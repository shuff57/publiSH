// The built-in layouts: the Home and Maker pages exactly as they were before the page builder. A page
// shows these until the owner publishes a change, and the editor starts from them. The maker's
// words and photos come from the old Maker page settings (maker_page), so earlier edits carry over.
import type { MakerPage } from '@/lib/catalog-types';
import type { PageDoc } from '@/lib/builder/types';
import { DOC_VERSION } from '@/lib/builder/types';

export const PAGE_KEYS = [
  'home', 'maker', 'custom', 'menus',
  'piece', 'pastMenu',
  'cart', 'checkout', 'account', 'login', 'signup',
  'shipping', 'returns', 'privacy', 'terms', 'accessibility',
] as const;
export type PageKey = (typeof PAGE_KEYS)[number];

export interface BuiltInPage {
  name: string;
  /** Where it lives; for a layout, where it is used. */
  path: string;
  /** Which sections it may have (SectionDef.scope). */
  kind: 'page' | 'custom' | 'menus' | 'piece' | 'pastMenu' | 'fixed';
  /** Where it is listed in Admin → Pages. */
  group: 'pages' | 'layouts' | 'shopping' | 'policies';
  /** Fixed pages: what their own part is, shown in its place in the editor. */
  core?: string;
}

/** How the built-in pages are grouped in Admin → Pages and in the editor's Pages panel. */
export const PAGE_GROUPS = [
  { id: 'pages', title: 'Shop pages', help: '' },
  { id: 'layouts', title: 'Layouts', help: 'One layout for every piece, and one for every past menu. Each piece and menu fills it with its own photos and words.' },
  { id: 'shopping', title: 'Cart, checkout and account', help: 'The cart, the payment form and the sign-in forms stay as they are; add your own sections above or below them.' },
  { id: 'policies', title: 'Policies', help: 'The policy wording stays as written, because it has to match the law; add your own sections above or below it.' },
] as const;

export const PAGE_INFO: Record<PageKey, BuiltInPage> = {
  home: { name: 'Home', path: '/', kind: 'page', group: 'pages' },
  maker: { name: 'The maker', path: '/maker', kind: 'page', group: 'pages' },
  custom: { name: 'Bespoke pieces & repairs', path: '/custom', kind: 'custom', group: 'pages' },
  menus: { name: 'Past menus', path: '/menus', kind: 'menus', group: 'pages' },
  piece: { name: 'Piece pages', path: '/piece/…', kind: 'piece', group: 'layouts' },
  pastMenu: { name: 'Past menu pages', path: '/menus/…', kind: 'pastMenu', group: 'layouts' },
  cart: { name: 'Cart', path: '/cart', kind: 'fixed', group: 'shopping', core: 'The cart: pieces, quantities, totals and Checkout' },
  checkout: { name: 'Checkout', path: '/checkout', kind: 'fixed', group: 'shopping', core: 'The checkout: delivery, contact details and payment' },
  account: { name: 'Your account', path: '/account', kind: 'fixed', group: 'shopping', core: 'The buyer’s orders, receipts and account settings' },
  login: { name: 'Sign in', path: '/login', kind: 'fixed', group: 'shopping', core: 'The sign-in form' },
  signup: { name: 'Create an account', path: '/signup', kind: 'fixed', group: 'shopping', core: 'The sign-up form' },
  shipping: { name: 'Shipping and pickup', path: '/shipping', kind: 'fixed', group: 'policies', core: 'The shipping and pickup policy (with the rates from Settings)' },
  returns: { name: 'Returns', path: '/returns', kind: 'fixed', group: 'policies', core: 'The returns policy' },
  privacy: { name: 'Privacy', path: '/privacy', kind: 'fixed', group: 'policies', core: 'The privacy policy' },
  terms: { name: 'Terms', path: '/terms', kind: 'fixed', group: 'policies', core: 'The terms of sale' },
  accessibility: { name: 'Accessibility', path: '/accessibility', kind: 'fixed', group: 'policies', core: 'The accessibility statement' },
};

export function isPageKey(k: string): k is PageKey {
  return (PAGE_KEYS as readonly string[]).includes(k);
}

const link = (label = '', href = '') => ({ label, href });

export function homeDefault(maker: MakerPage): PageDoc {
  return {
    version: DOC_VERSION,
    sections: [
      { id: 'home-hero', type: 'menuHero', content: { button: 'See the menu', betweenTitle: 'A new menu is on its way', betweenText: 'The next season’s pieces are being made. Past menus are still here to browse.' }, layout: { imageSide: 'right', height: 'L', tone: 'plain', spacing: 'M' } },
      { id: 'home-menu', type: 'menuCard', content: {}, layout: { tone: 'glow', spacing: 'L' } },
      {
        id: 'home-uses',
        type: 'features',
        content: {
          title: 'What 4U3D is for',
          numbered: false,
          items: [
            { title: 'Gifts', text: 'Made in small runs, with a name or a date if you like.', image: '', link: link('See the menu', '/#menu') },
            { title: 'Bespoke pieces', text: 'The holder, stand or organizer that doesn’t exist yet.', image: '', link: link('Ask about one', '/custom') },
            { title: 'Repairs', text: 'A knob, clip or part nobody sells anymore.', image: '', link: link('Ask about a repair', '/custom?topic=repair') },
            { title: 'Seasonal decor', text: 'A few pieces that last, instead of a box of throwaway ones.', image: '', link: link('This season', '/#menu') },
          ],
        },
        layout: { style: 'cards', columns: '4', ratio: 'landscape', rhythm: 'even', align: 'left', tone: 'lined', spacing: 'L' },
      },
      { id: 'home-guest', type: 'guestBook', content: { title: 'From the guest book', count: '3' }, layout: { columns: '3', tone: 'soft', spacing: 'M' } },
      { id: 'home-gallery', type: 'pieceGallery', content: { title: 'A closer look' }, layout: { tone: 'plain', spacing: 'M' } },
      {
        id: 'home-maker',
        type: 'imageText',
        content: { title: 'One maker chooses every piece', lede: '', body: maker.teaser, link: link('Meet the maker', '/maker'), image: maker.portrait, imageAlt: `${maker.name} at work` },
        layout: { imageSide: 'left', ratio: 'portrait', valign: 'center', tone: 'plain', spacing: 'M' },
      },
      { id: 'home-past', type: 'pastMenus', content: { title: 'Past menus', linkLabel: 'All past menus' }, layout: { tone: 'plain', spacing: 'L' } },
    ],
  };
}

/** `plain`: a site with plain shop words (lib/shop-words.ts), not 4U3D's menu and pieces. */
export function makerDefault(maker: MakerPage, plain = false): PageDoc {
  return {
    version: DOC_VERSION,
    sections: [
      {
        id: 'maker-intro',
        type: 'imageText',
        content: { title: plain ? 'Our story' : 'The maker', lede: maker.intro, body: maker.story.join('\n\n'), link: link(), image: maker.portrait, imageAlt: maker.name },
        layout: { imageSide: 'left', ratio: 'portrait', valign: 'top', tone: 'plain', spacing: 'M' },
      },
      {
        id: 'maker-process',
        type: 'features',
        content: {
          title: plain ? 'How it is made' : 'How a piece is made',
          numbered: true,
          items: maker.process.map((s) => ({ title: s.title, text: s.text, image: s.image, link: link() })),
        },
        layout: { style: 'cards', columns: String(Math.min(4, Math.max(1, maker.process.length))), ratio: 'landscape', rhythm: 'stepped', align: 'left', tone: 'soft', spacing: 'L' },
      },
      {
        id: 'maker-quote',
        type: 'quote',
        content: { text: maker.quote, cite: '', primary: plain ? link('Shop', '/') : link('See the menu', '/#menu'), secondary: plain ? link() : link('Ask about a bespoke piece', '/custom') },
        layout: { textSize: 'L', align: 'center', tone: 'plain', spacing: 'L' },
      },
    ],
  };
}

/** Bespoke page: the words it had before the page builder. */
export const BESPOKE_STEPS = [
  { title: 'Describe it', text: 'Tell the maker what you have in mind. Photos or sketches can follow by replying to the email you get.' },
  { title: 'A sketch and a price', text: 'You get a note right away that it arrived. The maker replies within about two days with questions, a rough sketch and a price.' },
  { title: 'Made and delivered', text: 'Once you approve the quote, it is made, finished by hand and shipped or held for pickup.' },
];

const only = (id: string, type: string, content: PageDoc['sections'][number]['content'] = {}, layout = {}): PageDoc => ({
  version: DOC_VERSION,
  sections: [{ id, type, content, layout }],
});

export function defaultDoc(key: PageKey, maker: MakerPage, plain = false): PageDoc {
  switch (key) {
    case 'home':
      return homeDefault(maker);
    case 'maker':
      return makerDefault(maker, plain);
    case 'custom':
      if (plain) return only('bespoke', 'bespokeIntro', { title: 'Contact', intro: 'Questions, custom orders or anything else: send a message and you will hear back by email.', steps: [] }, { imageSide: 'right' });
      return only(
        'bespoke',
        'bespokeIntro',
        {
          title: 'Bespoke pieces & repairs',
          intro: 'Something that doesn’t exist yet, a part that’s no longer made, or a piece from a past menu. It starts here, and the rest happens by email.',
          steps: BESPOKE_STEPS,
        },
        { imageSide: 'right' }
      );
    case 'menus':
      if (plain) return only('menus', 'menusIndex', { title: 'Past collections', intro: 'What has been made before. Earlier collections stay here to browse.', empty: 'Past collections will be kept here.' });
      return only('menus', 'menusIndex', {
        title: 'Past menus',
        intro: 'Every season gets a new menu, and the old one is retired. Pieces from past menus can still be made again as a bespoke order.',
        empty: 'The first menu is still being served. Past menus will be kept here.',
      });
    case 'piece':
      return {
        version: DOC_VERSION,
        sections: [
          {
            id: 'piece-main',
            type: 'pieceMain',
            content: {
              showInfo: true,
              shipping: plain
                ? 'Shipping and pickup: [see the details](/shipping).'
                : 'Ships anywhere in the US in a fitted box, or pick it up locally for free. You will get an email when your piece is ready. [Shipping details](/shipping)',
            },
            layout: { imageSide: 'left' },
          },
          { id: 'piece-reviews', type: 'pieceReviews', content: { title: plain ? 'Reviews' : 'From the guest book' }, layout: {} },
          { id: 'piece-more', type: 'pieceMore', content: { prefix: plain ? 'More from' : 'Also on' }, layout: {} },
        ],
      };
    case 'pastMenu':
      return only('past-menu', 'pastMenuCard', { after: plain ? 'Want one of these again? [Get in touch](/custom).' : 'Want something from this menu? [Ask about a bespoke piece](/custom) and it can be made again.' });
    default:
      return only('core', 'core');
  }
}

/** Layouts a new page can start from (Admin → Pages → New page). Each one publishes as it is. */
export const STARTERS = [
  { key: 'blank', label: 'Blank', description: 'A heading and a paragraph.' },
  { key: 'about', label: 'About', description: 'A photo beside your story, a quote and a button.' },
  { key: 'faq', label: 'Questions', description: 'Questions that open to show their answer.' },
  { key: 'event', label: 'Event', description: 'When and where, what to expect, and a button.' },
] as const;

export type StarterKey = (typeof STARTERS)[number]['key'];

export const isStarterKey = (k: unknown): k is StarterKey => STARTERS.some((s) => s.key === k);

const sec = (id: string, type: string, content: Record<string, unknown>, layout: Record<string, string>) =>
  ({ id, type, content, layout }) as PageDoc['sections'][number];

/** A new page the owner makes, from the starting layout he picked; its name is the main heading. */
export function starterDoc(title: string, starter: StarterKey = 'blank'): PageDoc {
  const doc = (...sections: PageDoc['sections']): PageDoc => ({ version: DOC_VERSION, sections });
  switch (starter) {
    case 'about':
      return doc(
        sec('about-story', 'imageText', {
          title,
          lede: 'One line that says what this is about.',
          body: 'Tell the story here: how it started, what you make and why. Click any words on the page to change them.\n\nAdd a photo in the panel on the right.',
          link: link(),
          image: '',
          imageAlt: '',
        }, { imageSide: 'left', ratio: 'portrait', valign: 'center', tone: 'plain', spacing: 'L' }),
        sec('about-quote', 'quote', { text: 'A line worth remembering.', cite: '', primary: link(), secondary: link() }, { textSize: 'M', align: 'center', tone: 'soft', spacing: 'L' }),
        sec('about-cta', 'cta', { title: 'Have something in mind?', text: '', primary: link('Ask about a bespoke piece', '/custom'), secondary: link() }, { align: 'center', tone: 'plain', spacing: 'L' }),
      );
    case 'faq':
      return doc(
        sec('faq-intro', 'text', { title, body: 'Answers to what people ask most. Click a question on the page to change it, or add more in the panel on the right.', link: link() }, { width: 'narrow', align: 'left', textSize: 'M', tone: 'plain', spacing: 'M' }),
        sec('faq-list', 'faq', {
          title: '',
          items: [
            { q: 'How long does a piece take?', a: 'Write the answer here.' },
            { q: 'Can I pick it up?', a: 'Write the answer here.' },
            { q: 'Can you make something that is not on the menu?', a: 'Yes. [Ask about a bespoke piece](/custom).' },
          ],
        }, { width: 'narrow', tone: 'plain', spacing: 'M' }),
        sec('faq-cta', 'cta', { title: 'Still wondering about something?', text: '', primary: link('Ask a question', '/custom#form'), secondary: link() }, { align: 'center', tone: 'soft', spacing: 'L' }),
      );
    case 'event':
      return doc(
        sec('event-hero', 'hero', {
          eyebrow: 'Date · Time · Place',
          title,
          text: 'One or two lines about the event.',
          primary: link('Ask a question', '/custom#form'),
          secondary: link(),
          image: '',
          imageAlt: '',
        }, { imageSide: 'right', height: 'M', align: 'left', tone: 'plain', spacing: 'M' }),
        sec('event-what', 'features', {
          title: 'What to expect',
          numbered: false,
          items: [
            { title: 'The pieces', text: 'What people can see or buy there.', image: '', link: link() },
            { title: 'Bespoke', text: 'Bring an idea or a broken part to talk through.', image: '', link: link() },
            { title: 'Finding us', text: 'Where to park, which door, what to look for.', image: '', link: link() },
          ],
        }, { columns: '3', ratio: 'landscape', rhythm: 'even', align: 'left', tone: 'lined', spacing: 'M' }),
        sec('event-cta', 'cta', { title: 'Can’t make it?', text: 'The menu is open online.', primary: link('See the menu', '/#menu'), secondary: link() }, { align: 'center', tone: 'soft', spacing: 'L' }),
      );
    default:
      return doc(
        sec('intro', 'text', { title, body: 'Write the first paragraph here. Click any words on the page to change them, or add sections from the list.', link: link() }, { width: 'narrow', align: 'left', textSize: 'M', tone: 'plain', spacing: 'L' }),
      );
  }
}
