// The features a site owner has switched on or off (lib/site-features.ts), as this Worker isolate last read them.
// No imports on purpose: lib/site.ts reads it, and it must not import lib/site.ts back.
//
// Set by the Worker entry on each request and cron run, and by the save route, like the owner's business details
// (lib/site-details-store.ts). Admin and shopping requests read it fresh; other isolates catch up within
// FEATURES_TTL_MS.

/** Missing key: the site's config (lib/sites.ts or SITE_CONFIG) stands. */
export interface FeatureOverrides {
  classes?: boolean;
  /** Selling, on a site whose config has nothing for sale (noShop). Present once it has ever been switched. */
  selling?: boolean;
}

export interface FeaturesCache {
  /** The site this was read for: another site's (a test, or a Worker reused) is never used. */
  site: string;
  values: FeatureOverrides;
  /** When it was read (ms). */
  at: number;
}

declare global {
  var __SITE_FEATURES__: FeaturesCache | undefined;
}

export const FEATURES_TTL_MS = 60_000;

export function setFeatures(site: string, values: FeatureOverrides, now = Date.now()): void {
  globalThis.__SITE_FEATURES__ = { site, values, at: now };
}

export function clearFeatures(): void {
  globalThis.__SITE_FEATURES__ = undefined;
}

export function cachedFeatures(site: string): FeaturesCache | null {
  const c = globalThis.__SITE_FEATURES__;
  return c && c.site === site ? c : null;
}
