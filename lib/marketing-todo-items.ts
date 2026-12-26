// The client's own monthly marketing to-do (Admin → Report, "This month"): the items, in one table that every
// side shares. The site works out which apply and which are done (lib/marketing-todo.ts); publiSH gets only item
// ids, ticks and small counts in the signed report answer, and puts the words back from this table (the board's
// progress, the report email's "This month" list). So no free text crosses the wire.
//
// Two items tick themselves (the site can see them, worked out on each load, never stored). The rest the client
// ticks by hand; those ticks are kept per month on the site (marketing_ticks) and a new month starts unticked.
// An item for an add-on or a link the client doesn't have is left out, never shown greyed.
//
// Relative imports only: the report email is built by publiSH's cron.
import { MONTH } from './signed-report';

export type TodoId = 'reviews' | 'checks' | 'gposts' | 'greplies' | 'askreview' | 'hashtag' | 'email';
/**
 * What decides whether an item shows: always, a Google review link set, customers last month (an order or a booking),
 * or an add-on the owner switched on.
 */
export type TodoWhen = 'always' | 'google' | 'customers' | 'hashtag' | 'newsletters';

export interface TodoItem {
  id: TodoId;
  label: string;
  /** One short line on why it helps. */
  why: string;
  /** Where it's done, in the client's admin (or outside it). */
  href: string;
  when: TodoWhen;
  /** Ticked by the site itself. */
  auto: boolean;
}

/** The Google posts item has four small ticks, one a week. */
export const WEEKS = 4;

export const TODO_ITEMS: readonly TodoItem[] = [
  { id: 'reviews', label: 'Reply to new reviews on your site', why: 'A reply shows the next customer that someone reads them.', href: '/admin/reviews', when: 'always', auto: true },
  { id: 'checks', label: 'Nothing to fix in Checks', why: 'Fixes help people and search engines read your pages.', href: '/admin/pages', when: 'always', auto: true },
  { id: 'gposts', label: 'Post on your Google profile', why: 'Aim for one a week: fresh posts help you show up on Maps and search.', href: 'https://business.google.com/', when: 'google', auto: false },
  { id: 'greplies', label: 'Reply to your Google reviews', why: 'Replies are public, and Google counts them.', href: 'https://business.google.com/', when: 'google', auto: false },
  { id: 'askreview', label: 'Ask last month’s customers for a review', why: 'A short note while it’s fresh brings in more reviews than waiting.', href: '/admin/reviews', when: 'customers', auto: false },
  { id: 'hashtag', label: 'Plan your social posts in haSHtag', why: 'A month planned in one sitting keeps your pages from going quiet.', href: 'https://hashtag.lefthanddev.com/', when: 'hashtag', auto: false },
  { id: 'email', label: 'Send an email to your list', why: 'One email a month keeps the people who signed up hearing from you.', href: '/admin/email', when: 'newsletters', auto: false },
];

export const isTodoId = (v: unknown): v is TodoId => TODO_ITEMS.some((i) => i.id === v);
export const todoItem = (id: TodoId) => TODO_ITEMS.find((i) => i.id === id)!;

/** The ids the client ticks by hand, as stored in marketing_ticks: the Google posts item as one tick per week. */
export const HAND_TICKS = ['gpost1', 'gpost2', 'gpost3', 'gpost4', 'greplies', 'askreview', 'hashtag', 'email'] as const;
export type HandTick = (typeof HAND_TICKS)[number];
export const isHandTick = (v: unknown): v is HandTick => (HAND_TICKS as readonly string[]).includes(v as string);
/** The item a stored tick belongs to. */
export const itemOfTick = (t: HandTick): TodoId => (t.startsWith('gpost') ? 'gposts' : (t as TodoId));

/** The add-ons the owner sells (lib/marketing.ts). The site reads its own over a signed request (lib/signed-flags.ts). */
export const ADDONS = ['hashtag', 'newsletters', 'mail', 'seo'] as const;
export type Addon = (typeof ADDONS)[number];
export const isAddon = (v: unknown): v is Addon => (ADDONS as readonly string[]).includes(v as string);

/** What the board says about a site's marketing: private to that site (never in the public status check). */
export interface MarketingFlags {
  addons: Addon[];
  /** The owner switched this client's monthly report off on the board. */
  boardReportOff: boolean;
  /**
   * This client's hourly sends: its owner-set cap (marketing_clients.mail_cap, one of MAIL_CAP_STEPS) or less, its share
   * of the shared newsletter address's budget (lib/marketing.ts mailShare); sent with the add-on on and records green.
   */
  mailCap?: number;
  /** This client's share of the shared newsletter address's DAY budget (lib/marketing.ts mailShare); absent: none given. */
  mailDay?: number;
  /** The UTC hour ('2027-01-10T10') mailCap is for: the site uses it only then. */
  mailHourFor?: string;
  /** The UTC day ('2027-01-10') mailDay is for: the site uses it only then. */
  mailDayFor?: string;
  /**
   * The mail domain whose sending records are all in DNS (lib/site-mail.ts sendingRecordsGreen); absent: none is. The
   * site sends only From an address on exactly this domain, so the From and the records checked are the same domain.
   */
  mailReady?: string;
  /**
   * The site isn't open on the board's ledger (paused, taken down, a trial past its end, a lapsed customer): it sends no
   * newsletters (no mailReady, no share), and Admin → Email says the site is paused rather than blaming the records.
   */
  mailClosed?: boolean;
  /**
   * The board couldn't check this site's sending just now (its ledger, its records or its share couldn't be read): no
   * mailReady and no share, and Admin → Email says it will check again rather than blaming the records.
   */
  mailUnchecked?: boolean;
}

/**
 * A client's default weight for its share of the shared newsletter budget (lib/marketing.ts mailShare), and so the
 * most it sends an hour, until the owner sets another on its cap card. Not a send rate on its own: the share is what it
 * gets (week 1: 25 an hour and 100 a day for ALL clients together).
 */
export const DEFAULT_MAIL_CAP = 200;
/**
 * The caps the owner can set on the board (owner, 2026-12-12). Above 200 a site needs more than one run an hour: the run
 * goes every 5 minutes, at most PER_RUN (200) each (lib/campaign-run.ts), so 2,400 an hour is the ceiling.
 */
export const MAIL_CAP_STEPS = [200, 500, 1000, 2000] as const;
export const isMailCapStep = (n: unknown): n is (typeof MAIL_CAP_STEPS)[number] => (MAIL_CAP_STEPS as readonly unknown[]).includes(n);
/** The highest cap the owner can set, and so the most one site can send in an hour. */
export const MAX_MAIL_CAP = MAIL_CAP_STEPS[MAIL_CAP_STEPS.length - 1];
/**
 * The shared newsletter address's budget, all clients together, an hour and a day, until the owner sets others: week 1
 * of the warm-up (MAIL_WARMUP), the same pair Stalwart enforces on the newsletter IP.
 */
export const DEFAULT_MAIL_BUDGET = 25;
export const DEFAULT_MAIL_DAY_BUDGET = 100;
/** The most the owner can set them to. */
export const MAX_MAIL_BUDGET = 20000;
export const MAX_MAIL_DAY_BUDGET = 200000;
/**
 * The newsletter IP's warm-up, per day and per hour, all clients together (owner, 2026-12-13; lhd-ops
 * phases/phase-3-newsletter-runbook.md §5 "Caps", commit f9545f3). Week 1 is live. After it, the day cap steps
 * 200 → 500 → 1,000 → 2,000 → 5,000; nothing beyond 5,000 a day is decided, and nothing rises on a timer:
 * - each step is its own owner yes, taken only while Google Postmaster and Microsoft SNDS stay green, complaints stay
 *   under 0.1% and hard bounces under 2%;
 * - the day caps are the owner's. The hour caps after week 1 are PLANNED (about 1/4 to 1/8 of the day cap): each is
 *   confirmed in that step's yes, so the board marks them planned;
 * - the board's budget is never above the mail server's (Stalwart's) caps: they are raised together, the server first.
 * Every client stays at 200 an hour (the lowest weight, MAIL_CAP_STEPS) until Step 6: before it no client is at 500 an
 * hour or more. That is the owner's guidance for the cap cards, not enforced here.
 */
export const MAIL_WARMUP: readonly { step: string; day: number; hour: number; live: boolean }[] = [
  { step: 'Week 1', day: 100, hour: 25, live: true },
  { step: 'Step 2', day: 200, hour: 50, live: false },
  { step: 'Step 3', day: 500, hour: 100, live: false },
  { step: 'Step 4', day: 1000, hour: 150, live: false },
  { step: 'Step 5', day: 2000, hour: 300, live: false },
  { step: 'Step 6', day: 5000, hour: 625, live: false },
];
export const NO_FLAGS: MarketingFlags = { addons: [], boardReportOff: false };
/**
 * Every add-on: what the site lists in its signed report answer, so the site never needs its flags to answer publiSH.
 * publiSH keeps only the add-ons it has on for that client (forClient).
 */
export const ALL_ADDONS: MarketingFlags = { addons: [...ADDONS], boardReportOff: false };

/** Whether an item shows for a site. */
export function applies(item: TodoItem, has: { google: boolean; customers: boolean; addons: readonly Addon[] }): boolean {
  if (item.when === 'always') return true;
  if (item.when === 'google') return has.google;
  if (item.when === 'customers') return has.customers;
  return has.addons.includes(item.when);
}

/** One item of a month's list, as the site sends it to publiSH: an id, done or not, and small counts. */
export interface TodoState {
  id: TodoId;
  done: boolean;
  /** Google posts: how many of the four weeks are ticked. Reviews: new this month. Checks: things to fix. */
  count?: number;
}

/** The site's to-do for its current month, in the signed report answer. */
export interface TodoSummary {
  month: string;
  items: TodoState[];
  /** The client switched the monthly report email off on their Admin → Report. */
  reportOff: boolean;
}

export const doneCount = (t: Pick<TodoSummary, 'items'>) => t.items.filter((i) => i.done).length;

/** A site's to-do as publiSH shows and emails it: without the items of add-ons the board doesn't have on for it. */
export function forClient(t: TodoSummary, has: { hashtag: boolean; newsletters: boolean; ownMail: boolean; seo?: boolean }): TodoSummary {
  const on: Addon[] = [...(has.hashtag ? (['hashtag'] as const) : []), ...(has.newsletters ? (['newsletters'] as const) : []), ...(has.ownMail ? (['mail'] as const) : []), ...(has.seo ? (['seo'] as const) : [])];
  return { ...t, items: t.items.filter((i) => applies(todoItem(i.id), { google: true, customers: true, addons: on })) };
}

/** Checks a to-do that came over the wire (publiSH side): known ids once each, booleans, small counts. Else null. */
export function readTodo(raw: unknown): TodoSummary | null {
  const o = raw as Partial<TodoSummary> | null;
  if (!o || typeof o !== 'object' || typeof o.month !== 'string' || !MONTH.test(o.month) || typeof o.reportOff !== 'boolean' || !Array.isArray(o.items)) return null;
  const seen = new Set<string>();
  const items: TodoState[] = [];
  for (const x of o.items.slice(0, TODO_ITEMS.length)) {
    if (!x || !isTodoId(x.id) || seen.has(x.id) || typeof x.done !== 'boolean') return null;
    if (x.count !== undefined && !(Number.isInteger(x.count) && x.count >= 0 && x.count <= 100_000)) return null;
    seen.add(x.id);
    items.push(x.count === undefined ? { id: x.id, done: x.done } : { id: x.id, done: x.done, count: x.count });
  }
  return { month: o.month, items, reportOff: o.reportOff };
}
