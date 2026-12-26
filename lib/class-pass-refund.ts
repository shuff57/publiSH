// Refunding a class pass (lib/class-passes.ts): the holder's 5-day cancel (in full, unused only) and the client's Refund in
// Admin → Classes → Passes (the unused share, refundQuote). Always to the card it was paid with (Stripe), never anywhere
// else. In this order, so nothing can be booked against money on its way back:
//   1. the pass is taken off (status refunding, what's left closed in the ledger), in one batch that only goes through if
//      nothing about the pass changed since the amount was worked out (the guard is read before the amount);
//   2. Stripe refunds it, with the idempotency key class-pass-refund-<site>-<id>-<attempt> and the pass, attempt and site
//      in its metadata (refund_sent_at is set as it starts);
//   3. the refund is recorded (refunded_cents), the tax brought up to date (syncPassTax), and the holder told.
// The payment is this pass's alone, so Stripe's own list of its refunds says what went back, whoever made them (us or the
// dashboard): enough already, it is recorded; part refunded elsewhere, it stops for the client to look in Stripe. Then:
//   - Stripe REFUSED it (answered with an error): refund_failed is set. Try again sends it under a new attempt (a new
//     key), moved on only from that failed state in one conditional write.
//   - Stripe gave NO ANSWER (5 s, or the network failed): nothing is marked; it may be on its way. Check the refund asks
//     and records; once REFUND_SILENT_MINUTES have passed with nothing at Stripe, it sends again under the SAME key, so
//     Stripe either replays what it did or does it once. The same covers a refund whose start was recorded but whose
//     answer never was (the Worker cut off): it can't be stuck, and it can't be doubled.
import { createRefund, listRefunds, type StripeRefund } from './stripe';
import { site } from './site';
import { stableSiteKey } from './sites';
import { toSql } from './zoned-time';
import { passRefundEmail } from './email/templates/class-pass';
import { NOT_DISPUTED, getPass, passFrozen, refundQuote, stripeOrThrow, syncPassTax, type PassRow, type PassSender } from './class-passes';

/** A refund at Stripe that stands: not failed or cancelled (a pending one counts: it's going). */
const standing = (r: StripeRefund) => !['failed', 'canceled'].includes(r.status);
/** What Stripe has really refunded on a payment: every refund that stands. */
const refundedAtStripe = (made: StripeRefund[]) => made.filter(standing).reduce((n, r) => n + r.amount, 0);

/** A refund sent with no answer since this long (and nothing at Stripe) is sent again under the same key. */
export const REFUND_SILENT_MINUTES = 10;

/**
 * Stripe refused the refund for good (lib/stripe.ts createRefund: "Stripe <status>: …" with a 4xx other than 409 and 429).
 * A 5xx may have the refund still processing behind it, a 409 is the same key still in flight and a 429 is too many at
 * once: like no answer at all, they are sent again under the same key once silent long enough.
 */
const refused = (err: unknown) => {
  const m = /^Stripe (\d{3}):/.exec(err instanceof Error ? err.message : String(err));
  const status = m ? Number(m[1]) : 0;
  return status >= 400 && status < 500 && status !== 409 && status !== 429;
};

export type RefundResult = { ok: true; cents: number } | { ok: false; status: 404 | 409 | 502; error: string };

const no = (status: 404 | 409 | 502, error: string): RefundResult => ({ ok: false, status, error });

export interface RefundOpts {
  /** The holder (their 5-day cancel only) or the client (the unused share, from the admin). */
  by: 'holder' | 'client';
  /** The admin's email, for the ledger. */
  actor?: string | null;
  send: PassSender;
  now?: Date;
  tz?: string;
  /** The amount the client was shown (the admin): refused if the pass would now refund anything else. */
  expectCents?: number;
}

/** Refunds a pass now (see the top of this file). */
export async function refundPass(db: D1Database, passId: number, o: RefundOpts): Promise<RefundResult> {
  const now = o.now ?? new Date();
  const p = await getPass(db, passId);
  if (!p) return no(404, 'Not found');
  if (p.status !== 'active') return no(409, 'This pass can’t be refunded now.');
  if (await passFrozen(db, p)) return no(409, 'This pass’s payment is disputed at the bank, so it can’t be refunded until the bank decides.');
  // The guard first, then the amount: anything that moves on the pass after this (a booking held) fails the guard below.
  const moves = (await db.prepare('SELECT COUNT(*) AS n FROM class_pass_moves WHERE pass_id = ?').bind(passId).first<{ n: number }>())?.n ?? 0;
  const q = await refundQuote(db, p, now, o.tz);
  if (o.by === 'holder' && !q.coolingOff)
    return no(409, 'This pass can no longer be cancelled here: it has been used, or the 5 business days are over. Please contact us about a refund of the part you haven’t used.');
  if (q.cents <= 0) return no(409, 'There’s nothing left on this pass to refund.');
  if (o.expectCents !== undefined && o.expectCents !== q.cents) return no(409, 'This pass changed since the page loaded. Please refresh and look again.');
  const reason = o.by === 'holder' ? 'cancelled within 5 business days' : q.coolingOff ? 'refunded in full' : 'refunded the unused part';
  const [taken] = await db.batch([
    db
      .prepare(
        `UPDATE class_passes SET status = 'refunding', refund_attempt = refund_attempt + 1, refund_cents = ?, refund_reason = ?, refund_failed = 0,
                refund_failed_at = NULL, refund_sent_at = ?
          WHERE id = ? AND status = 'active' AND refunded_cents = ? AND (SELECT COUNT(*) FROM class_pass_moves WHERE pass_id = ?) = ? AND ${NOT_DISPUTED}`
      )
      .bind(q.cents, reason, toSql(now), passId, p.refunded_cents, passId, moves),
    db
      .prepare(
        `INSERT INTO class_pass_moves (pass_id, kind, credits, reason, actor, created_at)
         SELECT ?, 'close', -MAX(0, (SELECT COALESCE(SUM(credits), 0) FROM class_pass_moves WHERE pass_id = ?)), ?, ?, ?
          WHERE (SELECT status FROM class_passes WHERE id = ?) = 'refunding'
            AND NOT EXISTS (SELECT 1 FROM class_pass_moves WHERE pass_id = ? AND kind = 'close')`
      )
      .bind(passId, passId, reason, o.actor ?? null, toSql(now), passId, passId),
  ]);
  if ((taken.meta?.changes ?? 0) !== 1) return no(409, 'This pass changed just now. Please look again.');
  return sendRefund(db, { ...p, status: 'refunding', refund_attempt: p.refund_attempt + 1, refund_cents: q.cents, refund_reason: reason, refund_failed: 0, refund_failed_at: null }, o);
}

/**
 * The client's Check the refund (no failure recorded) or Try again (Stripe refused it). See the top of this file. Not while
 * a bank dispute is open, and nothing is sent when Stripe can't be asked.
 */
export async function retryPassRefund(db: D1Database, passId: number, o: RefundOpts): Promise<RefundResult> {
  const now = o.now ?? new Date();
  const p = await getPass(db, passId);
  if (!p) return no(404, 'Not found');
  if (p.status !== 'refunding' || !p.refund_cents) return no(409, 'This pass has no refund waiting.');
  if (await passFrozen(db, p)) return no(409, 'This pass’s payment is disputed at the bank, so its refund waits until the bank decides.');
  if (!p.payment_intent_id) return finish(db, p, o);
  const made = await listRefunds(p.payment_intent_id);
  if (made === 'refused')
    return no(502, 'Stripe won’t show this payment’s refunds to the site’s key, so nothing was sent. Give the key permission to read refunds, or look at the payment in Stripe.');
  if (!made) return no(502, 'Stripe couldn’t be asked whether the refund went through, so nothing was sent. Please try again in a minute.');
  const back = refundedAtStripe(made);
  if (back >= p.refunded_cents + p.refund_cents) return finish(db, p, o, back);
  if (back > p.refunded_cents)
    return no(409, 'Part of this payment was refunded outside this page (in Stripe), so nothing more was sent. Please look at the payment in Stripe.');
  // This attempt's own refund at Stripe: standing, it went (recorded); failed or cancelled there, it was refused for good,
  // and a resend under its key would only replay the old answer, so it moves to a new attempt like any refusal.
  const mine = made.filter((r) => r.metadata?.class_pass_id === String(p.id) && r.metadata?.attempt === String(p.refund_attempt));
  if (mine.some(standing)) return finish(db, p, o, back);
  let failed = !!(p.refund_failed && p.refund_failed_at);
  if (!failed && mine.length) {
    const marked = await db
      .prepare(`UPDATE class_passes SET refund_failed = 1, refund_failed_at = ? WHERE id = ? AND status = 'refunding' AND refund_attempt = ? AND refund_failed = 0`)
      .bind(toSql(now), p.id, p.refund_attempt)
      .run();
    if ((marked.meta?.changes ?? 0) !== 1) return no(409, 'This pass changed just now. Please look again.');
    failed = true;
  }
  if (failed) {
    // Stripe refused it: a new attempt, a new key. Only from that refused state, once.
    const next = await db
      .prepare(
        `UPDATE class_passes SET refund_attempt = refund_attempt + 1, refund_failed = 0, refund_failed_at = NULL, refund_sent_at = ?
          WHERE id = ? AND status = 'refunding' AND refund_failed = 1 AND refund_attempt = ? AND ${NOT_DISPUTED}`
      )
      .bind(toSql(now), p.id, p.refund_attempt)
      .run();
    if ((next.meta?.changes ?? 0) !== 1) return no(409, 'This pass changed just now. Please look again.');
    return sendRefund(db, { ...p, refund_attempt: p.refund_attempt + 1, refund_failed: 0, refund_failed_at: null }, o);
  }
  // Sent, and no answer: on its way, until it has been silent too long. Then the same attempt again (the same key).
  const silentSince = toSql(new Date(now.getTime() - REFUND_SILENT_MINUTES * 60_000));
  if (p.refund_sent_at && p.refund_sent_at > silentSince) return no(409, 'The refund is still on its way at Stripe. Check again in a few minutes.');
  const again = await db
    .prepare(
      `UPDATE class_passes SET refund_sent_at = ? WHERE id = ? AND status = 'refunding' AND refund_failed = 0 AND refund_attempt = ?
         AND COALESCE(refund_sent_at, '') = ? AND ${NOT_DISPUTED}`
    )
    .bind(toSql(now), p.id, p.refund_attempt, p.refund_sent_at ?? '')
    .run();
  if ((again.meta?.changes ?? 0) !== 1) return no(409, 'This pass changed just now. Please look again.');
  return sendRefund(db, p, o);
}

async function sendRefund(db: D1Database, p: PassRow, o: RefundOpts): Promise<RefundResult> {
  if (p.payment_intent_id) {
    try {
      await stripeOrThrow(
        createRefund({
          paymentIntentId: p.payment_intent_id,
          amountCents: p.refund_cents ?? 0,
          // The stable key (lib/sites.ts): a renamed site's retry must reuse the key Stripe already saw.
          idempotencyKey: `class-pass-refund-${stableSiteKey(site().key)}-${p.id}-${p.refund_attempt}`,
          metadata: { class_pass_id: String(p.id), attempt: String(p.refund_attempt), site: stableSiteKey(site().key) },
        })
      );
    } catch (err) {
      console.error('[class-passes] refund not confirmed', p.id, err instanceof Error ? err.message : err);
      if (!refused(err)) return no(502, `Stripe didn’t answer, so the refund may still go through. Use Check the refund in ${REFUND_SILENT_MINUTES} minutes.`);
      await db
        .prepare(`UPDATE class_passes SET refund_failed = 1, refund_failed_at = ? WHERE id = ? AND status = 'refunding' AND refund_attempt = ?`)
        .bind(toSql(o.now ?? new Date()), p.id, p.refund_attempt)
        .run();
      return no(502, 'Stripe didn’t take the refund, so nothing was refunded. Use Try again: it checks with Stripe first.');
    }
  }
  return finish(db, p, o);
}

/**
 * The refund went through: recorded (once, whichever path is first), the tax brought up to date, the holder told once.
 * Only while refund_failed is still what was read (`p`): a refusal recorded meanwhile wins (409, and Check looks again);
 * a pass already flagged when read and then covered at Stripe in all still records. `live`: what stands at Stripe on the
 * payment (from its list), so what really went back is recorded (and told) when it is more than ours, as when the client
 * also refunded in the dashboard.
 */
async function finish(db: D1Database, p: PassRow, o: RefundOpts, live = 0): Promise<RefundResult> {
  const now = o.now ?? new Date();
  const cents = Math.max(p.refund_cents ?? 0, live - p.refunded_cents);
  const done = await db
    .prepare(
      `UPDATE class_passes SET status = 'refunded', refund_failed = 0, refunded_at = COALESCE(refunded_at, ?), refunded_cents = MAX(refunded_cents + refund_cents, ?)
        WHERE id = ? AND status = 'refunding' AND refund_attempt = ? AND refund_failed = ?`
    )
    .bind(toSql(now), live, p.id, p.refund_attempt, p.refund_failed)
    .run();
  if ((done.meta?.changes ?? 0) !== 1) {
    const now2 = await getPass(db, p.id);
    if (now2?.status === 'refunding') return no(409, 'This refund changed at Stripe just now. Please look again.');
  }
  await syncPassTax(db, p.id);
  // Only the write that recorded it emails (two presses at once, or the webhook first, never send it twice).
  if ((done.meta?.changes ?? 0) === 1) {
    await o
      .send(p.holder_email, passRefundEmail({ holderName: p.holder_name, passName: p.name, refundCents: cents, full: cents >= p.price_cents + p.tax_cents }), 'class_pass_refund')
      .catch(() => false);
  }
  return { ok: true, cents };
}
