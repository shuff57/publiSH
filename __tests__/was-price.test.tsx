// A product's crossed-out "was" price (lib/was-price.ts, components/Price.tsx, migration 0142): shown only when higher,
// read out in words, kept through saves that say nothing about it, and never what is charged.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import Price from '@/components/Price';
import { getPieceById, getPiecesForCheckout, savePiece, savePriceAndStock } from '@/lib/catalog';
import { validatePiece, type PieceInput } from '@/lib/catalog-validate';
import { priceLine } from '@/lib/checkout/pricing';
import { menuPrice } from '@/lib/format';
import { wasPriceFor } from '@/lib/was-price';

let sqlite: DatabaseSync;
const db = () => d1(sqlite);
beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
});

const form = {
  name: 'Cedar candle', menuId: null, course: '', short: '', story: '', material: '', care: '', price: 20, images: [],
  finishes: [], sizes: [], personalization: null, stock: { kind: 'in-stock', qty: 3 }, visible: true,
};
const input = (over: Record<string, unknown> = {}): PieceInput => {
  const v = validatePiece({ ...form, ...over });
  if (!v.ok) throw new Error(v.error);
  return v.value;
};
const html = (piece: { price: number; wasPrice?: number | null }, extra = 0) => renderToStaticMarkup(<Price piece={piece} extra={extra} format={menuPrice} />);

describe('when it is shown', () => {
  it('only when it is higher than the price', () => {
    expect(wasPriceFor({ price: 20, wasPrice: 28 })).toBe(28);
    for (const wasPrice of [20, 19.99, null, undefined, 0]) expect(wasPriceFor({ price: 20, wasPrice })).toBeNull();
    expect(html({ price: 20, wasPrice: 20 })).toBe('$20');
  });
  it('says which price is which to a screen reader, and crosses out the old one', () => {
    const shown = html({ price: 20, wasPrice: 28 });
    expect(shown).toContain('<span class="sr-only">Now </span>$20');
    expect(shown).toContain('<s class="was-price"><span class="sr-only">Was </span>$28</s>');
  });
  it('adds what an option adds to both prices', () => {
    expect(html({ price: 20, wasPrice: 28 }, 4).replace(/<[^>]+>/g, '')).toBe('Now $24 Was $32');
    expect(wasPriceFor({ price: 20, wasPrice: 20 }, 4)).toBeNull();
  });
});

describe('saving it', () => {
  it('keeps it through a save that says nothing about it, and takes it away only when asked', async () => {
    const id = await savePiece(db(), input({ wasPrice: '28' }));
    expect((await getPieceById(db(), id))!.wasPrice).toBe(28);
    // An import, a private listing, an older copy of the form.
    await savePiece(db(), input({ name: 'Cedar candle, large' }), id);
    expect((await getPieceById(db(), id))!.wasPrice).toBe(28);
    // The quick price edit leaves it too.
    const stock = { kind: 'in-stock', qty: 3 } as const;
    expect(await savePriceAndStock(db(), id, { price: 30, stock }, { price: 20, stock, visible: true })).toBe(true);
    const raised = (await getPieceById(db(), id))!;
    expect(raised.wasPrice).toBe(28);
    expect(wasPriceFor(raised)).toBeNull();
    await savePiece(db(), input({ wasPrice: null }), id);
    expect((await getPieceById(db(), id))!.wasPrice).toBeNull();
  });
  it('refuses what is not a price', () => {
    for (const wasPrice of ['free', -1, 0, NaN]) expect(validatePiece({ ...form, wasPrice })).toEqual({ ok: false, error: expect.stringMatching(/^Was price/) });
  });
  it('never changes what is charged', async () => {
    const plain = await savePiece(db(), input({ name: 'Plain' }));
    const marked = await savePiece(db(), input({ name: 'Marked', wasPrice: 99 }));
    const found = await getPiecesForCheckout(db(), [plain, marked]);
    const lines = [plain, marked].map((id) => priceLine(found.get(id)!.piece, {}));
    expect(lines[1]).toEqual(lines[0]);
    expect(lines[0]).toMatchObject({ ok: true, unitPrice: 20 });
  });
});
