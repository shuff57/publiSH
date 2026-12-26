// @vitest-environment happy-dom
// One photo chosen in the photo box (components/admin-ui/PhotoLibrary.tsx): what is said while it goes, and that
// "Cancel" keeps the photo that was there.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import PhotoPicker from '@/components/admin-ui/PhotoPicker';

vi.mock('@/lib/image-compress', () => ({ compressImage: async (f: File) => f }));

/** The browser's sender, which waits until the test lets it finish. */
class Sender {
  static last: Sender;
  upload: { onprogress?: (e: unknown) => void } = {};
  status = 0; responseText = ''; onload = () => {}; onerror = () => {}; onabort = () => {}; aborted = false;
  constructor() { Sender.last = this; }
  open() {}
  send() {}
  abort() { this.aborted = true; this.onabort(); }
  part(loaded: number) { this.upload.onprogress!({ lengthComputable: true, loaded, total: 100 }); }
  done(url: string) { this.status = 200; this.responseText = JSON.stringify({ success: true, data: { url } }); this.onload(); }
}
const settle = (ms = 30) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
let root: Root;
let changed: string[][];
const box = () => document.querySelector('dialog')!;
const said = () => box().querySelector('[role=status]')?.textContent;

beforeEach(async () => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('XMLHttpRequest', Sender);
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ success: true, data: { photos: [], more: false } })));
  changed = [];
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root.render(<PhotoPicker single folder="home" value={['/old.webp']} onChange={(v) => { changed.push(v); }} />));
  await act(async () => [...document.querySelectorAll('button')].find((b) => /photo/i.test(b.textContent!) && b.getAttribute('aria-haspopup') === 'dialog')!.click());
  await settle();
  const files = box().querySelector<HTMLInputElement>('input[type=file]')!;
  Object.defineProperty(files, 'files', { value: [new File(['x'], 'cup.png', { type: 'image/png' })], configurable: true });
  await act(async () => { files.dispatchEvent(new Event('change', { bubbles: true })); });
  await settle();
});
afterEach(async () => { await act(async () => root.unmount()); document.body.innerHTML = ''; vi.unstubAllGlobals(); });

it('says the photo is on its way, then that it is there, and then closes', async () => {
  await act(async () => Sender.last.part(40));
  expect(box().textContent).toContain('Adding your photo…');
  expect(said()).toBe('Your new photo is on its way.');
  expect(box().querySelector<HTMLElement>('i[style]')!.style.width).toBe('40%');
  await act(async () => Sender.last.done('/new.webp'));
  await settle();
  expect(changed).toEqual([['/new.webp']]);
  expect(said()).toBe('Your new photo is there.');
  await settle(1000);
  expect(box().hasAttribute('open')).toBe(false);
});

it('"Cancel" stops it: the old photo stays and nothing is reported as wrong', async () => {
  await act(async () => [...box().querySelectorAll('button')].find((b) => b.textContent === 'Cancel')!.click());
  await settle();
  expect(Sender.last.aborted).toBe(true);
  expect(changed).toEqual([]);
  expect(document.activeElement?.getAttribute('aria-haspopup')).toBe('dialog');
  expect(document.querySelector('[role=alert]')?.textContent || '').toBe('');
});
