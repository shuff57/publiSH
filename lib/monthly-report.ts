// A site's monthly report (marketing plan, Phase 0): last month in numbers, built from the site's own
// database. Shown in its admin (Admin → Report) and sent, signed, to publiSH (app/api/publish/report), which
// emails it to the client on the 1st with a short "This month" list from their to-do (lib/marketing-todo.ts).
// Aggregate numbers only: no names, no email addresses, no messages, nothing about a visitor. Search Console
// numbers come later (Phase 1).
import { SOLD_STATUSES } from './guest-book';
import { readSources, readViewsBetween } from './page-views';
import { MONTH } from './signed-report';
import { readTodo, type TodoSummary } from './marketing-todo-items';

export interface MonthlyReport {
  /** "2027-01". */
  month: string;
  visits: {
    total: number;
    pages: { path: string; views: number }[];
    sites: { name: string; visits: number }[];
    campaigns: { source: string; medium: string; campaign: string; visits: number }[];
  };
  /** People new to Contacts this month: first seen through an order, a message, an email sign-up or a booking. */
  newContacts: number;
  /** Email-list sign-ups confirmed this month. */
  signups: number;
  orders: { count: number; revenue: number };
  bookings: { count: number; seats: number };
  /** Guest Book reviews written this month, and review requests that went out. */
  reviews: { count: number; average: number | null; asked: number };
  /** The client's to-do for the site's current month (ids, ticks, counts); absent from a site without it. */
  todo?: TodoSummary;
}

/** The first day and the last day of a month ("2027-01" → "2027-01-01", "2027-01-31"). */
export function monthSpan(month: string): { from: string; to: string; next: string } {
  const m = MONTH.exec(month);
  if (!m) throw new Error('A month looks like 2027-01.');
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  const next = mo === 12 ? `${y + 1}-01-01` : `${y}-${String(mo + 1).padStart(2, '0')}-01`;
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, '0')}`, next };
}

/** The month before `now`'s, as "YYYY-MM" (UTC). */
export function previousMonth(now: Date = new Date()): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** The calendar day and month at `now` in `timeZone` (the owner's clock, for "on the 1st"). */
export function localDay(now: Date, timeZone: string): { month: string; day: number; previous: string } {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now).map((p) => [p.type, p.value]));
  const y = Number(parts.year);
  const m = Number(parts.month);
  const prev = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
  return { month: `${y}-${String(m).padStart(2, '0')}`, day: Number(parts.day), previous: prev };
}

type Db = D1Database;
async function one<T>(db: Db, sql: string, ...binds: unknown[]): Promise<T | null> {
  try {
    return await db.prepare(sql).bind(...binds).first<T>();
  } catch {
    // A table a site doesn't have yet (an older database) reads as nothing.
    return null;
  }
}

export async function buildReport(db: Db, month: string): Promise<MonthlyReport> {
  const { from, to, next } = monthSpan(month);
  // Timestamps are stored as "YYYY-MM-DD HH:MM:SS" (UTC): in the month means from <= t < next.
  const inMonth = (col: string) => `${col} >= '${from}' AND ${col} < '${next}'`;
  const [views, sources, contacts, signups, orders, bookings, reviews, asked] = await Promise.all([
    readViewsBetween(db, from, to),
    readSources(db, from, to),
    one<{ n: number }>(
      db,
      `SELECT COUNT(*) AS n FROM (
         SELECT email, MIN(at) AS first FROM (
           SELECT lower(trim(c.email)) AS email, o.created_at AS at FROM orders o JOIN customers c ON c.id = o.customer_id WHERE o.status <> 'pending_payment'
           UNION ALL SELECT lower(trim(email)), created_at FROM contact_messages
           UNION ALL SELECT lower(trim(email)), confirmed_at FROM newsletter_subscribers WHERE confirmed_at IS NOT NULL
           UNION ALL SELECT lower(trim(email)), created_at FROM bookings WHERE status <> 'pending_payment'
         ) WHERE email NOT LIKE '%@deleted.invalid' GROUP BY email
       ) WHERE ${inMonth('first')}`
    ),
    one<{ n: number }>(db, `SELECT COUNT(*) AS n FROM newsletter_subscribers WHERE ${inMonth('confirmed_at')}`),
    one<{ n: number; total: number }>(db, `SELECT COUNT(*) AS n, COALESCE(SUM(total_amount), 0) AS total FROM orders WHERE status IN ${SOLD_STATUSES} AND ${inMonth('created_at')}`),
    one<{ n: number; seats: number }>(db, `SELECT COUNT(*) AS n, COALESCE(SUM(seats), 0) AS seats FROM bookings WHERE status = 'booked' AND ${inMonth('created_at')}`),
    one<{ n: number; avg: number | null }>(db, `SELECT COUNT(*) AS n, AVG(rating) AS avg FROM guest_book WHERE ${inMonth('created_at')}`),
    one<{ n: number }>(db, `SELECT COUNT(*) AS n FROM email_log WHERE kind IN ('review_request', 'review_request_class', 'review_link') AND success = 1 AND ${inMonth('created_at')}`),
  ]);
  const n = (v: unknown) => Number(v ?? 0) || 0;
  return {
    month,
    visits: { total: views.total, pages: views.pages, sites: sources.sites, campaigns: sources.campaigns },
    newContacts: n(contacts?.n),
    signups: n(signups?.n),
    orders: { count: n(orders?.n), revenue: Math.round(n(orders?.total) * 100) / 100 },
    bookings: { count: n(bookings?.n), seats: n(bookings?.seats) },
    reviews: { count: n(reviews?.n), average: reviews?.avg == null ? null : Math.round(Number(reviews.avg) * 10) / 10, asked: n(asked?.n) },
  };
}

/** Checks a report that came over the wire (publiSH side): numbers where numbers belong, short words elsewhere. */
export function readReport(raw: unknown, month: string): MonthlyReport | null {
  const o = raw as MonthlyReport | null;
  const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
  const word = (v: unknown) => typeof v === 'string' && v.length <= 200;
  if (!o || o.month !== month || !o.visits || !num(o.visits.total) || !num(o.newContacts) || !num(o.signups)) return null;
  if (!o.orders || !num(o.orders.count) || !num(o.orders.revenue) || !o.bookings || !num(o.bookings.count) || !num(o.bookings.seats)) return null;
  if (!o.reviews || !num(o.reviews.count) || !num(o.reviews.asked) || !(o.reviews.average === null || num(o.reviews.average))) return null;
  const list = <T,>(v: unknown, ok: (x: T) => boolean) => (Array.isArray(v) ? (v as T[]).slice(0, 20).filter(ok) : []);
  // Only the known parts are kept: anything else the answer carried is dropped. A to-do that doesn't read
  // cleanly is dropped too (the numbers still count).
  const todo = o.todo === undefined ? null : readTodo(o.todo);
  return {
    ...(todo ? { todo } : {}),
    month,
    newContacts: o.newContacts,
    signups: o.signups,
    orders: { count: o.orders.count, revenue: o.orders.revenue },
    bookings: { count: o.bookings.count, seats: o.bookings.seats },
    reviews: { count: o.reviews.count, average: o.reviews.average, asked: o.reviews.asked },
    visits: {
      total: o.visits.total,
      pages: list<{ path: string; views: number }>(o.visits.pages, (x) => word(x?.path) && num(x?.views)),
      sites: list<{ name: string; visits: number }>(o.visits.sites, (x) => word(x?.name) && num(x?.visits)),
      campaigns: list<{ source: string; medium: string; campaign: string; visits: number }>(o.visits.campaigns, (x) => word(x?.source) && word(x?.medium) && word(x?.campaign) && num(x?.visits)),
    },
  };
}

/** "January 2027". */
export function monthName(month: string): string {
  const { from } = monthSpan(month);
  return new Date(`${from}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}
