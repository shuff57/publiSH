// Automatic discounts PR B (owner 2026-12-13): what buyers are told before checkout. A quiet line on a piece's page, and
// the cart's nudges: what already comes off, and what a little more would unlock. Only a rule's public face goes out
// (its words and limits). Made-up shop data only.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import './helpers/test-sites';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));

const offers = await import('@/lib/checkout/offers');
const store = await import('@/lib/auto-discounts');
const { saveMenu, savePiece, getPublicPiece } = await import('@/lib/catalog');
const { loadPieceCtx } = await import('@/lib/page-context');

type Offer = import('@/lib/checkout/offers').PublicOffer;
const pct = (value: number, min: number | null = null): Offer => ({ kind: 'spend_percent', value, minOrderCents: min, buyQty: null, pieceIds: null, label: `${value}% off${min ? ` orders of $${min / 100} or more` : ' every order'}` });
const amt = (cents: number, min: number): Offer => ({ kind: 'spend_amount', value: cents, minOrderCents: min, buyQty: null, pieceIds: null, label: `$${cents / 100} off orders of $${min / 100} or more` });
const buy = (n: number, pieceIds: number[] | null = null): Offer => ({ kind: 'buy_get', value: 0, minOrderCents: null, buyQty: n, pieceIds, label: `Buy ${n}, get 1 free (the cheapest pieces are free)` });
const item = (productId: number, price: number, qty = 1, priv = false) => ({ productId, price, qty, private: priv });

describe('the product page line', () => {
  it('names every spend offer, and buy X get 1 only for pieces it covers', () => {
    const all = [pct(10, 5000), buy(2, [7, 8])];
    expect(offers.offersForPiece(all, 7)).toEqual(['10% off orders of $50 or more', 'Buy 2, get 1 free (the cheapest pieces are free)']);
    expect(offers.offersForPiece(all, 9)).toEqual(['10% off orders of $50 or more']);
    expect(offers.offersForPiece([buy(1)], 42)).toEqual(['Buy 1, get 1 free (the cheapest pieces are free)']);
    expect(offers.offersForPiece([], 1)).toEqual([]);
  });

  it('says it on the page: no code, and with two or more, that only the one that saves most comes off', () => {
    expect(offers.pieceOfferLine([])).toBeNull();
    expect(offers.pieceOfferLine(['10% off orders of $50 or more'])).toBe('10% off orders of $50 or more. Taken off at checkout when it saves you most, no code needed.');
    expect(offers.pieceOfferLine(['10% off orders of $50 or more', 'Buy 2, get 1 free (the cheapest pieces are free)'])).toBe(
      '10% off orders of $50 or more · Buy 2, get 1 free (the cheapest pieces are free). One discount per order: the one that saves you most comes off at checkout, no code needed.'
    );
    const src = readFileSync(path.join(process.cwd(), 'components/site-sections/render-pages.tsx'), 'utf8');
    expect(src).toContain('{pieceOfferLine(p.offers)}');
  });
});

const SETTINGS: import('@/lib/catalog-types').ShopSettings = { shippingFlat: 8, freeShippingOver: 50, pickupEnabled: true, pickupNote: '', makerEmail: null, pickupDetails: '', salesCountMin: 0 };
// Pickup unless a test is about shipping: the nudges ask checkout's own chooser, which counts shipping too.
const nudges = (list: Offer[], items: ReturnType<typeof item>[], f: 'ship' | 'pickup' = 'pickup', settings = SETTINGS) => offers.cartNudges(list, items, f, settings);

describe('the cart’s nudges', () => {
  it('below a minimum: how much more unlocks it', () => {
    expect(nudges([pct(10, 5000)], [item(1, 38)])).toEqual(['Add $12 more for 10% off.']);
    expect(nudges([pct(10, 5000)], [item(1, 38.5)])).toEqual(['Add $11.50 more for 10% off.']);
  });

  it('past it: what comes off; a higher tier that would save more still nudges', () => {
    expect(nudges([pct(10, 5000)], [item(1, 30, 2)])).toEqual(['10% off orders of $50 or more: $6 off at checkout.']);
    // $5 off from $40 applies at $45, and 20% off from $60 would save more: both said.
    expect(nudges([amt(500, 4000), pct(20, 6000)], [item(1, 45)])).toEqual(['$5 off orders of $40 or more: $5 off at checkout.', 'Add $15 more for 20% off.']);
    // At $100, 20% beats $5: only the one checkout takes.
    expect(nudges([amt(500, 4000), pct(20, 6000)], [item(1, 100)])).toEqual(['20% off orders of $60 or more: $20 off at checkout.']);
    // A next tier that wouldn't save more than what applies isn't mentioned: at $90, 20% is $18, more than $5.
    expect(nudges([pct(20, 4000), amt(500, 9000)], [item(1, 50)])).toEqual(['20% off orders of $40 or more: $10 off at checkout.']);
    // $8 off from $100 is no nudge either: at $100 the 10% already there takes $10.
    expect(nudges([pct(10, 5000), amt(800, 10000)], [item(1, 60)])).toEqual(['10% off orders of $50 or more: $6 off at checkout.']);
  });

  it('two tiers ahead: the nearer one is named, whichever order the shop made them in', () => {
    expect(nudges([pct(20, 10000), pct(10, 5000)], [item(1, 20)])).toEqual(['Add $30 more for 10% off.']);
    expect(nudges([pct(10, 5000), pct(20, 10000)], [item(1, 20)])).toEqual(['Add $30 more for 10% off.']);
  });

  it('never promises what checkout won’t give: free shipping lost, the $0.50 floor', () => {
    // Free shipping from $50, $8 otherwise: 10% off at $52 leaves $46.80 + $8, more than $52 with free shipping.
    expect(nudges([pct(10, 5000)], [item(1, 52)], 'ship')).toEqual([]);
    // So "add $5 more" would have the buyer spend for nothing.
    expect(nudges([pct(10, 5000)], [item(1, 45)], 'ship')).toEqual([]);
    // Picked up, the same cart gets it; shipped, once the discounted order still ships free.
    expect(nudges([pct(10, 5000)], [item(1, 52)])).toEqual(['10% off orders of $50 or more: $5.20 off at checkout.']);
    expect(nudges([pct(10, 5000)], [item(1, 60)], 'ship')).toEqual(['10% off orders of $50 or more: $6 off at checkout.']);
    // Never free shipping in the shop: plain.
    expect(nudges([pct(10, 5000)], [item(1, 52)], 'ship', { ...SETTINGS, freeShippingOver: null })).toEqual(['10% off orders of $50 or more: $5.20 off at checkout.']);
    // $5 off a $5.30 order would charge $0.30, under the smallest card payment: checkout skips it, so does the cart.
    expect(nudges([amt(500, 100)], [item(1, 5.3)])).toEqual([]);
  });

  it('buy X get 1: how many are free now, and when one more piece frees another', () => {
    expect(nudges([buy(2)], [item(1, 10, 2)])).toEqual(['Add 1 more piece and one is free: the cheapest.']);
    expect(nudges([buy(2)], [item(1, 10, 3)])).toEqual(['The cheapest piece is free at checkout (buy 2, get 1 free).']);
    expect(nudges([buy(2)], [item(1, 10, 5)])).toEqual(['The cheapest piece is free at checkout (buy 2, get 1 free).', 'Add 1 more piece and another is free: the cheapest.']);
    expect(nudges([buy(1)], [item(1, 10, 4)])).toEqual(['The 2 cheapest pieces are free at checkout (buy 1, get 1 free).']);
    expect(nudges([buy(2)], [item(1, 10, 1)])).toEqual([]);
    // On one menu: only its pieces count.
    expect(nudges([buy(2, [1])], [item(1, 10, 2), item(2, 10, 5)])).toEqual(['Add 1 more piece and one is free: the cheapest.']);
  });

  it('buy X get 1 with a minimum order: nothing free, and no nudge, until the order reaches it', () => {
    const min = { ...buy(1), minOrderCents: 10000, label: 'Buy 1, get 1 free on orders of $100 or more (the cheapest pieces are free)' };
    expect(nudges([min], [item(1, 10, 2)])).toEqual([]);
    expect(nudges([min], [item(1, 10, 1)])).toEqual([]);
    expect(nudges([min], [item(1, 60, 2)])).toEqual(['The cheapest piece is free at checkout (buy 1, get 1 free).']);
  });

  it('the cart is priced as checkout prices it: free shipping counts the order after its discount', () => {
    const over75 = { ...SETTINGS, freeShippingOver: 75 };
    // $80 with $10 off: $70 after the discount, so shipping is $8, and $5 more makes it free.
    expect(offers.cartQuote([amt(1000, 5000)], [item(1, 80)], 'ship', over75)).toEqual({
      nudges: ['$10 off orders of $50 or more: $10 off at checkout.'],
      subtotalCents: 8000,
      discountCents: 1000,
      discountLabel: '$10 off orders of $50 or more',
      shippingCents: 800,
      toFreeCents: 500,
    });
    // 10% off $80 leaves $72: $3.33 more ($83.33, $8.33 off) reaches $75; not $3.
    const pctQuote = offers.cartQuote([pct(10, 5000)], [item(1, 80)], 'ship', over75);
    expect(pctQuote).toMatchObject({ discountCents: 800, shippingCents: 800, toFreeCents: 333 });
    // A discount that starts on the way: $48 + $27 is $75, but $10 off from $50 leaves $65; $37 more ($85, $75 after) is it.
    expect(offers.cartQuote([amt(1000, 5000)], [item(1, 48)], 'ship', over75)).toMatchObject({ discountCents: 0, shippingCents: 800, toFreeCents: 3700 });
    // Half off from $10: $20 is $10 after it; $130 more ($150, $75 after) is it, found at once, not by halves.
    expect(offers.cartQuote([pct(50, 1000)], [item(1, 20)], 'ship', over75)).toMatchObject({ toFreeCents: 13000 });
    // Buy 1 get 1 on one menu: the added piece may be on it ($10 free) or not, so the hint holds either way: $35, not $25.
    expect(offers.cartQuote([buy(1, [1])], [item(1, 10), item(2, 40)], 'ship', over75)).toMatchObject({ toFreeCents: 3500 });
    // Following the hint never costs more than it says. Buy 2 get 1, $5 shipping free from $80, four $25 pieces: $80 now.
    // A $4.98 piece would ship free but be the free piece, so $100: no such hint.
    const over80 = { ...SETTINGS, shippingFlat: 5, freeShippingOver: 80 };
    expect(offers.cartQuote([buy(2)], [item(1, 25, 4)], 'ship', over80)).toMatchObject({ discountCents: 2500, shippingCents: 500, toFreeCents: null });
    // Buy 1 get 1 on one menu from $50, four $30 pieces: $60 + $8. $15 more on the menu would be $90: no hint.
    expect(offers.cartQuote([{ ...buy(1, [1]), minOrderCents: 5000 }], [item(1, 30, 4)], 'ship', over75)).toMatchObject({ toFreeCents: null });
    // $5 off with no minimum: $70 is $65 after it. At $79.98 checkout drops the $5 and ships free ($79.98 beats $74.98 + $8),
    // so $9.98 more is the hint, and following it costs $79.98, under $73 + $9.98.
    expect(offers.cartQuote([{ ...amt(500, 0), minOrderCents: null, label: '$5 off every order' }], [item(1, 70)], 'ship', over75)).toMatchObject({ discountCents: 500, toFreeCents: 998 });
    // 60% off from $1, $20 of pieces ($8 after): $167.49 more ($187.49, $112.49 off, $75 after) is honest, and hinted.
    expect(offers.cartQuote([pct(60, 100)], [item(1, 20)], 'ship', over75)).toMatchObject({ toFreeCents: 16749 });
    // 90% off, free from $50, $400 of pieces ($40 after): about $100 more; the cap counts the whole cents tried.
    expect(offers.cartQuote([pct(90, 100)], [item(1, 400)], 'ship', { ...SETTINGS, freeShippingOver: 50 }).toFreeCents).toBe(9999);
    // A 99% discount would need a huge amount more: no hint past four times the threshold.
    expect(offers.cartQuote([pct(99, 100)], [item(1, 20)], 'ship', over75)).toMatchObject({ toFreeCents: null });
    // No discount: plain; already free, picked up, or never free: no hint.
    expect(offers.cartQuote([], [item(1, 45)], 'ship', SETTINGS)).toMatchObject({ discountCents: 0, discountLabel: '', shippingCents: 800, toFreeCents: 500 });
    expect(offers.cartQuote([], [item(1, 60)], 'ship', SETTINGS)).toMatchObject({ shippingCents: 0, toFreeCents: null });
    expect(offers.cartQuote([amt(1000, 5000)], [item(1, 80)], 'pickup', over75)).toMatchObject({ shippingCents: 0, toFreeCents: null });
    expect(offers.cartQuote([], [item(1, 45)], 'ship', { ...SETTINGS, freeShippingOver: null })).toMatchObject({ shippingCents: 800, toFreeCents: null });
    // The cart shows checkout's discount and total.
    const src = readFileSync(path.join(process.cwd(), 'app/cart/CartClient.tsx'), 'utf8');
    expect(src).toContain('{menuPrice((quote.subtotalCents - quote.discountCents + quote.shippingCents) / 100)}');
    expect(src).toContain('const shipping = quote.shippingCents / 100;');
    expect(src).not.toContain('shippingFor(');
    expect(src).toContain('<span>Total before tax</span>');
  });

  it('a spend nudge holds whatever piece the buyer adds, buy X get 1 counting it or not', () => {
    // Buy 1 get 1 on every piece from $50, $5 off from $80, three $9.99 pieces: at $80, two pieces free beats $5 off.
    expect(nudges([{ ...buy(1), minOrderCents: 5000 }, amt(500, 8000)], [item(1, 9.99, 3)])).toEqual([]);
    // On one menu: the added piece may be on it, so the $5 off isn't promised either.
    expect(nudges([{ ...buy(1, [1]), minOrderCents: 5000 }, amt(500, 8000)], [item(1, 9.99, 3)])).toEqual([]);
    // One that wins either way is still said.
    expect(nudges([buy(2, [1]), pct(20, 5000)], [item(1, 30)])).toEqual(['Add $20 more for 20% off.']);
  });

  it('one more piece names the menu when buy X get 1 covers only one', () => {
    expect(nudges([{ ...buy(2, [1]), menuTitle: 'Winter' }], [item(1, 10, 2)])).toEqual(['Add 1 more piece from Winter and one is free: the cheapest.']);
    // On every piece: no menu named, even if one came with it.
    expect(nudges([{ ...buy(2), menuTitle: 'Winter' }], [item(1, 10, 2)])).toEqual(['Add 1 more piece and one is free: the cheapest.']);
  });

  it('a private listing counts for nothing; an empty cart says nothing', () => {
    expect(nudges([pct(10, 5000)], [item(1, 30), item(2, 80, 1, true)])).toEqual(['Add $20 more for 10% off.']);
    expect(nudges([pct(10, 5000), buy(1)], [item(2, 80, 2, true)])).toEqual([]);
    expect(nudges([pct(10, 5000)], [])).toEqual([]);
    expect(nudges([], [item(1, 80)])).toEqual([]);
  });

  it('both kinds at once: only the one checkout takes, with the one-discount note under them in the cart', () => {
    expect(nudges([pct(10, 5000), buy(2)], [item(1, 30, 2)])).toEqual(['10% off orders of $50 or more: $6 off at checkout.', 'Add 1 more piece and one is free: the cheapest.']);
    // Three $30 pieces: one free ($30) beats 10% ($9); the 10% isn't said.
    expect(nudges([pct(10, 5000), buy(2)], [item(1, 30, 3)])).toEqual(['The cheapest piece is free at checkout (buy 2, get 1 free).']);
    const src = readFileSync(path.join(process.cwd(), 'app/cart/CartClient.tsx'), 'utf8');
    expect(src).toContain('{ONE_DISCOUNT_NOTE}');
    expect(src).toContain('private: !!i.choice?.token');
    expect(src).toContain("settings.pickupEnabled ? fulfillment : 'ship', settings);");
    // The live region is always there, so the first nudge is read out.
    expect(src).toMatch(/<div className=\{nudges\.length > 0 \? styles\.hint : undefined\} role="status">/);
    expect(readFileSync(path.join(process.cwd(), 'app/cart/page.tsx'), 'utf8')).toContain('offers={await publicOffers(getD1()).catch(() => [])}');
  });
});

// ── With the database ──────────────────────────────────────────────────────────────────────

let winter: number;
let spring: number;
let mug: number;
let past: number;
beforeEach(async () => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  const db = d1(sqlite);
  winter = await saveMenu(db, { title: 'Winter', slug: '', served: '', status: 'current', accent: '#6F9180', note: '', cover: null, courses: [] });
  spring = await saveMenu(db, { title: 'Spring', slug: '', served: '', status: 'past', accent: '#6F9180', note: '', cover: null, courses: [] });
  const common = { course: '', short: '', story: '', material: '', care: '', images: [], finishes: [], sizes: [], personalization: null, visible: true, stock: { kind: 'made-to-order' as const, leadDays: 7 } };
  mug = await savePiece(db, { ...common, menuId: winter, name: 'Mug', price: 30 });
  past = await savePiece(db, { ...common, menuId: spring, name: 'Old Mug', price: 30 });
  await savePiece(db, { ...common, menuId: winter, name: 'Hidden', price: 30, visible: false });
  vi.unstubAllEnvs();
  vi.stubEnv('SITE', 'testcandles');
});

const make = async (b: Record<string, unknown>) => {
  const c = store.cleanRule(b, 'America/Los_Angeles');
  if (!c.ok) throw new Error(c.error);
  const r = await store.createRule(d1(sqlite), c.value);
  if (!r.ok) throw new Error(r.error);
  return r.id;
};

describe('the offers the pages get', () => {
  it('only what applies now, only its public face, a menu’s public pieces for buy X get 1', async () => {
    await make({ kind: 'spend_percent', value: '10', minOrder: '50', maxUses: '5', note: 'secret note' });
    await make({ kind: 'buy_get', buyQty: '2', menuId: String(winter) });
    sqlite.exec(`INSERT INTO auto_discounts (kind, value, active) VALUES ('first_order', 10, 1)`);
    const list = await store.publicOffers(d1(sqlite));
    expect(list).toEqual([
      { kind: 'spend_percent', value: 10, minOrderCents: 5000, buyQty: null, pieceIds: null, label: '10% off orders of $50 or more' },
      { kind: 'buy_get', value: 0, minOrderCents: null, buyQty: 2, pieceIds: [mug], menuTitle: 'Winter', label: 'Buy 2, get 1 free on Winter (the cheapest pieces are free)' },
    ]);
    expect(JSON.stringify(list)).not.toMatch(/secret note|uses|maxUses/);
    // Switched off or ended: gone.
    sqlite.exec(`UPDATE auto_discounts SET active = 0 WHERE kind = 'spend_percent'`);
    sqlite.exec(`UPDATE auto_discounts SET ends_at = '2000-01-01 00:00:00' WHERE kind = 'buy_get'`);
    expect(await store.publicOffers(d1(sqlite))).toEqual([]);
  });

  it('a piece that can be bought shows them; a past menu’s piece doesn’t', async () => {
    await make({ kind: 'spend_percent', value: '10', minOrder: '50' });
    const db = d1(sqlite);
    const now = await loadPieceCtx(db, (await getPublicPiece(db, 'mug'))!, null);
    expect(now.offers).toEqual(['10% off orders of $50 or more']);
    const old = await loadPieceCtx(db, (await getPublicPiece(db, 'old-mug'))!, null);
    expect(old.available).toBe(false);
    expect(old.offers).toEqual([]);
    expect(past).toBeGreaterThan(0);
  });

  it('buy X get 1 on a draft or past menu isn’t shown: its name and pieces stay private', async () => {
    const db = d1(sqlite);
    const draft = await saveMenu(db, { title: 'Secret Collab Drop', slug: '', served: '', status: 'draft', accent: '#6F9180', note: '', cover: null, courses: [] });
    const common = { course: '', short: '', story: '', material: '', care: '', images: [], finishes: [], sizes: [], personalization: null, visible: true, stock: { kind: 'made-to-order' as const, leadDays: 7 } };
    await savePiece(db, { ...common, menuId: draft, name: 'Unreleased', price: 40 });
    await make({ kind: 'buy_get', buyQty: '1', menuId: String(draft) });
    expect(await store.publicOffers(db)).toEqual([]);
    expect(JSON.stringify(await store.publicOffers(db))).not.toContain('Secret');
    sqlite.exec(`UPDATE auto_discounts SET menu_id = ${spring}`);
    expect(await store.publicOffers(db)).toEqual([]);
    // Once it is the current menu, it shows.
    sqlite.exec(`UPDATE auto_discounts SET menu_id = ${winter}`);
    expect((await store.publicOffers(db)).map((o) => o.pieceIds)).toEqual([[mug]]);
  });

  it('buy X get 1 says its minimum order in its words', async () => {
    await make({ kind: 'buy_get', buyQty: '2', minOrder: '100' });
    expect((await store.publicOffers(d1(sqlite)))[0].label).toBe('Buy 2, get 1 free on orders of $100 or more (the cheapest pieces are free)');
  });

  it('a rule’s uses are looked up by index, and counted only for a rule with a limit', async () => {
    const plan = sqlite.prepare("EXPLAIN QUERY PLAN SELECT COUNT(*) FROM orders o WHERE o.auto_discount_id = 1 AND o.status NOT IN ('pending_payment', 'cancelled')").all() as { detail: string }[];
    expect(plan.map((r) => r.detail).join(' ')).toContain('orders_auto_discount');
    const id = await make({ kind: 'spend_percent', value: '10' });
    const limited = await make({ kind: 'buy_get', buyQty: '2', maxUses: '1' });
    sqlite.exec(`INSERT INTO orders (status, total_amount, auto_discount_id) VALUES ('processing', 10, ${id}), ('processing', 10, ${limited})`);
    expect((await store.activeRules(d1(sqlite))).map((r) => r.id)).toEqual([id]);
    // The owner's list still counts every rule's uses.
    expect((await store.listRules(d1(sqlite))).find((r) => r.id === id)?.uses).toBe(1);
  });

  it('a site without the table yet shows none', async () => {
    sqlite.exec('DROP TABLE auto_discounts');
    expect(await store.publicOffers(d1(sqlite))).toEqual([]);
  });
});
