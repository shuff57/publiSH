// @vitest-environment happy-dom
// Using the rich-text Link button (components/builder/Fields.tsx RichTools) with a keyboard: what goes into the words,
// and where focus goes. Made-up pages only.
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { Field, type FieldEnv } from '@/components/builder/Fields';
import type { FieldDef } from '@/lib/builder/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const env: FieldEnv = {
  ImageField: () => null,
  linkSuggestions: [{ href: '/', label: 'Home' }, { href: '/custom', label: 'Requests' }],
  folder: 'test',
  pageSections: [{ anchor: 'faq', label: 'Questions' }],
};
const def: FieldDef = { kind: 'rich', key: 'body', label: 'Words', max: 2000 };

let root: Root | null = null;
let box: HTMLElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  box?.remove();
  root = null;
  box = null;
});

function mount(start: string) {
  const seen: string[] = [];
  function Host() {
    const [v, setV] = useState(start);
    return <Field def={def} value={v} env={env} onChange={(x) => { seen.push(x as string); setV(x as string); }} />;
  }
  box = document.createElement('div');
  document.body.appendChild(box);
  root = createRoot(box);
  act(() => root!.render(<Host />));
  return seen;
}

const area = () => box!.querySelector('textarea')!;
const linkBtn = () => box!.querySelector<HTMLButtonElement>('button[aria-label="Link"]')!;
const button = (words: string) => [...box!.querySelectorAll('button')].find((b) => b.textContent === words)!;
const panel = () => box!.querySelector<HTMLElement>('[role="group"]');
function select(a: number, b: number) {
  area().focus();
  area().setSelectionRange(a, b);
}
function setValue(el: HTMLInputElement | HTMLSelectElement, value: string) {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
}
const key = (el: Element, k: string) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));

// The first mount is slow when the full suite runs in parallel.
describe('the Link panel', { timeout: 30_000 }, () => {
  it('opens on the chosen kind, and Escape closes it and gives focus back to the Link button', () => {
    const seen = mount('Hello there');
    select(6, 11);
    act(() => linkBtn().click());
    expect(linkBtn().getAttribute('aria-expanded')).toBe('true');
    expect(panel()).not.toBeNull();
    expect(document.activeElement).toBe(panel()!.querySelector('input[type="radio"]:checked'));
    act(() => key(document.activeElement!, 'Escape'));
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(linkBtn());
    expect(seen).toEqual([]);
  });

  it('Cancel closes it with the words unchanged and focus on the Link button', () => {
    const seen = mount('Hello there');
    select(6, 11);
    act(() => linkBtn().click());
    act(() => button('Cancel').click());
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(linkBtn());
    expect(seen).toEqual([]);
  });

  it('Apply links the selected words to the page picked, as [words](path)', () => {
    const seen = mount('Hello there');
    select(6, 11);
    act(() => linkBtn().click());
    act(() => setValue(panel()!.querySelector('select')!, '/custom'));
    act(() => button('Apply').click());
    expect(seen).toEqual(['Hello [there](/custom)']);
    expect(panel()).toBeNull();
  });

  it('a section on this page, from the keyboard: Enter in a box applies', () => {
    const seen = mount('Read the questions');
    select(9, 18);
    act(() => linkBtn().click());
    act(() => panel()!.querySelector<HTMLInputElement>('input[value="phone"]')!.click());
    const tel = panel()!.querySelector<HTMLInputElement>('input[type="tel"]')!;
    act(() => setValue(tel, '5550100'));
    act(() => key(tel, 'Enter'));
    expect(seen).toEqual(['Read the [questions](tel:5550100)']);
  });

  it('opens on a link that is there with its place filled in, changes only that, and Remove link takes it off', () => {
    const seen = mount('Ask [our team](/custom) today');
    select(7, 7);
    act(() => linkBtn().click());
    expect(panel()!.getAttribute('aria-label')).toBe('Change this link');
    expect(panel()!.querySelector('select')!.value).toBe('/custom');
    act(() => setValue(panel()!.querySelector('select')!, '/'));
    act(() => button('Apply').click());
    expect(seen.at(-1)).toBe('Ask [our team](/) today');
    select(7, 7);
    act(() => linkBtn().click());
    act(() => button('Remove link').click());
    expect(seen.at(-1)).toBe('Ask our team today');
  });

  it('words changed while the panel is open: Apply uses the selection as it is then, not the old place', () => {
    const seen = mount('Hello there');
    select(6, 11);
    act(() => linkBtn().click());
    act(() => {
      const el = area();
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, 'Oh, Hello there');
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(seen.at(-1)).toBe('Oh, Hello there');
    area().setSelectionRange(10, 15);
    act(() => setValue(panel()!.querySelector('select')!, '/custom'));
    act(() => button('Apply').click());
    expect(seen.at(-1)).toBe('Oh, Hello [there](/custom)');
  });

  it('will not write a link the page would show as typed, and says why', () => {
    const seen = mount('Call us');
    select(0, 4);
    act(() => linkBtn().click());
    act(() => panel()!.querySelector<HTMLInputElement>('input[value="phone"]')!.click());
    act(() => setValue(panel()!.querySelector<HTMLInputElement>('input[type="tel"]')!, '555 0100'));
    act(() => button('Apply').click());
    expect(seen).toEqual([]);
    expect(panel()!.querySelector('[role="alert"]')!.textContent).toMatch(/cannot hold spaces or brackets/);
  });
});
