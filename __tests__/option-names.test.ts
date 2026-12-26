// Product choices with the owner's names ("Scent" for "Finish") and a price per choice (decided
// 2026-12-09, step 1 of options; stock per choice is step 2).
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => null }));
vi.mock('@/lib/email/send', () => ({ sendOrderConfirmation: vi.fn(), sendAdminOrderAlert: vi.fn() }));
vi.mock('@/lib/stripe', async (orig) => ({
  ...(await orig<typeof import('@/lib/stripe')>()),
  hasStripeKeys: () => true,
  createOrderPaymentIntent: vi.fn(async (p: { orderId: number; amountCents: number }) => ({ id: `pi_${p.orderId}`, client_secret: 's', amount: p.amountCents, currency: 'usd', status: 'requires_payment_method', metadata: {} })),
}));

const { validatePiece } = await import('@/lib/catalog-validate');
const { optionName, storyAfter } = await import('@/lib/catalog-types');
const { priceLine } = await import('@/lib/checkout/pricing');
const { saveMenu, savePiece, getPieceById } = await import('@/lib/catalog');
const { POST: checkout } = await import('@/app/api/checkout/session/route');

const base = { name: 'Candle', menuId: null, course: '', short: '', story: '', material: '', care: '', price: 20, images: [], sizes: [], personalization: null, stock: { kind: 'made-to-order', leadDays: 5 }, visible: true };

describe('choice names', () => {
  it('uses the owner’s words, else Finish and Size', () => {
    expect(optionName({ first: 'Scent', second: '' }, 1)).toBe('Scent');
    expect(optionName({ first: '  ', second: '' }, 1)).toBe('Finish');
    expect(optionName({ first: '', second: 'Wick' }, 2)).toBe('Wick');
    expect(optionName(undefined, 2)).toBe('Size');
  });
});

describe('the owner’s form', () => {
  it('takes choices without a colour and with an extra price, in the owner’s words', () => {
    const v = validatePiece({ ...base, optionNames: { first: 'Scent', second: 'Jar' }, finishes: [{ name: 'Lavender', hex: '', priceDelta: 2 }, { name: 'Cedar', hex: '' }] });
    expect(v).toMatchObject({ ok: true, value: { optionNames: { first: 'Scent', second: 'Jar' }, finishes: [{ name: 'Lavender', hex: '', priceDelta: 2 }, { name: 'Cedar', hex: '' }] } });
  });

  it('names the choice in its errors, and refuses two with one name', () => {
    expect(validatePiece({ ...base, optionNames: { first: 'Scent', second: '' }, finishes: [{ name: 'Lavender', hex: 'blue' }] })).toEqual({ ok: false, error: 'Scent 1 color is not a color.' });
    expect(validatePiece({ ...base, finishes: [{ name: 'Gold', hex: '#C9A24A' }, { name: 'gold', hex: '#C9A24A' }] })).toEqual({ ok: false, error: 'Two finish choices have the same name.' });
    expect(validatePiece({ ...base, finishes: [{ name: 'Gold', hex: '#C9A24A', priceDelta: -3 }] })).toMatchObject({ ok: false });
  });

  it('keeps older pieces as they were (no names: Finish and Size; swatches keep their colour)', () => {
    expect(validatePiece({ ...base, finishes: [{ name: 'Gold', hex: '#C9A24A' }] })).toMatchObject({ ok: true, value: { optionNames: { first: '', second: '' }, finishes: [{ name: 'Gold', hex: '#C9A24A' }] } });
  });
});

describe('prices', () => {
  it('adds the chosen first choice’s price, like a size’s', () => {
    const piece = { id: 1, slug: 'c', name: 'Candle', menuId: 1, course: '', short: '', story: '', material: '', care: '', price: 20, images: [], visible: true, position: 0, personalization: null, stock: { kind: 'made-to-order' as const, leadDays: 5 }, optionNames: { first: 'Scent', second: 'Jar' }, finishes: [{ name: 'Lavender', hex: '', priceDelta: 2.5 }, { name: 'Cedar', hex: '' }], sizes: [{ label: 'Large', priceDelta: 6 }] };
    expect(priceLine(piece, { finish: 'Lavender', size: 'Large' })).toMatchObject({ ok: true, unitPrice: 28.5, label: 'Lavender, Large' });
    expect(priceLine(piece, { finish: 'Cedar', size: 'Large' })).toMatchObject({ ok: true, unitPrice: 26 });
    expect(priceLine(piece, { size: 'Large' })).toEqual({ ok: false, error: 'Choose a scent for "Candle".' });
    expect(priceLine(piece, { finish: 'Cedar' })).toEqual({ ok: false, error: 'Choose a jar for "Candle".' });
  });

  it('are saved, read back, and charged at checkout', async () => {
    sqlite = openMemoryDb();
    const dir = path.join(process.cwd(), 'migrations');
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
    sqlite.exec('UPDATE shop_settings SET live = 1');
    const db = d1(sqlite);
    const menu = await saveMenu(db, { title: 'Winter', slug: '', served: '', status: 'current', accent: '#6F9180', note: '', cover: null, courses: [] });
    const v = validatePiece({ ...base, menuId: menu, optionNames: { first: 'Scent', second: '' }, finishes: [{ name: 'Lavender', hex: '', priceDelta: 2 }] });
    if (!v.ok) throw new Error(v.error);
    const id = await savePiece(db, v.value);
    expect(await getPieceById(db, id)).toMatchObject({ optionNames: { first: 'Scent', second: '' }, finishes: [{ name: 'Lavender', hex: '', priceDelta: 2 }] });
    const res = await checkout(new Request('http://localhost/api/checkout/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', origin: 'http://localhost', 'cf-connecting-ip': '198.51.100.9' },
      body: JSON.stringify({ items: [{ productId: id, qty: 2, finish: 'Lavender' }], fulfillment: 'pickup', customer: { name: 'Ann', email: 'ann@example.com' } }),
    }));
    expect(((await res.json()) as { data: { amountCents: number } }).data.amountCents).toBe(4400);
    expect(sqlite.prepare('SELECT unit_price, size FROM order_items').all()).toEqual([{ unit_price: 22, size: 'Lavender' }]);
  });
});

describe('the story under the short line', () => {
  it('goes on from the short line when it begins with that whole sentence, and is left alone otherwise', () => {
    const line = 'Soy wax in a clear jar.';
    expect(storyAfter(line, `${line} Burns for 40 hours.`)).toBe('Burns for 40 hours.');
    expect(storyAfter('Soy wax in a clear jar', `${line} Burns for 40 hours.`)).toBe('Burns for 40 hours.');
    expect(storyAfter(line, line)).toBe('');
    expect(storyAfter('Soft cotton', 'Soft cotton, washed twice.')).toBe('Soft cotton, washed twice.');
    expect(storyAfter('Soft cotton', 'Soft cotton washed twice.')).toBe('Soft cotton washed twice.');
    expect(storyAfter('', ' A story. ')).toBe('A story.');
    expect(storyAfter(line, 'Another story.')).toBe('Another story.');
  });
});
