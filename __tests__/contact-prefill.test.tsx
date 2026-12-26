// The message a product's page starts on the contact page (components/ContactPage.tsx): only that product's own choices.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import './helpers/test-sites';

const { getPublicPiece } = vi.hoisted(() => ({ getPublicPiece: vi.fn() }));
vi.mock('@/lib/db', () => ({ getD1: () => ({}) }));
vi.mock('@/lib/catalog', () => ({ getPublicPiece }));
vi.mock('@/lib/visit-site', () => ({ visitInfo: async () => null }));
vi.mock('@/components/site-sections/BuiltPage', () => ({ default: () => null }));
const { default: ContactPage } = await import('@/components/ContactPage');
const { setSiteKey } = await import('@/lib/site');

const start = async (q: Parameters<typeof ContactPage>[0]) => ((await ContactPage(q)) as ReactElement<{ ctx: { bespokePrefill: string } }>).props.ctx.bespokePrefill;

describe('the message a product starts', () => {
  beforeEach(() => {
    setSiteKey('testcandles');
    getPublicPiece.mockResolvedValue({
      piece: { slug: 'amber', visible: true, name: 'Amber candle', price: 18, images: ['/a.jpg'], finishes: [{ name: 'Cedar', hex: '' }], sizes: [{ label: 'Small', priceDelta: 2.5 }], optionNames: { first: 'Scent', second: '' }, personalization: { label: 'Name on the tag', maxLength: 5, price: 3 }, stock: { kind: 'in-stock', qty: 2 } },
      menu: { title: 'Winter', status: 'current' },
    });
  });
  it('says what was chosen, in the words of its page', async () => {
    expect(await start({ piece: 'amber' })).toBe('I would like the Amber candle. ');
    expect(await start({ piece: 'amber', first: 'Cedar', second: 'Small', words: ' Rosalind ' })).toBe('I would like the Amber candle (Scent: Cedar, Size: Small, Name on the tag: Rosal). ');
  });
  it('keeps the two choices apart when they share a name', async () => {
    getPublicPiece.mockResolvedValue({ piece: { slug: 'tag', name: 'Tag candle', price: 9, images: [], finishes: [{ name: 'Plain', hex: '' }, { name: 'Cedar', hex: '' }], sizes: [{ label: 'Plain', priceDelta: 0 }, { label: 'Gold', priceDelta: 0 }], optionNames: { first: 'Scent', second: 'Tag' } }, menu: { title: 'Winter' } });
    expect(await start({ piece: 'tag', first: 'Cedar', second: 'Plain' })).toBe('I would like the Tag candle (Scent: Cedar, Tag: Plain). ');
  });
  it('takes nothing that is not a choice of that product', async () => {
    expect(await start({ piece: 'amber', first: 'Visit https://bad.example', second: 'Huge' })).toBe('I would like the Amber candle. ');
  });
  it('shows what it is about over the form, with its price as chosen; a plain message shows nothing', async () => {
    const wanted = async (q: Parameters<typeof ContactPage>[0]) => ((await ContactPage(q)) as ReactElement<{ ctx: { wanted: unknown } }>).props.ctx.wanted;
    expect(await wanted({ piece: 'amber', first: 'Cedar', second: 'Small' })).toEqual({ name: 'Amber candle', choices: 'Cedar, Small', price: '$20.50', image: '/a.jpg', href: '/piece/amber' });
    expect(await wanted({ piece: 'amber', first: 'Gold' })).toMatchObject({ choices: '', price: '$18' });
    // The name on it costs what the product's page said it costs.
    expect(await wanted({ piece: 'amber', words: ' Rosa ' })).toMatchObject({ choices: '“Rosa”', price: '$21' });
    expect(await wanted({})).toBeNull();
    // Asking about a sold one, or one from a season that has ended, is not buying it.
    const { piece, menu } = await getPublicPiece();
    getPublicPiece.mockResolvedValue({ piece: { ...piece, stock: { kind: 'in-stock', qty: 0 } }, menu });
    expect(await wanted({ piece: 'amber' })).toBeNull();
    getPublicPiece.mockResolvedValue({ piece, menu: { ...menu, status: 'past' } });
    expect(await wanted({ piece: 'amber' })).toBeNull();
  });
});
