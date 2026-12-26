// The client's own monthly marketing to-do, on their site (Admin → Report, "This month"; items in
// lib/marketing-todo-items.ts). Worked out on each load, like Get started's ticks (lib/site-profile-checklist.ts):
// - Ticked by the site: every Guest Book entry from this month that isn't hidden has a reply, and no published
//   page has a `fix`-level Check. Never stored.
// - Ticked by the client: the rest (Google posts and replies, asking last month's customers for a review when there were
//   orders or bookings, the add-ons' items), in marketing_ticks (migration 0085), one row per month and tick. A new month has
//   no rows, so it starts unticked; nothing is carried over and nothing says "you're behind".
// The month is the site's own calendar (its time zone), the same one the report email and the board use.
// Read-only: loading the list (or answering publiSH's signed request for it) never publishes or changes a page.
import { pageChecks } from '@/components/site-sections/checks';
import type { PageDoc } from './builder/types';
import { sharedForVisitors } from './shared-sections';
import { getGoogleReviewLink } from './review-links';
import { localDay, monthSpan } from './monthly-report';
import { SOLD_STATUSES } from './guest-book';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { site, siteTimeZone } from './site';
import { siteReportConnection } from './site-report-connection';
import { fetchOwnFlags } from './signed-flags';
import { fetchSeoMonth } from './signed-seo-report';
import { fetchSearchMonth, type SearchAnswer } from './signed-search-report';
import type { SeoMonth } from './seo-tracking';
import {
  applies,
  HAND_TICKS,
  itemOfTick,
  TODO_ITEMS,
  todoItem,
  WEEKS,
  type HandTick,
  type MarketingFlags,
  type TodoId,
  type TodoState,
  type TodoSummary,
} from './marketing-todo-items';

/** The to-do's month on this site's calendar ("2027-01"). */
export const todoMonth = (now: Date = new Date()) => localDay(now, siteTimeZone()).month;

type Db = D1Database;

/** New reviews this month (not hidden), and how many still have no reply. */
async function reviewState(db: Db, month: string): Promise<{ total: number; unreplied: number }> {
  const { from, next } = monthSpan(month);
  try {
    const r = await db
      .prepare(
        `SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN maker_reply IS NULL OR trim(maker_reply) = '' THEN 1 ELSE 0 END), 0) AS open
           FROM guest_book WHERE hidden = 0 AND created_at >= ? AND created_at < ?`
      )
      .bind(from, next)
      .first<{ n: number; open: number }>();
    return { total: Number(r?.n ?? 0), unreplied: Number(r?.open ?? 0) };
  } catch {
    // No Guest Book table (an older database): no reviews.
    return { total: 0, unreplied: 0 };
  }
}

/**
 * Whether the site had customers last month (on its own calendar): an order that sold, or a class booked. Shows the
 * "Ask last month's customers for a review" item. No orders or bookings table (an older database): none.
 */
export async function hadCustomers(db: Db, now: Date = new Date()): Promise<boolean> {
  const { from, next } = monthSpan(localDay(now, siteTimeZone()).previous);
  const any = async (sql: string) => {
    try {
      return Number((await db.prepare(sql).bind(from, next).first<{ n: number }>())?.n ?? 0) > 0;
    } catch {
      return false;
    }
  };
  const [orders, bookings] = await Promise.all([
    any(`SELECT COUNT(*) AS n FROM orders WHERE status IN ${SOLD_STATUSES} AND created_at >= ? AND created_at < ?`),
    any(`SELECT COUNT(*) AS n FROM bookings WHERE status = 'booked' AND created_at >= ? AND created_at < ?`),
  ]);
  return orders || bookings;
}

/** Things to fix in Checks on every published page, as visitors see it (with its shared sections), and the first page that has one. */
export async function checksState(db: Db): Promise<{ fixes: number; firstKey: string | null }> {
  let rows: { key: string; published: string }[] = [];
  try {
    rows = (await db.prepare('SELECT key, published FROM site_pages WHERE published IS NOT NULL ORDER BY key').all<{ key: string; published: string }>()).results ?? [];
  } catch {
    return { fixes: 0, firstKey: null };
  }
  let fixes = 0;
  let firstKey: string | null = null;
  for (const r of rows) {
    let doc: PageDoc;
    try {
      doc = JSON.parse(r.published) as PageDoc;
      if (!doc || !Array.isArray(doc.sections)) continue;
    } catch {
      continue;
    }
    const n = pageChecks(await sharedForVisitors(db, doc)).filter((c) => c.level === 'fix').length;
    if (n && !firstKey) firstKey = r.key;
    fixes += n;
  }
  return { fixes, firstKey };
}

/** This month's hand ticks. */
export async function readTicks(db: Db, month: string): Promise<Set<HandTick>> {
  try {
    const { results } = await db.prepare('SELECT item FROM marketing_ticks WHERE month = ?').bind(month).all<{ item: string }>();
    return new Set((results ?? []).map((r) => r.item).filter((t): t is HandTick => (HAND_TICKS as readonly string[]).includes(t)));
  } catch {
    return new Set();
  }
}

export async function setTick(db: Db, month: string, tick: HandTick, done: boolean): Promise<void> {
  if (done) await db.prepare('INSERT OR IGNORE INTO marketing_ticks (month, item) VALUES (?, ?)').bind(month, tick).run();
  else await db.prepare('DELETE FROM marketing_ticks WHERE month = ? AND item = ?').bind(month, tick).run();
}

/** The client's own off switch for the monthly report email (none: on). */
export async function clientReportOff(db: Db): Promise<boolean> {
  try {
    return !!(await db.prepare('SELECT report_off FROM marketing_prefs WHERE id = 1').first<{ report_off: number }>())?.report_off;
  } catch {
    return false;
  }
}

export async function setClientReportOff(db: Db, off: boolean): Promise<void> {
  await db
    .prepare(`INSERT INTO marketing_prefs (id, report_off, changed_at) VALUES (1, ?, CURRENT_TIMESTAMP) ON CONFLICT(id) DO UPDATE SET report_off = excluded.report_off, changed_at = CURRENT_TIMESTAMP`)
    .bind(off ? 1 : 0)
    .run();
}

/** One line of the client's list, for Admin → Report. */
export interface TodoLine extends TodoState {
  label: string;
  why: string;
  href: string;
  auto: boolean;
  /** A short word on the state, such as "No new reviews" or "2 things to fix". */
  status?: string;
  /** Google posts: which of the four weeks are ticked. */
  weeks?: boolean[];
  /** Hand-ticked: the tick's stored id (Google posts use `weeks`). */
  tick?: HandTick;
}

export interface ClientTodo {
  month: string;
  lines: TodoLine[];
  reportOff: boolean;
  flags: MarketingFlags;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The client's list for this month: which items apply, which are done, and what the site sees. */
export async function buildTodo(db: Db, now: Date, flags: MarketingFlags): Promise<ClientTodo> {
  const month = todoMonth(now);
  const [google, ticks, reviews, reportOff, customers] = await Promise.all([getGoogleReviewLink(db), readTicks(db, month), reviewState(db, month), clientReportOff(db), hadCustomers(db, now)]);
  const has = { google: !!google, customers, addons: flags.addons };
  const lines: TodoLine[] = [];
  for (const item of TODO_ITEMS) {
    if (!applies(item, has)) continue;
    const base = { id: item.id, label: item.label, why: item.why, href: item.href, auto: item.auto };
    if (item.id === 'reviews') {
      lines.push({
        ...base,
        done: reviews.unreplied === 0,
        count: reviews.total,
        status: reviews.total === 0 ? 'No new reviews' : reviews.unreplied === 0 ? `${plural(reviews.total, 'new review')}, all replied to` : `${plural(reviews.unreplied, 'review')} to reply to`,
      });
    } else if (item.id === 'checks') {
      const c = await checksState(db);
      lines.push({ ...base, done: c.fixes === 0, count: c.fixes, status: c.fixes === 0 ? 'Nothing to fix' : `${plural(c.fixes, 'thing')} to fix`, href: c.firstKey ? `/admin/pages/${encodeURIComponent(c.firstKey)}?panel=checks` : item.href });
    } else if (item.id === 'gposts') {
      const weeks = Array.from({ length: WEEKS }, (_, i) => ticks.has(`gpost${i + 1}` as HandTick));
      const n = weeks.filter(Boolean).length;
      lines.push({ ...base, done: n === WEEKS, count: n, weeks, status: `${n} of ${WEEKS} weeks` });
    } else {
      const tick = item.id as Extract<HandTick, TodoId>;
      lines.push({ ...base, done: ticks.has(tick), tick });
    }
  }
  return { month, lines, reportOff, flags };
}

/** The list as it travels to publiSH in the signed report answer: ids, ticks and counts only. */
export function todoSummary(t: ClientTodo): TodoSummary {
  return { month: t.month, items: t.lines.map((l) => (l.count === undefined ? { id: l.id, done: l.done } : { id: l.id, done: l.done, count: l.count })), reportOff: t.reportOff };
}

/** Whether a hand tick may be set on this site right now: a known tick, for an item the client ticks, that shows here. */
export async function tickAllowed(db: Db, tick: HandTick, flags: MarketingFlags): Promise<boolean> {
  const item = todoItem(itemOfTick(tick));
  return !item.auto && applies(item, { google: !!(await getGoogleReviewLink(db)), customers: await hadCustomers(db), addons: flags.addons });
}

/**
 * This site's own Marketing settings from the board (add-ons, report switch), asked from publiSH over a request signed
 * with the site's report key (lib/signed-flags.ts). No key (or publiSH can't be asked): none switched on.
 */
export async function ownFlags(): Promise<MarketingFlags> {
  let cf: Record<string, unknown> = {};
  try {
    cf = getCloudflareContext().env as unknown as Record<string, unknown>;
  } catch {}
  const env = process.env as Record<string, unknown>;
  const { key, base } = siteReportConnection(cf, env);
  return fetchOwnFlags({ key, siteKey: site().key, base });
}

/**
 * This site's SEO tracking month from publiSH (lib/signed-seo-report.ts), for Admin → Report: asked with the site's
 * report key, like its flags. Null with no key, no month yet, or no signed answer.
 */
export async function ownSeoMonth(month: string, fetcher: typeof fetch = fetch): Promise<SeoMonth | null> {
  let cf: Record<string, unknown> = {};
  try {
    cf = getCloudflareContext().env as unknown as Record<string, unknown>;
  } catch {}
  const env = process.env as Record<string, unknown>;
  const { key: reportKey, base } = siteReportConnection(cf, env);
  return fetchSeoMonth({ reportKey, siteKey: site().key, month, base }, fetcher);
}

/**
 * This site's Google Search Console month from publiSH (lib/signed-search-report.ts), for Admin → Report: asked with
 * the site's report key, whatever its add-ons (Search Console is part of hosting). Not listed with no key or no answer.
 */
export async function ownSearchMonth(month: string, fetcher: typeof fetch = fetch): Promise<SearchAnswer> {
  let cf: Record<string, unknown> = {};
  try {
    cf = getCloudflareContext().env as unknown as Record<string, unknown>;
  } catch {}
  const env = process.env as Record<string, unknown>;
  const { key: reportKey, base } = siteReportConnection(cf, env);
  return fetchSearchMonth({ reportKey, siteKey: site().key, month, base }, fetcher);
}
