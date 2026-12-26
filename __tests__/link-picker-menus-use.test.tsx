// @vitest-environment happy-dom
// Using the picker in Admin → Menus (components/admin-ui/MenusForm.tsx): what Save sends after picking. Made-up pages only.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SiteMenus } from '@/lib/site-menus';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh() {}, push() {} }), usePathname: () => '/' }));
const { default: MenusForm } = await import('@/components/admin-ui/MenusForm');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const pages = [
  { href: '/', label: 'Home' },
  { href: '/custom', label: 'Requests' },
];

let root: Root | null = null;
let box: HTMLElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  box?.remove();
  root = null;
  box = null;
  vi.unstubAllGlobals();
});

function mount(menus: SiteMenus) {
  const sent: SiteMenus[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)));
    return new Response(JSON.stringify({ success: true }), { status: 200 });
  }));
  box = document.createElement('div');
  document.body.appendChild(box);
  root = createRoot(box);
  act(() => root!.render(<MenusForm menus={menus} pages={pages} />));
  const editAll = [...box.querySelectorAll('button')].find(b => b.textContent === 'Edit all links');
  if (editAll) act(() => editAll.click());
  return sent;
}

function setValue(el: HTMLInputElement | HTMLSelectElement, value: string) {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
}
const fieldset = (legend: string) => [...box!.querySelectorAll('fieldset')].find((f) => f.querySelector(':scope > legend')?.textContent === legend)!;
async function save() {
  await act(async () => {
    box!.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
}

// The first mount of the whole form is slow when the full suite runs in parallel.
describe('saving menus picked with the picker', { timeout: 30_000 }, () => {
  it('sends the same shape, with each link the string the picker built', async () => {
    const sent = mount({ header: [{ label: '', href: '' }, { label: 'Call', href: 'tel:555 0100' }], footer: { heading: 'Pages', items: [{ label: 'Old', href: '/not-listed' }], tagline: 'Hi' } });
    const header = fieldset('Header menu');
    const link = (n: number) => [...header.querySelectorAll('fieldset')].find((f) => f.querySelector('legend')?.textContent === `Link ${n} goes to`)!;
    // Link 1: pick a page; its empty words take the page's name.
    act(() => setValue(link(1).querySelector('select')!, '/custom'));
    // Link 2: switch to an email address.
    const link2 = link(2);
    act(() => link2.querySelector<HTMLInputElement>('input[type="radio"][value="email"]')!.click());
    act(() => setValue(link2.querySelector<HTMLInputElement>('input[inputmode="email"]')!, 'hi@example.com'));
    await save();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toEqual({
      header: [{ label: 'Requests', href: '/custom' }, { label: 'Call', href: 'mailto:hi@example.com' }],
      footer: { heading: 'Pages', items: [{ label: 'Old', href: '/not-listed' }], tagline: 'Hi' },
    });
  });

  it('leaves an unknown saved link exactly as it was', async () => {
    const sent = mount({ header: [{ label: 'Steps', href: '#studio-steps-tit', show: 'home' }], footer: { heading: 'Pages', items: [], tagline: '' } });
    expect(box!.querySelector<HTMLInputElement>('input[inputmode="url"]')!.value).toBe('#studio-steps-tit');
    await save();
    expect(sent[0].header).toEqual([{ label: 'Steps', href: '#studio-steps-tit', show: 'home' }]);
  });

  it('a header note link is kept, changed, or left out when there is none', async () => {
    const sent = mount({ header: [], headerInfo: { logo: null, fields: [{ label: 'Name', value: 'Test Club', href: '/' }, { label: 'Date', value: '{today}' }] }, footer: { heading: 'Pages', items: [], tagline: '' } });
    await save();
    expect(sent[0].headerInfo?.fields).toEqual([{ label: 'Name', value: 'Test Club', href: '/' }, { label: 'Date', value: '{today}' }]);
    const note2 = fieldset('Note 2 links to (optional)');
    act(() => setValue(note2.querySelector('select')!, '/custom'));
    // Note 1: a web address, then cleared: the href is left out altogether.
    const note1 = fieldset('Note 1 links to (optional)');
    act(() => note1.querySelector<HTMLInputElement>('input[type="radio"][value="web"]')!.click());
    await save();
    expect(sent[1].headerInfo?.fields).toEqual([{ label: 'Name', value: 'Test Club' }, { label: 'Date', value: '{today}', href: '/custom' }]);
  });
});
