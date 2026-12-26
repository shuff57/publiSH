// Admin → Contacts: one list of everyone the business has heard from, one row per email address.
//
// Nothing is copied into the list: it is worked out each time from what the site already keeps
// (customers and their orders, the Guest Book, confirmed restock sign-ups, the email list, class bookings, and contact-form messages
// that the shared contact service copies in, app/api/contact/copy). The owner's own additions, a
// status and private notes, live in contact_people and contact_notes (migration 0056), keyed by the
// normalized address. Account deletion and the daily cleanup remove them (lib/account-deletion.ts,
// lib/retention.ts). Layout and fields loosely follow Atomic CRM (MIT, marmelab/atomic-crm).
import { NOT_PAID_SQL_LIST } from '@/lib/types';
import { fragmentEmails, groupFragment, tagFragment, type GroupKey } from './contact-groups';

export const CONTACT_STATUSES = ['new', 'talking', 'customer', 'closed'] as const;
export type ContactStatus = (typeof CONTACT_STATUSES)[number];
export const STATUS_LABEL: Record<ContactStatus, string> = { new: 'New', talking: 'Talking', customer: 'Customer', closed: 'Closed' };

export const NOTE_MAX = 2000;
// The placeholder address a deleted account leaves behind (lib/account-deletion.ts).
const DELETED = 'deleted-%@deleted.invalid';
const SCRUBBED = 'deleted@deleted.invalid';

import { normEmail } from './norm-email';
export { normEmail };

/** Up to two letters for a person's round badge. */
export function initials(name: string, email: string): string {
  const words = name.trim() ? name.trim().split(/\s+/).slice(0, 2) : [email];
  return words.map((w) => [...w][0] ?? '').join('').toUpperCase();
}

/** A person's address in a URL (/admin/contacts/<key>): base64url, so it is not plain text in logs. */
export function contactKey(email: string): string {
  const bytes = new TextEncoder().encode(normEmail(email));
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function emailFromKey(key: string): string | null {
  try {
    const bin = atob(String(key).replace(/-/g, '+').replace(/_/g, '/'));
    const email = normEmail(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
    return /^[^\s@]+@[^\s@]+$/.test(email) && email.length <= 254 ? email : null;
  } catch {
    return null;
  }
}

export interface Person {
  email: string;
  key: string;
  name: string;
  status: ContactStatus;
  /** The owner picked the status; otherwise it is worked out (paid orders make a Customer). */
  statusSet: boolean;
  /** When the owner last picked it. */
  statusAt: string | null;
  firstAt: string;
  lastAt: string;
  orders: number;
  spent: number;
  messages: number;
  unread: number;
  reviews: number;
  restocks: number;
  notes: number;
  /** On the email list (confirmed, lib/newsletter.ts). */
  newsletter: boolean;
  /** Class bookings (lib/classes.ts), cancelled ones included. */
  bookings: number;
}

type Acc = Omit<Person, 'key' | 'status' | 'statusSet' | 'statusAt'> & { nameAt: string };

function blank(email: string): Acc {
  return { email, name: '', nameAt: '', firstAt: '', lastAt: '', orders: 0, spent: 0, messages: 0, unread: 0, reviews: 0, restocks: 0, notes: 0, newsletter: false, bookings: 0 };
}

function touch(a: Acc, at: string | null | undefined, name?: string | null) {
  const t = at ?? '';
  if (t && (!a.firstAt || t < a.firstAt)) a.firstAt = t;
  if (t && t > a.lastAt) a.lastAt = t;
  const n = (name ?? '').trim();
  if (n && (!a.name || t >= a.nameAt)) {
    a.name = n;
    a.nameAt = t;
  }
}

/**
 * Everyone, newest activity first. `q` matches name or email; `status` filters by status; `group` and `tag` keep only the
 * people in that ready-made group or with that tag (lib/contact-groups.ts: the same sets a campaign's audience uses).
 */
export async function listPeople(db: D1Database, opts: { q?: string; status?: string; group?: GroupKey; tag?: number; now?: Date } = {}): Promise<Person[]> {
  const people = new Map<string, Acc>();
  const get = (email: string) => {
    const e = normEmail(email);
    let a = people.get(e);
    if (!a) people.set(e, (a = blank(e)));
    return a;
  };
  const all = async <T>(sql: string) => (await db.prepare(sql).all<T>()).results ?? [];

  const [customers, orders, reviews, restocks, messages, statuses, notes, joined, booked] = await Promise.all([
    all<{ email: string; name: string; created_at: string }>(
      `SELECT email, name, created_at FROM customers WHERE email NOT LIKE '${DELETED}'`
    ),
    all<{ email: string; n: number; spent: number; first: string; last: string }>(
      `SELECT c.email, COUNT(*) AS n, COALESCE(SUM(o.total_amount), 0) AS spent, MIN(o.created_at) AS first, MAX(o.created_at) AS last
         FROM orders o JOIN customers c ON c.id = o.customer_id
        WHERE o.status NOT IN (${NOT_PAID_SQL_LIST}) AND c.email NOT LIKE '${DELETED}'
        GROUP BY lower(trim(c.email))`
    ),
    all<{ email: string; n: number; last: string; name: string }>(
      `SELECT c.email, COUNT(*) AS n, MAX(g.created_at) AS last, MAX(g.display_name) AS name
         FROM guest_book g JOIN orders o ON o.id = g.order_id JOIN customers c ON c.id = o.customer_id
        WHERE c.email NOT LIKE '${DELETED}'
        GROUP BY lower(trim(c.email))`
    ),
    all<{ email: string; n: number; first: string; last: string }>(
      `SELECT email, COUNT(*) AS n, MIN(COALESCE(confirmed_at, created_at)) AS first, MAX(COALESCE(confirmed_at, created_at)) AS last
         FROM stock_notifications WHERE confirmed_at IS NOT NULL
        GROUP BY lower(trim(email))`
    ),
    all<{ email: string; name: string; created_at: string; read_at: string | null }>(
      `SELECT email, name, created_at, read_at FROM contact_messages WHERE email <> '${SCRUBBED}'`
    ),
    all<{ email: string; status: ContactStatus; updated_at: string }>(`SELECT email, status, updated_at FROM contact_people`),
    all<{ email: string; n: number; last: string }>(`SELECT email, COUNT(*) AS n, MAX(created_at) AS last FROM contact_notes WHERE substr(body, 1, 1) <> char(2) GROUP BY email`),
    // The email list (migration 0058); a database without it has nobody on it.
    all<{ email: string; confirmed_at: string }>(`SELECT email, confirmed_at FROM newsletter_subscribers WHERE confirmed_at IS NOT NULL`).catch(() => []),
    // Class bookings (migration 0061); a database without them has none.
    all<{ email: string; name: string; n: number; first: string; last: string }>(
      `SELECT email, MAX(name) AS name, COUNT(*) AS n, MIN(created_at) AS first, MAX(created_at) AS last FROM bookings
        WHERE scrubbed_at IS NULL AND status <> 'pending_payment' GROUP BY lower(trim(email))`
    ).catch(() => []),
  ]);

  for (const c of customers) touch(get(c.email), c.created_at, c.name);
  for (const o of orders) {
    const a = get(o.email);
    a.orders += o.n;
    a.spent += o.spent;
    touch(a, o.first);
    touch(a, o.last);
  }
  for (const r of reviews) {
    const a = get(r.email);
    a.reviews += r.n;
    touch(a, r.last);
  }
  for (const s of restocks) {
    const a = get(s.email);
    a.restocks += s.n;
    touch(a, s.first);
    touch(a, s.last);
  }
  for (const m of messages) {
    const a = get(m.email);
    a.messages += 1;
    if (!m.read_at) a.unread += 1;
    touch(a, m.created_at, m.name);
  }
  for (const b of booked) {
    const a = get(b.email);
    a.bookings += b.n;
    touch(a, b.first, b.name);
    touch(a, b.last);
  }
  for (const l of joined) {
    const a = get(l.email);
    a.newsletter = true;
    touch(a, l.confirmed_at);
  }
  // Notes and a status alone don't make a person: they only decorate someone the site knows.
  const set = new Map(statuses.map((s) => [normEmail(s.email), s]));
  for (const n of notes) {
    const a = people.get(normEmail(n.email));
    if (a) a.notes = n.n;
  }

  const q = normEmail(opts.q ?? '');
  const only = opts.group
    ? await fragmentEmails(db, groupFragment(opts.group, opts.now))
    : opts.tag !== undefined
      ? await fragmentEmails(db, tagFragment(opts.tag)).catch(() => new Set<string>())
      : null;
  const list = [...people.values()].map((acc) => {
    const { nameAt, ...a } = acc;
    void nameAt;
    const chosen = set.get(a.email);
    const status: ContactStatus = chosen?.status ?? (a.orders > 0 ? 'customer' : 'new');
    return { ...a, key: contactKey(a.email), status, statusSet: !!chosen, statusAt: chosen?.updated_at ?? null } satisfies Person;
  });
  return list
    .filter((p) => !only || only.has(p.email))
    .filter((p) => !q || p.email.includes(q) || p.name.toLowerCase().includes(q))
    .filter((p) => !opts.status || opts.status === 'all' || p.status === opts.status || (opts.status === 'unread' && p.unread > 0) || (opts.status === 'newsletter' && p.newsletter))
    .sort((x, y) => (y.lastAt > x.lastAt ? 1 : y.lastAt < x.lastAt ? -1 : x.email.localeCompare(y.email)));
}

export type TimelineItem =
  | { kind: 'order'; at: string; id: number; status: string; total: number }
  | { kind: 'message'; at: string; id: number; message: string; answers: { label: string; value: string }[]; page: string | null; unread: boolean }
  | { kind: 'review'; at: string; orderId: number; rating: number; comment: string; hidden: boolean }
  | { kind: 'restock'; at: string; product: string; notified: boolean }
  | { kind: 'newsletter'; at: string; page: string | null }
  | { kind: 'booking'; at: string; classId: number; className: string; seats: number; status: string }
  /** A review request went out (email_log, kept 90 days): after an order, after a class, or "Send a review link". */
  | { kind: 'reviewAsked'; at: string; how: 'order' | 'class' | 'link' };

export interface Note {
  id: number;
  body: string;
  createdAt: string;
}

export interface PersonDetail {
  person: Person;
  timeline: TimelineItem[];
  notes: Note[];
}

function parseAnswers(raw: string | null): { label: string; value: string }[] {
  try {
    const v = raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? v.filter((x) => x && typeof x.label === 'string' && typeof x.value === 'string') : [];
  } catch {
    return [];
  }
}

/** One person's history, newest first, and the owner's notes; null when the site knows nothing of them. */
export async function getPerson(db: D1Database, rawEmail: string): Promise<PersonDetail | null> {
  const email = normEmail(rawEmail);
  if (!email || email.startsWith('deleted-') || email === SCRUBBED) return null;
  const person = (await listPeople(db, { q: email })).find((p) => p.email === email);
  if (!person) return null;
  const all = async <T>(sql: string, ...binds: unknown[]) => (await db.prepare(sql).bind(...binds).all<T>()).results ?? [];
  const [orders, messages, reviews, restocks, notes, joined, bookings, asked] = await Promise.all([
    all<{ id: number; created_at: string; status: string; total_amount: number }>(
      `SELECT o.id, o.created_at, o.status, o.total_amount FROM orders o JOIN customers c ON c.id = o.customer_id
        WHERE lower(trim(c.email)) = ? AND o.status <> 'pending_payment' ORDER BY o.created_at DESC LIMIT 200`,
      email
    ),
    all<{ id: number; created_at: string; message: string; answers: string | null; page: string | null; read_at: string | null }>(
      `SELECT id, created_at, message, answers, page, read_at FROM contact_messages WHERE lower(trim(email)) = ? ORDER BY created_at DESC LIMIT 200`,
      email
    ),
    all<{ order_id: number; created_at: string; rating: number; comment: string; hidden: number }>(
      `SELECT g.order_id, g.created_at, g.rating, g.comment, g.hidden FROM guest_book g
         JOIN orders o ON o.id = g.order_id JOIN customers c ON c.id = o.customer_id
        WHERE lower(trim(c.email)) = ? ORDER BY g.created_at DESC LIMIT 200`,
      email
    ),
    all<{ at: string; name: string | null; notified_at: string | null }>(
      `SELECT COALESCE(s.confirmed_at, s.created_at) AS at, p.name, s.notified_at FROM stock_notifications s
         LEFT JOIN products p ON p.id = s.product_id
        WHERE lower(trim(s.email)) = ? AND s.confirmed_at IS NOT NULL ORDER BY at DESC LIMIT 200`,
      email
    ),
    all<{ id: number; body: string; created_at: string }>(`SELECT id, body, created_at FROM contact_notes WHERE email = ? AND substr(body, 1, 1) <> char(2) ORDER BY created_at DESC, id DESC`, email),
    all<{ confirmed_at: string; page: string | null }>(`SELECT confirmed_at, page FROM newsletter_subscribers WHERE email = ? AND confirmed_at IS NOT NULL`, email).catch(() => []),
    all<{ created_at: string; class_id: number; name: string; seats: number; status: string }>(
      `SELECT b.created_at, b.class_id, c.name, b.seats, b.status FROM bookings b JOIN classes c ON c.id = b.class_id
        WHERE lower(trim(b.email)) = ? AND b.scrubbed_at IS NULL AND b.status <> 'pending_payment' ORDER BY b.created_at DESC LIMIT 200`,
      email
    ).catch(() => []),
    all<{ created_at: string; kind: string }>(
      `SELECT created_at, kind FROM email_log WHERE lower(trim(to_email)) = ? AND success = 1 AND kind IN ('review_request', 'review_request_class', 'review_link') ORDER BY created_at DESC LIMIT 50`,
      email
    ).catch(() => []),
  ]);
  const timeline: TimelineItem[] = [
    ...orders.map((o) => ({ kind: 'order' as const, at: o.created_at, id: o.id, status: o.status, total: o.total_amount })),
    ...messages.map((m) => ({ kind: 'message' as const, at: m.created_at, id: m.id, message: m.message, answers: parseAnswers(m.answers), page: m.page, unread: !m.read_at })),
    ...reviews.map((r) => ({ kind: 'review' as const, at: r.created_at, orderId: r.order_id, rating: r.rating, comment: r.comment, hidden: !!r.hidden })),
    ...restocks.map((s) => ({ kind: 'restock' as const, at: s.at, product: s.name ?? 'A piece no longer listed', notified: !!s.notified_at })),
    ...joined.map((l) => ({ kind: 'newsletter' as const, at: l.confirmed_at, page: l.page })),
    ...bookings.map((b) => ({ kind: 'booking' as const, at: b.created_at, classId: b.class_id, className: b.name, seats: b.seats, status: b.status })),
    ...asked.map((a) => ({ kind: 'reviewAsked' as const, at: a.created_at, how: a.kind === 'review_request' ? ('order' as const) : a.kind === 'review_request_class' ? ('class' as const) : ('link' as const) })),
  ].sort((x, y) => (y.at > x.at ? 1 : y.at < x.at ? -1 : 0));
  return { person, timeline, notes: notes.map((n) => ({ id: n.id, body: n.body, createdAt: n.created_at })) };
}

export async function setStatus(db: D1Database, email: string, status: ContactStatus): Promise<void> {
  await db
    .prepare(
      `INSERT INTO contact_people (email, status, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(email) DO UPDATE SET status = excluded.status, updated_at = CURRENT_TIMESTAMP`
    )
    .bind(normEmail(email), status)
    .run();
}

export async function addNote(db: D1Database, email: string, body: string): Promise<number> {
  const row = await db
    .prepare('INSERT INTO contact_notes (email, body) VALUES (?, ?) RETURNING id')
    // A leading control character marks a sent reply (lib/contact-replies.ts), so a note can never start with one.
    // eslint-disable-next-line no-control-regex
    .bind(normEmail(email), body.replace(/^[\u0000-\u0008]+/, ''))
    .first<{ id: number }>();
  return row?.id ?? 0;
}

export async function deleteNote(db: D1Database, id: number): Promise<boolean> {
  const r = await db.prepare('DELETE FROM contact_notes WHERE id = ?').bind(id).run();
  return (r.meta?.changes ?? 0) > 0;
}

/** Marks a person's messages read (the owner opened their page). */
export async function markRead(db: D1Database, email: string): Promise<void> {
  await db
    .prepare('UPDATE contact_messages SET read_at = CURRENT_TIMESTAMP WHERE lower(trim(email)) = ? AND read_at IS NULL')
    .bind(normEmail(email))
    .run();
}

/** The number on the Contacts tab: messages the owner hasn't opened yet. */
export async function countUnread(db: D1Database): Promise<number> {
  const row = await db.prepare('SELECT COUNT(*) AS n FROM contact_messages WHERE read_at IS NULL').first<{ n: number }>();
  return row?.n ?? 0;
}

// ---- A message copied in by the contact service (app/api/contact/copy) ----

export const COPY_LIMITS = { id: 100, name: 100, email: 254, message: 5000, page: 500, answers: 12, label: 120, value: 120 } as const;

export interface CopiedMessage {
  id: string;
  name: string;
  email: string;
  message: string;
  page: string | null;
  answers: { label: string; value: string }[];
}

const oneLine = (s: unknown) => String(s ?? '').replace(/[\r\n\u2028\u2029]+/g, ' ').trim();

/** Checks a copy from the contact service. It already checked the visitor's input; this is a second guard. */
export function readCopy(body: unknown): CopiedMessage | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  const id = oneLine(b.id);
  const name = oneLine(b.name);
  const email = normEmail(oneLine(b.email));
  const message = String(b.message ?? '').replace(/\r\n?/g, '\n').trim();
  const page = oneLine(b.page);
  if (!/^[A-Za-z0-9-]{8,100}$/.test(id)) return null;
  if (!name || name.length > COPY_LIMITS.name) return null;
  // One address, nothing that could make it a list or a display name in a mail header.
  if (!/^[^\s@,;<>"()]+@[^\s@,;<>"()]+\.[^\s@,;<>"()]{2,}$/.test(email) || email.length > COPY_LIMITS.email) return null;
  if (!message || message.length > COPY_LIMITS.message) return null;
  if (page.length > COPY_LIMITS.page) return null;
  const rawAnswers = Array.isArray(b.answers) ? b.answers : [];
  if (rawAnswers.length > COPY_LIMITS.answers) return null;
  const answers: { label: string; value: string }[] = [];
  for (const a of rawAnswers) {
    const label = oneLine((a as { label?: unknown })?.label);
    const value = oneLine((a as { value?: unknown })?.value);
    if (!label || !value || label.length > COPY_LIMITS.label || value.length > COPY_LIMITS.value) return null;
    answers.push({ label, value });
  }
  return { id, name, email, message, page: page || null, answers };
}

/** Stores a copied message once (a retry with the same id is ignored). True when it was new. */
export async function saveCopy(db: D1Database, m: CopiedMessage): Promise<boolean> {
  const r = await db
    .prepare(
      `INSERT INTO contact_messages (name, email, message, answers, page, copy_id) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(copy_id) WHERE copy_id IS NOT NULL DO NOTHING`
    )
    .bind(m.name, m.email, m.message, m.answers.length ? JSON.stringify(m.answers) : null, m.page, m.id)
    .run();
  return (r.meta?.changes ?? 0) > 0;
}
