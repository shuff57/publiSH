// Retention purge (privacy policy: "Retention"). Deletes data past the windows below. It runs
// daily from the Worker's scheduled() handler (custom-worker.js, cron in wrangler.toml). Keep the
// windows and app/privacy/page.tsx in step.
import { purgeTryTests } from './try-tests';
import { fingerprint, suppressionKey } from './email-suppression';
import { LONGEST_RATE_WINDOW_SEC } from './rate-policies';

export const RETENTION_DAYS = {
  // Contact-form messages copied into Admin → Contacts (lib/contacts.ts). Decided 2026-12-06: 90 days.
  contactMessages: 90,
  // The owner's notes and status for someone the site no longer holds anything else on (no account,
  // message or restock sign-up left): deleted this long after they were written.
  orphanContactNotes: 90,
  emailLog: 90,
  // Campaign send records (email_sends, migrations 0087/0091/0097): the address is kept this long after the email went
  // (or was queued, for one that never went), then replaced by its keyed fingerprint. The leave link keeps working.
  emailSends: 90,
  // Class bookings paid at the class (or free): name, email and phone go this long after the last date.
  // Paid bookings keep theirs ORDER_RECORD_YEARS, like orders (decided 2026-12-08).
  bookingsUnpaid: 90,
  // Data-request log (privacy_requests, migration 0035): a request is deleted this long after it was
  // marked done. Open requests are never purged.
  privacyRequests: 730,
  // Reset tokens are short-lived; expired ones are kept a day for debugging, then deleted.
  resetTokenGraceDays: 1,
} as const;

// Orders of a deleted account keep their shipping address this long after the order last
// changed (delivered), to cover the return window and delivery disputes; then it is cleared.
export const DELETED_ACCOUNT_ADDRESS_HOLD_DAYS = 30;
// Order records (totals, items, dates) are kept this long; past it the address, notes and
// order-view link are cleared from every order. The rows themselves stay (no tax purge code).
export const ORDER_RECORD_YEARS = 7;

// Data-request confirmation links (/privacy/request) last this long; unconfirmed requests are deleted after it.
export const PRIVACY_CONFIRM_TTL_HOURS = 24;

// Restock confirmation links last this long; unconfirmed sign-ups older than that are deleted.
export const STOCK_CONFIRM_TTL_DAYS = 7;

// Email-list confirmation links (lib/newsletter.ts) last this long; unconfirmed sign-ups are then deleted.
export const NEWSLETTER_CONFIRM_TTL_DAYS = 7;
// Not purged, on purpose: email_suppressed (migration 0087) keeps a keyed fingerprint of each address that left, was
// removed, bounced or complained, with no expiry, so it is never emailed again (the privacy policy says so). It holds no
// address. email_sends rows are aged (ageSendRecords below), not deleted: after RETENTION_DAYS.emailSends they hold the
// fingerprint instead of the address, so each email's leave link still works; they go when the address leaves the list.

/** Addresses aged per database batch (two statements each), and batches per daily run (see ageSendRecords). */
export const SEND_AGE_PER_BATCH = 50;
export const SEND_AGE_BATCHES = 40;

// Not purged either: review_optout (0102, lib/review-optout.ts), a keyed fingerprint of each address that pressed "Don't ask
// me again" on a review email, and autoreply_optout (0102, lib/form-autoreply.ts), one of each mailbox that pressed
// "Don't send me these" on a contact form auto-reply; each is what keeps that promise. They hold no address.
// The contact form auto-reply's limit (form_autoreplies, 0102, lib/form-autoreply.ts): a keyed fingerprint and a time,
// deleted by the daily purge once older than this (the longest window is 24 hours), so a row lasts up to about 3 days:
// the privacy policy says "up to 3 days".
export const AUTOREPLY_KEEP_HOURS = 48;

// The abandoned-cart reminder (0105, lib/cart-reminders.ts): a saved tick goes 48 hours after it was saved (KEEP_HOURS
// there), and each reminder's per-mailbox fingerprint after 8 days (its window is 7). cart_reminder_optout is never
// purged: it is what keeps "Don't send me these".
export const CART_KEEP_HOURS = 48;
export const CART_SENDS_KEEP_DAYS = 8;
// Quotes never paid (0106, lib/quotes.ts KEEP_UNPAID_DAYS): deleted this long after they expire or are cancelled.
export const QUOTE_KEEP_UNPAID_DAYS = 90;
// Class passes (0118, lib/class-passes.ts): a purchase never paid is deleted this long after it was started (one whose
// payment Stripe couldn't settle is kept, without its holder's name and email); the holder's name and email go
// PASS_HOLDER_KEEP_YEARS after the pass is done (refunded or closed, a term pass ended, a pack used up, or paid after it
// was cancelled). A pack with classes left never expires, so its holder stays. The sale itself (price, tax, refunds, the
// ledger) stays, like orders.
export const PASS_UNPAID_KEEP_DAYS = 30;
export const PASS_HOLDER_KEEP_YEARS = 2;
// Gift cards (0113, lib/gift-cards.ts): the note and who a card was for, 90 days after it was sent; a purchase never
// paid, 30 days after it was started. The card and its ledger stay (the balance is the holder's money).
export const GIFT_NOTE_KEEP_DAYS = 90;
export const GIFT_UNPAID_KEEP_DAYS = 30;

// A rate-limit counter is deleted an hour after the longest window could still be using it (lib/rate-policies.ts), so
// no counter is cut short: the daily limits (24 h windows) hold for the whole day. Derived, so a longer window added
// later is covered too.
export const RATE_LIMIT_PURGE_SECONDS = LONGEST_RATE_WINDOW_SEC + 60 * 60;
/** The same, in whole hours, for the privacy policy. */
export const RATE_LIMIT_PURGE_HOURS = Math.ceil(RATE_LIMIT_PURGE_SECONDS / 3600);

export type PurgeResult = Record<
  'contactMessages' | 'contactReplies' | 'contactNotes' | 'contactPeople' | 'contactTags' | 'checkoutReminders' | 'cartReminderSends' | 'emailLog' | 'emailSends' | 'resetTokens' | 'stockNotifications' | 'deletedAccountAddresses' | 'oldOrderDetails' | 'rateLimits' | 'privacyRequests' | 'privacyRequestConfirmations' | 'newsletterPending' | 'bookings' | 'waitlist' | 'formAutoreplies' | 'tryTests' | 'quotes' | 'classPasses' | 'giftCards',
  number
>;

// A Contacts row's email that nothing else on the site mentions any more (run after the message purge).
const GONE = `email NOT IN (SELECT lower(trim(email)) FROM customers WHERE email NOT LIKE 'deleted-%@deleted.invalid')
  AND email NOT IN (SELECT lower(trim(email)) FROM contact_messages)
  AND email NOT IN (SELECT lower(trim(email)) FROM stock_notifications WHERE confirmed_at IS NOT NULL)
  AND email NOT IN (SELECT email FROM newsletter_subscribers WHERE confirmed_at IS NOT NULL)
  AND email NOT IN (SELECT lower(trim(email)) FROM bookings WHERE scrubbed_at IS NULL)`;

/**
 * Campaign send records past RETENTION_DAYS.emailSends lose their address: email_sends.email becomes 'fp:' + the keyed
 * fingerprint (lib/email-suppression.ts). The row keeps its leave_hash, so the leave link in that email still works
 * (lib/newsletter.ts leaveBySend finds the list row by the same fingerprint, which is stored on the list row in the same
 * batch). A row still queued that long can never go (every late limit is two days): it is skipped and aged too. One
 * batch per SEND_AGE_PER_BATCH addresses, at most SEND_AGE_BATCHES a day; the rest wait for the next day. Without a
 * fingerprint key nothing is aged (an address is never replaced by something unkeyed) and the failure is logged.
 */
export async function ageSendRecords(db: D1Database, secret?: string): Promise<number> {
  const key = await suppressionKey(secret);
  if (!key) {
    console.error('[retention] no fingerprint key: campaign send records not aged');
    return 0;
  }
  const window = `-${RETENTION_DAYS.emailSends} days`;
  const old = `email NOT LIKE 'fp:%' AND COALESCE(sent_at, created_at) < datetime('now', ?)`;
  let aged = 0;
  for (let i = 0; i < SEND_AGE_BATCHES; i++) {
    const rows = (await db.prepare(`SELECT DISTINCT email FROM email_sends WHERE ${old} LIMIT ?`).bind(window, SEND_AGE_PER_BATCH).all<{ email: string }>()).results ?? [];
    if (!rows.length) break;
    const statements: D1PreparedStatement[] = [];
    for (const { email } of rows) {
      const hash = await fingerprint(email, key);
      if (!hash) return aged;
      // The list row first learns the fingerprint, in the same batch, so an aged row's list row can always be found.
      statements.push(db.prepare('UPDATE newsletter_subscribers SET email_hash = ? WHERE email = ?').bind(hash, email));
      // OR REPLACE: an older aged row of the same address in the same campaign (kept through a deletion by address
      // that predates this) gives way, so one stale row can never block the batch for good.
      statements.push(
        db
          .prepare(`UPDATE OR REPLACE email_sends SET email = ?, status = CASE WHEN status = 'queued' THEN 'skipped' ELSE status END WHERE email = ? AND ${old}`)
          .bind(`fp:${hash}`, email, window)
      );
    }
    const results = await db.batch(statements);
    for (let j = 1; j < results.length; j += 2) aged += results[j].meta?.changes ?? 0;
    if (rows.length < SEND_AGE_PER_BATCH) break;
  }
  return aged;
}

/** `secret`: the Worker's AUTH_SECRET, for the send records' fingerprints (the daily run passes env's). */
export async function purgeExpiredData(db: D1Database, opts: { secret?: string } = {}): Promise<PurgeResult> {
  const ago = (days: number) => `-${days} days`;
  const run = async (sql: string, ...binds: string[]) =>
    (await db.prepare(sql).bind(...binds).run()).meta?.changes ?? 0;
  return {
    contactMessages: await run(
      `DELETE FROM contact_messages WHERE created_at < datetime('now', ?)`,
      ago(RETENTION_DAYS.contactMessages)
    ),
    // The owner's sent answers go with the messages they answer (lib/contact-replies.ts).
    contactReplies: await run(
      `DELETE FROM contact_notes WHERE substr(body, 1, 1) = char(2) AND created_at < datetime('now', ?)`,
      ago(RETENTION_DAYS.contactMessages)
    ).catch(() => 0),
    // Tolerate missing tables (migration 0056 not applied yet) so the rest of the purge is unaffected.
    contactNotes: await run(
      `DELETE FROM contact_notes WHERE created_at < datetime('now', ?) AND ${GONE}`,
      ago(RETENTION_DAYS.orphanContactNotes)
    ).catch((err) => {
      console.error('[retention] contact_notes purge failed', err);
      return 0;
    }),
    contactPeople: await run(
      `DELETE FROM contact_people WHERE updated_at < datetime('now', ?) AND ${GONE}
         AND email NOT IN (SELECT email FROM contact_notes)`,
      ago(RETENTION_DAYS.orphanContactNotes)
    ).catch((err) => {
      console.error('[retention] contact_people purge failed', err);
      return 0;
    }),
    // The owner's tags on a person (migration 0103), like their notes: 90 days after the site holds nothing else about them.
    contactTags: await run(
      `DELETE FROM contact_tag_people WHERE at < datetime('now', ?) AND ${GONE}`,
      ago(RETENTION_DAYS.orphanContactNotes)
    ).catch((err) => {
      console.error('[retention] contact_tag_people purge failed', err);
      return 0;
    }),
    // A saved "Email me a reminder if I don't finish" tick (migration 0105, lib/cart-reminders.ts): 48 hours after it was
    // saved, whatever happened. Tolerates the table missing (0105 not applied yet).
    checkoutReminders: await run(`DELETE FROM checkout_reminders WHERE created_at < datetime('now', ?)`, `-${CART_KEEP_HOURS} hours`).catch((err) => {
      console.error('[retention] checkout_reminders purge failed', err);
      return 0;
    }),
    // The fingerprints that keep one reminder per mailbox a week: after 8 days.
    cartReminderSends: await run(`DELETE FROM cart_reminder_sends WHERE at < datetime('now', ?)`, ago(CART_SENDS_KEEP_DAYS)).catch((err) => {
      console.error('[retention] cart_reminder_sends purge failed', err);
      return 0;
    }),
    emailLog: await run(
      `DELETE FROM email_log WHERE created_at < datetime('now', ?)`,
      ago(RETENTION_DAYS.emailLog)
    ),
    // Tolerates missing columns (migration 0097 not applied yet) so the rest of the purge is unaffected.
    emailSends: await ageSendRecords(db, opts.secret).catch((err) => {
      console.error('[retention] email_sends aging failed', err?.name ?? 'error');
      return 0;
    }),
    resetTokens: await run(
      `DELETE FROM password_reset_tokens WHERE expires_at < datetime('now', ?)`,
      ago(RETENTION_DAYS.resetTokenGraceDays)
    ),
    stockNotifications: await run(
      `DELETE FROM stock_notifications
       WHERE confirmed_at IS NULL AND notified_at IS NULL
         AND (confirm_sent_at IS NULL OR confirm_sent_at < datetime('now', ?))`,
      ago(STOCK_CONFIRM_TTL_DAYS)
    ),
    deletedAccountAddresses: await run(
      `UPDATE orders SET shipping_address = NULL
       WHERE shipping_address IS NOT NULL
         AND customer_id IN (SELECT id FROM customers WHERE email LIKE 'deleted-%@deleted.invalid')
         AND COALESCE(updated_at, created_at) < datetime('now', ?)`,
      ago(DELETED_ACCOUNT_ADDRESS_HOLD_DAYS)
    ),
    // Rate-limit counters (lib/rate-limit.ts) hold client IPs. A row older than RATE_LIMIT_PURGE_SECONDS (the longest
    // window plus an hour) is expired; with the daily run a row lives about two days at most.
    rateLimits: await run(
      `DELETE FROM rate_limits WHERE window_start < CAST(strftime('%s', 'now') AS INTEGER) - ${RATE_LIMIT_PURGE_SECONDS}`
    ),
    // The auto-reply's limit rows (migration 0102). Tolerates a missing table.
    formAutoreplies: await run(`DELETE FROM form_autoreplies WHERE at < datetime('now', ?)`, `-${AUTOREPLY_KEEP_HOURS} hours`).catch((err) => {
      console.error('[retention] form_autoreplies purge failed', err);
      return 0;
    }),
    // Quotes never paid (migration 0106, lib/quotes.ts): 90 days after they expired or were cancelled. A paid one stays
    // with its order. Tolerates the table missing (0106 not applied yet).
    quotes: await run(
      `DELETE FROM quotes WHERE status <> 'paid' AND COALESCE(cancelled_at, expires_at) < datetime('now', ?)`,
      ago(QUOTE_KEEP_UNPAID_DAYS)
    ).catch((err) => {
      console.error('[retention] quotes purge failed', err);
      return 0;
    }),
    // Class passes (migration 0118): purchases never paid, then the holder of a pass long done. Tolerates the tables
    // missing (0118 not applied yet).
    classPasses: await (async () => {
      const done = `-${PASS_HOLDER_KEEP_YEARS} years`;
      // Only purchases surely never paid: cancelled (every cancel is either before any payment was made, or after Stripe
      // confirmed it stopped), or unpaid with no payment ever set up. A cancelled one paid after all (paid_late_at), and an
      // unpaid one Stripe hasn't answered about yet, stay.
      const never = `created_at < datetime('now', ?) AND paid_late_at IS NULL AND (status = 'cancelled' OR (status = 'pending_payment' AND payment_intent_id IS NULL))`;
      await run(`DELETE FROM class_pass_classes WHERE pass_id IN (SELECT id FROM class_passes WHERE ${never})`, ago(PASS_UNPAID_KEEP_DAYS));
      const unpaid = await run(`DELETE FROM class_passes WHERE ${never}`, ago(PASS_UNPAID_KEEP_DAYS));
      const holders = await run(
        `UPDATE class_passes SET holder_name = 'Deleted customer', holder_email = 'deleted@deleted.invalid', mailbox_key = NULL, scrubbed_at = CURRENT_TIMESTAMP
          WHERE scrubbed_at IS NULL AND (
            -- Never paid, but its payment couldn't be settled with Stripe (so it isn't deleted): no holder after 30 days.
            (status = 'pending_payment' AND payment_intent_id IS NOT NULL AND created_at < datetime('now', '-${PASS_UNPAID_KEEP_DAYS} days'))
            -- Paid after it was cancelled: kept for the refund, the holder for as long as a pass done.
            OR (paid_late_at IS NOT NULL AND paid_late_at < datetime('now', '${done}'))
            OR (status IN ('refunded', 'closed') AND COALESCE(refunded_at, closed_at) < datetime('now', '${done}'))
            OR (status = 'active' AND kind = 'term' AND ends_at < datetime('now', '${done}'))
            OR (status = 'active' AND kind = 'pack'
                AND (SELECT COALESCE(SUM(credits), 0) FROM class_pass_moves m WHERE m.pass_id = class_passes.id) <= 0
                AND (SELECT MAX(created_at) FROM class_pass_moves m WHERE m.pass_id = class_passes.id) < datetime('now', '${done}')))`
      );
      return unpaid + holders;
    })().catch((err) => {
      console.error('[retention] class passes purge failed', err);
      return 0;
    }),
    // Gift cards: a sent card's note and recipient (on the purchase and the card), and purchases never paid. Tolerates
    // the tables missing (0113 not applied yet).
    giftCards: await (async () => {
      const notes = await run(
        `UPDATE gift_card_purchases SET note = NULL, recipient_name = NULL, recipient_email = NULL
          WHERE (note IS NOT NULL OR recipient_email IS NOT NULL)
            AND card_id IN (SELECT id FROM gift_cards WHERE delivered_at IS NOT NULL AND delivered_at < datetime('now', ?))`,
        ago(GIFT_NOTE_KEEP_DAYS)
      );
      const cards = await run(
        `UPDATE gift_cards SET recipient_name = NULL, recipient_email = NULL WHERE recipient_email IS NOT NULL AND delivered_at IS NOT NULL AND delivered_at < datetime('now', ?)`,
        ago(GIFT_NOTE_KEEP_DAYS)
      );
      // A purchase with a bank dispute is kept (paid after it was cancelled, then disputed: the record matters), but who it
      // was for and the note go at the same 30 days (the buyer stays: the dispute is about their payment).
      const kept = await run(
        `UPDATE gift_card_purchases SET recipient_name = NULL, recipient_email = NULL, note = NULL
          WHERE status IN ('pending_payment', 'cancelled') AND created_at < datetime('now', ?)
            AND (recipient_name IS NOT NULL OR recipient_email IS NOT NULL OR note IS NOT NULL)`,
        ago(GIFT_UNPAID_KEEP_DAYS)
      );
      const unpaid = await run(
        `DELETE FROM gift_card_purchases WHERE status IN ('pending_payment', 'cancelled') AND created_at < datetime('now', ?)
           AND NOT EXISTS (SELECT 1 FROM gift_card_disputes d WHERE d.purchase_id = gift_card_purchases.id)`,
        ago(GIFT_UNPAID_KEEP_DAYS)
      );
      return notes + cards + kept + unpaid;
    })().catch((err) => {
      console.error('[retention] gift cards purge failed', err);
      return 0;
    }),
    // Tolerates a missing table (migration 0035 not applied yet) so the rest of the purge is unaffected.
    privacyRequests: await run(
      `DELETE FROM privacy_requests WHERE status = 'done' AND completed_at < datetime('now', ?)`,
      ago(RETENTION_DAYS.privacyRequests)
    ).catch((err) => {
      console.error('[retention] privacy_requests purge failed', err);
      return 0;
    }),
    // Unconfirmed data requests (migration 0037): the link is dead after the TTL, so the pending row
    // (email, details) goes with it. Tolerates a missing table.
    privacyRequestConfirmations: await run(
      `DELETE FROM privacy_request_confirmations WHERE created_at < datetime('now', ?)`,
      `-${PRIVACY_CONFIRM_TTL_HOURS} hours`
    ).catch((err) => {
      console.error('[retention] privacy_request_confirmations purge failed', err);
      return 0;
    }),
    // Email-list sign-ups never confirmed (migration 0058): the link is dead, so the address goes.
    newsletterPending: await run(
      `DELETE FROM newsletter_subscribers WHERE confirmed_at IS NULL AND COALESCE(confirm_sent_at, created_at) < datetime('now', ?)`,
      ago(NEWSLETTER_CONFIRM_TTL_DAYS)
    ).catch((err) => {
      console.error('[retention] newsletter_subscribers purge failed', err);
      return 0;
    }),
    // Class bookings (migration 0061): personal details go 90 days after the last date, or after
    // ORDER_RECORD_YEARS when paid online. The waiting list goes once its date (or course) has begun.
    bookings: await run(
      `UPDATE bookings SET name = 'Deleted customer', email = 'deleted@deleted.invalid', phone = NULL, note = NULL, scrubbed_at = CURRENT_TIMESTAMP
        WHERE scrubbed_at IS NULL
          AND COALESCE((SELECT MAX(d.ends_at) FROM class_dates d WHERE d.id = bookings.date_id OR (bookings.date_id IS NULL AND d.class_id = bookings.class_id)), bookings.created_at)
              < datetime('now', CASE WHEN pay = 'online' AND amount_cents > 0 AND payment_intent_id IS NOT NULL AND status <> 'pending_payment' THEN ? ELSE ? END)`,
      `-${ORDER_RECORD_YEARS} years`,
      ago(RETENTION_DAYS.bookingsUnpaid)
    ).catch((err) => {
      console.error('[retention] bookings purge failed', err);
      return 0;
    }),
    waitlist: await run(
      `DELETE FROM class_waitlist WHERE COALESCE(
         (SELECT starts_at FROM class_dates d WHERE d.id = class_waitlist.date_id),
         (SELECT MIN(starts_at) FROM class_dates d WHERE class_waitlist.date_id IS NULL AND d.class_id = class_waitlist.class_id AND d.cancelled_at IS NULL),
         '0000') < datetime('now')`
    ).catch((err) => {
      console.error('[retention] waitlist purge failed', err);
      return 0;
    }),
    // Try-it tests (migration 0098, lib/try-tests.ts): an ended test and its daily totals go 90 days after it ended.
    // Tolerates a missing table.
    tryTests: await purgeTryTests(db).catch((err) => {
      console.error('[retention] try_tests purge failed', err);
      return 0;
    }),
    oldOrderDetails: await run(
      `UPDATE orders SET shipping_address = NULL, notes = NULL, view_token = NULL
       WHERE (shipping_address IS NOT NULL OR notes IS NOT NULL OR view_token IS NOT NULL)
         AND created_at < datetime('now', ?)`,
      `-${ORDER_RECORD_YEARS} years`
    ),
  };
}
