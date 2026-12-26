// @vitest-environment happy-dom
// A class half typed is kept on this device until it is added (components/admin-ui/ClassDraft.tsx, ClassForm.tsx).
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }), usePathname: () => '/admin/classes/new' }));
vi.mock('@/components/admin-ui/PhotoPicker', () => ({ default: () => null }));

import ClassForm from '@/components/admin-ui/ClassForm';
import { UnfinishedClass } from '@/components/admin-ui/ClassDraft';
import { ProductDraftProvider } from '@/components/admin-ui/NewProductDraft';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const key = btoa('k'.repeat(32));
let root: Root;
let box: HTMLElement;
const settle = () => act(async () => { await new Promise((done) => setTimeout(done, 60)); });
async function open(element: ReactElement) {
  if (box) { act(() => root.unmount()); box.remove(); }
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
  act(() => root.render(<ProductDraftProvider recovery={key} shop={false}>{element}</ProductDraftProvider>));
  await settle();
}
const slots = () => Object.keys(localStorage).filter((k) => k.includes('class'));
async function fill(id: string, value: string) {
  const el = box.querySelector<HTMLInputElement>('#' + id)!;
  act(() => {
    Object.getOwnPropertyDescriptor(el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
  await settle();
}
const leaving = () => {
  const e = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(e);
  return e.defaultPrevented;
};
const form = <ClassForm today="2026-12-22" address="214 Orchard Street" people={10} />;

beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

it('opening the form and leaving it alone keeps nothing and asks nothing', async () => {
  await open(form);
  expect(box.querySelector<HTMLInputElement>('#cl-seats')!.value).toBe('10');
  expect(slots()).toEqual([]);
  expect(leaving()).toBe(false);
  await open(<UnfinishedClass />);
  expect(box.textContent).toBe('');
});

it('what was typed is there again, Classes offers to finish it, and it can be started again', async () => {
  await open(form);
  await fill('cl-name', 'Wreath candles');
  expect(box.textContent).toContain('Still needed: day, time and price. What you typed is safe.');
  expect(slots()).toHaveLength(1);
  expect(localStorage.getItem(slots()[0])).not.toContain('Wreath');
  expect(leaving()).toBe(false);
  await open(<UnfinishedClass />);
  expect(box.querySelector('a')!.textContent).toBe('Finish adding Wreath candles');
  expect(box.querySelector('a')!.getAttribute('href')).toBe('/admin/classes/new');
  await open(form);
  expect(box.textContent).toContain('We kept what you typed.');
  expect(box.querySelector<HTMLInputElement>('#cl-name')!.value).toBe('Wreath candles');
  window.confirm = () => true;
  act(() => [...box.querySelectorAll('button')].find((b) => b.textContent === 'Start again')!.click());
  await settle();
  expect(box.querySelector<HTMLInputElement>('#cl-name')!.value).toBe('');
  expect(slots()).toEqual([]);
});

it('asks before leaving when this browser cannot keep it', async () => {
  vi.stubGlobal('localStorage', { getItem: () => null, removeItem: () => {}, setItem: () => { throw new Error('full'); } });
  await open(form);
  await fill('cl-name', 'Wreath candles');
  expect(box.textContent).toContain('Not saved yet. Save it before you leave this page.');
  expect(leaving()).toBe(true);
});

it('is gone once the class is added', async () => {
  vi.stubGlobal('fetch', async () => Response.json({ success: true, data: { id: 5, slug: 'wreath-candles', days: [] } }));
  await open(form);
  await fill('cl-name', 'Wreath candles');
  await fill('cl-price', '30');
  act(() => box.querySelector<HTMLButtonElement>('#cl-0-day')!.click());
  act(() => box.querySelector<HTMLButtonElement>('[data-day="2026-12-27"]')!.click());
  await fill('cl-0-starts', '10:00');
  expect(slots()).toHaveLength(1);
  act(() => { box.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  await settle();
  expect(box.querySelector('h1')!.textContent).toBe('Wreath candles');
  expect(slots()).toEqual([]);
});

it('when the answer never came, Classes says to look for it first, and never that it is not on the site', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('dropped'); }));
  await open(<ClassForm today="2026-12-22" address="214 Orchard Street" people={10} />);
  await fill('cl-name', 'Wreath candles');
  await fill('cl-price', '45');
  const day = box.querySelector<HTMLButtonElement>('[aria-haspopup]')!;
  act(() => day.click());
  act(() => box.querySelector<HTMLButtonElement>('[data-day="2026-12-26"]')!.click());
  const [starts, ends] = [...box.querySelectorAll('select')];
  await fill(starts.id, '10:00');
  await fill([...box.querySelectorAll('select')][1].id || ends.id, '12:00');
  await act(async () => { box.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await new Promise((d) => setTimeout(d, 80)); });
  expect(box.textContent).toContain('We could not check that it was saved.');
  await settle();
  await open(<UnfinishedClass />);
  expect(box.textContent).toContain('It may be added already. Look for it in your classes below first.');
  expect(box.textContent).not.toContain('not on your site');
});
