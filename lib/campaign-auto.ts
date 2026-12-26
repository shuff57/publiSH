// Email campaigns, step 4 (migration 0095): the three automatic emails (owner, 2026-12-11/12). Each is off until the client
// switches it on in Admin → Email, and starts as a short plain draft in the site's name, edited with the same blocks.
// - Welcome: queued when someone confirms their sign-up (lib/newsletter.ts confirmJoin), sent by the next hourly run,
//   never inline. Once per person (its sends sit under its template: UNIQUE(campaign_id, email)); someone who leaves and
//   joins again later gets a second welcome, since leaving deletes their send rows.
// - Thank-you after an order: N days after a paid order (1 to 14, 3 by default), once per order. It goes to the address
//   on the order's customer row (for a guest checkout, the address they typed), only if that address is confirmed on
//   the list; the email carries no order details.
// - Follow-up after a class: "the day after" is 24 hours after the date's ends_at, in UTC; once per date. A course gets
//   one follow-up ever, 24 hours after its last (not cancelled) date.
// Both only to buyers and bookers on the confirmed list. Nothing due before the email was last switched on is sent
// (switching off and on again never sends rows queued before), and nothing more than LATE_HOURS late: a welcome counted
// from when it was queued, a thank-you or follow-up from when its run was due, retries included. Right before each send
// the order must still be paid and the booking still booked. Everything from steps 1–3 applies: the locks, the hourly
// cap (these go first, before campaigns), the suppression check right before each send, a fresh leave link per send.
// Relative imports only: the Worker's hourly run (lib/campaign-run.ts) finds what is due and sends it.
import { toSql } from './zoned-time';

export const AUTO_KINDS = ['welcome', 'order_thanks', 'class_followup'] as const;
export type AutoKind = (typeof AUTO_KINDS)[number];
export const isAutoKind = (v: unknown): v is AutoKind => (AUTO_KINDS as readonly string[]).includes(v as string);

export const MIN_DAYS = 1;
export const MAX_DAYS = 14;
export const DEFAULT_DAYS = 3;
/** Runs one hourly run may start for automatic emails (each a database batch). */
export const MAX_TRIGGERS_PER_RUN = 20;

export const AUTO_LABEL: Record<AutoKind, string> = {
  welcome: 'Welcome',
  order_thanks: 'Thank you for your order',
  class_followup: 'After a class',
};

/** The short plain starter draft each automatic email begins as, in the site's name. */
export function starterDraft(kind: AutoKind, siteName: string): { subject: string; preheader: string; blocks: { type: 'heading' | 'text'; text: string }[] } {
  switch (kind) {
    case 'welcome':
      return {
        subject: `Welcome to ${siteName}`,
        preheader: 'Thank you for joining our email list.',
        blocks: [
          { type: 'heading', text: `Welcome to ${siteName}` },
          { type: 'text', text: 'Thank you for joining our email list. We’ll be in touch now and then with news.' },
        ],
      };
    case 'order_thanks':
      return {
        subject: `Thank you for your order from ${siteName}`,
        preheader: 'We hope you love it.',
        blocks: [
          { type: 'heading', text: 'Thank you for your order' },
          { type: 'text', text: `Thank you for choosing ${siteName}. We hope you love it. If anything isn’t right, just reply and we’ll help.` },
        ],
      };
    case 'class_followup':
      return {
        subject: `Thank you for coming to ${siteName}`,
        preheader: 'We hope you enjoyed it.',
        blocks: [
          { type: 'heading', text: 'Thank you for coming' },
          { type: 'text', text: `It was lovely to have you at ${siteName}. We hope to see you at another class soon.` },
        ],
      };
  }
}

type Due = { key: string; due: string; id: number };

/** Confirmed on the list, as the list stores it. */
const LISTED = (col: string) => `EXISTS (SELECT 1 FROM newsletter_subscribers n WHERE n.email = lower(trim(${col})) AND n.confirmed_at IS NOT NULL)`;
/** A paid order: everything but these (lib/types.ts NOT_PAID_STATUSES). */
const NOT_PAID = `'pending_payment', 'cancelled', 'refunded'`;
/** The live template for a kind, switched on. */
const TEMPLATE = (kind: AutoKind) => `SELECT id, auto_days, auto_on_at FROM email_campaigns WHERE kind = '${kind}' AND parent_id IS NULL AND auto_on = 1`;
/** Due by now, not more than the late limit ago, and not before the email was switched on. */
const window = (dueExpr: string) => `AND ${dueExpr} <= ? AND ${dueExpr} > ? AND ${dueExpr} > t.auto_on_at`;

/**
 * Starts a run for each order and class whose automatic email is due (at most `limit`), each in ONE batch: the run (a
 * child of the template, its content copied, made once: the unique trigger key) and its recipients together, enqueued
 * only for the run made in that batch, and never built again. Returns how many runs it started and the database calls
 * it made (at most AUTO_OPS_BOUND, charged to the hourly run's budget up front).
 */
export async function startDueAutomatics(db: D1Database, now: Date, lateHours: number, limit: number, hasClasses: boolean): Promise<{ started: number; calls: number }> {
  const nowSql = toSql(now);
  const lateSql = toSql(new Date(now.getTime() - lateHours * 3_600_000));
  let started = 0;
  let calls = 0;
  // Bounded by batches TRIED, not runs started: an insert another run beat us to (or one switched off meanwhile) still
  // costs a call.
  let tried = 0;
  const start = async (kind: AutoKind, items: Due[], recipients: string) => {
    for (const it of items) {
      if (tried >= limit) return;
      tried++;
      const results = await db.batch([
        db
          .prepare(
            `INSERT OR IGNORE INTO email_campaigns (kind, subject, preheader, blocks_json, status, send_at, started_at, parent_id, trigger_key)
             SELECT kind, subject, preheader, blocks_json, 'sending', ?, ?, id, ? FROM email_campaigns WHERE kind = ? AND parent_id IS NULL AND auto_on = 1`
          )
          .bind(it.due, nowSql, it.key, kind),
        db
          .prepare(
            `INSERT OR IGNORE INTO email_sends (campaign_id, email, leave_hash, status, created_at)
             SELECT c.id, lower(trim(x.email)), 'queued:' || lower(hex(randomblob(16))), 'queued', ?
               FROM email_campaigns c, (${recipients}) x
              WHERE c.trigger_key = ? AND c.started_at = ? AND c.parent_id = (SELECT id FROM email_campaigns WHERE kind = ? AND parent_id IS NULL)`
          )
          .bind(nowSql, it.id, it.key, nowSql, kind),
      ]);
      calls++;
      if ((results[0]?.meta?.changes ?? 0) > 0) started++;
    }
  };

  // Thank-you: N days after a paid order, to its buyer if on the confirmed list.
  const orderDue = "datetime(o.created_at, '+' || t.auto_days || ' days')";
  const orders = await db
    .prepare(
      `SELECT 'order:' || o.id AS key, ${orderDue} AS due, o.id AS id
         FROM orders o JOIN customers cu ON cu.id = o.customer_id, (${TEMPLATE('order_thanks')}) t
        WHERE o.status NOT IN (${NOT_PAID}) AND ${LISTED('cu.email')}
          AND NOT EXISTS (SELECT 1 FROM email_campaigns c WHERE c.parent_id = t.id AND c.trigger_key = 'order:' || o.id)
          ${window(orderDue)}
        ORDER BY o.id LIMIT ?`
    )
    .bind(nowSql, lateSql, limit - tried)
    .all<Due>();
  calls++;
  await start('order_thanks', orders.results ?? [], `SELECT cu.email AS email FROM orders o JOIN customers cu ON cu.id = o.customer_id WHERE o.id = ? AND o.status NOT IN (${NOT_PAID}) AND ${LISTED('cu.email')}`);

  if (!hasClasses || tried >= limit) return { started, calls };
  // Follow-up: the day after a class date ends (one run per date), and after a course's last date (one run per course).
  const BOOKED = `b.status = 'booked' AND b.scrubbed_at IS NULL AND ${LISTED('b.email')}`;
  const dateDue = "datetime(d.ends_at, '+1 day')";
  const dates = await db
    .prepare(
      `SELECT 'date:' || d.id AS key, ${dateDue} AS due, d.id AS id
         FROM class_dates d JOIN classes cl ON cl.id = d.class_id, (${TEMPLATE('class_followup')}) t
        WHERE cl.kind = 'class' AND d.cancelled_at IS NULL
          AND EXISTS (SELECT 1 FROM bookings b WHERE b.date_id = d.id AND ${BOOKED})
          AND NOT EXISTS (SELECT 1 FROM email_campaigns c WHERE c.parent_id = t.id AND c.trigger_key = 'date:' || d.id)
          ${window(dateDue)}
        ORDER BY d.id LIMIT ?`
    )
    .bind(nowSql, lateSql, limit - tried)
    .all<Due>();
  calls++;
  await start('class_followup', dates.results ?? [], `SELECT b.email AS email FROM bookings b WHERE b.date_id = ? AND ${BOOKED}`);
  if (tried >= limit) return { started, calls };
  const courses = await db
    .prepare(
      `SELECT 'course:' || cl.id AS key, datetime(MAX(d.ends_at), '+1 day') AS due, cl.id AS id, t.auto_on_at AS on_at
         FROM classes cl JOIN class_dates d ON d.class_id = cl.id AND d.cancelled_at IS NULL, (${TEMPLATE('class_followup')}) t
        WHERE cl.kind = 'course'
          AND EXISTS (SELECT 1 FROM bookings b WHERE b.class_id = cl.id AND b.date_id IS NULL AND ${BOOKED})
          AND NOT EXISTS (SELECT 1 FROM email_campaigns c WHERE c.parent_id = t.id AND c.trigger_key = 'course:' || cl.id)
        GROUP BY cl.id, t.auto_on_at
       HAVING due <= ? AND due > ? AND due > on_at
        ORDER BY cl.id LIMIT ?`
    )
    .bind(nowSql, lateSql, limit - tried)
    .all<Due>();
  calls++;
  await start('class_followup', courses.results ?? [], `SELECT b.email AS email FROM bookings b WHERE b.class_id = ? AND b.date_id IS NULL AND ${BOOKED}`);
  return { started, calls };
}

/** Database calls startDueAutomatics can make at most, charged to the run's budget before it runs. */
export const AUTO_OPS_BOUND = 3 + MAX_TRIGGERS_PER_RUN;

/**
 * Still worth sending, for a queued automatic row `s` (one `?`: the late limit). Its email is switched on, the row was
 * queued since it was last switched on (switching off and on again never sends old rows), and it is not more than the
 * late limit late: a welcome counted from when it was queued, a thank-you or follow-up from when its run was due (its
 * send_at), so a run started late and then retried can't go out later than the limit.
 */
export const FRESH = (s: string) => `EXISTS (
  SELECT 1 FROM email_campaigns r JOIN email_campaigns t ON t.id = COALESCE(r.parent_id, r.id)
   WHERE r.id = ${s}.campaign_id AND t.parent_id IS NULL AND t.auto_on = 1 AND ${s}.created_at >= t.auto_on_at
     AND (CASE WHEN r.parent_id IS NULL THEN ${s}.created_at ELSE r.send_at END) > ?)`;

/**
 * What triggered a run, still true right before each send (one `?`: the run's order, date or class id): the order still
 * paid (not refunded or cancelled since), the booking still booked. A welcome has none. Refuses a key it can't read.
 */
export function stillDue(kind: string, triggerKey: string | null): { sql: string; args: unknown[] } {
  if (kind === 'welcome') return { sql: '', args: [] };
  const m = /^(order|date|course):(\d+)$/.exec(triggerKey ?? '');
  const id = m ? Number(m[2]) : NaN;
  const booked = `b.status = 'booked' AND b.scrubbed_at IS NULL AND lower(trim(b.email)) = email_sends.email`;
  if (kind === 'order_thanks' && m?.[1] === 'order')
    return {
      sql: ` AND EXISTS (SELECT 1 FROM orders o JOIN customers cu ON cu.id = o.customer_id WHERE o.id = ? AND o.status NOT IN (${NOT_PAID}) AND lower(trim(cu.email)) = email_sends.email)`,
      args: [id],
    };
  if (kind === 'class_followup' && m?.[1] === 'date') return { sql: ` AND EXISTS (SELECT 1 FROM bookings b WHERE b.date_id = ? AND ${booked})`, args: [id] };
  if (kind === 'class_followup' && m?.[1] === 'course')
    return { sql: ` AND EXISTS (SELECT 1 FROM bookings b WHERE b.class_id = ? AND b.date_id IS NULL AND ${booked})`, args: [id] };
  return { sql: ' AND 0', args: [] };
}
