// Made-up client sites for tests of platform behaviour that sits behind a site flag: a trial whose stage is
// chosen on the owner board, orders by message, classes, a restaurant's food words, a club with nothing for
// sale, two preview homes. Platform tests use these instead of a real client's entry, so they keep working
// when clients come and go (and in the public copy, which has no client sites).
//
// Importing this file adds them to SITES for that test file only (vitest runs each file in its own module
// graph). Keep it out of files that check every site against wrangler.toml: these have no wrangler env.
// Checks of a real client's own settings live in __tests__/client-sites.test.ts.
import { SITES, type SiteConfig } from '@/lib/sites';
import { stagingUrl } from '@/lib/publish-owner-sites';

const host = (key: string) => new URL(stagingUrl(key)).host;

/** A candle shop on a free trial: orders by message, classes, its own subdomain (it moved off workers.dev). */
const testcandles: SiteConfig = {
  key: 'testcandles',
  name: 'Test Candle Co',
  description: 'Soy candles poured in small batches, and candle-making workshops.',
  logo: null,
  wordmark: null,
  emailFrom: { email: 'orders@lefthanddev.com', name: 'Test Candle Co' },
  emailTagline: 'Soy candles, poured in small batches',
  contactForm: null,
  contactFields: [],
  businessKind: 'shops',
  orderBy: { label: 'Message us on Instagram to order', href: 'https://ig.me/m/testcandleco', note: 'Orders are taken by direct message. Payment and pickup are sorted out there.' },
  previousHosts: [host('testcandles')],
  classes: true,
  homeTemplate: 'candles',
  stageFromBoard: true,
  footerTagline: 'Soy candles, poured in small batches',
  legal: {
    businessName: 'Test Candle Co',
    supportEmail: 'hello@testcandles.example',
    mailingAddress: '[Mailing address: city, CA ZIP]',
    damageReportDays: 14,
    inStockShipDays: 3,
    pickupHoldDays: 30,
    siteUrl: 'https://testcandles.lefthanddev.com',
    updated: 'December 8, 2026',
    termsUpdated: 'December 10, 2026',
  },
};

/** A restaurant: the menu's food words, orders by phone, a real-looking address. */
const testdiner: SiteConfig = {
  key: 'testdiner',
  name: 'Test Beer Garden',
  description: 'A German restaurant and beer garden: schnitzel, sausages and potato pancakes made from scratch.',
  logo: null,
  wordmark: null,
  emailFrom: { email: 'orders@lefthanddev.com', name: 'Test Beer Garden' },
  emailTagline: 'German restaurant and beer garden',
  contactForm: null,
  contactFields: [],
  businessKind: 'food',
  shopWords: 'food',
  orderBy: { label: 'Call to order: (555) 010-0199', href: 'tel:+15550100199', note: 'Pickup and dine-in orders are taken by phone.' },
  previousHosts: [host('testdiner')],
  homeTemplate: 'beerhall',
  stageFromBoard: true,
  footerTagline: 'German restaurant and beer garden',
  legal: {
    businessName: 'Test Beer Garden',
    supportEmail: 'hello@testdiner.example',
    mailingAddress: '1 Test Street, Testville, CA 95000',
    damageReportDays: 14,
    inStockShipDays: 3,
    pickupHoldDays: 30,
    siteUrl: 'https://testdiner.lefthanddev.com',
    updated: 'December 8, 2026',
    termsUpdated: 'December 10, 2026',
  },
};

/** A booster club: nothing for sale, two homes on its preview, no terms date of its own. */
const testclub: SiteConfig = {
  key: 'testclub',
  name: 'Test Valley Ag Boosters',
  description: 'Parents, alumni and neighbors supporting a high school agriculture program.',
  logo: null,
  wordmark: null,
  emailFrom: { email: 'orders@lefthanddev.com', name: 'Test Valley Ag Boosters' },
  emailTagline: 'Supporting the Test Valley ag program',
  contactForm: null,
  contactFields: [],
  businessKind: 'events',
  homeTemplate: 'boosters',
  stageFromBoard: true,
  previousHosts: [host('testclub')],
  noShop: true,
  previewHomes: { main: 'Farm', alt: 'Classic', altSlug: 'home-classic' },
  footerTagline: 'Supporting the Test Valley ag program',
  legal: {
    businessName: 'Test Valley Ag Boosters',
    supportEmail: 'hello@testclub.example',
    mailingAddress: '[Mailing address: city, CA ZIP]',
    damageReportDays: 14,
    inStockShipDays: 3,
    pickupHoldDays: 30,
    siteUrl: 'https://testclub.lefthanddev.com',
    updated: 'December 9, 2026',
  },
};

export const TEST_SITES = { testcandles, testdiner, testclub };
export type TestSiteKey = keyof typeof TEST_SITES;

for (const [key, cfg] of Object.entries(TEST_SITES)) {
  if (key in SITES && (SITES as Record<string, SiteConfig>)[key] !== cfg) throw new Error(`test site "${key}" clashes with a real site`);
  (SITES as Record<string, SiteConfig>)[key] = cfg;
}

/**
 * Their rows on publiSH's owner board (hosted_sites, migration 0063), as a client site's preview starts:
 * the candle shop with an editor address, the restaurant without one. Run after the migrations.
 */
export const TEST_LEDGER_SQL = `
INSERT OR IGNORE INTO hosted_sites (site_key, client, editor_email, status) VALUES ('testcandles', 'Test Candle Co', 'testcandles@preview.lefthanddev.com', 'preview');
INSERT OR IGNORE INTO hosted_sites (site_key, client, status) VALUES ('testdiner', 'Test Beer Garden (Sam & Alex)', 'preview');
`;
