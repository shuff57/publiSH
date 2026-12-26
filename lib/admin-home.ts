// What Admin → Home shows a site's owner: the newest messages, the next classes and who is coming, orders to pack and
// how much is on sale. Reads only; each part that can't be read is left out rather than taking the page down.
import { countToAnswer, listThreads, waitingFirst } from './contact-replies';
import { ageInDays, countUnshipped } from './admin-orders';
import { hasShop } from './legal';

/** "Edit my site" opens Home's editor at once, as the site builders people know do; other pages are a press away in it. */
export const EDIT_SITE = '/admin/pages/home';

export interface HomeMessage { key: string; name: string; text: string; at: string; /** Whole days since they first wrote without an answer. */ days: number }
export interface HomeClass { classId: number; name: string; startsAt: string; endsAt: string; coming: number; seats: number }
export interface OwnerHome {
  /** How many people wait for an answer. */
  toAnswer: number;
  /** The newest of them, with what they wrote last. */
  messages: HomeMessage[];
  classes: HomeClass[];
  toPack: number;
  products: number;
}

const quiet = async <T>(what: string, p: Promise<T>, otherwise: T): Promise<T> => {
  try {
    return await p;
  } catch (err) {
    console.error(`[admin-home] ${what} failed`, err instanceof Error ? err.name : 'error');
    return otherwise;
  }
};

async function waitingMessages(db: D1Database, max: number): Promise<HomeMessage[]> {
  return waitingFirst(await listThreads(db)).slice(0, max).map((t) => ({ key: t.key, name: t.name || t.email, text: t.text, at: t.at, days: ageInDays(t.since) }));
}

/** The next dates of classes and courses, soonest first. A course is booked once for all its dates (date_id is empty). */
export async function nextClasses(db: D1Database, max: number): Promise<HomeClass[]> {
  const { results } = await db
    .prepare(
      `SELECT c.id, c.name, c.seats, d.starts_at, d.ends_at,
              (SELECT COALESCE(SUM(b.seats), 0) FROM bookings b
                WHERE b.status = 'booked' AND b.class_id = c.id AND (b.date_id = d.id OR (c.kind = 'course' AND b.date_id IS NULL))) AS coming
         FROM class_dates d JOIN classes c ON c.id = d.class_id
        WHERE c.archived_at IS NULL AND d.cancelled_at IS NULL AND d.starts_at > datetime('now')
        ORDER BY d.starts_at LIMIT ?`
    )
    .bind(max)
    .all<{ id: number; name: string; seats: number; starts_at: string; ends_at: string; coming: number }>();
  return (results ?? []).map((r) => ({ classId: r.id, name: r.name, startsAt: r.starts_at, endsAt: r.ends_at, coming: r.coming, seats: r.seats }));
}

export async function readOwnerHome(db: D1Database, s: { classes?: unknown; noShop?: unknown }): Promise<OwnerHome> {
  const [toAnswer, messages, classes, toPack, products] = await Promise.all([
    quiet('to answer', countToAnswer(db), 0),
    quiet('messages', waitingMessages(db, 3), []),
    s.classes ? quiet('classes', nextClasses(db, 2), []) : [],
    hasShop(s) ? quiet('orders', countUnshipped(db), 0) : 0,
    hasShop(s)
      ? quiet('products', db.prepare('SELECT COUNT(*) AS n FROM products WHERE visible = 1 AND archived_at IS NULL AND private_token IS NULL').first<{ n: number }>().then((r) => r?.n ?? 0), 0)
      : 0,
  ]);
  return { toAnswer, messages, classes, toPack, products };
}
