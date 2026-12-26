// Automatic discounts (Admin → Discounts → Automatic; migration 0119; the maths in lib/checkout/auto-discount.ts): the
// shop's rules, which apply at checkout without a code. Like codes: optional start/end days (on the site's clock), total
// uses counted from PAID orders only (a refunded order still counts; like codes, two buyers paying at the very same moment
// can both take the last use), and an on/off switch. One rule of each kind may be on at a time (a unique index too), so "the best one applies" stays easy to explain. First order is not offered here yet: it is refunded
// after paying, in a later PR.
import { describeAuto, type AutoKind, type AutoRule } from './checkout/auto-discount';
import type { PublicOffer } from './checkout/offers';
import { localToUtc, toSql } from './zoned-time';

/** The kinds the owner can make now (first order comes with its refund, later). */
export const OFFERED_KINDS: readonly AutoKind[] = ['spend_percent', 'spend_amount', 'buy_get', 'first_order'];

export interface AutoDiscount extends AutoRule {
  startsAt: string | null;
  endsAt: string | null;
  maxUses: number | null;
  active: boolean;
  note: string;
  createdAt: string;
}

export interface AutoDiscountRow extends AutoDiscount {
  /** Paid orders that got it. */
  uses: number;
  /** In words, as buyers see it. */
  label: string;
}

type Row = Record<string, unknown>;
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const PAID_O = `o.status NOT IN ('pending_payment', 'cancelled')`;

function fromRow(r: Row): AutoDiscount {
  return {
    id: Number(r.id),
    kind: r.kind as AutoKind,
    value: Number(r.value),
    minOrderCents: num(r.min_order_cents),
    buyQty: num(r.buy_qty),
    menuId: num(r.menu_id),
    menuTitle: (r.menu_title as string | null) ?? null,
    startsAt: (r.starts_at as string | null) ?? null,
    endsAt: (r.ends_at as string | null) ?? null,
    maxUses: num(r.max_uses),
    active: Number(r.active) === 1,
    note: String(r.note ?? ''),
    createdAt: String(r.created_at ?? ''),
  };
}

// A first-order rule's uses are its refunds (first_order_claims, migrations/0122): it never sets orders.auto_discount_id.
const USES = `CASE WHEN a.kind = 'first_order' THEN (SELECT COUNT(*) FROM first_order_claims f WHERE f.rule_id = a.id AND f.state <> 'superseded')
  ELSE (SELECT COUNT(*) FROM orders o WHERE o.auto_discount_id = a.id AND ${PAID_O}) END`;
const SELECT = `SELECT a.*, m.title AS menu_title,
  ${USES} AS uses
  FROM auto_discounts a LEFT JOIN menus m ON m.id = a.menu_id`;
// The rules checkout and every product and cart page read: uses are counted only for a rule with a limit (migrations/
// 0120 indexes orders by rule), so a page view doesn't count every order for every rule.
const SELECT_ACTIVE = `SELECT a.*, m.title AS menu_title,
  CASE WHEN a.max_uses IS NULL THEN 0 ELSE ${USES} END AS uses
  FROM auto_discounts a LEFT JOIN menus m ON m.id = a.menu_id`;

/**
 * The rules that may apply now: on, within their days, not used up, and of a kind checkout applies. A site without the
 * table (migration 0119 not applied yet) has none.
 */
export async function activeRules(db: D1Database, now = new Date()): Promise<AutoRule[]> {
  const at = toSql(now);
  try {
    const { results } = await db
      .prepare(`${SELECT_ACTIVE} WHERE a.active = 1 AND (a.starts_at IS NULL OR a.starts_at <= ?) AND (a.ends_at IS NULL OR a.ends_at > ?) ORDER BY a.id`)
      .bind(at, at)
      .all<Row>();
    return (results ?? [])
      .filter((r) => r.max_uses === null || r.max_uses === undefined || Number(r.uses) < Number(r.max_uses))
      .map(fromRow)
      .filter((r) => OFFERED_KINDS.includes(r.kind));
  } catch {
    return [];
  }
}

export async function listRules(db: D1Database): Promise<AutoDiscountRow[]> {
  const { results } = await db.prepare(`${SELECT} ORDER BY a.active DESC, a.created_at DESC, a.id DESC`).all<Row>();
  return (results ?? []).map((r) => {
    const a = fromRow(r);
    return { ...a, uses: Number(r.uses ?? 0), label: describeAuto(a) };
  });
}

export interface RuleInput {
  kind: AutoKind;
  value: number;
  minOrderCents: number | null;
  buyQty: number | null;
  menuId: number | null;
  startsAt: string | null;
  endsAt: string | null;
  maxUses: number | null;
  note: string;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
function nextDay(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

/** Checks the owner's form. Start is the start of that day; end covers the whole of that day. */
export function cleanRule(body: unknown, tz: string): { ok: true; value: RuleInput } | { ok: false; error: string } {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const kind = b.kind as AutoKind;
  if (!OFFERED_KINDS.includes(kind)) return { ok: false, error: 'Pick what the discount does.' };
  let value = 0;
  if (kind === 'spend_percent' || kind === 'first_order') {
    value = Number(b.value);
    if (!Number.isInteger(value) || value < 1 || value > 90) return { ok: false, error: 'The percent is a whole number from 1 to 90.' };
  } else if (kind === 'spend_amount') {
    value = Math.round(Number(b.value) * 100);
    if (!Number.isFinite(value) || value < 1 || value > 1_000_000) return { ok: false, error: 'Enter the amount off in dollars, like 5.' };
  }
  let minOrderCents: number | null = null;
  if (b.minOrder !== '' && b.minOrder !== null && b.minOrder !== undefined) {
    minOrderCents = Math.round(Number(b.minOrder) * 100);
    if (!Number.isFinite(minOrderCents) || minOrderCents < 1 || minOrderCents > 10_000_000) return { ok: false, error: 'Enter the minimum order in dollars, or leave it empty.' };
  }
  // An amount off with no minimum would take it off every order, however small: ask for one.
  if (kind === 'spend_amount' && (minOrderCents === null || minOrderCents <= value)) return { ok: false, error: 'An amount off needs a minimum order above it (say, $5 off orders of $40 or more).' };
  let buyQty: number | null = null;
  let menuId: number | null = null;
  if (kind === 'buy_get') {
    buyQty = Number(b.buyQty);
    if (!Number.isInteger(buyQty) || buyQty < 1 || buyQty > 9) return { ok: false, error: 'Buy is a whole number from 1 to 9.' };
    if (b.menuId !== '' && b.menuId !== null && b.menuId !== undefined) {
      menuId = Number(b.menuId);
      if (!Number.isInteger(menuId) || menuId < 1) return { ok: false, error: 'Pick a menu, or all pieces.' };
    }
  }
  const day = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const startDay = day(b.startDay);
  const endDay = day(b.endDay);
  if ((startDay && !DAY.test(startDay)) || (endDay && !DAY.test(endDay))) return { ok: false, error: 'Pick the days from the calendar.' };
  if (startDay && endDay && endDay < startDay) return { ok: false, error: 'The last day is before the first day.' };
  const startsAt = startDay ? localToUtc(`${startDay}T00:00`, tz) : null;
  const endsAt = endDay ? localToUtc(`${nextDay(endDay)}T00:00`, tz) : null;
  if ((startDay && !startsAt) || (endDay && !endsAt)) return { ok: false, error: 'Pick the days from the calendar.' };
  let maxUses: number | null = null;
  if (b.maxUses !== '' && b.maxUses !== null && b.maxUses !== undefined) {
    maxUses = Number(b.maxUses);
    if (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > 1_000_000) return { ok: false, error: 'Uses is a whole number, or empty for no limit.' };
  }
  const note = typeof b.note === 'string' ? b.note.trim().slice(0, 200) : '';
  return { ok: true, value: { kind, value, minOrderCents, buyQty, menuId, startsAt: startsAt ? toSql(startsAt) : null, endsAt: endsAt ? toSql(endsAt) : null, maxUses, note } };
}

const ONE_ON = 'Another discount of this kind is on. Switch it off first: one of each kind at a time.';

/** The one-on index (migration 0119) refusing a second rule of a kind: two saves at the same moment. */
const isOneOnClash = (err: unknown) => /UNIQUE constraint failed/i.test(err instanceof Error ? err.message : String(err));

async function kindIsOn(db: D1Database, kind: AutoKind, except: number | null): Promise<boolean> {
  const r = await db.prepare('SELECT 1 FROM auto_discounts WHERE kind = ? AND active = 1 AND id IS NOT ? LIMIT 1').bind(kind, except).first();
  return !!r;
}

/** Makes a rule, switched on. Refused while another of its kind is on, or for a menu that doesn't exist. */
export async function createRule(db: D1Database, v: RuleInput): Promise<{ ok: true; id: number } | { ok: false; error: string }> {
  if (await kindIsOn(db, v.kind, null)) return { ok: false, error: ONE_ON };
  if (v.menuId !== null && !(await db.prepare('SELECT 1 FROM menus WHERE id = ?').bind(v.menuId).first())) return { ok: false, error: 'Pick a menu, or all pieces.' };
  try {
    const r = await db
      .prepare(
        `INSERT INTO auto_discounts (kind, value, min_order_cents, buy_qty, menu_id, starts_at, ends_at, max_uses, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`
      )
      .bind(v.kind, v.value, v.minOrderCents, v.buyQty, v.menuId, v.startsAt, v.endsAt, v.maxUses, v.note)
      .first<{ id: number }>();
    return { ok: true, id: r!.id };
  } catch (err) {
    // Another of its kind switched on at the same moment: the one-on index refused this one.
    if (isOneOnClash(err)) return { ok: false, error: ONE_ON };
    throw err;
  }
}

/** Switches a rule on or off. On is refused while another of its kind is on. */
export async function setRuleActive(db: D1Database, id: number, active: boolean): Promise<'ok' | 'not_found' | 'one_on'> {
  const r = await db.prepare('SELECT kind FROM auto_discounts WHERE id = ?').bind(id).first<{ kind: AutoKind }>();
  if (!r) return 'not_found';
  if (active && (await kindIsOn(db, r.kind, id))) return 'one_on';
  try {
    await db.prepare('UPDATE auto_discounts SET active = ? WHERE id = ?').bind(active ? 1 : 0, id).run();
  } catch (err) {
    if (isOneOnClash(err)) return 'one_on';
    throw err;
  }
  return 'ok';
}

/**
 * Deletes a rule no order has used; one that was used is switched off instead, so its uses stay counted (past orders keep
 * their own words either way: orders.auto_discount_label).
 */
export async function deleteRule(db: D1Database, id: number): Promise<'deleted' | 'switched_off' | 'not_found'> {
  // Check references in the delete statement so checkout cannot save an offer between the check and deletion.
  const removed = await db
    .prepare(
      `DELETE FROM auto_discounts WHERE id = ?
       AND NOT EXISTS (SELECT 1 FROM orders WHERE auto_discount_id = ? OR first_order_rule_id = ?)
       AND NOT EXISTS (SELECT 1 FROM first_order_claims WHERE rule_id = ?)`
    )
    .bind(id, id, id, id)
    .run();
  if (removed.meta.changes) return 'deleted';
  const disabled = await db.prepare('UPDATE auto_discounts SET active = 0 WHERE id = ?').bind(id).run();
  return disabled.meta.changes ? 'switched_off' : 'not_found';
}

export { ONE_ON as ONE_ON_MESSAGE };

/**
 * The shop's automatic discounts as buyers may see them (lib/checkout/offers.ts): the rules that apply now, with their
 * words and limits only. A buy X get 1 on one menu is shown only while that menu is the current one, with its public
 * pieces (shown, not private, not archived).
 */
export async function publicOffers(db: D1Database, now = new Date()): Promise<PublicOffer[]> {
  const out: PublicOffer[] = [];
  for (const r of await activeRules(db, now)) {
    if (r.kind === 'first_order') continue;
    let pieceIds: number[] | null = null;
    if (r.kind === 'buy_get' && r.menuId !== null) {
      // Only on the current menu: a draft's name and pieces stay private until it goes out; a past menu's can't be bought.
      const menu = await db.prepare('SELECT status FROM menus WHERE id = ?').bind(r.menuId).first<{ status: string }>().catch(() => null);
      if (menu?.status !== 'current') continue;
      const { results } = await db
        .prepare('SELECT id FROM products WHERE menu_id = ? AND visible = 1 AND archived_at IS NULL AND private_token IS NULL')
        .bind(r.menuId)
        .all<{ id: number }>()
        .catch(() => ({ results: [] as { id: number }[] }));
      pieceIds = (results ?? []).map((x) => Number(x.id));
    }
    out.push({ kind: r.kind, value: r.value, minOrderCents: r.minOrderCents, buyQty: r.buyQty, pieceIds, ...(pieceIds ? { menuTitle: r.menuTitle ?? null } : {}), label: describeAuto(r) });
  }
  return out;
}

/**
 * The first-order rule in force now, for the line buyers see before paying and for Pay to keep on the order (lib/checkout/
 * first-order.ts). Its percent and minimum only: whether an address has bought before is never looked at here.
 */
export async function firstOrderRule(db: D1Database, now = new Date()): Promise<{ id: number; percent: number; minOrderCents: number | null } | null> {
  const r = (await activeRules(db, now)).find((x) => x.kind === 'first_order');
  return r ? { id: r.id, percent: r.value, minOrderCents: r.minOrderCents } : null;
}
