// Ready-made page designs, the way Wix and Squarespace start a site: Admin → Pages → (a page) →
// Templates shows them by category and loads one into the draft, and a new site's Home starts from
// the one in its lib/sites.ts entry (homeTemplate). Two kinds:
//  - designed (templates-designed.ts): whole pages with their own look, photos and sample words;
//    the look reaches visitors with the page when it is published (PageDoc.look).
//  - simple (below): plain layouts in the site's current look, with abstract placeholder art.
// Every template works on any site and publishes as it is (__tests__/templates.test.ts).
import type { PageDoc } from '@/lib/builder/types';
import { DOC_VERSION } from '@/lib/builder/types';
import { DESIGNED, designedDoc, type DesignCategory } from './templates-designed';

export type TemplateCategory = DesignCategory | 'simple';

export const TEMPLATE_CATEGORIES: { key: TemplateCategory; label: string }[] = [
  { key: 'shops', label: 'Shops and makers' },
  { key: 'food', label: 'Food and drink' },
  { key: 'services', label: 'Services and studios' },
  { key: 'events', label: 'Events and coming soon' },
  { key: 'simple', label: 'Simple' },
];

const SIMPLE = [
  { key: 'shop', label: 'Shop', sample: 'Juniper Goods', description: 'A big welcome, the current collection with prices, why buy here, a buyer’s words.' },
  { key: 'studio', label: 'Studio', sample: 'Brightwork Studio', description: 'For made-to-order work: how it works in steps, the person behind it, questions, a request form.' },
  { key: 'portfolio', label: 'Portfolio', sample: 'Ada Marsh', description: 'A short introduction, a wall of photos, a quote and a way to get in touch.' },
  { key: 'local', label: 'Local business', sample: 'Corner Bakehouse', description: 'Hours and where to find you up front, the place itself, questions people ask.' },
  { key: 'soon', label: 'Coming soon', sample: 'Northfield', description: 'One screen: the name, a line about what is coming, and a button.' },
] as const;

type SimpleKey = (typeof SIMPLE)[number]['key'];

export interface TemplateInfo {
  key: string;
  label: string;
  description: string;
  category: TemplateCategory;
  /** The sample business shown in the gallery (designed templates). */
  sample?: string;
  /** It brings its own colours and fonts. */
  ownLook: boolean;
}

export const TEMPLATES: TemplateInfo[] = [
  ...DESIGNED.map((t) => ({ key: t.key, label: t.label, description: t.description, category: t.category, sample: t.sample, ownLook: true })),
  ...SIMPLE.map((t) => ({ ...t, category: 'simple' as const, ownLook: false })),
];

export type TemplateKey = string;

export const isTemplateKey = (k: unknown): k is TemplateKey => TEMPLATES.some((t) => t.key === k);

/** The template as a page, with the site's name in its headings (designed ones carry their look). */
export function templateDoc(key: TemplateKey, name: string): PageDoc {
  const designed = DESIGNED.find((t) => t.key === key);
  return designed ? designedDoc(designed, name) : simpleDoc(key as SimpleKey, name);
}

type Section = PageDoc['sections'][number];
const link = (label = '', href = '') => ({ label, href });
const sec = (id: string, type: string, content: Record<string, unknown>, layout: Record<string, string>) => ({ id, type, content, layout }) as Section;
const img = (name: string) => `/templates/${name}.svg`;

/**
 * The kind of business each simple template is for (lib/privacy-kinds.ts). Local business and Coming
 * soon fit any kind, so they leave the site's privacy policy as it is.
 */
const SIMPLE_POLICY: Partial<Record<SimpleKey, string>> = { shop: 'shops', studio: 'services', portfolio: 'services' };

function simpleDoc(key: SimpleKey, name: string): PageDoc {
  const policy = SIMPLE_POLICY[key];
  const doc = (...sections: Section[]): PageDoc => ({ version: DOC_VERSION, sections, ...(policy ? { policy } : {}) });
  switch (key) {
    case 'shop':
      return doc(
        sec('shop-hero', 'hero', {
          eyebrow: 'New this season',
          title: `Welcome to ${name}`,
          text: 'One or two lines that say what you make and who it is for. Click any words on the page to change them.',
          primary: link('Shop the collection', '/#menu'),
          secondary: link('Our story', '/maker'),
          image: img('still-life'),
          imageAlt: '',
        }, { imageSide: 'right', height: 'L', align: 'left', tone: 'plain', spacing: 'M' }),
        sec('shop-menu', 'menuCard', {}, { tone: 'glow', spacing: 'L' }),
        sec('shop-why', 'features', {
          title: 'Why people buy here',
          numbered: false,
          items: [
            { title: 'Made in small batches', text: 'Say how your pieces are made and why that matters.', image: '', link: link() },
            { title: 'Chosen with care', text: 'Say what you pick, and what you leave out.', image: '', link: link() },
            { title: 'Made to order', text: 'Something not in the collection? Say how to ask.', image: '', link: link('Ask about one', '/custom') },
          ],
        }, { columns: '3', ratio: 'landscape', rhythm: 'even', align: 'left', tone: 'lined', spacing: 'L' }),
        sec('shop-quote', 'quote', { text: 'What a happy buyer said, in their own words.', cite: 'A buyer', primary: link(), secondary: link() }, { textSize: 'L', align: 'center', tone: 'soft', spacing: 'L' }),
        sec('shop-cta', 'cta', { title: 'Looking for something else?', text: 'Write to us and we will see what we can do.', primary: link('Get in touch', '/custom#form'), secondary: link() }, { align: 'center', tone: 'plain', spacing: 'L' }),
      );
    case 'studio':
      return doc(
        sec('studio-hero', 'hero', {
          eyebrow: name,
          title: 'Made for you, one at a time',
          text: 'Tell people what you can make for them, in one sentence.',
          primary: link('Start a request', '/custom#form'),
          secondary: link('How it works', '#studio-steps-title'),
          image: img('arch'),
          imageAlt: '',
        }, { imageSide: 'left', height: 'screen', align: 'left', tone: 'plain', spacing: 'none' }),
        sec('studio-steps', 'features', {
          title: 'How it works',
          numbered: true,
          items: [
            { title: 'Tell us the idea', text: 'A few words, a sketch or a photo is enough to start.', image: '', link: link() },
            { title: 'A plan and a price', text: 'Say how soon you reply and what you send back.', image: '', link: link() },
            { title: 'Made and delivered', text: 'Say how it is finished, and how it reaches them.', image: '', link: link() },
          ],
        }, { columns: '3', ratio: 'landscape', rhythm: 'stepped', align: 'left', tone: 'soft', spacing: 'L' }),
        sec('studio-about', 'imageText', {
          title: 'The person behind it',
          lede: 'One line about you that people will remember.',
          body: 'How you started, what you love making and what you will not do. Add your own photo in the panel on the right.',
          link: link('More about us', '/maker'),
          image: img('portrait'),
          imageAlt: '',
        }, { imageSide: 'right', ratio: 'portrait', valign: 'center', tone: 'plain', spacing: 'L' }),
        sec('studio-faq', 'faq', {
          title: 'Questions',
          items: [
            { q: 'How long does it take?', a: 'Write the answer here.' },
            { q: 'What does it cost?', a: 'Write the answer here.' },
            { q: 'Can I change my mind?', a: 'Write the answer here.' },
          ],
        }, { width: 'narrow', tone: 'plain', spacing: 'M' }),
        sec('studio-form', 'contact', { title: 'Start a request', text: 'Say what you have in mind; we reply by email.' }, { width: 'narrow', tone: 'soft', spacing: 'L' }),
      );
    case 'portfolio':
      return doc(
        sec('folio-intro', 'text', {
          title: name,
          body: 'A short introduction: what you make, what you care about, and what people can ask you for.',
          link: link(),
        }, { width: 'narrow', align: 'center', textSize: 'L', tone: 'plain', spacing: 'L' }),
        sec('folio-wall', 'gallery', {
          title: '',
          photos: ['weave', 'pebbles', 'leaves', 'hills', 'still-life', 'studio'].map((p) => ({ image: img(p), alt: '', caption: '' })),
        }, { columns: '3', ratio: 'square', width: 'wide', tone: 'plain', spacing: 'M' }),
        sec('folio-quote', 'quote', { text: 'A line about your work, from someone who has seen it.', cite: '', primary: link(), secondary: link() }, { textSize: 'M', align: 'center', tone: 'plain', spacing: 'L' }),
        sec('folio-cta', 'cta', { title: 'Want something like this?', text: '', primary: link('Get in touch', '/custom#form'), secondary: link() }, { align: 'center', tone: 'soft', spacing: 'L' }),
      );
    case 'local':
      return doc(
        sec('local-hero', 'hero', {
          eyebrow: 'Open Tuesday to Saturday',
          title: name,
          text: 'Say what people find when they come in, and why it is worth the trip.',
          primary: link('Plan a visit', '#local-visit-title'),
          secondary: link('Ask a question', '/custom#form'),
          image: img('hills'),
          imageAlt: '',
        }, { imageSide: 'right', height: 'M', align: 'left', tone: 'plain', spacing: 'M' }),
        sec('local-visit', 'features', {
          title: 'Visit',
          numbered: false,
          items: [
            { title: 'Hours', text: 'Tuesday to Friday, 10 to 6. Saturday, 10 to 4.', image: '', link: link() },
            { title: 'Where', text: 'Street and town. Say where to park and which door to use.', image: '', link: link() },
            { title: 'Call ahead', text: 'Say when it is best to ask first, and how.', image: '', link: link('Ask us', '/custom#form') },
          ],
        }, { columns: '3', ratio: 'landscape', rhythm: 'even', align: 'left', tone: 'lined', spacing: 'L' }),
        sec('local-place', 'imageText', {
          title: 'The place',
          lede: '',
          body: 'Describe the room, the people and what usually happens there. A photo of the front helps people find you.',
          link: link(),
          image: img('studio'),
          imageAlt: '',
        }, { imageSide: 'left', ratio: 'landscape', valign: 'center', tone: 'plain', spacing: 'L' }),
        sec('local-faq', 'faq', {
          title: 'Good to know',
          items: [
            { q: 'Can I pay by card?', a: 'Write the answer here.' },
            { q: 'Is there parking?', a: 'Write the answer here.' },
            { q: 'Do you take orders by phone?', a: 'Write the answer here.' },
          ],
        }, { width: 'narrow', tone: 'soft', spacing: 'M' }),
      );
    case 'soon':
      return doc(
        sec('soon-hero', 'hero', {
          eyebrow: 'Opening soon',
          title: name,
          text: 'A line about what is coming, and roughly when.',
          primary: link('Write to us', '/custom#form'),
          secondary: link(),
          image: img('dusk'),
          imageAlt: '',
        }, { imageSide: 'right', height: 'screen', align: 'left', tone: 'plain', spacing: 'none' }),
      );
  }
}
