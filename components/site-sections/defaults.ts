// The built-in layouts: the Home and Maker pages exactly as they were before the page builder. A page
// shows these until the owner publishes a change, and the editor starts from them. The maker's
// words and photos come from the old Maker page settings (maker_page), so earlier edits carry over.
import type { MakerPage } from '@/lib/catalog-types';
import type { PageDoc } from '@/lib/builder/types';
import { cinematicScene } from './cinematic-scenes';
import { DOC_VERSION } from '@/lib/builder/types';
import type { ShopWords } from '@/lib/shop-words';
import { PIECE_MORE_PLAIN } from '@/lib/shop-words';

export const PAGE_KEYS = [
  'home', 'maker', 'custom', 'menus',
  'piece', 'pastMenu',
  'cart', 'checkout', 'account', 'login', 'signup',
  'shipping', 'returns', 'privacy', 'terms', 'accessibility',
  'notFound',
] as const;
export type PageKey = (typeof PAGE_KEYS)[number];

export interface BuiltInPage {
  name: string;
  /** Where it lives; for a layout, where it is used. */
  path: string;
  /** Which sections it may have (SectionDef.scope). */
  kind: 'page' | 'custom' | 'menus' | 'piece' | 'pastMenu' | 'fixed';
  /** Where it is listed in Admin → Pages. */
  group: 'pages' | 'layouts' | 'shopping' | 'policies' | 'system';
  /** Fixed pages: what their own part is, shown in its place in the editor. */
  core?: string;
}

/** How the built-in pages are grouped in Admin → Pages and in the editor's Pages panel. */
export const PAGE_GROUPS = [
  { id: 'pages', title: 'Shop pages', help: '' },
  { id: 'layouts', title: 'Layouts', help: 'One layout for every piece, and one for every past menu. Each piece and menu fills it with its own photos and words.' },
  { id: 'shopping', title: 'Cart, checkout and account', help: 'The cart, the payment form and the sign-in forms stay as they are; add your own sections above or below them.' },
  { id: 'policies', title: 'Policies', help: 'The policy wording stays as written, because it has to match the law; add your own sections above or below it.' },
  { id: 'system', title: 'System pages', help: 'Pages visitors only meet when something goes wrong, such as an address that leads nowhere.' },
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
  // Shown for any address that leads nowhere (app/not-found.tsx); /not-found is reserved, so it shows there too.
  notFound: { name: 'Page not found', path: '/not-found', kind: 'page', group: 'system' },
};

const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/**
 * A built-in page in this site's words (Admin → Pages, the editor, the tab title): 4U3D's are PAGE_INFO's
 * own, every other site's follow its shop words (lib/shop-words.ts), so a candle shop never reads "The maker",
 * "Bespoke pieces & repairs" or "Piece pages".
 */
export function pageInfo(key: PageKey, w: Pick<ShopWords, 'about' | 'custom' | 'past' | 'items'>): BuiltInPage {
  const b = PAGE_INFO[key];
  const [one, many] = w.items;
  switch (key) {
    case 'maker': return { ...b, name: w.about };
    case 'custom': return { ...b, name: w.custom };
    case 'menus': return { ...b, name: w.past };
    case 'piece': return { ...b, name: `${cap(one)} pages` };
    case 'pastMenu': return { ...b, name: `${w.past.replace(/s$/, '')} pages` };
    case 'cart': return { ...b, core: `The cart: ${many}, quantities, totals and Checkout` };
    default: return b;
  }
}

/** Admin → Pages' groups in this site's words (the layouts' help names its items). */
export function pageGroups(w: Pick<ShopWords, 'past' | 'items'>) {
  const past = w.past.replace(/^Past /, '').replace(/s$/, '');
  const help = past === w.items[0]
    ? `One layout for every ${past}, and one for every page of past ${w.past.replace(/^Past /, '')}. Each page fills it with its own photos and words.`
    : `One layout for every ${w.items[0]}, and one for every past ${past}. Each ${w.items[0]} and ${past} fills it with its own photos and words.`;
  return PAGE_GROUPS.map((g) => (g.id === 'layouts' ? { ...g, help } : g));
}

export function isPageKey(k: string): k is PageKey {
  return (PAGE_KEYS as readonly string[]).includes(k);
}

const link = (label = '', href = '') => ({ label, href });

/** 4U3D's workbench: its parts open the menu, bespoke work, the maker, past menus and the message form. */
const workbench = () => cinematicScene('workbench', 'home-workbench', 'At the 4U3D workbench', 'A small seasonal menu, bespoke pieces and repairs, finished by hand.', [
  ['The current menu', '#this-season', '69.5 79 22.5 18 50 53'],
  ['Bespoke pieces', '/custom', '13 49 40 48 43 63'],
  ['The maker', '/maker', '85 24 14 38 51 55'],
  ['Past menus', '/menus', '82 64 16 15 53 54'],
  ['Write to us', '/custom#form', '54.5 75 13 20 52 46'],
]);

/** `withWorkbench` (4U3D): the clickable workbench picture first, then the menu. */
export function homeDefault(maker: MakerPage, withWorkbench = false): PageDoc {
  return {
    version: DOC_VERSION,
    sections: [
      ...(withWorkbench ? [workbench()] : []),
      { id: 'home-hero', ...(withWorkbench ? { anchor: 'this-season' } : {}), type: 'menuHero', content: { button: 'See the menu', betweenTitle: 'A new menu is on its way', betweenText: 'The next season’s pieces are being made. Past menus are still here to browse.' }, layout: { imageSide: 'right', height: 'L', tone: 'plain', spacing: 'M' } },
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

/** The maker page settings nobody has changed: 4U3D's sample words and photos (lib/maker.ts, migration 0044). */
export const untouchedMaker = (m: MakerPage): boolean => m.portrait.startsWith('/placeholders/') && m.story.some((p) => p.startsWith('This is placeholder text'));

/** What "Our story" can say on any site before its owner writes it: its own photo, and links that go somewhere. */
export interface StorySite {
  name: string;
  /** What the business does, in a sentence (its own description). */
  about?: string;
  photo?: { src: string; alt: string };
  /** The main thing to do next (the shop or the classes); without one, only the message button. */
  next?: { label: string; href: string };
}

/** "Our story" for a site whose owner hasn't written it: true of any business, with nothing made up about this one. */
export function storyDefault(s: StorySite): PageDoc {
  const message = link('Send us a message', '/custom#form');
  return {
    version: DOC_VERSION,
    sections: [
      {
        id: 'maker-intro',
        type: 'imageText',
        content: {
          title: 'Our story',
          lede: `Hello from ${s.name}.`,
          body: `${s.about?.trim() || 'We care about what we do.'}\n\nThank you for stopping by. If you have a question, send us a message. We would love to hear from you.`,
          link: link(),
          image: s.photo?.src ?? '',
          imageAlt: s.photo?.alt ?? '',
        },
        layout: { imageSide: 'left', ratio: 'portrait', valign: 'center', tone: 'plain', spacing: 'M' },
      },
      {
        id: 'maker-next',
        type: 'cta',
        content: { title: 'Come and say hello', text: '', primary: s.next ? link(s.next.label, s.next.href) : message, secondary: s.next ? message : link() },
        layout: { align: 'center', tone: 'soft', spacing: 'L' },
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

/** `words`: the site's shop words (lib/shop-words.ts), for the pages that name what it sells. `byMessage`: it takes
 *  orders by message (SiteConfig.orderBy), so it has no shipping policy page to link to. */
export function defaultDoc(key: PageKey, maker: MakerPage, plain = false, words?: Pick<ShopWords, 'past' | 'pastIntro'>, byMessage: false | 'message' | 'phone' = false): PageDoc {
  switch (key) {
    case 'home':
      return homeDefault(maker);
    case 'maker':
      return makerDefault(maker, plain);
    case 'custom':
      if (plain) return only('bespoke', 'bespokeIntro', { title: 'Contact', intro: 'Have a question, or want something made just for you? Send a message. We write back by email.', steps: [] }, { imageSide: 'right' });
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
      if (plain) {
        const past = words?.past ?? 'Past products';
        return only('menus', 'menusIndex', { title: past, intro: words?.pastIntro ?? 'Things we sold before. You can still look at them.', empty: `${past} will be kept here.` });
      }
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
              shipping: byMessage === 'phone'
                ? 'To order, call us. We tell you when it is ready.'
                : byMessage
                ? 'Pick it up, or have it sent to you. You choose when you ask. We write back with what sending costs.'
                : plain
                ? 'Shipping and pickup: [see the details](/shipping).'
                : 'Ships anywhere in the US in a fitted box, or pick it up locally for free. You will get an email when your piece is ready. [Shipping details](/shipping)',
            },
            layout: { imageSide: 'left' },
          },
          { id: 'piece-reviews', type: 'pieceReviews', content: { title: plain ? 'Reviews' : 'From the guest book' }, layout: {} },
          { id: 'piece-more', type: 'pieceMore', content: { prefix: plain ? PIECE_MORE_PLAIN : 'Also on' }, layout: {} },
        ],
      };
    case 'pastMenu':
      return only('past-menu', 'pastMenuCard', { after: plain ? 'Want one of these again? [Contact us](/custom).' : 'Want something from this menu? [Ask about a bespoke piece](/custom) and it can be made again.' });
    case 'notFound':
      return only(
        'nf',
        'cta',
        { title: 'Page not found', text: 'We can’t find that page. Everything else is still here.', primary: link('Go to the home page', '/'), secondary: link('Contact us', '/custom#form') },
        { align: 'center', tone: 'plain', spacing: 'L' }
      );
    default:
      return only('core', 'core');
  }
}

/** Layouts a new page can start from (Admin → Pages → New page). Each one publishes as it is. */
export const STARTERS = [
  { key: 'blank', label: 'Blank', description: 'A heading and a paragraph.' },
  { key: 'about', label: 'About', description: 'A photo beside your story, and a button.' },
  { key: 'faq', label: 'Questions', description: 'Questions that open to show their answer.' },
  { key: 'event', label: 'Event', description: 'When and where, what to expect, and a button.' },
  { key: 'contact', label: 'Contact', description: 'A few words, the request form, and your hours and address.' },
  { key: 'services', label: 'Services', description: 'What you offer in columns, a price list and a button.' },
  { key: 'team', label: 'Team', description: 'A few words about the people, their photos and a button.' },
  { key: 'legal', label: 'Plain text', description: 'One long, narrow column of text, for house rules or a disclaimer.' },
  { key: 'links', label: 'Links', description: 'Big buttons to your shop, bookings, email list and latest post: the link for your social bio.' },
] as const;

export type StarterKey = (typeof STARTERS)[number]['key'];

export const isStarterKey = (k: unknown): k is StarterKey => STARTERS.some((s) => s.key === k);

const sec = (id: string, type: string, content: Record<string, unknown>, layout: Record<string, string>) =>
  ({ id, type, content, layout }) as PageDoc['sections'][number];

/**
 * What the Links starter points at on this site (app/api/admin/pages works it out): the shop, where to book
 * (classes, else the contact form), and the newest social account for "latest posts". Left out: the
 * plain defaults below.
 */
export interface StarterSite {
  shop?: { label: string; href: string } | null;
  book?: { label: string; href: string };
  social?: string | null;
}

/** A new page the owner makes, from the starting layout he picked; its name is the main heading. */
export function starterDoc(title: string, starter: StarterKey = 'blank', siteCtx: StarterSite = {}): PageDoc {
  const doc = (...sections: PageDoc['sections']): PageDoc => ({ version: DOC_VERSION, sections });
  switch (starter) {
    case 'about':
      return doc(
        sec('about-story', 'imageText', {
          title,
          lede: 'Hello, and thank you for stopping by.',
          body: 'We care about what we do.\n\nIf you have a question, send us a message. We would love to hear from you.',
          link: link(),
          image: '',
          imageAlt: '',
        }, { imageSide: 'left', ratio: 'portrait', valign: 'center', tone: 'plain', spacing: 'L' }),
        sec('about-cta', 'cta', { title: 'Have something in mind?', text: '', primary: link('Send us a message', '/custom#form'), secondary: link() }, { align: 'center', tone: 'plain', spacing: 'L' }),
      );
    case 'faq':
      return doc(
        sec('faq-intro', 'text', { title, body: 'Answers to the questions we hear most often.', link: link() }, { width: 'narrow', align: 'left', textSize: 'M', tone: 'plain', spacing: 'M' }),
        sec('faq-list', 'faq', {
          title: '',
          items: [
            { q: 'How long does it take?', a: 'It depends on what you need. We tell you before we start.' },
            { q: 'Can I pick it up?', a: 'Send us a message and we will let you know.' },
            { q: 'Can you make something just for me?', a: 'Tell us your idea and we will write back. [Send us a message](/custom).' },
          ],
        }, { width: 'narrow', tone: 'plain', spacing: 'M' }),
        sec('faq-cta', 'cta', { title: 'Still wondering about something?', text: '', primary: link('Ask a question', '/custom#form'), secondary: link() }, { align: 'center', tone: 'soft', spacing: 'L' }),
      );
    case 'event':
      return doc(
        sec('event-hero', 'hero', {
          eyebrow: 'Date · Time · Place',
          title,
          text: 'Come along and bring a friend.',
          primary: link('Ask a question', '/custom#form'),
          secondary: link(),
          image: '',
          imageAlt: '',
        }, { imageSide: 'right', height: 'M', align: 'left', tone: 'plain', spacing: 'M' }),
        sec('event-what', 'features', {
          title: 'What to expect',
          numbered: false,
          items: [
            { title: 'What you will find', text: 'Good things to see up close.', image: '', link: link() },
            { title: 'Ask us anything', text: 'Have an idea? Come and talk it through.', image: '', link: link() },
            { title: 'Finding us', text: 'Look for our sign. Not sure? Send us a message.', image: '', link: link() },
          ],
        }, { style: 'cards', columns: '3', ratio: 'landscape', rhythm: 'even', align: 'left', tone: 'lined', spacing: 'M' }),
        sec('event-cta', 'cta', { title: 'Can’t make it?', text: 'You can still see everything here.', primary: link('Go to the home page', '/'), secondary: link() }, { align: 'center', tone: 'soft', spacing: 'L' }),
      );
    case 'contact':
      return doc(
        sec('contact-intro', 'text', { title, body: 'Questions, ideas or just a hello: send us a message and we will write back.', link: link() }, { width: 'narrow', align: 'left', textSize: 'M', tone: 'plain', spacing: 'M' }),
        sec('contact-form', 'contact', { title: 'Send a message', text: '' }, { width: 'narrow', tone: 'plain', spacing: 'M' }),
        sec('contact-hours', 'hours', {
          title: 'Hours & location',
          hours: [
            { days: 'Monday – Friday', time: '9 AM to 5 PM' },
            { days: 'Saturday', time: '10 AM to 2 PM' },
            { days: 'Sunday', time: 'Closed' },
          ],
          note: '',
          address: '',
          phone: '',
          pin: '',
        }, { imageSide: 'right', ratio: 'square', tone: 'soft', spacing: 'M' }),
      );
    case 'services':
      return doc(
        sec('services-what', 'features', {
          title,
          numbered: false,
          items: [
            { title: 'The first service', text: 'What it is and who it is for, in a line or two.', image: '', link: link() },
            { title: 'The second service', text: 'What it is and who it is for, in a line or two.', image: '', link: link() },
            { title: 'The third service', text: 'What it is and who it is for, in a line or two.', image: '', link: link() },
          ],
        }, { style: 'cards', columns: '3', ratio: 'landscape', rhythm: 'even', align: 'left', tone: 'plain', spacing: 'M' }),
        sec('services-prices', 'priceList', {
          title: 'Prices',
          intro: '',
          items: [
            { heading: '', name: 'The first service', text: '', price: '$40' },
            { heading: '', name: 'The second service', text: '', price: 'from $60' },
            { heading: '', name: 'The third service', text: '', price: '$25' },
          ],
          note: '',
        }, { columns: '1', width: 'narrow', align: 'left', tone: 'soft', spacing: 'M' }),
        sec('services-cta', 'cta', { title: 'Not sure which one you need?', text: '', primary: link('Contact us', '/custom#form'), secondary: link() }, { align: 'center', tone: 'plain', spacing: 'L' }),
      );
    case 'team':
      return doc(
        sec('team-intro', 'text', { title, body: 'These are the people who look after you.', link: link() }, { width: 'narrow', align: 'left', textSize: 'M', tone: 'plain', spacing: 'M' }),
        sec('team-people', 'features', {
          title: '',
          numbered: false,
          items: [
            { title: 'A name', text: 'What they do here.', image: '', link: link() },
            { title: 'A name', text: 'What they do here.', image: '', link: link() },
            { title: 'A name', text: 'What they do here.', image: '', link: link() },
          ],
        }, { style: 'people', columns: '3', ratio: 'landscape', rhythm: 'even', align: 'center', tone: 'plain', spacing: 'M' }),
        sec('team-cta', 'cta', { title: 'Want to work with us?', text: '', primary: link('Contact us', '/custom#form'), secondary: link() }, { align: 'center', tone: 'soft', spacing: 'L' }),
      );
    case 'links': {
      // A page for the link in a social bio: every button publishes with a real address, so a site
      // without a social account simply has no "latest posts" button.
      const shop = siteCtx.shop === undefined ? { label: 'Shop', href: '/' } : siteCtx.shop;
      const book = siteCtx.book ?? { label: 'Contact us', href: '/custom#form' };
      const items = [
        ...(shop ? [shop] : []),
        book,
        { label: 'Join the email list', href: '#newsletter' },
        ...(siteCtx.social ? [{ label: 'See our latest posts', href: siteCtx.social }] : []),
      ].map((l) => ({ link: link(l.label, l.href) }));
      return doc(
        sec('links-intro', 'text', { title, body: 'Everything in one place. Tap where you want to go.', link: link() }, { width: 'narrow', align: 'center', textSize: 'M', tone: 'plain', spacing: 'M' }),
        sec('links-list', 'linkList', { items }, { width: 'narrow', tone: 'plain', spacing: 'S' }),
        sec('links-news', 'newsletter', {
          title: 'Join the email list',
          text: 'News now and then. Leave any time.',
          button: 'Sign up',
          done: 'Almost done: check your inbox and click the link to confirm.',
        }, { width: 'narrow', align: 'center', tone: 'soft', spacing: 'M' }),
      );
    }
    case 'legal':
      return doc(
        sec('legal-text', 'text', {
          title,
          body: 'Write the text here. Start a new paragraph with an empty line.\n\nThis page is one narrow column, so long text stays easy to read.',
          link: link(),
        }, { width: 'narrow', align: 'left', textSize: 'M', tone: 'plain', spacing: 'L' }),
      );
    default:
      return doc(
        sec('intro', 'text', { title, body: 'Write your first paragraph here.', link: link() }, { width: 'narrow', align: 'left', textSize: 'M', tone: 'plain', spacing: 'L' }),
      );
  }
}
