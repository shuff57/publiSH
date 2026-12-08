// Which site this Worker is (lib/sites.ts). Server side only: the Worker entry (custom-worker.js) sets
// globalThis.__SITE_KEY__ from the `SITE` var on every request and cron run; `next dev` and tests read
// process.env.SITE. Missing means 4U3D, so a Worker without the var behaves exactly as before. An
// unknown value throws: a typo must never quietly serve 4U3D's name and legal details on another site.
// Relative imports only: custom-worker.js bundles this file outside Next.js.
import { DEFAULT_SITE, SITES, isSiteKey, type SiteConfig, type SiteKey } from './sites';

declare global {
  var __SITE_KEY__: string | undefined;
}

export function siteKey(): SiteKey {
  const raw = globalThis.__SITE_KEY__ ?? (typeof process !== 'undefined' ? process.env.SITE : undefined);
  if (raw === undefined || raw === '') return DEFAULT_SITE;
  if (!isSiteKey(raw)) throw new Error(`Unknown SITE "${raw}". Known: ${Object.keys(SITES).join(', ')}`);
  return raw;
}

export function site(): SiteConfig {
  return SITES[siteKey()];
}

/** For custom-worker.js: called with env.SITE before anything else runs. */
export function setSiteKey(raw: unknown): void {
  globalThis.__SITE_KEY__ = typeof raw === 'string' && raw !== '' ? raw : undefined;
  siteKey(); // throws now on an unknown value, not halfway through a page
}

/** What client components may know about the site (passed down from the root layout). */
export interface PublicSite {
  key: SiteKey;
  name: string;
  logo: SiteConfig['logo'];
  wordmark: SiteConfig['wordmark'];
  contactForm: string | null;
  contactFields: SiteConfig['contactFields'];
  contactButton: string;
  supportEmail: string;
  orderBy?: SiteConfig['orderBy'];
  shopWords?: SiteConfig['shopWords'];
}

export function publicSite(): PublicSite {
  const s = site();
  return { key: siteKey(), name: s.name, logo: s.logo, wordmark: s.wordmark, contactForm: s.contactForm, contactFields: s.contactFields, contactButton: s.contactButton ?? 'Send message', supportEmail: s.legal.supportEmail, ...(s.orderBy ? { orderBy: s.orderBy } : {}), ...(s.shopWords ? { shopWords: s.shopWords } : {}) };
}
