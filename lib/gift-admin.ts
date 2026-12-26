// Admin → Gift cards (lib/gift-cards.ts): the list, and what the client can do with a card. Every change is a ledger
// move, so a card's history always adds up to its balance.
// - Send now: a card not sent yet (its code is only kept until it goes).
// - Replace: a lost or stolen card, at no cost (our own promise, in the spirit of California Civil Code 1749.5; no law
//   requires it, and Reg E's replacement rule, 12 CFR 1005.20(e)(4), is about expired cards): a new code with
//   the balance moved (the old card closed as "replaced"), sent to the address the client gives.
// - Cash out: a purchased card's balance paid out by hand (every holder may ask when it's under $15; California Civil
//   Code 1749.5(b)(2)). Recorded here; the card closes. Promotional cards are never cashed out.
// - Adjust: a correction, up or down, with a reason. A balance never goes below 0.
// - Close: a card with nothing left. A card with money on it is cashed out or refunded instead.
// - Refund: a purchased card's unspent part refunded to the buyer through Stripe; what's unspent closes. A replacement
//   card refunds against the purchase its first card came from (origin_purchase_id).
// - Unfreeze: a card frozen for a bank dispute or inquiry, opened again by hand.
// - Release hold: what an order (or booking) holds on the card settled now (lib/gift-hold-sweep.ts), not waiting the two
//   hours: given back if its payment is gone or can be stopped, charged if it was paid. A payment going through is left.
// Cash out, close, replace and refund wait while an order holds part of the card, so a hold given back later never lands
// on a card already emptied. Every admin move records who made it (moves.actor).
import { createRefund } from '@/lib/stripe';
import { settleShare } from '@/lib/shop-fee-return';
import { toSql } from '@/lib/zoned-time';
import { buyShare, CARD_CHAIN, cardBalance, codeHash, deliverCard, newCode, NO_OPEN_DISPUTE, NO_PENDING_TOPUP, NO_UNAPPLIED_LOSS, openDisputesOnCard, recordGiftPurchaseRefund, sealCode, type GiftSender } from '@/lib/gift-cards';
import { heldOnCard, OPEN_HOLD_SQL, waitingOnCard } from '@/lib/gift-redeem';
import { settleHolds, type SettleStripe } from '@/lib/gift-hold-sweep';

export interface AdminCard {
  id: number;
  last4: string;
  kind: 'purchased' | 'promo';
  /** frozen: its purchase is disputed with the bank (lib/gift-cards.ts recordGiftDispute). */
  status: 'active' | 'closed' | 'replaced' | 'frozen';
  issuedCents: number;
  balanceCents: number;
  heldCents: number;
  /** A promotional card's last day (site time), or null. */
  expiresAt: string | null;
  recipientName: string | null;
  recipientEmail: string | null;
  sendOn: string | null;
  deliveredAt: string | null;
  /** The code is still kept (not sent yet), so it can be sent. */
  sendable: boolean;
  purchaseId: number | null;
  /** A replacement: the purchase its first card came from (refunds go against it). */
  originPurchaseId: number | null;
  replacedBy: number | null;
  /** Who bought it (its purchase, or a replacement's first card's), kept after the 90-day cleanup of who it was for. */
  buyerEmail: string | null;
  createdAt: string;
}

/**
 * The newest cards, with their balances. `q` finds cards by the buyer's or recipient's email (any part of it) or the
 * code's last 4 characters.
 */
export async function listCards(db: D1Database, o: { limit?: number; q?: string } = {}): Promise<AdminCard[]> {
  const q = (o.q ?? '').trim().toLowerCase().replace(/[%_\\]/g, '').slice(0, 100);
  const like = `%${q}%`;
  const r = await db
    .prepare(
      `SELECT c.id, c.last4, c.kind, c.status, c.expires_at AS expiresAt, c.recipient_name AS recipientName, c.recipient_email AS recipientEmail, c.send_on AS sendOn,
              c.delivered_at AS deliveredAt, c.code_sealed IS NOT NULL AS sendable, c.purchase_id AS purchaseId, c.origin_purchase_id AS originPurchaseId, c.replaced_by AS replacedBy, c.created_at AS createdAt, p.buyer_email AS buyerEmail,
              COALESCE((SELECT SUM(cents) FROM gift_card_moves m WHERE m.card_id = c.id AND m.kind IN ('issue', 'load')), 0) AS issuedCents,
              COALESCE((SELECT SUM(cents) FROM gift_card_moves m WHERE m.card_id = c.id), 0) AS balanceCents,
              COALESCE((SELECT -SUM(h.cents) FROM gift_card_moves h WHERE h.card_id = c.id AND ${OPEN_HOLD_SQL}), 0) AS heldCents
         FROM gift_cards c LEFT JOIN gift_card_purchases p ON p.id = COALESCE(c.purchase_id, c.origin_purchase_id)
        ${q ? `WHERE LOWER(COALESCE(p.buyer_email, '')) LIKE ? OR LOWER(COALESCE(c.recipient_email, '')) LIKE ? OR UPPER(c.last4) = ?` : ''}
        ORDER BY c.id DESC LIMIT ?`
    )
    .bind(...(q ? [like, like, q.toUpperCase()] : []), o.limit ?? 200)
    .all<Omit<AdminCard, 'sendable'> & { sendable: number }>()
    .catch(() => ({ results: [] as (Omit<AdminCard, 'sendable'> & { sendable: number })[] }));
  return (r.results ?? []).map((c) => ({ ...c, sendable: !!c.sendable }));
}

export type ActionResult = { ok: true; message: string } | { ok: false; status: 400 | 404 | 409 | 502 | 503; error: string };

const card = (db: D1Database, id: number) =>
  db
    .prepare('SELECT id, kind, status, purchase_id, origin_purchase_id, recipient_name, recipient_email, expires_at FROM gift_cards WHERE id = ?')
    .bind(id)
    .first<{ id: number; kind: 'purchased' | 'promo'; status: string; purchase_id: number | null; origin_purchase_id: number | null; recipient_name: string | null; recipient_email: string | null; expires_at: string | null }>();
/** SQL guard: card ? has no hold waiting. */
const NOT_HELD = `NOT EXISTS (SELECT 1 FROM gift_card_moves h WHERE h.card_id = ? AND ${OPEN_HOLD_SQL})`;
const HELD_ERROR = 'An order is waiting on this card. Try again once it’s paid or cancelled, or press Release hold.';
const money = (c: number) => `$${(c / 100).toFixed(2)}`;
const plainEmail = (e: string) => /^[^\s@,;<>"()]+@[^\s@,;<>"()]+\.[^\s@,;<>"()]{2,}$/.test(e) && e.length <= 254;
const cleanLine = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f\p{Cf}]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '');

/** A card not sent yet, sent now. */
export async function sendCardNow(db: D1Database, id: number, send: GiftSender, base: string): Promise<ActionResult> {
  const r = await deliverCard(db, id, send, { base });
  if (r === 'sent') return { ok: true, message: 'Sent.' };
  if (r === 'unreadable') return { ok: false, status: 409, error: 'Its code can’t be read any more (the site’s secret changed). Replace the card instead.' };
  if (r === 'failed') return { ok: false, status: 502, error: 'The email didn’t go. Try again in a minute.' };
  return { ok: false, status: 409, error: 'It has already been sent, or is being sent. A lost card is replaced instead.' };
}

/**
 * A lost card replaced at no cost: a new code carries the balance (an issue with reason "replace"), the old card closes
 * as replaced (a close move for what it held), and the new card is sent to the address given. A card with an order
 * waiting on it can't be replaced until that settles.
 */
export async function replaceCard(db: D1Database, id: number, input: { toName?: unknown; toEmail?: unknown }, send: GiftSender, base: string, actor: string | null = null, now = new Date()): Promise<ActionResult> {
  const c = await card(db, id);
  if (!c) return { ok: false, status: 404, error: 'No such gift card.' };
  if (c.status !== 'active') return { ok: false, status: 409, error: 'Only an active card can be replaced.' };
  const toEmail = String(input.toEmail ?? '').trim().toLowerCase();
  const toName = cleanLine(input.toName, 60);
  if (!plainEmail(toEmail)) return { ok: false, status: 400, error: 'Give the email address to send the new card to.' };
  if ((await heldOnCard(db, id)) > 0) return { ok: false, status: 409, error: HELD_ERROR };
  // Money bought onto it in the last hour can't be spent yet (lib/gift-redeem.ts): a replacement would carry it on as
  // spendable at once, so the card is replaced once the hour is up.
  if ((await waitingOnCard(db, id)) > 0) return { ok: false, status: 409, error: 'Money was bought onto this card in the last hour. Replace it once the hour is up.' };
  const balance = await cardBalance(db, id);
  const code = newCode();
  // The purchase it came from goes with it: a refund of that purchase (here or in the Stripe dashboard) finds it.
  const made = await db
    .prepare(`INSERT INTO gift_cards (code_hash, last4, kind, recipient_name, recipient_email, expires_at, origin_purchase_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`)
    .bind(await codeHash(code), code.slice(-4), c.kind, toName || null, toEmail, c.expires_at, c.purchase_id ?? c.origin_purchase_id, toSql(now))
    .first<{ id: number }>();
  if (!made) return { ok: false, status: 503, error: 'The new card couldn’t be made. Try again.' };
  const sealed = await sealCode(code, `c${made.id}`);
  if (!sealed) {
    await db.prepare('DELETE FROM gift_cards WHERE id = ?').bind(made.id).run();
    return { ok: false, status: 503, error: 'Cards can’t be made on this site right now (no secret set). Ask us.' };
  }
  // The move and the close together, and only while the old card is still active and its balance unchanged.
  const res = await db.batch([
    db
      // Only while nothing is held and no bank dispute is open on its money (one recorded but not yet applied as a freeze
      // would otherwise leave the new card unfrozen).
      .prepare(
        `${CARD_CHAIN} UPDATE gift_cards SET status = 'replaced', replaced_by = ?, closed_at = ?
          WHERE id = ? AND status = 'active' AND (SELECT COALESCE(SUM(cents), 0) FROM gift_card_moves WHERE card_id = ?) = ? AND ${NOT_HELD}
            AND ${NO_OPEN_DISPUTE} AND ${NO_UNAPPLIED_LOSS} AND ${NO_PENDING_TOPUP}`
      )
      .bind(id, made.id, toSql(now), id, id, balance, id),
    db.prepare(`INSERT INTO gift_card_moves (card_id, kind, cents, reason, actor) SELECT ?, 'close', ?, 'replaced', ? WHERE (SELECT replaced_by FROM gift_cards WHERE id = ?) = ?`).bind(id, -balance, actor, id, made.id),
    db.prepare(`INSERT INTO gift_card_moves (card_id, kind, cents, reason, actor) SELECT ?, 'issue', ?, 'replace', ? WHERE (SELECT replaced_by FROM gift_cards WHERE id = ?) = ?`).bind(made.id, balance, actor, id, made.id),
    db.prepare(`UPDATE gift_cards SET code_sealed = ? WHERE id = ? AND (SELECT replaced_by FROM gift_cards WHERE id = ?) = ?`).bind(sealed, made.id, id, made.id),
  ]);
  if ((res[0].meta?.changes ?? 0) !== 1) {
    await db.prepare('DELETE FROM gift_cards WHERE id = ?').bind(made.id).run();
    return { ok: false, status: 409, error: 'The card changed while this was being done. Reload and try again.' };
  }
  const sent = await deliverCard(db, made.id, send, { base, now });
  return { ok: true, message: sent === 'sent' ? `Replaced: the new card (${money(balance)}) was sent to ${toEmail}.` : `Replaced: the new card (${money(balance)}) is made, but its email didn’t go. Use Send now on it.` };
}

/** Promotional cards: at most this much, and their last day at most this far ahead. */
export const PROMO_MAX_CENTS = 50_000;
export const PROMO_MAX_DAYS = 5 * 366;

/**
 * A promotional card, given free (owner, 2026-12-12): it expires on the day the client picks, printed on its front in
 * capitals (California Civil Code 1749.5(e)(1); 12 CFR 1005.20(a)(4)(iii)), and is never cashed out or topped up. Made,
 * issued (reason "promo") and emailed at once.
 */
export async function makePromoCard(
  db: D1Database,
  input: { cents?: unknown; toName?: unknown; toEmail?: unknown; expiresOn?: unknown },
  send: GiftSender,
  base: string,
  today: string,
  now = new Date()
): Promise<ActionResult> {
  const cents = input.cents;
  const toEmail = String(input.toEmail ?? '').trim().toLowerCase();
  const toName = cleanLine(input.toName, 60);
  const expiresOn = input.expiresOn;
  if (!Number.isInteger(cents) || (cents as number) < 100 || (cents as number) > PROMO_MAX_CENTS) return { ok: false, status: 400, error: 'Give an amount from $1 to $500.' };
  if (!plainEmail(toEmail)) return { ok: false, status: 400, error: 'Give the email address to send it to.' };
  const last = new Date(`${today}T12:00:00Z`);
  last.setUTCDate(last.getUTCDate() + PROMO_MAX_DAYS);
  // A real calendar day (2027-02-30 would roll over to March and print a date the card doesn't really end on).
  const realDay = (d: string) => !Number.isNaN(Date.parse(`${d}T12:00:00Z`)) && new Date(`${d}T12:00:00Z`).toISOString().slice(0, 10) === d;
  if (typeof expiresOn !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(expiresOn) || !realDay(expiresOn) || expiresOn <= today || expiresOn > last.toISOString().slice(0, 10))
    return { ok: false, status: 400, error: 'Choose the last day it can be used: after today, within 5 years.' };
  const code = newCode();
  const made = await db
    .prepare(`INSERT INTO gift_cards (code_hash, last4, kind, recipient_name, recipient_email, expires_at, created_at) VALUES (?, ?, 'promo', ?, ?, ?, ?) RETURNING id`)
    .bind(await codeHash(code), code.slice(-4), toName || null, toEmail, expiresOn, toSql(now))
    .first<{ id: number }>();
  if (!made) return { ok: false, status: 503, error: 'The card couldn’t be made. Try again.' };
  const sealed = await sealCode(code, `c${made.id}`);
  if (!sealed) {
    await db.prepare('DELETE FROM gift_cards WHERE id = ?').bind(made.id).run();
    return { ok: false, status: 503, error: 'Cards can’t be made on this site right now (no secret set). Ask us.' };
  }
  await db.batch([
    db.prepare(`INSERT INTO gift_card_moves (card_id, kind, cents, reason) VALUES (?, 'issue', ?, 'promo')`).bind(made.id, cents),
    db.prepare(`UPDATE gift_cards SET code_sealed = ? WHERE id = ?`).bind(sealed, made.id),
  ]);
  const sent = await deliverCard(db, made.id, send, { base, now });
  return { ok: true, message: sent === 'sent' ? `A ${money(cents as number)} promotional card went to ${toEmail}.` : `The ${money(cents as number)} promotional card is made, but its email didn’t go. Use Send now on it.` };
}

/** A purchased card's balance paid out by hand: recorded, and the card closes. */
export async function cashOut(db: D1Database, id: number, actor: string | null = null, now = new Date()): Promise<ActionResult> {
  const c = await card(db, id);
  if (!c) return { ok: false, status: 404, error: 'No such gift card.' };
  if (c.kind !== 'purchased') return { ok: false, status: 409, error: 'A promotional card isn’t cashed out.' };
  if (c.status !== 'active') return { ok: false, status: 409, error: 'Only an active card can be cashed out.' };
  if ((await heldOnCard(db, id)) > 0) return { ok: false, status: 409, error: HELD_ERROR };
  const balance = await cardBalance(db, id);
  if (balance <= 0) return { ok: false, status: 409, error: 'There is nothing on this card.' };
  const res = await db.batch([
    db
      .prepare(
        // Everything re-checked inside the write: still active (not frozen meanwhile), the balance unchanged, nothing
        // held, no bank dispute open on its money.
        `${CARD_CHAIN} INSERT INTO gift_card_moves (card_id, kind, cents, reason, actor) SELECT ?, 'cashout', ?, 'paid out by hand', ?
          WHERE (SELECT status FROM gift_cards WHERE id = ?) = 'active'
            AND (SELECT COALESCE(SUM(cents), 0) FROM gift_card_moves WHERE card_id = ?) = ? AND ${NOT_HELD} AND ${NO_OPEN_DISPUTE} AND ${NO_PENDING_TOPUP}`
      )
      .bind(id, id, -balance, actor, id, id, balance, id),
    // Closed only when that payout landed (the statement just before).
    db.prepare(`UPDATE gift_cards SET status = 'closed', closed_at = ? WHERE id = ? AND changes() = 1 AND (SELECT COALESCE(SUM(cents), 0) FROM gift_card_moves WHERE card_id = ?) = 0`).bind(toSql(now), id, id),
  ]);
  if ((res[0].meta?.changes ?? 0) !== 1)
    return { ok: false, status: 409, error: 'The card changed (its balance, an order waiting on it, a top-up being paid, or a bank dispute). Reload and try again.' };
  return { ok: true, message: `Recorded: ${money(balance)} paid out. The card is closed.` };
}

/** A correction, up or down, with its reason. Never below 0. */
export async function adjustCard(db: D1Database, id: number, input: { cents?: unknown; reason?: unknown }, actor: string | null = null): Promise<ActionResult> {
  const c = await card(db, id);
  if (!c) return { ok: false, status: 404, error: 'No such gift card.' };
  if (c.status !== 'active') return { ok: false, status: 409, error: 'Only an active card can be adjusted.' };
  const cents = input.cents;
  const reason = cleanLine(input.reason, 100);
  if (!Number.isInteger(cents) || cents === 0 || Math.abs(cents as number) > 100_000) return { ok: false, status: 400, error: 'Give an amount to add or take off, up to $1,000.' };
  if (!reason) return { ok: false, status: 400, error: 'Say why (it stays in the card’s history).' };
  const r = await db
    // Only on a card still active with no bank dispute open on its money (re-checked inside the write), never below 0.
    .prepare(
      `${CARD_CHAIN} INSERT INTO gift_card_moves (card_id, kind, cents, reason, actor) SELECT ?, 'adjust', ?, ?, ?
        WHERE (SELECT status FROM gift_cards WHERE id = ?) = 'active' AND ${NO_OPEN_DISPUTE}
          AND (SELECT COALESCE(SUM(cents), 0) FROM gift_card_moves WHERE card_id = ?) + ? >= 0`
    )
    .bind(id, id, cents, reason, actor, id, id, cents)
    .run();
  if ((r.meta?.changes ?? 0) !== 1) return { ok: false, status: 409, error: 'That would take the balance below $0, or the card is no longer active (frozen for a bank dispute, or closed).' };
  return { ok: true, message: `Adjusted by ${(cents as number) > 0 ? '+' : '−'}${money(Math.abs(cents as number))}.` };
}

/** A card with nothing left, closed. */
export async function closeCard(db: D1Database, id: number, actor: string | null = null, now = new Date()): Promise<ActionResult> {
  if ((await heldOnCard(db, id)) > 0) return { ok: false, status: 409, error: HELD_ERROR };
  const res = await db.batch([
    db
      .prepare(
        `${CARD_CHAIN} UPDATE gift_cards SET status = 'closed', closed_at = ?
          WHERE id = ? AND status = 'active' AND (SELECT COALESCE(SUM(cents), 0) FROM gift_card_moves WHERE card_id = ?) = 0 AND ${NOT_HELD} AND ${NO_PENDING_TOPUP}`
      )
      .bind(id, toSql(now), id, id, id),
    // The record of who closed it: a 0-cent close move.
    db.prepare(`INSERT INTO gift_card_moves (card_id, kind, cents, reason, actor) SELECT ?, 'close', 0, 'closed', ? WHERE changes() = 1`).bind(id, actor),
  ]);
  if ((res[0].meta?.changes ?? 0) !== 1)
    return { ok: false, status: 409, error: 'Only an active card with nothing left, and no top-up waiting for payment, can be closed. Cash out or refund what’s on it first.' };
  return { ok: true, message: 'Closed.' };
}

/**
 * A purchased card's unspent part refunded through Stripe; what's unspent closes (lib/gift-cards.ts
 * recordGiftPurchaseRefund). The close goes first, so nothing can be spent while Stripe is asked; if Stripe refuses,
 * it's taken back.
 */
export async function refundUnspent(db: D1Database, id: number, actor: string | null = null, now = new Date()): Promise<ActionResult> {
  const c = await card(db, id);
  const purchaseId = c?.purchase_id ?? c?.origin_purchase_id;
  if (!c || !purchaseId) return { ok: false, status: 404, error: 'Only a bought card can be refunded.' };
  if (c.status !== 'active') return { ok: false, status: 409, error: 'Only an active card can be refunded.' };
  const p = await db
    .prepare(`SELECT payment_intent_id AS pi, amount_cents FROM gift_card_purchases WHERE id = ? AND status = 'paid'`)
    .bind(purchaseId)
    .first<{ pi: string | null; amount_cents: number }>();
  if (!p?.pi) return { ok: false, status: 409, error: 'No Stripe payment is recorded for this card.' };
  if ((await heldOnCard(db, id)) > 0) return { ok: false, status: 409, error: HELD_ERROR };
  // Refunds of this purchase so far (what earlier ones closed): recordGiftPurchaseRefund takes the total refunded, as
  // Stripe's charge.refunded reports it, so the webhook that follows closes nothing more.
  const before = (await db.prepare(`SELECT COALESCE(SUM(-cents), 0) AS c FROM gift_card_moves WHERE purchase_id = ? AND kind = 'close'`).bind(purchaseId).first<{ c: number }>())?.c ?? 0;
  const onCard = await cardBalance(db, id);
  // Only this purchase's own unspent money: never what someone topped up (each top-up is refunded through its own payment).
  const amount = Math.min(onCard, p.amount_cents - before, await buyShare(db, id));
  if (amount <= 0) return { ok: false, status: 409, error: 'There is nothing unspent to refund.' };
  // Closed first, only while nothing changed since it was read (no other refund, no spending, no order holding it).
  const close = await db
    .prepare(
      `INSERT INTO gift_card_moves (card_id, kind, cents, purchase_id, reason, actor) SELECT ?, 'close', ?, ?, 'refunded', ?
        WHERE (SELECT COALESCE(SUM(-cents), 0) FROM gift_card_moves WHERE purchase_id = ? AND kind = 'close') = ?
          AND (SELECT COALESCE(SUM(cents), 0) FROM gift_card_moves WHERE card_id = ?) = ?
          AND (SELECT status FROM gift_cards WHERE id = ?) = 'active' AND ${NOT_HELD}
       RETURNING id`
    )
    .bind(id, -amount, purchaseId, actor, purchaseId, before, id, onCard, id, id)
    .first<{ id: number }>();
  if (!close) return { ok: false, status: 409, error: 'The card changed while this was being done. Reload and try again.' };
  try {
    await createRefund({ paymentIntentId: p.pi, amountCents: amount, idempotencyKey: `gift-card-${purchaseId}-refund-${before}-${amount}` });
  } catch (err) {
    // Taken back on any failure, even one where Stripe may have refunded (a timeout): pressing Refund again sends the same
    // key (nothing changed), so Stripe answers with that refund rather than a second one; and if nobody presses it, the
    // charge.refunded webhook closes the unspent part (recordGiftPurchaseRefund).
    await db.prepare(`DELETE FROM gift_card_moves WHERE id = ?`).bind(close.id).run();
    return {
      ok: false,
      status: 502,
      error: `Stripe didn’t confirm the refund, so nothing changed on the card. Press Refund again (it is never paid twice): ${err instanceof Error ? err.message : 'unknown error'}`,
    };
  }
  // Fully refunded: the purchase is marked so and the card closes. Otherwise a card left empty closes too.
  await recordGiftPurchaseRefund(db, p.pi, before + amount, now).catch(() => {});
  // publiSH's share on the refunded part of this sale comes back exactly (lib/shop-fee-return.ts); not yet, the
  // charge.refunded webhook and the scheduled job try again.
  await settleShare(db, 'purchase', purchaseId, { reason: 'refund', cardRefundedCents: before + amount }).catch((err) =>
    console.error('[gift-cards] share not given back yet', { purchaseId, err: err instanceof Error ? err.message : err })
  );
  await db.prepare(`UPDATE gift_cards SET status = 'closed', closed_at = ? WHERE id = ? AND status = 'active' AND (SELECT COALESCE(SUM(cents), 0) FROM gift_card_moves WHERE card_id = ?) = 0`).bind(toSql(now), id, id).run();
  const left = await cardBalance(db, id);
  return {
    ok: true,
    message:
      left > 0
        ? `Refunded ${money(amount)} to the buyer. What was unspent of it is off the card; ${money(left)} topped up by others stays on it.`
        : `Refunded ${money(amount)} to the buyer. What was unspent is off the card, and the card is closed.`,
  };
}

/** What orders (or bookings) hold on the card, settled now (Release hold). A payment going through is left alone. */
export async function releaseCardHolds(db: D1Database, id: number, stripe: SettleStripe, actor: string | null = null): Promise<ActionResult> {
  const c = await card(db, id);
  if (!c) return { ok: false, status: 404, error: 'No such gift card.' };
  if ((await heldOnCard(db, id)) <= 0) return { ok: false, status: 409, error: 'Nothing is held on this card.' };
  const open = (await db.prepare(`SELECT h.id FROM gift_card_moves h WHERE h.card_id = ? AND ${OPEN_HOLD_SQL}`).bind(id).all<{ id: number }>()).results ?? [];
  const r = await settleHolds(db, stripe, { cardId: id, olderThanHours: 0, limit: 20, missingIsGone: true });
  // Who settled them: the release or charge each of those holds now has (a release may have landed on a replacement).
  if (actor && open.length)
    await db
      .prepare(
        `UPDATE gift_card_moves SET actor = ? WHERE actor IS NULL AND kind IN ('release', 'charge') AND id IN (
           SELECT x.id FROM gift_card_moves x JOIN gift_card_moves h ON h.kind = 'hold'
             AND ((h.order_id IS NOT NULL AND x.order_id = h.order_id) OR (h.booking_id IS NOT NULL AND x.booking_id = h.booking_id))
            WHERE h.id IN (${open.map(() => '?').join(',')}))`
      )
      .bind(actor, ...open.map((o) => o.id))
      .run();
  if ((await heldOnCard(db, id)) > 0)
    return { ok: false, status: 409, error: 'An order on this card is being paid right now (or Stripe couldn’t be asked), so it was left alone. It settles when the payment does.' };
  const parts = [r.freed ? `${r.freed} given back to the card` : '', r.charged ? `${r.charged} paid, so charged` : ''].filter(Boolean);
  return { ok: true, message: `Settled: ${parts.join(', ') || 'done'}.` };
}

/**
 * A card frozen for a bank dispute or inquiry, opened again by hand (when the client knows it's settled, say an inquiry
 * Stripe never closed for us). Recorded as a 0-cent adjust with who did it. A card whose dispute was lost is closed, not
 * frozen, so this never reopens one. Refused while a dispute Stripe told us of is still open.
 */
export async function unfreezeCard(db: D1Database, id: number, actor: string | null = null): Promise<ActionResult> {
  if ((await openDisputesOnCard(db, id)) > 0)
    return { ok: false, status: 409, error: 'A bank dispute (or question) on this card’s purchase is still open with Stripe. It opens again by itself when that closes.' };
  // The check is repeated inside the UPDATE, so a dispute opened meanwhile keeps the card frozen.
  const res = await db.batch([
    db.prepare(`${CARD_CHAIN} UPDATE gift_cards SET status = 'active' WHERE id = ? AND status = 'frozen' AND ${NO_OPEN_DISPUTE}`).bind(id, id),
    db.prepare(`INSERT INTO gift_card_moves (card_id, kind, cents, reason, actor) SELECT ?, 'adjust', 0, 'unfrozen by hand', ? WHERE changes() = 1`).bind(id, actor),
  ]);
  if ((res[0].meta?.changes ?? 0) !== 1) return { ok: false, status: 409, error: 'Only a frozen card with no open dispute can be unfrozen.' };
  return { ok: true, message: 'Unfrozen: the card can be used again.' };
}
