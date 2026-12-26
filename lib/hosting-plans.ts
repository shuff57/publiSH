// What hosting costs (decided 2026-12-05, shown on publiSH's Pricing page and charged by the subscription
// link the owner's board makes). One place, so the page and the link can never say different prices.
// Whole US dollars; the yearly price is ten months, which the Pricing page calls "save two months".

export type HostingPlan = 'site' | 'shop';
export type Interval = 'month' | 'year';

// Decided 2026-12-19: Shop is $19 a month PLUS a banded share of the shop's own sales (SALES_BANDS, lib/sales-share.ts:
// the Makers market's schedule), taken as a Stripe application fee on each sale; a refund gives back exactly the share on the goods refunded.
// Site is $19 and takes nothing from sales (it sells nothing). Before that, Shop was a flat $39 a month.
//
// So HOSTING_MONTHLY is the monthly price ONLY: the share of sales is not in it and is never billed on the
// subscription. Changing a number here changes what a NEW subscription link charges (lib/billing-stripe.ts
// createSubscriptionLink makes its price inline from this, each time) and what the board and pages say. It does not touch
// a subscription that already exists: Stripe keeps its own price on it, and "Apply new prices" (lib/billing-addons.ts)
// only moves ADD-ON items. A client who subscribed to Shop at $39 stays at $39 until the owner changes that one
// subscription item in Stripe at their renewal (docs/pricing-change-notice.md).
export const HOSTING_MONTHLY: Record<HostingPlan, number> = { site: 19, shop: 19 };
export const HOSTING_NAME: Record<HostingPlan, string> = { site: 'Site', shop: 'Shop' };

/** The monthly price as the board and plain lists say it: a Shop's share of sales is part of its price, so it is named. */
export const planMonthlyLabel = (plan: HostingPlan): string => `$${HOSTING_MONTHLY[plan]} a month${plan === 'shop' ? ' plus a share of sales' : ''}`;

/** Months a yearly price covers the cost of: a year is ten months ("save two months"), for hosting and monthly add-ons alike. */
export const YEARLY_MONTHS = 10;

/** Price in whole dollars for a plan and billing interval. */
export const hostingPrice = (plan: HostingPlan, interval: Interval): number => HOSTING_MONTHLY[plan] * (interval === 'year' ? YEARLY_MONTHS : 1);

// One-time setup and the add-ons (decided 2026-12-10 on a $35/h basis: flat prices, so a beginner knows the fee
// before the call). Shown on the Pricing page and in the hosting terms; the board's setup note suggests them.
// Billing still takes the amount the owner types for the setup invoice: these are not Stripe prices.

/** One-time setup fee for each plan, in whole dollars. */
export const SETUP_FEE: Record<HostingPlan, number> = { site: 45, shop: 65 };

export type AddOn = 'google' | 'hashtag' | 'newsletters' | 'mail' | 'seo';

/** The optional extras: a one-time setup price and, where it runs on our servers, a monthly price (whole dollars). */
/** (`satisfies`, so the board's minutes log (lib/marketing.ts) can read haSHtag's and the mail server's monthly price as plain numbers.) */
export const ADD_ONS = {
  google: { name: 'Google profile help', setup: 15, monthly: null },
  hashtag: { name: 'haSHtag', setup: 35, monthly: 5 },
  // Campaigns and automatic emails, through our shared mail server's newsletter-only address (owner, 2026-12-12).
  newsletters: { name: 'Email newsletters', setup: 15, monthly: 3 },
  // Only for keeping a client's mailboxes on a server of their own; their newsletters still go the shared way.
  mail: { name: 'Own mail server', setup: 35, monthly: 10 },
  // Monthly Google rankings for up to 10 phrases and one competitor, keyword ideas at setup and a monthly site audit, from
  // our own openSEO with DataForSEO's data (owner, 2026-12-12; docs/research/seo-gaps-spec.md section 5). DataForSEO's
  // cost is about $0.35-0.40 a client a month (0667b160, 2026-12-12), so $5 covers it.
  seo: { name: 'SEO tracking', setup: 15, monthly: 5 },
} satisfies Record<AddOn, { name: string; setup: number; monthly: number | null }>;

/**
 * Whether an add-on can be bought yet. Until it can, the Pricing page shows it as "Coming soon" with its price, and the
 * board can't switch it on (owner, 2026-12-11). Email newsletters: FOR SALE since 2026-12-13 (the owner's yes). The
 * shared server's newsletter IP was warmed with Phase 3's recipe (lhd-ops phases/phase-3-newsletter-runbook.md, week 1
 * at 25 an hour and 100 a day, MAIL_WARMUP in lib/marketing-todo-items.ts) and the Gmail seed test passed on it on
 * 2026-12-13 (the runbook's §4 seed send). Each client still sends only once its sending records are green
 * (lib/site-mail.ts). The own mail server: not offered until a client's mailboxes can move to a server of their own.
 */
// haSHtag too (owner, 2026-12-11): the app is live, but no channel is proven end to end yet (Bluesky, then one Meta
// path, then a client onboarding runbook; 0667b160 / LHD Phase 13). Flip it when those are done.
// SEO tracking enables billing for selected clients and shows their rankings in Admin -> Report and the monthly email.
// Those reports show a pending message until the monthly openSEO job sends results to app/api/publish/seo-results.
// Get started shows PHRASES_MAX_SEO phrase boxes (lib/seo-phrase-boxes.ts).
/**
 * What a monthly add-on costs on a plan billed each `interval`, in whole dollars (null: one-time only). On a yearly plan
 * it is billed yearly at YEARLY_MONTHS months' price, like hosting (owner, 2026-12-12): Stripe bills every item of one
 * subscription on the same interval.
 */
export const addOnPrice = (a: AddOn, interval: Interval): number | null => {
  const m = ADD_ONS[a].monthly;
  return m === null ? null : m * (interval === 'year' ? YEARLY_MONTHS : 1);
};

export const ADD_ON_READY: Record<AddOn, boolean> = { google: true, hashtag: false, newsletters: true, mail: false, seo: true };
