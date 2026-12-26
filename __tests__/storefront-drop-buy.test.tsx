// @vitest-environment happy-dom
// A drop shop's buy box in a browser: typing a quantity, and the price of a size that costs more. Made-up shops only.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import './helpers/test-sites';

const addItem = vi.fn();
vi.mock('@/lib/cart', () => ({ useCart: () => ({ addItem }) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { default: AddToCart } = await import('@/components/storefront/drop/AddToCart');
type Piece = import('@/lib/catalog-types').Piece;

const piece = (over: Partial<Piece> = {}): Piece => ({
  id: 1, slug: 'red-hoodie', name: 'Red hoodie', menuId: 1, course: '', short: '', story: '', material: '', care: '', price: 40, images: [], finishes: [], sizes: [],
  optionNames: { first: '', second: '' }, personalization: null, stock: { kind: 'in-stock', qty: 30 }, visible: true, position: 0, ...over,
});

let root: Root;
beforeEach(() => {
  addItem.mockClear();
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} });
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});
const show = (p: Piece) => act(async () => root.render(<AddToCart piece={p} available />));
const box = () => document.querySelector<HTMLInputElement>('#qty-input')!;
const put = (el: HTMLElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  });
const press = () => act(async () => document.querySelector<HTMLElement>('[data-track="add_to_cart"]')!.click());

it('clearing the quantity leaves it empty, so typing 3 gives 3', async () => {
  await show(piece());
  await put(box(), '');
  expect(box().value).toBe('');
  await put(box(), '3');
  expect(box().value).toBe('3');
  await press();
  expect(addItem).toHaveBeenCalledWith(expect.objectContaining({ qty: 3 }));
});

it('an empty box counts as one when it is left or added, and never more than there are', async () => {
  await show(piece({ stock: { kind: 'in-stock', qty: 4 } }));
  await put(box(), '');
  await act(async () => box().dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
  expect(box().value).toBe('1');
  await put(box(), '');
  await press();
  expect(addItem).toHaveBeenLastCalledWith(expect.objectContaining({ qty: 1 }));
  expect(box().value).toBe('1');
  await put(box(), '9');
  expect(box().value).toBe('4');
});

it('a size that costs more shows its price before it goes in the cart, at that price', async () => {
  await show(piece({ sizes: [{ label: 'M', priceDelta: 0 }, { label: 'XXL', note: 'boxy', priceDelta: 5 }], optionNames: { first: '', second: 'Fit' } }));
  await press();
  expect(document.querySelector('[role="alert"]')!.textContent).toBe('Please select a Fit.');
  const select = document.querySelector<HTMLElement>('#size-select')!;
  await put(select, 'M');
  expect(document.body.textContent).not.toContain('Price:');
  await put(select, 'XXL');
  expect(document.body.textContent).toContain('Price: $45.00');
  await press();
  expect(addItem).toHaveBeenCalledWith(expect.objectContaining({ price: 45, optionsLabel: 'XXL (boxy)', choice: { finish: undefined, size: 'XXL', text: undefined } }));
});
