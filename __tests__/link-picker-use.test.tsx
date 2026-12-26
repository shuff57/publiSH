// @vitest-environment happy-dom
// Using the "Goes to" picker (components/builder/LinkField.tsx): what it stores as you pick. Made-up pages only.
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import LinkField from '@/components/builder/LinkField';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const pages = [
  { href: '/', label: 'Home' },
  { href: '/contact', label: 'Contact' },
];
const sections = [{ anchor: 'steps', label: 'How it works' }];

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
    return <LinkField value={v} pages={pages} sections={sections} onChange={(h) => { seen.push(h); setV(h); }} />;
  }
  box = document.createElement('div');
  document.body.appendChild(box);
  root = createRoot(box);
  act(() => root!.render(<Host />));
  return seen;
}

function setValue(el: HTMLInputElement | HTMLSelectElement, value: string) {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
}
const radio = (kind: string) => box!.querySelector<HTMLInputElement>(`input[type="radio"][value="${kind}"]`)!;

describe('picking where a button goes', () => {
  it('stores a page as its path, and a section on it as path#name', () => {
    const seen = mount('');
    act(() => setValue(box!.querySelector('select')!, '/contact'));
    expect(seen.at(-1)).toBe('/contact');
    act(() => setValue(box!.querySelector<HTMLInputElement>('input[placeholder^="its link"]')!, 'Hours'));
    expect(seen.at(-1)).toBe('/contact#hours');
  });

  it('stores a section of this page as #name', () => {
    const seen = mount('');
    act(() => radio('section').click());
    act(() => setValue(box!.querySelector('select')!, 'steps'));
    expect(seen.at(-1)).toBe('#steps');
    expect(box!.textContent).toContain('Goes to the “How it works” section on this page.');
  });

  it('stores a phone and an email with their prefix', () => {
    const seen = mount('');
    act(() => radio('phone').click());
    act(() => setValue(box!.querySelector<HTMLInputElement>('input[type="tel"]')!, '555 0100'));
    expect(seen.at(-1)).toBe('tel:555 0100');
    act(() => radio('email').click());
    expect(seen.at(-1)).toBe('');
    act(() => setValue(box!.querySelector<HTMLInputElement>('input[inputmode="email"]')!, 'hi@example.com'));
    expect(seen.at(-1)).toBe('mailto:hi@example.com');
  });

  it('keeps the web address box while typing something that looks like a listed page', () => {
    const seen = mount('');
    act(() => radio('web').click());
    act(() => setValue(box!.querySelector<HTMLInputElement>('input[type="text"]')!, '/'));
    expect(seen.at(-1)).toBe('/');
    expect(radio('web').checked).toBe(true);
    expect(box!.querySelector('select')).toBeNull();
  });

  it('shows an unknown saved value as typed and leaves it alone until it is edited', () => {
    const seen = mount('#studio-steps-tit');
    expect(box!.querySelector<HTMLInputElement>('input[type="text"]')!.value).toBe('#studio-steps-tit');
    expect(radio('web').checked).toBe(true);
    expect(seen).toEqual([]);
  });
});
