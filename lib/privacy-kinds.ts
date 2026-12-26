// The privacy policy's wording for each kind of business (decided 2026-12-07: the platform owner
// writes the policies; every hosted site is handed the one for its kind, filled in with its own
// details). The kind follows the Home page's template (components/site-sections/templates.ts): a
// template from "Food and drink" switches the site's policy to the food wording when Home is
// published (app/api/admin/pages/[key], lib/privacy-policy.ts). Before any template is published a
// site uses its lib/sites.ts `businessKind`.
//
// The kind only changes WORDS. Which parts show (the contact form, its copy in the admin, Google
// sign-in, the email list, class bookings) follows what the site really has, because every site runs
// the same build with the same checkout, accounts and reviews (app/privacy/page.tsx). Never describe
// something here the platform doesn't collect (no tickets or health details; bookings only in the part
// that shows while the site has classes, lib/classes-policy.ts).
//
// Plain data with no imports, so lib/sites.ts and client components can read it.

export type BusinessKind = 'shops' | 'food' | 'services' | 'events';
/** publiSH's own site (lib/sites.ts showcase) has its own policy. */
export type PolicyKind = BusinessKind | 'platform';

export const BUSINESS_KINDS: readonly BusinessKind[] = ['shops', 'food', 'services', 'events'];

export const isBusinessKind = (k: unknown): k is BusinessKind => typeof k === 'string' && (BUSINESS_KINDS as readonly string[]).includes(k);

export interface PolicyWording {
  /** As the owner reads it (the editor's note when a template switches it). */
  label: string;
  /**
   * When this policy's words last changed (YYYY-MM-DD). Change it with the words, and for a change to
   * a part every kind shares, change it on every kind. A site that switched kind later shows that date.
   */
  updated: string;
  /** "Orders:" after the address: what was ordered and the note. */
  orderWhat: string;
  /** The contact form's heading in "What we collect". */
  formHeading: string;
  /** The link text to the form (/custom). */
  formLink: string;
  /** "The site's copy of a message sent through ___ is deleted after...". */
  formName: string;
  /** "How we use it", in full. */
  howWeUse: string;
  /** What an order is made of, in "order records (___, options, totals...)" and "Orders and their ___". */
  items: string;
}

export const POLICY_WORDING: Record<BusinessKind, PolicyWording> = {
  shops: {
    label: 'shops and makers',
    updated: '2026-12-12',
    orderWhat: 'what you ordered (the options and any personalized text you typed), your note with the order',
    formHeading: 'Questions and custom orders',
    formLink: 'our contact page',
    formName: 'the contact form',
    howWeUse:
      'To pack and send your order or hand it over, email you about it, answer your questions, run accounts, prevent fraud, and meet tax and legal obligations.',
    items: 'items',
  },
  food: {
    label: 'food and drink',
    updated: '2026-12-12',
    orderWhat: 'what you ordered (the options and any personalized text you typed), your note with the order',
    formHeading: 'Questions and special orders',
    formLink: 'our contact page',
    formName: 'the contact form',
    howWeUse:
      'To prepare your order and hand it over or send it, email you about it, answer questions and special orders, run accounts, prevent fraud, and meet tax and legal obligations.',
    items: 'items',
  },
  services: {
    label: 'services and studios',
    updated: '2026-12-12',
    orderWhat: 'what you ordered (the options and any personalized text you typed), your note with the order',
    formHeading: 'Enquiries and quotes',
    formLink: 'our contact page',
    formName: 'the contact form',
    howWeUse:
      'To carry out the work you ordered and send or hand over anything that comes with it, email you about it, answer enquiries and questions, run accounts, prevent fraud, and meet tax and legal obligations.',
    items: 'items',
  },
  events: {
    label: 'events',
    updated: '2026-12-12',
    orderWhat: 'what you ordered (the options and any personalized text you typed), your note with the order',
    formHeading: 'Questions about an event',
    formLink: 'our contact page',
    formName: 'the contact form',
    howWeUse:
      'To run the event, send or hold what you ordered, email you about it, answer your questions, run accounts, prevent fraud, and meet tax and legal obligations.',
    items: 'items',
  },
};

/**
 * A shop on 4U3D's menu words (SiteConfig.shopWords 'menu'): a maker's pieces, bespoke and repair
 * requests. 4U3D's own policy, word for word (__tests__/fixtures/privacy-4u3d.txt). 2026-12-12: the Guest Book part
 * (review email days, "Don't ask me again") changed on every kind, so every kind's date moved.
 */
export const MAKER_WORDING: PolicyWording = {
  label: 'shops and makers',
  updated: '2026-12-12',
  orderWhat: 'the pieces you chose (finish, size and any personalized text you typed), your note to the maker',
  formHeading: 'Bespoke and repair requests',
  formLink: 'Bespoke',
  formName: 'the bespoke request form',
  howWeUse:
    'To make, ship or hand over your order, email you about it, answer bespoke and repair requests and questions, run accounts, prevent fraud, and meet tax and legal obligations.',
  items: 'pieces',
};

/** The words this site's policy uses: its kind's, or the maker's for a shop on the menu words. */
export function policyWording(kind: BusinessKind, shopWords?: string): PolicyWording {
  return kind === 'shops' && shopWords === 'menu' ? MAKER_WORDING : POLICY_WORDING[kind];
}

/** publiSH's own policy (app/privacy/page.tsx PlatformPrivacy). */
// 2026-12-13: AI training crawlers are kept away by default, per site, and always on publiSH's makers pages. Also
// 2026-12-13 (owner): DataForSEO listed under "Who we share it with" (SEO tracking on sale, PR #157).
export const PLATFORM_POLICY_UPDATED = '2026-12-13';

/**
 * When the email list's part last changed (2026-12-12: send records keep the address 90 days, the mail server named, the
 * no-tracking line; also customer tools 2: an email may go to part of the list). 2026-12-13: the Email newsletters
 * add-on went on sale, so those lines (our mail server named, no tracking, send records) now switch on per site. A part
 * that shows only on some sites, so it moves the date only where it shows (components/policies/PrivacyBody.tsx), not
 * every kind's.
 */
export const MAIL_PART_UPDATED = '2026-12-13';

/**
 * Who sends the list's emails where the site sends them itself (the Email newsletters add-on with a sender set up):
 * named in "Who we share it with". The owner's sender decision (2026-12-12): Left Hand Dev's own shared mail server,
 * from an address it uses only for newsletters. If newsletters ever go through an outside relay (the spec's fallback),
 * this line must change, and MAIL_PART_UPDATED with it.
 */
export const OWN_MAIL_SERVER = 'Our own mail server, run by Left Hand Dev, our host';

/** When the part on try-it tests (two versions of part of a page, lib/try-tests.ts) was added: on every site's policy. */
export const TRY_PART_UPDATED = '2026-12-12';
/** Product reviews written on a drop shop's product pages (lib/reviews.ts): only those sites' policy takes this date. */
export const PRODUCT_REVIEWS_PART_UPDATED = '2026-12-21';

/** The class passes part (components/policies/PrivacyBody.tsx, lib/class-passes.ts) was last written on this day. */
export const PASS_PART_UPDATED = '2026-12-13';

/** The back-in-stock alerts part (drop stores only, lib/stock-notifications.ts) was last written on this day. */
export const RESTOCK_PART_UPDATED = '2026-12-21';
/** When the part on a drop store's own contact form (app/api/contact) was added: on those sites' policies only. */
export const CONTACT_PART_UPDATED = '2026-12-21';

/** "2026-12-07" -> "December 7, 2026", the way the legal pages write dates. */
export function policyDate(iso: string): string {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  return d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

/**
 * The date a site's policy shows: its words' date, or a later day the policy changed for this site:
 * the day it switched to these words, or the day a part such as the email list appeared or went.
 */
export function policyUpdated(w: PolicyWording, switchedAt: string | null, ...alsoChanged: (string | null)[]): string {
  let latest = w.updated;
  for (const at of [switchedAt, ...alsoChanged]) {
    const day = at?.slice(0, 10) ?? '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(day) && day > latest) latest = day;
  }
  return policyDate(latest);
}
