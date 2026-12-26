// publiSH's own pages (publish.lefthanddev.com), built from the same sections creators use. Each page
// has a few designs, each one following a real template's structure and named after it, so switching
// designs in the Try it panel shows the templates at work. The words are publiSH's own.
// Rendered by components/showcase/PublishPage.tsx on the showcase Worker only (lib/showcase.ts).
import { DOC_VERSION, type PageDoc } from '@/lib/builder/types';
import { HOSTING_MONTHLY } from '@/lib/hosting-plans';
import { EVERY_PLAN_INCLUDES, SITE_TAKES_NOTHING, includedText, salesShareShort } from './pricing-lists';

type Section = PageDoc['sections'][number];
const link = (label = '', href = '') => ({ label, href });
const sec = (id: string, type: string, content: Record<string, unknown>, layout: Record<string, string>) => ({ id, type, content, layout }) as Section;
const card = (key: string) => `/templates/cards/${key}.webp`;
const photo = (name: string) => `/templates/photos/${name}.webp`;
const item = (title: string, text: string, image = '', l = link()) => ({ title, text, image, link: l });
const qa = (q: string, a: string) => ({ q, a });
const core = (id: string) => sec(id, 'core', {}, {});

// Keys are the pages' addresses. (/contact is taken: it redirects to /custom on every site.)
export type PublishPageKey = 'home' | 'templates' | 'pricing' | 'start';

export interface PublishDesign {
  id: string;
  /** The template whose structure it follows. */
  label: string;
  sections: Section[];
}

export interface PublishPage {
  key: PublishPageKey;
  path: string;
  title: string;
  description: string;
  /** 'fixed' pages have a part of their own (the templates grid, the plans), drawn by the route. */
  kind: 'page' | 'fixed';
  designs: PublishDesign[];
}

const EDITOR = '/templates/publish/editor.webp';

const HOW = [
  item('Choose a design', 'Pick the template closest to what you want. Colors, fonts and every section can change later.'),
  item('We build it with you', 'Send your words, photos and prices. We fill in the pages, connect your domain and, for a shop, your Stripe account.'),
  item('Change it yourself', 'Click any text on your page to edit it, drag sections around, then press Publish. Visitors see it straight away.'),
];

const GETS = [
  item('Edit right on the page', 'Type over the words, swap the photos, try another design. Nothing changes until you press Publish.'),
  item('Your own admin', 'Pages, menus and settings in one place, made to work on a phone. Shops also get products, orders and reviews.'),
  item('Checkout by Stripe', 'Shops take cards and wallets through their own Stripe account, with receipts and order emails sent for you.'),
  item('Hosting is part of it', 'Fast pages on Cloudflare, a secure address, your own domain and a contact form to your inbox.'),
];

// What a Shop pays besides its monthly price (owner, 2026-12-19). The numbers come from lib/hosting-plans.ts and
// lib/sales-share.ts through pricing-lists.ts, never typed into a sentence here.
const SHOP_SHARE = `a small share of each eligible sale (${salesShareShort()})`;

const QUESTIONS = [
  qa('Do I need to know anything technical?', 'No. We set everything up. Afterwards you change words, photos and sections by clicking on your own page, the way you would edit a document.'),
  qa('Can I use my own domain?', 'Yes. Bring the one you have, or we help you register one. Your site lives at your own address.'),
  qa('Can I sell online?', 'Yes, on the Shop plan: products, a cart and checkout through your own Stripe account. Card fees go to Stripe. The Shop plan also takes ' + SHOP_SHARE + ', and the Site plan takes nothing from sales.'),
  qa('What if I want something changed later?', 'Most changes you can make yourself in a minute. For bigger ones, write to us.'),
];

const START = link('Start your site', '/start');

// The one-line price strip under the home page's top section; it links to the Pricing page for the details.
const priceStrip = () => sec('home-price', 'text', { title: '', body: `From $${HOSTING_MONTHLY.site} a month. A shop adds a small share of sales; building your site is quoted.`, link: link('See pricing', '/pricing') }, { width: 'wide', align: 'left', textSize: 'M', tone: 'lined', spacing: 'S' });

export const PUBLISH_PAGES: Record<PublishPageKey, PublishPage> = {
  home: {
    key: 'home',
    path: '/',
    title: 'Websites built for you and hosted',
    description: 'Pick a design, and Left Hand Dev builds your website with your words and photos, hosts it, and hands you an editor to change it whenever you like.',
    kind: 'page',
    designs: [
      {
        id: 'studio',
        label: 'Studio',
        sections: [
          sec('home-hero', 'hero', { eyebrow: 'Websites for small businesses', title: 'A website for your business, built with you.', text: 'Pick a design. We set it up with your words and photos, host it, and you change it whenever you like.', primary: START, secondary: link('Browse templates', '/templates'), image: photo('desk-minimal'), imageAlt: 'A tidy desk with a laptop and a small plant.' }, { photo: 'beside', imageSide: 'right', height: 'L', align: 'left', tone: 'plain', spacing: 'M' }),
          priceStrip(),
          sec('home-how', 'features', { title: 'How it works', numbered: true, items: HOW }, { columns: '3', ratio: 'landscape', rhythm: 'even', align: 'left', tone: 'soft', spacing: 'L' }),
          sec('home-editor', 'imageText', { title: 'Edit your own page', lede: 'Every word, photo and section is yours to change.', body: 'Press **Try other looks** at the top of this page to change its colors, fonts and layout, the way you would on your own site.', link: link('See the templates', '/templates'), image: EDITOR, imageAlt: 'The page editor: the page’s sections on the left and a live preview of a bakery site on the right.' }, { imageSide: 'right', ratio: 'landscape', valign: 'center', tone: 'plain', spacing: 'L' }),
          sec('home-faq', 'faq', { title: 'Questions', items: QUESTIONS }, { width: 'narrow', tone: 'plain', spacing: 'M' }),
          sec('home-cta', 'cta', { title: 'Have a business in mind?', text: 'Tell us about it, and we will write back with a few questions and a quote.', primary: START, secondary: link('See pricing', '/pricing') }, { align: 'center', tone: 'soft', spacing: 'L' }),
        ],
      },
      {
        id: 'nightmarket',
        label: 'Night market',
        sections: [
          sec('home-hero', 'hero', { eyebrow: 'publiSH, by Left Hand Dev', title: 'Your website, built with you and kept running.', text: 'Pick a design, send your words and photos, and change it yourself whenever you like.', primary: START, secondary: link('Browse templates', '/templates'), image: photo('paint-palette'), imageAlt: '' }, { photo: 'behind', imageSide: 'right', height: 'screen', align: 'left', tone: 'plain', spacing: 'none' }),
          priceStrip(),
          sec('home-gets', 'features', { title: 'What every site gets', numbered: false, items: GETS }, { columns: '4', ratio: 'landscape', rhythm: 'even', align: 'left', tone: 'lined', spacing: 'L' }),
          sec('home-wall', 'gallery', { title: 'Some of the templates', photos: ['kiln', 'streetfood', 'florist', 'gignight'].map((k) => ({ image: card(k), alt: '', caption: '' })) }, { columns: '4', ratio: 'cinema', width: 'full', tone: 'plain', spacing: 'M' }),
          sec('home-cta', 'cta', { title: 'Ready when you are', text: 'Tell us about your business and the design you liked.', primary: START, secondary: link('See pricing', '/pricing') }, { align: 'center', tone: 'soft', spacing: 'L' }),
        ],
      },
      {
        id: 'kiln',
        label: 'Ceramics',
        sections: [
          sec('home-hero', 'hero', { eyebrow: 'Built with you, hosted for you', title: 'publiSH', text: 'Websites for small businesses: designed from a template, filled with your words, kept running by Left Hand Dev.', primary: START, secondary: link('How it works', '#home-how-title'), image: EDITOR, imageAlt: 'The page editor with a bakery site in it.' }, { photo: 'beside', imageSide: 'right', height: 'L', align: 'left', tone: 'plain', spacing: 'M' }),
          priceStrip(),
          sec('home-picks', 'features', { title: 'Start from a design that fits', numbered: false, items: [item('Ceramics', 'Calm and light, with the collection on a printed menu.', card('kiln'), link('View live', '/demo/kiln/view')), item('Bakery', 'Today’s bakes with photos, the ovens, opening hours.', card('bakery'), link('View live', '/demo/bakery/view')), item('Barber', 'Poster type, the cuts with prices, booking up front.', card('barber'), link('View live', '/demo/barber/view'))] }, { columns: '3', ratio: 'landscape', rhythm: 'stepped', align: 'left', tone: 'plain', spacing: 'L' }),
          sec('home-how', 'features', { title: 'How it works', numbered: true, items: HOW }, { columns: '3', ratio: 'landscape', rhythm: 'even', align: 'left', tone: 'soft', spacing: 'L' }),
          sec('home-quote', 'quote', { text: 'Your words, your photos, your look. We keep it running.', cite: 'publiSH', primary: link(), secondary: link() }, { textSize: 'L', align: 'center', tone: 'plain', spacing: 'L' }),
          sec('home-cta', 'cta', { title: 'Have a business in mind?', text: 'We write back with a few questions and a quote.', primary: START, secondary: link('See pricing', '/pricing') }, { align: 'center', tone: 'soft', spacing: 'L' }),
        ],
      },
    ],
  },

  templates: {
    key: 'templates',
    path: '/templates',
    title: 'Templates',
    description: 'Website templates for small businesses: shops, food and drink, services and events. Open any of them as a live sample site.',
    kind: 'fixed',
    designs: [
      {
        id: 'portfolio',
        label: 'Portfolio',
        sections: [
          sec('tpl-intro', 'text', { title: 'Templates', body: 'Every one is a whole sample site with made-up words and photos. Open it, scroll it, try it at phone size and restyle it. Yours gets your name, words and pictures.', link: link() }, { width: 'wide', align: 'left', textSize: 'M', tone: 'plain', spacing: 'M' }),
          core('tpl-grid'),
          sec('tpl-cta', 'cta', { title: 'Not sure which one?', text: 'Tell us about your business and we will suggest one.', primary: START, secondary: link() }, { align: 'center', tone: 'soft', spacing: 'L' }),
        ],
      },
      {
        id: 'greenhouse',
        label: 'Plant shop',
        sections: [
          sec('tpl-intro', 'text', { title: 'Find your design', body: 'Pick a kind of business, open a sample site, and press Try it to change its colors, fonts and layout.', link: link('Start your site', '/start') }, { width: 'wide', align: 'left', textSize: 'XL', tone: 'plain', spacing: 'L' }),
          core('tpl-grid'),
          sec('tpl-faq', 'faq', { title: 'Questions', items: [qa('Can I change a template once my site is up?', 'Yes. Any page can switch to another design in the editor, and the colors and fonts are yours to change.'), qa('Are the photos included?', 'The sample photos are free to use, but most people use their own. We help you choose.')] }, { width: 'narrow', tone: 'soft', spacing: 'L' }),
        ],
      },
    ],
  },

  pricing: {
    key: 'pricing',
    path: '/pricing',
    title: 'Pricing',
    description: `A quote to build your website, then hosting from $${HOSTING_MONTHLY.site} a month for the editor and support, with a small share of sales on the Shop plan.`,
    kind: 'fixed',
    designs: [
      {
        id: 'photographer',
        label: 'Photographer',
        sections: [
          sec('price-hero', 'hero', { eyebrow: 'Pricing', title: 'A quote to build it, a plan to host it.', text: 'You pay once for us to build your site, then monthly for hosting, the editor and help when you need it.', primary: link('Ask for a quote', '/start'), secondary: link(), image: '', imageAlt: '' }, { photo: 'beside', imageSide: 'right', height: 'M', align: 'left', tone: 'plain', spacing: 'M' }),
          core('price-plans'),
          sec('price-gets', 'features', { title: 'Every plan includes', numbered: false, items: EVERY_PLAN_INCLUDES.map((g) => item(g.title, includedText(g.items))) }, { columns: String(EVERY_PLAN_INCLUDES.length), ratio: 'landscape', rhythm: 'even', align: 'left', tone: 'lined', spacing: 'L' }),
          sec('price-cta', 'cta', { title: 'Ready for a quote?', text: 'Tell us what you have in mind.', primary: START, secondary: link() }, { align: 'center', tone: 'soft', spacing: 'L' }),
        ],
      },
      {
        id: 'bakery',
        label: 'Bakery',
        sections: [
          sec('price-hero', 'hero', { eyebrow: 'Pricing', title: 'Simple plans. A share of sales only for shops.', text: 'Building is quoted for your site. Hosting is a monthly price, and the Site plan takes nothing from your sales.', primary: START, secondary: link('See the templates', '/templates'), image: photo('coffee-counter'), imageAlt: 'A coffee shop counter.' }, { photo: 'beside', imageSide: 'left', height: 'M', align: 'left', tone: 'plain', spacing: 'M' }),
          core('price-plans'),
          sec('price-faq', 'faq', { title: 'Questions about pricing', items: [qa('What does building a site cost?', 'It depends on how many pages and products you have, and how much writing you want from us. Tell us about it and we will send a quote.'), qa('Are there card fees?', 'Stripe charges its standard fees on card payments, and they go to Stripe. On the Shop plan we also take ' + SHOP_SHARE + '. The Site plan takes nothing from sales.'), qa('Can I change plans?', 'Yes. Move from Site to Shop when you start selling.')] }, { width: 'narrow', tone: 'soft', spacing: 'L' }),
        ],
      },
      {
        id: 'barber',
        label: 'Barber',
        sections: [
          sec('price-mark', 'text', { title: 'Pricing', body: 'One quote to build. A monthly price to host. A shop adds a small share of its sales.', link: link() }, { width: 'wide', align: 'left', textSize: 'XL', tone: 'plain', spacing: 'L' }),
          core('price-plans'),
          sec('price-quote', 'quote', { text: 'Card fees go to Stripe directly. A shop adds ' + SHOP_SHARE + '. ' + SITE_TAKES_NOTHING, cite: 'For shops', primary: link('Ask for a quote', '/start'), secondary: link() }, { textSize: 'M', align: 'center', tone: 'soft', spacing: 'L' }),
        ],
      },
    ],
  },

  start: {
    key: 'start',
    path: '/start',
    title: 'Start your site',
    description: 'Tell Left Hand Dev about your business and the template you liked, and get a quote for your website.',
    kind: 'page',
    designs: [
      {
        id: 'launch',
        label: 'Launch and waitlist',
        sections: [
          sec('contact-mark', 'text', { title: 'Start your site', body: 'Tell us about your business and what you want people to do on your site.', link: link() }, { width: 'wide', align: 'left', textSize: 'L', tone: 'plain', spacing: 'M' }),
          sec('contact-form', 'contact', { title: 'Your request', text: '' }, { width: 'wide', tone: 'soft', spacing: 'L' }),
        ],
      },
      {
        id: 'mend',
        label: 'Repairs and alterations',
        sections: [
          sec('contact-hero', 'hero', { eyebrow: 'Start your site', title: 'Tell us about your business.', text: 'A few lines about what you do and who you serve are enough.', primary: link('Write to us', '#contact-form-title'), secondary: link('See pricing', '/pricing'), image: photo('camera-desk'), imageAlt: 'A desk with a camera and a notebook.' }, { photo: 'beside', imageSide: 'left', height: 'M', align: 'left', tone: 'plain', spacing: 'M' }),
          sec('contact-form', 'contact', { title: 'Your request', text: '' }, { width: 'wide', tone: 'plain', spacing: 'L' }),
        ],
      },
      {
        id: 'studio',
        label: 'Studio',
        sections: [
          sec('contact-form', 'contact', { title: 'Start your site', text: 'Tell us about your business and what you want people to do on your site.' }, { width: 'narrow', tone: 'plain', spacing: 'L' }),
          sec('contact-faq', 'faq', { title: 'Before you write', items: QUESTIONS.slice(0, 3) }, { width: 'narrow', tone: 'soft', spacing: 'L' }),
        ],
      },
    ],
  },
};

export const isPublishPage = (k: string): k is PublishPageKey => Object.prototype.hasOwnProperty.call(PUBLISH_PAGES, k);

/**
 * The pages that carry the Try it bar: Home and Templates. Pricing and Start are left bare, so the bar never
 * covers the plans or the request form (components/showcase/PublishPage.tsx).
 */
export const TRY_IT_PAGES: readonly PublishPageKey[] = ['home', 'templates'];
export const hasTryIt = (path: string): boolean => TRY_IT_PAGES.some((k) => PUBLISH_PAGES[k].path === path);

export function designDoc(d: PublishDesign): PageDoc {
  return { version: DOC_VERSION, sections: d.sections };
}
