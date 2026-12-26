// Server-side catalog access: menus, pieces (rows in `products`) and shop settings.
// Pages call these with getD1(); the admin API uses the save/delete functions.
import { parseJsonField } from './utils';
import { ACCENT_PRESETS } from './catalog-types';
import type {
  Course,
  Finish,
  Menu,
  MenuStatus,
  MenuView,
  Personalization,
  Piece,
  ShopSettings,
  SizeOption,
  Stock,
  StockKind,
} from './catalog-types';
import type { MenuInput, PieceInput } from './catalog-validate';

type Row = Record<string, unknown>;

/** JSON list column, tolerating NULL or anything that is not a list. */
function jsonList<T>(v: unknown): T[] {
  const parsed = parseJsonField<unknown>((v as string | null) ?? null);
  return Array.isArray(parsed) ? (parsed as T[]) : [];
}

const PIECE_COLUMNS = `id, slug, name, menu_id, course, short, description, material, care, price, was_price, images,
  finishes, size_options, note, quick_facts, option1_name, option2_name, personalization, stock_kind, stock_qty, stock_total, lead_days, visible, position`;

// ── Row mapping ──────────────────────────────────────────────────────────────

function toStock(row: Row): Stock {
  const kind = row.stock_kind as StockKind;
  const qty = Math.max(0, Number(row.stock_qty ?? 0));
  if (kind === 'limited') return { kind, total: Math.max(qty, Number(row.stock_total ?? qty)), remaining: qty };
  if (kind === 'in-stock') return { kind, qty };
  return { kind: 'made-to-order', leadDays: Number(row.lead_days ?? 7) };
}

export function rowToPiece(row: Row): Piece {
  const perso = parseJsonField<Personalization | null>((row.personalization as string | null) ?? null);
  return {
    id: row.id as number,
    slug: row.slug as string,
    name: row.name as string,
    menuId: (row.menu_id as number | null) ?? null,
    course: (row.course as string | null) ?? '',
    short: (row.short as string | null) ?? '',
    story: (row.description as string | null) ?? '',
    material: (row.material as string | null) ?? '',
    care: (row.care as string | null) ?? '',
    price: Number(row.price),
    wasPrice: row.was_price == null ? null : Number(row.was_price),
    images: jsonList<string>(row.images),
    finishes: jsonList<Finish>(row.finishes),
    sizes: jsonList<SizeOption>(row.size_options),
    note: (row.note as string | null) ?? '',
    quickFacts: jsonList<string>(row.quick_facts),
    optionNames: { first: String(row.option1_name ?? ''), second: String(row.option2_name ?? '') },
    personalization: perso && typeof perso === 'object' && !Array.isArray(perso) ? perso : null,
    stock: toStock(row),
    visible: Boolean(row.visible),
    position: Number(row.position ?? 0),
  };
}

export function rowToMenu(row: Row): Menu {
  return {
    id: row.id as number,
    slug: row.slug as string,
    title: row.title as string,
    served: (row.served as string) ?? '',
    status: row.status as MenuStatus,
    accent: (row.accent as string) ?? '#6F9180',
    note: (row.note as string) ?? '',
    cover: (row.cover as string | null) ?? null,
    courses: jsonList<string>(row.courses),
  };
}

/** Group pieces into the menu's course order. Pieces in an unknown course go last. */
export function groupCourses(menu: Menu, pieces: Piece[]): Course[] {
  const names = [...menu.courses];
  for (const p of pieces) if (p.course && !names.includes(p.course)) names.push(p.course);
  const courses = names.map((name) => ({ name, pieces: pieces.filter((p) => p.course === name) }));
  const loose = pieces.filter((p) => !p.course);
  if (loose.length) courses.push({ name: 'More', pieces: loose });
  return courses.filter((c) => c.pieces.length > 0);
}

// ── Shop reads ───────────────────────────────────────────────────────────────

async function piecesForMenu(db: D1Database, menuId: number, includeHidden = false): Promise<Piece[]> {
  const { results } = await db
    .prepare(
      `SELECT ${PIECE_COLUMNS} FROM products
       WHERE menu_id = ? AND archived_at IS NULL ${includeHidden ? '' : 'AND visible = 1'}
       ORDER BY position, id`
    )
    .bind(menuId)
    .all<Row>();
  return results.map(rowToPiece);
}

async function viewOf(db: D1Database, menu: Menu, includeHidden = false): Promise<MenuView> {
  const pieces = await piecesForMenu(db, menu.id, includeHidden);
  const courses = groupCourses(menu, pieces);
  return { menu, courses, pieces: courses.flatMap((c) => c.pieces) };
}

export async function getCurrentMenuView(db: D1Database): Promise<MenuView | null> {
  const row = await db.prepare(`SELECT * FROM menus WHERE status = 'current'`).first<Row>();
  return row ? viewOf(db, rowToMenu(row)) : null;
}

/** A public menu (current or past) by slug. Drafts are not public. */
export async function getMenuView(db: D1Database, slug: string): Promise<MenuView | null> {
  const row = await db.prepare(`SELECT * FROM menus WHERE slug = ? AND status != 'draft'`).bind(slug).first<Row>();
  return row ? viewOf(db, rowToMenu(row)) : null;
}

/** Public menus with their visible piece counts, current first, then newest past menus. */
export async function listPublicMenus(db: D1Database): Promise<(Menu & { pieceCount: number })[]> {
  const { results } = await db
    .prepare(
      `SELECT m.*, (SELECT COUNT(*) FROM products p
                    WHERE p.menu_id = m.id AND p.visible = 1 AND p.archived_at IS NULL) AS piece_count
       FROM menus m WHERE m.status != 'draft'
       ORDER BY (m.status = 'current') DESC, m.id DESC`
    )
    .all<Row>();
  return results.map((r) => ({ ...rowToMenu(r), pieceCount: Number(r.piece_count) }));
}

/** A visible piece and its menu. Pieces on draft menus are not public. */
export async function getPublicPiece(
  db: D1Database,
  slug: string
): Promise<{ piece: Piece; menu: Menu; others: Piece[] } | null> {
  const row = await db
    .prepare(`SELECT ${PIECE_COLUMNS} FROM products WHERE slug = ? AND visible = 1 AND archived_at IS NULL`)
    .bind(slug)
    .first<Row>();
  if (!row) return null;
  const piece = rowToPiece(row);
  if (piece.menuId === null) return null;
  const menuRow = await db.prepare(`SELECT * FROM menus WHERE id = ? AND status != 'draft'`).bind(piece.menuId).first<Row>();
  if (!menuRow) return null;
  const menu = rowToMenu(menuRow);
  const others = (await piecesForMenu(db, menu.id)).filter((p) => p.id !== piece.id).slice(0, 3);
  return { piece, menu, others };
}

export async function getSettings(db: D1Database): Promise<ShopSettings> {
  const row = await db.prepare('SELECT * FROM shop_settings WHERE id = 1').first<Row>();
  return {
    shippingFlat: Number(row?.shipping_flat ?? 8),
    freeShippingOver: row?.free_shipping_over == null ? null : Number(row.free_shipping_over),
    pickupEnabled: row ? Boolean(row.pickup_enabled) : true,
    pickupNote: (row?.pickup_note as string) ?? '',
    makerEmail: (row?.maker_email as string | null) ?? null,
    pickupDetails: (row?.pickup_details as string) ?? '',
    salesCountMin: Number(row?.sales_count_min ?? 10),
  };
}

/** Pieces for checkout, with whether each one's menu is the current menu. Hidden and archived pieces are left out. */
export async function getPiecesForCheckout(
  db: D1Database,
  ids: number[]
): Promise<Map<number, { piece: Piece; onCurrentMenu: boolean; privateToken: string | null; privateExpiresAt: string | null }>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map();
  const { results } = await db
    .prepare(
      `SELECT ${PIECE_COLUMNS.replace(/(^|,\s*)(\w+)/g, '$1p.$2')}, (m.status = 'current') AS on_current,
              p.private_token, p.private_expires_at
       FROM products p LEFT JOIN menus m ON m.id = p.menu_id
       WHERE p.id IN (${unique.map(() => '?').join(',')}) AND p.visible = 1 AND p.archived_at IS NULL`
    )
    .bind(...unique)
    .all<Row>();
  return new Map(
    results.map((r) => [
      r.id as number,
      {
        piece: rowToPiece(r),
        onCurrentMenu: Boolean(r.on_current),
        privateToken: (r.private_token as string | null) ?? null,
        privateExpiresAt: (r.private_expires_at as string | null) ?? null,
      },
    ])
  );
}

// ── Admin reads ──────────────────────────────────────────────────────────────

export async function listAllMenus(db: D1Database): Promise<(Menu & { pieceCount: number })[]> {
  const { results } = await db
    .prepare(
      `SELECT m.*, (SELECT COUNT(*) FROM products p WHERE p.menu_id = m.id AND p.archived_at IS NULL) AS piece_count
       FROM menus m
       ORDER BY CASE m.status WHEN 'current' THEN 0 WHEN 'draft' THEN 1 ELSE 2 END, m.id DESC`
    )
    .all<Row>();
  return results.map((r) => ({ ...rowToMenu(r), pieceCount: Number(r.piece_count) }));
}

export async function getMenuById(db: D1Database, id: number): Promise<Menu | null> {
  const row = await db.prepare('SELECT * FROM menus WHERE id = ?').bind(id).first<Row>();
  return row ? rowToMenu(row) : null;
}

/** Every menu with all its pieces (hidden ones too), for the admin home. */
export async function adminMenuViews(db: D1Database): Promise<MenuView[]> {
  const menus = await listAllMenus(db);
  return Promise.all(menus.map((m) => viewOf(db, m, true)));
}

/** Pieces not on any menu (e.g. a menu was deleted). Private listings live in Admin → Custom instead. */
export async function listLoosePieces(db: D1Database): Promise<Piece[]> {
  const { results } = await db
    .prepare(`SELECT ${PIECE_COLUMNS} FROM products WHERE menu_id IS NULL AND private_token IS NULL AND archived_at IS NULL ORDER BY id DESC`)
    .all<Row>();
  return results.map(rowToPiece);
}

export async function getPieceById(db: D1Database, id: number): Promise<Piece | null> {
  const row = await db
    .prepare(`SELECT ${PIECE_COLUMNS} FROM products WHERE id = ? AND archived_at IS NULL`)
    .bind(id)
    .first<Row>();
  return row ? rowToPiece(row) : null;
}

// ── Admin writes ─────────────────────────────────────────────────────────────

export function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '') // accents
      .replace(/['’]/g, '') // "Valentine's" -> "valentines"
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'piece'
  );
}

async function uniqueSlug(db: D1Database, table: 'products' | 'menus', base: string, exceptId?: number): Promise<string> {
  for (let n = 1; n < 100; n++) {
    const slug = n === 1 ? base : `${base}-${n}`;
    const hit = await db
      .prepare(`SELECT id FROM ${table} WHERE slug = ?${exceptId ? ' AND id != ?' : ''}`)
      .bind(...(exceptId ? [slug, exceptId] : [slug]))
      .first<{ id: number }>();
    if (!hit) return slug;
  }
  return `${base}-${Date.now()}`;
}

function stockColumns(stock: PieceInput['stock']) {
  switch (stock.kind) {
    case 'limited':
      return { stock_kind: 'limited', stock_qty: stock.remaining, stock_total: stock.total, lead_days: null };
    case 'in-stock':
      return { stock_kind: 'in-stock', stock_qty: stock.qty, stock_total: null, lead_days: null };
    default:
      return { stock_kind: 'made-to-order', stock_qty: 0, stock_total: null, lead_days: stock.leadDays };
  }
}

type SaleFields = Pick<Piece, 'price' | 'stock' | 'visible'>;
const matchesSaleFields = `price = ? AND visible = ? AND stock_kind = ?
      AND (stock_kind = 'made-to-order' OR COALESCE(stock_qty, 0) = ?)
      AND (stock_kind != 'limited' OR MAX(COALESCE(stock_total, stock_qty, 0), COALESCE(stock_qty, 0)) = ?)
      AND (stock_kind != 'made-to-order' OR COALESCE(lead_days, 7) = ?)`;

function saleFieldValues(previous: SaleFields) {
  const stock = stockColumns(previous.stock);
  return [previous.price, Number(previous.visible), stock.stock_kind, stock.stock_qty, stock.stock_total, stock.lead_days];
}

// Limit quick edits to the values on screen. A sale or another admin can change
// the stock between loading the form and saving it, so compare in the UPDATE.
export async function savePriceAndStock(
  db: D1Database, id: number, input: Pick<Piece, 'price' | 'stock'>, previous: SaleFields
) {
  const next = stockColumns(input.stock);
  const result = await db.prepare(`UPDATE products SET price = ?, stock_kind = ?, stock_qty = ?,
      stock_total = ?, lead_days = ?, updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND archived_at IS NULL AND ${matchesSaleFields}`)
    .bind(input.price, next.stock_kind, next.stock_qty, next.stock_total, next.lead_days, id, ...saleFieldValues(previous))
    .run();
  return result.meta.changes === 1;
}

/** A piece saved under a course its menu does not list yet adds that course at the end. */
async function ensureCourse(db: D1Database, menuId: number | null, course: string): Promise<void> {
  if (!menuId || !course) return;
  const menu = await getMenuById(db, menuId);
  if (!menu || menu.courses.some((c) => c.toLowerCase() === course.toLowerCase())) return;
  await db
    .prepare('UPDATE menus SET courses = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
    .bind(JSON.stringify([...menu.courses, course]), menuId)
    .run();
}

/** Create or update a piece. A guarded update returns null if its sale fields changed. */
export function savePiece(db: D1Database, input: PieceInput, id?: number): Promise<number>;
export function savePiece(db: D1Database, input: PieceInput, id: number, previous: SaleFields): Promise<number | null>;
export async function savePiece(db: D1Database, input: PieceInput, id?: number, previous?: SaleFields): Promise<number | null> {
  await ensureCourse(db, input.menuId, input.course);
  const s = stockColumns(input.stock);
  const values = [
    input.name,
    input.menuId,
    input.course,
    input.short,
    input.story,
    input.material,
    input.care,
    input.price,
    JSON.stringify(input.images),
    JSON.stringify(input.finishes),
    JSON.stringify(input.sizes),
    input.optionNames?.first ?? '',
    input.optionNames?.second ?? '',
    input.personalization ? JSON.stringify(input.personalization) : null,
    s.stock_kind,
    s.stock_qty,
    s.stock_total,
    s.lead_days,
    input.visible ? 1 : 0,
  ];
  const cols = `name = ?, menu_id = ?, course = ?, short = ?, description = ?, material = ?, care = ?, price = ?,
    images = ?, finishes = ?, size_options = ?, option1_name = ?, option2_name = ?, personalization = ?, stock_kind = ?, stock_qty = ?,
    stock_total = ?, lead_days = ?, visible = ?`;
  // Only a drop store's form sends these; a save without them leaves them as they are.
  // The same for the "was" price: an import or a private listing never takes one away.
  const extra: [string, string | number | null][] = [
    ...(input.note === undefined ? [] : [['note', input.note] as [string, string]]),
    ...(input.quickFacts === undefined ? [] : [['quick_facts', JSON.stringify(input.quickFacts)] as [string, string]]),
    ...(input.wasPrice === undefined ? [] : [['was_price', input.wasPrice] as [string, number | null]]),
  ];

  if (id) {
    const result = await db.prepare(`UPDATE products SET ${cols}${extra.map(([c]) => `, ${c} = ?`).join('')}, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?${previous ? ' AND archived_at IS NULL AND ' + matchesSaleFields : ''}`)
      .bind(...values, ...extra.map(([, v]) => v), id, ...(previous ? saleFieldValues(previous) : []))
      .run();
    return previous && !result.meta.changes ? null : id;
  }

  const slug = await uniqueSlug(db, 'products', slugify(input.name));
  const pos = await db
    .prepare('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM products WHERE menu_id IS ?')
    .bind(input.menuId)
    .first<{ p: number }>();
  const row = await db
    .prepare(
      `INSERT INTO products (slug, name, menu_id, course, short, description, material, care, price, images,
         finishes, size_options, option1_name, option2_name, personalization, stock_kind, stock_qty, stock_total, lead_days, visible, position${extra.map(([c]) => `, ${c}`).join('')})
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?${', ?'.repeat(extra.length)}) RETURNING id`
    )
    .bind(slug, ...values, pos?.p ?? 0, ...extra.map(([, v]) => v))
    .first<{ id: number }>();
  return row!.id;
}

/**
 * Remove a piece from the shop. Archived, not deleted, so past orders that point at it
 * keep their line items.
 */
export async function archivePiece(db: D1Database, id: number): Promise<void> {
  await db
    .prepare('UPDATE products SET archived_at = CURRENT_TIMESTAMP, visible = 0, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
    .bind(id)
    .run();
}

/** Save the order of pieces on a menu. `ids` is the full new order. */
export async function reorderPieces(db: D1Database, menuId: number, ids: number[]): Promise<void> {
  await db.batch(
    ids.map((pid, i) =>
      db.prepare('UPDATE products SET position = ? WHERE id = ? AND menu_id = ?').bind(i, pid, menuId)
    )
  );
}

/** Create or update a menu. Making a menu current retires the previous current menu. */
export async function saveMenu(db: D1Database, input: MenuInput, id?: number): Promise<number> {
  const retire =
    input.status === 'current'
      ? [db.prepare(`UPDATE menus SET status = 'past', updated_at = CURRENT_TIMESTAMP WHERE status = 'current' AND id IS NOT ?`).bind(id ?? null)]
      : [];
  const values = [input.title, input.served, input.status, input.accent, input.note, input.cover, JSON.stringify(input.courses)];

  if (id) {
    const slug = await uniqueSlug(db, 'menus', slugify(input.slug || input.title), id);
    await db.batch([
      ...retire,
      db
        .prepare(
          `UPDATE menus SET slug = ?, title = ?, served = ?, status = ?, accent = ?, note = ?, cover = ?, courses = ?,
             updated_at = CURRENT_TIMESTAMP WHERE id = ?`
        )
        .bind(slug, ...values, id),
    ]);
    return id;
  }

  const slug = await uniqueSlug(db, 'menus', slugify(input.slug || input.title));
  const insert = db
    .prepare(
      `INSERT INTO menus (slug, title, served, status, accent, note, cover, courses)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`
    )
    .bind(slug, ...values);
  const results = await db.batch<{ id: number }>([...retire, insert]);
  return results[results.length - 1].results[0].id;
}

/**
 * The collection for a product the owner puts "in my shop" without choosing one: the current one, or, in a shop
 * that has none at all, a first one made here so the product really shows. Null when there are others and none is
 * current: which one to use is the owner's choice (making one current ends the last).
 */
export async function shopMenuId(db: D1Database, title: string): Promise<number | null> {
  const found = await db.prepare(`SELECT id, status FROM menus ORDER BY (status = 'current') DESC LIMIT 1`).first<{ id: number; status: string }>();
  if (found) return found.status === 'current' ? found.id : null;
  return saveMenu(db, { title, slug: '', served: '', status: 'current', accent: ACCENT_PRESETS[0].hex, note: '', cover: null, courses: [] });
}

/** Delete a menu. Its pieces stay (as loose pieces) so nothing the maker made is lost. */
export async function deleteMenu(db: D1Database, id: number): Promise<void> {
  await db.batch([
    db.prepare('UPDATE products SET menu_id = NULL WHERE menu_id = ?').bind(id),
    db.prepare('DELETE FROM menus WHERE id = ?').bind(id),
  ]);
}

export async function saveSettings(db: D1Database, s: ShopSettings): Promise<void> {
  await db
    .prepare(
      `UPDATE shop_settings SET shipping_flat = ?, free_shipping_over = ?, pickup_enabled = ?, pickup_note = ?,
         maker_email = ?, pickup_details = ?, sales_count_min = ?, updated_at = CURRENT_TIMESTAMP WHERE id = 1`
    )
    .bind(s.shippingFlat, s.freeShippingOver, s.pickupEnabled ? 1 : 0, s.pickupNote, s.makerEmail, s.pickupDetails, s.salesCountMin)
    .run();
}
