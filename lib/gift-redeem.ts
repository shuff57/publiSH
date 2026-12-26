// Spending gift cards (lib/gift-cards.ts) on shop orders and class bookings: the ledger moves they make. Each helper
// takes an order id, or { bookingId } for a class booking (moves.booking_id).
// - An order's card amount is HELD when the order is made (one conditional insert, in the same batch as its items and
//   stock, that only lands while the card is active and has the amount to spend), CHARGED when the order is paid (a
//   0-cent marker: the hold's minus stays), or RELEASED (given back) when the order is cancelled or abandoned. An order
//   settles once: a charge or a release, never both (the code checks, and a unique index in 0113 keeps it true).
// - A refund puts money back, keyed so a retry never credits twice.
// - Every credit (a release, a refund) lands on the card as it is now: a lost card replaced since follows its
//   replaced_by to the card that carries the balance, and a card closed since (cashed out) opens again to take it,
//   unless the money it was bought with went back to the buyer (reopenFor).
// - A card bought (or topped up) in the last hour can't spend that money yet: it blunts turning a stolen bank card into
//   a gift card and straight into goods.
// The card's code is never stored with the order or the payment: only the card's id on the ledger.
// Relative imports only: the daily job (custom-worker.js) settles holds on orders left unpaid.
import { CARD_CHAIN, codeHash, liveCardId, normalizeCode, NO_OPEN_DISPUTE, OPEN_HOLD_SQL, siteToday, TOPUPS_ON_CHAIN } from './gift-cards';
import { GIFT_CARDS_SELLABLE } from './gift-card-flag';
import { site } from './site';

export { liveCardId };

export { giftPart, MIN_CHARGE_CENTS } from './gift-part';

/** Money bought onto a card is spendable this long after it was paid. */
export const SPEND_WAIT_MINUTES = 60;

/** What a hold is for: a shop order (its id) or a class booking. */
export type HoldFor = number | { bookingId: number };
const on = (f: HoldFor): { col: 'order_id' | 'booking_id'; id: number } => (typeof f === 'number' ? { col: 'order_id', id: f } : { col: 'booking_id', id: f.bookingId });

/** SQL: the hold `h` isn't settled yet (no charge or release for its order or booking). */
export { OPEN_HOLD_SQL };

/** What a card holds for orders and bookings not settled yet, in cents. */
export async function heldOnCard(db: D1Database, cardId: number): Promise<number> {
  const r = await db.prepare(`SELECT COALESCE(-SUM(h.cents), 0) AS c FROM gift_card_moves h WHERE h.card_id = ? AND ${OPEN_HOLD_SQL}`).bind(cardId).first<{ c: number }>();
  return r?.c ?? 0;
}

/**
 * Whether a gift card can be used here, so checkout shows its "Gift card" field (and the field's check answers): the
 * site has a shop and either its client switched gift cards on, or some card still has money on it (an active card
 * whose balance, plus what open orders hold, is above 0, and not a promotional card past its last day: isExpired, by the
 * site's date), so cards sold before a switch-off can still be spent.
 * One query: the switch is read first and the cards only when it is off; EXISTS stops at the first card with money, and
 * each card's moves are summed through idx_gift_moves_card. On a read error the field is hidden (and logged): a field
 * nobody can use is what this avoids, and a holder can reload.
 */
export async function giftCardsUsable(db: D1Database, today = siteToday()): Promise<boolean> {
  if (!GIFT_CARDS_SELLABLE || site().noShop || site().showcase) return false;
  try {
    const r = await db
      .prepare(
        `SELECT CASE WHEN COALESCE((SELECT enabled FROM gift_card_settings WHERE id = 1), 0) = 1 THEN 1
           ELSE EXISTS (SELECT 1 FROM gift_cards c WHERE c.status = 'active' AND (c.expires_at IS NULL OR c.expires_at >= ?)
             AND COALESCE((SELECT SUM(m.cents) FROM gift_card_moves m WHERE m.card_id = c.id), 0)
               - COALESCE((SELECT SUM(h.cents) FROM gift_card_moves h WHERE h.card_id = c.id AND ${OPEN_HOLD_SQL}), 0) > 0)
           END AS usable`
      )
      .bind(today)
      .first<{ usable: number }>();
    return r?.usable === 1;
  } catch (e) {
    console.error('giftCardsUsable: read failed, so the gift card field is hidden', e);
    return false;
  }
}

/** A card's money still waiting out the hour since it was bought or topped up (SQL, for card id ?). */
const WAITING_SQL = `COALESCE((SELECT SUM(w.cents) FROM gift_card_moves w WHERE w.card_id = ? AND w.kind IN ('issue', 'load') AND w.purchase_id IS NOT NULL
  AND w.created_at > datetime('now', '-${SPEND_WAIT_MINUTES} minutes')), 0)`;

export interface CardFound {
  id: number;
  last4: string;
  kind: 'purchased' | 'promo';
  balanceCents: number;
  /** What can be spent now: the balance less money bought onto it in the last hour. */
  spendableCents: number;
  /** A promotional card's last day (site time), or null: it never expires. */
  expiresAt: string | null;
}

/** A card's money bought or topped up in the last hour, still waiting to be spendable, in cents. */
export async function waitingOnCard(db: D1Database, cardId: number): Promise<number> {
  return (await db.prepare(`SELECT ${WAITING_SQL} AS w`).bind(cardId).first<{ w: number }>().catch(() => null))?.w ?? 0;
}
/** A promotional card past its last day (site time): it takes no new holds. */
export const isExpired = (c: { expiresAt: string | null }, today = siteToday()) => !!c.expiresAt && c.expiresAt < today;

/** An active card for a typed code, with its balance. Null when there is none (any reason reads the same). */
export async function cardForCode(db: D1Database, input: unknown): Promise<CardFound | null> {
  const code = normalizeCode(input);
  if (!code) return null;
  const c = await db
    .prepare(
      `SELECT c.id, c.last4, c.kind, c.expires_at AS expiresAt, COALESCE((SELECT SUM(cents) FROM gift_card_moves m WHERE m.card_id = c.id), 0) AS balanceCents
         FROM gift_cards c WHERE c.code_hash = ? AND c.status = 'active'`
    )
    .bind(await codeHash(code))
    .first<Omit<CardFound, 'spendableCents'>>()
    .catch(() => null);
  if (!c) return null;
  const waiting = await waitingOnCard(db, c.id);
  return { ...c, spendableCents: Math.max(0, c.balanceCents - waiting) };
}

/**
 * The hold for an order (or a booking), as a statement for its batch: it lands only while the card is active, not past
 * its last day (a promotional card's expiry: nothing new is held after it), and still has the amount to spend (so two orders on one card can't both hold more than it has, and money bought in the last
 * hour stays put). Check its changes: 0 means it didn't.
 */
export function holdStatement(db: D1Database, cardId: number, f: HoldFor, cents: number, today = siteToday()): D1PreparedStatement {
  const { col, id } = on(f);
  return db
    .prepare(
      `INSERT INTO gift_card_moves (card_id, kind, cents, ${col})
       SELECT ?, 'hold', ?, ? WHERE EXISTS (SELECT 1 FROM gift_cards WHERE id = ? AND status = 'active' AND (expires_at IS NULL OR expires_at >= ?))
         AND (SELECT COALESCE(SUM(cents), 0) FROM gift_card_moves WHERE card_id = ?) - ${WAITING_SQL} >= ?`
    )
    .bind(cardId, -cents, id, cardId, today, cardId, cardId, cents);
}

/** The checkout's rollback (the order never existed): its hold goes with it. */
export function dropHoldStatement(db: D1Database, orderId: number): D1PreparedStatement {
  return db.prepare(`DELETE FROM gift_card_moves WHERE order_id = ? AND kind = 'hold'`).bind(orderId);
}

/**
 * A credit landed on a card that was closed. Cashed out or emptied, it opens again to hold it. But if the money it was
 * bought with went back to the buyer (its purchase refunded in full, or a bank dispute lost), the buyer has had it
 * already: the credit is closed off again at once, and logged for the client to settle. A promotional card past its
 * last day stays closed the same way (California Civil Code 1749.5(e)(1)).
 */
async function reopenFor(db: D1Database, cardId: number, cents: number): Promise<void> {
  const c = await db
    .prepare(
      `${CARD_CHAIN} SELECT c.status, c.expires_at < ? AS expired,
              (EXISTS (SELECT 1 FROM gift_card_moves m WHERE m.card_id IN (SELECT id FROM chain) AND m.kind = 'close' AND m.reason = 'dispute lost')
               OR EXISTS (SELECT 1 FROM gift_card_disputes d JOIN gift_card_purchases dp ON dp.id = d.purchase_id
                           WHERE d.state = 'lost' AND dp.kind = 'buy' AND dp.card_id IN (SELECT id FROM chain))) AS disputed,
              EXISTS (SELECT 1 FROM gift_card_purchases p WHERE p.id = COALESCE(c.purchase_id, c.origin_purchase_id) AND p.status = 'refunded') AS refunded
         FROM gift_cards c WHERE c.id = ?`
    )
    .bind(cardId, siteToday(), cardId)
    .first<{ status: string; expired: number | null; disputed: number; refunded: number }>();
  if (c?.status !== 'closed') return;
  // A promotional card past its last day stays closed too: what comes back to it is closed off as "expired".
  if (c.expired) {
    await db.prepare(`INSERT INTO gift_card_moves (card_id, kind, cents, reason) VALUES (?, 'close', ?, 'expired')`).bind(cardId, -cents).run();
    return;
  }
  // Opened again to hold it, but frozen while a bank dispute on its money is open (decided inside the UPDATE). A card
  // whose purchase went back to the buyer (credit() already closed off what was theirs) opens only for top-up money left.
  await db
    .prepare(
      `${CARD_CHAIN} UPDATE gift_cards SET status = CASE WHEN ${NO_OPEN_DISPUTE} THEN 'active' ELSE 'frozen' END, closed_at = NULL
        WHERE id = ? AND status = 'closed' AND (? = 0 OR (SELECT COALESCE(SUM(cents), 0) FROM gift_card_moves WHERE card_id = ?) > 0)`
    )
    .bind(cardId, cardId, c.disputed || c.refunded ? 1 : 0, cardId)
    .run();
}

/**
 * A credit landing on a card whose bought money already went back to its buyer (a lost bank dispute, or the purchase
 * refunded in full): in the same batch as the credit, and only if it landed (changes() = 1), the bought share of what is
 * on the card (the balance less top-up money still owed, TOPUPS_ON_CHAIN, and less an admin's net goodwill as far as it
 * was still on the card before this credit) is closed off at once, whatever the card's status, so it is never spendable
 * twice. Top-up money is never taken. Goodwill is kept only as far as it is on the card when a credit lands: goodwill an
 * open order was holding when the purchase went back (and given back to the card later) can be closed off with the rest.
 * That is the shop's own gift, never sold value; Adjust can add it again.
 */
function closeOffStatement(db: D1Database, cardId: number, creditCents: number): D1PreparedStatement {
  // An admin's goodwill counts net (a +$10 later fixed with −$10 is nothing) and only as far as it was still on the card
  // before this credit (goodwill already spent isn't kept twice).
  const share = `(SELECT COALESCE(SUM(cents), 0) FROM gift_card_moves WHERE card_id = ?) - ${TOPUPS_ON_CHAIN}
    - MIN(MAX(0, (SELECT COALESCE(SUM(a.cents), 0) FROM gift_card_moves a WHERE a.card_id IN (SELECT id FROM chain) AND a.kind = 'adjust' AND a.actor IS NOT NULL)),
          MAX(0, (SELECT COALESCE(SUM(cents), 0) FROM gift_card_moves WHERE card_id = ?) - ${TOPUPS_ON_CHAIN} - ?))`;
  return db
    .prepare(
      `${CARD_CHAIN}, gone(reason) AS (SELECT CASE
           WHEN EXISTS (SELECT 1 FROM gift_card_disputes d JOIN gift_card_purchases p ON p.id = d.purchase_id
                         WHERE d.state = 'lost' AND p.kind = 'buy' AND p.card_id IN (SELECT id FROM chain)) THEN 'dispute lost'
           WHEN EXISTS (SELECT 1 FROM gift_card_purchases p WHERE p.kind = 'buy' AND p.status = 'refunded' AND p.card_id IN (SELECT id FROM chain)) THEN 'purchase refunded'
         END)
       INSERT INTO gift_card_moves (card_id, kind, cents, reason)
       SELECT ?, 'close', -(${share}), g.reason FROM gone g
        WHERE changes() = 1 AND g.reason IS NOT NULL AND (${share}) > 0`
    )
    .bind(cardId, cardId, cardId, cardId, creditCents, cardId, cardId, creditCents);
}

/**
 * Puts a credit on the live card (following replacements), only while its order has no move of `blockKind` yet (a
 * release needs no charge or release before it; a refund no refund with the same key). A card that has been closed
 * opens again to take it. Retries once if the card is replaced in between. True if it landed.
 */
async function credit(
  db: D1Database,
  f: HoldFor,
  move: { kind: 'release' | 'refund'; cents: number | null; reason: string | null },
  block: string,
  blockBinds: unknown[]
): Promise<boolean> {
  const { col, id } = on(f);
  const hold = await db.prepare(`SELECT card_id, cents FROM gift_card_moves WHERE ${col} = ? AND kind = 'hold' LIMIT 1`).bind(id).first<{ card_id: number; cents: number }>();
  if (!hold) return false;
  const cents = move.cents ?? -hold.cents;
  for (let attempt = 0; attempt < 2; attempt++) {
    const target = await liveCardId(db, hold.card_id);
    // The credit, and the close-off of money that went back to its buyer, in one batch (nothing can hold it between).
    const res = await db
      .batch([
        db
          .prepare(
            `INSERT INTO gift_card_moves (card_id, kind, cents, ${col}, reason)
             SELECT ?, ?, ?, ?, ? WHERE ${block}
               AND (SELECT status FROM gift_cards WHERE id = ?) <> 'replaced'`
          )
          .bind(target, move.kind, cents, id, move.reason, ...blockBinds, target),
        closeOffStatement(db, target, cents),
      ])
      .catch((err) => {
        // The unique indexes in 0113: someone else settled (or credited) it first.
        if (/UNIQUE/i.test(String(err))) return [{ meta: { changes: 0 } }, { meta: { changes: 0 } }] as unknown as D1Result[];
        throw err;
      });
    if ((res[0].meta?.changes ?? 0) === 1) {
      if ((res[1].meta?.changes ?? 0) > 0) console.error('[gift-cards] a refund or release landed on a card whose purchase went back to the buyer: closed off', { cardId: target });
      await reopenFor(db, target, cents);
      return true;
    }
    // Not replaced in between: it was blocked (already done), so stop.
    if ((await liveCardId(db, hold.card_id)) === target) return false;
  }
  return false;
}

/** The order (or booking) was paid: its hold becomes a sale, unless it was already settled. Never throws. */
export async function chargeHold(db: D1Database, f: HoldFor): Promise<void> {
  const { col, id } = on(f);
  await db
    .prepare(
      `INSERT INTO gift_card_moves (card_id, kind, cents, ${col})
       SELECT h.card_id, 'charge', 0, h.${col} FROM gift_card_moves h
        WHERE h.${col} = ? AND h.kind = 'hold'
          AND NOT EXISTS (SELECT 1 FROM gift_card_moves x WHERE x.${col} = h.${col} AND x.kind IN ('charge', 'release'))`
    )
    .bind(id)
    .run()
    .catch((err) => {
      if (/UNIQUE/i.test(String(err))) return;
      // Loud: the daily job finds a paid order with an open hold and charges it again (lib/gift-hold-sweep.ts).
      console.error('[gift-cards] CHARGE FAILED: a paid order still shows its gift card as held', { [col]: id, err: err instanceof Error ? err.message : err });
    });
}

/** The order (or booking) was cancelled or abandoned: what it held goes back to the card (as it is now). Never throws. */
export async function releaseHold(db: D1Database, f: HoldFor): Promise<void> {
  const { col, id } = on(f);
  await credit(db, f, { kind: 'release', cents: null, reason: null }, `NOT EXISTS (SELECT 1 FROM gift_card_moves x WHERE x.${col} = ? AND x.kind IN ('charge', 'release'))`, [id]).catch((err) =>
    console.error('[gift-cards] release failed', { ...on(f), err: err instanceof Error ? err.message : err })
  );
}

export interface OrderGift {
  cardId: number;
  last4: string;
  /** What the card paid (or holds) for this order, in cents. */
  cents: number;
  state: 'held' | 'charged' | 'released';
  /** Put back on the card by refunds so far. */
  refundedCents: number;
}

/** The card part of an order (or booking), or null when it had none (or the database has no gift cards yet). */
export async function orderGift(db: D1Database, f: HoldFor): Promise<OrderGift | null> {
  const { col, id } = on(f);
  const r = await db
    .prepare(
      `SELECT h.card_id AS cardId, c.last4, -h.cents AS cents,
              CASE WHEN EXISTS (SELECT 1 FROM gift_card_moves x WHERE x.${col} = h.${col} AND x.kind = 'charge') THEN 'charged'
                   WHEN EXISTS (SELECT 1 FROM gift_card_moves x WHERE x.${col} = h.${col} AND x.kind = 'release') THEN 'released' ELSE 'held' END AS state,
              COALESCE((SELECT SUM(cents) FROM gift_card_moves x WHERE x.${col} = h.${col} AND x.kind = 'refund'), 0) AS refundedCents
         FROM gift_card_moves h JOIN gift_cards c ON c.id = h.card_id WHERE h.${col} = ? AND h.kind = 'hold' LIMIT 1`
    )
    .bind(id)
    .first<OrderGift>()
    .catch(() => null);
  return r ?? null;
}

/** Puts a refund's card part back on the card (as it is now), once per key (a retry never credits twice). True if it did. */
export async function refundToCard(db: D1Database, f: HoldFor, cents: number, key: string): Promise<boolean> {
  if (cents <= 0) return false;
  const { col, id } = on(f);
  return credit(
    db,
    f,
    { kind: 'refund', cents, reason: `refund:${key}` },
    `EXISTS (SELECT 1 FROM gift_card_moves x WHERE x.${col} = ? AND x.kind = 'charge')
       AND NOT EXISTS (SELECT 1 FROM gift_card_moves x WHERE x.${col} = ? AND x.kind = 'refund' AND x.reason = ?)`,
    [id, id, `refund:${key}`]
  );
}

/** What refunds before this attempt put back on the card (this attempt's own credit, if a retry finds it, left out). */
export async function cardRefundedBefore(db: D1Database, f: HoldFor, key: string): Promise<number> {
  const { col, id } = on(f);
  const r = await db
    .prepare(`SELECT COALESCE(SUM(cents), 0) AS c FROM gift_card_moves WHERE ${col} = ? AND kind = 'refund' AND reason <> ?`)
    .bind(id, `refund:${key}`)
    .first<{ c: number }>()
    .catch(() => null);
  return r?.c ?? 0;
}

/** What refunds put back on the card for an order, in all. */
export async function cardRefunded(db: D1Database, f: HoldFor): Promise<number> {
  const { col, id } = on(f);
  const r = await db.prepare(`SELECT COALESCE(SUM(cents), 0) AS c FROM gift_card_moves WHERE ${col} = ? AND kind = 'refund'`).bind(id).first<{ c: number }>().catch(() => null);
  return r?.c ?? 0;
}

/**
 * A refund of `amountCents` on an order, split the way it was paid (owner decision): the card's share in proportion to
 * what each still holds, so partial refunds stay in step and the total never exceeds either part.
 */
export function splitRefund(amountCents: number, remaining: { card: number; stripe: number }): { card: number; stripe: number } {
  const total = remaining.card + remaining.stripe;
  if (total <= 0 || amountCents <= 0) return { card: 0, stripe: 0 };
  // With the amount at most the total, amount × card / total lies between amount − stripe and card, both whole numbers,
  // and rounding keeps it between them: so neither share ever exceeds what that side has left. Tested with every split
  // up to 40 cents a side in __tests__/gift-redeem.test.ts.
  const card = Math.round((amountCents * remaining.card) / total);
  return { card, stripe: amountCents - card };
}
