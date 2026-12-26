// Which site this Worker is (lib/sites.ts). Server side only: the Worker entry (custom-worker.js) sets
// globalThis.__SITE_KEY__ from the `SITE` var (and __SITE_CONFIG__ from `SITE_CONFIG`) on every request and
// cron run; `next dev` and tests read process.env.SITE. Missing means 4U3D, so a Worker without the var
// behaves exactly as before. An unknown value throws: a typo must never quietly serve 4U3D's name and legal
// details on another site.
//
// A site provisioned without a build has no entry in lib/sites.ts. Its Worker carries the whole config as
// JSON in `SITE_CONFIG` (lib/site-config.ts checks it) and `SITE` must equal that config's key. Anything
// wrong with it throws; it never falls back to 4U3D.
// Relative imports only: custom-worker.js bundles this file outside Next.js.
import { DEFAULT_SITE, SITES, isSiteKey, resolveSiteKey, type SiteConfig, type SiteKey } from './sites';
import { parseRuntimeSiteConfig } from './site-config';
import { detailOverride } from './site-details-store';
import { cachedFeatures } from './site-features-store';

declare global {
  var __SITE_KEY__: string | undefined;
  var __SITE_CONFIG__: SiteConfig | undefined;
}

/** Set when setSiteKey rejects its input, so site() keeps throwing instead of falling back to 4U3D. */
const POISON = '\u0000invalid-site';

export function siteKey(): string {
  const given = globalThis.__SITE_KEY__ ?? (typeof process !== 'undefined' ? process.env.SITE : undefined);
  if (given === undefined || given === '') return DEFAULT_SITE;
  if (globalThis.__SITE_CONFIG__?.key === given) return given;
  // A Worker var that still says an old key (SITE = "3d4u") is that site under its current key.
  const raw = resolveSiteKey(given);
  if (!isSiteKey(raw)) throw new Error(`Unknown SITE "${raw === POISON ? '(rejected config)' : raw}". Known: ${Object.keys(SITES).join(', ')}`);
  return raw;
}

/** The site as its config has it (lib/sites.ts or SITE_CONFIG), before anything the owner switched. */
export function configuredSite(): SiteConfig {
  const k = siteKey();
  const runtime = globalThis.__SITE_CONFIG__;
  return runtime && runtime.key === k ? runtime : SITES[k as SiteKey];
}

export function site(): SiteConfig {
  const k = siteKey();
  const config = configuredSite();
  // What the owner switched in Admin → Settings (lib/site-features.ts) wins over the config.
  const { classes, selling } = cachedFeatures(k)?.values ?? {};
  const changesClasses = classes !== undefined && classes !== !!config.classes;
  const sells = selling === true && config.noShop === true;
  if (!changesClasses && !sells) return config;
  return { ...config, ...(changesClasses ? { classes } : {}), ...(sells ? { noShop: undefined } : {}) };
}

/**
 * The site sells, or has sold: a buyer's own pages (a gift card, a quote already sent) stay reachable after selling is
 * switched off.
 */
export function sellsOrSold(): boolean {
  return !configuredSite().noShop || cachedFeatures(siteKey())?.values.selling !== undefined;
}

/**
 * A site provisioned without a build: its config came from SITE_CONFIG (lib/site-config.ts), not lib/sites.ts. publiSH
 * hands off to it like a built-in site with `publishLogin`: `publishLogin` itself stays forbidden in SITE_CONFIG, and
 * the site's own handoff secret, set at setup by the platform, is what lets publiSH in (lib/auth/handoff.ts).
 */
export function isRuntimeSite(): boolean {
  const runtime = globalThis.__SITE_CONFIG__;
  return Boolean(runtime && runtime.key === siteKey());
}

/** Whether publiSH may hand people to this site (with the site's own secret, checked separately). */
export const takesHandoff = (): boolean => Boolean(site().publishLogin) || isRuntimeSite();

/** The site's time zone, for class dates (lib/zoned-time.ts). */
export function siteTimeZone(): string {
  return site().timeZone ?? 'America/Los_Angeles';
}

/**
 * For custom-worker.js: called with env.SITE and env.SITE_CONFIG before anything else runs. Throws on a
 * bad value, and keeps throwing from site() until the next valid call.
 */
export function setSiteKey(raw: unknown, config?: unknown): void {
  const key = typeof raw === 'string' && raw !== '' ? raw : undefined;
  const json = typeof config === 'string' && config.trim() !== '' ? config : undefined;
  globalThis.__SITE_CONFIG__ = undefined;
  try {
    if (json !== undefined) {
      if (key === undefined) throw new Error('SITE_CONFIG is set but SITE is not');
      const cfg = parseRuntimeSiteConfig(json);
      if (cfg.key !== key) throw new Error(`SITE "${key}" does not match SITE_CONFIG key "${cfg.key}"`);
      globalThis.__SITE_CONFIG__ = cfg;
    }
    globalThis.__SITE_KEY__ = key;
    siteKey(); // throws now on an unknown value, not halfway through a page
  } catch (err) {
    globalThis.__SITE_KEY__ = POISON;
    globalThis.__SITE_CONFIG__ = undefined;
    throw err;
  }
}

/** What client components may know about the site (passed down from the root layout). */
export interface PublicSite {
  key: string;
  name: string;
  logo: SiteConfig['logo'];
  wordmark: SiteConfig['wordmark'];
  contactForm: string | null;
  contactFields: SiteConfig['contactFields'];
  contactButton: string;
  supportEmail: string;
  /** Shown where a shipping price would be, while the shop's flat rate is 0 (SiteConfig.shippingNote). */
  shippingNote?: string;
  /** The drop store's look (SiteConfig.storefront). */
  storefront?: 'drop';
  orderBy?: SiteConfig['orderBy'];
  /** Nothing for sale (SiteConfig.noShop). */
  noShop?: true;
  shopWords?: SiteConfig['shopWords'];
  /** Paths another app serves on its address (lib/other-paths.ts): plain links (components/SiteLink.tsx). */
  otherPaths?: string[];
  /** Classes and courses are switched on (lib/classes.ts). */
  classes?: boolean;
}

export function publicSite(): PublicSite {
  const s = site();
  return { key: siteKey(), name: s.name, logo: s.logo, wordmark: s.wordmark, contactForm: s.contactForm, contactFields: s.contactFields, contactButton: s.contactButton ?? 'Send message', supportEmail: detailOverride(siteKey(), 'supportEmail') ?? s.legal.supportEmail, ...(s.orderBy ? { orderBy: s.orderBy } : {}), ...(s.noShop ? { noShop: true as const } : {}), ...(s.shippingNote ? { shippingNote: s.shippingNote } : {}), ...(s.storefront ? { storefront: s.storefront } : {}), ...(s.shopWords ? { shopWords: s.shopWords } : {}), ...(s.classes ? { classes: true } : {}), ...(s.otherPaths?.length ? { otherPaths: s.otherPaths } : {}) };
}
