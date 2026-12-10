// The business details used on the legal pages and in emails, for whichever site this Worker is
// (lib/sites.ts, chosen by the SITE var in lib/site.ts). Read on each use, so LEGAL.siteUrl is always
// the current site's. Server side only: client components get what they need as props.
import { site } from './site';
import type { SiteLegal } from './sites';
import { siteDomainUrl } from './site-domain';

/**
 * Token mode (the policy picker, lib/policy-convert.ts): while it is on, the site's own details read as
 * {{tokens}} instead of their values, so a copy of a policy keeps "{{supportEmail}}" and picks up a later change.
 * It is on only inside withPolicyTokens, a synchronous call that never awaits, so nothing else (an email, another
 * request) can read LEGAL while it is on.
 */
let tokenMode = false;
const TOKENS: Record<string, string> = {
  businessName: '{{businessName}}',
  supportEmail: '{{supportEmail}}',
  mailingAddress: '{{mailingAddress}}',
  damageReportDays: '{{damageReportDays}}',
  pickupHoldDays: '{{pickupHoldDays}}',
  inStockShipDays: '{{inStockShipDays}}',
  // The pages write LEGAL.siteUrl.replace(/^https:\/\//, ''): the address without https://.
  siteUrl: 'https://{{siteHost}}',
};

export function withPolicyTokens<T>(fn: () => T): T {
  if (tokenMode) throw new Error('policy token mode is already on');
  tokenMode = true;
  try {
    const out = fn();
    if (out instanceof Promise) throw new Error('withPolicyTokens needs a synchronous function: LEGAL is shared while it is on');
    return out;
  } finally {
    tokenMode = false;
  }
}

export const LEGAL: SiteLegal = new Proxy({} as SiteLegal, {
  get: (_t, k) => {
    if (tokenMode && typeof k === 'string' && k in TOKENS) return TOKENS[k];
    // A client site at its own domain (lib/site-domain.ts): the domain is its address on its pages and in its emails.
    // site().legal.siteUrl itself stays the lefthanddev address, which sign-in and the board's signed calls use.
    if (k === 'siteUrl') return siteDomainUrl() ?? site().legal.siteUrl;
    return (site().legal as unknown as Record<string | symbol, unknown>)[k];
  },
  has: (_t, k) => k in site().legal,
  ownKeys: () => Reflect.ownKeys(site().legal),
  getOwnPropertyDescriptor: (_t, k) => {
    const d = Reflect.getOwnPropertyDescriptor(site().legal, k);
    return d && { ...d, ...(k === 'siteUrl' && siteDomainUrl() ? { value: siteDomainUrl() } : {}), configurable: true };
  },
});

// Shown next to totals in the cart, at checkout and in the order email. Keep it true to the
// code: the total is items plus the shipping shown, and any tax collected is shown before paying.
export const TOTAL_NOTE =
  'Your total is the pieces plus the shipping shown. Any sales tax we collect is shown at checkout before you pay.';

/**
 * Shipping and Returns describe orders paid on the site. A site that takes orders by message or phone
 * (SiteConfig.orderBy) has neither page: its Terms say how ordering works instead. Nor does a site with
 * nothing for sale (SiteConfig.noShop).
 */
export const ORDER_POLICY_PATHS = ['/shipping', '/returns'];
/** The site sells something: a cart, or orders by message. False for a club or a nonprofit (SiteConfig.noShop). */
export const hasShop = (s: { noShop?: unknown } = site()) => !s.noShop;
export const hasOrderPolicies = (s: { orderBy?: unknown; noShop?: unknown } = site()) => !s.orderBy && hasShop(s);
