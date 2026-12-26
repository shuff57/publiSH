// Asking for "Email me when it's back" (app/api/pieces/[id]/notify). Apart from the sending (lib/stock-notifications.ts),
// which the Worker entry's scheduled jobs use: the rate limiter pulls in Next.js, which the entry keeps out.
import { sendBackInStockConfirm } from '@/lib/email/send';
import { later } from '@/lib/later';
import { mailboxKey } from '@/lib/norm-email';
import { checkRateLimit } from '@/lib/rate-limit';
import { blocked } from '@/lib/stock-notifications';
import { hashToken } from '@/lib/token-hash';

/** A second confirmation email for the same piece and address is not sent within this many minutes. */
export const RESTOCK_RESEND_MINUTES = 60;

export type AlertRequest = 'ok' | 'not-found' | 'in-stock';

/**
 * The form: checks the piece, then answers; the address is dealt with after the answer (startAlert), so neither the
 * answer nor the time it takes says whether it already waits, has bounced or was asked about too often.
 * `email` is already normalised (lib/norm-email.ts).
 */
export async function requestRestockAlert(db: D1Database, productId: number, email: string): Promise<AlertRequest> {
  const piece = await db
    .prepare(
      `SELECT p.name, p.stock_kind, p.stock_qty FROM products p JOIN menus m ON m.id = p.menu_id AND m.status != 'draft'
       WHERE p.id = ? AND p.visible = 1 AND p.archived_at IS NULL AND p.private_token IS NULL`
    )
    .bind(productId)
    .first<{ name: string; stock_kind: string; stock_qty: number | null }>();
  if (!piece) return 'not-found';
  // A made-to-order piece keeps a count of 0 and is never sold out.
  if (piece.stock_kind === 'made-to-order' || Number(piece.stock_qty ?? 0) > 0) return 'in-stock';
  void later(startAlert(db, { id: productId, name: piece.name }, email));
  return 'ok';
}

/**
 * Stores or restarts the pending alert and emails the confirmation link. Nothing is sent when the address already
 * waits, had a link in the last hour, bounced or complained, or when its mailbox has been asked about too often today:
 * anyone can type anyone's address, for every piece in the shop. If the email cannot be sent, the pending row is
 * dropped, so the shopper can try again.
 */
async function startAlert(db: D1Database, piece: { id: number; name: string }, email: string): Promise<void> {
  try {
    // The counter holds a hash, not the address.
    if (!(await checkRateLimit(db, 'notifyMailbox', await hashToken(mailboxKey(email)))).allowed) return;
    if (await blocked(db, email)) return;
    await sendConfirmation(db, piece, email);
  } catch (err) {
    console.error('[restock] request not kept', err instanceof Error ? err.name : 'error');
  }
}

async function sendConfirmation(db: D1Database, piece: { id: number; name: string }, email: string): Promise<void> {
  const token = crypto.randomUUID() + crypto.randomUUID().replace(/-/g, '');
  const row = await db
    .prepare(
      `INSERT INTO stock_notifications (product_id, email, confirm_token, confirm_sent_at)
       VALUES (?, ?, ?, datetime('now'))
       ON CONFLICT(product_id, email) DO UPDATE SET
         notified_at = NULL, confirmed_at = NULL, confirm_token = excluded.confirm_token,
         confirm_sent_at = excluded.confirm_sent_at
       WHERE notified_at IS NOT NULL
          OR (confirmed_at IS NULL AND (confirm_sent_at IS NULL OR confirm_sent_at < datetime('now', ?)))
       RETURNING id`
    )
    .bind(piece.id, email, await hashToken(token), `-${RESTOCK_RESEND_MINUTES} minutes`)
    .first<{ id: number }>();
  if (!row) return;

  let sent = false;
  try {
    sent = (await sendBackInStockConfirm({ email, pieceName: piece.name, token })).success;
  } catch (err) {
    console.error('[restock] confirmation not sent', err instanceof Error ? err.name : 'error');
  }
  // Don't keep an address we couldn't even send the link to.
  if (!sent) await db.prepare('DELETE FROM stock_notifications WHERE id = ? AND confirmed_at IS NULL').bind(row.id).run().catch(() => {});
}
