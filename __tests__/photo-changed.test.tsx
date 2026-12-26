// @vitest-environment happy-dom
// "Photo changed." in the page editor (components/builder/Editor.tsx): said once the new photo has arrived, with the
// Undo of that change, and never about something changed since. Made-up page only.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ImageFieldProps } from '@/components/builder/Fields';
import type { PanelContext } from '@/components/builder/Editor';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }), useSearchParams: () => new URLSearchParams(), usePathname: () => '/admin/pages/home' }));

const { default: Editor } = await import('@/components/builder/Editor');
const { SECTION_DEFS } = await import('@/components/site-sections/defs');
const { newSection } = await import('@/lib/builder/ops');

const [type, def] = Object.entries(SECTION_DEFS).find(([, d]) => d.group === 'content' && d.fields.some((f) => f.kind === 'image'))!;
const field = def.fields.find((f) => f.kind === 'image')!.key;
const words = def.fields.find((f) => f.kind === 'text')!.key;
const NEW = '/api/images/pages/new.webp';
let root: Root;
/** Photos on their way: call one to let it arrive. */
let arrive: (() => void)[];

beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as Record<string, unknown>).ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} };
  arrive = [];
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ success: true, data: { items: [] } }), { headers: { 'content-type': 'application/json' } }));
  vi.stubGlobal('Image', class { onload?: () => void; set src(_: string) { arrive.push(() => this.onload?.()); } });
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

async function draw() {
  const sec = { ...newSection(def), id: 'one' };
  const doc = { version: 1 as const, sections: [{ ...sec, type, content: { ...sec.content, [field]: '/api/images/pages/old.webp' } }] };
  const ctx: { current: PanelContext | null } = { current: null };
  const store = { saveDraft: async () => {}, publish: async () => ({}), schedule: async () => ({ scheduledAt: '' }), unschedule: async () => {}, discard: async () => {}, version: async () => null };
  const Photo = ({ onChange, onPick }: ImageFieldProps) => (
    <><button type="button" id="up" onClick={() => onChange(NEW)}>Upload</button><button type="button" id="lib" onClick={() => onPick?.(NEW, 'A lit candle')}>Library</button></>
  );
  const el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => root.render(
    <Editor pageName="Home" pagePath="/" api="/api/admin/pages/home" initialPanel="sections" canvasUrl="about:blank" backHref="/admin/pages" defs={SECTION_DEFS}
      initial={{ draft: doc, published: doc, builtIn: doc, publishedAt: null, versions: [] }} ImageField={Photo} linkSuggestions={[]} store={store} contextRef={ctx} />
  ));
  const fromPage = (data: unknown) => act(async () => {
    window.dispatchEvent(new MessageEvent('message', { data, origin: window.location.origin, source: document.querySelector('iframe')!.contentWindow }));
  });
  await fromPage({ type: 'photo', id: 'one', key: field });
  return { photo: () => ctx.current!.doc.sections[0]?.content[field], fromPage };
}
const press = (id: string) => act(async () => document.getElementById(id)!.click());
const toast = () => [...document.querySelectorAll('[role="status"]')].find((e) => e.textContent!.includes('Photo changed.'));

it.each(['up', 'lib'])('waits for the photo, then says it for that change (%s)', async (way) => {
  const { photo } = await draw();
  await press(way);
  expect(photo()).toBe(NEW);
  // The old one may still show: nothing said yet.
  expect(toast()).toBeUndefined();
  expect(arrive).toHaveLength(1);
  await act(async () => arrive[0]());
  expect(toast()).toBeDefined();
  await act(async () => [...toast()!.querySelectorAll('button')].find((b) => b.textContent!.includes('Undo'))!.click());
  expect(photo()).toBe('/api/images/pages/old.webp');
  expect(toast()).toBeUndefined();
});

it('says nothing about a photo when something else was changed while it was on its way', async () => {
  const { fromPage } = await draw();
  await press('up');
  await fromPage({ type: 'edit', id: 'one', path: words, value: 'New words' });
  await act(async () => arrive[0]());
  expect(toast()).toBeUndefined();
});
