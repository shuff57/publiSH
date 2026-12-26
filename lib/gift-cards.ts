import { connectConfig } from './stripe-connect';
// Gift cards (customer tools 6, migration 0113): sold on /gift-cards, emailed now or on a chosen date, spent at checkout.
// Built in three PRs. This one (A) buys, issues and delivers; redeeming at checkout (B) comes next, so until it lands the
// cards can't be sold anywhere (GIFT_CARDS_SELLABLE).
//
// THE LAW (owner-approved plan, 2026-12-12):
// - 12 CFR 1005.20 (Regulation E, the CARD Act's gift card rule; https://www.law.cornell.edu/cfr/text/12/1005.20): a
//   store gift card's funds can't expire within 5 years of the last load, fees are tightly limited, and the expiry and
//   fee terms must be on the card itself (here: the gift card email).
// - California Civil Code 1749.5 (https://codes.findlaw.com/ca/civil-code/civ-sect-1749-5/; 1749.45 counts electronic
//   gift cards): no expiration date and no service or dormancy fee; since April 1, 2026 (SB 22) a balance under $15 is
//   paid out in cash on request. So: no expiry, no fees, and every holder is told about the cash-out (owner decision).
// - CCP 1520.5: a no-expiry gift certificate isn't unclaimed property in California.
// - Sales tax: selling a gift card isn't taxable; what it buys is (CDTFA-758; BTLG annotation 280.0350).
//
// THE CODE: 20 characters of Crockford base32 (100 bits), shown as 4 groups of 5. Only a hash is stored (SHA-256 of
// "gift-card:v1:" + site + ":" + the normalised code), not keyed by AUTH_SECRET, so a secret rotation never strands a card.
// Until first delivery the code is also kept encrypted (AES-GCM, key from AUTH_SECRET, the purchase bound in), so a
// scheduled or retried send can still go; it is dropped once sent. A rotation only costs those unsent ones, which the
// free replacement covers.
//
// Relative imports only: the daily job (custom-worker.js) sends scheduled cards.
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { hmacHex, labelledKey } from './email-suppression';
import { bufferToHex, constantTimeEqual } from './auth/hex';
import { mailboxKey, normEmail } from './norm-email';
import { site, siteTimeZone } from './site';
import { stableSiteKey } from './sites';
import { toSql } from './zoned-time';
import { giftCardEmail, giftLoadReceiptEmail, giftReceiptEmail, type GiftMail } from './email/templates/gift-card';

import { GIFT_CARDS_SELLABLE } from './gift-card-flag';
import { missingMeansGone } from './stripe';
import { FEE_PRIOR_SQL } from './shop-fee';

export { GIFT_CARDS_SELLABLE };

export const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const CODE_LENGTH = 20;
const MANAGE_LABEL = 'gift-manage:v1:';
const SEAL_LABEL = 'gift-seal:v1:';
const CODE_PREFIX = 'gift-card:v1:';
/** California's cash-out line (Civil Code 1749.5(b)(2), since April 1, 2026): a balance under this, paid out on request. */
export const CASH_OUT_UNDER_CENTS = 1500;
export const NOTE_MAX = 300;
export const NAME_MAX = 60;
/** "Send on a date": at most this far ahead. */
export const SEND_AHEAD_DAYS = 365;
/** Per buyer (by email): at most this many gift card purchases a day (a stolen card's favourite cash-out). */
export const BUYER_DAILY_MAX = 5;
/** The site's amounts: limits for what the client may set. */
export const MIN_AMOUNT_CENTS = 500;
export const MAX_AMOUNT_CENTS = 100_000;
export const MAX_FIXED = 6;
/** A purchase never paid is stopped by the daily job after this long. */
export const PENDING_HOURS = 24;
/** A send that started this long ago without finishing may be tried again. */
const SENDING_STALE_MINUTES = 10;

// ---- Where it runs ------------------------------------------------------------------------------------------------------

/**
 * Whether this Worker runs the daily job (its GIFT_CARDS_DAILY var is "1", set only beside a daily trigger in
 * wrangler.toml). Selling needs it: the job sends cards due on a date, stops purchases left unpaid and issues a card a
 * paid purchase is missing. Spending never does: holds settle where a card is used (lib/gift-hold-sweep.ts).
 */
export function giftCardsScheduled(): boolean {
  let cf: { GIFT_CARDS_DAILY?: unknown } = {};
  try {
    cf = getCloudflareContext().env as typeof cf;
  } catch {}
  return (cf?.GIFT_CARDS_DAILY ?? process.env.GIFT_CARDS_DAILY) === '1';
}

// ---- Settings ------------------------------------------------------------------------------------------------------------

export interface GiftSettings {
  enabled: boolean;
  /** Fixed amounts in cents, ascending. */
  amounts: number[];
  /** "Other amount" range in cents, or null when off. */
  other: { min: number; max: number } | null;
  dailyCapCents: number;
}

export const DEFAULT_SETTINGS: GiftSettings = { enabled: false, amounts: [2500, 5000, 10000], other: null, dailyCapCents: 100_000 };

const parseAmounts = (raw: unknown): number[] => {
  try {
    const a = JSON.parse(String(raw)) as unknown;
    return Array.isArray(a) ? a.filter((n): n is number => Number.isInteger(n) && n >= MIN_AMOUNT_CENTS && n <= MAX_AMOUNT_CENTS).sort((x, y) => x - y) : [];
  } catch {
    return [];
  }
};

/** The site's gift card settings. A database without 0113 reads as off. */
export async function getGiftSettings(db: D1Database): Promise<GiftSettings> {
  const r = await db
    .prepare('SELECT enabled, amounts, other_min_cents, other_max_cents, daily_cap_cents FROM gift_card_settings WHERE id = 1')
    .first<{ enabled: number; amounts: string; other_min_cents: number | null; other_max_cents: number | null; daily_cap_cents: number }>()
    .catch(() => null);
  if (!r) return { ...DEFAULT_SETTINGS };
  const other = r.other_min_cents != null && r.other_max_cents != null && r.other_min_cents <= r.other_max_cents ? { min: r.other_min_cents, max: r.other_max_cents } : null;
  return { enabled: r.enabled === 1, amounts: parseAmounts(r.amounts), other, dailyCapCents: r.daily_cap_cents };
}

/** Checks what the admin sent (cents). */
export function checkSettings(raw: unknown): { ok: true; value: GiftSettings } | { ok: false; error: string } {
  const b = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  if (typeof b.enabled !== 'boolean') return { ok: false, error: 'Say whether gift cards are on.' };
  if (!Array.isArray(b.amounts) || b.amounts.length > MAX_FIXED) return { ok: false, error: `Give up to ${MAX_FIXED} amounts.` };
  const amounts = [...new Set(b.amounts as unknown[])];
  if (!amounts.every((n) => Number.isInteger(n) && (n as number) >= MIN_AMOUNT_CENTS && (n as number) <= MAX_AMOUNT_CENTS))
    return { ok: false, error: 'Each amount is between $5 and $1,000, in whole cents.' };
  let other: GiftSettings['other'] = null;
  if (b.other != null) {
    const o = b.other as { min?: unknown; max?: unknown };
    if (!Number.isInteger(o.min) || !Number.isInteger(o.max) || (o.min as number) < MIN_AMOUNT_CENTS || (o.max as number) > MAX_AMOUNT_CENTS || (o.min as number) > (o.max as number))
      return { ok: false, error: '“Other amount” needs a lowest and highest amount, between $5 and $1,000.' };
    other = { min: o.min as number, max: o.max as number };
  }
  if (b.enabled && !amounts.length && !other) return { ok: false, error: 'Give at least one amount, or allow “other amount”.' };
  if (!Number.isInteger(b.dailyCapCents) || (b.dailyCapCents as number) < 0 || (b.dailyCapCents as number) > 1_000_000)
    return { ok: false, error: 'The daily limit is between $0 and $10,000.' };
  return { ok: true, value: { enabled: b.enabled, amounts: (amounts as number[]).sort((x, y) => x - y), other, dailyCapCents: b.dailyCapCents as number } };
}

export async function saveGiftSettings(db: D1Database, s: GiftSettings): Promise<void> {
  await db
    .prepare(
      `INSERT INTO gift_card_settings (id, enabled, amounts, other_min_cents, other_max_cents, daily_cap_cents, updated_at) VALUES (1, ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(id) DO UPDATE SET enabled = excluded.enabled, amounts = excluded.amounts, other_min_cents = excluded.other_min_cents,
         other_max_cents = excluded.other_max_cents, daily_cap_cents = excluded.daily_cap_cents, updated_at = excluded.updated_at`
    )
    .bind(s.enabled ? 1 : 0, JSON.stringify(s.amounts), s.other?.min ?? null, s.other?.max ?? null, s.dailyCapCents)
    .run();
}

/**
 * Whether the site sells gift cards now: they can be sold at all, it has a shop and the daily job (giftCardsScheduled),
 * and the client switched them on.
 */
export async function giftCardsOffered(db: D1Database): Promise<boolean> {
  if (!GIFT_CARDS_SELLABLE || site().noShop || site().showcase || !giftCardsScheduled()) return false;
  return (await getGiftSettings(db)).enabled;
}

// ---- The code -----------------------------------------------------------------------------------------------------------

/** A new random code, 20 characters (100 bits). 32 divides 256, so each byte's low 5 bits are uniform. */
export function newCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(CODE_LENGTH));
  return Array.from(bytes, (b) => CODE_ALPHABET[b & 31]).join('');
}

/** How a code is shown and printed: 4 groups of 5. */
export const formatCode = (code: string) => code.match(/.{1,5}/g)!.join('-');

/** A typed code, normalised (any case, spaces and dashes, O read as 0, I and L as 1), or null if it can't be one. */
export function normalizeCode(input: unknown): string | null {
  if (typeof input !== 'string' || input.length > 64) return null;
  const c = input.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  return new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`).test(c) ? c : null;
}

/** The stored hash of a normalised code: SHA-256 of a site-labelled string (not keyed, so it survives secret rotation). */
export async function codeHash(code: string, siteKey = site().key): Promise<string> {
  return bufferToHex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${CODE_PREFIX}${stableSiteKey(siteKey)}:${code}`)));
}

// ---- The code kept until delivery ----------------------------------------------------------------------------------------

const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

async function sealKey(secret?: string, siteKey?: string): Promise<CryptoKey | null> {
  const hex = await labelledKey(SEAL_LABEL, secret, siteKey);
  if (!hex) return null;
  const raw = Uint8Array.from(hex.match(/../g)!.map((h) => parseInt(h, 16)));
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
/** What a sealed code is bound to: its purchase's id, or for a card with no purchase (a replacement, a promo) "c" + its id. */
export type SealBind = number | `c${number}`;
const sealAad = (bind: SealBind, siteKey: string) => new TextEncoder().encode(`${SEAL_LABEL}${stableSiteKey(siteKey)}:${bind}`);

/** The code, encrypted for one purchase on this site. Null without a usable AUTH_SECRET. */
export async function sealCode(code: string, purchaseId: SealBind, secret?: string, siteKey = site().key): Promise<string | null> {
  const key = await sealKey(secret, siteKey);
  if (!key) return null;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: sealAad(purchaseId, siteKey) }, key, new TextEncoder().encode(code)));
  return `${b64(iv)}.${b64(ct)}`;
}

/** The code back, or null: no key, another site's or purchase's box, edited, or sealed under a secret since rotated. */
export async function unsealCode(sealed: string | null, purchaseId: SealBind, secret?: string, siteKey = site().key): Promise<string | null> {
  if (!sealed) return null;
  const key = await sealKey(secret, siteKey);
  const [iv, ct] = sealed.split('.');
  if (!key || !iv || !ct) return null;
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv), additionalData: sealAad(purchaseId, siteKey) }, key, unb64(ct));
    return normalizeCode(new TextDecoder().decode(plain));
  } catch {
    return null;
  }
}

// ---- What the buyer writes -----------------------------------------------------------------------------------------------

/**
 * Links in any dress: a scheme or www, a tag, a name and an ending joined by a dot (any ending of two letters or more,
 * with a full-width or ideographic dot too), or a dot spelled out or bracketed before a common ending ("shop dot com",
 * "shop[.]com"). A sentence's full stop is followed by a space, so it passes.
 */
const LINKY =
  /(https?:|www[.\uFF0E\u3002]|<[a-z!/]|[a-z0-9-][.\uFF0E\u3002](?:[a-z]{2,}|xn--)|[a-z0-9-]\s*(?:\[\.\]|\(\.\)|\[dot\]|\(dot\)|\s+dot\s+)\s*(?:com|net|org|io|co|me|us|xyz|info|biz|ly|app|link|shop|store|site|online)\b)/i;
/** Two words joined by a dot read as a link ("Mr.Smith"), so the answer says how to write it otherwise. */
const NO_LINKS = (what: string) => `Leave links out of ${what}. If it isn’t a link, put a space after each full stop.`;
/** A name: one line, no control or format characters, no links. */
const cleanLine = (v: unknown, max: number) =>
  typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f\p{Cf}]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '';
/** The note: plain text, paragraphs kept, no control or format characters. */
const cleanNote = (v: unknown) =>
  typeof v === 'string'
    ? v
        .replace(/\r\n?/g, '\n')
        .replace(/[\u0000-\u0009\u000b-\u001f\u007f\p{Cf}]+/gu, ' ')
        .split('\n')
        .map((l) => l.replace(/ +/g, ' ').trim())
        .join('\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
    : '';
const plainEmail = (e: string) => /^[^\s@,;<>"()]+@[^\s@,;<>"()]+\.[^\s@,;<>"()]{2,}$/.test(e) && e.length <= 254;

/** The site's today (YYYY-MM-DD in its own time zone): a card "for" a day goes out that day there, not the UTC day. */
export const siteToday = (now = new Date(), tz = siteTimeZone()) => now.toLocaleDateString('en-CA', { timeZone: tz });
const addDays = (ymd: string, n: number) => {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

export interface PurchaseInput {
  amountCents: number;
  buyerName: string;
  buyerEmail: string;
  delivery: 'recipient' | 'self';
  recipientName: string | null;
  recipientEmail: string | null;
  note: string | null;
  /** Site-local date, or null for now. */
  sendOn: string | null;
}

/** Checks a purchase against the site's amounts and the rules for what the buyer writes. */
export function checkPurchase(raw: unknown, s: GiftSettings, opts: { scheduled: boolean; now?: Date; tz?: string }): { ok: true; value: PurchaseInput } | { ok: false; error: string } {
  const b = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const amount = b.amountCents;
  if (!Number.isInteger(amount)) return { ok: false, error: 'Choose an amount.' };
  const a = amount as number;
  const fixed = s.amounts.includes(a);
  const inRange = !!s.other && a >= s.other.min && a <= s.other.max;
  if (!fixed && !inRange) return { ok: false, error: s.other ? `Choose an amount, or one from $${s.other.min / 100} to $${s.other.max / 100}.` : 'Choose one of the amounts shown.' };
  const buyerName = cleanLine(b.buyerName, NAME_MAX);
  const buyerEmail = normEmail(String(b.buyerEmail ?? ''));
  if (!buyerName) return { ok: false, error: 'Add your name.' };
  if (LINKY.test(buyerName)) return { ok: false, error: NO_LINKS('your name') };
  if (!plainEmail(buyerEmail)) return { ok: false, error: 'Add your email.' };
  const delivery = b.delivery === 'recipient' ? 'recipient' : b.delivery === 'self' ? 'self' : null;
  if (!delivery) return { ok: false, error: 'Choose who it goes to.' };
  let recipientName: string | null = null;
  let recipientEmail: string | null = null;
  let note: string | null = null;
  let sendOn: string | null = null;
  if (delivery === 'recipient') {
    recipientName = cleanLine(b.recipientName, NAME_MAX);
    recipientEmail = normEmail(String(b.recipientEmail ?? ''));
    if (!recipientName) return { ok: false, error: 'Add their name.' };
    if (LINKY.test(recipientName)) return { ok: false, error: NO_LINKS('their name') };
    if (!plainEmail(recipientEmail)) return { ok: false, error: 'Add their email.' };
    const n = cleanNote(b.note);
    if (n.length > NOTE_MAX) return { ok: false, error: `Keep the note to ${NOTE_MAX} characters.` };
    if (LINKY.test(n)) return { ok: false, error: NO_LINKS('the note') };
    note = n || null;
    if (b.sendOn != null && b.sendOn !== '') {
      if (!opts.scheduled) return { ok: false, error: 'This shop can only send it now.' };
      if (typeof b.sendOn !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(b.sendOn) || Number.isNaN(Date.parse(`${b.sendOn}T12:00:00Z`)))
        return { ok: false, error: 'Choose a date to send it.' };
      const today = siteToday(opts.now, opts.tz);
      if (b.sendOn < today || b.sendOn > addDays(today, SEND_AHEAD_DAYS)) return { ok: false, error: 'Choose a date from today to a year ahead.' };
      sendOn = b.sendOn === today ? null : b.sendOn;
    }
  }
  return { ok: true, value: { amountCents: a, buyerName, buyerEmail, delivery, recipientName, recipientEmail, note, sendOn } };
}

/**
 * Starts a purchase, within the site's daily sales cap and the buyer's daily count, in one statement so concurrent buys
 * can't both slip under. What counts: purchases PAID in the last 24 hours (by when they were paid), and every one still
 * waiting for payment, for as long as it waits: it can be paid until it is stopped (the daily job stops it after
 * PENDING_HOURS, a new form from the same page replaces it), so counting it only for a while would let unpaid forms pile
 * up past the cap and then all be paid. The buyer is counted by mailbox (lib/norm-email.ts mailboxKey: dots and +tags
 * fold into one inbox). Returns its id and view token, or null when a limit was reached.
 */
export async function startPurchase(
  db: D1Database,
  p: PurchaseInput,
  now = new Date(),
  load?: { cardId: number },
  /** publiSH's share (lib/shop-fee.ts): the month this sale counts in, when the site takes it; its prior total is read here. */
  fee?: { month: string }
): Promise<{ id: number; viewToken: string; feePriorCents: number | null } | null> {
  const viewToken = bufferToHex(crypto.getRandomValues(new Uint8Array(32)));
  const day = toSql(new Date(now.getTime() - 86_400_000));
  const box = mailboxKey(p.buyerEmail);
  const counts = `((status = 'paid' AND paid_at > ?) OR status = 'pending_payment')`;
  // A top-up ("load") counts against the same limits as buying: it is the same money in.
  const row = await db
    .prepare(
      `INSERT INTO gift_card_purchases (kind, status, amount_cents, buyer_name, buyer_email, mailbox_key, delivery, recipient_name, recipient_email, note, send_on, view_token, created_at, card_id,
         fee_month, fee_basis_cents, fee_charge_cents, fee_prior_cents, connect_checkout)
       SELECT ?, 'pending_payment', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
              ?, ?, ?, CASE WHEN ? IS NULL THEN NULL ELSE ${FEE_PRIOR_SQL} END, ?
       WHERE (SELECT COALESCE(SUM(amount_cents), 0) FROM gift_card_purchases WHERE ${counts}) + ?
             <= (SELECT daily_cap_cents FROM gift_card_settings WHERE id = 1)
         AND (SELECT COUNT(*) FROM gift_card_purchases WHERE mailbox_key = ? AND ${counts}) < ?
       RETURNING id, fee_prior_cents`
    )
    .bind(
      load ? 'load' : 'buy', p.amountCents, p.buyerName, p.buyerEmail, box, p.delivery, p.recipientName, p.recipientEmail, p.note, p.sendOn, viewToken, toSql(now), load?.cardId ?? null,
      fee?.month ?? null, fee ? p.amountCents : null, fee ? p.amountCents : null, fee?.month ?? null, fee?.month ?? null, fee?.month ?? null, connectConfig() ? 1 : 0,
      day, p.amountCents, box, day, BUYER_DAILY_MAX
    )
    .first<{ id: number; fee_prior_cents: number | null }>();
  return row ? { id: row.id, viewToken, feePriorCents: row.fee_prior_cents ?? null } : null;
}

// ---- Issuing ---------------------------------------------------------------------------------------------------------

type PurchaseRow = {
  id: number;
  kind: 'buy' | 'load';
  status: string;
  amount_cents: number;
  buyer_name: string;
  buyer_email: string;
  delivery: 'recipient' | 'self';
  recipient_name: string | null;
  recipient_email: string | null;
  note: string | null;
  send_on: string | null;
  payment_intent_id: string | null;
  /** The Stripe account and mode its payment was made under (lib/stripe.ts stripeAccount). */
  stripe_account: string | null;
  view_token: string | null;
  card_id: number | null;
};

export async function getPurchase(db: D1Database, id: number): Promise<PurchaseRow | null> {
  return db.prepare('SELECT * FROM gift_card_purchases WHERE id = ?').bind(id).first<PurchaseRow>();
}

/**
 * Makes the purchase's card if it has none yet: one card per purchase (a unique index), its code hashed and sealed, and
 * its issue move, in one batch. Safe to call again (the webhook and the thank-you page race; the daily job repairs).
 */
export async function ensureIssued(db: D1Database, purchaseId: number, secret?: string): Promise<number | null> {
  const p = await getPurchase(db, purchaseId);
  // A top-up adds to a card that exists (loadPurchase); only a buy makes one.
  if (!p || p.status !== 'paid' || p.kind === 'load') return null;
  const existing = await db.prepare('SELECT id FROM gift_cards WHERE purchase_id = ?').bind(purchaseId).first<{ id: number }>();
  if (existing) return existing.id;
  // A dispute Stripe told us of before the card existed: lost, there is nothing to issue (the money went back).
  const disputes = await db
    .prepare(`SELECT SUM(state = 'lost') AS lost, COUNT(*) AS n FROM gift_card_disputes WHERE purchase_id = ?`)
    .bind(purchaseId)
    .first<{ lost: number | null; n: number }>();
  if ((disputes?.lost ?? 0) > 0) {
    console.error('[gift-cards] not issued: its purchase was disputed and lost', { purchaseId });
    return null;
  }
  const code = newCode();
  const sealed = await sealCode(code, purchaseId, secret);
  if (!sealed) {
    console.error('[gift-cards] no usable AUTH_SECRET: card not issued', { purchaseId });
    return null;
  }
  const toName = p.delivery === 'recipient' ? p.recipient_name : p.buyer_name;
  const toEmail = p.delivery === 'recipient' ? p.recipient_email : p.buyer_email;
  await db.batch([
    db
      .prepare(`INSERT OR IGNORE INTO gift_cards (code_hash, last4, kind, purchase_id, code_sealed, recipient_name, recipient_email, send_on) VALUES (?, ?, 'purchased', ?, ?, ?, ?, ?)`)
      .bind(await codeHash(code), code.slice(-4), purchaseId, sealed, toName, toEmail, p.send_on),
    db
      .prepare(
        `INSERT INTO gift_card_moves (card_id, kind, cents, purchase_id) SELECT id, 'issue', ?, ? FROM gift_cards WHERE purchase_id = ?
           AND NOT EXISTS (SELECT 1 FROM gift_card_moves WHERE purchase_id = ? AND kind = 'issue')`
      )
      .bind(p.amount_cents, purchaseId, purchaseId, purchaseId),
    db.prepare('UPDATE gift_card_purchases SET card_id = (SELECT id FROM gift_cards WHERE purchase_id = ?) WHERE id = ?').bind(purchaseId, purchaseId),
  ]);
  // Disputes applied to the new card every time (one recorded just now, after the check above, is caught too).
  await applyDisputes(db, purchaseId);
  return (await db.prepare('SELECT id FROM gift_cards WHERE purchase_id = ?').bind(purchaseId).first<{ id: number }>())?.id ?? null;
}

/** A card's balance in cents: the sum of its ledger. */
export async function cardBalance(db: D1Database, cardId: number): Promise<number> {
  return (await db.prepare('SELECT COALESCE(SUM(cents), 0) AS c FROM gift_card_moves WHERE card_id = ?').bind(cardId).first<{ c: number }>())?.c ?? 0;
}

/** What a code's holder may learn: its balance, and nothing else. Null when there is no such active card. */
export async function balanceForCode(db: D1Database, input: unknown): Promise<{ balanceCents: number } | null> {
  const code = normalizeCode(input);
  if (!code) return null;
  const card = await db.prepare(`SELECT id FROM gift_cards WHERE code_hash = ? AND status = 'active'`).bind(await codeHash(code)).first<{ id: number }>().catch(() => null);
  return card ? { balanceCents: await cardBalance(db, card.id) } : null;
}

// ---- The buyer's link to change a scheduled card ---------------------------------------------------------------------------

const manageKey = (secret?: string, siteKey?: string) => labelledKey(MANAGE_LABEL, secret, siteKey);
const MANAGE = /^([1-9][0-9]{0,9})\.([0-9a-f]{32})$/;

/** The buyer's link token for a purchase (`<id>.<mac>`): change the date or recipient, or send now, until it goes. */
export async function manageToken(purchaseId: number, secret?: string): Promise<string | null> {
  const key = await manageKey(secret);
  return key ? `${purchaseId}.${(await hmacHex(key, String(purchaseId))).slice(0, 32)}` : null;
}

export async function readManageToken(token: unknown, secret?: string): Promise<number | null> {
  if (typeof token !== 'string') return null;
  const m = MANAGE.exec(token);
  if (!m) return null;
  const key = await manageKey(secret);
  if (!key) return null;
  return constantTimeEqual((await hmacHex(key, m[1])).slice(0, 32), m[2]) ? Number(m[1]) : null;
}

/** Checks a change to a card not yet sent: a new recipient, note or date (or none for now). */
export function checkChange(raw: unknown, opts: { scheduled: boolean; now?: Date; tz?: string }) {
  // The same rules as buying, for the recipient's part only.
  return checkPurchase(
    { ...(raw && typeof raw === 'object' ? raw : {}), amountCents: 0, buyerName: 'x', buyerEmail: 'x@x.xx', delivery: 'recipient' },
    { enabled: true, amounts: [0], other: null, dailyCapCents: 0 },
    opts
  );
}

/** Changes a card that hasn't gone yet (purchase and card together). False once it has been sent. */
export async function changeUnsent(db: D1Database, purchaseId: number, c: Pick<PurchaseInput, 'recipientName' | 'recipientEmail' | 'note' | 'sendOn'>): Promise<boolean> {
  const r = await db
    .prepare(`UPDATE gift_cards SET recipient_name = ?, recipient_email = ?, send_on = ? WHERE purchase_id = ? AND delivered_at IS NULL AND sending_at IS NULL AND status = 'active'`)
    .bind(c.recipientName, c.recipientEmail, c.sendOn, purchaseId)
    .run();
  if ((r.meta?.changes ?? 0) !== 1) return false;
  await db
    .prepare(`UPDATE gift_card_purchases SET delivery = 'recipient', recipient_name = ?, recipient_email = ?, note = ?, send_on = ? WHERE id = ?`)
    .bind(c.recipientName, c.recipientEmail, c.note, c.sendOn, purchaseId)
    .run();
  return true;
}

// ---- Delivering ----------------------------------------------------------------------------------------------------------

/** Sends one email; resolves true when the provider took it. */
export type GiftSender = (to: string, mail: GiftMail, kind: 'gift_card' | 'gift_card_receipt' | 'gift_card_changed') => Promise<boolean>;

export interface DeliverOpts {
  /** The site's https address, for the links in the email. */
  base: string;
  secret?: string;
  now?: Date;
}

export type DeliverResult = 'sent' | 'failed' | 'not due' | 'unreadable' | 'busy';

/**
 * Sends a card's email with its code, once: claimed first (so the daily job and "send now" can't both send), the code
 * opened, sent, then the sealed code dropped. A failed send gives the claim back for the next try.
 */
export async function deliverCard(db: D1Database, cardId: number, send: GiftSender, o: DeliverOpts): Promise<DeliverResult> {
  const now = o.now ?? new Date();
  const claim = await db
    .prepare(
      `UPDATE gift_cards SET sending_at = ? WHERE id = ? AND delivered_at IS NULL AND status = 'active' AND code_sealed IS NOT NULL
         AND (sending_at IS NULL OR sending_at < ?) RETURNING id, purchase_id, code_sealed, recipient_name, recipient_email, expires_at`
    )
    .bind(toSql(now), cardId, toSql(new Date(now.getTime() - SENDING_STALE_MINUTES * 60_000)))
    .first<{ id: number; purchase_id: number | null; code_sealed: string; recipient_name: string | null; recipient_email: string | null; expires_at: string | null }>();
  if (!claim) return 'busy';
  const release = () => db.prepare('UPDATE gift_cards SET sending_at = NULL WHERE id = ?').bind(cardId).run();
  // A bought card says who it's from and carries their note; a replacement (or a promo) has no purchase: its balance.
  const p = claim.purchase_id ? await getPurchase(db, claim.purchase_id) : null;
  const code = await unsealCode(claim.code_sealed, claim.purchase_id ?? `c${claim.id}`, o.secret);
  if ((claim.purchase_id && !p) || !code || !claim.recipient_email) {
    await release();
    if (!code) console.error('[gift-cards] code unreadable (AUTH_SECRET rotated?): replace the card', { cardId });
    return 'unreadable';
  }
  const mail = giftCardEmail({
    amountCents: p ? p.amount_cents : await cardBalance(db, claim.id),
    code: formatCode(code),
    toName: claim.recipient_name ?? '',
    fromName: p?.delivery === 'recipient' ? p.buyer_name : null,
    note: p?.delivery === 'recipient' ? p.note : null,
    shopUrl: o.base,
    balanceUrl: `${o.base}/gift-cards/balance`,
    promoExpires: claim.expires_at,
  });
  const ok = await send(claim.recipient_email, mail, 'gift_card').catch(() => false);
  if (!ok) {
    await release();
    return 'failed';
  }
  await db.prepare('UPDATE gift_cards SET delivered_at = ?, code_sealed = NULL, sending_at = NULL WHERE id = ?').bind(toSql(now), cardId).run();
  return 'sent';
}

/**
 * Stripe says a purchase is paid: it becomes paid once (whichever path gets here first), its card is issued, the buyer
 * gets a receipt (with the link to change a scheduled card), and a card due now is sent. Returns true if this call did it.
 */
export async function markGiftPurchasePaid(db: D1Database, purchaseId: number, send: GiftSender, o: DeliverOpts): Promise<boolean> {
  const now = o.now ?? new Date();
  const flipped = await db
    .prepare(`UPDATE gift_card_purchases SET status = 'paid', paid_at = ? WHERE id = ? AND status = 'pending_payment' RETURNING id`)
    .bind(toSql(now), purchaseId)
    .first<{ id: number }>();
  const kind = (await getPurchase(db, purchaseId))?.kind;
  // A top-up: its load lands on the card (once), and the buyer gets a receipt with the new balance.
  if (kind === 'load') return loadPaid(db, purchaseId, !!flipped, send);
  const cardId = await ensureIssued(db, purchaseId, o.secret);
  if (!flipped) return false;
  const p = await getPurchase(db, purchaseId);
  if (!p) return true;
  const due = !p.send_on || p.send_on <= siteToday(now);
  const manage = p.delivery === 'recipient' && !due ? await manageToken(purchaseId, o.secret) : null;
  await send(
    p.buyer_email,
    giftReceiptEmail({
      amountCents: p.amount_cents,
      buyerName: p.buyer_name,
      delivery: p.delivery,
      recipientName: p.recipient_name,
      recipientEmail: p.recipient_email,
      sendOn: due ? null : p.send_on,
      manageUrl: manage ? `${o.base}/gift-cards/manage/${manage}` : null,
    }),
    'gift_card_receipt'
  ).catch(() => false);
  if (cardId && due) await deliverCard(db, cardId, send, o);
  return true;
}

/**
 * A top-up was paid: its money lands once, only for a paid purchase, on the card that holds the money now (the end of the
 * replacement chain, read inside the write: a card replaced while the top-up was being paid passes it on). A card closed
 * meanwhile opens again to hold it (it is the top-up buyer's money), frozen while a bank dispute on the card is open.
 */
async function loadPaid(db: D1Database, purchaseId: number, flipped: boolean, send: GiftSender): Promise<boolean> {
  const p = await getPurchase(db, purchaseId);
  if (!p?.card_id) return flipped;
  await db
    .prepare(
      `${CARD_CHAIN}, live(id) AS (SELECT g.id FROM gift_cards g WHERE g.id IN (SELECT id FROM chain) AND g.replaced_by IS NULL LIMIT 1)
       INSERT INTO gift_card_moves (card_id, kind, cents, purchase_id) SELECT l.id, 'load', ?, ? FROM live l
        WHERE (SELECT status FROM gift_card_purchases WHERE id = ?) = 'paid'
          AND NOT EXISTS (SELECT 1 FROM gift_card_moves WHERE purchase_id = ? AND kind = 'load')`
    )
    .bind(p.card_id, p.amount_cents, purchaseId, purchaseId, purchaseId)
    .run();
  const landed = await db.prepare(`SELECT card_id FROM gift_card_moves WHERE purchase_id = ? AND kind = 'load'`).bind(purchaseId).first<{ card_id: number }>();
  if (!landed) return false;
  await db
    .prepare(`${CARD_CHAIN} UPDATE gift_cards SET status = CASE WHEN ${NO_OPEN_DISPUTE} THEN 'active' ELSE 'frozen' END, closed_at = NULL WHERE id = ? AND status = 'closed'`)
    .bind(landed.card_id, landed.card_id)
    .run();
  if (!flipped) return false;
  const card = await db.prepare('SELECT last4 FROM gift_cards WHERE id = ?').bind(landed.card_id).first<{ last4: string }>();
  await send(
    p.buyer_email,
    giftLoadReceiptEmail({ amountCents: p.amount_cents, buyerName: p.buyer_name, last4: card?.last4 ?? '', balanceCents: await cardBalance(db, landed.card_id) }),
    'gift_card_receipt'
  ).catch(() => false);
  return true;
}

/** Stripe stopped the payment: the purchase is cancelled (it never made a card). */
export async function cancelGiftPurchase(db: D1Database, purchaseId: number, now = new Date()): Promise<boolean> {
  const r = await db
    .prepare(`UPDATE gift_card_purchases SET status = 'cancelled', cancelled_at = ? WHERE id = ? AND status = 'pending_payment'`)
    .bind(toSql(now), purchaseId)
    .run();
  return (r.meta?.changes ?? 0) === 1;
}

/** The card that carries a card's money now: itself, or the card that replaced it (and the one that replaced that, ...). */
export async function liveCardId(db: D1Database, cardId: number): Promise<number> {
  let id = cardId;
  for (let i = 0; i < 20; i++) {
    const c = await db.prepare('SELECT status, replaced_by FROM gift_cards WHERE id = ?').bind(id).first<{ status: string; replaced_by: number | null }>();
    if (!c || c.status !== 'replaced' || !c.replaced_by) return id;
    id = c.replaced_by;
  }
  return id;
}

/**
 * A refund of a gift card purchase (the client's Refund in Admin → Gift cards, or one made in the Stripe dashboard, from
 * Stripe's charge.refunded): the card can't keep money that went back. Closed on the card as it is now (a lost card
 * replaced since: its replacement), up to what was refunded in all (cumulative), and only out of that purchase's OWN
 * money: a bought card's refund never takes money someone topped up (buyShare), and a top-up's never more than it added.
 * Refunded more than that (the holder already spent some), the difference is logged for the client to settle. Fully
 * refunded, the purchase is marked so; a card left with nothing closes. Only a successful lookup with no purchase
 * returns false. A failed read must reach the webhook so it can retry the card adjustment and the fee refund.
 */
export async function recordGiftPurchaseRefund(db: D1Database, paymentIntentId: string, refundedCents: number, now = new Date()): Promise<boolean> {
  const p = await db
    .prepare(`SELECT id, kind, card_id, amount_cents FROM gift_card_purchases WHERE payment_intent_id = ?`)
    .bind(paymentIntentId)
    .first<{ id: number; kind: 'buy' | 'load'; card_id: number | null; amount_cents: number }>();
  if (!p) return false;
  if (!p.card_id) return true;
  const live = await liveCardId(db, p.card_id);
  const closed = (await db.prepare(`SELECT COALESCE(SUM(-cents), 0) AS c FROM gift_card_moves WHERE purchase_id = ? AND kind = 'close'`).bind(p.id).first<{ c: number }>())?.c ?? 0;
  const owed = Math.min(refundedCents, p.amount_cents) - closed;
  if (owed > 0) {
    // A top-up refunds only money that landed (one cancelled first, then paid, never reached the card).
    const landed = p.kind === 'load' ? await db.prepare(`SELECT 1 AS x FROM gift_card_moves WHERE purchase_id = ? AND kind = 'load'`).bind(p.id).first() : true;
    const room = !landed ? 0 : p.kind === 'load' ? Math.max(0, await cardBalance(db, live)) : await buyShare(db, live);
    const take = Math.min(owed, room);
    // Only if nothing was closed since it was read (two copies of one Stripe event never close twice), and only while the
    // card still has it (a balance never goes below 0).
    if (take > 0)
      await db
        .prepare(
          `INSERT INTO gift_card_moves (card_id, kind, cents, purchase_id, reason) SELECT ?, 'close', ?, ?, 'refunded'
            WHERE (SELECT COALESCE(SUM(-cents), 0) FROM gift_card_moves WHERE purchase_id = ? AND kind = 'close') = ?
              AND (SELECT COALESCE(SUM(cents), 0) FROM gift_card_moves WHERE card_id = ?) >= ?`
        )
        .bind(live, -take, p.id, p.id, closed, live, take)
        .run();
    if (take < owed) console.error('[gift-cards] refunded more than this purchase still had on the card', { purchaseId: p.id, short: owed - take });
  }
  if (refundedCents >= p.amount_cents) {
    // Fully refunded: the purchase is refunded; a bought card closes, a topped-up one keeps what else is on it.
    await db.batch([
      db.prepare(`UPDATE gift_card_purchases SET status = 'refunded' WHERE id = ?`).bind(p.id),
      // A bought card closes once nothing is left on it (money someone topped up stays theirs, and the card with it).
      ...(p.kind === 'buy'
        ? [db.prepare(`UPDATE gift_cards SET status = 'closed', closed_at = ? WHERE id = ? AND status IN ('active', 'frozen') AND (SELECT COALESCE(SUM(cents), 0) FROM gift_card_moves WHERE card_id = ?) <= 0`).bind(toSql(now), live, live)]
        : []),
    ]);
  }
  return true;
}

/**
 * SQL (after CARD_CHAIN): money topped up onto the chain that still belongs to the top-ups (each paid top-up's amount,
 * less what its own refunds and lost disputes have closed). A top-up refunded in full, or whose dispute was lost, owes
 * nothing, even where its close came up short (its payer has the money back). A bought card's own share is the balance
 * less this.
 */
export const TOPUPS_ON_CHAIN = `(SELECT COALESCE(SUM(MAX(0, tp.amount_cents - COALESCE((SELECT SUM(-m.cents) FROM gift_card_moves m WHERE m.purchase_id = tp.id AND m.kind = 'close'), 0))), 0)
  FROM gift_card_purchases tp WHERE tp.kind = 'load' AND tp.card_id IN (SELECT id FROM chain) AND tp.status <> 'refunded'
    AND NOT EXISTS (SELECT 1 FROM gift_card_disputes td WHERE td.purchase_id = tp.id AND td.state = 'lost')
    AND EXISTS (SELECT 1 FROM gift_card_moves lm WHERE lm.purchase_id = tp.id AND lm.kind = 'load'))`;
/**
 * SQL: purchase `p` put money on a card: a bought card always; a top-up only once its money landed (its load move). A
 * top-up cancelled before it landed, even if paid afterwards, has nothing on the card to refund, dispute or freeze.
 */
export const MONEY_LANDED = `(p.kind = 'buy' OR EXISTS (SELECT 1 FROM gift_card_moves lm WHERE lm.purchase_id = p.id AND lm.kind = 'load'))`;

/** A bought card's own unspent money (cents): its balance less what top-ups put on it and still own; never below 0. */
export async function buyShare(db: D1Database, cardId: number): Promise<number> {
  const r = await db
    .prepare(`${CARD_CHAIN} SELECT MAX(0, (SELECT COALESCE(SUM(cents), 0) FROM gift_card_moves WHERE card_id = ?) - ${TOPUPS_ON_CHAIN}) AS c`)
    .bind(cardId, cardId)
    .first<{ c: number }>();
  return r?.c ?? 0;
}

/**
 * SQL (WITH clause, one bind: a card id): `chain(id)`, the card and every card connected to it by replacements, before and
 * after, so a dispute on money put on any of them is seen from the card that holds it now. Prefix a statement with it.
 */
export const CARD_CHAIN = `WITH RECURSIVE fwd(id) AS (SELECT ? UNION SELECT c.replaced_by FROM gift_cards c JOIN fwd ON c.id = fwd.id WHERE c.replaced_by IS NOT NULL),
  chain(id) AS (SELECT id FROM fwd UNION SELECT c.id FROM gift_cards c JOIN chain ON c.replaced_by = chain.id)`;
/**
 * SQL (after CARD_CHAIN): no lost dispute on money on the chain still waits to be applied (its close not yet written).
 * Replace waits on it, so the loss lands on the card that holds the money.
 */
export const NO_UNAPPLIED_LOSS = `NOT EXISTS (SELECT 1 FROM gift_card_disputes d JOIN gift_card_purchases p ON p.id = d.purchase_id
  WHERE d.state = 'lost' AND p.card_id IN (SELECT id FROM chain) AND ${MONEY_LANDED}
    AND NOT EXISTS (SELECT 1 FROM gift_card_moves m WHERE m.purchase_id = p.id AND m.kind = 'close' AND m.reason IN ('dispute lost', 'top-up dispute lost')))`;
/**
 * SQL (after CARD_CHAIN): no top-up to the chain is still waiting for payment. Only for PENDING_HOURS: one Stripe can't
 * answer for (another account) would otherwise block the card for good, and a late payment follows the chain anyway.
 */
export const NO_PENDING_TOPUP = `NOT EXISTS (SELECT 1 FROM gift_card_purchases tp WHERE tp.kind = 'load' AND tp.status = 'pending_payment' AND tp.card_id IN (SELECT id FROM chain)
  AND tp.created_at > datetime('now', '-${PENDING_HOURS} hours'))`;
/** SQL (after CARD_CHAIN): no dispute is open on a purchase that put money on the chain. */
export const NO_OPEN_DISPUTE = `NOT EXISTS (SELECT 1 FROM gift_card_disputes d JOIN gift_card_purchases p ON p.id = d.purchase_id
  WHERE d.state = 'open' AND p.card_id IN (SELECT id FROM chain) AND ${MONEY_LANDED})`;

/**
 * Bank disputes (chargebacks) and inquiries on a gift card purchase, from Stripe's charge.dispute.* events, one row per
 * dispute (gift_card_disputes), so several on one payment (an inquiry and a dispute) are each followed:
 * - created → open, unless Stripe already says lost (some networks open them lost); closed → lost, or else closed (won,
 *   or an inquiry closed as warning_closed). Lost stays lost; closed before created (events out of order) stays closed.
 * - Recorded even before the purchase has its card (lib/gift-cards.ts ensureIssued honours it when it issues one).
 * - Then applied (applyDisputes). Returns false when the payment isn't a gift card purchase. Errors are thrown, so the
 *   webhook answers 500 and Stripe sends the event again (every step is safe to repeat).
 */
export async function recordGiftDispute(
  db: D1Database,
  paymentIntentId: string,
  dispute: { id: string; event: 'created' | 'closed'; status: string },
  now = new Date()
): Promise<boolean> {
  const p = await db.prepare(`SELECT id FROM gift_card_purchases WHERE payment_intent_id = ?`).bind(paymentIntentId).first<{ id: number }>();
  if (!p) return false;
  const state = dispute.status === 'lost' ? 'lost' : dispute.event === 'created' ? 'open' : 'closed';
  await db
    .prepare(
      `INSERT INTO gift_card_disputes (dispute_id, purchase_id, state, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(dispute_id) DO UPDATE SET
         state = CASE WHEN gift_card_disputes.state = 'lost' THEN 'lost' WHEN excluded.state = 'open' THEN gift_card_disputes.state ELSE excluded.state END,
         updated_at = excluded.updated_at`
    )
    .bind(dispute.id, p.id, state, toSql(now))
    .run();
  if (state === 'open') console.error('[gift-cards] a gift card purchase is disputed (or the bank asked about it): card frozen', { purchaseId: p.id, dispute: dispute.id });
  await applyDisputes(db, p.id, now);
  return true;
}

/**
 * A purchase's disputes, applied to the card its money is on now (following replacements, in SQL, so a replacement made
 * meanwhile is followed too). Lost: a bought card's remainder is closed and the card closes for good (a later credit is
 * closed off too, lib/gift-redeem.ts reopenFor); a top-up's own amount comes off, once. Otherwise the card is frozen
 * while ANY dispute on money on it is open, and opened again only when none is: both checked inside the UPDATE itself.
 */
export async function applyDisputes(db: D1Database, purchaseId: number, now = new Date()): Promise<void> {
  const p = await db
    .prepare(`SELECT id, kind, card_id, amount_cents FROM gift_card_purchases WHERE id = ?`)
    .bind(purchaseId)
    .first<{ id: number; kind: 'buy' | 'load'; card_id: number | null; amount_cents: number }>();
  if (!p?.card_id) return;
  const lost = await db.prepare(`SELECT 1 AS x FROM gift_card_disputes WHERE purchase_id = ? AND state = 'lost' LIMIT 1`).bind(p.id).first();
  if (lost) {
    // The card that holds the money now (the end of the chain) and what's on it are read inside the write, so a
    // replacement made meanwhile can't leave the loss on the old card.
    const live = `${CARD_CHAIN}, live(id) AS (SELECT g.id FROM gift_cards g WHERE g.id IN (SELECT id FROM chain) AND g.replaced_by IS NULL LIMIT 1)`;
    const reason = p.kind === 'load' ? 'top-up dispute lost' : 'dispute lost';
    // A top-up's loss takes off what it added (as much as is left); a bought card's takes its own share of what's left,
    // never money someone topped up (TOPUPS_ON_CHAIN). Once.
    const amount =
      p.kind === 'load'
        ? `CASE WHEN EXISTS (SELECT 1 FROM gift_card_moves lm WHERE lm.purchase_id = ${Number(p.id)} AND lm.kind = 'load') THEN MIN(?, MAX(0, (SELECT COALESCE(SUM(cents), 0) FROM gift_card_moves WHERE card_id = l.id))) ELSE 0 END`
        : `MAX(0, (SELECT COALESCE(SUM(cents), 0) FROM gift_card_moves WHERE card_id = l.id) - ${TOPUPS_ON_CHAIN}) + 0 * ?`;
    await db.batch([
      db
        .prepare(
          `${live} INSERT INTO gift_card_moves (card_id, kind, cents, purchase_id, reason)
            SELECT l.id, 'close', -(${amount}), ?, ? FROM live l
             WHERE NOT EXISTS (SELECT 1 FROM gift_card_moves WHERE purchase_id = ? AND kind = 'close' AND reason = ?)`
        )
        .bind(p.card_id, p.amount_cents, p.id, reason, p.id, reason),
      // A bought card closes for good once nothing is left (money someone topped up stays theirs, and the card with it).
      ...(p.kind === 'load'
        ? []
        : [
            db
              .prepare(
                `${CARD_CHAIN} UPDATE gift_cards SET status = 'closed', closed_at = ? WHERE id IN (SELECT id FROM chain) AND status IN ('active', 'frozen')
                  AND (SELECT COALESCE(SUM(cents), 0) FROM gift_card_moves WHERE card_id = gift_cards.id) <= 0`
              )
              .bind(p.card_id, toSql(now)),
          ]),
    ]);
    // It must have landed: otherwise the webhook answers 500 and Stripe sends the event again.
    const marked = await db.prepare(`SELECT 1 AS x FROM gift_card_moves WHERE purchase_id = ? AND kind = 'close' AND reason = ?`).bind(p.id, reason).first();
    if (!marked) throw new Error(`gift card dispute loss not recorded for purchase ${p.id}`);
  }
  // Frozen while any dispute on money on the chain is open; opened only when none is (each decided inside its UPDATE).
  await db.batch([
    db.prepare(`${CARD_CHAIN} UPDATE gift_cards SET status = 'frozen' WHERE id IN (SELECT id FROM chain) AND status = 'active' AND NOT ${NO_OPEN_DISPUTE}`).bind(p.card_id),
    db.prepare(`${CARD_CHAIN} UPDATE gift_cards SET status = 'active' WHERE id IN (SELECT id FROM chain) AND status = 'frozen' AND ${NO_OPEN_DISPUTE}`).bind(p.card_id),
  ]);
}

/** How many disputes are open on purchases that put money on this card or the cards it replaced. Errors are thrown. */
export async function openDisputesOnCard(db: D1Database, cardId: number): Promise<number> {
  const r = await db
    .prepare(
      `${CARD_CHAIN} SELECT COUNT(*) AS n FROM gift_card_disputes d JOIN gift_card_purchases p ON p.id = d.purchase_id
        WHERE d.state = 'open' AND p.card_id IN (SELECT id FROM chain) AND ${MONEY_LANDED}`
    )
    .bind(cardId)
    .first<{ n: number }>();
  return r?.n ?? 0;
}

// ---- The daily job -------------------------------------------------------------------------------------------------------

/** SQL: the hold `h` isn't settled yet (no charge or release for its order or booking). Shared with lib/gift-redeem.ts. */
export const OPEN_HOLD_SQL = `h.kind = 'hold' AND NOT EXISTS (SELECT 1 FROM gift_card_moves x WHERE x.kind IN ('charge', 'release')
  AND ((h.order_id IS NOT NULL AND x.order_id = h.order_id) OR (h.booking_id IS NOT NULL AND x.booking_id = h.booking_id)))`;

/** Promotional cards past their last day: their balance closed (reason "expired"); closed for good once nothing is held. */
export async function expirePromoCards(db: D1Database, today: string, now = new Date()): Promise<number> {
  const due =
    (
      await db
        .prepare(
          // Ones with something left to close, or nothing held any more (so they can close); one emptied but still held
          // waits for its order without being picked up again every day.
          `SELECT c.id, COALESCE((SELECT SUM(cents) FROM gift_card_moves m WHERE m.card_id = c.id), 0) AS balance FROM gift_cards c
            WHERE c.kind = 'promo' AND c.status = 'active' AND c.expires_at IS NOT NULL AND c.expires_at < ?
              AND (COALESCE((SELECT SUM(cents) FROM gift_card_moves m WHERE m.card_id = c.id), 0) > 0
                   OR NOT EXISTS (SELECT 1 FROM gift_card_moves h WHERE h.card_id = c.id AND ${OPEN_HOLD_SQL}))
            ORDER BY c.id LIMIT 200`
        )
        .bind(today)
        .all<{ id: number; balance: number }>()
    ).results ?? [];
  let n = 0;
  for (const c of due) {
    if (c.balance > 0) {
      const r = await db
        .prepare(
          `INSERT INTO gift_card_moves (card_id, kind, cents, reason) SELECT ?, 'close', ?, 'expired'
            WHERE (SELECT COALESCE(SUM(cents), 0) FROM gift_card_moves WHERE card_id = ?) = ?`
        )
        .bind(c.id, -c.balance, c.id, c.balance)
        .run();
      if ((r.meta?.changes ?? 0) === 1) n++;
    }
    await db.prepare(`UPDATE gift_cards SET status = 'closed', closed_at = ? WHERE id = ? AND status = 'active' AND NOT EXISTS (SELECT 1 FROM gift_card_moves h WHERE h.card_id = ? AND ${OPEN_HOLD_SQL})`).bind(toSql(now), c.id, c.id).run();
  }
  return n;
}

export interface GiftDailyResult {
  /** Purchases found paid at Stripe (a lost webhook): issued and sent then. */
  paid: number;
  /** Promotional cards past their last day: what was left on them closed. */
  expired: number;
  sent: number;
  failed: number;
  issued: number;
  stopped: number;
}

/** The Stripe calls for settling purchases (passed in, so this module needs no key). */
export interface PurchaseStripe {
  lookup: (pi: string) => Promise<{ status: string; metadata?: Record<string, string> } | 'missing' | null>;
  cancel: (pi: string) => Promise<boolean>;
  /** The current key's Stripe account and mode (lib/stripe.ts stripeAccount): a 404 means "gone" only under the purchase's own. */
  account?: () => Promise<string | null>;
}

/** An unpaid purchase settled with Stripe is not asked about again for this long (however many requests hit a limit). */
export const RECHECK_MINUTES = 5;
/** Part-way through 3-D Secure this long, a payment is stopped when a daily limit needs the room (a challenge takes minutes). */
export const ACTION_LIMIT_MINUTES = 30;

/**
 * Settles unpaid purchases started before `before` with Stripe, at most `limit` (one mailbox's only, with `mailbox`):
 * the ones not asked about for RECHECK_MINUTES first (checked_at), and each is marked asked before Stripe is, so requests
 * hitting a limit move on through the list instead of re-reading the same ones. Paid if it went through (a lost
 * webhook), stopped if Stripe confirms it can't be (no payment made, gone under the account it was made in, cancelled,
 * or still waiting and cancelled now). Processing is left alone; part-way through 3-D Secure is left for
 * ACTION_LIMIT_MINUTES (the daily job: a day). Used by the daily job, and when a purchase hits a daily limit. Never throws.
 */
export async function settleUnpaidPurchases(
  db: D1Database,
  send: GiftSender,
  o: DeliverOpts & PurchaseStripe & { before: Date; limit: number; mailbox?: string }
): Promise<{ stopped: number; paid: number; asked: number }> {
  const now = o.now ?? new Date();
  const out = { stopped: 0, paid: 0, asked: 0 };
  let current: Promise<string | null> | null = null;
  const account = () => (current ??= o.account ? o.account().catch(() => null) : Promise.resolve(null));
  const daily = o.before.getTime() <= now.getTime() - PENDING_HOURS * 3_600_000;
  const actionEnds = toSql(new Date(now.getTime() - (daily ? PENDING_HOURS * 60 : ACTION_LIMIT_MINUTES) * 60_000));
  try {
    const stale =
      (
        await db
          .prepare(
            `SELECT id, payment_intent_id AS pi, stripe_account AS acct, created_at FROM gift_card_purchases
              WHERE status = 'pending_payment' AND created_at < ? AND (checked_at IS NULL OR checked_at < ?) ${o.mailbox ? 'AND mailbox_key = ?' : ''}
              ORDER BY checked_at IS NOT NULL, checked_at, id LIMIT ?`
          )
          .bind(...[toSql(o.before), toSql(new Date(now.getTime() - RECHECK_MINUTES * 60_000)), ...(o.mailbox ? [o.mailbox] : []), o.limit])
          .all<{ id: number; pi: string | null; acct: string | null; created_at: string }>()
      ).results ?? [];
    for (const s of stale) {
      // Marked first: another request hitting the limit now takes the next ones.
      const claimed = await db
        .prepare(`UPDATE gift_card_purchases SET checked_at = ? WHERE id = ? AND status = 'pending_payment' AND (checked_at IS NULL OR checked_at < ?)`)
        .bind(toSql(now), s.id, toSql(new Date(now.getTime() - RECHECK_MINUTES * 60_000)))
        .run();
      if ((claimed.meta?.changes ?? 0) !== 1) continue;
      if (!s.pi) {
        if (await cancelGiftPurchase(db, s.id, now)) out.stopped++;
        continue;
      }
      out.asked++;
      const found = await o.lookup(s.pi).catch(() => null);
      // A 404 means "gone" only under the account and mode the payment was made in; otherwise it is unknown, and nothing
      // is stopped.
      if (found === 'missing') {
        if ((await missingMeansGone(s.acct, account)) && (await cancelGiftPurchase(db, s.id, now))) out.stopped++;
        continue;
      }
      const pi = found;
      if (pi?.status === 'canceled') {
        if (await cancelGiftPurchase(db, s.id, now)) out.stopped++;
      } else if (pi?.status === 'succeeded' && pi.metadata?.giftPurchaseId === String(s.id)) {
        if (await markGiftPurchasePaid(db, s.id, send, o)) out.paid++;
      } else if (pi && (['requires_payment_method', 'requires_confirmation'].includes(pi.status) || (pi.status === 'requires_action' && s.created_at < actionEnds))) {
        if ((await o.cancel(s.pi).catch(() => false)) && (await cancelGiftPurchase(db, s.id, now))) out.stopped++;
      }
    }
  } catch (err) {
    console.error('[gift-cards] settling unpaid purchases failed', err instanceof Error ? err.message : err);
  }
  return out;
}

/**
 * The daily job: cards due today (site time) go out; a paid purchase without its card (a crash between) gets one; a
 * purchase left unpaid for a day is settled with Stripe (settleUnpaidPurchases): paid if it went through, else stopped.
 * Never throws.
 */
export async function giftCardsDaily(db: D1Database, send: GiftSender, o: DeliverOpts & PurchaseStripe): Promise<GiftDailyResult> {
  const now = o.now ?? new Date();
  const out: GiftDailyResult = { paid: 0, expired: 0, sent: 0, failed: 0, issued: 0, stopped: 0 };
  // Promotional cards past their last day (site time): what's left closes (reason "expired"). A hold an order already
  // placed is left to settle as normal; if it comes back (a release), the next run closes that too. The card closes for
  // good once nothing is held on it. First and on its own, so an error in another step never skips it.
  try {
    out.expired = await expirePromoCards(db, siteToday(now), now);
  } catch (err) {
    console.error('[gift-cards] closing expired promotional cards failed', err instanceof Error ? err.message : err);
  }
  try {
    // A purchase left unpaid: settled with Stripe (a lost webhook is caught here too).
    const settled = await settleUnpaidPurchases(db, send, { ...o, now, before: new Date(now.getTime() - PENDING_HOURS * 3_600_000), limit: 100 });
    out.stopped += settled.stopped;
    out.paid += settled.paid;
    // Paid without a card (a crash between): issue it.
    const bare = (await db.prepare(`SELECT id FROM gift_card_purchases WHERE status = 'paid' AND card_id IS NULL LIMIT 100`).all<{ id: number }>()).results ?? [];
    for (const b of bare) if (await ensureIssued(db, b.id, o.secret)) out.issued++;
    // Cards due today or earlier, not yet sent.
    const due =
      (
        await db
          .prepare(`SELECT id FROM gift_cards WHERE delivered_at IS NULL AND status = 'active' AND code_sealed IS NOT NULL AND (send_on IS NULL OR send_on <= ?) ORDER BY id LIMIT 200`)
          .bind(siteToday(now))
          .all<{ id: number }>()
      ).results ?? [];
    for (const d of due) {
      const r = await deliverCard(db, d.id, send, o);
      if (r === 'sent') out.sent++;
      else if (r === 'failed' || r === 'unreadable') out.failed++;
    }
  } catch (err) {
    console.error('[gift-cards] daily job failed', err instanceof Error ? err.message : err);
  }
  return out;
}
