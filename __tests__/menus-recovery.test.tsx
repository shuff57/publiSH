// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import MenusForm from '@/components/admin-ui/MenusForm';
import type { SiteMenus } from '@/lib/site-menus';

vi.mock('@/components/admin-ui/PhotoPicker', () => ({ default: () => null }));
const initial: SiteMenus = { header: [], footer: { heading: 'Links', items: [], tagline: 'Before' } };
let root: Root;
let container: HTMLDivElement;
const pages = [{ label: 'Home', href: '/' }];
const button = (text: string) => [...container.querySelectorAll('button')].find(el => el.textContent?.trim() === text)!;
const render = async (menus: SiteMenus & { revision?: string } = initial) => { await act(async () => root.render(<MenusForm menus={menus} pages={pages} />)); };
const click = async (el: HTMLElement) => { expect(el).toBeTruthy(); await act(async () => el.click()); };
const input = async (el: HTMLInputElement | HTMLTextAreaElement, value: string) => {
  expect(el).toBeTruthy();
  await act(async () => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
};
beforeEach(() => {
  sessionStorage.clear();
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

describe('unfinished menu edits', () => {
  it('keeps the typed menu and shows the conflict when a newer menu was saved', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ success: false, error: 'The menus changed in another tab. Your edits are still here.' }), { status: 409 })));
    await render({ ...initial, revision: 'old-revision' });
    await input(container.querySelector<HTMLInputElement>('#mn-note')!, 'My note');
    await act(async () => container.querySelector('form')!.requestSubmit());
    expect(container.querySelector<HTMLInputElement>('#mn-note')!.value).toBe('My note');
    expect(container.textContent).toContain('The menus changed in another tab');
    const request = vi.mocked(fetch).mock.calls[0][1] as RequestInit;
    expect(JSON.parse(String(request.body)).revision).toBe('old-revision');
  });

  it('offers to restore a form after it unmounts and refuses stale copies', async () => {
    await render();
    await input(container.querySelector<HTMLInputElement>('#mn-note')!, 'Unfinished note');
    await act(async () => root.unmount());
    root = createRoot(container);
    await render();
    await click(button('Restore my edits'));
    expect(container.querySelector<HTMLInputElement>('#mn-note')!.value).toBe('Unfinished note');
    await act(async () => root.unmount());
    root = createRoot(container);
    await render({ ...initial, footer: { ...initial.footer, tagline: 'Someone else changed this' } });
    expect(button('Restore my edits')).toBeUndefined();
    expect(container.textContent).toContain('The menus changed since this copy was saved');
  });

  it('offers to restore a partially written link', async () => {
    await render();
    const summary = [...container.querySelectorAll('summary')].find(el => el.textContent === 'Top links')!;
    await click(summary);
    await click(button('Add a link'));
    await click(button('Enter a web address'));
    await input([...container.querySelectorAll('input')].find(el => el.closest('label')?.textContent?.includes('Link text'))!, 'Unfinished link');
    await act(async () => root.unmount());
    root = createRoot(container);
    await render();
    await click([...container.querySelectorAll('summary')].find(el => el.textContent === 'Top links')!);
    await click(button('Restore unfinished link'));
    expect([...container.querySelectorAll('input')].some(el => el.value === 'Unfinished link')).toBe(true);
  });

  it('does not restore a link onto a menu that changed elsewhere', async () => {
    await render();
    await click([...container.querySelectorAll('summary')].find(el => el.textContent === 'Top links')!);
    await click(button('Add a link'));
    await click(button('Enter a web address'));
    await input([...container.querySelectorAll('input')].find(el => el.closest('label')?.textContent?.includes('Link text'))!, 'Unfinished link');
    await act(async () => root.unmount());
    root = createRoot(container);
    await render({ ...initial, header: [{ label: 'Changed elsewhere', href: '/' }] });
    await click([...container.querySelectorAll('summary')].find(el => el.textContent === 'Top links')!);
    expect(button('Restore unfinished link')).toBeUndefined();
    expect(container.textContent).toContain('These links changed since your unfinished edit');
  });
});
