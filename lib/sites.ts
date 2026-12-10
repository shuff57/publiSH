// The sites publiSH (this platform) runs. Each site is its own Worker running the same build, with its own
// database, photo bucket, secrets and login cookie (wrangler.toml envs). The Worker's `SITE` var says
// which entry below it is (lib/site.ts). Plain data with no imports (types only), so client components,
// the Worker entry (custom-worker.js) and tests can all read it.
import type { PolicyKind } from './privacy-kinds';

export interface SiteImage {
  src: string;
  width: number;
  height: number;
  /** One-colour artwork that takes the palette's logo colour (--logo-filter). False keeps its own colours. */
  recolor: boolean;
}

export interface SiteLegal {
  businessName: string;
  /** Legal pages, emails and privacy requests point here. */
  supportEmail: string;
  /** Bracketed = not set yet; emails and pages hide it until it is real. */
  mailingAddress: string;
  /** Damaged, defective or wrong items must be reported within this many days (/returns, /terms). */
  damageReportDays: number;
  /** In-stock pieces leave within this many business days (/shipping). */
  inStockShipDays: number;
  /** Pickup orders are held this long after the "ready for pickup" email (/shipping, /terms). */
  pickupHoldDays: number;
  /** Absolute origin for links in emails and on the legal pages. */
  siteUrl: string;
  updated: string;
  /**
   * When the terms page changed, if that is later than `updated` (which Shipping, Returns and
   * Accessibility show). Missing: the terms show `updated`. Same 'Month D, YYYY' form.
   */
  termsUpdated?: string;
  /**
   * The contact form's extra questions in plain words for the privacy page ("answers (topic, budget,
   * date)"). Missing: "answers to its questions". The privacy policy's own date comes from its wording
   * (lib/privacy-kinds.ts).
   */
  formAnswers?: string;
}

/** An extra question on the contact form (lhd-contact checks every answer against its own copy). */
export interface ContactField {
  name: string;
  label: string;
  type: 'choice' | 'date';
  required?: boolean;
  options?: string[];
}

/** Orders taken by message instead of a cart and checkout (a shop with no Stripe yet). */
export interface OrderBy {
  /** The button on every piece page, e.g. "Message us to order". */
  label: string;
  /** Where it goes: a DM link, a mailto: or a page on the site. */
  href: string;
  /** One line under the button, e.g. how payment and pickup work. */
  note: string;
}

export interface SiteConfig {
  key: string;
  /** The brand as visitors read it: page titles, the admin, email subjects. */
  name: string;
  /** Default search description. */
  description: string;
  /** The header logo (a link home). Null: the name is shown as text. */
  logo: SiteImage | null;
  /** The footer and offline-page wordmark. Null: the name is shown as text. */
  wordmark: SiteImage | null;
  /** Order emails, the owner digest and review requests come from here. */
  emailFrom: { email: string; name: string };
  /** The line under every email. */
  emailTagline: string;
  /**
   * This site's entry in the shared Left Hand Dev contact form (contact.lefthanddev.com, lhd-contact's
   * src/sites.js), used on /custom. Null: no form yet, /custom shows the support email instead, so
   * enquiries never land in another site's inbox.
   */
  contactForm: string | null;
  /** Extra questions on that form, exactly as lhd-contact's entry lists them. */
  contactFields: ContactField[];
  /** The form's send button. Missing: "Send message". */
  contactButton?: string;
  /**
   * lhd-contact also copies each message into this site's Admin → Contacts (its src/sites.js `copy`,
   * plus CONTACT_COPY_SECRET here). The privacy page says so only when this is true.
   */
  contactCopy?: boolean;
  /**
   * Which privacy policy wording the site starts with (lib/privacy-kinds.ts), until a Home template
   * from another kind is published. 'platform' is publiSH's own site only, and never changes.
   */
  businessKind: PolicyKind;
  /**
   * The platform owner locked this site's policy wording to one pack (Admin → Policies shows "Chosen by
   * Left Hand Dev" and cannot change it). Missing: the site owner picks, else the Home template does.
   * In code for now: the owner admin cannot reach a hosted site's database (docs/policy-picker-design.md).
   */
  policyLock?: Exclude<PolicyKind, 'platform'>;
  /**
   * Ask AI credits a month (lib/ai/credits.ts): Site plan 500, Shop plan 1,500. 0 or missing: Ask AI is
   * off for this site.
   */
  aiCredits?: number;
  /** Addresses the site used to have: they redirect to siteUrl's host (custom-worker.js). */
  previousHosts?: string[];
  /**
   * Its admins can sign in from publiSH's one login page (publish.lefthanddev.com/login,
   * lib/auth/handoff.ts). Also needs PUBLISH_HANDOFF_SECRET on both Workers.
   */
  publishLogin?: boolean;
  /**
   * Where a fresh Home page starts (components/site-sections/templates.ts, a TEMPLATES key). Null:
   * 4U3D's own built-in Home. The owner can switch any page to another template in the editor.
   */
  homeTemplate: string | null;
  /** The footer's line under the logo until the owner edits it (Admin → Pages → Menus). */
  footerTagline: string;
  /**
   * The template demos behind publiSH's own site (publish.lefthanddev.com/demo/<key>): no shop, no
   * admin, no database, only /demo pages (lib/showcase.ts). Never set on a real site.
   */
  showcase?: boolean;
  /**
   * 'menu': 4U3D's seasonal menu wording (menus, pieces, bespoke). 'food': a restaurant's (the menu,
   * dishes, no shop). Missing: plain shop words (lib/shop-words.ts).
   */
  shopWords?: 'menu' | 'food';
  /**
   * 'moody': 4U3D's photo tone, greyer, warmer and darker, with a vignette (lib/site-theme.ts).
   * Missing: photos are shown as taken.
   */
  photoTone?: 'moody';
  /**
   * Its stage (preview, free trial, live) is chosen on publiSH's owner board (lib/site-stage.ts); its wrangler
   * env sets STAGE_FROM = "publish" (a test keeps the two in step). Missing: the board offers no stage switch.
   */
  stageFromBoard?: true;
  /**
   * Orders by message: piece pages show this button instead of Add to cart, and the header and footer
   * drop the cart. Missing: the normal cart and checkout.
   */
  orderBy?: OrderBy;
  /**
   * Nothing for sale: a club, a school group or a nonprofit. The header drops the cart (and the account, unless it
   * has classes), the footer its Shop column, and Policies drop Shipping and Returns (lib/legal.ts hasShop).
   * Missing: the normal shop.
   */
  noShop?: true;
  /**
   * Two homes on an open preview (lib/preview-home.ts): a switch beside the Preview tag flips the home page
   * between its own layout (`main`) and a published custom page at `/<altSlug>` (`alt`), so the client can
   * pick one before launch. A trial or a live site never shows the switch. Missing: one home.
   */
  previewHomes?: PreviewHomes;
  /** Classes and courses people book (lib/classes.ts): the admin's Classes tab and the /classes pages. */
  classes?: boolean;
  /** Where the business is, for class dates and times (IANA name). Missing: America/Los_Angeles. */
  timeZone?: string;
  legal: SiteLegal;
}

/** SiteConfig.previewHomes: the switch's two labels and the other home's page address. */
export interface PreviewHomes {
  main: string;
  alt: string;
  altSlug: string;
}

export const SITES = {
  '3d4u': {
    key: '3d4u',
    name: '4U3D',
    description: 'A small seasonal menu, bespoke pieces and repairs, made in small numbers and finished by hand.',
    logo: { src: '/brand/4u3d-filament-trace.svg', width: 147, height: 51, recolor: true },
    wordmark: { src: '/brand/4u3d-wordmark.svg', width: 147, height: 40, recolor: true },
    emailFrom: { email: 'orders@lefthanddev.com', name: '4U3D' },
    emailTagline: 'seasonal 3D-printed pieces, finished by hand',
    contactForm: '3d4u',
    contactFields: [
      { name: 'topic', label: 'What is this about?', type: 'choice', required: true, options: ['A bespoke piece', 'A repair or replacement part', 'A question about an order', 'Something else'] },
      { name: 'budget', label: 'Budget', type: 'choice', options: ['Not sure yet', 'Under $50', '$50 to $150', '$150 to $300', 'Over $300'] },
      { name: 'needed', label: 'Needed by', type: 'date' },
    ],
    contactButton: 'Send to the maker',
    contactCopy: true,
    businessKind: 'shops',
    // TODO(owner): Shop plan, 1500, once Ask AI is switched on for 4U3D (decided 2026-12-05: not yet).
    aiCredits: 0,
    // Renamed 2026-12-06: the business's filed name is 4U3D.
    previousHosts: ['3d4u.lefthanddev.com'],
    publishLogin: true,
    shopWords: 'menu',
    photoTone: 'moody',
    homeTemplate: null,
    footerTagline: 'A small seasonal menu, bespoke pieces and repairs. Each one finished by hand.',
    legal: {
      businessName: '4U3D',
      // Shop mailbox on the Left Hand Dev mail server (Stalwart).
      supportEmail: '4u3d@lefthanddev.com',
      // TODO(owner): the real postal address before launch.
      mailingAddress: '[Mailing address: city, CA ZIP]',
      damageReportDays: 14,
      inStockShipDays: 3,
      pickupHoldDays: 30,
      siteUrl: 'https://4u3d.lefthanddev.com',
      updated: 'November 27, 2026',
      termsUpdated: 'December 10, 2026',
      formAnswers: 'topic, budget, date',
    },
  },
  // A second, made-up site, to show how one build runs several (add your own with npm run new-site).
  example: {
    key: 'example',
    name: 'Example Studio',
    description: 'A small studio making things by hand.',
    logo: null,
    wordmark: null,
    emailFrom: { email: 'orders@example.com', name: 'Example Studio' },
    emailTagline: 'things made by hand',
    contactForm: null,
    contactFields: [],
    homeTemplate: 'shop',
    businessKind: 'shops',
    footerTagline: 'Things made by hand, in small numbers.',
    legal: {
      businessName: 'Example Studio',
      supportEmail: 'hello@example.com',
      mailingAddress: '[Mailing address: city, CA ZIP]',
      damageReportDays: 7,
      inStockShipDays: 3,
      pickupHoldDays: 30,
      siteUrl: 'https://example-staging.your-account.workers.dev',
      updated: 'December 5, 2026',
      termsUpdated: 'December 10, 2026',
    },
  },
  // Not a real site: the Worker "publish-demo" that shows every template with its sample business for
  // publiSH's Templates page (wrangler.toml [env.showcase], scripts/deploy-demo.sh).
  showcase: {
    key: 'showcase',
    name: 'publiSH',
    description: 'Websites for small businesses, built with you and hosted by Left Hand Dev.',
    logo: null,
    wordmark: null,
    emailFrom: { email: 'hello@lefthanddev.com', name: 'publiSH' },
    emailTagline: 'websites built and hosted by Left Hand Dev',
    // Requests for a website (lhd-contact "publish"). The template choices are the template names
    // (components/site-sections/templates.ts; __tests__/publish-site.test.ts keeps them in step).
    contactForm: 'publish',
    contactFields: [
      { name: 'kind', label: 'What kind of site?', type: 'choice', required: true, options: ['A shop that sells online', 'Food and drink', 'A service or studio', 'An event', 'Something else'] },
      { name: 'template', label: 'Template you liked', type: 'choice', options: ['Ceramics', 'Pantry goods', 'Plant shop', 'Bike workshop', 'Woodworker', 'Candle maker', 'Bakery', 'Coffee roaster', 'Food truck', 'Wine bar', 'Beer hall', 'Florist', 'Barber', 'Photographer', 'Repairs and alterations', 'Night market', 'Workshop or class', 'Launch and waitlist', 'Music night', 'Booster club', 'Shop', 'Studio', 'Portfolio', 'Local business', 'Coming soon', 'Not sure yet'] },
      { name: 'budget', label: 'Budget for building it', type: 'choice', options: ['Not sure yet', 'Under $500', '$500 to $1,500', '$1,500 to $3,000', '$3,000 or more'] },
      { name: 'timeline', label: 'When do you need it?', type: 'choice', options: ['As soon as possible', 'Within a month', '1 to 3 months', 'Just exploring'] },
    ],
    contactButton: 'Send',
    businessKind: 'platform',
    homeTemplate: null,
    footerTagline: 'Websites built for you and hosted, by Left Hand Dev.',
    showcase: true,
    legal: {
      businessName: 'Left Hand Dev',
      supportEmail: 'support@lefthanddev.com',
      mailingAddress: '[Mailing address: city, CA ZIP]',
      damageReportDays: 14,
      inStockShipDays: 3,
      pickupHoldDays: 30,
      siteUrl: 'https://publish.lefthanddev.com',
      updated: 'December 5, 2026',
    },
  },
} as const satisfies Record<string, SiteConfig>;

export type SiteKey = keyof typeof SITES;

export const DEFAULT_SITE: SiteKey = '3d4u';

export function isSiteKey(k: unknown): k is SiteKey {
  return typeof k === 'string' && Object.prototype.hasOwnProperty.call(SITES, k);
}
