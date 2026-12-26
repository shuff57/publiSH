// Ready-made page designs, the way Wix and Squarespace start a site: Admin → Pages → (a page) →
// Templates shows them by category and loads one into the draft, and a new site's Home starts from
// the one in its lib/sites.ts entry (homeTemplate). Two kinds:
//  - designed (templates-designed.ts): whole pages with their own look, photos and sample words;
//    the look reaches visitors with the page when it is published (PageDoc.look).
//  - simple (below): plain layouts in the site's current look, with abstract placeholder art.
// Every template works on any site and publishes as it is (__tests__/templates.test.ts).
import type { PageDoc } from '@/lib/builder/types';
import { DOC_VERSION } from '@/lib/builder/types';
import { TEMPLATE_STUDIES, studyDoc } from './template-studies';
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
  { key: 'shop', label: 'Shop', sample: 'Juniper Goods', description: 'A big welcome, the current collection with prices, and why to buy here.' },
  { key: 'studio', label: 'Studio', sample: 'Brightwork Studio', description: 'For made-to-order work: how it works in steps, the person behind it, questions, a request form.' },
  { key: 'portfolio', label: 'Portfolio', sample: 'Ada Marsh', description: 'A short introduction, a wall of photos and a way to get in touch.' },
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

/** Art directions are offered as alternate designs in the page editor. */
export const EDITOR_TEMPLATE_CATEGORIES = [{ key: 'art', label: 'Art studies' }, ...TEMPLATE_CATEGORIES];

export const EDITOR_TEMPLATES = [
  ...TEMPLATES.map((t) => ({ ...t, baseKey: t.key, art: false, preview: t.ownLook ? `/templates/previews/${t.key}.webp` : undefined })),
  ...TEMPLATES.flatMap((t) => {
    const study = TEMPLATE_STUDIES[t.key];
    if (!study) return [];
    return [{
      ...t,
      key: `art-${t.key}`,
      baseKey: t.key,
      art: true,
      category: 'art',
      label: `${t.label} · ${study.medium}`,
      description: study.medium,
      preview: study.image,
    }];
  }),
];

export type TemplateKey = string;

export const isTemplateKey = (k: unknown): k is TemplateKey => TEMPLATES.some((t) => t.key === k);

/** The template as a page, with the site's name in its headings (designed ones carry their look). */
export function templateDoc(key: TemplateKey, name: string, art = false): PageDoc {
  const designed = DESIGNED.find((t) => t.key === key);
  const doc = designed ? designedDoc(designed, name) : simpleDoc(key as SimpleKey, name);
  const study = art ? TEMPLATE_STUDIES[key] : undefined;
  return study ? studyDoc(doc, name, study) : doc;
}

/** The words a template uses for its classes when it can only send a message about them. */
const CLASS_LINKS = /^(Book a seat|Ask about a class|Candle-making classes)$/;

/**
 * A template on a site that takes class bookings (SiteConfig.classes): its class buttons open the real classes, and the
 * classes themselves are on the page, after the part about them (else after the first two sections).
 */
export function withClasses(doc: PageDoc): PageDoc {
  const book = { label: 'Book a class', href: '/classes' };
  const swap = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(swap);
    if (!v || typeof v !== 'object') return v;
    const o = v as Record<string, unknown>;
    if (typeof o.label === 'string' && typeof o.href === 'string' && CLASS_LINKS.test(o.label)) return { ...o, ...book };
    return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, swap(x)]));
  };
  const sections = doc.sections.map((x) => ({ ...x, content: swap(x.content) as Section['content'] }));
  if (sections.some((x) => x.type === 'classes')) return { ...doc, sections };
  const about = sections.findIndex((x) => x.type === 'imageText' && /class/.test(x.id));
  const at = about >= 0 ? about + 1 : Math.min(2, sections.length);
  sections.splice(at, 0, sec('classes-next', 'classes', { title: 'Classes you can book', intro: '', linkLabel: 'See all classes' }, { columns: '3', ratio: 'landscape', tone: 'plain', spacing: 'L' }));
  return { ...doc, sections };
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
          text: 'Good things, for you and for people you love.',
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
            { title: 'Made in small batches', text: 'A few at a time, so each one gets proper attention.', image: '', link: link() },
            { title: 'Chosen with care', text: 'Only things we would be happy to give a friend.', image: '', link: link() },
            { title: 'Made to order', text: 'Can’t see what you want? Ask us.', image: '', link: link('Ask about one', '/custom') },
          ],
        }, { columns: '3', ratio: 'landscape', rhythm: 'even', align: 'left', tone: 'lined', spacing: 'L' }),
        sec('shop-cta', 'cta', { title: 'Looking for something else?', text: 'Write to us and we will see what we can do.', primary: link('Get in touch', '/custom#form'), secondary: link() }, { align: 'center', tone: 'plain', spacing: 'L' }),
      );
    case 'studio':
      return doc(
        sec('studio-hero', 'hero', {
          eyebrow: name,
          title: 'Made for you, one at a time',
          text: 'Tell us your idea. We will make it with you.',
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
            { title: 'A plan and a price', text: 'We write back with a plan and what it will cost.', image: '', link: link() },
            { title: 'Made and delivered', text: 'We finish it by hand and get it to you.', image: '', link: link() },
          ],
        }, { columns: '3', ratio: 'landscape', rhythm: 'stepped', align: 'left', tone: 'soft', spacing: 'L' }),
        sec('studio-about', 'imageText', {
          title: 'The person behind it',
          lede: 'Hello, and thank you for stopping by.',
          body: 'We started small, and we still do things with care. Tell us what you need and we will do our best.',
          link: link('More about us', '/maker'),
          image: img('portrait'),
          imageAlt: '',
        }, { imageSide: 'right', ratio: 'portrait', valign: 'center', tone: 'plain', spacing: 'L' }),
        sec('studio-faq', 'faq', {
          title: 'Questions',
          items: [
            { q: 'How long does it take?', a: 'It depends on what you need. We tell you before we start.' },
            { q: 'What does it cost?', a: 'Tell us your idea and we will send you a price.' },
            { q: 'Can I change my mind?', a: 'Send us a message as soon as you can and we will tell you what is possible.' },
          ],
        }, { width: 'narrow', tone: 'plain', spacing: 'M' }),
        sec('studio-form', 'contact', { title: 'Start a request', text: 'Tell us what you have in mind. We reply by email.' }, { width: 'narrow', tone: 'soft', spacing: 'L' }),
      );
    case 'portfolio':
      return doc(
        sec('folio-intro', 'text', {
          title: name,
          body: 'A few favorite things from over the years. If you like what you see, say hello.',
          link: link(),
        }, { width: 'narrow', align: 'center', textSize: 'L', tone: 'plain', spacing: 'L' }),
        sec('folio-wall', 'gallery', {
          title: '',
          photos: ['weave', 'pebbles', 'leaves', 'hills', 'still-life', 'studio'].map((p) => ({ image: img(p), alt: '', caption: '' })),
        }, { columns: '3', ratio: 'square', width: 'wide', tone: 'plain', spacing: 'M' }),
        sec('folio-cta', 'cta', { title: 'Want something like this?', text: '', primary: link('Get in touch', '/custom#form'), secondary: link() }, { align: 'center', tone: 'soft', spacing: 'L' }),
      );
    case 'local':
      return doc(
        sec('local-hero', 'hero', {
          eyebrow: 'Open Tuesday to Saturday',
          title: name,
          text: 'Come in and say hello. We would love to see you.',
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
            { title: 'Where', text: 'Send us a message and we will tell you how to find us.', image: '', link: link() },
            { title: 'Call ahead', text: 'Want to be sure we have what you need? Ask first.', image: '', link: link('Ask us', '/custom#form') },
          ],
        }, { columns: '3', ratio: 'landscape', rhythm: 'even', align: 'left', tone: 'lined', spacing: 'L' }),
        sec('local-place', 'imageText', {
          title: 'The place',
          lede: '',
          body: 'A friendly place with people who are happy to help.',
          link: link(),
          image: img('studio'),
          imageAlt: '',
        }, { imageSide: 'left', ratio: 'landscape', valign: 'center', tone: 'plain', spacing: 'L' }),
        sec('local-faq', 'faq', {
          title: 'Good to know',
          items: [
            { q: 'Can I ask a question before I come?', a: 'Yes. [Send us a message](/custom#form) and we will write back.' },
            { q: 'Do I need to book?', a: 'Send us a message if you want to be sure before you come.' },
            { q: 'Can I bring children?', a: 'Ask us and we will let you know.' },
          ],
        }, { width: 'narrow', tone: 'soft', spacing: 'M' }),
      );
    case 'soon':
      return doc(
        sec('soon-hero', 'hero', {
          eyebrow: 'Opening soon',
          title: name,
          text: 'We are getting everything ready. Come back soon.',
          primary: link('Write to us', '/custom#form'),
          secondary: link(),
          image: img('dusk'),
          imageAlt: '',
        }, { imageSide: 'right', height: 'screen', align: 'left', tone: 'plain', spacing: 'none' }),
      );
  }
}
