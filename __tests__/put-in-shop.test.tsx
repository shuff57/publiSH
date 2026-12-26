// @vitest-environment happy-dom
// "Put this new thing in my shop": what the form asks for and where the cursor goes, what each button really saves,
// nothing asked for that the shop can do without, and what the list says afterwards. The save routes run on a real (in-memory) database.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { act, useEffect, type ReactElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Menu, Piece } from '@/lib/catalog-types';
import type { SavedProduct } from '@/lib/product-state';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';

let current: DatabaseSync;
const { push, refresh, at } = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), at: { path: '/admin/pieces/new' } }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh }), usePathname: () => at.path }));
vi.mock('next/link', () => ({
  default: ({ href, children, onNavigate, ...rest }: { href: string; children: ReactNode; onNavigate?: () => void }) => (
    <a href={href} onClick={(e) => { e.preventDefault(); onNavigate?.(); }} {...rest}>{children}</a>
  ),
}));
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(current) }));
vi.mock('@/lib/auth/guards', () => ({ requireAdmin: async () => ({ ok: true }), requirePlatformOwner: async () => ({ ok: false }) }));
vi.mock('@/lib/same-origin', async (orig) => ({ ...(await orig<typeof import('@/lib/same-origin')>()), isSessionOrigin: () => true }));
vi.mock('@/lib/credits-site', () => ({ notePieceChanges: async () => {} }));

const { default: PieceForm } = await import('@/components/admin-ui/PieceForm');
const { default: MenuPieceList } = await import('@/components/admin-ui/MenuPieceList');
const { ProductStart } = await import('@/components/admin-ui/MenuDraft');
const { UnfinishedLink } = await import('@/components/admin-ui/UnfinishedWork');
const { ProductDraftProvider, useProductDraft } = await import('@/components/admin-ui/NewProductDraft');
const { productState, savedMessage } = await import('@/lib/product-state');
const { POST } = await import('@/app/api/admin/pieces/route');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const menu = (over: Partial<Menu> = {}): Menu =>
  ({ id: 1, slug: 'winter', title: 'Winter candles', served: '', status: 'current', accent: '#ffffff', note: '', cover: null, courses: ['Jar candles', 'Gifts'], ...over });
const photo = '/api/images/products/tin.jpg';
const piece = (over: Partial<Piece> = {}): Piece => ({
  id: 7, slug: 'lavender-tin', name: 'Lavender tin', menuId: 1, course: 'Gifts', short: '', story: '', material: '', care: '',
  price: 14, images: [photo], finishes: [], sizes: [], optionNames: { first: '', second: '' }, personalization: null,
  stock: { kind: 'in-stock', qty: 5 }, visible: true, position: 0, ...over,
});

let root: Root | undefined;
let box: HTMLElement;
beforeEach(() => { at.path = '/admin/pieces/new'; });
afterEach(() => {
  act(() => root?.unmount());
  box?.remove();
  root = undefined;
  vi.unstubAllGlobals();
  push.mockClear();
});

function mount(element: ReactElement) {
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
  act(() => root!.render(element));
}
const get = <T extends HTMLElement = HTMLInputElement>(selector: string) => {
  const el = box.querySelector<T>(selector);
  if (!el) throw new Error('Missing ' + selector);
  return el;
};
const named = (text: string) => {
  const el = [...box.querySelectorAll<HTMLElement>('button, a')].find((b) => b.textContent?.trim() === text);
  if (!el) throw new Error('Missing button: ' + text);
  return el as HTMLButtonElement;
};
function fill(selector: string, value: string) {
  const el = get<HTMLInputElement | HTMLTextAreaElement>(selector);
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement : el instanceof HTMLSelectElement ? HTMLSelectElement : HTMLInputElement;
  act(() => {
    Object.getOwnPropertyDescriptor(proto.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
}
/** Choose where in the shop it goes. */
const place = (words: string) => act(() => [...box.querySelectorAll<HTMLLabelElement>('#pf-group label')].find((l) => l.textContent === words)!.querySelector('input')!.click());
/** Press, then let the save and the move to the first box finish. */
async function press(text: string) {
  await act(async () => {
    named(text).click();
    await new Promise((done) => setTimeout(done, 40));
  });
}
/** What a screen reader says with a box: its problem. */
const said = (selector: string) => {
  const id = get(selector).getAttribute('aria-describedby');
  return id && box.querySelector('#' + id)?.textContent;
};
/** Saves are answered like the server would, and photo uploads succeed. */
function server(answer: object = { id: 9, slug: 'lavender-tin', inShop: true }) {
  const saves: { url: string; method: string; body: Record<string, unknown> }[] = [];
  // Without XMLHttpRequest the photo goes out with fetch, answered here (sendForm; upload-progress.test.ts has the other way).
  vi.stubGlobal('XMLHttpRequest', undefined);
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    if (url === '/api/admin/upload') return Response.json({ success: true, data: { url: photo } });
    saves.push({ url, method: init.method!, body: JSON.parse(init.body as string) });
    return Response.json({ success: true, data: answer });
  }));
  return saves;
}
async function addPhoto(file = new File(['image'], 'tin.jpg', { type: 'image/jpeg' })) {
  const input = get('input[type="file"][multiple]');
  Object.defineProperty(input, 'files', { configurable: true, get: () => [file] });
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((done) => setTimeout(done, 40));
  });
}

describe('what a new product needs', () => {
  it('starts with one of it and no group, and never as made to order', () => {
    mount(<PieceForm menus={[menu()]} />);
    expect(get('#pf-made').checked).toBe(false);
    expect(get('#pf-qty').value).toBe('1');
    // Every kind is in sight, none is chosen, and it says that is fine.
    expect([...box.querySelectorAll('#pf-group label')].map((l) => l.textContent)).toEqual(['Jar candles', 'Gifts', 'Something else']);
    expect(box.querySelector('#pf-group :checked')).toBeNull();
    expect(get<HTMLElement>('#pf-group').textContent).toContain('You can skip this.');
    expect(box.querySelector('#pf-more')!.textContent).not.toContain('What kind of thing is it?');
    expect(box.querySelector('#pf-lead')).toBeNull();
    expect(get<HTMLDetailsElement>('#pf-more').open).toBe(false);
    expect(box.textContent).not.toMatch(/team|draft|7 days/i);
  });

  it('says what is missing beside each box and goes to the first, without a disabled button', async () => {
    const saves = server();
    mount(<PieceForm menus={[menu()]} />);
    expect(named('Put it in my shop').disabled).toBe(false);
    await press('Put it in my shop');
    expect(said('#pf-photo')).toContain('Add a photo');
    expect(said('#pf-name')).toBe('Type a name');
    expect(said('#pf-price')).toBe('Type a price');
    expect(said('#pf-qty')).toBeNull();
    expect(said('#pf-group')).toBeNull();
    expect(document.activeElement?.id).toBe('pf-photo');

    await addPhoto();
    expect(box.querySelector('img[alt="Photo 1"]')).not.toBeNull();
    expect(box.textContent).toContain('Photo added.');
    await press('Put it in my shop');
    expect(document.activeElement?.id).toBe('pf-name');
    fill('#pf-name', 'Lavender tin');
    expect(said('#pf-name')).toBeNull();
    await press('Put it in my shop');
    expect(document.activeElement?.id).toBe('pf-price');
    fill('#pf-price', 'lots');
    await press('Put it in my shop');
    expect(said('#pf-price')).toContain('“lots” isn’t a price.');
    expect(get('#pf-price').value).toBe('lots');
    fill('#pf-price', '14');
    // Emptied by the owner, how many there are is asked for: never guessed.
    fill('#pf-qty', '');
    await press('Put it in my shop');
    expect(document.activeElement?.id).toBe('pf-qty');
    expect(said('#pf-qty')).toContain('Type how many you have');
    expect(saves).toEqual([]);
  });

  it('says plainly that a photo failed, and keeps the way to add another', async () => {
    server();
    mount(<PieceForm menus={[menu()]} />);
    expect(box.textContent).not.toMatch(/JPG|MB/);
    await addPhoto(new File(['words'], 'notes.txt', { type: 'text/plain' }));
    expect(get<HTMLElement>('[role="alert"]').textContent).toContain('That photo wasn’t added.');
    expect(get<HTMLElement>('[role="alert"]').textContent).toContain('Try another photo.');
    expect(get<HTMLButtonElement>('#pf-photo').disabled).toBe(false);
  });

  it('does not put it in the shop when Enter is pressed in a box', () => {
    mount(<PieceForm menus={[menu()]} />);
    const key = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    act(() => { get('#pf-name').dispatchEvent(key); });
    expect(key.defaultPrevented).toBe(true);
  });
});

describe('what each button saves', () => {
  async function fillIn() {
    mount(<PieceForm menus={[menu()]} />);
    await addPhoto();
    fill('#pf-name', 'Lavender tin');
    fill('#pf-price', '14');
    fill('#pf-qty', '12');
    place('Gifts');
  }

  it('"Put it in my shop" saves a product customers can see, with the stock the owner typed', async () => {
    const saves = server();
    await fillIn();
    await press('Put it in my shop');
    expect(saves).toHaveLength(1);
    expect(saves[0]).toMatchObject({
      url: '/api/admin/pieces', method: 'POST',
      body: { name: 'Lavender tin', price: 14, images: [photo], menuId: 1, course: 'Gifts', visible: true, stock: { kind: 'in-stock', qty: 12 } },
    });
    expect(push).toHaveBeenCalledWith('/admin/pieces');
  });

  it('a photo, a name and a price are enough: one of it, in no group', async () => {
    const saves = server();
    mount(<PieceForm menus={[menu()]} />);
    await addPhoto();
    fill('#pf-name', 'Lavender tin');
    fill('#pf-price', '14');
    await press('Put it in my shop');
    expect(saves).toHaveLength(1);
    expect(saves[0].body).toMatchObject({ visible: true, course: '', stock: { kind: 'in-stock', qty: 1 } });
  });

  it('"Save for later" saves it hidden, with only a name and a price', async () => {
    const saves = server();
    mount(<PieceForm menus={[menu()]} />);
    await press('Save for later');
    expect(document.activeElement?.id).toBe('pf-name');
    expect(box.querySelector('#pf-photo-problem')).toBeNull();
    expect(box.querySelector('#pf-group-problem')).toBeNull();
    fill('#pf-name', 'Lavender tin');
    fill('#pf-price', '14');
    await press('Save for later');
    expect(saves[0].body).toMatchObject({ visible: false, images: [], stock: { kind: 'in-stock', qty: 1 } });
  });

  it('made to order is the owner’s own tick, and asks how many days', async () => {
    const saves = server();
    await fillIn();
    act(() => get('#pf-made').click());
    expect(get('#pf-lead').value).toBe('');
    await press('Put it in my shop');
    expect(document.activeElement?.id).toBe('pf-lead');
    expect(said('#pf-lead')).toBe('Type how many days it takes you.');
    fill('#pf-lead', '4');
    await press('Put it in my shop');
    expect(saves.map((s) => s.body.stock)).toEqual([{ kind: 'made-to-order', leadDays: 4 }]);
  });

  it('takes no group, and a new group once it has a name', async () => {
    const saves = server();
    await fillIn();
    place('Something else');
    await press('Put it in my shop');
    expect(document.activeElement?.id).toBe('pf-newgroup');
    expect(said('#pf-newgroup')).toBe('Type what you call it, like Gifts. Or press “Choose none”.');
    fill('#pf-newgroup', 'Tins');
    await press('Put it in my shop');
    expect(saves[0].body.course).toBe('Tins');
    act(() => root!.unmount());
    box.remove();
    await fillIn();
    await press('Choose none');
    expect(box.querySelector('#pf-group :checked')).toBeNull();
    await press('Put it in my shop');
    expect(saves[1].body.course).toBe('');
  });

  it('a kind typed again in other letters is the one that is there', async () => {
    const saves = server();
    await fillIn();
    place('Something else');
    fill('#pf-newgroup', ' jar CANDLES ');
    await press('Put it in my shop');
    expect(saves[0].body.course).toBe('Jar candles');
  });

  it('asks nothing about kinds in sight while the shop has none', () => {
    mount(<PieceForm menus={[menu({ courses: [] })]} />);
    expect(box.querySelector('#pf-group')).toBeNull();
    expect(get('#pf-newgroup').closest('details')!.id).toBe('pf-more');
  });

  it('asks which collection when none is in the shop, and says what that means', async () => {
    const saves = server();
    mount(<PieceForm menus={[menu({ status: 'draft', courses: [] })]} />);
    await press('Put it in my shop');
    expect(said('#pf-menu')).toBe('Choose a collection');
    fill('#pf-menu', '1');
    expect(box.textContent).toContain('Winter candles isn’t in your shop yet. Customers will see this when it is.');
    expect(saves).toEqual([]);
  });

  it('opens More choices when the box that needs an answer is folded inside it', async () => {
    const saves = server();
    mount(<PieceForm menus={[menu()]} />);
    await addPhoto();
    fill('#pf-name', 'Lavender tin');
    fill('#pf-price', '14');
    fill('#pf-qty', '6');
    fill('#pf-menu', '');
    expect(get<HTMLDetailsElement>('#pf-more').open).toBe(false);
    await press('Put it in my shop');
    expect(saves).toEqual([]);
    expect(get<HTMLDetailsElement>('#pf-more').open).toBe(true);
    expect(document.activeElement?.id).toBe('pf-menu');
    expect(said('#pf-menu')).toBe('Choose a collection');
  });

  it('says to look first when the connection drops on the way: it may be in the shop already', async () => {
    server();
    await fillIn();
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    await press('Put it in my shop');
    expect(get<HTMLElement>('[role="alert"]').textContent).toContain('Look in Products before you press the button again');
    expect(get('#pf-name').value).toBe('Lavender tin');
  });

  it('says what to do when there is no connection, and keeps what was typed', async () => {
    server();
    await fillIn();
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    await press('Put it in my shop');
    online.mockRestore();
    expect(get<HTMLElement>('[role="alert"]').textContent).toContain('It wasn’t saved. Check your internet');
    expect(get('#pf-name').value).toBe('Lavender tin');
    expect(named('Put it in my shop').disabled).toBe(false);
  });

  it('says to look first when the shop heard it but its answer got lost: pressing again could add it twice', async () => {
    server();
    await fillIn();
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>', { status: 502 })));
    await press('Put it in my shop');
    expect(get<HTMLElement>('[role="alert"]').textContent).toContain('Look in Products before you press the button again');
    expect(get('#pf-name').value).toBe('Lavender tin');
  });
});

describe('a product that is already there', () => {
  it('saves every kind of stock back exactly as it was', async () => {
    const kinds: Piece['stock'][] = [{ kind: 'in-stock', qty: 0 }, { kind: 'limited', total: 12, remaining: 3 }, { kind: 'made-to-order', leadDays: 7 }];
    for (const stock of kinds) {
      const saves = server();
      // In no group, as older products may be: that stays too.
      const before = piece({ stock, course: '', short: 'Small', care: 'Trim the wick', sizes: [{ label: 'Large', priceDelta: 5 }] });
      mount(<PieceForm menus={[menu()]} piece={before} />);
      await press('Save changes');
      const { id, slug, position, ...same } = before;
      expect([id, slug, position]).toEqual([7, 'lavender-tin', 0]);
      expect(saves[0].body).toMatchObject(same);
      expect(saves[0].body).not.toHaveProperty('intoShop');
      act(() => root!.unmount());
      box.remove();
    }
  });

  it('saves one that is in no group without asking for a group', async () => {
    const saves = server({ id: 7 });
    mount(<PieceForm menus={[menu()]} piece={piece({ course: '' })} />);
    fill('#pf-price', '15');
    await press('Save changes');
    expect(saves).toHaveLength(1);
    expect(saves[0].body).toMatchObject({ price: 15, course: '', menuId: 1, visible: true });
  });

  it('can be hidden, and a hidden one put back after saying how many', async () => {
    const saves = server();
    mount(<PieceForm menus={[menu()]} piece={piece()} />);
    await press('Hide it from customers');
    expect(saves[0].body.visible).toBe(false);
    act(() => root!.unmount());
    box.remove();
    mount(<PieceForm menus={[menu()]} piece={piece({ visible: false, stock: { kind: 'in-stock', qty: 0 } })} />);
    expect(box.textContent).toContain('Saved for later. Customers can’t see it yet.');
    await press('Put it in my shop');
    expect(document.activeElement?.id).toBe('pf-qty');
    fill('#pf-qty', '3');
    await press('Put it in my shop');
    expect(saves[1]).toMatchObject({ method: 'PUT', body: { visible: true, stock: { kind: 'in-stock', qty: 3 } } });
  });
});

describe('kept after a crash', () => {
  const old = {
    images: [], name: 'Plum tin', price: '9', short: '', story: '', menuId: '1', course: '', newCourse: false, stockKind: 'made-to-order' as const,
    total: '12', remaining: '', qty: '', leadDays: '7', name1: '', name2: '', finishes: [], swatches: true, sizes: [], persoOn: false,
    persoLabel: 'Name', persoMax: '12', persoPrice: '', persoRequired: false, material: '', care: '', offerChoice: false,
  };
  function Restored({ draft }: { draft: typeof old & { stockAsked?: boolean } }) {
    const { draft: now, remember } = useProductDraft();
    useEffect(() => remember(draft), [draft, remember]);
    return now ? <PieceForm menus={[menu()]} /> : null;
  }
  const back = (draft: typeof old & { stockAsked?: boolean }) =>
    mount(<ProductDraftProvider recovery={null} shop><Restored draft={draft} /></ProductDraftProvider>);

  it('brings back what was typed, but not a made-to-order nobody chose', () => {
    back(old);
    expect(box.textContent).toContain('We kept what you typed.');
    expect(get('#pf-name').value).toBe('Plum tin');
    expect(get('#pf-made').checked).toBe(false);
    expect(get('#pf-qty').value).toBe('1');
  });

  it('keeps made to order when the owner did choose it', () => {
    back({ ...old, stockAsked: true, leadDays: '5' });
    expect(get('#pf-made').checked).toBe(true);
    expect(get('#pf-lead').value).toBe('5');
  });
});

describe('what the list says afterwards', () => {
  const saved = (over: Partial<SavedProduct> = {}): SavedProduct =>
    ({ id: 9, name: 'Lavender tin', slug: 'lavender-tin', visible: true, inShop: true, what: 'new', needsPhoto: false, menuId: 1, live: true, ...over });
  function After({ product }: { product: SavedProduct }) {
    const { recordSave } = useProductDraft();
    useEffect(() => recordSave(product), [product, recordSave]);
    return <ProductStart href="/admin/pieces/new?menu=1" actionsClassName="" addClassName=""><i /></ProductStart>;
  }
  const show = (product: SavedProduct) => <ProductDraftProvider recovery={null} shop><After product={product} /></ProductDraftProvider>;

  it('says it is in the shop, with its page as the next step, and puts the cursor there', () => {
    at.path = '/admin/pieces';
    const product = saved();
    mount(show(product));
    expect(get<HTMLElement>('#last-saved').textContent).toBe('✓ Lavender tin is in your shop.');
    expect(document.activeElement?.contains(get('#last-saved'))).toBe(true);
    expect(named('See it on my site').getAttribute('href')).toBe('/piece/lavender-tin');
    expect(box.textContent).not.toContain('Have more?');
    // One way to add the next one, right under it.
    expect(named('Add a product').getAttribute('href')).toBe('/admin/pieces/new?menu=1');
    // News once: gone after the owner goes somewhere else.
    at.path = '/admin/orders';
    act(() => root!.render(show(product)));
    expect(box.querySelector('#last-saved')).toBeNull();
  });

  it('says how many there are of a new one, with one press to change it', () => {
    at.path = '/admin/pieces';
    mount(show(saved({ have: 1 })));
    expect(get<HTMLElement>('#last-saved').textContent).toBe('✓ Lavender tin is in your shop.You have 1.');
    expect(named('Have more? Type how many').getAttribute('href')).toBe('/admin/pieces/9?edit=count');
  });

  it('marks the one just added in the list, in words', () => {
    at.path = '/admin/pieces';
    const list = <MenuPieceList menuId={1} status="current" courses={[{ name: 'Gifts', pieces: [piece(), piece({ id: 9, name: 'Lavender tin' })] }]} />;
    const inList = (product: SavedProduct) => <ProductDraftProvider recovery={null} shop><After product={product} />{list}</ProductDraftProvider>;
    mount(inList(saved()));
    expect([...box.querySelectorAll('li')].map((li) => li.textContent!.includes('Just added'))).toEqual([false, true]);
    expect(box.textContent).toContain('Rename or move');
    expect(box.textContent).not.toMatch(/\border\b/);
    act(() => root!.unmount());
    box.remove();
    mount(inList(saved({ what: 'changed' })));
    expect(box.textContent).not.toContain('Just added');
  });

  it('never says a product is in the shop when customers cannot see it', () => {
    const text = (over: Partial<SavedProduct>) => Object.values(savedMessage(saved(over), 'collection')).join(' ').trim();
    expect(text({ visible: false, inShop: false })).toBe('Lavender tin is saved for later. Customers can’t see it yet.');
    expect(text({ visible: false, inShop: false, what: 'hidden' })).toBe('Lavender tin is hidden. Customers can’t see it now.');
    expect(text({ inShop: false })).toBe('Lavender tin is saved. Customers can’t buy it now, because its collection isn’t in your shop.');
    expect(text({ live: false })).toBe('Lavender tin is in your shop. Customers will see it when your shop opens.');
    expect(text({ what: 'changed' })).toBe('Lavender tin is saved. Customers see your changes now.');
    expect(productState(true, 'draft', 'collection').inShop).toBe(false);
    expect(productState(true, null, 'collection').inShop).toBe(false);
  });

  it('tells in the list whether customers can see each product', () => {
    mount(<MenuPieceList menuId={1} status="current" courses={[{ name: 'Gifts', pieces: [
      piece(), piece({ id: 8, name: 'Plum tin', visible: false, images: [], stock: { kind: 'in-stock', qty: 0 } }),
    ] }]} />);
    const [tin, plum] = [...box.querySelectorAll('li')].map((li) => li.textContent);
    expect(tin).toContain('$14 · 5 left');
    expect(tin).toContain('In your shop');
    expect(plum).toContain('Saved for later. Customers can’t see it yet. It needs a photo.');
    expect(plum).not.toMatch(/Sold out|draft/);
  });

  it('says what is not in the shop yet only when there is some', () => {
    at.path = '/admin/pieces';
    const link = (count: number) => <ProductDraftProvider recovery={null} shop><UnfinishedLink from="pieces" pages={[]} menuIds={[]} productCount={count} setup={0} /></ProductDraftProvider>;
    mount(link(0));
    expect(box.textContent).toBe('');
    act(() => root!.render(link(2)));
    expect(box.textContent).toContain('Not in your shop yet2 products');
  });
});

describe('the save route', () => {
  beforeEach(() => {
    current = openMemoryDb();
    const dir = path.join(process.cwd(), 'migrations');
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) current.exec(readFileSync(path.join(dir, f), 'utf8'));
    current.exec('DELETE FROM products; DELETE FROM menus;');
  });
  const tin = { name: 'Lavender tin', price: 14, images: [photo], stock: { kind: 'in-stock', qty: 12 }, menuId: null, visible: true };
  const send = async (body: object) => ((await (await POST(new Request('http://x/api/admin/pieces', { method: 'POST', body: JSON.stringify(body) }))).json()) as { data: { id: number; slug: string; inShop: boolean } }).data;
  const menus = () => current.prepare('SELECT id, status FROM menus').all();

  it('makes the first collection for a shop that has none, so "in your shop" is true, and only once', async () => {
    expect(await send({ ...tin, intoShop: true })).toMatchObject({ slug: 'lavender-tin', inShop: true });
    expect(await send({ ...tin, name: 'Plum tin', intoShop: true })).toMatchObject({ inShop: true });
    expect(menus()).toHaveLength(1);
  });

  it('makes none for a product saved for later, or without being asked, or beside another collection', async () => {
    expect(await send({ ...tin, visible: false, intoShop: true })).toMatchObject({ inShop: false });
    expect(await send(tin)).toMatchObject({ inShop: false });
    expect(menus()).toEqual([]);
    current.exec("INSERT INTO menus (slug, title, status) VALUES ('spring', 'Spring', 'draft')");
    expect(await send({ ...tin, intoShop: true })).toMatchObject({ inShop: false });
    expect(menus()).toHaveLength(1);
  });
});

describe('how many there are', () => {
  it('counts with minus and plus, asks only about the first guess, and stops at 0', () => {
    mount(<PieceForm menus={[menu()]} />);
    const qty = () => box.querySelector<HTMLInputElement>('#pf-qty')!;
    const press = (name: string) => act(() => box.querySelector<HTMLButtonElement>(`[aria-label="${name}"]`)!.click());
    expect(qty().value).toBe('1');
    expect(box.textContent).toContain('Have more than 1?');
    press('One more');
    expect(qty().value).toBe('2');
    expect(box.textContent).not.toContain('Have more than 1?');
    expect(box.textContent).toContain('You have 2');
    press('One less'); press('One less'); press('One less');
    expect(qty().value).toBe('0');
    // Still there for the keyboard: a button that goes dead under it loses the person's place.
    expect(box.querySelector<HTMLButtonElement>('[aria-label="One less"]')!.disabled).toBe(false);
  });
});
