// The Pricing page's lists (owner, 2026-12-12): what every plan includes, the add-ons grouped by goal with the ready
// ones first, and one example total. Pure data and functions, so the page (PlanTable.tsx, publish-pages.ts) and the
// tests read the same thing. Every price comes from lib/hosting-plans.ts.
import { ADD_ONS, ADD_ON_READY, HOSTING_MONTHLY, HOSTING_NAME, SETUP_FEE, type AddOn, type HostingPlan } from '@/lib/hosting-plans';
import { SALES_BANDS, bandPercent, dollarsText, salesFeeCents } from '@/lib/sales-share';
export { salesBandsText, SHOP_SHARE_TIMING as SALES_SHARE_HOW } from '@/lib/sales-share';

// The Shop plan's share of sales (owner, 2026-12-19). Every number comes from lib/sales-share.ts (the same bands the
// Makers market charges, lib/market-shop.ts) and lib/hosting-plans.ts, so no page can say different ones.

/** A shorter form for a line of its own: "4% of the first $1,000 a month, less above that". */
export function salesShareShort(): string {
  const [a] = SALES_BANDS;
  return `${bandPercent(a.basisPoints)} of the first ${dollarsText(a.upToCents)} a month, less above that`;
}

export interface SalesShareExample {
  salesCents: number;
  /** What each band charged, in the page's words, for the bands the sales reach. */
  parts: { text: string; feeCents: number }[];
  feeCents: number;
  planDollars: number;
  totalCents: number;
  text: string;
}

/** A simple month of completed sales. A monthly total alone cannot reconstruct the fees on overlapping orders. */
export function salesShareExample(salesCents = 50_000): SalesShareExample {
  const parts: { text: string; feeCents: number }[] = [];
  let from = 0;
  SALES_BANDS.forEach((band, i) => {
    const amount = Math.min(salesCents, band.upToCents) - from;
    if (amount > 0) {
      const feeCents = salesFeeCents(from + amount) - salesFeeCents(from);
      const where = i === 0 ? `the first ${dollarsText(amount)}` : band.upToCents === Infinity ? `the ${dollarsText(amount)} above ${dollarsText(from)}` : `the next ${dollarsText(amount)}`;
      parts.push({ text: `${bandPercent(band.basisPoints)} of ${where} is ${dollarsText(feeCents)}`, feeCents });
    }
    from = band.upToCents;
  });
  const feeCents = salesFeeCents(salesCents);
  const planDollars = HOSTING_MONTHLY.shop;
  const totalCents = planDollars * 100 + feeCents;
  const detail = parts.length ? ` (${parts.map((p) => p.text).join(', and ')})` : '';
  const text = `Suppose a shop has ${dollarsText(salesCents)} in eligible sales in a month with no refunds or overlapping checkouts. It pays ${dollarsText(planDollars * 100)} for the plan plus ${dollarsText(feeCents)} of sales share${detail}. That comes to ${dollarsText(totalCents)} in total before Stripe’s card fees.`;
  return { salesCents, parts, feeCents, planDollars, totalCents, text };
}

/** Card fees are separate from the share. */
export const SALES_SHARE_STRIPE = 'Card fees go to Stripe directly, at Stripe’s standard rates, on top of this.';
/** The Site plan has no share of sales. */
export const SITE_TAKES_NOTHING = 'The Site plan takes nothing from sales.';

export interface Included {
  text: string;
  /**
   * Shown after the item: "shops" where only sites with a checkout have it (lib/legal.ts hasOrderPolicies); "on request"
   * for what is included at no extra cost but switched on per site when a client asks (owner, 2026-12-12).
   */
  note?: 'shops' | 'on request';
}

/**
 * What every plan includes, in short groups. Only what is live on every site (merged at or before the last all-sites
 * deploy): nothing waiting on a deploy, off by default, or sold as an add-on; a per-site switch only with "on request".
 * Each item names the code it relies on, so the list stays honest: when that code moves or turns off, change the item.
 * Left out on purpose: AI-suggested descriptions (Ask AI is off unless a site's aiCredits is set, lib/ai/credits.ts),
 * share buttons (#91, off by default), product feeds (#94) and SEO tracking (an add-on).
 */
export const EVERY_PLAN_INCLUDES: { title: string; items: Included[] }[] = [
  {
    title: 'Get found',
    items: [
      // components/site-sections/checks.ts, shown in the page editor (PageEditor.tsx).
      { text: 'Checks on every page' },
      // Admin → Get started (components/admin-ui/GetStarted.tsx, lib/site-profile.ts phrases), PR #86. On a live site the
      // menu hides Get started; the page editor's "Your answers" panel links to it ("Change the answers", PageEditor.tsx).
      { text: 'Your search phrases' },
      // lib/search-preview.ts, in Page settings (PageEditor.tsx), PR #86.
      { text: 'A Google result preview' },
      // Admin → Report (app/(admin)/admin/report, lib/monthly-report.ts) and the email on the 1st.
      { text: 'A monthly report' },
    ],
  },
  {
    title: 'Keep customers',
    items: [
      // The Newsletter section (components/site-sections/NewsletterForm.tsx, app/api/newsletter) with confirm and leave links.
      { text: 'An email sign-up list' },
      // Admin → Contacts (app/(admin)/admin/contacts, lib/contacts.ts): messages, statuses and notes.
      { text: 'Contacts, with notes' },
    ],
  },
  {
    title: 'Sell and book',
    items: [
      // Admin → Discounts (app/(admin)/admin/discounts), in the menu only where lib/legal.ts hasOrderPolicies.
      { text: 'Discount codes', note: 'shops' },
      // lib/classes.ts, /classes, Admin → Classes; reminders lib/class-reminders.ts, waitlists app/api/classes/waitlist.
      // Switched on per site (lib/sites.ts `classes`), hence "on request".
      { text: 'Class bookings, with reminders and waitlists', note: 'on request' },
    ],
  },
  {
    title: 'Share',
    items: [
      // Page settings → Share picture: the picture link previews show (PageEditor.tsx; app/api/admin/pages/[key]/settings).
      // Not the share buttons (#91), which are off by default.
      { text: 'Share pictures' },
      // The Links starter page (components/site-sections/defaults.ts STARTERS 'links').
      { text: 'A Links page for your bio' },
    ],
  },
];

/** One line per item, for a Columns section's text (it keeps line breaks). */
export const includedText = (items: Included[]) => items.map((i) => (i.note ? `${i.text} (${i.note})` : i.text)).join('\n');

/** The add-ons by goal (owner, 2026-12-12). Every add-on is in exactly one group. */
export const ADD_ON_GROUPS: { title: string; addOns: AddOn[] }[] = [
  { title: 'Get found', addOns: ['google', 'seo'] },
  { title: 'Keep in touch', addOns: ['newsletters'] },
  { title: 'Social', addOns: ['hashtag'] },
  { title: 'Privacy', addOns: ['mail'] },
];

/**
 * The groups as the page lists them: within a group, ready add-ons before "Coming soon" ones; groups with a ready
 * add-on before groups without; and among those, groups that are all ready before groups that are part Coming soon, so
 * a Coming soon add-on never sits between two on sale where it can be helped (Email newsletters on sale, 2026-12-13:
 * Keep in touch, then Get found with SEO tracking still Coming soon; since SEO tracking went on sale too, Get found and
 * Keep in touch are both all ready, so the owner's order holds). Otherwise the order above is kept (Array.prototype.sort
 * is stable).
 */
export function addOnGroups(ready: Record<AddOn, boolean> = ADD_ON_READY) {
  const rank = (a: AddOn) => (ready[a] ? 0 : 1);
  const first = (g: { addOns: AddOn[] }) => Math.min(...g.addOns.map(rank));
  const last = (g: { addOns: AddOn[] }) => Math.max(...g.addOns.map(rank));
  return ADD_ON_GROUPS.map((g) => ({ title: g.title, addOns: [...g.addOns].sort((a, b) => rank(a) - rank(b)) })).sort(
    (a, b) => first(a) - first(b) || last(a) - last(b)
  );
}

/** Every add-on in page order: the order addOnGroups gives, flattened. */
export const addOnOrder = (ready: Record<AddOn, boolean> = ADD_ON_READY) => addOnGroups(ready).flatMap((g) => g.addOns);

export interface PricingExample {
  plan: HostingPlan;
  addOn: AddOn | null;
  monthly: number;
  oneTime: number;
  text: string;
}

/**
 * One example total, from lib/hosting-plans.ts only. It uses only a ready add-on (owner, 2026-12-12): the first in page
 * order with a monthly price, so the example shows both kinds of charge, else the first ready one (a one-time add-on
 * still counts). With no add-on ready, it shows the plan and its setup only.
 */
export function pricingExample(ready: Record<AddOn, boolean> = ADD_ON_READY, plan: HostingPlan = 'shop'): PricingExample {
  const order = addOnOrder(ready).filter((a) => ready[a]);
  const addOn = order.find((a) => ADD_ONS[a].monthly !== null) ?? order[0] ?? null;
  const monthly = HOSTING_MONTHLY[plan] + (addOn ? (ADD_ONS[addOn].monthly ?? 0) : 0);
  const oneTime = SETUP_FEE[plan] + (addOn ? ADD_ONS[addOn].setup : 0);
  const what = `a ${HOSTING_NAME[plan].toLowerCase()}${addOn ? ` with ${ADD_ONS[addOn].name}` : ''}`;
  // A shop's share of its sales is on top of `monthly` (it depends on what the shop sells), so the example says so.
  const share = plan === 'shop' ? ', plus a share of its sales' : '';
  return { plan, addOn, monthly, oneTime, text: `For example, ${what}: $${monthly} a month${share}, plus $${oneTime} one time for setup.` };
}
