// An open preview: a staging copy sent to a client before launch (wrangler var PREVIEW = "open").
// Visitors get past the Go Live gate without the real switch being flipped (custom-worker.js), and
// links to what is not set up yet are greyed out and explain themselves (components/PreviewGuard.tsx).
import { hasStripeKeys } from './stripe';
import type { SiteConfig } from './sites';
import { isDropStore } from './storefront';

type Env = Record<string, string | undefined>;

export interface PreviewOff {
  /** Paths it covers: a link to one of these, or below one, is held back. */
  paths: string[];
  /** What it is, as a heading. */
  title: string;
  /** One line on when it comes. */
  text: string;
}

/** The client's preview login (scripts/preview-owner.ts): a username only, it receives no mail. */
export function previewEmail(key: string): string {
  return `${key}@preview.lefthanddev.com`;
}

export function isOpenPreview(env: Env = process.env as Env): boolean {
  return env.PREVIEW === 'open';
}

/**
 * A free-trial site (wrangler var TRIAL = "live" on an open preview): live and findable, with the same
 * limits as any preview. Search engines may index it, its privacy page is on, and visits are counted
 * (lib/page-views.ts). Without TRIAL a preview stays hidden from search.
 */
export function isTrial(env: Env = process.env as Env): boolean {
  return isOpenPreview(env) && env.TRIAL === 'live';
}

/** What this preview leaves out. Null: not a preview. */
export function previewOff(s: Pick<SiteConfig, 'contactForm' | 'orderBy' | 'classes' | 'noShop'>, env: Env = process.env as Env): PreviewOff[] | null {
  if (!isOpenPreview(env)) return null;
  const off: PreviewOff[] = [
    // A preview never collects accounts: they would outlive it.
    { paths: ['/account', '/login', '/signup', '/forgot-password'], title: 'Customer accounts', text: 'Signing in and order history come when the site launches.' },
  ];
  // The policy pages start as the first site's wording; each site's own are written before launch. A trial
  // shows the privacy page (its wording follows the kind of business, lib/privacy-kinds.ts) and holds back
  // the rest, which are still the first site's. A site that takes orders by message has no Shipping or
  // Returns page (lib/legal.ts hasOrderPolicies).
  const trial = isTrial(env);
  // Always at least two (terms and accessibility), so the sentence is always plural.
  const shop = !s.orderBy && !s.noShop;
  const words = [...(shop ? ['shipping', 'returns'] : []), 'terms', ...(trial ? [] : ['privacy']), 'accessibility'];
  const list = `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
  off.push({
    paths: ['/shipping', '/returns', '/terms', ...(trial ? [] : ['/privacy']), '/accessibility'],
    title: 'Policies',
    text: `${list[0].toUpperCase()}${list.slice(1)} are written for this business before the site launches.`,
  });
  // An email list collected on a preview would outlive it (app/api/newsletter answers with a note).
  off.push({ paths: [], title: 'Email sign-up', text: 'Joining the email list works once the site launches.' });
  // Bookings made on a preview would outlive it (app/api/classes/book answers with a note).
  if (s.classes) off.push({ paths: [], title: 'Booking classes', text: 'Classes show here; booking a seat works once the site launches.' });
  // A drop store's own form (app/api/contact): the page shows, and sending answers with a note.
  if (isDropStore(s)) off.push({ paths: [], title: 'The contact form', text: 'Sending a message works once the site launches.' });
  else if (!s.contactForm) off.push({ paths: ['/custom'], title: 'The contact form', text: 'The message form is connected when the site launches.' });
  if (shop && !(hasStripeKeys() && env.STRIPE_WEBHOOK_SECRET)) {
    off.push({ paths: ['/cart', '/checkout'], title: 'Cart and checkout', text: 'Online payments are switched on when the site launches.' });
  }
  return off;
}

/** The covered entry for a link's path, if it is held back. */
export function offFor(off: PreviewOff[], pathname: string): PreviewOff | null {
  return off.find((o) => o.paths.some((p) => pathname === p || pathname.startsWith(`${p}/`))) ?? null;
}
