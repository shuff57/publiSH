// The site owner's own business details (lib/site-details.ts), as this Worker isolate last read them. No imports on
// purpose: lib/site.ts (publicSite) and lib/legal.ts both read it, and neither may import the other.
//
// Set by the Worker entry on each request and each cron run (never reset to empty first: requests run side by side in
// one isolate, and another request's page must not read the lib/sites.ts value while this one waits for the database),
// and by the save route, so the owner who just saved sees it at once. Another isolate catches up within TTL_MS.

/** The details a site owner may set. Missing key: the lib/sites.ts value stands. */
export interface DetailOverrides {
  businessName?: string;
  supportEmail?: string;
  mailingAddress?: string;
  damageReportDays?: number;
  pickupHoldDays?: number;
  inStockShipDays?: number;
}

export const DETAIL_KEYS = ['businessName', 'supportEmail', 'mailingAddress', 'damageReportDays', 'pickupHoldDays', 'inStockShipDays'] as const;
export type DetailKey = (typeof DETAIL_KEYS)[number];

export interface DetailsCache {
  /** The site this was read for: another site's (a test, or a Worker reused) is never used. */
  site: string;
  values: DetailOverrides;
  /** When it was read (ms). */
  at: number;
}

declare global {
  var __SITE_DETAILS__: DetailsCache | undefined;
}

export const TTL_MS = 60_000;

export function setDetails(site: string, values: DetailOverrides, now = Date.now()): void {
  globalThis.__SITE_DETAILS__ = { site, values, at: now };
}

export function clearDetails(): void {
  globalThis.__SITE_DETAILS__ = undefined;
}

export function cachedDetails(site: string): DetailsCache | null {
  const c = globalThis.__SITE_DETAILS__;
  return c && c.site === site ? c : null;
}

/** The owner's value for one detail on this site, or undefined (use the lib/sites.ts value). */
export function detailOverride<K extends DetailKey>(site: string, key: K): DetailOverrides[K] | undefined {
  return cachedDetails(site)?.values[key];
}
