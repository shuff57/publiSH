// Discount codes (Admin → Discounts): the rules a code must pass at checkout, and the owner's list.
// Decided 2026-12-09: percent off, amount off or free shipping; optional start/end days (on the site's
// clock), total uses, once per customer and a minimum order. Uses are counted from PAID orders only
// (a checkout that is never paid uses nothing up; a refunded order still counts). Two buyers paying at
// the same moment can both get the last use: the owner can see and raise the limit.
import { describeDiscount, discountOff, normalizeCode, type AppliedDiscount, type DiscountKind } from './checkout/discount';
import { normalizeEmail } from './customers';
import { localToUtc, toSql } from './zoned-time';

export interface DiscountCode {
  id: number;
  code: string;
  kind: DiscountKind;
  /** Percent (1-100), cents (amount off) or 0 (free shipping). */
  value: number;
  /** UTC, 'YYYY-MM-DD HH:MM:SS'; null = no limit. */
  startsAt: string | null;
  endsAt: string | null;
  maxUses: number | null;
  oncePerCustomer: boolean;
  minOrderCents: number | null;
  active: boolean;
  note: string;
  createdAt: string;
}

export interface DiscountRow extends DiscountCode {
  /** Paid orders that used it. */
  uses: number;
}

type Row = Record<string, unknown>;

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

export function fromRow(r: Row): DiscountCode {
  return {
    id: Number(r.id),
    code: String(r.code),
    kind: r.kind as DiscountKind,
    value: Number(r.value),
    startsAt: (r.starts_at as string | null) ?? null,
    endsAt: (r.ends_at as string | null) ?? null,
    maxUses: num(r.max_uses),
    oncePerCustomer: Number(r.once_per_customer) === 1,
    minOrderCents: num(r.min_order_cents),
    active: Number(r.active) === 1,
    note: String(r.note ?? ''),
    createdAt: String(r.created_at ?? ''),
  };
}

/** Orders that count as a use: paid, now or before (refunds still count). */
const PAID = `status NOT IN ('pending_payment', 'cancelled')`;
const PAID_O = `o.status NOT IN ('pending_payment', 'cancelled')`;

export async function getCode(db: D1Database, code: string): Promise<DiscountCode | null> {
  const r = await db.prepare('SELECT * FROM discount_codes WHERE code = ?').bind(code).first<Row>();
  return r ? fromRow(r) : null;
}

export async function usesOf(db: D1Database, code: string): Promise<number> {
  const r = await db.prepare(`SELECT COUNT(*) AS n FROM orders WHERE discount_code = ? AND ${PAID}`).bind(code).first<{ n: number }>();
  return Number(r?.n ?? 0);
}

async function usedBy(db: D1Database, code: string, email: string): Promise<boolean> {
  const r = await db
    .prepare(`SELECT 1 FROM orders o JOIN customers c ON c.id = o.customer_id WHERE o.discount_code = ? AND lower(c.email) = ? AND ${PAID_O} LIMIT 1`)
    .bind(code, email)
    .first();
  return !!r;
}

const usd = (cents: number) => `$${(cents / 100).toFixed(2).replace(/\.00$/, '')}`;

/** The pure checks: is the code on, within its days, and is the order big enough. Null when it passes. */
export function codeProblem(c: DiscountCode, subtotalCents: number, now: Date): string | null {
  const at = toSql(now);
  if (!c.active) return 'That code is not active.';
  if (c.startsAt && at < c.startsAt) return 'That code is not active yet.';
  if (c.endsAt && at >= c.endsAt) return 'That code has ended.';
  if (c.minOrderCents && subtotalCents < c.minOrderCents) return `That code needs an order of ${usd(c.minOrderCents)} or more.`;
  return null;
}

export type CodeResult = { ok: true; applied: AppliedDiscount } | { ok: false; error: string };

/**
 * Whether a code works for this order, and what it takes off. `email` is checked only when given (the
 * preview may not know it yet; the checkout always does).
 */
export async function evaluateCode(db: D1Database, raw: unknown, order: { subtotalCents: number; email?: string | null; now?: Date }): Promise<CodeResult> {
  const code = normalizeCode(raw);
  const unknown = { ok: false as const, error: 'That code does not work. Check the spelling.' };
  if (!code) return unknown;
  const c = await getCode(db, code);
  if (!c) return unknown;
  const problem = codeProblem(c, order.subtotalCents, order.now ?? new Date());
  if (problem) return { ok: false, error: problem };
  if (c.maxUses !== null && (await usesOf(db, code)) >= c.maxUses) return { ok: false, error: 'That code has been used up.' };
  if (c.oncePerCustomer && order.email) {
    const email = normalizeEmail(order.email);
    if (email && (await usedBy(db, code, email))) return { ok: false, error: 'That code has already been used with this email.' };
  }
  return {
    ok: true,
    applied: {
      code,
      kind: c.kind,
      discountCents: discountOff(c.kind, c.value, order.subtotalCents),
      freeShipping: c.kind === 'shipping',
      label: describeDiscount(c.kind, c.value),
    },
  };
}

// ── The owner's list ───────────────────────────────────────────────────────────────────────

export async function listCodes(db: D1Database): Promise<DiscountRow[]> {
  const { results } = await db
    .prepare(`SELECT d.*, (SELECT COUNT(*) FROM orders o WHERE o.discount_code = d.code AND ${PAID_O}) AS uses FROM discount_codes d ORDER BY d.active DESC, d.created_at DESC, d.id DESC`)
    .all<Row>();
  return (results ?? []).map((r) => ({ ...fromRow(r), uses: Number(r.uses ?? 0) }));
}

export interface CodeInput {
  code: string;
  kind: DiscountKind;
  value: number;
  /** Days on the site's clock, 'YYYY-MM-DD', or ''. */
  startDay: string;
  endDay: string;
  maxUses: number | null;
  oncePerCustomer: boolean;
  minOrderCents: number | null;
  note: string;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The next calendar day, 'YYYY-MM-DD'. */
function nextDay(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

/** Checks the owner's form. Start is the start of that day; end covers the whole of that day. */
export function cleanCode(body: unknown, tz: string): { ok: true; value: CodeInput & { startsAt: string | null; endsAt: string | null } } | { ok: false; error: string } {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const code = normalizeCode(b.code);
  if (!code) return { ok: false, error: 'A code is 3 to 30 letters, numbers, - or _, like SPRING15.' };
  const kind = b.kind;
  if (kind !== 'percent' && kind !== 'amount' && kind !== 'shipping') return { ok: false, error: 'Pick what the code does.' };
  let value = 0;
  if (kind === 'percent') {
    value = Math.round(Number(b.value));
    if (!Number.isFinite(value) || value < 1 || value > 100) return { ok: false, error: 'The percent is a whole number from 1 to 100.' };
  } else if (kind === 'amount') {
    value = Math.round(Number(b.value) * 100);
    if (!Number.isFinite(value) || value < 1 || value > 1_000_000) return { ok: false, error: 'Enter the amount off in dollars, like 10.' };
  }
  const day = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const startDay = day(b.startDay);
  const endDay = day(b.endDay);
  if ((startDay && !DAY.test(startDay)) || (endDay && !DAY.test(endDay))) return { ok: false, error: 'Pick the days from the calendar.' };
  if (startDay && endDay && endDay < startDay) return { ok: false, error: 'The last day is before the first day.' };
  const startsAt = startDay ? localToUtc(`${startDay}T00:00`, tz) : null;
  const endsAt = endDay ? localToUtc(`${nextDay(endDay)}T00:00`, tz) : null;
  if ((startDay && !startsAt) || (endDay && !endsAt)) return { ok: false, error: 'Pick the days from the calendar.' };
  const whole = (v: unknown, max: number) => {
    if (v === '' || v === null || v === undefined) return null;
    const n = Number(v);
    return Number.isInteger(n) && n >= 1 && n <= max ? n : NaN;
  };
  const maxUses = whole(b.maxUses, 1_000_000);
  if (Number.isNaN(maxUses)) return { ok: false, error: 'Uses is a whole number, or empty for no limit.' };
  let minOrderCents: number | null = null;
  if (b.minOrder !== '' && b.minOrder !== null && b.minOrder !== undefined) {
    minOrderCents = Math.round(Number(b.minOrder) * 100);
    if (!Number.isFinite(minOrderCents) || minOrderCents < 1 || minOrderCents > 10_000_000) return { ok: false, error: 'Enter the minimum order in dollars, or leave it empty.' };
  }
  const note = typeof b.note === 'string' ? b.note.trim().slice(0, 200) : '';
  return {
    ok: true,
    value: {
      code,
      kind,
      value,
      startDay,
      endDay,
      startsAt: startsAt ? toSql(startsAt) : null,
      endsAt: endsAt ? toSql(endsAt) : null,
      maxUses,
      oncePerCustomer: b.oncePerCustomer === true,
      minOrderCents,
      note,
    },
  };
}

/** A new code. False when that code already exists. */
export async function createCode(db: D1Database, c: CodeInput & { startsAt: string | null; endsAt: string | null }): Promise<boolean> {
  const r = await db
    .prepare(
      `INSERT INTO discount_codes (code, kind, value, starts_at, ends_at, max_uses, once_per_customer, min_order_cents, note)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (code) DO NOTHING`
    )
    .bind(c.code, c.kind, c.value, c.startsAt, c.endsAt, c.maxUses, c.oncePerCustomer ? 1 : 0, c.minOrderCents, c.note)
    .run();
  return r.meta.changes === 1;
}

/** On or off. A code is never deleted once an order used it (its orders keep the name). */
export async function setActive(db: D1Database, id: number, active: boolean): Promise<boolean> {
  const r = await db.prepare('UPDATE discount_codes SET active = ? WHERE id = ?').bind(active ? 1 : 0, id).run();
  return r.meta.changes === 1;
}

/** Deletes a code no order has used. */
export async function deleteUnusedCode(db: D1Database, id: number): Promise<'deleted' | 'used' | 'missing'> {
  const c = await db.prepare('SELECT code FROM discount_codes WHERE id = ?').bind(id).first<{ code: string }>();
  if (!c) return 'missing';
  const any = await db.prepare('SELECT 1 FROM orders WHERE discount_code = ? LIMIT 1').bind(c.code).first();
  if (any) return 'used';
  await db.prepare('DELETE FROM discount_codes WHERE id = ?').bind(id).run();
  return 'deleted';
}
