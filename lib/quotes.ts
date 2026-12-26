// Quotes with a pay link (customer tools 4, migration 0106). From a person in Admin → Contacts the client writes ONE price,
// a description, pickup or shipping (shipping included in the price) and an expiry; the person pays it on the site at
// /quote/<link> with the same Stripe form as checkout (owner, 2026-12-12), sales tax added at payment when the site's
// switch is on, and it becomes an order (orders.quote_id; no order_items line: the order shows "Quote: ...").
//
// THE LINK is stateless: `<id>.<mac>`, the MAC = HMAC(HMAC(AUTH_SECRET, "quote-link:v1:" + site key), id), 128 bits. No
// token is stored, the client can copy it again any time, and it can't be guessed, edited or carried to another site.
// Only canonical ids (no leading zero, no sign). The quote's status revokes it: cancelled, expired or paid.
// THE AMOUNT always comes from the quote on the server, never from the browser. Cancelling (or finding it expired at pay
// time) also cancels any pending payment for it, so a form left open can't complete; a payment that lands anyway (a race)
// is kept: the order is marked paid and the quote shows "paid after you cancelled" (never lost silently).
// Relative imports only.
import { hmacHex, labelledKey } from './email-suppression';
import { constantTimeEqual } from './auth/hex';
import { normEmail } from './norm-email';
import { stopQuotePayments } from './quote-stop';
import { toSql } from './zoned-time';

export const QUOTE_LABEL = 'quote-link:v1:';
export const MIN_CENTS = 50;
export const MAX_CENTS = 1_000_000;
export const DESC_MAX = 500;
export const MIN_DAYS = 1;
export const MAX_DAYS = 90;
export const DEFAULT_DAYS = 14;
/** "Send quote" emails one quote at most this many times. */
export const MAX_SENDS = 3;
/** A quote never paid is deleted this long after it expires or is cancelled. */
export const KEEP_UNPAID_DAYS = 90;

export type Fulfillment = 'pickup' | 'ship';
export type QuoteState = 'open' | 'expired' | 'cancelled' | 'paid';

export interface Quote {
  id: number;
  email: string;
  name: string;
  description: string;
  amountCents: number;
  fulfillment: Fulfillment;
  expiresAt: string;
  status: 'open' | 'paid' | 'cancelled';
  cancelledAt: string | null;
  paidAt: string | null;
  orderId: number | null;
  sends: number;
  sentAt: string | null;
  createdAt: string;
  /** A second order paid for this quote (a race): one payment must be refunded. */
  alsoPaidOrderId: number | null;
}

type Row = { id: number; email: string; name: string; description: string; amount_cents: number; fulfillment: Fulfillment; expires_at: string; status: Quote['status']; cancelled_at: string | null; paid_at: string | null; order_id: number | null; sends: number; sent_at: string | null; created_at: string; also_paid_order_id?: number | null };

const fromRow = (r: Row): Quote => ({
  id: r.id,
  email: r.email,
  name: r.name,
  description: r.description,
  amountCents: r.amount_cents,
  fulfillment: r.fulfillment,
  expiresAt: r.expires_at,
  status: r.status,
  cancelledAt: r.cancelled_at,
  paidAt: r.paid_at,
  orderId: r.order_id,
  sends: r.sends,
  sentAt: r.sent_at,
  createdAt: r.created_at,
  alsoPaidOrderId: r.also_paid_order_id ?? null,
});

/** Where a quote is now: paid, cancelled, expired (open but past its date), or open. */
export function quoteState(q: Pick<Quote, 'status' | 'expiresAt'>, now = new Date()): QuoteState {
  if (q.status !== 'open') return q.status;
  return q.expiresAt <= toSql(now) ? 'expired' : 'open';
}

/** Paid after the client cancelled it, or after it expired (a payment that raced the cancel): refund or honour it. */
export const paidLate = (q: Pick<Quote, 'status' | 'paidAt' | 'cancelledAt' | 'expiresAt'>): boolean =>
  q.status === 'paid' && !!q.paidAt && ((!!q.cancelledAt && q.paidAt >= q.cancelledAt) || q.paidAt > q.expiresAt);

// ---- What the client writes ------------------------------------------------------------------------------------------

/** The description as stored and shown: plain text, one paragraph per line, no control characters, no links. */
function cleanDescription(v: unknown): string {
  return typeof v === 'string'
    ? v
        .replace(/\r\n?/g, '\n')
        .replace(/[\u0000-\u0009\u000b-\u001f\u007f\p{Cf}]+/gu, ' ')
        .split('\n')
        .map((l) => l.replace(/ +/g, ' ').trim())
        .join('\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
    : '';
}
const LINKY = /(https?:\/\/|www\.|<[a-z!/])/i;

export interface QuoteInput {
  description: string;
  amountCents: number;
  fulfillment: Fulfillment;
  days: number;
}

export function checkQuote(raw: unknown): { ok: true; value: QuoteInput } | { ok: false; error: string } {
  const b = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const description = cleanDescription(b.description);
  if (!description) return { ok: false, error: 'Say what the quote is for.' };
  if ([...description].length > DESC_MAX) return { ok: false, error: `Keep the description to ${DESC_MAX} characters.` };
  if (LINKY.test(description)) return { ok: false, error: 'Plain words only, no web addresses: the email adds its own Pay button.' };
  const amountCents = typeof b.amountCents === 'number' ? b.amountCents : NaN;
  if (!Number.isInteger(amountCents) || amountCents < MIN_CENTS || amountCents > MAX_CENTS) return { ok: false, error: 'The price must be from $0.50 to $10,000.' };
  if (b.fulfillment !== 'pickup' && b.fulfillment !== 'ship') return { ok: false, error: 'Choose pickup or shipping.' };
  const days = b.days === undefined ? DEFAULT_DAYS : b.days;
  if (typeof days !== 'number' || !Number.isInteger(days) || days < MIN_DAYS || days > MAX_DAYS) return { ok: false, error: `It can be paid for ${MIN_DAYS} to ${MAX_DAYS} days.` };
  return { ok: true, value: { description, amountCents, fulfillment: b.fulfillment, days } };
}

export async function createQuote(db: D1Database, person: { email: string; name: string }, q: QuoteInput, now = new Date()): Promise<number> {
  const row = await db
    .prepare(`INSERT INTO quotes (email, name, description, amount_cents, fulfillment, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`)
    .bind(normEmail(person.email), person.name.slice(0, 100), q.description, q.amountCents, q.fulfillment, toSql(new Date(now.getTime() + q.days * 86_400_000)), toSql(now))
    .first<{ id: number }>();
  return row?.id ?? 0;
}

export async function getQuote(db: D1Database, id: number): Promise<Quote | null> {
  const r = await db.prepare('SELECT * FROM quotes WHERE id = ?').bind(id).first<Row>();
  return r ? fromRow(r) : null;
}

/** A person's quotes, newest first. */
export async function listQuotes(db: D1Database, email: string): Promise<Quote[]> {
  const r = await db.prepare('SELECT * FROM quotes WHERE email = ? ORDER BY id DESC LIMIT 50').bind(normEmail(email)).all<Row>().catch(() => ({ results: [] as Row[] }));
  return (r.results ?? []).map(fromRow);
}

// ---- The link ---------------------------------------------------------------------------------------------------------

const linkKey = (secret?: string, siteKey?: string) => labelledKey(QUOTE_LABEL, secret, siteKey);
const LINK = /^([1-9][0-9]{0,9})\.([0-9a-f]{32})$/;

/** The quote's link token (`<id>.<mac>`), or null without a usable AUTH_SECRET. */
export async function quoteLink(id: number, secret?: string): Promise<string | null> {
  const key = await linkKey(secret);
  return key ? `${id}.${(await hmacHex(key, String(id))).slice(0, 32)}` : null;
}

/** The quote id a link token names, or null: not canonical, not signed by this site, or no key. */
export async function readQuoteLink(token: unknown, secret?: string): Promise<number | null> {
  if (typeof token !== 'string') return null;
  const m = LINK.exec(token);
  if (!m) return null;
  const key = await linkKey(secret);
  if (!key) return null;
  return constantTimeEqual((await hmacHex(key, m[1])).slice(0, 32), m[2]) ? Number(m[1]) : null;
}

// ---- Stopping payment --------------------------------------------------------------------------------------------------

// stopQuotePayments (lib/quote-stop.ts): an order is cancelled only where Stripe confirms its payment is.
export { stopQuotePayments };

/** The client cancels an open quote: no more payments, and any pending one is stopped. False if it wasn't open. */
export async function cancelQuote(db: D1Database, id: number, now = new Date()): Promise<boolean> {
  const r = await db.prepare(`UPDATE quotes SET status = 'cancelled', cancelled_at = ? WHERE id = ? AND status = 'open'`).bind(toSql(now), id).run();
  if ((r.meta?.changes ?? 0) === 0) return false;
  await stopQuotePayments(db, id);
  return true;
}

/** Takes one of the quote's MAX_SENDS email sends (only while it is open and not expired). */
export async function claimQuoteSend(db: D1Database, id: number, now = new Date()): Promise<boolean> {
  const r = await db
    .prepare(`UPDATE quotes SET sends = sends + 1, sent_at = ? WHERE id = ? AND status = 'open' AND expires_at > ? AND sends < ?`)
    .bind(toSql(now), id, toSql(now), MAX_SENDS)
    .run();
  return (r.meta?.changes ?? 0) === 1;
}

/** Gives back a send claimQuoteSend took, when the email didn't go. */
export async function releaseQuoteSend(db: D1Database, id: number): Promise<void> {
  await db.prepare(`UPDATE quotes SET sends = sends - 1 WHERE id = ? AND sends > 0`).bind(id).run();
}

// ---- The order's line --------------------------------------------------------------------------------------------------

/** The quote line for each order made from a quote: what it was for and its price. */
export async function quoteLines(db: D1Database, orderIds: number[]): Promise<Map<number, { quoteId: number; description: string; amount: number }>> {
  const out = new Map<number, { quoteId: number; description: string; amount: number }>();
  if (!orderIds.length) return out;
  const r = await db
    .prepare(`SELECT o.id AS order_id, q.id AS quote_id, q.description, q.amount_cents FROM orders o JOIN quotes q ON q.id = o.quote_id WHERE o.id IN (${orderIds.map(() => '?').join(',')})`)
    .bind(...orderIds)
    .all<{ order_id: number; quote_id: number; description: string; amount_cents: number }>()
    .catch(() => ({ results: [] as { order_id: number; quote_id: number; description: string; amount_cents: number }[] }));
  for (const x of r.results ?? []) out.set(x.order_id, { quoteId: x.quote_id, description: x.description, amount: x.amount_cents / 100 });
  return out;
}

/** How an order's quote line reads ("Quote: Repair the blue vase"), one line, at most 120 characters. */
export const quoteLineName = (description: string) => `Quote: ${description.replace(/\s+/g, ' ').trim()}`.slice(0, 120);
