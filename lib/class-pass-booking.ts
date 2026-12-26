// Booking a class with a pass (customer tools 7, part B; lib/class-passes.ts). The holder books on the class page with the
// pass's code and their own email (holder only, owner decision). In the ledger (class_pass_moves), a booking:
//   - holds the pass when it is made: a pack loses one class per seat, a term pass books one seat per class date;
//   - is released when it is cancelled before the class's own cut-off (its cancel_hours), or by the client at any time;
//   - is charged (the hold kept) when it is cancelled later, and once its class has ended (attended or a no-show);
//   - is given back (refund) when the client cancels it after it was charged.
// Each is at most once per booking (the unique indexes of migration 0118), so a repeat or a race never moves twice.
// Relative imports only: lib/classes.ts calls passSettleStatements, and the daily job charges ended classes.
import { mailboxKey } from './norm-email';
import { toSql } from './zoned-time';
import { codeHash, normalizeCode, passBalance, passFrozen, type PassRow } from './class-passes';
import { missingTable } from './d1-errors';
import { TERM_UPCOMING_MAX } from './email/templates/class-pass';

export { TERM_UPCOMING_MAX };

/**
 * The pass a code and email are for: the code's pass, if its holder's mailbox is this email's. Else null. A database
 * error throws (the route answers 500 and counts no miss): "couldn't read" is never "wrong code".
 */
export async function passForCode(db: D1Database, code: unknown, email: unknown): Promise<PassRow | null> {
  const c = normalizeCode(code);
  if (!c || typeof email !== 'string') return null;
  let p: PassRow | null;
  try {
    p = await db.prepare('SELECT * FROM class_passes WHERE code_hash = ?').bind(await codeHash(c)).first<PassRow>();
  } catch (err) {
    if (missingTable(err)) return null;
    throw err;
  }
  if (!p || mailboxKey(p.holder_email) !== mailboxKey(email)) return null;
  return p;
}

export interface PassTarget {
  classId: number;
  kind: 'class' | 'course';
  priceCents: number;
  /** The date booked (a class): its id, start and end (SQL time). */
  dateId: number | null;
  startsAt: string | null;
  endsAt?: string | null;
  seats: number;
}

/**
 * Why this pass can't book this (said to its holder, who proved it with the code and their email), or null when it can.
 * Checked again in the statement that holds it (holdPass), so a race can't get past these.
 */
export async function passProblem(db: D1Database, p: PassRow, t: PassTarget): Promise<string | null> {
  if (t.kind === 'course') return 'A course is booked and paid for in full: passes are for single classes.';
  if (t.priceCents <= 0) return 'This class is free: book it without a pass.';
  if (p.status !== 'active') return p.status === 'pending_payment' ? 'This pass isn’t paid for yet.' : 'This pass is closed, so it can’t book classes.';
  if (await passFrozen(db, p)) return 'This pass can’t be used right now. Please contact us.';
  if (p.scope === 'chosen') {
    const inScope = await db.prepare('SELECT 1 AS x FROM class_pass_classes WHERE pass_id = ? AND class_id = ?').bind(p.id, t.classId).first();
    if (!inScope) return 'This pass isn’t for this class.';
  }
  if (p.kind === 'pack') {
    const left = await passBalance(db, p.id);
    if (left < t.seats) return left > 0 ? `This pass has ${left} ${left === 1 ? 'class' : 'classes'} left: book ${left === 1 ? '1 place' : `up to ${left} places`}.` : 'This pass has no classes left.';
    return null;
  }
  if (t.seats !== 1) return 'An unlimited pass books one place on each date.';
  if (!p.ends_at || !t.startsAt || t.startsAt >= p.ends_at) return 'This pass ends before that date.';
  const twice = await db
    .prepare(`SELECT 1 AS x FROM bookings WHERE pass_id = ? AND date_id = ? AND status <> 'cancelled' LIMIT 1`)
    .bind(p.id, t.dateId)
    .first();
  if (twice) return 'This pass already has a place on that date.';
  // At most TERM_UPCOMING_MAX classes still to come, and never two at the same time (owner decision).
  const nowSql = toSql(new Date());
  const upcoming = await db
    .prepare(`SELECT COUNT(*) AS n FROM bookings b JOIN class_dates d ON d.id = b.date_id WHERE b.pass_id = ? AND b.status = 'booked' AND d.ends_at > ?`)
    .bind(p.id, nowSql)
    .first<{ n: number }>();
  if ((upcoming?.n ?? 0) >= TERM_UPCOMING_MAX)
    return `An unlimited pass holds up to ${TERM_UPCOMING_MAX} classes still to come at a time. You can book another once one of them has passed, or if you cancel one.`;
  if (t.endsAt) {
    const clash = await db
      .prepare(
        `SELECT 1 AS x FROM bookings b JOIN class_dates d ON d.id = b.date_id
          WHERE b.pass_id = ? AND b.status = 'booked' AND d.starts_at < ? AND ? < d.ends_at LIMIT 1`
      )
      .bind(p.id, t.endsAt, t.startsAt)
      .first();
    if (clash) return 'This class is at the same time as another class booked with this pass.';
  }
  return null;
}

/**
 * Holds the pass for a booking just made (lib/classes.ts book()), in one batch: the hold goes in only while every rule
 * still holds (active, not disputed, for this class, classes left or the date inside the term and not booked on it yet),
 * and only then does the booking become a pass booking (booked, nothing to pay, any payment wait ended). The booking and
 * its date must still stand: one cancelled a moment earlier (its date cancelled by the client) is never held. Backstop:
 * a hold whose booking didn't become a pass booking is released in the same batch, so no class is ever lost. Returns
 * whether it booked; if not, the caller cancels the booking.
 */
export async function holdPass(db: D1Database, passId: number, bookingId: number, t: PassTarget, now = new Date()): Promise<boolean> {
  const [hold, booked] = await db.batch([
    db
      .prepare(
        `INSERT INTO class_pass_moves (pass_id, kind, credits, booking_id, created_at)
         SELECT p.id, 'hold', CASE p.kind WHEN 'pack' THEN -?3 ELSE 0 END, ?2, ?6
           FROM class_passes p
          WHERE p.id = ?1 AND p.status = 'active'
            AND EXISTS (SELECT 1 FROM bookings bk JOIN class_dates cd ON cd.id = bk.date_id
                         WHERE bk.id = ?2 AND bk.status <> 'cancelled' AND cd.cancelled_at IS NULL)
            AND NOT EXISTS (SELECT 1 FROM class_pass_disputes d WHERE d.payment_intent_id = p.payment_intent_id AND d.status = 'open')
            AND EXISTS (SELECT 1 FROM classes c WHERE c.id = ?4 AND c.kind = 'class' AND c.price_cents > 0)
            AND (p.scope = 'all' OR EXISTS (SELECT 1 FROM class_pass_classes pc WHERE pc.pass_id = p.id AND pc.class_id = ?4))
            AND ((p.kind = 'pack' AND (SELECT COALESCE(SUM(credits), 0) FROM class_pass_moves m WHERE m.pass_id = p.id) >= ?3)
              OR (p.kind = 'term' AND ?3 = 1
                  AND (SELECT starts_at FROM class_dates WHERE id = ?5) < p.ends_at
                  AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.pass_id = p.id AND b.date_id = ?5 AND b.status <> 'cancelled' AND b.id <> ?2)
                  -- At most ?7 classes still to come, none at the same time as this one (an end equal to a start isn't).
                  AND (SELECT COUNT(*) FROM bookings b JOIN class_dates d ON d.id = b.date_id
                        WHERE b.pass_id = p.id AND b.status = 'booked' AND b.id <> ?2 AND d.ends_at > ?6) < ?7
                  AND NOT EXISTS (SELECT 1 FROM bookings b JOIN class_dates d ON d.id = b.date_id JOIN class_dates t ON t.id = ?5
                        WHERE b.pass_id = p.id AND b.status = 'booked' AND b.id <> ?2 AND d.starts_at < t.ends_at AND t.starts_at < d.ends_at)))`
      )
      .bind(passId, bookingId, t.seats, t.classId, t.dateId, toSql(now), TERM_UPCOMING_MAX),
    db
      .prepare(
        `UPDATE bookings SET pass_id = ?1, amount_cents = 0, status = 'booked', pending_token = NULL
          WHERE id = ?2 AND status <> 'cancelled' AND EXISTS (SELECT 1 FROM class_pass_moves WHERE booking_id = ?2 AND pass_id = ?1 AND kind = 'hold')`
      )
      .bind(passId, bookingId),
    db
      .prepare(
        `INSERT INTO class_pass_moves (pass_id, kind, credits, booking_id, reason, created_at)
         SELECT m.pass_id, 'release', -m.credits, m.booking_id, 'not booked', ?3
           FROM class_pass_moves m
          WHERE m.booking_id = ?2 AND m.pass_id = ?1 AND m.kind = 'hold'
            AND NOT EXISTS (SELECT 1 FROM bookings WHERE id = ?2 AND pass_id = ?1 AND status = 'booked')
            AND NOT EXISTS (SELECT 1 FROM class_pass_moves s WHERE s.booking_id = ?2 AND s.kind IN ('charge', 'release'))`
      )
      .bind(passId, bookingId, toSql(now)),
  ]);
  return (hold.meta?.changes ?? 0) === 1 && (booked.meta?.changes ?? 0) === 1;
}

export type PassSettle = 'released' | 'used' | 'given back' | 'pass inactive' | 'pass closed' | null;

/**
 * What cancelling a pass booking does to its pass (lib/classes.ts cancelBooking), as statements for the same batch as
 * the cancel, so the two never come apart (a failure leaves both undone). The client's cancel always gives the class
 * back (a release, or a refund move once it was charged); the holder's gives it back before the class's cut-off and
 * counts it as used after. A pass no longer active (refunded or closed) gets nothing back: the class counts as used, so
 * a closed pass's ledger never goes above what it had. Each statement only acts once the booking is cancelled and the
 * move isn't there yet. `outcome`: what it does, for the email ('pass inactive': the pass is no longer active, so it
 * doesn't change); null for a booking not made with a pass. ('pass closed' is cancelBooking's, when it cancels because
 * the pass closed: lib/class-pass-close.ts.)
 */
export async function passSettleStatements(
  db: D1Database,
  bookingId: number,
  o: { byOwner: boolean; beforeCutoff: boolean; now?: Date; reason?: string }
): Promise<{ stmts: D1PreparedStatement[]; outcome: PassSettle }> {
  const now = toSql(o.now ?? new Date());
  const hold = await db
    .prepare(`SELECT m.pass_id, m.credits, p.status FROM class_pass_moves m JOIN class_passes p ON p.id = m.pass_id WHERE m.booking_id = ? AND m.kind = 'hold'`)
    .bind(bookingId)
    .first<{ pass_id: number; credits: number; status: string }>();
  if (!hold) return { stmts: [], outcome: null };
  const settled = await db.prepare(`SELECT kind FROM class_pass_moves WHERE booking_id = ? AND kind IN ('charge', 'release')`).bind(bookingId).first<{ kind: string }>();
  const active = hold.status === 'active';
  const back = active && (o.byOwner || o.beforeCutoff);
  const cancelled = `(SELECT status FROM bookings WHERE id = ?) = 'cancelled'`;
  if (!settled) {
    const reason = o.reason ?? (back ? (o.byOwner ? 'cancelled by us' : 'cancelled in time') : active ? 'cancelled late' : 'pass not active');
    return {
      stmts: [
        db
          .prepare(
            `INSERT INTO class_pass_moves (pass_id, kind, credits, booking_id, reason, created_at)
             SELECT ?, ?, ?, ?, ?, ? WHERE ${cancelled} AND NOT EXISTS (SELECT 1 FROM class_pass_moves WHERE booking_id = ? AND kind IN ('charge', 'release'))`
          )
          .bind(hold.pass_id, back ? 'release' : 'charge', back ? -hold.credits : 0, bookingId, reason, now, bookingId, bookingId),
      ],
      outcome: back ? 'released' : active ? 'used' : 'pass inactive',
    };
  }
  if (settled.kind === 'charge' && o.byOwner && active) {
    return {
      stmts: [
        db
          .prepare(
            `INSERT INTO class_pass_moves (pass_id, kind, credits, booking_id, reason, created_at)
             SELECT ?, 'refund', ?, ?, 'cancelled by us', ? WHERE ${cancelled} AND NOT EXISTS (SELECT 1 FROM class_pass_moves WHERE booking_id = ? AND kind = 'refund')`
          )
          .bind(hold.pass_id, -hold.credits, bookingId, now, bookingId, bookingId),
      ],
      outcome: 'given back',
    };
  }
  return { stmts: [], outcome: null };
}

/**
 * The daily job: a pass booking whose class has ended is charged (attended, or a no-show: it counts as used). Returns how
 * many. Never throws.
 */
export async function chargeEndedPassBookings(db: D1Database, now = new Date()): Promise<number> {
  try {
    const r = await db
      .prepare(
        `INSERT INTO class_pass_moves (pass_id, kind, credits, booking_id, reason, created_at)
         SELECT m.pass_id, 'charge', 0, m.booking_id, 'class held', ?
           FROM class_pass_moves m JOIN bookings b ON b.id = m.booking_id JOIN class_dates d ON d.id = b.date_id
          WHERE m.kind = 'hold' AND b.status = 'booked' AND d.ends_at <= ? AND d.cancelled_at IS NULL
            AND NOT EXISTS (SELECT 1 FROM class_pass_moves s WHERE s.booking_id = m.booking_id AND s.kind IN ('charge', 'release'))
          LIMIT 500`
      )
      .bind(toSql(now), toSql(now))
      .run();
    return r.meta?.changes ?? 0;
  } catch (err) {
    console.error('[class-passes] charging ended bookings failed', err instanceof Error ? err.message : err);
    return 0;
  }
}
