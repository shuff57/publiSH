// "Email me when it's back" for a sold-out piece (table stock_notifications, migrations 0024 and 0030). Drop stores
// only (lib/storefront.ts): for every other site nothing here reads, writes or sends anything.
//
// Double opt-in: the form stores a pending row and emails a link; only the link's POST (so mail scanners cannot) makes
// it an alert. The answer to the form is the same, and as quick, whether or not the address already waits (everything
// that depends on the address happens after it), so it cannot be used to find out who does. Each alert is one email.
//
// Sending looks at what is true now, not at which save changed the stock: whoever is confirmed and not yet told gets
// the email once their piece can actually be bought (on the shop, on the current menu, in stock) and the shop is live.
// So a restock made while the shop is offline or the piece is hidden is held, not spent on a link that goes nowhere.
// It runs after what the owner saves, after an unpaid order gives its stock back (lib/order-cancel.ts) and once a day
// (custom-worker.js), which picks up whatever those left. The form's half is lib/restock-signup.ts.
import { getPiecesForCheckout, getSettings } from '@/lib/catalog';
import type { Piece } from '@/lib/catalog-types';
import { sendBackInStock } from '@/lib/email/send';
import { backInStock } from '@/lib/email/templates/back-in-stock';
import { canSendEmail } from '@/lib/email/transport';
import { fingerprint, HARD_REASONS, suppressedReason, suppressionKey } from '@/lib/email-suppression';
import { getShopStatus } from '@/lib/go-live';
import { STOCK_CONFIRM_TTL_DAYS } from '@/lib/retention';
import { site } from '@/lib/site';
import { isDropStore } from '@/lib/storefront';
import { hashToken } from '@/lib/token-hash';

/** Alerts claimed at a time, so an interrupted run leaves the rest still waiting. */
const CHUNK = 10;
/** The most alerts one run sends (each is a few subrequests); the next save, or the daily run, carries on. */
const MAX_PER_RUN = 200;
/** D1 takes at most 100 bound parameters. */
const ID_BATCH = 90;

const inStock = ({ stock }: Piece) => stock.kind === 'made-to-order' || (stock.kind === 'limited' ? stock.remaining : stock.qty) > 0;

/** Of these pieces, the ones a shopper can buy right now (checkout's own rule: on the current menu, not private). */
async function buyable(db: D1Database, ids: number[]): Promise<Piece[]> {
  const out: Piece[] = [];
  for (let i = 0; i < ids.length; i += ID_BATCH) {
    for (const found of (await getPiecesForCheckout(db, ids.slice(i, i + ID_BATCH))).values()) {
      if (!found.privateToken && found.onCurrentMenu && inStock(found.piece)) out.push(found.piece);
    }
  }
  return out;
}

/** Bounced or complained addresses are never written to again (lib/email-suppression.ts). `key`: this Worker's, by default. */
export async function blocked(db: D1Database, email: string, key?: string): Promise<boolean> {
  const reason = await suppressedReason(db, await fingerprint(email, key));
  return !!reason && HARD_REASONS.includes(reason);
}

export interface Confirmed {
  name: string;
  /** The piece's slug while it has a public page, else null. */
  slug: string | null;
  /** It can be bought already, so the page says so and no email follows. */
  available: boolean;
}

/** The confirmation link (single use, expires). Null when the token is unknown, used or old. */
export async function confirmRestockAlert(db: D1Database, token: string): Promise<Confirmed | null> {
  if (token.length < 16 || token.length > 100) return null;
  const row = await db
    .prepare(
      `UPDATE stock_notifications SET confirmed_at = datetime('now'), confirm_token = NULL
       WHERE confirm_token = ? AND confirmed_at IS NULL AND confirm_sent_at >= datetime('now', ?)
       RETURNING id, product_id`
    )
    .bind(await hashToken(token), `-${STOCK_CONFIRM_TTL_DAYS} days`)
    .first<{ id: number; product_id: number }>();
  if (!row) return null;
  const piece = await db
    .prepare(
      `SELECT p.name, p.slug, p.visible = 1 AND p.archived_at IS NULL AND m.status != 'draft' AS public
       FROM products p LEFT JOIN menus m ON m.id = p.menu_id WHERE p.id = ?`
    )
    .bind(row.product_id)
    .first<{ name: string; slug: string; public: number | null }>();
  // Restocked between asking and confirming: they are looking at the answer, so no email later.
  const available = (await getShopStatus(db)).live && (await buyable(db, [row.product_id])).length > 0;
  if (available) await db.prepare(`UPDATE stock_notifications SET notified_at = datetime('now') WHERE id = ?`).bind(row.id).run();
  return { name: piece?.name ?? 'this piece', slug: piece?.public ? piece.slug : null, available };
}

type Deliver = (input: { email: string; pieceName: string; slug: string }) => Promise<{ success: boolean; attempted?: boolean }>;

/**
 * Email everyone whose alert is due. Called after anything the owner does that can make a piece buyable again (saving a
 * piece or a menu, a refund that restocks, opening the shop) and after an unpaid order gives its stock back. Never
 * throws: what the caller did has already happened. `cron`: how the daily run sends (sendRestockAlertsDaily); without
 * it, nothing is claimed where this Worker can't send (a scheduled run has no request to take the binding from); a
 * local run prints its emails instead.
 * Rows are claimed before sending, so two runs cannot both send one. A send that certainly never left gives its claim
 * back for the next run; one that may have gone out does not (better missed than sent twice).
 */
export async function sendRestockAlerts(db: D1Database, cron?: { deliver: Deliver; key: string }): Promise<number> {
  if (!isDropStore(site())) return 0;
  const local = process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test';
  if (!cron && !local && !canSendEmail()) return 0;
  let sent = 0;
  try {
    if (!(await getShopStatus(db)).live) return 0;
    const { results: waiting } = await db
      .prepare('SELECT DISTINCT product_id FROM stock_notifications WHERE confirmed_at IS NOT NULL AND notified_at IS NULL')
      .all<{ product_id: number }>();
    let claimed = 0;
    for (const piece of await buyable(db, waiting.map((w) => w.product_id))) {
      // The cursor keeps a released claim from being picked up again in this same run.
      for (let after = 0; claimed < MAX_PER_RUN; ) {
        const { results } = await db
          .prepare(
            `UPDATE stock_notifications SET notified_at = datetime('now')
             WHERE id IN (SELECT id FROM stock_notifications
                          WHERE product_id = ? AND confirmed_at IS NOT NULL AND notified_at IS NULL AND id > ?
                          ORDER BY id LIMIT ${CHUNK})
             RETURNING id, email`
          )
          .bind(piece.id, after)
          .all<{ id: number; email: string }>();
        if (results.length === 0) break;
        claimed += results.length;
        after = Math.max(...results.map((r) => r.id));
        const done = await Promise.all(results.map((r) => sendOne(db, piece, r, cron)));
        sent += done.filter(Boolean).length;
      }
    }
  } catch (err) {
    console.error('[restock] alerts not sent', err instanceof Error ? err.message : err);
  }
  return sent;
}

async function sendOne(db: D1Database, piece: Piece, row: { id: number; email: string }, cron?: { deliver: Deliver; key: string }): Promise<boolean> {
  try {
    if (await blocked(db, row.email, cron?.key)) {
      await db.prepare('DELETE FROM stock_notifications WHERE id = ?').bind(row.id).run();
      return false;
    }
    const result = await (cron?.deliver ?? sendBackInStock)({ email: row.email, pieceName: piece.name, slug: piece.slug });
    if (result.success) return true;
    if (result.attempted !== false) return false;
  } catch (err) {
    console.error('[restock] alert not sent', row.id, err instanceof Error ? err.name : 'error');
  }
  await db
    .prepare('UPDATE stock_notifications SET notified_at = NULL WHERE id = ?')
    .bind(row.id)
    .run()
    .catch((err) => console.error('[restock] claim not released', row.id, err instanceof Error ? err.name : 'error'));
  return false;
}

export interface RestockEnv {
  EMAIL?: { send(message: { from: { email: string; name?: string }; to: string; replyTo?: string; subject: string; text: string; html: string }): Promise<unknown> };
  NEXT_PUBLIC_SITE_URL?: string;
  AUTH_SECRET?: string;
  ADMIN_NOTIFY_EMAIL?: string;
}

/**
 * The daily run (custom-worker.js scheduled()): alerts nothing else sent, because stock came back in a scheduled job, a
 * send failed, or more people were waiting than one run emails. Outside a request, so the binding, the address and the
 * secret come from env. FAILS CLOSED: without a usable AUTH_SECRET bounced addresses can't be told, so nothing is sent.
 */
export async function sendRestockAlertsDaily(db: D1Database, env: RestockEnv): Promise<number> {
  if (!isDropStore(site())) return 0;
  const base = String(env.NEXT_PUBLIC_SITE_URL ?? '').replace(/\/+$/, '');
  const mail = env.EMAIL;
  if (!mail || !/^https:\/\//.test(base)) return 0;
  const key = await suppressionKey(String(env.AUTH_SECRET ?? ''));
  if (!key) return 0;
  const replyTo = (await getSettings(db).catch(() => null))?.makerEmail || env.ADMIN_NOTIFY_EMAIL;
  const deliver: Deliver = async ({ email, pieceName, slug }) => {
    const content = backInStock({ pieceName, pieceUrl: `${base}/piece/${encodeURIComponent(slug)}` });
    let error: string | null = null;
    try {
      await mail.send({ from: { ...site().emailFrom }, to: email, ...(replyTo ? { replyTo } : {}), subject: content.subject, text: content.text, html: content.html });
    } catch (err) {
      error = err instanceof Error ? `${err.name}: ${err.message}`.slice(0, 500) : String(err);
    }
    await db
      .prepare('INSERT INTO email_log (kind, to_email, order_id, success, error) VALUES (?, ?, NULL, ?, ?)')
      .bind('back_in_stock', email, error ? 0 : 1, error)
      .run()
      .catch(() => {});
    // It was handed over, so a failure may still have gone out: never sent twice.
    return { success: !error, attempted: true };
  };
  return sendRestockAlerts(db, { deliver, key });
}
