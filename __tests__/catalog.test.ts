// 4U3D catalog: validation, saving pieces and menus, the one-current-menu rule, and what
// the shop pages can see. Runs the real migrations and SQL against node:sqlite.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import {
  archivePiece,
  getCurrentMenuView,
  getMenuById,
  getPieceById,
  getPublicPiece,
  listPublicMenus,
  reorderPieces,
  saveMenu,
  savePiece,
  savePriceAndStock,
  slugify,
} from '@/lib/catalog';
import { validateMenu, validatePiece, validateQuickEdit, type MenuInput, type PieceInput } from '@/lib/catalog-validate';
import { isAvailable, stockLine } from '@/lib/catalog-format';

let sqlite: DatabaseSync;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let db: any;

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) {
    sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  }
  db = d1(sqlite);
});

const menu = (over: Partial<MenuInput> = {}): MenuInput => ({
  title: 'The Winter Menu',
  slug: '',
  served: 'December',
  status: 'current',
  accent: '#6F9180',
  note: '',
  cover: null,
  courses: ['Ornaments'],
  ...over,
});

const piece = (menuId: number | null, over: Partial<PieceInput> = {}): PieceInput => ({
  name: 'Frost Ornament',
  menuId,
  course: 'Ornaments',
  short: '',
  story: '',
  material: '',
  care: '',
  price: 28,
  images: ['/api/images/products/frost/1-a.webp'],
  finishes: [],
  sizes: [],
  personalization: null,
  stock: { kind: 'made-to-order', leadDays: 7 },
  visible: true,
  ...over,
});

describe('validation', () => {
  it('accepts a full piece and rounds prices to cents', () => {
    const v = validatePiece({
      ...piece(1),
      price: '28.499',
      finishes: [{ name: 'Ivory', hex: '#E9E1D0' }],
      sizes: [{ label: 'Large', note: '11 cm', priceDelta: 10 }],
      personalization: { label: 'Name', maxLength: 12, price: 0, required: true },
      stock: { kind: 'limited', total: 12, remaining: 7 },
    });
    expect(v.ok).toBe(true);
    if (v.ok) expect(v.value.price).toBe(28.5);
  });

  it('rejects a missing name, a $0 price, a bad color and remaining above the run', () => {
    expect(validatePiece({ ...piece(1), name: ' ' })).toMatchObject({ ok: false, error: 'Name is required.' });
    expect(validatePiece({ ...piece(1), price: 0 })).toMatchObject({ ok: false });
    expect(validatePiece({ ...piece(1), finishes: [{ name: 'Red', hex: 'red' }] })).toMatchObject({ ok: false });
    expect(validatePiece({ ...piece(1), stock: { kind: 'limited', total: 5, remaining: 6 } })).toMatchObject({ ok: false });
  });

  it('only accepts uploaded or bundled photo links', () => {
    expect(validatePiece({ ...piece(1), images: ['javascript:alert(1)'] })).toMatchObject({ ok: false });
    expect(validatePiece({ ...piece(1), images: ['/placeholders/lattice.jpg'] })).toMatchObject({ ok: true });
  });

  it('rejects duplicate course names on a menu', () => {
    expect(validateMenu(menu({ courses: ['Ornaments', 'ornaments'] }))).toMatchObject({ ok: false });
  });
});

describe('menus', () => {
  it('making a menu current retires the previous current menu', async () => {
    const winter = await saveMenu(db, menu());
    const spring = await saveMenu(db, menu({ title: 'The Spring Menu', status: 'draft' }));
    await saveMenu(db, menu({ title: 'The Spring Menu', status: 'current' }), spring);
    expect((await getMenuById(db, winter))?.status).toBe('past');
    expect((await getMenuById(db, spring))?.status).toBe('current');
  });

  it('drafts are not public; slugs drop apostrophes and stay unique', async () => {
    await saveMenu(db, menu({ title: "The Valentine's Menu", status: 'draft' }));
    expect(await listPublicMenus(db)).toEqual([]);
    expect(slugify("The Valentine's Menu")).toBe('the-valentines-menu');
    const a = await saveMenu(db, menu({ title: 'Same', status: 'past' }));
    const b = await saveMenu(db, menu({ title: 'Same', status: 'past' }));
    expect((await getMenuById(db, a))?.slug).toBe('same');
    expect((await getMenuById(db, b))?.slug).toBe('same-2');
  });
});

describe('quick product edits', () => {
  it('requires the original state and accepts only price and stock changes', () => {
    const previous = piece(null, { visible: false });
    const edit = { previous, price: 15.499, stock: { kind: 'in-stock', qty: 3 }, visible: true, name: 'Ignore' };
    expect(validateQuickEdit(edit)).toEqual({
      ok: true,
      previous: { price: previous.price, stock: previous.stock, visible: false },
      value: { price: 15.5, stock: edit.stock },
    });
    expect(validateQuickEdit({ ...edit, previous: null }).ok).toBe(false);
    expect(validateQuickEdit({ ...edit, price: 0.001 }).ok).toBe(false);
    expect(validateQuickEdit({ ...edit, stock: { kind: 'in-stock', qty: -1 } }).ok).toBe(false);
  });

  it('preserves other edits and refuses to overwrite a sale or a changed product', async () => {
    const finishes = [{ name: 'Ivory', hex: '#E9E1D0' }, { name: 'Unpainted', hex: '' }];
    const sizes = [{ label: 'Large', priceDelta: 4 }];
    const before = piece(null, { visible: false, finishes, sizes });
    const id = await savePiece(db, before);
    const update = piece(null, { price: 18, stock: { kind: 'limited', total: 8, remaining: 4 } });
    sqlite.prepare('UPDATE products SET name = ? WHERE id = ?').run('New name', id);
    expect(await savePriceAndStock(db, id, update, before)).toBe(true);
    const saved = (await getPieceById(db, id))!;
    expect(saved).toMatchObject({ price: 18, stock: update.stock, name: 'New name', visible: false, finishes, sizes });
    expect(await savePriceAndStock(db, id, before, { ...saved, price: 20 })).toBe(false);
    expect(await savePriceAndStock(db, id, before, { ...saved, visible: true })).toBe(false);
    sqlite.prepare('UPDATE products SET stock_qty = stock_qty - 1 WHERE id = ?').run(id);
    expect(await savePriceAndStock(db, id, before, saved)).toBe(false);
    expect((await getPieceById(db, id))?.stock).toMatchObject({ remaining: 3 });
    expect(await savePiece(db, { ...update, name: 'Stale full editor' }, id, saved)).toBeNull();
    expect(await getPieceById(db, id)).toMatchObject({ name: 'New name', stock: { remaining: 3 } });
  });
});

describe('pieces', () => {
  it('a saved piece shows on the current menu, grouped by course', async () => {
    const m = await saveMenu(db, menu());
    await savePiece(db, piece(m));
    const view = await getCurrentMenuView(db);
    expect(view?.courses.map((c) => [c.name, c.pieces.map((p) => p.name)])).toEqual([['Ornaments', ['Frost Ornament']]]);
  });

  it('a new course used by a piece is added to its menu', async () => {
    const m = await saveMenu(db, menu());
    await savePiece(db, piece(m, { course: 'For the table' }));
    expect((await getMenuById(db, m))?.courses).toEqual(['Ornaments', 'For the table']);
  });

  it('hidden pieces and pieces on draft menus are not public', async () => {
    const m = await saveMenu(db, menu());
    await savePiece(db, piece(m, { name: 'Hidden', visible: false }));
    const d = await saveMenu(db, menu({ title: 'Next', status: 'draft' }));
    await savePiece(db, piece(d, { name: 'On a draft' }));
    expect(await getPublicPiece(db, 'hidden')).toBeNull();
    expect(await getPublicPiece(db, 'on-a-draft')).toBeNull();
  });

  it('archiving takes a piece off the shop but keeps the row', async () => {
    const m = await saveMenu(db, menu());
    const id = await savePiece(db, piece(m));
    await archivePiece(db, id);
    expect(await getPublicPiece(db, 'frost-ornament')).toBeNull();
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM products WHERE id = ?').all(id)).toEqual([{ n: 1 }]);
  });

  it('reorder saves the new order', async () => {
    const m = await saveMenu(db, menu());
    const a = await savePiece(db, piece(m, { name: 'A' }));
    const b = await savePiece(db, piece(m, { name: 'B' }));
    await reorderPieces(db, m, [b, a]);
    expect((await getCurrentMenuView(db))?.pieces.map((p) => p.name)).toEqual(['B', 'A']);
  });

  it('limited stock reads in plain language and stops selling at zero', async () => {
    const m = await saveMenu(db, menu());
    await savePiece(db, piece(m, { stock: { kind: 'limited', total: 12, remaining: 7 } }));
    const found = (await getPublicPiece(db, 'frost-ornament'))!;
    expect(stockLine(found.piece, found.menu)).toBe('Only 12 made. 7 remain.');
    const gone = { ...found.piece, stock: { kind: 'limited' as const, total: 12, remaining: 0 } };
    expect(isAvailable(gone, found.menu)).toBe(false);
  });
});
