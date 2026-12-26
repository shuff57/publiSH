// @vitest-environment happy-dom
// Two new logos, one after the other or from two places (PageDoc.logo, logoFrom), in the real page editor beside a stand-in for the
// server that refuses like the real one: the owner's own newest choice always goes out, and an older one never replaces a newer one unasked.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PageDoc, PageLogo } from '@/lib/builder/types';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }), useSearchParams: () => new URLSearchParams(), usePathname: () => '/admin/pages/home' }));
/** Uploads under way: each comes in when the test says so. */
let uploads: (() => void)[] = [], next = '';
vi.mock('@/components/admin-ui/PhotoPicker', () => ({
  default: ({ onChange, noun }: { onChange: (urls: string[]) => void; noun?: string }) => <button type="button" data-pick={noun ?? 'photo'} onClick={() => { const src = next; uploads.push(() => onChange([src])); }}>pick</button>,
  imageFiles: () => [],
}));
const { default: PageEditor } = await import('@/components/site-sections/PageEditor');
const { SECTION_DEFS } = await import('@/components/site-sections/defs');
const { newSection } = await import('@/lib/builder/ops');
const { logoIsOld, logoKey } = await import('@/lib/builder/logo');
const { DEFAULT_THEME } = await import('@/lib/site-theme');

const url = (n: string) => `/api/images/products/header-logo/${n}.png`;
const A: PageLogo = { src: url('a'), height: 36 };
const REFUSED = 'The logo on your site was changed after you picked this one.';
let root: Root, live: PageLogo | null, sent: PageDoc[], drafts: PageDoc[], release: (() => void) | null, holding: boolean, broken: 'before' | 'after' | null;
const menus = () => ({ header: [{ label: 'Home', href: '/' }], footer: { heading: 'L', items: [], tagline: 'T' }, headerInfo: { logo: live, fields: [] }, revision: `r${logoKey(live)}` });
beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  sessionStorage.clear();
  live = A; sent = []; drafts = []; uploads = []; release = null; holding = false; broken = null;
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal('Image', class { naturalWidth = 900; naturalHeight = 100; onload = () => {}; set src(_: string) { queueMicrotask(() => this.onload()); } });
  let n = 0;
  vi.stubGlobal('fetch', vi.fn(async (address: string, init?: RequestInit) => {
    const ok = (data: unknown) => Response.json({ success: true, data });
    if (address === '/api/admin/site-menus') return ok(menus());
    if (address === '/api/admin/pages/home' && init?.method === 'POST') {
      const { doc } = JSON.parse(String(init.body)) as { doc: PageDoc };
      if (broken === 'before') throw new TypeError('Failed to fetch');
      if (holding) await new Promise<void>((r) => { release = r; });
      if (logoIsOld(doc, live)) return Response.json({ success: false, error: REFUSED, code: 'logo-changed' }, { status: 400 });
      sent.push(doc);
      if (doc.logo !== undefined) live = doc.logo;
      if (broken === 'after') throw new TypeError('Failed to fetch');
      return ok({ versions: [], revision: `e${++n}` });
    }
    if (address === '/api/admin/pages/home' && init?.method === 'PUT') { drafts.push((JSON.parse(String(init.body)) as { doc: PageDoc }).doc); return ok({ revision: `e${++n}` }); }
    return ok({ items: [] });
  }));
});
afterEach(async () => { await act(async () => root.unmount()); document.body.innerHTML = ''; vi.unstubAllGlobals(); });

const wait = (ms = 60) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
async function open(draft: Partial<PageDoc> | null = null) {
  const doc: PageDoc = { version: 1, sections: [{ ...newSection(SECTION_DEFS.text), id: 'one' }] };
  root = createRoot(document.body.appendChild(document.createElement('div')));
  const props = {
    info: { key: 'home', name: 'Home', path: '/', custom: false, description: '', shareable: true, shareImage: '', noindex: false, origin: 'https://x.test', inHeader: false },
    pageKind: 'page', ownPages: [], siteLinks: [], pageList: { groups: [], own: [] }, siteTheme: DEFAULT_THEME, menus: menus(), menuPages: [], answers: null, movedLinks: [],
    initialPanel: 'logo', api: '/api/admin/pages/home', canvasUrl: 'about:blank', backHref: '/admin/pages',
    initial: { draft: draft && { ...doc, ...draft }, published: doc, builtIn: doc, publishedAt: '2026-01-01', versions: [], editRevision: 'e0', scheduled: null, scheduledAt: null },
  } as unknown as React.ComponentProps<typeof PageEditor>;
  await act(async () => root.render(<PageEditor {...props} />));
  await wait();
}
const press = (find: (b: HTMLButtonElement) => boolean) => act(async () => { const b = [...document.querySelectorAll('button')].find(find); expect(b).toBeDefined(); b!.click(); });
const named = (re: RegExp) => press((b) => re.test(b.textContent!.trim()));
const upload = async (n: string) => {
  next = url(n);
  if (!document.querySelector('[data-pick=logo]')) await named(/^Logo$/);
  await press((b) => b.dataset.pick === 'logo');
};
const land = async () => { await act(async () => uploads.shift()!()); await wait(); };
const pick = async (n: string) => { await upload(n); await land(); };
const ask = () => press((b) => b.hasAttribute('data-publish'));
const yes = async () => { await named(/^(Yes, publish|Publish anyway|Try again)$/); if (!holding) await wait(); };
const keepEditing = () => named(/^Keep editing$/);
const box = () => document.querySelector('[data-publish-dialog]')!.textContent;

describe('two new logos', () => {
  it('one after the other, each published', async () => {
    await open();
    for (const n of ['b', 'c']) { await pick(n); await ask(); await yes(); expect(live?.src).toBe(url(n)); await keepEditing(); }
  });

  it('the second still on its way when the first is published goes out next', async () => {
    await open();
    await pick('b');
    await upload('c');
    await ask(); await yes(); await keepEditing();
    await land(); await wait(1000);
    expect(drafts.at(-1)?.logo?.src).toBe(url('c'));
    expect(logoIsOld(drafts.at(-1)!, live)).toBe(false);
    await ask(); await yes();
    expect(live?.src).toBe(url('c'));
  });

  it('the second landing while the first is being published goes out next', async () => {
    await open();
    await pick('b');
    await upload('c');
    holding = true;
    await ask(); await yes(); await land();
    holding = false;
    await act(async () => release!()); await wait(1000);
    expect(live?.src).toBe(url('b'));
    expect(logoIsOld(drafts.at(-1)!, live)).toBe(false);
    await keepEditing(); await ask(); await yes();
    expect(live?.src).toBe(url('c'));
  });
});

describe('a logo changed somewhere else meanwhile', () => {
  it('is not replaced unasked; trying again means "mine"', async () => {
    await open();
    await pick('b');
    live = { src: url('c'), height: 52 };
    await ask(); await yes();
    expect(box()).toContain(REFUSED);
    expect(sent).toEqual([]);
    await wait();
    await yes();
    expect(live?.src).toBe(url('b'));
  });

  it('is still asked about when Publish failed for another reason first', async () => {
    await open();
    await pick('b');
    live = { src: url('c'), height: 52 };
    broken = 'before';
    await ask(); await yes(); await wait();
    expect(box()).not.toContain(REFUSED);
    broken = null;
    await yes(); await wait();
    expect(box()).toContain(REFUSED);
    expect(live?.src).toBe(url('c'));
    await yes();
    expect(live?.src).toBe(url('b'));
  });

  it('is asked about once, also after Undo', async () => {
    await open();
    await pick('b');
    await wait(1100); // Changes to the logo within a second are one step.
    await pick('d');
    live = { src: url('c'), height: 52 };
    await ask(); await yes(); await wait(); await keepEditing();
    await named(/^Undo$/);
    await ask(); await yes(); await wait();
    expect(box()).toContain(REFUSED);
    await yes();
    expect(live?.src).toBe(url('b'));
  });

  it('a logo that went out although the answer got lost waits no more', async () => {
    await open();
    await pick('b');
    broken = 'after';
    await ask(); await yes(); await wait();
    expect(live?.src).toBe(url('b'));
    broken = null;
    expect(document.querySelector('[data-logo-added]')).toBeNull();
  });

  it('can be kept instead, and a fresh pick goes out', async () => {
    await open();
    await pick('b');
    live = { src: url('c'), height: 52 };
    await ask(); await yes(); await wait(); await keepEditing();
    if (!document.querySelector('[data-pick=logo]')) await named(/^Logo$/);
    await named(/^Go back to the logo on my site$/); await wait(1000);
    expect(drafts.at(-1)).not.toHaveProperty('logo');
    await pick('d'); await ask(); await yes();
    expect(live?.src).toBe(url('d'));
  });

  it('an older one that waited here is gone when the page opens again, and it says so', async () => {
    live = { src: url('c'), height: 52 };
    await open({ logo: { src: url('b'), height: 52 }, logoFrom: logoKey(A) });
    expect(document.querySelector('[data-logo-added]')).toBeNull();
    expect(document.body.textContent).toContain('Your logo was changed somewhere else since. The older change that waited here is gone.');
  });

  it('one picked over the logo still on the site is there when the page opens again', async () => {
    await open({ logo: { src: url('b'), height: 52 }, logoFrom: logoKey(A) });
    expect(document.querySelector('[data-logo-added]')).not.toBeNull();
    expect(document.body.textContent).not.toContain('changed somewhere else');
  });
});
