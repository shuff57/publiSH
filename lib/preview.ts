// An open preview: a staging copy sent to a client before launch (wrangler var PREVIEW = "open").
// Visitors get past the Go Live gate without the real switch being flipped (custom-worker.js), and
// links to what is not set up yet are greyed out and explain themselves (components/PreviewGuard.tsx).
import { hasStripeKeys } from './stripe';
import type { SiteConfig } from './sites';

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

/** What this preview leaves out. Null: not a preview. */
export function previewOff(s: Pick<SiteConfig, 'contactForm' | 'orderBy'>, env: Env = process.env as Env): PreviewOff[] | null {
  if (!isOpenPreview(env)) return null;
  const off: PreviewOff[] = [
    // A preview never collects accounts: they would outlive it.
    { paths: ['/account', '/login', '/signup', '/forgot-password'], title: 'Customer accounts', text: 'Signing in and order history come when the site launches.' },
  ];
  // The policy pages start as the first site's wording; each site's own are written before launch.
  off.push({ paths: ['/shipping', '/returns', '/terms', '/privacy'], title: 'Policies', text: 'Shipping, returns, terms and privacy are written for this business before the site launches.' });
  // An email list collected on a preview would outlive it (app/api/newsletter answers with a note).
  off.push({ paths: [], title: 'Email sign-up', text: 'Joining the email list works once the site launches.' });
  if (!s.contactForm) off.push({ paths: ['/custom'], title: 'The contact form', text: 'The message form is connected when the site launches.' });
  if (!s.orderBy && !(hasStripeKeys() && env.STRIPE_WEBHOOK_SECRET)) {
    off.push({ paths: ['/cart', '/checkout'], title: 'Cart and checkout', text: 'Online payments are switched on when the site launches.' });
  }
  return off;
}

/** The covered entry for a link's path, if it is held back. */
export function offFor(off: PreviewOff[], pathname: string): PreviewOff | null {
  return off.find((o) => o.paths.some((p) => pathname === p || pathname.startsWith(`${p}/`))) ?? null;
}
