// What a site owner agrees to when they switch selling on (Admin → Settings). Built from the same numbers the
// Pricing page and billing use, so the words can't say a different price. Change the version whenever they change:
// an acceptance is only taken for the words the owner was shown.
import { HOSTING_MONTHLY } from './hosting-plans';
import { salesBandsText, SHOP_SHARE_SALES } from './sales-share';

export const SELLING_TERMS_VERSION = '2026-12-25';

export function sellingTerms(): string[] {
  return [
    `Your plan changes from Site to Shop. The monthly price stays $${HOSTING_MONTHLY.shop}, with no extra one-time charge for switching.`,
    `publiSH takes a share of your shop’s card sales: ${salesBandsText()}. The share starts again each month. Stripe charges its card fees separately.`,
    // The same words as Admin → Settings uses for what a sale is (lib/sales-share.ts), so the two can't disagree.
    SHOP_SHARE_SALES,
    'Orders you arrange by email carry no share.',
    'Switching this on does not set up card payments. Left Hand Dev does that with you first.',
  ];
}
