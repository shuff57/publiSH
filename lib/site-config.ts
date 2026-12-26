// A site provisioned without a build: its SiteConfig arrives as JSON in the Worker's SITE_CONFIG var instead
// of being an entry in lib/sites.ts. This file only checks it. Fail closed: anything wrong throws, so a
// bad config can never serve another site's name and legal details. A config can never take the place of a
// built-in site (SITES), and it can't carry the platform-only fields (showcase, publishLogin, previousHosts, publicDomain, and a built-in site's
// previousKeys, stableKey and adminGroup: another site's old key, derivation key or admin group must never be claimed),
// nor storefront, contactIntro and shippingNote (a drop store is set up in lib/sites.ts).
// Relative imports only: custom-worker.js bundles this file outside Next.js.
import { SITES, type ContactField, type OrderBy, type PreviewHomes, type SiteConfig, type SiteLegal } from './sites';
import { isBusinessKind } from './privacy-kinds';

/** One Worker variable holds 5 KB at most (Cloudflare). A config near this size should move to the database. */
export const SITE_CONFIG_MAX_BYTES = 4500;

/** Same rule scripts/new-site.mjs checkKey() uses: keys become Worker, database and bucket names. */
const KEY_RE = /^[a-z][a-z0-9-]{1,30}[a-z0-9]$/;

/**
 * Names a site key may never take. A key becomes the Worker `<key>-staging`, the database `<key>-staging` and
 * the address `<key>.lefthanddev.com`, so these would land on publiSH's own staging (`publish-staging`) or on
 * addresses Left Hand Dev already runs. Cheap to reserve now; renaming a live client's address later is not.
 */
export const RESERVED_SITE_KEYS: ReadonlySet<string> = new Set([
  'publish', 'showcase', 'lefthanddev', 'lhd', 'login', 'contact', 'mail', 'webmail', 'smtp', 'imap', 'cloud', 'drive', 'www', 'api',
  'admin', 'auth', 'autoconfig', 'autodiscover', 'mta-sts', 'demo', 'status', 'support', 'staging', 'platform',
  // Names every JavaScript object already has: a site key is looked up in plain objects, so these never become one
  // (#101 review: a "Constructor" site took down publiSH's login).
  'constructor', 'prototype', 'tostring', 'valueof', 'hasownproperty', 'isprototypeof', 'propertyisenumerable', 'tolocalestring',
  // Old keys of built-in sites (lib/sites.ts previousKeys): they still name that site, so no new site may take one.
  '3d4u',
]);

/** True for a key that is safe to become a Worker, database and bucket name (not checked against built-in sites). */
export function isSafeSiteKey(key: unknown): key is string {
  return typeof key === 'string' && KEY_RE.test(key) && !key.includes('--') && !RESERVED_SITE_KEYS.has(key) && !key.endsWith('-staging');
}

/**
 * The Home templates a provisioned site may start from: the keys in components/site-sections/templates.ts
 * (a test keeps them equal). Null is refused: it means 4U3D's own built-in Home page.
 */
export const RUNTIME_TEMPLATE_KEYS: readonly string[] = [
  'kiln', 'workbench', 'pantry', 'greenhouse', 'spoke', 'grain', 'candles', 'bakery', 'roastery', 'streetfood', 'winebar', 'beerhall',
  'florist', 'barber', 'photographer', 'mend', 'hoops', 'tutor', 'calculator', 'nightmarket', 'workshop', 'launch', 'gignight', 'boosters',
  'shop', 'studio', 'portfolio', 'local', 'soon',
];

/** Top-level and legal keys a config may carry. Any other key is refused, so a new SiteConfig field can never be silently dropped. */
const TOP_KEYS = new Set([
  'key', 'name', 'description', 'logo', 'wordmark', 'emailFrom', 'emailTagline', 'contactForm', 'contactFields', 'contactButton', 'contactPath',
  'contactCopy', 'contactServiceNote', 'businessKind', 'aiCredits', 'homeTemplate', 'footerTagline', 'shopWords', 'orderBy', 'legal', 'photoTone', 'classes', 'timeZone', 'stageFromBoard', 'noShop', 'previewHomes',
]);
const LEGAL_KEYS = new Set(['businessName', 'supportEmail', 'mailingAddress', 'damageReportDays', 'inStockShipDays', 'pickupHoldDays', 'siteUrl', 'updated', 'termsUpdated', 'formAnswers']);

const FORBIDDEN = ['showcase', 'publishLogin', 'previousHosts', 'icons', 'publicDomain', 'otherPaths', 'previousKeys', 'stableKey', 'adminGroup'] as const;

const fail = (msg: string): never => {
  throw new Error(`Bad SITE_CONFIG: ${msg}`);
};
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown, field: string): string => (typeof v === 'string' && v.trim() !== '' ? v : fail(`${field} must be a non-empty string`));
const num = (v: unknown, field: string): number =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 10000 ? v : fail(`${field} must be a number`);
const email = (v: unknown, field: string): string => {
  const s = str(v, field);
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) ? s : fail(`${field} must be an email address`);
};

const cache = new Map<string, SiteConfig>();

/** Parse and check one SITE_CONFIG value. Returns a fresh object holding only the known fields. */
export function parseRuntimeSiteConfig(raw: string): SiteConfig {
  const hit = cache.get(raw);
  if (hit) return hit;
  if (new TextEncoder().encode(raw).length > SITE_CONFIG_MAX_BYTES) fail(`over ${SITE_CONFIG_MAX_BYTES} bytes`);
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return fail('not valid JSON');
  }
  if (!isObj(v)) return fail('must be a JSON object');
  for (const f of FORBIDDEN) if (f in v) fail(`${f} is not allowed on a provisioned site`);
  for (const k of Object.keys(v)) if (!TOP_KEYS.has(k)) fail(`unknown field "${k}"`);

  const key = str(v.key, 'key');
  if (Object.prototype.hasOwnProperty.call(SITES, key)) fail(`key "${key}" is a built-in site`);
  if (!isSafeSiteKey(key)) fail('key is not a safe site key');

  if (v.logo !== null || v.wordmark !== null) fail('logo and wordmark must be null (images are not provisioned yet)');
  const businessKind = v.businessKind;
  if (!isBusinessKind(businessKind)) return fail('businessKind must be shops, food, services or events');
  if (!Array.isArray(v.contactFields)) fail('contactFields must be a list');
  const contactFields = (v.contactFields as unknown[]).map((f, i) => {
    if (!isObj(f)) return fail(`contactFields[${i}] must be an object`);
    return f as unknown as ContactField;
  });
  // Another site's lhd-contact entry would deliver this site's enquiries to that site's owner.
  if (v.contactForm !== null && v.contactForm !== key) fail('contactForm must be null or this site\'s own key');
  // Null would mean 4U3D's built-in Home page.
  if (typeof v.homeTemplate !== 'string' || !RUNTIME_TEMPLATE_KEYS.includes(v.homeTemplate)) fail('homeTemplate must be one of the template keys');
  // 'menu' is 4U3D's wording alone.
  if (v.shopWords !== undefined && v.shopWords !== 'food') fail('shopWords may only be food');
  if (v.contactButton !== undefined) str(v.contactButton, 'contactButton');
  // A fixed list (lib/contact-path.ts): /custom is the default, so only /contact is ever written.
  if (v.contactPath !== undefined && v.contactPath !== '/contact') fail('contactPath may only be /contact');
  if (v.contactCopy !== undefined && typeof v.contactCopy !== 'boolean') fail('contactCopy must be true or false');
  if (v.contactServiceNote !== undefined && typeof v.contactServiceNote !== 'boolean') fail('contactServiceNote must be true or false');
  if (v.aiCredits !== undefined) num(v.aiCredits, 'aiCredits');
  if (v.photoTone !== undefined && v.photoTone !== 'moody') fail('photoTone must be moody');
  if (v.classes !== undefined && typeof v.classes !== 'boolean') fail('classes must be true or false');
  // Its stage (preview, trial, live) is chosen on publiSH's owner board; the Worker needs STAGE_FROM = "publish"
  // too (scripts/provision-site.ts sets both). Only ever true.
  if (v.stageFromBoard !== undefined && v.stageFromBoard !== true) fail('stageFromBoard must be true');
  // Nothing for sale (lib/legal.ts hasShop). Only ever true.
  if (v.noShop !== undefined && v.noShop !== true) fail('noShop must be true');
  // Two homes on a preview (lib/preview-home.ts): two short labels and a page address.
  let previewHomes: PreviewHomes | undefined;
  if (v.previewHomes !== undefined) {
    const raw = v.previewHomes;
    const h: Record<string, unknown> = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : fail('previewHomes must be an object');
    const extra = Object.keys(h).filter((k) => !['main', 'alt', 'altSlug'].includes(k));
    if (extra.length) fail(`previewHomes has unknown keys: ${extra.join(', ')}`);
    const label = (x: unknown, f: string) => {
      const t = str(x, f);
      return t.length <= 20 ? t : fail(`${f} must be at most 20 characters`);
    };
    const altSlug = str(h.altSlug, 'previewHomes.altSlug');
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(altSlug) || altSlug.length > 60) fail('previewHomes.altSlug must be a page address like home-classic');
    previewHomes = { main: label(h.main, 'previewHomes.main'), alt: label(h.alt, 'previewHomes.alt'), altSlug };
  }
  if (v.timeZone !== undefined) {
    const tz = str(v.timeZone, 'timeZone');
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: tz });
    } catch {
      fail('timeZone must be an IANA name such as America/Los_Angeles');
    }
  }

  if (!isObj(v.emailFrom)) fail('emailFrom must be an object');
  const emailFrom = { email: email((v.emailFrom as Record<string, unknown>).email, 'emailFrom.email'), name: str((v.emailFrom as Record<string, unknown>).name, 'emailFrom.name') };

  let orderBy: OrderBy | undefined;
  if (v.orderBy !== undefined) {
    if (!isObj(v.orderBy)) fail('orderBy must be an object');
    const o = v.orderBy as Record<string, unknown>;
    const href = str(o.href, 'orderBy.href');
    if (!/^(https:\/\/|mailto:|\/)/.test(href)) fail('orderBy.href must be https, mailto or a page on the site');
    orderBy = { label: str(o.label, 'orderBy.label'), href, note: str(o.note, 'orderBy.note') };
  }

  if (!isObj(v.legal)) fail('legal must be an object');
  const l = v.legal as Record<string, unknown>;
  for (const k of Object.keys(l)) if (!LEGAL_KEYS.has(k)) fail(`unknown legal field "${k}"`);
  const siteUrl = str(l.siteUrl, 'legal.siteUrl');
  if (!/^https:\/\/[^/\s]+$/.test(siteUrl)) fail('legal.siteUrl must be an https origin with no path');
  const legal: SiteLegal = {
    businessName: str(l.businessName, 'legal.businessName'),
    supportEmail: email(l.supportEmail, 'legal.supportEmail'),
    mailingAddress: str(l.mailingAddress, 'legal.mailingAddress'),
    damageReportDays: num(l.damageReportDays, 'legal.damageReportDays'),
    inStockShipDays: num(l.inStockShipDays, 'legal.inStockShipDays'),
    pickupHoldDays: num(l.pickupHoldDays, 'legal.pickupHoldDays'),
    siteUrl,
    updated: str(l.updated, 'legal.updated'),
    ...(l.termsUpdated !== undefined ? { termsUpdated: str(l.termsUpdated, 'legal.termsUpdated') } : {}),
    ...(l.formAnswers !== undefined ? { formAnswers: str(l.formAnswers, 'legal.formAnswers') } : {}),
  };

  const cfg: SiteConfig = {
    key,
    name: str(v.name, 'name'),
    description: str(v.description, 'description'),
    logo: null,
    wordmark: null,
    emailFrom,
    emailTagline: str(v.emailTagline, 'emailTagline'),
    contactForm: v.contactForm === key ? key : null,
    contactFields,
    ...(v.contactButton !== undefined ? { contactButton: v.contactButton as string } : {}),
    ...(v.contactPath === '/contact' ? { contactPath: '/contact' as const } : {}),
    ...(v.contactCopy !== undefined ? { contactCopy: v.contactCopy as boolean } : {}),
    ...(v.contactServiceNote !== undefined ? { contactServiceNote: v.contactServiceNote as boolean } : {}),
    businessKind,
    ...(v.aiCredits !== undefined ? { aiCredits: v.aiCredits as number } : {}),
    ...(v.photoTone !== undefined ? { photoTone: 'moody' as const } : {}),
    ...(v.classes !== undefined ? { classes: v.classes as boolean } : {}),
    ...(v.timeZone !== undefined ? { timeZone: v.timeZone as string } : {}),
    ...(v.stageFromBoard === true ? { stageFromBoard: true as const } : {}),
    ...(v.noShop === true ? { noShop: true as const } : {}),
    ...(previewHomes ? { previewHomes } : {}),
    homeTemplate: v.homeTemplate as string,
    footerTagline: str(v.footerTagline, 'footerTagline'),
    ...(v.shopWords !== undefined ? { shopWords: 'food' as const } : {}),
    ...(orderBy ? { orderBy } : {}),
    legal,
  };
  cache.clear(); // one config per Worker: never hold more than the current one
  cache.set(raw, cfg);
  return cfg;
}
