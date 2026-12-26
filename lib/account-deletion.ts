// Customer-initiated account deletion (privacy policy: "Retention" and "Your choices and rights").
// The customers row is kept as an anonymized stub because orders.customer_id references it and
// order records are retained ~7 years for tax and accounting. Everything else personal is
// deleted or scrubbed. Keep this and app/privacy/page.tsx in step.

import { missingTable } from './d1-errors';
import { DELETED_ACCOUNT_ADDRESS_HOLD_DAYS } from '@/lib/retention';
import { NOT_PAID_SQL_LIST } from '@/lib/types';
import { fingerprint } from '@/lib/email-suppression';
import { customerPhotoKeys, dropFiles } from '@/lib/review-photos';

export const DELETED_NAME = 'Deleted customer';
export const SCRUBBED_REQUEST_EMAIL = 'deleted@deleted.invalid';

// An unpaid checkout younger than this may still be completed by Stripe (sessions last 24h,
// plus slack for a delayed webhook), so it blocks deletion. Older unpaid orders are abandoned.
const PENDING_PAYMENT_GRACE_HOURS = 48;

// Orders that still need a name and address to be fulfilled, supported or refunded.
const OPEN_ORDER_STATUSES = ['pending', 'processing', 'shipped', 'out_for_delivery'] as const;

export type DeleteAccountResult =
  | { ok: true }
  | { ok: false; reason: 'not_found' | 'open_orders' };

const placeholderEmail = (customerId: number) => `deleted-${customerId}@deleted.invalid`;

/**
 * The deletions keyed by email address (contact messages, Contacts notes, tags and status, restock sign-ups, the email list and its
 * campaign sends, reset tokens, email log). The email list's fingerprints (email_suppressed) are not addresses and stay.
 * Shared by account deletion and the guest path
 * (deleteDataByEmail) so both do exactly the same thing. `customerId` is null when no customer row
 * exists for the address.
 */
function emailKeyedStatements(db: D1Database, email: string, hash: string | null, has: Set<string>) {
  return [
    db.prepare('DELETE FROM stock_notifications WHERE lower(email) = ?').bind(email),
    db.prepare('DELETE FROM contact_messages WHERE lower(email) = ?').bind(email),
    // The owner's notes and status in Admin → Contacts (migration 0056), stored by normalized address.
    db.prepare('DELETE FROM contact_notes WHERE email = ?').bind(email),
    db.prepare('DELETE FROM contact_people WHERE email = ?').bind(email),
    // The owner's tags on them (migration 0103) and a saved "remind me" tick (0105, lib/cart-reminders.ts), by normalized
    // address; each left out only where its migration isn't applied yet, so a deletion never fails for want of the table.
    ...(has.has('contact_tag_people') ? [db.prepare('DELETE FROM contact_tag_people WHERE email = ?').bind(email)] : []),
    ...(has.has('checkout_reminders') ? [db.prepare('DELETE FROM checkout_reminders WHERE email = ?').bind(email)] : []),
    // The email list (migration 0058), stored by normalized address.
    db.prepare('DELETE FROM newsletter_subscribers WHERE email = ?').bind(email),
    // Campaign sends (migration 0087) hold the address next to each email's leave link; past 90 days, its fingerprint
    // instead (lib/retention.ts ageSendRecords).
    db.prepare('DELETE FROM email_sends WHERE email = ? OR email = ?').bind(email, hash ? `fp:${hash}` : email),
    // Class bookings (migration 0061): the waiting list goes; bookings lose name, email, phone and note
    // (the dates, seats and any payment stay, like orders). A booking for a class still to come blocks
    // deletion first (futureBooking), so none is left here.
    db.prepare('DELETE FROM class_waitlist WHERE lower(email) = ?').bind(email),
    db
      .prepare(`UPDATE bookings SET name = 'Deleted customer', email = '${SCRUBBED_BOOKING}', phone = NULL, note = NULL, scrubbed_at = CURRENT_TIMESTAMP WHERE lower(trim(email)) = ?`)
      .bind(email),
    db.prepare('DELETE FROM password_reset_tokens WHERE lower(email) = ?').bind(email),
    db.prepare('DELETE FROM email_log WHERE lower(to_email) = ?').bind(email),
  ];
}

/** Which of the newer address-keyed tables this database has yet (0103 tags, 0105 cart-reminder ticks). */
async function newerTables(db: D1Database): Promise<Set<string>> {
  const r = await db
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('contact_tag_people', 'checkout_reminders')`)
    .all<{ name: string }>()
    .catch(() => ({ results: [] as { name: string }[] }));
  return new Set((r.results ?? []).map((x) => x.name));
}

/** A booked class still to come under this address: deleting now would leave a seat nobody can reach. */
const SCRUBBED_BOOKING = 'deleted@deleted.invalid';
async function futureBooking(db: D1Database, email: string): Promise<boolean> {
  try {
    const r = await db
      .prepare(
        `SELECT 1 AS x FROM bookings b WHERE lower(trim(b.email)) = ? AND b.status IN ('booked', 'pending_payment')
           AND EXISTS (SELECT 1 FROM class_dates d WHERE d.cancelled_at IS NULL AND d.ends_at > datetime('now')
                         AND (d.id = b.date_id OR (b.date_id IS NULL AND d.class_id = b.class_id))) LIMIT 1`
      )
      .bind(email)
      .first();
    return !!r;
  } catch (err) {
    // A site without classes (migration 0061 not applied) has none; any other error stops the deletion (fails closed).
    if (missingTable(err)) return false;
    throw err;
  }
}

/**
 * A class pass (migration 0118, lib/class-passes.ts) on this address that can still be used: a pack with classes left, a
 * term pass not yet ended, one being refunded, or one being paid for now. Booking with a pass needs the holder's email,
 * so deleting it would leave a pass nobody can use: the holder uses it up or asks for a refund of the rest first.
 */
async function livePass(db: D1Database, email: string): Promise<boolean> {
  try {
    const r = await db
      .prepare(
        `SELECT 1 AS x FROM class_passes p WHERE p.holder_email = ? AND (
           p.status = 'refunding'
           OR (p.status = 'pending_payment' AND p.created_at > datetime('now', '-1 day'))
           OR (p.status = 'active' AND ((p.kind = 'term' AND p.ends_at > datetime('now'))
               OR (p.kind = 'pack' AND (SELECT COALESCE(SUM(credits), 0) FROM class_pass_moves m WHERE m.pass_id = p.id) > 0)))) LIMIT 1`
      )
      .bind(email)
      .first();
    return !!r;
  } catch (err) {
    // Fails closed: only a database without migration 0118 (no passes at all) reads as "none". Any other error stops the
    // deletion, so a pass in use is never left without its holder.
    if (missingTable(err)) return false;
    throw err;
  }
}

/**
 * Class passes (migration 0118) on this address: one surely never paid is deleted (as the daily purge decides it); the
 * rest stay for the sale's records (price, tax, refunds, the ledger) without the name and email. A pass still in use
 * blocks deletion first (livePass). Tolerates only the tables missing: any other error throws.
 */
export async function scrubClassPasses(db: D1Database, email: string): Promise<void> {
  const never = `holder_email = ? AND paid_late_at IS NULL AND (status = 'cancelled' OR (status = 'pending_payment' AND payment_intent_id IS NULL))`;
  await db
    .batch([
      db.prepare(`DELETE FROM class_pass_classes WHERE pass_id IN (SELECT id FROM class_passes WHERE ${never})`).bind(email),
      db.prepare(`DELETE FROM class_passes WHERE ${never}`).bind(email),
      db
        .prepare(`UPDATE class_passes SET holder_name = 'Deleted customer', holder_email = 'deleted@deleted.invalid', mailbox_key = NULL, scrubbed_at = CURRENT_TIMESTAMP WHERE holder_email = ?`)
        .bind(email),
    ])
    .catch((err) => {
      if (!missingTable(err)) throw err;
    });
}

/** Why this customer cannot be deleted right now (open orders or an unpaid checkout), or null. */
async function deletionBlocker(db: D1Database, customerId: number): Promise<'open_orders' | null> {
  const statusMarks = OPEN_ORDER_STATUSES.map(() => '?').join(',');
  const open = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM orders WHERE customer_id = ? AND status IN (${statusMarks})`
    )
    .bind(customerId, ...OPEN_ORDER_STATUSES)
    .first<{ n: number }>();
  if ((open?.n ?? 0) > 0) return 'open_orders';

  // A checkout still awaiting payment: if it completed after we scrubbed the address, the order
  // would be paid with no address and its confirmation would go to the placeholder email.
  const unpaid = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM orders WHERE customer_id = ? AND status = 'pending_payment'
         AND created_at > datetime('now', ?)`
    )
    .bind(customerId, `-${PENDING_PAYMENT_GRACE_HOURS} hours`)
    .first<{ n: number }>();
  if ((unpaid?.n ?? 0) > 0) return 'open_orders';

  return null;
}

export async function deleteCustomerAccount(
  db: D1Database,
  customerId: number,
  /** The site's image bucket, for the review photos' files (lib/review-photos.ts); without it the daily sweep deletes them. */
  bucket?: R2Bucket | null
): Promise<DeleteAccountResult> {
  const customer = await db
    .prepare('SELECT id, email FROM customers WHERE id = ?')
    .bind(customerId)
    .first<{ id: number; email: string }>();
  if (!customer) return { ok: false, reason: 'not_found' };

  const email = customer.email.trim().toLowerCase();
  const gone = placeholderEmail(customerId);
  // Already anonymized (e.g. a stale session or a double submit): nothing left to do.
  if (customer.email === gone) return { ok: true };

  const blocked = await deletionBlocker(db, customerId);
  if (blocked) return { ok: false, reason: blocked };
  if ((await futureBooking(db, email)) || (await livePass(db, email))) return { ok: false, reason: 'open_orders' };

  // Review photos go with their reviews: the rows in the batch, the files right after it.
  const photoKeys = await customerPhotoKeys(db, customerId);
  await db.batch([
    // Reviews, replies and votes are deleted outright (not just renamed): free text can carry
    // personal details. Replies under a deleted review go with it.
    db.prepare('DELETE FROM review_votes WHERE customer_id = ?').bind(customerId),
    // Reports you filed carry a free-text reason; reports about your content go with it
    // (ON DELETE CASCADE) when the review or reply is deleted below.
    db.prepare('DELETE FROM review_reports WHERE reporter_customer_id = ?').bind(customerId),
    db
      .prepare(
        'DELETE FROM review_replies WHERE customer_id = ? OR review_id IN (SELECT id FROM product_reviews WHERE customer_id = ?)'
      )
      .bind(customerId, customerId),
    db.prepare('DELETE FROM product_reviews WHERE customer_id = ?').bind(customerId),
    // Guest Book entries carry the name shown and free text: deleted outright, with their piece
    // ratings, for every order of this customer. The private review links stop working too.
    db
      .prepare(
        `DELETE FROM piece_ratings WHERE entry_id IN (SELECT id FROM guest_book WHERE customer_id = ?
           OR order_id IN (SELECT id FROM orders WHERE customer_id = ?))`
      )
      .bind(customerId, customerId),
    db
      .prepare(
        `DELETE FROM review_photos WHERE entry_id IN (SELECT id FROM guest_book WHERE customer_id = ?
           OR order_id IN (SELECT id FROM orders WHERE customer_id = ?))`
      )
      .bind(customerId, customerId),
    db
      .prepare('DELETE FROM guest_book WHERE customer_id = ? OR order_id IN (SELECT id FROM orders WHERE customer_id = ?)')
      .bind(customerId, customerId),
    ...emailKeyedStatements(db, email, await fingerprint(email), await newerTables(db)),
    // Orders and order_items stay for tax and accounting. Free-text notes and the order-view
    // link are cleared. The shipping address is cleared now on cancelled, refunded or abandoned
    // (never-paid, past the grace window above) orders and on orders that last changed more
    // than the hold period ago; the rest are cleared by the retention purge once they reach it.
    db
      .prepare(
        `UPDATE orders SET notes = NULL, view_token = NULL, review_token = NULL,
           shipping_address = CASE
             WHEN status IN (${NOT_PAID_SQL_LIST}) THEN NULL
             WHEN COALESCE(updated_at, created_at) < datetime('now', ?) THEN NULL
             ELSE shipping_address END
         WHERE customer_id = ?`
      )
      .bind(`-${DELETED_ACCOUNT_ADDRESS_HOLD_DAYS} days`, customerId),
    // The email becomes the placeholder, so the signed-in session no longer matches this row and
    // ends on its next request (the customer check in the jwt callback, lib/auth/config.ts).
    // password_changed_at also moves, for any password-era token (grace period).
    db
      .prepare(
        `UPDATE customers SET name = ?, email = ?, phone = NULL, address = NULL,
           password_hash = NULL, salt = NULL, google_sub = NULL, email_verified_at = NULL,
           password_changed_at = strftime('%Y-%m-%d %H:%M:%f', 'now')
         WHERE id = ?`
      )
      .bind(DELETED_NAME, gone, customerId),
  ]);

  await dropFiles(bucket, photoKeys);
  await scrubQuotes(db, email);
  await scrubClassPasses(db, email);
  await scrubGiftCards(db, email);
  await scrubPrivacyRequests(db, email);
  return { ok: true };
}

/**
 * Quotes (migration 0106, lib/quotes.ts) by this address: one never paid is deleted; a paid one stays with its order
 * (kept for tax and accounting like the order) without the name and email. Tolerates the table missing (0106 not applied).
 */
export async function scrubQuotes(db: D1Database, email: string): Promise<void> {
  await db
    .batch([
      db.prepare(`DELETE FROM quotes WHERE email = ? AND status <> 'paid'`).bind(email),
      db.prepare(`UPDATE quotes SET email = 'deleted@deleted.invalid', name = 'Deleted customer' WHERE email = ? AND status = 'paid'`).bind(email),
    ])
    .catch(() => {});
}

/**
 * Gift cards (migration 0113, lib/gift-cards.ts) bought by or sent to this address. The names, email addresses and note
 * go; the cards and their ledger stay, because a balance is the holder's money and the card keeps working by its code.
 * A purchase never paid is deleted. Tolerates the tables missing (0113 not applied).
 */
export async function scrubGiftCards(db: D1Database, email: string): Promise<void> {
  await db
    .batch([
      // A purchase with a bank dispute is kept, scrubbed like a paid one (the next statement).
      db
        .prepare(
          `DELETE FROM gift_card_purchases WHERE buyer_email = ? AND status IN ('pending_payment', 'cancelled')
             AND NOT EXISTS (SELECT 1 FROM gift_card_disputes d WHERE d.purchase_id = gift_card_purchases.id)`
        )
        .bind(email),
      db
        .prepare(`UPDATE gift_card_purchases SET buyer_name = 'Deleted customer', buyer_email = 'deleted@deleted.invalid', mailbox_key = NULL, note = NULL WHERE buyer_email = ?`)
        .bind(email),
      db.prepare(`UPDATE gift_card_purchases SET recipient_name = NULL, recipient_email = NULL, note = NULL WHERE recipient_email = ?`).bind(email),
      db.prepare(`UPDATE gift_cards SET recipient_name = NULL, recipient_email = NULL WHERE recipient_email = ?`).bind(email),
    ])
    .catch(() => {});
}

/**
 * The data-request log (privacy_requests) holds the requester's email, free-text details and our
 * completion note. On deletion those are blanked; the type and dates stay (no personal data) as
 * proof the request was answered, and the row is purged 2 years after completion
 * (lib/retention.ts). Best effort: a missing table (migration 0035 not
 * applied) must not undo the deletion that already happened.
 */
export async function scrubPrivacyRequests(db: D1Database, email: string): Promise<void> {
  try {
    const e = email.trim().toLowerCase();
    // A data request still waiting for its confirmation link (/privacy/request) goes entirely.
    await db.prepare(`DELETE FROM privacy_request_confirmations WHERE lower(email) = ?`).bind(e).run();
    await db
      .prepare(
        `UPDATE privacy_requests SET email = ?, details = NULL, completed_note = NULL WHERE lower(email) = ?`
      )
      .bind(SCRUBBED_REQUEST_EMAIL, e)
      .run();
  } catch (err) {
    console.error('[account-deletion] privacy_requests scrub failed', err);
  }
}

export type DeleteByEmailResult =
  | { ok: true; kind: 'customer' | 'email_only' }
  | { ok: false; reason: 'has_account' | 'open_orders' };

/**
 * Guest deletion keyed by email address (privacy page: "For a guest that means the same as for a
 * deleted account"; /api/admin/privacy-requests/[id]/delete-data). A checkout-created customer row
 * (no password, no Google link, no verified email) goes through deleteCustomerAccount, so the open-order checks and the
 * stub that keeps orders for tax are identical. An address with no customer row only has its
 * email-keyed data removed. An address that has a sign-in is refused: that person uses Delete my
 * account (runbook section 8 step 4).
 */
export async function deleteDataByEmail(db: D1Database, rawEmail: string, bucket?: R2Bucket | null): Promise<DeleteByEmailResult> {
  const email = rawEmail.trim().toLowerCase();
  // Duplicate customer rows for one address exist (migration 0028 left collisions unmerged), so every
  // row is considered: any sign-in refuses the whole request, and all guest rows are deleted.
  const found = await db
    .prepare(`SELECT id, password_hash, google_sub, email_verified_at FROM customers WHERE lower(trim(email)) = ? ORDER BY id`)
    .bind(email)
    .all<{ id: number; password_hash: string | null; google_sub: string | null; email_verified_at: string | null }>();
  const customers = found.results ?? [];
  if (customers.length > 0) {
    // A LeftHandDev sign-in leaves no password or Google link, only a verified email (lib/auth/lefthanddev.ts),
    // so a verified address counts as a sign-in too: that person uses Delete my account.
    if (customers.some((c) => c.password_hash || c.google_sub || c.email_verified_at)) return { ok: false, reason: 'has_account' };
    // Check every row first so a refusal never leaves the address half deleted.
    for (const c of customers) {
      const blocked = await deletionBlocker(db, c.id);
      if (blocked) return { ok: false, reason: blocked };
    }
    for (const c of customers) {
      const res = await deleteCustomerAccount(db, c.id, bucket);
      if (!res.ok && res.reason !== 'not_found') return { ok: false, reason: res.reason };
    }
    return { ok: true, kind: 'customer' };
  }
  if ((await futureBooking(db, email)) || (await livePass(db, email))) return { ok: false, reason: 'open_orders' };
  await db.batch(emailKeyedStatements(db, email, await fingerprint(email), await newerTables(db)));
  await scrubQuotes(db, email);
  await scrubClassPasses(db, email);
  await scrubGiftCards(db, email);
  await scrubPrivacyRequests(db, email);
  return { ok: true, kind: 'email_only' };
}
