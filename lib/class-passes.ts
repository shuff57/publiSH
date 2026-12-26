// Class passes (customer tools 7, migration 0118): a client running classes sells a pass, either a pack of N classes or
// a fixed term of unlimited classes (for example 30 days), and buyers book seats with it instead of paying each time.
// Built in two PRs: A sells, issues, refunds and shows a pass; B books classes with one (lib/class-pass-booking.ts).
//
// THE LAW (owner decisions, 2026-12-13):
// - California Civil Code 1749.5 (https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=CIV&sectionNum=1749.5):
//   a gift certificate can't expire or carry service fees. Prepaid class packs have been treated as covered (the 2017
//   SoulCycle settlement over expiring class packages; a C.D. Cal. ruling letting claims over yoga class packs go ahead,
//   https://counselonegroup.com/wp-content/uploads/2020/02/Case-1.pdf). So a pack's classes never expire.
// - California's Automatic Renewal Law (Bus. & Prof. Code 17600-17606, as amended by AB 2863 from July 1, 2025): strict
//   consent, click-to-cancel and notice rules for anything that renews itself. Nothing here renews: a term pass ends,
//   and the buyer buys another if they want one.
// - Health Studio Services (Civil Code 1812.80-1812.98, https://law.justia.com/codes/california/code-civ/division-3/part-4/title-2-5/chapter-1-5/):
//   a buyer may cancel within 5 business days (1812.85), and terms are capped (1812.84). Whether it reaches a pottery or
//   yoga studio is unsettled, so every pass follows it: an unused pass cancels for a full refund until the end of the 5th
//   business day after purchase, and a term pass runs at most 365 days. The terms are on the buy page and in the email.
//
// THE CODE: 20 characters of Crockford base32 (100 bits), shown as 4 groups of 5, as for gift cards. Only a hash is stored
// (SHA-256 of "class-pass:v1:" + site + ":" + the normalised code). It is emailed once, when the pass is paid, and never
// shown again; a lost code is replaced free (a new code, and a new link: the old ones stop working).
// THE LINK: the holder's page (/pass/<id>.<mac>), an HMAC of the pass id and its link_version under a key from AUTH_SECRET.
// Nothing of it is stored; a reissue bumps link_version.
//
// Relative imports only: the daily job (custom-worker.js) settles purchases and sends passes.
import { hmacHex, labelledKey } from './email-suppression';
import { bufferToHex, constantTimeEqual } from './auth/hex';
import { mailboxKey, normEmail } from './norm-email';
import { site, siteTimeZone } from './site';
import { stableSiteKey } from './sites';
import { fromSql, toSql } from './zoned-time';
import { addBusinessDays } from './business-days';
import { recordPassTax, reversePassTax } from './tax';
import { STRIPE_CALL_TIMEOUT_MS, listRefunds, missingMeansGone, type StripeRefund } from './stripe';
import { passEmail, passRefundEmail, type PassMail } from './email/templates/class-pass';
import { CLASS_PASSES_SELLABLE } from './class-pass-flag';
import { missingTable } from './d1-errors';

export { CLASS_PASSES_SELLABLE };

export const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const CODE_LENGTH = 20;
const CODE_PREFIX = 'class-pass:v1:';
const LINK_LABEL = 'class-pass-link:v1:';
const VIEW_LABEL = 'class-pass-view:v1:';
export const NAME_MAX = 60;
export const MAX_CREDITS = 100;
/** The longest term (Civil Code 1812.84 caps health studio contracts; a year keeps well inside it). */
export const MAX_TERM_DAYS = 365;
export const MIN_PRICE_CENTS = 100;
export const MAX_PRICE_CENTS = 200_000;
/** The site's daily sales cap: the client may set it between these. */
export const MAX_DAILY_CAP_CENTS = 2_000_000;
export const DEFAULT_DAILY_CAP_CENTS = 200_000;
/** The cancel right: an unused pass cancels for a full refund until the end of this many business days after purchase. */
export const COOLING_OFF_BUSINESS_DAYS = 5;
/** Per buyer (by mailbox): at most this many passes a day. */
export const BUYER_DAILY_MAX = 5;
/** At most this many pass types on a site (archived ones aside). */
export const MAX_TYPES = 20;
/** A purchase never paid is settled with Stripe by the daily job after this long. */
export const PENDING_HOURS = 24;
/** A send that started this long ago without finishing may be tried again; also the shortest gap between reissues. */
export const SENDING_STALE_MINUTES = 10;
const DAY_MS = 86_400_000;
/**
 * The one Stripe wait (lib/stripe.ts STRIPE_CALL_TIMEOUT_MS). Lookups, cancels, retrieves and refund lists time out there
 * and never throw; the calls lib/stripe.ts and lib/tax.ts give no timeout of their own (creating a payment, a refund,
 * Stripe Tax) get it here, through stripeOrThrow.
 */
export const STRIPE_WAIT_MS = STRIPE_CALL_TIMEOUT_MS;

/** A Stripe call given STRIPE_WAIT_MS: no answer by then rejects (to be handled as "no answer", never as one). */
export const stripeOrThrow = <T>(p: Promise<T>): Promise<T> =>
  Promise.race([p, new Promise<T>((_, no) => setTimeout(() => no(new Error(`Stripe gave no answer in ${STRIPE_WAIT_MS / 1000} s`)), STRIPE_WAIT_MS))]);

export type PassKind = 'pack' | 'term';
export type PassStatus = 'pending_payment' | 'active' | 'refunding' | 'refunded' | 'cancelled' | 'closed';

// ---- Settings -----------------------------------------------------------------------------------------------------------

export interface PassSettings {
  enabled: boolean;
  dailyCapCents: number;
}
export const DEFAULT_SETTINGS: PassSettings = { enabled: false, dailyCapCents: DEFAULT_DAILY_CAP_CENTS };

export async function getPassSettings(db: D1Database): Promise<PassSettings> {
  const r = await db
    .prepare('SELECT enabled, daily_cap_cents FROM class_pass_settings WHERE id = 1')
    .first<{ enabled: number; daily_cap_cents: number }>()
    .catch(() => null);
  return r ? { enabled: r.enabled === 1, dailyCapCents: r.daily_cap_cents } : { ...DEFAULT_SETTINGS };
}

export function checkSettings(raw: unknown): { ok: true; value: PassSettings } | { ok: false; error: string } {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const cap = Number(r.dailyCapCents);
  if (!Number.isInteger(cap) || cap < 0 || cap > MAX_DAILY_CAP_CENTS) return { ok: false, error: `The daily limit must be between $0 and $${MAX_DAILY_CAP_CENTS / 100}.` };
  if (r.enabled === true && !CLASS_PASSES_SELLABLE) return { ok: false, error: 'Class passes can’t be switched on yet.' };
  return { ok: true, value: { enabled: r.enabled === true, dailyCapCents: cap } };
}

export async function savePassSettings(db: D1Database, s: PassSettings, now = new Date()): Promise<void> {
  await db
    .prepare('UPDATE class_pass_settings SET enabled = ?, daily_cap_cents = ?, updated_at = ? WHERE id = 1')
    .bind(s.enabled && CLASS_PASSES_SELLABLE ? 1 : 0, s.dailyCapCents, toSql(now))
    .run();
}

/** Whether this site sells passes now: built to, a classes site that isn't a showcase, and switched on by the client. */
export async function passesOffered(db: D1Database): Promise<boolean> {
  if (!CLASS_PASSES_SELLABLE || !site().classes || site().showcase) return false;
  return (await getPassSettings(db)).enabled;
}

/**
 * Whether passes can be booked with here: passes can be sold at all, a classes site, and the client sells them now or
 * someone holds an active one (a pass bought stays usable after the client stops selling). Shows "Use a class pass".
 */
export async function passesUsable(db: D1Database): Promise<boolean> {
  if (!CLASS_PASSES_SELLABLE || !site().classes || site().showcase) return false;
  if ((await getPassSettings(db)).enabled) return true;
  const r = await db.prepare(`SELECT 1 AS x FROM class_passes WHERE status = 'active' LIMIT 1`).first().catch(() => null);
  return !!r;
}

/**
 * Whether anyone here holds an active pass, classes switched on or not: what keeps "I lost my pass code" working for
 * someone who bought one, the way their pass page does.
 */
export async function passesHeld(db: D1Database): Promise<boolean> {
  if (!CLASS_PASSES_SELLABLE || site().showcase) return false;
  const r = await db.prepare(`SELECT 1 AS x FROM class_passes WHERE status = 'active' LIMIT 1`).first().catch(() => null);
  return !!r;
}

// ---- Pass types ----------------------------------------------------------------------------------------------------------

export interface PassType {
  id: number;
  name: string;
  kind: PassKind;
  credits: number | null;
  termDays: number | null;
  priceCents: number;
  scope: 'all' | 'chosen';
  visible: boolean;
  sortOrder: number;
  classIds: number[];
  archived: boolean;
}
type TypeRow = { id: number; name: string; kind: PassKind; credits: number | null; term_days: number | null; price_cents: number; scope: 'all' | 'chosen'; visible: number; sort_order: number; archived_at: string | null };

const toType = (r: TypeRow, classIds: number[]): PassType => ({
  id: r.id,
  name: r.name,
  kind: r.kind,
  credits: r.credits,
  termDays: r.term_days,
  priceCents: r.price_cents,
  scope: r.scope,
  visible: r.visible === 1,
  sortOrder: r.sort_order,
  classIds,
  archived: r.archived_at != null,
});

/** The site's pass types, in order. `all` includes hidden and archived ones (the admin); otherwise only those on sale. */
export async function listPassTypes(db: D1Database, opts: { all?: boolean } = {}): Promise<PassType[]> {
  const rows =
    (
      await db
        .prepare(
          `SELECT id, name, kind, credits, term_days, price_cents, scope, visible, sort_order, archived_at FROM class_pass_types
            ${opts.all ? '' : 'WHERE visible = 1 AND archived_at IS NULL'} ORDER BY archived_at IS NOT NULL, sort_order, id`
        )
        .all<TypeRow>()
        .catch(() => ({ results: [] as TypeRow[] }))
    ).results ?? [];
  if (!rows.length) return [];
  const links = (await db.prepare('SELECT type_id, class_id FROM class_pass_type_classes ORDER BY class_id').all<{ type_id: number; class_id: number }>()).results ?? [];
  return rows.map((r) => toType(r, links.filter((l) => l.type_id === r.id).map((l) => l.class_id)));
}

export async function getPassType(db: D1Database, id: number): Promise<PassType | null> {
  const r = await db
    .prepare('SELECT id, name, kind, credits, term_days, price_cents, scope, visible, sort_order, archived_at FROM class_pass_types WHERE id = ?')
    .bind(id)
    .first<TypeRow>();
  if (!r) return null;
  const links = (await db.prepare('SELECT class_id FROM class_pass_type_classes WHERE type_id = ? ORDER BY class_id').bind(id).all<{ class_id: number }>()).results ?? [];
  return toType(r, links.map((l) => l.class_id));
}

export interface PassTypeInput {
  name: string;
  kind: PassKind;
  credits: number | null;
  termDays: number | null;
  priceCents: number;
  scope: 'all' | 'chosen';
  visible: boolean;
  classIds: number[];
}

// Control characters, and anything shaped like a link, are refused in names that go into emails.
const LINKY = /(https?:|www\.|\.[a-z]{2,}\/|[a-z0-9-]\.(com|net|org|io|co|xyz|info|biz|ru|cn|top|link|click)\b)/i;
const cleanLine = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null;
  const s = v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return s && s.length <= max ? s : null;
};

export function checkPassType(raw: unknown): { ok: true; value: PassTypeInput } | { ok: false; error: string } {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const name = cleanLine(r.name, NAME_MAX);
  if (!name) return { ok: false, error: `Give the pass a name (up to ${NAME_MAX} characters).` };
  if (LINKY.test(name)) return { ok: false, error: 'Leave links out of the name.' };
  const kind = r.kind === 'term' ? 'term' : r.kind === 'pack' ? 'pack' : null;
  if (!kind) return { ok: false, error: 'Choose a pack of classes or a time-limited pass.' };
  let credits: number | null = null;
  let termDays: number | null = null;
  if (kind === 'pack') {
    credits = Number(r.credits);
    if (!Number.isInteger(credits) || credits < 1 || credits > MAX_CREDITS) return { ok: false, error: `A pack holds 1 to ${MAX_CREDITS} classes.` };
  } else {
    termDays = Number(r.termDays);
    if (!Number.isInteger(termDays) || termDays < 1 || termDays > MAX_TERM_DAYS) return { ok: false, error: `A time-limited pass runs 1 to ${MAX_TERM_DAYS} days.` };
  }
  const priceCents = Number(r.priceCents);
  if (!Number.isInteger(priceCents) || priceCents < MIN_PRICE_CENTS || priceCents > MAX_PRICE_CENTS)
    return { ok: false, error: `The price must be between $${MIN_PRICE_CENTS / 100} and $${MAX_PRICE_CENTS / 100}.` };
  const scope = r.scope === 'chosen' ? 'chosen' : 'all';
  const ids = Array.isArray(r.classIds) ? r.classIds : [];
  const classIds = [...new Set(ids.map(Number))].filter((n) => Number.isInteger(n) && n > 0).sort((a, b) => a - b);
  if (scope === 'chosen' && !classIds.length) return { ok: false, error: 'Choose at least one class, or let the pass cover all classes.' };
  if (classIds.length > 200) return { ok: false, error: 'Too many classes chosen.' };
  return { ok: true, value: { name, kind, credits, termDays, priceCents, scope, visible: r.visible !== false, classIds: scope === 'chosen' ? classIds : [] } };
}

/**
 * Makes (id null) or changes a pass type. Chosen classes must be single-date classes on this site (a course is paid in
 * full; owner decision). A change never touches passes already sold: they keep what they were bought as.
 */
export async function savePassType(db: D1Database, id: number | null, v: PassTypeInput, now = new Date()): Promise<{ ok: true; id: number } | { ok: false; error: string }> {
  if (v.scope === 'chosen') {
    const found = (await db.prepare(`SELECT id FROM classes WHERE kind = 'class' AND archived_at IS NULL AND id IN (${v.classIds.map(() => '?').join(',')})`).bind(...v.classIds).all<{ id: number }>()).results ?? [];
    if (found.length !== v.classIds.length) return { ok: false, error: 'One of the chosen classes is gone or is a course. Courses can’t be booked with a pass.' };
  }
  let typeId = id;
  if (typeId == null) {
    const made = await db
      .prepare(
        `INSERT INTO class_pass_types (name, kind, credits, term_days, price_cents, scope, visible, sort_order, updated_at)
         SELECT ?, ?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM class_pass_types), ?
          WHERE (SELECT COUNT(*) FROM class_pass_types WHERE archived_at IS NULL) < ? RETURNING id`
      )
      .bind(v.name, v.kind, v.credits, v.termDays, v.priceCents, v.scope, v.visible ? 1 : 0, toSql(now), MAX_TYPES)
      .first<{ id: number }>();
    if (!made) return { ok: false, error: `A site can sell up to ${MAX_TYPES} kinds of pass. Archive one first.` };
    typeId = made.id;
  } else {
    const r = await db
      .prepare(
        `UPDATE class_pass_types SET name = ?, kind = ?, credits = ?, term_days = ?, price_cents = ?, scope = ?, visible = ?, updated_at = ?
          WHERE id = ? AND archived_at IS NULL`
      )
      .bind(v.name, v.kind, v.credits, v.termDays, v.priceCents, v.scope, v.visible ? 1 : 0, toSql(now), typeId)
      .run();
    if ((r.meta?.changes ?? 0) !== 1) return { ok: false, error: 'That pass is gone or archived.' };
  }
  await db.batch([
    db.prepare('DELETE FROM class_pass_type_classes WHERE type_id = ?').bind(typeId),
    ...v.classIds.map((c) => db.prepare('INSERT INTO class_pass_type_classes (type_id, class_id) VALUES (?, ?)').bind(typeId, c)),
  ]);
  return { ok: true, id: typeId };
}

/** Takes a pass type off sale for good (passes sold stay as they are). */
export async function archivePassType(db: D1Database, id: number, now = new Date()): Promise<boolean> {
  const r = await db.prepare('UPDATE class_pass_types SET archived_at = ?, visible = 0 WHERE id = ? AND archived_at IS NULL').bind(toSql(now), id).run();
  return (r.meta?.changes ?? 0) === 1;
}

// ---- The code -----------------------------------------------------------------------------------------------------------

/** A new random code, 20 characters (100 bits). 32 divides 256, so each byte's low 5 bits are uniform. */
export function newCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(CODE_LENGTH));
  return Array.from(bytes, (b) => CODE_ALPHABET[b & 31]).join('');
}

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

// ---- The holder's link ---------------------------------------------------------------------------------------------------

const LINK = /^([1-9][0-9]{0,9})\.([0-9a-f]{32})$/;

/** The token for a pass's page (`<id>.<mac>`), or null without a usable AUTH_SECRET. */
export async function passLinkToken(passId: number, version: number, secret?: string): Promise<string | null> {
  const key = await labelledKey(LINK_LABEL, secret);
  return key ? `${passId}.${(await hmacHex(key, `${passId}:${version}`)).slice(0, 32)}` : null;
}

/** The pass a page token is for, while that token is its current one; else null. */
export async function passForLink(db: D1Database, token: unknown, secret?: string): Promise<PassRow | null> {
  if (typeof token !== 'string') return null;
  const m = LINK.exec(token);
  if (!m) return null;
  const p = await getPass(db, Number(m[1]));
  if (!p) return null;
  const want = await passLinkToken(p.id, p.link_version, secret);
  return want && constantTimeEqual(want, token) ? p : null;
}

/**
 * The token of the page after paying (/classes/passes/thanks/<id>.<mac>), under its own key: it can only show that the
 * purchase went through, never cancel or reissue, so the address Stripe sends the buyer back to (which a redirect-based
 * payment method sees) can't do either. Null without a usable AUTH_SECRET.
 */
export async function passViewToken(passId: number, secret?: string): Promise<string | null> {
  const key = await labelledKey(VIEW_LABEL, secret);
  return key ? `${passId}.${(await hmacHex(key, String(passId))).slice(0, 32)}` : null;
}

/** The pass a view token is for, or null. */
export async function passForView(db: D1Database, token: unknown, secret?: string): Promise<PassRow | null> {
  if (typeof token !== 'string') return null;
  const m = LINK.exec(token);
  if (!m) return null;
  const want = await passViewToken(Number(m[1]), secret);
  return want && constantTimeEqual(want, token) ? getPass(db, Number(m[1])) : null;
}

// ---- Passes --------------------------------------------------------------------------------------------------------------

export interface PassRow {
  id: number;
  type_id: number | null;
  name: string;
  kind: PassKind;
  credits: number | null;
  term_days: number | null;
  scope: 'all' | 'chosen';
  price_cents: number;
  tax_cents: number;
  tax_calculation_id: string | null;
  tax_transaction_id: string | null;
  holder_name: string;
  holder_email: string;
  status: PassStatus;
  last4: string | null;
  link_version: number;
  payment_intent_id: string | null;
  /** The Stripe account and mode its payment was made under (lib/stripe.ts stripeAccount): a 404 means gone only there. */
  stripe_account: string | null;
  refunded_cents: number;
  refund_attempt: number;
  refund_cents: number | null;
  refund_reason: string | null;
  refund_failed: number;
  refund_failed_ref: string | null;
  refund_note: string | null;
  refund_failed_at: string | null;
  refund_sent_at: string | null;
  tax_reversed_cents: number;
  tax_reverse_to: number | null;
  tax_checked_at: string | null;
  tax_sync_until: string | null;
  checked_at: string | null;
  paid_late_at: string | null;
  created_at: string;
  paid_at: string | null;
  ends_at: string | null;
  cancel_by: string | null;
  sending_at: string | null;
  delivered_at: string | null;
  refunded_at: string | null;
  closed_at: string | null;
}

export async function getPass(db: D1Database, id: number): Promise<PassRow | null> {
  return db.prepare('SELECT * FROM class_passes WHERE id = ?').bind(id).first<PassRow>();
}


/**
 * The pass a PaymentIntent paid for, or null when it isn't a pass's. A database error throws (the webhook answers 500, so
 * Stripe retries): "couldn't read" must never pass for "not a pass".
 */
export async function passByPaymentIntent(db: D1Database, pi: string): Promise<PassRow | null> {
  try {
    return await db.prepare('SELECT * FROM class_passes WHERE payment_intent_id = ?').bind(pi).first<PassRow>();
  } catch (err) {
    if (missingTable(err)) return null;
    throw err;
  }
}

/** The calendar date in the site's time zone (YYYY-MM-DD). */
export const siteToday = (now = new Date(), tz = siteTimeZone()) => now.toLocaleDateString('en-CA', { timeZone: tz });

const plainEmail = (e: string) => /^[^\s@,;<>"()]+@[^\s@,;<>"()]+\.[^\s@,;<>"()]{2,}$/.test(e) && e.length <= 254;

export interface PurchaseInput {
  typeId: number;
  holderName: string;
  holderEmail: string;
}

export function checkPurchase(raw: unknown): { ok: true; value: PurchaseInput } | { ok: false; error: string } {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const typeId = Number(r.typeId);
  if (!Number.isInteger(typeId) || typeId < 1) return { ok: false, error: 'Choose a pass.' };
  const holderName = cleanLine(r.holderName, NAME_MAX);
  if (!holderName) return { ok: false, error: 'Please enter your name.' };
  if (LINKY.test(holderName)) return { ok: false, error: 'Leave links out of your name.' };
  const holderEmail = typeof r.holderEmail === 'string' ? normEmail(r.holderEmail) : '';
  if (!plainEmail(holderEmail)) return { ok: false, error: 'Please enter a valid email address.' };
  return { ok: true, value: { typeId, holderName, holderEmail } };
}

/**
 * Starts a purchase of a pass type on sale, copying what it is sold as. Refused ('limit') when it would take the site's
 * sales in the last day past its cap, or the buyer past BUYER_DAILY_MAX passes a day; both count every purchase not
 * cancelled, so unpaid forms count while they can still be paid. 'gone': the type isn't on sale.
 */
export async function startPurchase(db: D1Database, p: PurchaseInput, now = new Date()): Promise<{ id: number } | 'limit' | 'gone'> {
  const t = await getPassType(db, p.typeId);
  if (!t || !t.visible || t.archived) return 'gone';
  const since = toSql(new Date(now.getTime() - DAY_MS));
  const mailbox = mailboxKey(p.holderEmail);
  const made = await db
    .prepare(
      `INSERT INTO class_passes (type_id, name, kind, credits, term_days, scope, price_cents, holder_name, holder_email, mailbox_key, created_at)
       SELECT t.id, t.name, t.kind, t.credits, t.term_days, t.scope, t.price_cents, ?, ?, ?, ?
         FROM class_pass_types t
        WHERE t.id = ? AND t.visible = 1 AND t.archived_at IS NULL
          AND (SELECT COALESCE(SUM(price_cents), 0) FROM class_passes WHERE status <> 'cancelled' AND created_at >= ?) + t.price_cents
              <= (SELECT daily_cap_cents FROM class_pass_settings WHERE id = 1)
          AND (SELECT COUNT(*) FROM class_passes WHERE mailbox_key = ? AND status <> 'cancelled' AND created_at >= ?) < ?
       RETURNING id`
    )
    .bind(p.holderName, p.holderEmail, mailbox, toSql(now), p.typeId, since, mailbox, since, BUYER_DAILY_MAX)
    .first<{ id: number }>();
  if (!made) return 'limit';
  if (t.scope === 'chosen')
    await db.prepare('INSERT INTO class_pass_classes (pass_id, class_id) SELECT ?, class_id FROM class_pass_type_classes WHERE type_id = ?').bind(made.id, t.id).run();
  return { id: made.id };
}

/** Stripe stopped the payment, or it was never set up: the purchase is cancelled (it never made a pass). */
export async function cancelPassPurchase(db: D1Database, passId: number, now = new Date()): Promise<boolean> {
  const r = await db.prepare(`UPDATE class_passes SET status = 'cancelled', closed_at = ? WHERE id = ? AND status = 'pending_payment'`).bind(toSql(now), passId).run();
  return (r.meta?.changes ?? 0) === 1;
}

export type PassSender = (to: string, mail: PassMail, kind: 'class_pass' | 'class_pass_refund') => Promise<boolean>;

export interface SendOpts {
  /** The site's https address, for links. */
  base: string;
  secret?: string;
  /** Stripe's key, where it can't be read from the request (the daily job), for the tax records. */
  secretKey?: string | null;
  now?: Date;
  tz?: string;
}

/**
 * Stripe says it is paid: the pass becomes active (once, whichever path gets here first) with its classes issued, its
 * term and its last cancel day set; its tax is recorded; and its code goes out. Returns whether this call flipped it.
 */
export async function markPassPaid(db: D1Database, passId: number, send: PassSender, o: SendOpts): Promise<boolean> {
  const now = o.now ?? new Date();
  const p = await getPass(db, passId);
  if (!p || p.status !== 'pending_payment') return false;
  const endsAt = p.kind === 'term' && p.term_days ? toSql(new Date(now.getTime() + p.term_days * DAY_MS)) : null;
  const cancelBy = addBusinessDays(siteToday(now, o.tz), COOLING_OFF_BUSINESS_DAYS);
  const [flip] = await db.batch([
    db
      .prepare(`UPDATE class_passes SET status = 'active', paid_at = ?, ends_at = ?, cancel_by = ? WHERE id = ? AND status = 'pending_payment'`)
      .bind(toSql(now), endsAt, cancelBy, passId),
    db
      .prepare(
        `INSERT INTO class_pass_moves (pass_id, kind, credits, created_at) SELECT ?, 'issue', ?, ?
          WHERE (SELECT status FROM class_passes WHERE id = ?) = 'active' AND NOT EXISTS (SELECT 1 FROM class_pass_moves WHERE pass_id = ? AND kind = 'issue')`
      )
      .bind(passId, p.kind === 'pack' ? p.credits ?? 0 : 0, toSql(now), passId, passId),
  ]);
  if ((flip.meta?.changes ?? 0) !== 1) return false;
  await syncPassTax(db, passId, o.secretKey);
  await deliverPass(db, passId, send, { ...o, now });
  return true;
}

/** Stripe Tax refusing a reference already used: that reversal was made before (its answer lost). Not "does not exist". */
const referenceTaken = (err: unknown) => {
  const m = err instanceof Error ? err.message : String(err);
  return /reference/i.test(m) && /already/i.test(m);
};

/** How long a tax sync may hold a pass's lease (well past its two 5-second Stripe calls); a crash holds it no longer. */
export const TAX_LEASE_SECONDS = 60;

/**
 * Brings a pass's Stripe Tax records up to date, whatever path got here: its tax transaction once it is paid, then a
 * reversal for whatever has been refunded since the last one (refunded_cents past tax_reversed_cents, tax included). One
 * at a time per pass: a lease (tax_sync_until) is taken first, and another path finding it held leaves the work to it (it
 * goes round again while more was refunded meanwhile) or to the daily job. tax_reversed_cents only moves up once Stripe
 * has reversed that much, so a failed or interrupted reversal is simply done again later; Stripe's key is per pass and
 * refunded total, so doing it again never reverses twice. Nothing to do without Stripe Tax. Never throws.
 */
export async function syncPassTax(db: D1Database, passId: number, secretKey?: string | null, now = new Date()): Promise<void> {
  const lease = `${toSql(new Date(now.getTime() + TAX_LEASE_SECONDS * 1000))}#${crypto.randomUUID()}`;
  try {
    const first = await getPass(db, passId);
    if (!first?.tax_calculation_id || first.status === 'pending_payment' || first.status === 'cancelled') return;
    const taken = await db
      .prepare('UPDATE class_passes SET tax_sync_until = ? WHERE id = ? AND (tax_sync_until IS NULL OR tax_sync_until < ?)')
      .bind(lease, passId, toSql(now))
      .run();
    if ((taken.meta?.changes ?? 0) !== 1) return; // another path holds it; it (or the daily job) does the rest
    try {
      for (let round = 0; round < 3; round++) {
        const p = await getPass(db, passId);
        if (!p?.tax_calculation_id) return;
        let tx = p.tax_transaction_id;
        if (!tx) {
          tx = await stripeOrThrow(recordPassTax(p.tax_calculation_id, passId, secretKey));
          await db.prepare('UPDATE class_passes SET tax_transaction_id = ? WHERE id = ? AND tax_transaction_id IS NULL').bind(tx, passId).run();
        }
        // A reversal sent before and never confirmed goes again exactly as it was (same total, same key and reference)
        // before any later total; only then does a new one start, and its target is written down before Stripe is asked.
        let target = p.tax_reverse_to != null && p.tax_reverse_to > p.tax_reversed_cents ? p.tax_reverse_to : null;
        if (target == null) {
          if (p.refunded_cents <= p.tax_reversed_cents) return;
          target = p.refunded_cents;
          const pinned = await db.prepare('UPDATE class_passes SET tax_reverse_to = ? WHERE id = ? AND tax_sync_until = ?').bind(target, passId, lease).run();
          if ((pinned.meta?.changes ?? 0) !== 1) return; // the lease ran out under us: another sync has it now
        }
        try {
          await stripeOrThrow(reversePassTax(tx, passId, target - p.tax_reversed_cents, target, secretKey));
        } catch (err) {
          // Past Stripe's 24-hour key window, a reversal that went through before answers that its reference is taken: done.
          if (!referenceTaken(err)) throw err;
        }
        // Recorded only while the lease is still ours. If it ran out, the next sync resends this same target (same key and
        // reference) and Stripe's "already" answer records it then: never two reversals for one range.
        const recorded = await db
          .prepare('UPDATE class_passes SET tax_reversed_cents = MAX(tax_reversed_cents, ?), tax_reverse_to = NULL WHERE id = ? AND tax_sync_until = ?')
          .bind(target, passId, lease)
          .run();
        if ((recorded.meta?.changes ?? 0) !== 1) return;
      }
    } finally {
      await db.prepare('UPDATE class_passes SET tax_sync_until = NULL WHERE id = ? AND tax_sync_until = ?').bind(passId, lease).run();
    }
  } catch (err) {
    console.error('[class-passes] tax records not brought up to date (the daily job tries again)', passId, err instanceof Error ? err.message : err);
  }
}

export type DeliverResult = 'sent' | 'failed' | 'busy' | 'not active' | 'frozen' | 'no link';

/**
 * Sends the pass with a new code: the first time when it is paid, and again whenever the holder asks (a lost code; at
 * most once per SENDING_STALE_MINUTES). A reissue also moves the link on (link_version + 1). The new code and link are
 * written only once the email has gone, so a failed send leaves the old ones working. Claimed first (sending_at), so two
 * sends at once never both go; a claim older than SENDING_STALE_MINUTES may be taken over.
 */
export async function deliverPass(db: D1Database, passId: number, send: PassSender, o: SendOpts & { reissue?: boolean }): Promise<DeliverResult> {
  const now = o.now ?? new Date();
  const stale = toSql(new Date(now.getTime() - SENDING_STALE_MINUTES * 60_000));
  const claimed = await db
    .prepare(
      `UPDATE class_passes SET sending_at = ?
        WHERE id = ? AND status = 'active' AND (sending_at IS NULL OR sending_at < ?)
          AND (? = 0 OR delivered_at IS NULL OR delivered_at < ?) AND ${NOT_DISPUTED}
       RETURNING *`
    )
    .bind(toSql(now), passId, stale, o.reissue ? 1 : 0, stale)
    .first<PassRow>();
  if (!claimed) {
    const p = await getPass(db, passId);
    if (p?.status !== 'active') return 'not active';
    return (await passFrozen(db, p)) ? 'frozen' : 'busy';
  }
  const version = claimed.link_version + (o.reissue ? 1 : 0);
  const token = await passLinkToken(passId, version, o.secret);
  if (!token) {
    await db.prepare('UPDATE class_passes SET sending_at = NULL WHERE id = ?').bind(passId).run();
    console.error('[class-passes] AUTH_SECRET missing: pass not sent', passId);
    return 'no link';
  }
  const code = newCode();
  const endsOn = claimed.ends_at ? siteToday(fromSql(claimed.ends_at), o.tz) : null;
  const ok = await send(
    claimed.holder_email,
    passEmail({
      holderName: claimed.holder_name,
      passName: claimed.name,
      kind: claimed.kind,
      credits: claimed.credits,
      termDays: claimed.term_days,
      code: formatCode(code),
      passUrl: `${o.base}/pass/${token}`,
      classesUrl: `${o.base}/classes`,
      endsOn,
      cancelBy: claimed.cancel_by,
      reissue: !!o.reissue,
    }),
    'class_pass'
  ).catch(() => false);
  if (!ok) {
    await db.prepare('UPDATE class_passes SET sending_at = NULL WHERE id = ?').bind(passId).run();
    return 'failed';
  }
  await db
    .prepare('UPDATE class_passes SET sending_at = NULL, delivered_at = ?, code_hash = ?, last4 = ?, link_version = ? WHERE id = ?')
    .bind(toSql(now), await codeHash(code), code.slice(-4), version, passId)
    .run();
  return 'sent';
}

// ---- What a pass has left --------------------------------------------------------------------------------------------------

/** A pack's classes left (the sum of its moves). A term pass's moves carry 0. */
export async function passBalance(db: D1Database, passId: number): Promise<number> {
  const r = await db.prepare('SELECT COALESCE(SUM(credits), 0) AS n FROM class_pass_moves WHERE pass_id = ?').bind(passId).first<{ n: number }>();
  return r?.n ?? 0;
}

/**
 * Whether a bank dispute (or inquiry) is open on the pass's payment: then nothing is booked, refunded or reissued with it.
 * Fails closed: a database error reads as frozen.
 */
export async function passFrozen(db: D1Database, p: Pick<PassRow, 'payment_intent_id'>): Promise<boolean> {
  if (!p.payment_intent_id) return false;
  try {
    const r = await db
      .prepare(`SELECT 1 AS x FROM class_pass_disputes WHERE payment_intent_id = ? AND status = 'open' LIMIT 1`)
      .bind(p.payment_intent_id)
      .first<{ x: number }>();
    return !!r;
  } catch (err) {
    console.error('[class-passes] dispute check failed: treated as frozen', err instanceof Error ? err.message : err);
    return true;
  }
}

/** SQL: no bank dispute open on this class_passes row's payment (for the guards inside writes). */
export const NOT_DISPUTED = `NOT EXISTS (SELECT 1 FROM class_pass_disputes d WHERE d.payment_intent_id = class_passes.payment_intent_id AND d.status = 'open')`;

/** Whether the pass was ever used: any booking held or charged on it. */
export async function passUsed(db: D1Database, passId: number): Promise<boolean> {
  const r = await db.prepare(`SELECT 1 AS x FROM class_pass_moves WHERE pass_id = ? AND kind IN ('hold', 'charge') LIMIT 1`).bind(passId).first<{ x: number }>();
  return !!r;
}

export interface RefundQuote {
  /** What would be refunded now, in cents (tax included), never more than is left of what was paid. */
  cents: number;
  /** A pack's classes not used or held; a term pass's whole days not used (from the later of now and its last booking). */
  unused: number;
  /** In full: the 5-day cancel right applies (unused, and not past cancel_by). */
  coolingOff: boolean;
}

/**
 * What refunding a pass now would give back (owner decision: the unused share, rounded in the buyer's favour):
 * - a pack: paid × classes left ÷ classes bought (classes held for bookings to come are used);
 * - a term pass: paid × whole days left ÷ days bought, the days counted from the later of now and the end of the last
 *   class booked with it;
 * - within the 5-day cancel right, and never used: all of it.
 * "Paid" is the price with its tax, less anything refunded already.
 */
export async function refundQuote(db: D1Database, p: PassRow, now = new Date(), tz?: string): Promise<RefundQuote> {
  const paid = p.price_cents + p.tax_cents;
  const left = Math.max(0, paid - p.refunded_cents);
  if (p.status !== 'active') return { cents: 0, unused: 0, coolingOff: false };
  const coolingOff = !!p.cancel_by && siteToday(now, tz) <= p.cancel_by && !(await passUsed(db, p.id));
  if (coolingOff) return { cents: left, unused: p.kind === 'pack' ? p.credits ?? 0 : p.term_days ?? 0, coolingOff };
  if (p.kind === 'pack') {
    const bought = p.credits ?? 0;
    const unused = Math.min(bought, Math.max(0, await passBalance(db, p.id)));
    const cents = bought ? Math.min(left, Math.ceil((paid * unused) / bought)) : 0;
    return { cents, unused, coolingOff };
  }
  const days = p.term_days ?? 0;
  if (!p.ends_at || !days) return { cents: 0, unused: 0, coolingOff };
  const last = await db
    .prepare(
      `SELECT MAX(d.ends_at) AS e FROM class_pass_moves m JOIN bookings b ON b.id = m.booking_id JOIN class_dates d ON d.id = b.date_id
        WHERE m.pass_id = ? AND m.kind IN ('hold', 'charge') AND b.status <> 'cancelled'`
    )
    .bind(p.id)
    .first<{ e: string | null }>();
  const from = Math.max(now.getTime(), last?.e ? fromSql(last.e).getTime() : 0);
  const unused = Math.min(days, Math.max(0, Math.ceil((fromSql(p.ends_at).getTime() - from) / DAY_MS)));
  return { cents: Math.min(left, Math.ceil((paid * unused) / days)), unused, coolingOff };
}

// ---- Stripe's own word: refunds and disputes -------------------------------------------------------------------------------

/** Closes what's left on a pass (one close per pass) and sets its status, in one batch. */
function closeStatements(db: D1Database, passId: number, status: 'refunded' | 'closed', reason: string, now: Date, actor: string | null = null) {
  return [
    db
      .prepare(
        `INSERT INTO class_pass_moves (pass_id, kind, credits, reason, actor, created_at)
         SELECT ?, 'close', -MAX(0, (SELECT COALESCE(SUM(credits), 0) FROM class_pass_moves WHERE pass_id = ?)), ?, ?, ?
          WHERE NOT EXISTS (SELECT 1 FROM class_pass_moves WHERE pass_id = ? AND kind = 'close')`
      )
      .bind(passId, passId, reason, actor, toSql(now), passId),
    db
      .prepare(
        `UPDATE class_passes SET status = ?, ${status === 'refunded' ? 'refunded_at' : 'closed_at'} = COALESCE(${status === 'refunded' ? 'refunded_at' : 'closed_at'}, ?)
          WHERE id = ? AND status IN ('active', 'refunding')`
      )
      .bind(status, toSql(now), passId),
  ];
}

/**
 * Stripe's charge.refunded for a pass's payment. Its running total can be stale (a redelivered snapshot, or counting a
 * refund that has since failed), so it decides nothing: Stripe's own list of the payment's refunds does, and only what
 * stands there (not failed or cancelled) counts.
 * - Ours in progress (refunding): recorded only if this attempt's refund stands (with no refusal read) or what stands in
 *   all covers it; then once, while refund_failed is still what was read, at what really went back (never less than
 *   ours); the holder is told that amount (when `send` is given). Otherwise nothing moves, for Check / Try again.
 * - Anything else: refunded_cents rises to what stands (never falls), a refunded pass's failure flag clears only when more
 *   stands than was counted (the refund was redone), and an active pass closes only when something really stands.
 * Stripe can't be asked: throws (the webhook answers 500 and Stripe sends it again). A key that may not read refunds (a
 * 4xx: missing permission, or revoked or rotated away): the event's own total is all there is. Outside a refund of ours
 * it is used the safe way (refunded_cents only rises, an active pass closes, the tax follows); a refund of ours waits for
 * Check. Either way the pass gets a note the admin shows (refund_note) and it is logged loudly. Returns false when the
 * payment isn't a pass's.
 */
export async function recordPassRefund(db: D1Database, paymentIntentId: string, refundedCents: number, now = new Date(), send?: PassSender): Promise<boolean> {
  const p = await passByPaymentIntent(db, paymentIntentId);
  if (!p) return false;
  if (!p.payment_intent_id) return true;
  const made = await listRefunds(p.payment_intent_id);
  if (made === 'refused') {
    console.error('[class-passes] STRIPE KEY CAN’T READ REFUNDS: a refund on a pass was taken from Stripe’s event; give the key refund read access', { passId: p.id });
    const note = 'Recorded from Stripe’s event: the site’s Stripe key can’t read refunds (check its permissions).';
    if (p.status === 'refunding') {
      await db.prepare('UPDATE class_passes SET refund_note = ? WHERE id = ?').bind(note.replace('Recorded from Stripe’s event', 'Not checked'), p.id).run();
      return true;
    }
    // Money went back (by Stripe's own event): an active pass closes, never the other way; refunded_cents only rises.
    const fallback = db
      .prepare('UPDATE class_passes SET refunded_cents = MAX(refunded_cents, ?), refund_note = ? WHERE id = ?')
      .bind(Math.max(0, refundedCents), note, p.id);
    if (p.status === 'active' && refundedCents > 0) await db.batch([fallback, ...closeStatements(db, p.id, 'refunded', 'refunded in Stripe', now)]);
    else await fallback.run();
    await syncPassTax(db, p.id);
    return true;
  }
  if (!made) throw new Error('Stripe could not be asked for the refunds on a pass');
  const stands = (r: StripeRefund) => !['failed', 'canceled'].includes(r.status);
  const live = made.filter(stands).reduce((n, r) => n + r.amount, 0);
  if (p.status === 'refunding') {
    const mine = made.some((r) => stands(r) && r.metadata?.class_pass_id === String(p.id) && r.metadata?.attempt === String(p.refund_attempt));
    if (!((mine && !p.refund_failed) || live >= p.refunded_cents + (p.refund_cents ?? 0))) {
      console.error('[class-passes] a refund event while ours is in progress that Stripe’s list doesn’t back; left for Check', { passId: p.id, eventTotal: refundedCents, live });
      return true;
    }
    const done = await db
      .prepare(
        `UPDATE class_passes SET status = 'refunded', refund_failed = 0, refunded_at = COALESCE(refunded_at, ?), refunded_cents = MAX(refunded_cents + refund_cents, ?)
          WHERE id = ? AND status = 'refunding' AND refund_attempt = ? AND refund_failed = ?`
      )
      .bind(toSql(now), live, p.id, p.refund_attempt, p.refund_failed)
      .run();
    if ((done.meta?.changes ?? 0) === 1 && send) {
      const cents = Math.max(p.refund_cents ?? 0, live - p.refunded_cents);
      await send(p.holder_email, passRefundEmail({ holderName: p.holder_name, passName: p.name, refundCents: cents, full: cents >= p.price_cents + p.tax_cents }), 'class_pass_refund').catch(() => false);
    }
    await syncPassTax(db, p.id);
    return true;
  }
  // What stands now, never below what was counted. A refunded pass's failure flag clears only when more stands than was
  // counted (refunded again by hand; redoing exactly the failed amount brings it back to equal: the admin's button clears that).
  const record = db
    .prepare(`UPDATE class_passes SET refunded_cents = MAX(refunded_cents, ?), refund_failed = CASE WHEN status = 'refunded' AND ? > refunded_cents THEN 0 ELSE refund_failed END WHERE id = ?`)
    .bind(live, live, p.id);
  if (p.status === 'active' && live > 0) {
    // closeStatements is idempotent, so a retry after a failure here simply does it all again.
    await db.batch([record, ...closeStatements(db, p.id, 'refunded', 'refunded in Stripe', now)]);
    console.error('[class-passes] a pass was refunded in Stripe: closed', { passId: p.id });
  } else {
    await record.run();
  }
  await syncPassTax(db, p.id);
  return true;
}

/**
 * Stripe's charge.refund.updated: a refund on a pass's payment failed or was cancelled after it was counted (a pending
 * refund that didn't go through). A refunded pass is flagged (refund_failed) and logged for the client to refund again by
 * hand; nothing is reopened, so nobody books against money that may still go back. On a pass still being refunded, only
 * the failure of its CURRENT attempt counts (`meta`: the refund's metadata, class_pass_id and attempt): it is marked
 * refused; an older attempt's failure is ignored, so it can't let Try again send while another attempt is in flight.
 * Returns false when the payment isn't a pass's.
 */
export async function recordPassRefundFailed(
  db: D1Database,
  paymentIntentId: string,
  meta?: Record<string, string> | null,
  now = new Date(),
  refund?: { id?: string; amount?: number }
): Promise<boolean> {
  const p = await passByPaymentIntent(db, paymentIntentId);
  if (!p) return false;
  if (p.status === 'refunding') {
    // Our refund's own current attempt failed: final, so it counts as refused (Try again moves to a new attempt). An older
    // attempt's failure, or a refund that isn't ours, changes nothing here.
    if (meta?.class_pass_id === String(p.id) && meta?.attempt === String(p.refund_attempt)) {
      await db
        .prepare(`UPDATE class_passes SET refund_failed = 1, refund_failed_at = ? WHERE id = ? AND status = 'refunding' AND refund_attempt = ? AND refund_failed = 0`)
        .bind(toSql(now), p.id, p.refund_attempt)
        .run();
    }
    return true;
  }
  // A refunded pass: our own refund of an earlier attempt failing late (the one Check already moved past to the attempt
  // that went through) changes nothing, or the client would be told to refund again by hand. Its current attempt failing,
  // or a refund that isn't ours (a dashboard one), is flagged.
  if (meta?.class_pass_id === String(p.id) && meta?.attempt !== String(p.refund_attempt)) return true;
  // Which refund, and how much, for the admin's "refund that again" (a dashboard refund without our metadata too).
  const ref = [refund?.id, typeof refund?.amount === 'number' ? `for $${(refund.amount / 100).toFixed(2)}` : null].filter(Boolean).join(' ') || null;
  await db.prepare(`UPDATE class_passes SET refund_failed = 1, refund_failed_ref = ? WHERE id = ? AND status = 'refunded'`).bind(ref, p.id).run();
  console.error('[class-passes] REFUND FAILED: a refund on a pass failed at Stripe after it was counted; refund it again in Stripe', { passId: p.id });
  return true;
}

/** Money came in for a purchase already cancelled: marked, so it is kept (never purged) and shown in the admin. */
export async function markPaidLate(db: D1Database, passId: number, now = new Date()): Promise<void> {
  await db.prepare(`UPDATE class_passes SET paid_late_at = COALESCE(paid_late_at, ?) WHERE id = ? AND status = 'cancelled'`).bind(toSql(now), passId).run();
}

export type DisputeState = 'open' | 'won' | 'lost' | 'closed';

/** A Stripe dispute's status as one of ours: lost, won, an inquiry closed (warning_closed), or still open. */
export function disputeState(stripeStatus: string | undefined, closed: boolean): DisputeState {
  if (stripeStatus === 'lost') return 'lost';
  if (stripeStatus === 'won') return 'won';
  if (closed || stripeStatus === 'warning_closed') return 'closed';
  return 'open';
}

/**
 * A bank dispute or inquiry on a pass's payment (charge.dispute.created / charge.dispute.closed), one row per dispute
 * id. While any is open the pass is frozen (passFrozen). A closed dispute never opens again, so a late or repeated
 * "created" can't freeze it once more. Lost (even when "created" already says so) closes the pass: what's left goes.
 * Returns false when the payment isn't a pass's.
 */
export async function recordPassDispute(
  db: D1Database,
  d: { disputeId: string; paymentIntentId: string; closed: boolean; stripeStatus?: string },
  now = new Date()
): Promise<boolean> {
  const p = await passByPaymentIntent(db, d.paymentIntentId);
  if (!p) return false;
  const state = disputeState(d.stripeStatus, d.closed);
  await db
    .prepare(
      `INSERT INTO class_pass_disputes (dispute_id, payment_intent_id, status, created_at, closed_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(dispute_id) DO UPDATE SET status = excluded.status, closed_at = excluded.closed_at
        WHERE class_pass_disputes.status = 'open' AND excluded.status <> 'open'`
    )
    .bind(d.disputeId, d.paymentIntentId, state, toSql(now), state === 'open' ? null : toSql(now))
    .run();
  const lost = await db
    .prepare(`SELECT 1 AS x FROM class_pass_disputes WHERE payment_intent_id = ? AND status = 'lost' LIMIT 1`)
    .bind(d.paymentIntentId)
    .first<{ x: number }>();
  if (lost) {
    await db.batch(closeStatements(db, p.id, 'closed', 'dispute lost', now));
    console.error('[class-passes] a dispute on a pass was lost: pass closed', { passId: p.id });
  } else if (state === 'open') {
    console.error('[class-passes] a pass’s payment is disputed: frozen until it closes', { passId: p.id });
  }
  return true;
}

// ---- Settling unpaid purchases and unsent passes ----------------------------------------------------------------------------

export interface StripeLookups {
  lookup: (pi: string) => Promise<{ status: string; metadata?: Record<string, string>; amount?: number } | 'missing' | null>;
  cancel: (pi: string) => Promise<boolean>;
  /** The current key's Stripe account and mode (lib/stripe.ts stripeAccount): a 404 means "gone" only under the purchase's own. */
  account?: () => Promise<string | null>;
}

/** An unpaid purchase asked about at Stripe is not asked again for this long, however many requests hit a limit. */
export const RECHECK_MINUTES = 5;
/** Part-way through 3-D Secure this long, a payment is stopped when a daily limit needs the room (a challenge takes minutes). */
export const ACTION_LIMIT_MINUTES = 30;

/**
 * Settles purchases left unpaid since `before` with Stripe, at most `limit` (one mailbox's only, with `mailbox`; only those
 * still counting toward the daily limits, with `since`): the ones never asked about first, then the least recently asked,
 * and none asked within RECHECK_MINUTES. Each is marked asked (checked_at) before Stripe is, so requests hitting a limit
 * move on through the list instead of re-asking the same ones. Paid if it went through for its amount (a lost webhook);
 * stopped if Stripe stopped it, if no payment was ever made, or if it is still waiting and Stripe confirms the cancel.
 * Part-way through 3-D Secure, it is left alone for ACTION_LIMIT_MINUTES. Unknown to Stripe: stopped only when the key
 * asking is the account and mode the payment was made under (stripe_account), else left. Processing, or another amount:
 * left (logged). Never throws.
 */
export async function settleUnpaidPasses(
  db: D1Database,
  send: PassSender,
  o: SendOpts & StripeLookups & { before: Date; limit: number; mailbox?: string; since?: Date }
): Promise<{ paid: number; stopped: number; asked: number }> {
  const now = o.now ?? new Date();
  const out = { paid: 0, stopped: 0, asked: 0 };
  const recheck = toSql(new Date(now.getTime() - RECHECK_MINUTES * 60_000));
  // The current account, asked once per run and only if a payment comes back missing.
  let current: Promise<string | null> | null = null;
  const account = () => (current ??= o.account ? o.account().catch(() => null) : Promise.resolve(null));
  const actionEnds = toSql(new Date(now.getTime() - ACTION_LIMIT_MINUTES * 60_000));
  try {
    const rows =
      (
        await db
          .prepare(
            `SELECT id, payment_intent_id AS pi, stripe_account AS acct, price_cents + tax_cents AS total, created_at FROM class_passes
              WHERE status = 'pending_payment' AND created_at < ? AND (checked_at IS NULL OR checked_at < ?)
                ${o.since ? 'AND created_at >= ?' : ''} ${o.mailbox ? 'AND mailbox_key = ?' : ''}
              ORDER BY checked_at IS NOT NULL, checked_at, id LIMIT ?`
          )
          .bind(...[toSql(o.before), recheck, ...(o.since ? [toSql(o.since)] : []), ...(o.mailbox ? [o.mailbox] : []), o.limit])
          .all<{ id: number; pi: string | null; acct: string | null; total: number; created_at: string }>()
      ).results ?? [];
    for (const r of rows) {
      // Marked first: another request hitting the limit now takes the next ones.
      const claimed = await db
        .prepare(`UPDATE class_passes SET checked_at = ? WHERE id = ? AND status = 'pending_payment' AND (checked_at IS NULL OR checked_at < ?)`)
        .bind(toSql(now), r.id, recheck)
        .run();
      if ((claimed.meta?.changes ?? 0) !== 1) continue;
      if (!r.pi) {
        if (await cancelPassPurchase(db, r.id, now)) out.stopped++;
        continue;
      }
      out.asked++;
      const pi = await o.lookup(r.pi).catch(() => null);
      // Stripe doesn't know it: gone only under the account and mode it was made in (a key for another account, or test
      // instead of live, 404s on every older payment); otherwise unknown, and left.
      if (pi === 'missing') {
        if ((await missingMeansGone(r.acct, account)) && (await cancelPassPurchase(db, r.id, now))) out.stopped++;
        continue;
      }
      if (!pi) continue;
      if (pi.status === 'canceled') {
        if (await cancelPassPurchase(db, r.id, now)) out.stopped++;
      } else if (pi.status === 'succeeded') {
        if (pi.metadata?.classPassId === String(r.id) && (pi.amount == null || pi.amount === r.total)) {
          if (await markPassPaid(db, r.id, send, { ...o, now })) out.paid++;
        } else console.error('[class-passes] an unpaid purchase’s payment went through for something else; left for a look', { passId: r.id });
      } else if (['requires_payment_method', 'requires_confirmation'].includes(pi.status) || (pi.status === 'requires_action' && r.created_at < actionEnds)) {
        if ((await o.cancel(r.pi).catch(() => false)) && (await cancelPassPurchase(db, r.id, now))) out.stopped++;
      }
    }
  } catch (err) {
    console.error('[class-passes] settling unpaid purchases failed', err instanceof Error ? err.message : err);
  }
  return out;
}

export interface PassDailyResult {
  paid: number;
  stopped: number;
  sent: number;
  failed: number;
}

/**
 * The daily job (custom-worker.js): purchases left unpaid for a day are settled with Stripe, and paid passes whose email
 * never went out are sent (a new code each time). Never throws.
 */
export async function classPassesDaily(db: D1Database, send: PassSender, o: SendOpts & StripeLookups): Promise<PassDailyResult> {
  const now = o.now ?? new Date();
  const settled = await settleUnpaidPasses(db, send, { ...o, now, before: new Date(now.getTime() - PENDING_HOURS * 3_600_000), limit: 100 });
  const out: PassDailyResult = { paid: settled.paid, stopped: settled.stopped, sent: 0, failed: 0 };
  try {
    // Tax records a payment or refund couldn't write (Stripe Tax down then): brought up to date.
    const tax =
      (
        await db
          .prepare(
            `SELECT id FROM class_passes WHERE tax_calculation_id IS NOT NULL AND status IN ('active', 'refunding', 'refunded', 'closed')
               AND (tax_transaction_id IS NULL OR refunded_cents > tax_reversed_cents)
             ORDER BY tax_checked_at IS NOT NULL, tax_checked_at, id LIMIT 50`
          )
          .all<{ id: number }>()
      ).results ?? [];
    // Least recently tried first, so one that keeps failing can't hold up the rest.
    for (const t of tax) {
      await db.prepare('UPDATE class_passes SET tax_checked_at = ? WHERE id = ?').bind(toSql(now), t.id).run();
      await syncPassTax(db, t.id, o.secretKey);
    }
    const unsent =
      (
        await db
          .prepare(`SELECT id FROM class_passes WHERE status = 'active' AND delivered_at IS NULL AND paid_at < ? ORDER BY id LIMIT 50`)
          .bind(toSql(new Date(now.getTime() - SENDING_STALE_MINUTES * 60_000)))
          .all<{ id: number }>()
      ).results ?? [];
    for (const u of unsent) {
      const r = await deliverPass(db, u.id, send, { ...o, now });
      if (r === 'sent') out.sent++;
      else if (r === 'failed' || r === 'no link') out.failed++;
    }
  } catch (err) {
    console.error('[class-passes] daily job failed', err instanceof Error ? err.message : err);
  }
  return out;
}
