// What hosting costs (decided 2026-12-05, shown on publiSH's Pricing page and charged by the subscription
// link the owner's board makes). One place, so the page and the link can never say different prices.
// Whole US dollars; the yearly price is ten months, which the Pricing page calls "save two months".

export type HostingPlan = 'site' | 'shop';
export type Interval = 'month' | 'year';

export const HOSTING_MONTHLY: Record<HostingPlan, number> = { site: 19, shop: 39 };
export const HOSTING_NAME: Record<HostingPlan, string> = { site: 'Site', shop: 'Shop' };

/** Price in whole dollars for a plan and billing interval. */
export const hostingPrice = (plan: HostingPlan, interval: Interval): number => HOSTING_MONTHLY[plan] * (interval === 'year' ? 10 : 1);
