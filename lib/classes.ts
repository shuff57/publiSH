// Classes and courses people book (decided 2026-12-08: built into publiSH, no booking vendor). A class
// has dates and people book seats on one; a course is booked once for all its dates. Each class pays
// online (Stripe) or "pay there"; seats are counted in the same statement that books them, since D1
// has no transactions to hold. Migration 0061. Times: lib/zoned-time.ts.
import { hashToken } from './privacy-confirmation';
import { exactLocalToUtc, fromSql, localToUtc, toSql, utcToLocalInput } from './zoned-time';
import { cutChars } from './well-formed';
import { DAY_EMPTY, PLACES_EMPTY, PLACES_WRONG, PRICE_EMPTY, PRICE_WRONG, classNameProblem, priceToCents, MAX_WEEKS, WEEKS_WRONG, weeksOn } from './class-words';
import { dayWords } from './day-time-words';
import { passSettleStatements, type PassSettle } from './class-pass-booking';

export type ClassKind = 'class' | 'course';
export type PayWay = 'online' | 'there';
export type BookingStatus = 'pending_payment' | 'booked' | 'cancelled';

/** An online booking holds its seats this long while the card is paid. */
export const HOLD_MINUTES = 30;
export const MAX_SEATS_PER_BOOKING = 20;

export interface ClassRow {
  id: number;
  slug: string;
  name: string;
  kind: ClassKind;
  summary: string;
  description: string;
  image: string;
  priceCents: number;
  pay: PayWay;
  seats: number;
  place: string;
  cancelHours: number;
  visible: boolean;
  archivedAt: string | null;
}

export interface ClassDate {
  id: number;
  classId: number;
  startsAt: string;
  endsAt: string;
  /** Shown only to people who booked (booking page and emails). */
  onlineUrl: string | null;
  cancelledAt: string | null;
}

/** A class as visitors see it: open dates with seats left (a class), or the course's dates and its seats left. */
export interface PublicClass extends Omit<ClassRow, 'visible' | 'archivedAt'> {
  dates: (Omit<ClassDate, 'onlineUrl'> & { online: boolean; left: number })[];
  /** A course: seats left on the whole course, and whether it can still be booked (first date not begun). */
  courseLeft: number;
  open: boolean;
}

type Row = Record<string, unknown>;
const num = (v: unknown) => Number(v ?? 0);

function toClass(r: Row): ClassRow {
  return {
    id: num(r.id),
    slug: String(r.slug),
    name: String(r.name),
    kind: r.kind === 'course' ? 'course' : 'class',
    summary: String(r.summary ?? ''),
    description: String(r.description ?? ''),
    image: String(r.image ?? ''),
    priceCents: num(r.price_cents),
    pay: r.pay === 'online' ? 'online' : 'there',
    seats: num(r.seats),
    place: String(r.place ?? ''),
    cancelHours: num(r.cancel_hours),
    visible: !!r.visible,
    archivedAt: (r.archived_at as string | null) ?? null,
  };
}

function toDate(r: Row): ClassDate {
  return {
    id: num(r.id),
    classId: num(r.class_id),
    startsAt: String(r.starts_at),
    endsAt: String(r.ends_at),
    onlineUrl: (r.online_url as string | null) || null,
    cancelledAt: (r.cancelled_at as string | null) ?? null,
  };
}

/** Seats a booking row takes: booked ones, and online ones still inside their hold. */
const HOLDING = `(status = 'booked' OR (status = 'pending_payment' AND created_at > datetime('now', '-${HOLD_MINUTES} minutes')))`;

// ── Visitors ─────────────────────────────────────────────────────────────────────────────────

async function publicView(db: D1Database, cls: ClassRow, now: Date): Promise<PublicClass> {
  const nowSql = toSql(now);
  const { results } = await db
    .prepare(
      `SELECT d.*, (SELECT COALESCE(SUM(b.seats), 0) FROM bookings b WHERE b.date_id = d.id AND ${HOLDING.replace(/status/g, 'b.status').replace(/created_at/g, 'b.created_at')}) AS taken
         FROM class_dates d WHERE d.class_id = ? AND d.cancelled_at IS NULL ORDER BY d.starts_at`
    )
    .bind(cls.id)
    .all<Row>();
  const all = (results ?? []).map((r) => ({ ...toDate(r), taken: num(r.taken) }));
  const courseTaken =
    cls.kind === 'course'
      ? num((await db.prepare(`SELECT COALESCE(SUM(seats), 0) AS n FROM bookings WHERE class_id = ? AND date_id IS NULL AND ${HOLDING}`).bind(cls.id).first<Row>())?.n)
      : 0;
  // A class shows its dates still to come; a course shows all its dates, bookable until the first begins.
  const shown = cls.kind === 'course' ? all : all.filter((d) => d.startsAt > nowSql);
  const { visible: _v, archivedAt: _a, ...rest } = cls;
  void _v;
  void _a;
  return {
    ...rest,
    dates: shown.map(({ onlineUrl, taken, ...d }) => ({ ...d, online: !!onlineUrl, left: Math.max(0, cls.seats - taken) })),
    courseLeft: Math.max(0, cls.seats - courseTaken),
    open: cls.kind === 'course' ? !!all[0] && all[0].startsAt > nowSql : shown.length > 0,
  };
}

/** Every class visitors can see, soonest first. Classes with nothing to book are left out. */
export async function listPublicClasses(db: D1Database, now = new Date()): Promise<PublicClass[]> {
  const { results } = await db.prepare(`SELECT * FROM classes WHERE visible = 1 AND archived_at IS NULL ORDER BY id`).all<Row>();
  const views = await Promise.all((results ?? []).map((r) => publicView(db, toClass(r), now)));
  return views.filter((v) => v.open).sort((a, b) => (a.dates[0]?.startsAt ?? '').localeCompare(b.dates[0]?.startsAt ?? ''));
}

export async function getPublicClass(db: D1Database, slug: string, now = new Date()): Promise<PublicClass | null> {
  const r = await db.prepare(`SELECT * FROM classes WHERE slug = ? AND visible = 1 AND archived_at IS NULL`).bind(slug).first<Row>();
  return r ? publicView(db, toClass(r), now) : null;
}

// ── Booking ──────────────────────────────────────────────────────────────────────────────────

export interface BookInput {
  classId: number;
  /** The date booked (a class); missing for a course. */
  dateId?: number | null;
  seats: number;
  name: string;
  email: string;
  phone?: string;
  note?: string;
}

export type BookResult =
  | { ok: true; id: number; token: string; status: BookingStatus; amountCents: number; cls: ClassRow; dates: ClassDate[] }
  | { ok: false; status: 400 | 404 | 409; error: string };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
// Cut by characters, so a name never ends in half an emoji (lib/well-formed.ts).
const clean = (v: unknown, max: number) => (typeof v === 'string' ? cutChars(v.replace(/\s+/g, ' ').trim(), max).trim() : '');

/**
 * Books seats if they are free, in one statement: the row goes in only while the date (or course)
 * still has room. A pay-there class is booked at once; an online one waits for its payment
 * (pending_payment, holding the seats HOLD_MINUTES). The owner may book past the limit (`force`).
 */
export async function book(db: D1Database, input: BookInput, opts: { now?: Date; source?: 'web' | 'owner'; force?: boolean } = {}): Promise<BookResult> {
  const now = opts.now ?? new Date();
  const name = clean(input.name, 100);
  const email = clean(input.email, 254).toLowerCase();
  const phone = clean(input.phone, 30);
  const note = clean(input.note, 500);
  const seats = Math.floor(Number(input.seats));
  if (!name) return { ok: false, status: 400, error: 'Type your name.' };
  if (!EMAIL.test(email)) return { ok: false, status: 400, error: 'Type an email address, like name@example.com.' };
  if (!Number.isFinite(seats) || seats < 1 || seats > MAX_SEATS_PER_BOOKING) return { ok: false, status: 400, error: `Book for 1 to ${MAX_SEATS_PER_BOOKING} people.` };

  const row = await db.prepare(`SELECT * FROM classes WHERE id = ? AND archived_at IS NULL`).bind(input.classId).first<Row>();
  if (!row || (!row.visible && opts.source !== 'owner')) return { ok: false, status: 404, error: 'That class is not open for booking.' };
  const cls = toClass(row);
  const { results } = await db.prepare(`SELECT * FROM class_dates WHERE class_id = ? AND cancelled_at IS NULL ORDER BY starts_at`).bind(cls.id).all<Row>();
  const dates = (results ?? []).map(toDate);
  const nowSql = toSql(now);

  let dateId: number | null = null;
  let booked: ClassDate[];
  if (cls.kind === 'class') {
    const d = dates.find((x) => x.id === Number(input.dateId));
    if (!d) return { ok: false, status: 400, error: 'Pick one of the dates.' };
    if (d.startsAt <= nowSql) return { ok: false, status: 409, error: 'That date has already begun.' };
    dateId = d.id;
    booked = [d];
  } else {
    if (!dates.length) return { ok: false, status: 409, error: 'This course has no dates yet.' };
    if (dates[0].startsAt <= nowSql) return { ok: false, status: 409, error: 'This course has already begun.' };
    booked = dates;
  }

  const token = crypto.randomUUID() + crypto.randomUUID().replace(/-/g, '');
  const status: BookingStatus = cls.pay === 'online' && cls.priceCents > 0 && opts.source !== 'owner' ? 'pending_payment' : 'booked';
  const amountCents = cls.priceCents * seats;
  const room = opts.force
    ? '1'
    : dateId !== null
      ? `(SELECT COALESCE(SUM(seats), 0) FROM bookings WHERE date_id = ?8 AND ${HOLDING}) + ?5 <= ?9`
      : `(SELECT COALESCE(SUM(seats), 0) FROM bookings WHERE class_id = ?1 AND date_id IS NULL AND ${HOLDING}) + ?5 <= ?9`;
  const inserted = await db
    .prepare(
      `INSERT INTO bookings (class_id, date_id, name, email, phone, seats, status, pay, amount_cents, token_hash, source, note)
       SELECT ?1, ?8, ?2, ?3, ?4, ?5, ?6, ?7, ?10, ?11, ?12, ?13 WHERE ${room}
       RETURNING id`
    )
    .bind(cls.id, name, email, phone || null, seats, status, opts.source === 'owner' ? 'there' : cls.pay, dateId, cls.seats, amountCents, await hashToken(token), opts.source ?? 'web', note || null)
    .first<{ id: number }>();
  if (!inserted) return { ok: false, status: 409, error: seats > 1 ? `There are not ${seats} places left.` : 'It is full.' };
  return { ok: true, id: inserted.id, token, status, amountCents, cls, dates: booked };
}

// ── A booking, by its private link ───────────────────────────────────────────────────────────

export interface BookingView {
  id: number;
  status: BookingStatus;
  name: string;
  email: string;
  seats: number;
  pay: PayWay;
  amountCents: number;
  /** Sales tax charged on top (paid online with the shop's tax switch on). */
  taxCents: number;
  refundedCents: number;
  createdAt: string;
  cls: ClassRow;
  dates: ClassDate[];
  /** Booked with a class pass (lib/class-pass-booking.ts): nothing to pay. */
  passId: number | null;
  /** Set on a cancelled pass booking: whether its class went back on the pass (lib/class-pass-booking.ts). */
  passSettle?: PassSettle;
}

async function bookingWhere(db: D1Database, where: string, bind: unknown): Promise<BookingView | null> {
  const b = await db.prepare(`SELECT * FROM bookings WHERE ${where} AND scrubbed_at IS NULL`).bind(bind).first<Row>();
  if (!b) return null;
  const c = await db.prepare(`SELECT * FROM classes WHERE id = ?`).bind(b.class_id).first<Row>();
  if (!c) return null;
  const { results } = b.date_id
    ? await db.prepare(`SELECT * FROM class_dates WHERE id = ?`).bind(b.date_id).all<Row>()
    : await db.prepare(`SELECT * FROM class_dates WHERE class_id = ? AND cancelled_at IS NULL ORDER BY starts_at`).bind(b.class_id).all<Row>();
  return {
    id: num(b.id),
    status: b.status as BookingStatus,
    name: String(b.name),
    email: String(b.email),
    seats: num(b.seats),
    pay: b.pay === 'online' ? 'online' : 'there',
    amountCents: num(b.amount_cents),
    taxCents: num(b.tax_cents),
    refundedCents: num(b.refunded_cents),
    createdAt: String(b.created_at),
    cls: toClass(c),
    dates: (results ?? []).map(toDate),
    passId: b.pass_id == null ? null : num(b.pass_id),
  };
}

export async function bookingByToken(db: D1Database, token: string): Promise<BookingView | null> {
  if (token.length < 32 || token.length > 100) return null;
  return bookingWhere(db, 'token_hash = ?', await hashToken(token));
}

export async function bookingById(db: D1Database, id: number): Promise<BookingView | null> {
  return bookingWhere(db, 'id = ?', id);
}

/** When a booking starts: its date, or a course's first date. */
export const firstStart = (b: Pick<BookingView, 'dates'>) => b.dates.map((d) => d.startsAt).sort()[0] ?? null;

/** Before the class's cancel cut-off (its hours before the start): a paid booking is refunded then. */
export function beforeCutoff(b: Pick<BookingView, 'dates' | 'cls'>, now = new Date()): boolean {
  const start = firstStart(b);
  return !!start && fromSql(start).getTime() - b.cls.cancelHours * 3600_000 > now.getTime();
}

/** Whether its person may change its day themselves: one class (a course is all its days), with nothing paid online and no
 *  class pass on it, whose money and rules hang on the day. */
export const canMove = (b: Pick<BookingView, 'cls' | 'status' | 'passId' | 'pay' | 'amountCents'>): boolean =>
  b.cls.kind === 'class' && b.status === 'booked' && b.passId === null && (b.pay === 'there' || b.amountCents === 0);

/** The other days a booking can move to: open to visitors, still to come, with room for everyone in it. */
export async function daysToMoveTo(db: D1Database, b: BookingView, now = new Date()): Promise<PublicClass['dates']> {
  const c = await getPublicClass(db, b.cls.slug, now);
  return c?.id === b.cls.id && c.kind === 'class' ? c.dates.filter((d) => d.left >= b.seats && !b.dates.some((x) => x.id === d.id)) : [];
}

export type MoveResult = { ok: true; booking: BookingView; /** The day it was on; null when it was on the new one already. */ from: ClassDate | null } | { ok: false; error: string };

/**
 * Moves a booking to another day of the same class (its private link). The new day is taken and the old one given up in one
 * statement that counts the places itself, so two people never get the last one and a refusal leaves the booking as it was.
 */
export async function moveBooking(db: D1Database, id: number, dateId: number, opts: { now?: Date } = {}): Promise<MoveResult> {
  const now = opts.now ?? new Date();
  const b = await bookingById(db, id);
  if (!b || b.status === 'cancelled') return { ok: false, error: 'This booking is cancelled.' };
  if (!canMove(b)) return { ok: false, error: 'The day of this booking can’t be changed here. Please write to us.' };
  const from = b.dates[0];
  if (from?.id === dateId) return { ok: true, booking: b, from: null };
  if (!from || !beforeCutoff(b, now)) return { ok: false, error: 'It is too late to change the day here. Your booking has not changed. Please write to us.' };
  const r = await db
    .prepare(
      `UPDATE bookings SET date_id = ?1
        WHERE id = ?2 AND date_id = ?3 AND status = 'booked' AND pass_id IS NULL AND payment_intent_id IS NULL AND (pay = 'there' OR amount_cents = 0) AND scrubbed_at IS NULL
          AND EXISTS (
            SELECT 1 FROM class_dates d JOIN classes c ON c.id = d.class_id
             WHERE d.id = ?1 AND d.class_id = bookings.class_id AND d.cancelled_at IS NULL AND d.starts_at > ?4
               AND c.kind = 'class' AND c.visible = 1 AND c.archived_at IS NULL
               AND (SELECT COALESCE(SUM(o.seats), 0) FROM bookings o WHERE o.date_id = d.id AND ${HOLDING.replace(/status/g, 'o.status').replace(/created_at/g, 'o.created_at')}) + bookings.seats <= c.seats)`
    )
    .bind(dateId, id, from.id, toSql(now))
    .run();
  const after = await bookingById(db, id);
  if ((r.meta?.changes ?? 0) === 1 && after) return { ok: true, booking: after, from };
  // The same press twice at once: the other one moved it.
  if (after?.status === 'booked' && after.dates[0]?.id === dateId) return { ok: true, booking: after, from: null };
  if (after?.status === 'booked' && after.dates[0]?.id !== from.id) return { ok: false, error: 'This booking was just changed. Look at the day it is on now, above.' };
  // Full, or called off since the page was opened.
  const open = await db.prepare(`SELECT 1 AS x FROM class_dates WHERE id = ? AND class_id = ? AND cancelled_at IS NULL AND starts_at > ?`).bind(dateId, b.cls.id, toSql(now)).first();
  return { ok: false, error: `${open ? `That day has no room for ${b.seats === 1 ? 'you' : `${b.seats} people`} any more.` : 'That day can’t be booked any more.'} Your booking has not changed. Pick another day.` };
}

export type CancelResult = { ok: true; booking: BookingView; /** Paid online before it was cancelled. */ wasPaid: boolean } | { ok: false; error: string };

/**
 * Cancels a booking (the customer's link, or the owner): it frees its seats at once. Only until the
 * class begins for the customer. The status changes first, with RETURNING, so a second press does
 * nothing; any refund is the caller's next step (lib/class-payments.ts).
 */
export async function cancelBooking(db: D1Database, id: number, opts: { now?: Date; byOwner?: boolean; /** Cancelled because its class pass closed (lib/class-pass-close.ts). */ passReason?: string; /** Only while it is still on this day: its person may be moving it to another one right now. */ onDate?: number } = {}): Promise<CancelResult> {
  const b = await bookingById(db, id);
  if (!b || b.status === 'cancelled') return { ok: false, error: 'This booking is already cancelled.' };
  if (opts.onDate && b.dates[0]?.id !== opts.onDate) return { ok: false, error: 'This booking is on another day now.' };
  const start = firstStart(b);
  if (!opts.byOwner && start && start <= toSql(opts.now ?? new Date())) return { ok: false, error: 'The class has already begun, so it can no longer be cancelled here. Please contact us.' };
  // Booked with a class pass: its class goes back on the pass, or counts as used after the cut-off (the client's cancel
  // always gives it back), in the same batch as the cancel, so the two never come apart.
  const settle = b.passId ? await passSettleStatements(db, id, { byOwner: !!opts.byOwner, beforeCutoff: beforeCutoff(b, opts.now), now: opts.now, reason: opts.passReason }) : null;
  const [r, moved] = await db.batch([
    db.prepare(`UPDATE bookings SET status = 'cancelled', cancelled_at = CURRENT_TIMESTAMP WHERE id = ?1 AND status <> 'cancelled' AND (?2 IS NULL OR date_id = ?2)`).bind(id, opts.onDate ?? null),
    ...(settle?.stmts ?? []),
  ]);
  if ((r.meta?.changes ?? 0) !== 1) return { ok: false, error: 'This booking is already cancelled.' };
  const passSettle: PassSettle = opts.passReason ? 'pass closed' : settle && (moved?.meta?.changes ?? 0) === 1 ? settle.outcome : null;
  return { ok: true, booking: { ...b, status: 'cancelled', passSettle }, wasPaid: b.pay === 'online' && b.status === 'booked' && b.amountCents > 0 };
}

// ── The owner ────────────────────────────────────────────────────────────────────────────────

export interface AdminClass extends ClassRow {
  dates: (ClassDate & { taken: number })[];
  bookings: { id: number; dateId: number | null; name: string; email: string; phone: string | null; seats: number; status: BookingStatus; pay: PayWay; amountCents: number; source: string; note: string | null; createdAt: string; refundFailed: boolean; passId: number | null }[];
}

/** The owner's classes, the one with the soonest day first; those with no day to come last. */
export async function adminListClasses(db: D1Database): Promise<(ClassRow & { next: { startsAt: string; endsAt: string } | null })[]> {
  const { results } = await db
    .prepare(
      `SELECT c.*, d.starts_at AS next, d.ends_at AS next_ends
         FROM classes c LEFT JOIN class_dates d ON d.id =
              (SELECT x.id FROM class_dates x WHERE x.class_id = c.id AND x.cancelled_at IS NULL AND x.starts_at > datetime('now') ORDER BY x.starts_at, x.id LIMIT 1)
        WHERE c.archived_at IS NULL ORDER BY d.starts_at IS NULL, d.starts_at, c.id DESC`
    )
    .all<Row>();
  return (results ?? []).map((r) => ({ ...toClass(r), next: r.next ? { startsAt: String(r.next), endsAt: String(r.next_ends) } : null }));
}

/** How many people the newest class is for: the next one starts with the same. */
export async function lastClassSeats(db: D1Database): Promise<number | null> {
  const row = await db.prepare('SELECT seats FROM classes WHERE archived_at IS NULL ORDER BY id DESC LIMIT 1').first<{ seats: number }>();
  return row?.seats ?? null;
}

/** The hours of the day that was added last, on the business's own clock: most classes run at the same time. Null when it went past midnight. */
export async function lastClassTimes(db: D1Database, tz: string): Promise<{ starts: string; ends: string } | null> {
  const row = await db.prepare('SELECT d.starts_at, d.ends_at FROM class_dates d JOIN classes c ON c.id = d.class_id WHERE c.archived_at IS NULL ORDER BY d.id DESC LIMIT 1').first<{ starts_at: string; ends_at: string }>();
  if (!row) return null;
  const [from, to] = [utcToLocalInput(row.starts_at, tz), utcToLocalInput(row.ends_at, tz)];
  return from.slice(0, 10) === to.slice(0, 10) ? { starts: from.slice(11, 16), ends: to.slice(11, 16) } : null;
}

export interface ComingPerson {
  id: number;
  name: string;
  email: string;
  phone: string | null;
  seats: number;
}

/** One day still to come (or going on now), with the people booked on it. */
export interface ComingDay {
  id: number;
  classId: number;
  name: string;
  visible: boolean;
  startsAt: string;
  endsAt: string;
  /** People booked on this day (never the class's total), and the places still free. */
  coming: number;
  left: number;
  seats: number;
  people: ComingPerson[];
  /** A course, booked once for all its days: which of its days this is. */
  course: { day: number; of: number } | null;
}

/**
 * Who is coming, day by day across every class, soonest first (Admin → Classes). The count is added up from the very
 * people listed, so the two can't disagree. A course's people come to each of its days.
 */
export async function adminComingUp(db: D1Database, now = new Date()): Promise<ComingDay[]> {
  const at = toSql(now);
  const [days, people] = await Promise.all([
    db
      .prepare(
        `SELECT d.id, d.class_id, d.starts_at, d.ends_at, c.name, c.kind, c.visible, c.seats,
                (SELECT COUNT(*) FROM class_dates x WHERE x.class_id = c.id AND x.cancelled_at IS NULL) AS day_count,
                (SELECT COUNT(*) FROM class_dates x WHERE x.class_id = c.id AND x.cancelled_at IS NULL AND (x.starts_at < d.starts_at OR (x.starts_at = d.starts_at AND x.id <= d.id))) AS day_no
           FROM class_dates d JOIN classes c ON c.id = d.class_id
          WHERE c.archived_at IS NULL AND d.cancelled_at IS NULL AND d.ends_at > ? ORDER BY d.starts_at, d.id`
      )
      .bind(at)
      .all<Row>(),
    db
      .prepare(
        `SELECT DISTINCT b.id, b.class_id, b.date_id, b.name, b.email, b.phone, b.seats
           FROM bookings b JOIN class_dates d ON d.class_id = b.class_id AND (b.date_id = d.id OR b.date_id IS NULL)
          WHERE b.status = 'booked' AND b.scrubbed_at IS NULL AND d.cancelled_at IS NULL AND d.ends_at > ?
          ORDER BY lower(b.name), b.id`
      )
      .bind(at)
      .all<Row>(),
  ]);
  return (days.results ?? []).map((d) => {
    const course = d.kind === 'course';
    const here = (people.results ?? []).filter((b) => (course ? b.date_id == null && b.class_id === d.class_id : b.date_id === d.id));
    const coming = here.reduce((n, b) => n + num(b.seats), 0);
    return {
      id: num(d.id),
      classId: num(d.class_id),
      name: String(d.name),
      visible: !!d.visible,
      startsAt: String(d.starts_at),
      endsAt: String(d.ends_at),
      coming,
      left: Math.max(0, num(d.seats) - coming),
      seats: num(d.seats),
      people: here.map((b) => ({ id: num(b.id), name: String(b.name), email: String(b.email), phone: (b.phone as string | null) || null, seats: num(b.seats) })),
      course: course ? { day: num(d.day_no), of: num(d.day_count) } : null,
    };
  });
}

export async function adminGetClass(db: D1Database, id: number): Promise<AdminClass | null> {
  const r = await db.prepare(`SELECT * FROM classes WHERE id = ?`).bind(id).first<Row>();
  if (!r) return null;
  const [dates, bookings] = await Promise.all([
    db
      .prepare(`SELECT d.*, (SELECT COALESCE(SUM(seats), 0) FROM bookings b WHERE b.date_id = d.id AND b.status = 'booked') AS taken FROM class_dates d WHERE class_id = ? ORDER BY starts_at`)
      .bind(id)
      .all<Row>(),
    db.prepare(`SELECT * FROM bookings WHERE class_id = ? AND scrubbed_at IS NULL AND status <> 'pending_payment' ORDER BY created_at`).bind(id).all<Row>(),
  ]);
  return {
    ...toClass(r),
    dates: (dates.results ?? []).map((d) => ({ ...toDate(d), taken: num(d.taken) })),
    bookings: (bookings.results ?? []).map((b) => ({
      id: num(b.id),
      dateId: b.date_id == null ? null : num(b.date_id),
      name: String(b.name),
      email: String(b.email),
      phone: (b.phone as string | null) ?? null,
      seats: num(b.seats),
      status: b.status as BookingStatus,
      pay: b.pay === 'online' ? 'online' : 'there',
      amountCents: num(b.amount_cents),
      source: String(b.source),
      note: (b.note as string | null) ?? null,
      createdAt: String(b.created_at),
      refundFailed: !!b.refund_failed,
      passId: b.pass_id == null ? null : num(b.pass_id),
    })),
  };
}

export interface ClassInput {
  name?: unknown;
  kind?: unknown;
  summary?: unknown;
  description?: unknown;
  image?: unknown;
  price?: unknown;
  pay?: unknown;
  seats?: unknown;
  place?: unknown;
  cancelHours?: unknown;
  visible?: unknown;
}

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\r\n?/g, '\n').trim().slice(0, max) : '');
// /classes/passes is the class passes page (app/classes/passes): a class named "Passes" gets another address.
const RESERVED_SLUGS = new Set(['passes']);
const slugOf = (name: string) => {
  const s =
    name
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/&/g, ' and ')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'class';
  return RESERVED_SLUGS.has(s) ? `${s}-class` : s;
};

export { priceToCents };

/** A refusal says which box it is about, so the form can point at it. */
export type Refusal = { ok: false; error: string; field?: 'name' | 'price' | 'seats' | 'day' | 'starts' | 'ends' | 'endDay' | 'onlineUrl' | 'cancelHours' | 'pay' | 'image' | 'weeks' };
export type SaveResult = { ok: true; id: number; slug: string } | Refusal;

type SaveOpts = { isImage: (u: string) => boolean; canPayOnline: boolean };

/** A class's fields, checked, in the order the INSERT and UPDATE below list them. */
function checkClass(input: ClassInput, opts: SaveOpts): { ok: true; name: string; fields: (string | number)[] } | Refusal {
  const name = text(input.name, 90);
  if (!name) return { ok: false, field: 'name', error: classNameProblem('')! };
  const kind: ClassKind = input.kind === 'course' ? 'course' : 'class';
  const price = priceToCents(input.price ?? '0');
  if (price === null) return { ok: false, field: 'price', error: PRICE_WRONG };
  const seats = Math.floor(Number(input.seats));
  if (!Number.isFinite(seats) || seats < 1 || seats > 500) return { ok: false, field: 'seats', error: PLACES_WRONG };
  const cancelHours = input.cancelHours === undefined ? 24 : Math.floor(Number(input.cancelHours));
  if (!Number.isFinite(cancelHours) || cancelHours < 0 || cancelHours > 720) return { ok: false, field: 'cancelHours', error: 'Type a number of hours from 0 to 720.' };
  const pay: PayWay = input.pay === 'online' ? 'online' : 'there';
  if (pay === 'online' && !opts.canPayOnline) return { ok: false, field: 'pay', error: 'You can’t take cards online yet. Choose “At the class”, or set up payments first.' };
  const image = text(input.image, 500);
  if (image && !opts.isImage(image)) return { ok: false, field: 'image', error: 'That photo did not work. Choose the photo again.' };
  return { ok: true, name, fields: [name, kind, text(input.summary, 200), text(input.description, 4000), image, price, pay, seats, text(input.place, 200), cancelHours, input.visible === false ? 0 : 1] };
}

const INSERT_CLASS = `INSERT INTO classes (name, kind, summary, description, image, price_cents, pay, seats, place, cancel_hours, visible, slug)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(slug) DO NOTHING RETURNING id, slug`;
const NO_ADDRESS = 'Could not make an address for this class. Try another name.';

/**
 * Creates or changes a class. `canPayOnline`: the site has Stripe; otherwise every class is pay there.
 * Its address (slug) is made from the name once and kept, so links people saved keep working.
 */
export async function saveClass(db: D1Database, input: ClassInput, opts: SaveOpts & { id?: number }): Promise<SaveResult> {
  const checked = checkClass(input, opts);
  if (!checked.ok) return checked;
  const { name, fields } = checked;

  if (opts.id) {
    const r = await db
      .prepare(
        `UPDATE classes SET name = ?, kind = ?, summary = ?, description = ?, image = ?, price_cents = ?, pay = ?, seats = ?, place = ?, cancel_hours = ?, visible = ?, updated_at = CURRENT_TIMESTAMP
          WHERE id = ? AND archived_at IS NULL RETURNING id, slug`
      )
      .bind(...fields, opts.id)
      .first<{ id: number; slug: string }>();
    return r ? { ok: true, id: r.id, slug: r.slug } : { ok: false, error: 'That class no longer exists.' };
  }
  const base = slugOf(name);
  for (let n = 1; n < 50; n++) {
    const slug = n === 1 ? base : `${base}-${n}`;
    const r = await db.prepare(INSERT_CLASS).bind(...fields, slug).first<{ id: number; slug: string }>();
    if (r) return { ok: true, id: r.id, slug: r.slug };
  }
  return { ok: false, error: NO_ADDRESS };
}

export type CreateResult = { ok: true; id: number; slug: string; dates: { startsAt: string; endsAt: string }[] } | (Refusal & { /** Which day it is about, from 0. */ index?: number });

/**
 * Makes a class together with its days (Admin → Classes → Add a class): both or neither, so there is never half a
 * class. Price, places and a day must be given; nothing is guessed. A course gets all its days here, because its days
 * can't change once somebody has booked it.
 */
export async function createClass(db: D1Database, input: ClassInput & { dates?: unknown }, opts: SaveOpts & { tz: string; now?: Date }): Promise<CreateResult> {
  if (!text(input.name, 90)) return { ok: false, field: 'name', error: classNameProblem('')! };
  if (!String(input.price ?? '').trim()) return { ok: false, field: 'price', error: PRICE_EMPTY };
  if (!String(input.seats ?? '').trim() || input.seats === 0) return { ok: false, field: 'seats', error: PLACES_EMPTY };
  const checked = checkClass(input, opts);
  if (!checked.ok) return checked;
  const given = Array.isArray(input.dates) ? (input.dates as DateInput[]) : [];
  if (!given.length) return { ok: false, field: 'day', error: DAY_EMPTY, index: 0 };
  if (given.length > 60) return { ok: false, field: 'day', error: 'A class can start with at most 60 days. Add the rest after.', index: 60 };
  const dates: { startsAt: string; endsAt: string; url: string | null }[] = [];
  for (const [index, d] of given.entries()) {
    const c = checkDate(d ?? {}, opts.tz, opts.now ?? new Date());
    if (!c.ok) return { ...c, index };
    dates.push(c);
  }
  dates.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const base = slugOf(checked.name);
  for (let n = 1; n < 50; n++) {
    const slug = n === 1 ? base : `${base}-${n}`;
    // One batch is one transaction. changes() = 1: only when the row before it went in, so days never land on another
    // class that already has this address.
    const [made] = await db.batch<{ id: number; slug: string }>([
      db.prepare(INSERT_CLASS).bind(...checked.fields, slug),
      ...dates.map((d) =>
        db
          .prepare(`INSERT INTO class_dates (class_id, starts_at, ends_at, online_url) SELECT id, ?, ?, ? FROM classes WHERE slug = ? AND changes() = 1`)
          .bind(d.startsAt, d.endsAt, d.url, slug)
      ),
    ]);
    const row = made.results?.[0];
    if (row) return { ok: true, id: row.id, slug: row.slug, dates: dates.map(({ startsAt, endsAt }) => ({ startsAt, endsAt })) };
  }
  return { ok: false, error: NO_ADDRESS };
}

/** Takes a class off the site; its bookings stay for the records. */
export async function archiveClass(db: D1Database, id: number): Promise<boolean> {
  const r = await db.prepare(`UPDATE classes SET archived_at = CURRENT_TIMESTAMP, visible = 0 WHERE id = ? AND archived_at IS NULL`).bind(id).run();
  return (r.meta?.changes ?? 0) > 0;
}

/** Photos for a class: this site's own uploads and template pictures, never another site's file. */
export const classImage = (u: string) => /^\/(api\/images|templates)\/[\w./-]+$/.test(u);

const URL_OK = /^https:\/\/[^\s<>"']{3,500}$/;

export type DateResult = { ok: true; id: number; startsAt: string; endsAt: string } | Refusal;
export type DateInput = { start?: unknown; end?: unknown; onlineUrl?: unknown };

/** A day on the site's clock: a start still to come, and an end on the same day or later. */
function checkDate(input: DateInput, tz: string, now: Date): { ok: true; startsAt: string; endsAt: string; url: string | null } | Refusal {
  const start = localToUtc(String(input.start ?? ''), tz);
  const end = localToUtc(String(input.end ?? ''), tz);
  if (!start || !end) return { ok: false, field: 'day', error: 'Choose the day, and the times it starts and ends.' };
  if (end <= start) return { ok: false, field: 'ends', error: 'It ends before it starts. Check morning (AM) and afternoon (PM).' };
  if (start <= now) return { ok: false, field: 'day', error: 'That time has gone. Choose a day and time still to come.' };
  if (end.getTime() - start.getTime() > 14 * 24 * 3600_000) return { ok: false, field: 'endDay', error: 'That is longer than two weeks. Choose an earlier last day.' };
  const url = typeof input.onlineUrl === 'string' ? input.onlineUrl.trim() : '';
  if (url && !URL_OK.test(url)) return { ok: false, field: 'onlineUrl', error: 'Copy the whole link. It starts with https://' };
  return { ok: true, startsAt: toSql(start), endsAt: toSql(end), url: url || null };
}

const COURSE_BOOKED = 'People have booked, so the days can’t change now. For other days, add a new class.';

/** Adds a date to a class that exists. */
export async function addDate(db: D1Database, classId: number, input: DateInput, tz: string, now = new Date()): Promise<DateResult> {
  const d = checkDate(input, tz, now);
  if (!d.ok) return d;
  const cls = await db.prepare(`SELECT kind FROM classes WHERE id = ? AND archived_at IS NULL`).bind(classId).first<{ kind: string }>();
  if (!cls) return { ok: false, error: 'That class no longer exists.' };
  // A course with bookings keeps its dates as people booked them (no new dates added under them).
  if (cls.kind === 'course') {
    const booked = await db.prepare(`SELECT 1 AS x FROM bookings WHERE class_id = ? AND status = 'booked' LIMIT 1`).bind(classId).first();
    if (booked) return { ok: false, error: COURSE_BOOKED };
  }
  const r = await db
    .prepare(`INSERT INTO class_dates (class_id, starts_at, ends_at, online_url) VALUES (?, ?, ?, ?) RETURNING id`)
    .bind(classId, d.startsAt, d.endsAt, d.url)
    .first<{ id: number }>();
  return r ? { ok: true, id: r.id, startsAt: d.startsAt, endsAt: d.endsAt } : { ok: false, error: 'Could not add the day. Try again.' };
}

export type WeeksResult = { ok: true; added: { startsAt: string; endsAt: string }[]; /** Days the class had already. */ skipped: number } | Refusal;

/**
 * Adds the same day every week, `weeks` times counting the first, at the same time on the site's clock. All of them are
 * checked before any is added; a day the class has at that time already is left alone.
 */
export async function addWeeklyDates(db: D1Database, classId: number, input: DateInput, weeks: unknown, tz: string, now = new Date()): Promise<WeeksResult> {
  const n = Number(weeks);
  if (!Number.isInteger(n) || n < 1 || n > MAX_WEEKS) return { ok: false, field: 'weeks', error: WEEKS_WRONG };
  // The first day is checked as typed, before any date is worked out from it.
  const first = checkDate(input, tz, now);
  if (!first.ok) return first;
  const start = String(input.start ?? '').trim();
  const end = String(input.end ?? '').trim();
  const days: { startsAt: string; endsAt: string; url: string | null }[] = [];
  for (let i = 0; i < n; i++) {
    const d = { ...input, start: weeksOn(start, i), end: weeksOn(end, i) };
    const c = checkDate(d, tz, now);
    if (!c.ok) return c;
    // The hour the clocks jump over would be saved as another time without saying so.
    const skippedHour = (['start', 'end'] as const).find((k) => !exactLocalToUtc(d[k], tz));
    if (skippedHour)
      return { ok: false, field: skippedHour === 'start' ? 'starts' : 'ends', error: `The clocks go forward on ${dayWords(d[skippedHour].slice(0, 10), d.start.slice(0, 10))}, so that time does not happen then. Choose another time.` };
    days.push(c);
  }
  const cls = await db.prepare(`SELECT kind FROM classes WHERE id = ? AND archived_at IS NULL`).bind(classId).first<{ kind: string }>();
  if (!cls) return { ok: false, error: 'That class no longer exists.' };
  const BOOKED_COURSE = `SELECT 1 FROM classes c JOIN bookings b ON b.class_id = c.id WHERE c.id = ?1 AND c.kind = 'course' AND b.status = 'booked'`;
  if (await db.prepare(`${BOOKED_COURSE} LIMIT 1`).bind(classId).first()) return { ok: false, error: COURSE_BOOKED };
  // One batch is one transaction. Both conditions are asked again as each row goes in.
  const done = await db.batch<{ id: number }>(
    days.map((d) =>
      db
        .prepare(
          `INSERT INTO class_dates (class_id, starts_at, ends_at, online_url)
           SELECT ?1, ?2, ?3, ?4
            WHERE NOT EXISTS (SELECT 1 FROM class_dates WHERE class_id = ?1 AND starts_at = ?2 AND cancelled_at IS NULL)
              AND NOT EXISTS (${BOOKED_COURSE})
           RETURNING id`
        )
        .bind(classId, d.startsAt, d.endsAt, d.url)
    )
  );
  const added = days.filter((_, i) => done[i].results?.length).map(({ startsAt, endsAt }) => ({ startsAt, endsAt }));
  return { ok: true, added, skipped: days.length - added.length };
}

/** Changes a date's online link (it reaches people who booked through their booking page). */
export async function setDateLink(db: D1Database, dateId: number, url: string): Promise<boolean> {
  const u = url.trim();
  if (u && !URL_OK.test(u)) return false;
  const r = await db.prepare(`UPDATE class_dates SET online_url = ? WHERE id = ?`).bind(u || null, dateId).run();
  return (r.meta?.changes ?? 0) > 0;
}

/**
 * Cancels a date (a class) and every booking on it; for a course date with bookings, use
 * cancelCourse. Returns the bookings cancelled, for their emails and refunds.
 */
export async function cancelDate(db: D1Database, dateId: number): Promise<{ booking: BookingView; wasPaid: boolean }[]> {
  const d = await db.prepare(`UPDATE class_dates SET cancelled_at = CURRENT_TIMESTAMP WHERE id = ? AND cancelled_at IS NULL RETURNING class_id`).bind(dateId).first<{ class_id: number }>();
  if (!d) return [];
  const { results } = await db.prepare(`SELECT id FROM bookings WHERE date_id = ? AND status <> 'cancelled'`).bind(dateId).all<{ id: number }>();
  const out: { booking: BookingView; wasPaid: boolean }[] = [];
  for (const r of results ?? []) {
    const c = await cancelBooking(db, r.id, { byOwner: true, onDate: dateId });
    if (c.ok) out.push({ booking: c.booking, wasPaid: c.wasPaid });
  }
  return out;
}

/** Cancels a course: all its dates and every booking. */
export async function cancelCourse(db: D1Database, classId: number): Promise<{ booking: BookingView; wasPaid: boolean }[]> {
  await db.prepare(`UPDATE class_dates SET cancelled_at = CURRENT_TIMESTAMP WHERE class_id = ? AND cancelled_at IS NULL`).bind(classId).run();
  const { results } = await db.prepare(`SELECT id FROM bookings WHERE class_id = ? AND date_id IS NULL AND status <> 'cancelled'`).bind(classId).all<{ id: number }>();
  const out: { booking: BookingView; wasPaid: boolean }[] = [];
  for (const r of results ?? []) {
    const c = await cancelBooking(db, r.id, { byOwner: true });
    if (c.ok) out.push({ booking: c.booking, wasPaid: c.wasPaid });
  }
  return out;
}

// ── Waiting list ─────────────────────────────────────────────────────────────────────────────

/** Seats still free on a date (a class) or on the whole course. */
async function seatsFree(db: D1Database, classId: number, dateId: number | null): Promise<number> {
  const c = await db.prepare(`SELECT seats FROM classes WHERE id = ?`).bind(classId).first<{ seats: number }>();
  if (!c) return 0;
  const taken = dateId
    ? await db.prepare(`SELECT COALESCE(SUM(seats), 0) AS n FROM bookings WHERE date_id = ? AND ${HOLDING}`).bind(dateId).first<{ n: number }>()
    : await db.prepare(`SELECT COALESCE(SUM(seats), 0) AS n FROM bookings WHERE class_id = ? AND date_id IS NULL AND ${HOLDING}`).bind(classId).first<{ n: number }>();
  return Math.max(0, c.seats - num(taken?.n));
}

export type WaitResult = { ok: true; token: string; cls: ClassRow; date: ClassDate | null } | { ok: false; status: 400 | 404 | 409; error: string };

/** Joins the waiting list of a full date (or full course). Once per address; the token leaves it. */
export async function joinWaitlist(db: D1Database, input: { classId: number; dateId?: number | null; name: string; email: string; seats: number }, now = new Date()): Promise<WaitResult> {
  const name = clean(input.name, 100);
  const email = clean(input.email, 254).toLowerCase();
  const seats = Math.floor(Number(input.seats));
  if (!EMAIL.test(email)) return { ok: false, status: 400, error: 'Type an email address, like name@example.com.' };
  if (!Number.isFinite(seats) || seats < 1 || seats > MAX_SEATS_PER_BOOKING) return { ok: false, status: 400, error: `Between 1 and ${MAX_SEATS_PER_BOOKING} people.` };
  const row = await db.prepare(`SELECT * FROM classes WHERE id = ? AND visible = 1 AND archived_at IS NULL`).bind(input.classId).first<Row>();
  if (!row) return { ok: false, status: 404, error: 'That class is not open.' };
  const cls = toClass(row);
  let date: ClassDate | null = null;
  if (cls.kind === 'class') {
    const d = await db.prepare(`SELECT * FROM class_dates WHERE id = ? AND class_id = ? AND cancelled_at IS NULL`).bind(Number(input.dateId), cls.id).first<Row>();
    if (!d) return { ok: false, status: 400, error: 'Pick one of the dates.' };
    date = toDate(d);
    if (date.startsAt <= toSql(now)) return { ok: false, status: 409, error: 'That date has already begun.' };
  }
  if ((await seatsFree(db, cls.id, date?.id ?? null)) >= seats) return { ok: false, status: 409, error: 'There is room now. Book it instead.' };
  const token = crypto.randomUUID() + crypto.randomUUID().replace(/-/g, '');
  const r = await db
    .prepare(`INSERT INTO class_waitlist (class_id, date_id, name, email, seats, leave_hash) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING RETURNING id`)
    .bind(cls.id, date?.id ?? null, name, email, seats, await hashToken(token))
    .first<{ id: number }>();
  if (!r) return { ok: false, status: 409, error: 'You are already on this waiting list.' };
  return { ok: true, token, cls, date };
}

/** Leaves a waiting list by the link in its email. */
export async function leaveWaitlist(db: D1Database, token: string): Promise<boolean> {
  if (token.length < 32 || token.length > 100) return false;
  const r = await db.prepare(`DELETE FROM class_waitlist WHERE leave_hash = ?`).bind(await hashToken(token)).run();
  return (r.meta?.changes ?? 0) > 0;
}

/**
 * Seats came free: the first person in line whose seats now fit is told (once). It reserves nothing;
 * whoever books first gets the seats. Returns who to email.
 */
export async function nextInLine(db: D1Database, classId: number, dateId: number | null): Promise<{ email: string; name: string; seats: number; cls: ClassRow; date: ClassDate | null } | null> {
  // A day that was called off has no room for anyone.
  if (dateId && !(await db.prepare(`SELECT 1 AS x FROM class_dates WHERE id = ? AND cancelled_at IS NULL`).bind(dateId).first())) return null;
  const free = await seatsFree(db, classId, dateId);
  if (!free) return null;
  const w = await db
    .prepare(
      `UPDATE class_waitlist SET notified_at = CURRENT_TIMESTAMP WHERE id = (
         SELECT id FROM class_waitlist WHERE class_id = ? AND COALESCE(date_id, 0) = ? AND notified_at IS NULL AND seats <= ? ORDER BY created_at, id LIMIT 1)
       RETURNING email, name, seats`
    )
    .bind(classId, dateId ?? 0, free)
    .first<{ email: string; name: string; seats: number }>();
  if (!w) return null;
  const c = await db.prepare(`SELECT * FROM classes WHERE id = ?`).bind(classId).first<Row>();
  const d = dateId ? await db.prepare(`SELECT * FROM class_dates WHERE id = ?`).bind(dateId).first<Row>() : null;
  return c ? { ...w, cls: toClass(c), date: d ? toDate(d) : null } : null;
}

// ── Calendar file ────────────────────────────────────────────────────────────────────────────

const icsText = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const icsTime = (sql: string) => `${sql.replace(/[-: ]/g, '').slice(0, 8)}T${sql.slice(11).replace(/:/g, '')}Z`;

/** Folds a line at 75 octets (RFC 5545), continuing with a space. */
function fold(line: string): string {
  const bytes = new TextEncoder().encode(line);
  if (bytes.length <= 75) return line;
  const out: string[] = [];
  let cur = '';
  let len = 0;
  for (const ch of line) {
    const n = new TextEncoder().encode(ch).length;
    if (len + n > (out.length ? 74 : 75)) {
      out.push(cur);
      cur = '';
      len = 0;
    }
    cur += ch;
    len += n;
  }
  out.push(cur);
  return out.join('\r\n ');
}

/** A calendar file with one event per date of the booking. */
export function bookingIcs(b: BookingView, host: string, siteName: string, stamp = new Date()): string {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', `PRODID:-//publiSH//${icsText(siteName)}//EN`, 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
  for (const d of b.dates) {
    const where = d.onlineUrl ?? b.cls.place;
    lines.push(
      'BEGIN:VEVENT',
      `UID:booking-${b.id}-date-${d.id}@${host}`,
      `DTSTAMP:${icsTime(toSql(stamp))}`,
      `DTSTART:${icsTime(d.startsAt)}`,
      `DTEND:${icsTime(d.endsAt)}`,
      `SUMMARY:${icsText(`${b.cls.name} (${siteName})`)}`,
      ...(where ? [`LOCATION:${icsText(where)}`] : []),
      `DESCRIPTION:${icsText(`${b.seats} ${b.seats === 1 ? 'place' : 'places'}${d.onlineUrl ? `. Join online: ${d.onlineUrl}` : ''}`)}`,
      ...(b.status === 'cancelled' ? ['STATUS:CANCELLED'] : []),
      'END:VEVENT'
    );
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}
