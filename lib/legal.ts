// The business details used on the legal pages and in emails, for whichever site this Worker is
// (lib/sites.ts, chosen by the SITE var in lib/site.ts). Read on each use, so LEGAL.siteUrl is always
// the current site's. Server side only: client components get what they need as props.
import { site } from './site';
import type { SiteLegal } from './sites';

export const LEGAL: SiteLegal = new Proxy({} as SiteLegal, {
  get: (_t, k) => (site().legal as unknown as Record<string | symbol, unknown>)[k],
  has: (_t, k) => k in site().legal,
  ownKeys: () => Reflect.ownKeys(site().legal),
  getOwnPropertyDescriptor: (_t, k) => {
    const d = Reflect.getOwnPropertyDescriptor(site().legal, k);
    return d && { ...d, configurable: true };
  },
});

// Shown next to totals in the cart, at checkout and in the order email. Keep it true to the
// code: the total is items plus the shipping shown, and any tax collected is shown before paying.
export const TOTAL_NOTE =
  'Your total is the pieces plus the shipping shown. Any sales tax we collect is shown at checkout before you pay.';
