// The ready-made policy pages as blocks, for "Make my own copy" in Admin → Policies (slice 2 of
// docs/policy-picker-design.md). The words come from the same body components the public pages render
// (components/policies/*), converted in token mode: the site's own details stay as {{tokens}}.
import { MakerReturns, ShopReturns } from '@/components/policies/ReturnsBody';
import { MakerTerms, ShopTerms } from '@/components/policies/TermsBody';
import { PrivacyBody, loadPrivacyData } from '@/components/policies/PrivacyBody';
import { ShippingBody } from '@/components/policies/ShippingBody';
import { getSettings } from '@/lib/catalog';
import { LEGAL, hasOrderPolicies, withPolicyTokens } from '@/lib/legal';
import { loadSiteDetails } from '@/lib/site-details';
import { shopWords } from '@/lib/shop-words';
import { site } from '@/lib/site';
import { isDropStore } from '@/lib/storefront';
import { elementToBlocks } from './policy-convert';
import type { Block, PolicyPage, TokenValues } from './policy-blocks';
import { policyWording, type BusinessKind } from './privacy-kinds';
import { getSitePolicy } from './privacy-policy';

/** Does this site have the page (Returns and Shipping need a checkout)? */
export const hasPolicyPage = (page: PolicyPage) => page === 'privacy' || page === 'terms' || hasOrderPolicies();

/** Parts of the site that a policy describes: a copy made before one existed does not mention it. */
export const FEATURE_LABELS = {
  contactForm: 'a contact form',
  contactCopy: 'a copy of contact messages in your admin',
  google: 'Google sign-in',
  lhd: 'LeftHandDev sign-in',
  emailList: 'an email list',
  classes: 'class bookings',
  pickup: 'local pickup',
} as const;
export type Feature = keyof typeof FEATURE_LABELS;

export interface ReadyMade {
  blocks: Block[];
  /** The pack the wording was taken from. */
  kind: BusinessKind;
  /** When the ready-made words last changed (YYYY-MM-DD). */
  date: string;
  features: Feature[];
}

/** 'December 10, 2026' or 'YYYY-MM-DD' as YYYY-MM-DD. */
function isoDay(s: string): string {
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const t = Date.parse(`${s} 00:00:00 UTC`);
  return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : '1970-01-01';
}

/** The date the ready-made words of a page last changed, for the "the ready-made version changed" notice. */
export function readyMadeDate(page: PolicyPage, kind: BusinessKind): string {
  if (page === 'privacy') return policyWording(kind, site().shopWords).updated;
  return isoDay((page === 'terms' && LEGAL.termsUpdated) || LEGAL.updated);
}

/** What the site has that the policy words describe, right now. */
export async function currentFeatures(db: D1Database): Promise<Feature[]> {
  const { listPolicy } = await import('./newsletter');
  const { classesPolicy } = await import('./classes-policy');
  const { isLhdAuthEnabled } = await import('./auth/lefthanddev');
  const [list, classes, settings] = await Promise.all([listPolicy(db), classesPolicy(db, !!site().classes), hasOrderPolicies() ? getSettings(db) : null]);
  const ownForm = isDropStore(site());
  const form = Boolean(site().contactForm) || ownForm;
  const out: Feature[] = [];
  if (form) out.push('contactForm');
  if (ownForm || (form && site().contactCopy === true)) out.push('contactCopy');
  if (process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET) out.push('google');
  if (isLhdAuthEnabled()) out.push('lhd');
  if (list.on) out.push('emailList');
  if (classes.on) out.push('classes');
  if (settings?.pickupEnabled) out.push('pickup');
  return out;
}

/** The ready-made page as blocks, for the pack the site shows now. */
export async function readyMadeBlocks(db: D1Database, page: PolicyPage): Promise<ReadyMade> {
  const policy = await getSitePolicy(db);
  const kind = policy.kind;
  const features = await currentFeatures(db);
  const maker = site().shopWords === 'menu';
  // Everything that needs the database is read here; what follows is one synchronous call.
  const privacy = page === 'privacy' ? await loadPrivacyData(db, policy, null) : null;
  const shipping = page === 'shipping' ? await getSettings(db) : null;
  const pickup = shipping?.pickupEnabled ?? false;
  // Shipping quoted after the order: the copy must not say the charge is shown at checkout.
  const quoted = Boolean(site().shippingNote) && shipping?.shippingFlat === 0;
  const items = shopWords(site()).items[1];
  const blocks = withPolicyTokens(() =>
    elementToBlocks(
      page === 'privacy'
        ? PrivacyBody(privacy!)
        : page === 'terms'
          ? maker ? MakerTerms() : ShopTerms({ kind, preview: false })
          : page === 'returns'
            ? maker ? MakerReturns() : ShopReturns()
            : ShippingBody({ maker, items, rate: '{{shippingRate}}', pickupEnabled: pickup, pickupNote: '{{pickupNote}}', quoted })
    )
  );
  return { blocks, kind, date: readyMadeDate(page, kind), features };
}

/** The details a page fills its tokens with, from the live site and settings. */
export async function tokenValues(db: D1Database): Promise<TokenValues> {
  await loadSiteDetails(db);
  const { shippingRate } = await import('@/components/policies/ShippingBody');
  const settings = hasOrderPolicies() ? await getSettings(db) : null;
  const unset = (v: string) => (v.startsWith('[') ? '' : v);
  return {
    businessName: LEGAL.businessName,
    supportEmail: LEGAL.supportEmail,
    siteHost: LEGAL.siteUrl.replace(/^https:\/\//, ''),
    mailingAddress: unset(LEGAL.mailingAddress),
    damageReportDays: String(LEGAL.damageReportDays),
    pickupHoldDays: String(LEGAL.pickupHoldDays),
    inStockShipDays: String(LEGAL.inStockShipDays),
    shippingRate: settings ? shippingRate(settings, Boolean(site().shippingNote)) : '',
    pickupNote: settings?.pickupNote ?? '',
  };
}
