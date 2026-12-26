// The abandoned-cart reminder (customer tools 3, migration 0105). Off until the client switches it on (service_emails
// kind 'cart_reminder'); while it's off, checkout shows no box and nothing is stored.
//
// THE TICK (owner, 2026-12-12: saved as soon as it is ticked, with an email typed, not only after Pay): an UNTICKED box
// "Email me a reminder if I don't finish" at checkout or class booking. From the tick we keep the address typed and either
// the cart's pieces and options (product ids, quantities, finish and size: never personalised wording, never a private
// listing) or the class, date and seats. One row per browser (a random handle it holds): re-ticking or changing the email
// updates it, unticking deletes it. Deleted when the reminder is claimed to send, when the same address pays, by account
// or guest deletion, and by the daily purge 48 hours after it was saved. A cancelled or abandoned payment KEEPS it: that
// is what it is for.
//
// THE EMAIL, about DELAY_HOURS after the last change (an hourly run, lib/crons.ts CART_CRON): one, built to the commercial
// rules whichever way it is classed (the box is unticked by default; the address is whatever was typed, unverified):
// - the site's postal address in the footer, or nothing is sent; an honest subject; no offer; a one-click stop link;
// - never to an address the email list holds as bounced or complained, nor to a mailbox that pressed "Don't send me
//   these" (cart_reminder_optout: a keyed fingerprint of mailboxKey, its own key); one per mailbox a week and under an
//   hourly and a daily site cap, in ONE atomic claim (cart_reminder_sends);
// - not sent if the same address has paid since, if nothing in the cart can still be bought, or (a class) if the date
//   has begun or its seats are gone;
// - it echoes NOTHING the browser sent: names come from the database and choices are checked against the piece again.
// The link back carries the cart itself, signed and with its expiry inside (resumeToken), so it works for RESUME_DAYS
// with no row kept. A class's link opens its page with the date and seats chosen: the normal form books, never the link.
// It goes on the order-email path (the EMAIL binding), and email_log records a fingerprint, never the address.
// FAILS CLOSED without a usable AUTH_SECRET. Runs in the Worker's cron: relative imports only.
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { site } from './site';
import { mailboxKey, normEmail } from './norm-email';
import { isPlainAddress } from './campaign-sender';
import { fingerprint, HARD_REASONS, hmacHex, keyedFingerprint, labelledKey, suppressedReason, suppressionKey } from './email-suppression';
import { signedToken, stopKeys, STOP_TOKEN, tokenFingerprint } from './stop-links';
import { getServiceEmail } from './service-emails';
import { getPiecesForCheckout } from './catalog';
import { getPublicClass } from './classes';
import { hasMailingAddress } from './email/templates/_layout';
import { cartReminderEmail } from './email/templates/cart-reminder';
import { bufferToHex, constantTimeEqual } from './auth/hex';
import { fromSql, toSql } from './zoned-time';
import type { Piece } from './catalog-types';

/** The reminder goes about this long after the box was ticked (or the cart or email last changed). Owner: about 3 hours. */
export const DELAY_HOURS = 3;
/** A saved tick is purged this long after it was saved, whatever happened. */
export const KEEP_HOURS = 48;
/** One reminder per mailbox in this many days. */
export const PER_MAILBOX_DAYS = 7;
/** Site caps on reminders sent: an hour, a day. */
export const HOURLY_CAP = 30;
export const DAILY_CAP = 150;
/** The link back works this long. */
export const RESUME_DAYS = 7;
/** Lines kept from a cart, and the longest link token accepted. */
export const MAX_LINES = 30;
export const MAX_TOKEN = 2000;
/** Ticks kept at once on a site (a full table refuses new ones quietly). */
export const MAX_ROWS = 5000;
/** Reminders claimed per run at most (and never more than the site's caps leave for this hour and day). */
const PER_RUN = 50;
/** New ticks a site keeps in an hour, so ticks from a few addresses can't crowd out real buyers. */
export const NEW_PER_HOUR = 60;

const SEND_LABEL = 'cart-reminder:v1:';
const OPT_LABEL = 'cart-optout:v1:';
const STOP_LABEL = 'cart-stop-link:v1:';
const RESUME_LABEL = 'cart-resume:v1:';
const NOT_PAID = `'pending_payment', 'cancelled', 'refunded'`;

/** One cart line as kept: no personalised wording, no private-listing token. */
export interface CartLine {
  productId: number;
  qty: number;
  finish?: string;
  size?: string;
}

const cleanChoice = (v: unknown) => (typeof v === 'string' ? v.trim().slice(0, 60) : '') || undefined;

/**
 * The lines worth keeping from what the browser sent: whole product ids, quantities 1 to 99, finish and size. A line
 * with personalised wording or a private-listing token is left out (the wording is the buyer's own words; a private
 * link must never go to an address someone else typed). Null when nothing is left.
 */
export function keepLines(raw: unknown): CartLine[] | null {
  if (!Array.isArray(raw)) return null;
  const out: CartLine[] = [];
  for (const r of raw.slice(0, MAX_LINES)) {
    if (!r || typeof r !== 'object') continue;
    const l = r as Record<string, unknown>;
    const productId = Number(l.productId);
    const qty = Number(l.qty);
    if (!Number.isInteger(productId) || productId < 1 || !Number.isInteger(qty) || qty < 1 || qty > 99) continue;
    const choice = (l.choice && typeof l.choice === 'object' ? l.choice : l) as Record<string, unknown>;
    if ((typeof choice.text === 'string' && choice.text.trim()) || (typeof choice.token === 'string' && choice.token)) continue;
    out.push({ productId, qty, finish: cleanChoice(choice.finish), size: cleanChoice(choice.size) });
  }
  return out.length ? out : null;
}

/** Whether the switch is on. Read first by every path; nothing is stored or sent while it is off. */
export async function remindersOn(db: D1Database): Promise<boolean> {
  return (await getServiceEmail(db, 'cart_reminder', site().name).catch(() => null))?.enabled === true;
}

/**
 * Whether this Worker runs the hourly reminder trigger (CART_CRON): its CART_REMINDERS_CRON var is "1", set only where
 * the trigger is (wrangler.toml). Elsewhere the switch can't be turned on and no tick is kept, so none waits for a run
 * that never comes.
 */
export function cartRemindersHere(): boolean {
  let cf: { CART_REMINDERS_CRON?: unknown } = {};
  try {
    cf = getCloudflareContext().env as typeof cf;
  } catch {}
  return (cf?.CART_REMINDERS_CRON ?? process.env.CART_REMINDERS_CRON) === '1';
}

/** Whether checkout and class booking offer the box: this Worker runs the reminders and the switch is on. */
export async function remindersOffered(db: D1Database): Promise<boolean> {
  return cartRemindersHere() && (await remindersOn(db));
}

const newHandle = () => bufferToHex(crypto.getRandomValues(new Uint8Array(32)));
const hashHandle = async (h: string) => bufferToHex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`cart-handle:${h}`)));
export const isHandle = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
const due = (now: Date) => toSql(new Date(now.getTime() + DELAY_HOURS * 3_600_000));

export type TickSaved = { handle: string | null; stale?: true };

/**
 * The checkout's tick, saved or updated (one row per browser handle). `handle` null when nothing was kept: switched off,
 * not a plain address, nothing worth keeping, or the table full. A handle whose row is gone (paid, sent, purged,
 * unticked) is `stale`: nothing is made from it, since only a fresh tick (no handle) can make a row. The route answers
 * 200 either way.
 */
export async function saveCartTick(db: D1Database, input: { handle?: unknown; email: unknown; items: unknown }, now = new Date()): Promise<TickSaved> {
  if (!(await remindersOffered(db))) return { handle: null };
  const email = normEmail(String(input.email ?? ''));
  if (!isPlainAddress(email)) return { handle: null };
  const lines = keepLines(input.items);
  if (!lines) return { handle: null };
  if (isHandle(input.handle)) {
    const updated = await db
      .prepare(`UPDATE checkout_reminders SET email = ?, lines = ?, due_at = ? WHERE handle_hash = ? AND kind = 'cart'`)
      .bind(email, JSON.stringify(lines), due(now), await hashHandle(input.handle))
      .run();
    return (updated.meta?.changes ?? 0) > 0 ? { handle: input.handle } : { handle: null, stale: true };
  }
  const handle = newHandle();
  const hash = await hashHandle(handle);
  const made = await db
    .prepare(
      `INSERT INTO checkout_reminders (kind, handle_hash, email, lines, created_at, due_at) SELECT 'cart', ?, ?, ?, ?, ?
        WHERE (SELECT COUNT(*) FROM checkout_reminders) < ? AND (SELECT COUNT(*) FROM checkout_reminders WHERE created_at > ?) < ?
        ON CONFLICT(handle_hash) DO NOTHING`
    )
    .bind(hash, email, JSON.stringify(lines), toSql(now), due(now), MAX_ROWS, toSql(new Date(now.getTime() - 3_600_000)), NEW_PER_HOUR)
    .run();
  return (made.meta?.changes ?? 0) > 0 ? { handle } : { handle: null };
}

/** Whether a browser's handle still has its saved reminder (the box after a reload). */
export async function cartTickHeld(db: D1Database, handle: unknown): Promise<boolean> {
  if (!isHandle(handle)) return false;
  return !!(await db.prepare(`SELECT 1 AS x FROM checkout_reminders WHERE handle_hash = ? AND kind = 'cart'`).bind(await hashHandle(handle)).first());
}

/** The box unticked: the row goes. */
export async function clearCartTick(db: D1Database, handle: unknown): Promise<void> {
  if (!isHandle(handle)) return;
  await db.prepare(`DELETE FROM checkout_reminders WHERE handle_hash = ?`).bind(await hashHandle(handle)).run();
}

/** A class booking's tick, saved with its pending booking (paying online). Nothing while switched off. */
export async function saveClassTick(db: D1Database, b: { bookingId: number; classId: number; dateId: number | null; seats: number; email: string }, now = new Date()): Promise<boolean> {
  if (!(await remindersOffered(db))) return false;
  const email = normEmail(b.email);
  if (!isPlainAddress(email)) return false;
  const r = await db
    .prepare(
      `INSERT OR IGNORE INTO checkout_reminders (kind, email, booking_id, class_id, date_id, seats, created_at, due_at) SELECT 'class', ?, ?, ?, ?, ?, ?, ?
        WHERE (SELECT COUNT(*) FROM checkout_reminders) < ? AND (SELECT COUNT(*) FROM checkout_reminders WHERE created_at > ?) < ?`
    )
    .bind(email, b.bookingId, b.classId, b.dateId, b.seats, toSql(now), due(now), MAX_ROWS, toSql(new Date(now.getTime() - 3_600_000)), NEW_PER_HOUR)
    .run();
  return (r.meta?.changes ?? 0) > 0;
}

/** The same address paid (an order or a booking): its ticks saved before now go. Never throws. */
export async function forgetPaidTicks(db: D1Database, email: string, now = new Date()): Promise<void> {
  await db
    .prepare(`DELETE FROM checkout_reminders WHERE email = ? AND created_at <= ?`)
    .bind(normEmail(email), toSql(now))
    .run()
    .catch(() => {});
}

// ---- The link back: the cart itself, signed, its expiry inside -------------------------------------------------------

const b64url = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64url = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)));

/** This site's key for resume links (its own label: a link can't be carried to another site or used as anything else). */
const resumeKey = (secret?: string, siteKey?: string) => labelledKey(RESUME_LABEL, secret, siteKey);

/** The signed link token for `lines`, good until `expires`. */
export async function resumeToken(key: string, lines: CartLine[], expires: Date): Promise<string> {
  const payload = b64url(JSON.stringify({ v: 1, e: Math.floor(expires.getTime() / 1000), l: lines.slice(0, MAX_LINES).map((l) => [l.productId, l.qty, l.finish ?? '', l.size ?? '']) }));
  return `${payload}.${(await hmacHex(key, payload)).slice(0, 32)}`;
}

/** The lines a resume token carries, or null: not signed by this site for this, edited, expired, or too long. */
export async function readResumeToken(token: unknown, now = new Date(), secret?: string): Promise<CartLine[] | null> {
  if (typeof token !== 'string' || token.length > MAX_TOKEN || !/^[A-Za-z0-9_-]+\.[0-9a-f]{32}$/.test(token)) return null;
  const key = await resumeKey(secret);
  if (!key) return null;
  const [payload, mac] = token.split('.');
  if (!constantTimeEqual((await hmacHex(key, payload)).slice(0, 32), mac)) return null;
  try {
    const p = JSON.parse(unb64url(payload)) as { v?: unknown; e?: unknown; l?: unknown };
    if (p.v !== 1 || typeof p.e !== 'number' || p.e * 1000 < now.getTime() || !Array.isArray(p.l) || p.l.length > MAX_LINES) return null;
    return keepLines(p.l.map((x) => (Array.isArray(x) ? { productId: x[0], qty: x[1], finish: x[2], size: x[3] } : null)));
  } catch {
    return null;
  }
}

// ---- Checking a kept cart against the shop now ------------------------------------------------------------------------

export interface ReminderLine {
  productId: number;
  name: string;
  qty: number;
  /** The options as the shop names them now ("Evergreen, Large"). */
  label: string;
  finish?: string;
  size?: string;
}

/**
 * The finish and size still exist on the piece, and it needs no wording (personalised pieces are never kept), as
 * checkout's priceLine (lib/checkout/pricing.ts) checks them: the label it would print, or null.
 */
export function optionsLabel(piece: Piece, l: CartLine): string | null {
  const parts: string[] = [];
  if (piece.finishes.length > 0) {
    const f = piece.finishes.find((x) => x.name === l.finish);
    if (!f) return null;
    parts.push(f.name);
  }
  if (piece.sizes.length > 0) {
    const s = piece.sizes.find((x) => x.label === l.size);
    if (!s) return null;
    parts.push(s.note ? `${s.label} (${s.note})` : s.label);
  }
  if (piece.personalization?.required) return null;
  return parts.join(', ');
}

/** The kept lines that can still be bought now: shown, on the current menu, not private, the options valid, in stock. */
export async function buyableLines(db: D1Database, lines: CartLine[]): Promise<ReminderLine[]> {
  const pieces = await getPiecesForCheckout(db, lines.map((l) => l.productId));
  const out: ReminderLine[] = [];
  for (const l of lines) {
    const found = pieces.get(l.productId);
    if (!found || found.privateToken || !found.onCurrentMenu) continue;
    const s = found.piece.stock;
    const have = s.kind === 'limited' ? s.remaining : s.kind === 'in-stock' ? s.qty : Infinity;
    if (have < 1) continue;
    const label = optionsLabel(found.piece, l);
    if (label === null) continue;
    out.push({ productId: l.productId, name: found.piece.name, qty: Math.min(l.qty, have), label, finish: l.finish, size: l.size });
  }
  return out;
}

// ---- "Don't send me these" ----------------------------------------------------------------------------------------------

const optKeys = (secret?: string, siteKey?: string) => stopKeys(OPT_LABEL, STOP_LABEL, secret, siteKey);

/** Whether a stop token is this site's ('nokey' when it can't be checked). */
export async function checkCartStop(token: string, secret?: string): Promise<'ok' | 'unknown' | 'nokey'> {
  if (!STOP_TOKEN.test(token)) return 'unknown';
  const keys = await optKeys(secret);
  if (!keys) return 'nokey';
  return (await tokenFingerprint(keys, token)) ? 'ok' : 'unknown';
}

/** Stores the opt-out a stop link carries: that mailbox never gets a cart reminder again. */
export async function stopCartReminders(db: D1Database, token: string, secret?: string): Promise<'done' | 'unknown' | 'nokey'> {
  if (!STOP_TOKEN.test(token)) return 'unknown';
  const keys = await optKeys(secret);
  if (!keys) return 'nokey';
  const fp = await tokenFingerprint(keys, token);
  if (!fp) return 'unknown';
  await db.prepare(`INSERT OR IGNORE INTO cart_reminder_optout (email_hash, at) VALUES (?, datetime('now'))`).bind(fp).run();
  return 'done';
}

// ---- The hourly run --------------------------------------------------------------------------------------------------

interface Binding {
  send(message: { from: { email: string; name?: string }; to: string; subject: string; text: string; html: string }): Promise<unknown>;
}
export interface CartReminderEnv {
  EMAIL?: Binding;
  NEXT_PUBLIC_SITE_URL?: string;
  AUTH_SECRET?: string;
}
export type CartRunResult = { sent: number; failed: number; skipped: number; reason?: string };

type TickRow = { id: number; kind: 'cart' | 'class'; email: string; lines: string | null; booking_id: number | null; class_id: number | null; date_id: number | null; seats: number | null; created_at: string };

/**
 * Sends the reminders that are due. The switch is read FIRST: switched off, that one read is all a run does. Each due
 * row is claimed by deleting it (DELETE ... RETURNING), so a reminder goes at most once, then checked.
 */
export async function sendCartReminders(db: D1Database, env: CartReminderEnv, now = new Date()): Promise<CartRunResult> {
  const none = (reason: string): CartRunResult => ({ sent: 0, failed: 0, skipped: 0, reason });
  if (!(await remindersOn(db))) return none('off');
  const ago = (h: number) => toSql(new Date(now.getTime() - h * 3_600_000));
  // Every hour, not only at the daily cleanup, and before any check that stops the sending: a tick is never kept more
  // than KEEP_HOURS (plus up to an hour), even while nothing can be sent.
  await db.prepare(`DELETE FROM checkout_reminders WHERE created_at < ?`).bind(ago(KEEP_HOURS)).run();
  if (!env.EMAIL) return none('EMAIL binding missing');
  const base = (env.NEXT_PUBLIC_SITE_URL ?? '').replace(/\/+$/, '');
  if (!/^https:\/\//.test(base)) return none('NEXT_PUBLIC_SITE_URL not set');
  // The commercial rules: a postal address in the footer, or nothing is sent (the admin card says so).
  if (!hasMailingAddress()) return none('no postal address');
  const secret = String(env.AUTH_SECRET ?? '');
  const [sendKey, keys, listKey, rKey] = await Promise.all([labelledKey(SEND_LABEL, secret, site().key), optKeys(secret, site().key), suppressionKey(secret, site().key), resumeKey(secret, site().key)]);
  if (!sendKey || !keys || !listKey || !rKey) return none('AUTH_SECRET missing');

  const nowSql = toSql(now);
  // Claim only what the site's caps leave for this hour and day: the rest stay for the next run (until KEEP_HOURS).
  const used = await db
    .prepare(`SELECT (SELECT COUNT(*) FROM cart_reminder_sends WHERE at > ?) AS hour, (SELECT COUNT(*) FROM cart_reminder_sends WHERE at > ?) AS day`)
    .bind(ago(1), ago(24))
    .first<{ hour: number; day: number }>();
  const room = Math.max(0, Math.min(PER_RUN, HOURLY_CAP - (used?.hour ?? 0), DAILY_CAP - (used?.day ?? 0)));
  if (!room) return { sent: 0, failed: 0, skipped: 0, reason: 'caps reached' };
  const rows =
    (
      await db
        .prepare(`DELETE FROM checkout_reminders WHERE id IN (SELECT id FROM checkout_reminders WHERE due_at <= ? ORDER BY due_at, id LIMIT ?) RETURNING *`)
        .bind(nowSql, room)
        .all<TickRow>()
    ).results ?? [];
  const out = { sent: 0, failed: 0, skipped: 0 };
  for (const r of rows) {
    const to = normEmail(r.email);
    if (!isPlainAddress(to)) {
      out.skipped++;
      continue;
    }
    // Blocked addresses first: they use up none of the caps.
    const hard = await suppressedReason(db, await fingerprint(to, listKey));
    const box = mailboxKey(to);
    const optedOut = await db.prepare('SELECT 1 AS x FROM cart_reminder_optout WHERE email_hash = ?').bind(await keyedFingerprint(keys.opt, box)).first();
    if ((hard && HARD_REASONS.includes(hard)) || optedOut) {
      out.skipped++;
      continue;
    }
    const content = await reminderContent(db, r, to, now, base, rKey);
    if (!content) {
      out.skipped++;
      continue;
    }
    // One per mailbox a week, and the site's caps, in one statement.
    const hash = await keyedFingerprint(sendKey, box);
    const claim = await db
      .prepare(
        `INSERT INTO cart_reminder_sends (email_hash, at) SELECT ?, ?
          WHERE NOT EXISTS (SELECT 1 FROM cart_reminder_sends WHERE email_hash = ? AND at > ?)
            AND (SELECT COUNT(*) FROM cart_reminder_sends WHERE at > ?) < ?
            AND (SELECT COUNT(*) FROM cart_reminder_sends WHERE at > ?) < ?`
      )
      .bind(hash, nowSql, hash, ago(PER_MAILBOX_DAYS * 24), ago(1), HOURLY_CAP, ago(24), DAILY_CAP)
      .run();
    if ((claim.meta?.changes ?? 0) !== 1) {
      out.skipped++;
      continue;
    }
    const stopUrl = `${base}/cart/stop/${await signedToken(keys, box)}`;
    const mail = cartReminderEmail({ ...content, stopUrl });
    let error: string | null = null;
    try {
      await env.EMAIL.send({ from: { ...site().emailFrom }, to, subject: mail.subject, text: mail.text, html: mail.html });
      out.sent++;
    } catch (err) {
      out.failed++;
      error = err instanceof Error ? `${err.name}: ${err.message}`.slice(0, 500) : String(err);
    }
    await db
      .prepare('INSERT INTO email_log (kind, to_email, order_id, success, error) VALUES (?, ?, NULL, ?, ?)')
      .bind('cart_reminder', `fp:${hash}`, error ? 0 : 1, error)
      .run()
      .catch(() => {});
  }
  return { ...out };
}

/** What the reminder says and links to, or null when it shouldn't go (paid since, nothing left, the class is gone). */
async function reminderContent(
  db: D1Database,
  r: TickRow,
  to: string,
  now: Date,
  base: string,
  rKey: string
): Promise<{ kind: 'cart'; lines: ReminderLine[]; url: string } | { kind: 'class'; className: string; url: string } | null> {
  if (r.kind === 'cart') {
    // The same address has paid for an order since the tick.
    const paid = await db
      .prepare(`SELECT 1 AS x FROM orders o JOIN customers c ON c.id = o.customer_id WHERE lower(trim(c.email)) = ? AND o.status NOT IN (${NOT_PAID}) AND o.created_at >= ?`)
      .bind(to, r.created_at)
      .first();
    if (paid) return null;
    let kept: CartLine[] | null = null;
    try {
      kept = keepLines(JSON.parse(r.lines ?? '[]'));
    } catch {
      kept = null;
    }
    const lines = kept ? await buyableLines(db, kept) : [];
    if (!lines.length) return null;
    const token = await resumeToken(rKey, lines, new Date(now.getTime() + RESUME_DAYS * 86_400_000));
    return { kind: 'cart', lines, url: `${base}/cart/resume/${token}` };
  }
  // A class: its pending booking was paid, or the same address has booked it since.
  const booked = await db
    .prepare(`SELECT 1 AS x FROM bookings WHERE (id = ? AND status = 'booked') OR (lower(trim(email)) = ? AND class_id = ? AND status = 'booked' AND created_at >= ?)`)
    .bind(r.booking_id, to, r.class_id, r.created_at)
    .first();
  if (booked) return null;
  const cls = await db.prepare('SELECT slug FROM classes WHERE id = ?').bind(r.class_id).first<{ slug: string }>();
  const view = cls ? await getPublicClass(db, cls.slug, now) : null;
  if (!view || !view.open) return null;
  const seats = r.seats ?? 1;
  if (r.date_id) {
    const d = view.dates.find((x) => x.id === r.date_id);
    // The date has begun or been cancelled (no longer offered), or its seats are gone.
    if (!d || d.left < seats || fromSql(d.startsAt).getTime() <= now.getTime()) return null;
  } else if (view.courseLeft < seats) return null;
  const q = new URLSearchParams({ ...(r.date_id ? { date: String(r.date_id) } : {}), seats: String(seats) });
  return { kind: 'class', className: view.name, url: `${base}/classes/${encodeURIComponent(view.slug)}?${q}#book` };
}
