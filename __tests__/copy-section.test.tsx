// @vitest-environment happy-dom
// "Copy" on the selected section's bar and Ctrl/Cmd+D (components/builder/Editor.tsx, Canvas.tsx). Made-up page only.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }), useSearchParams: () => new URLSearchParams(), usePathname: () => '/admin/pages/home' }));

const { default: Editor } = await import('@/components/builder/Editor');
const { default: Canvas } = await import('@/components/builder/Canvas');
const { SECTION_DEFS } = await import('@/components/site-sections/defs');
const { newSection } = await import('@/lib/builder/ops');
const { isCopyKey } = await import('@/components/builder/copy-key');
import type { PanelContext } from '@/components/builder/Editor';
import type { PageDoc } from '@/lib/builder/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// One ordinary section, one kind a page has only once.
const onlyOnce = Object.values(SECTION_DEFS).find((d) => d.maxPerPage === 1 && !d.required)!;
const page = (): PageDoc => ({
  version: 1,
  sections: [
    { ...newSection(SECTION_DEFS.text), id: 'words', anchor: 'about' },
    { ...newSection(onlyOnce), id: 'once' },
  ],
});

let root: Root | null = null;
beforeEach(() => {
  for (const name of ['ResizeObserver', 'IntersectionObserver']) {
    vi.stubGlobal(name, class { observe() {} disconnect() {} unobserve() {} });
  }
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ success: true, data: { items: [] } }), { headers: { 'content-type': 'application/json' } }));
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = null;
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

async function mount(node: React.ReactNode) {
  const el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => root!.render(node));
}

async function editor() {
  const doc = page();
  const ctx: { current: PanelContext | null } = { current: null };
  const store = { saveDraft: async () => {}, publish: async () => ({}), schedule: async () => ({ scheduledAt: '' }), unschedule: async () => {}, discard: async () => {}, version: async () => null };
  await mount(
    <Editor pageName="Home" pagePath="/" api="/api/admin/pages/home" canvasUrl="about:blank" backHref="/admin/pages" defs={SECTION_DEFS}
      initial={{ draft: doc, published: doc, builtIn: doc, publishedAt: null, versions: [] }}
      ImageField={() => null} linkSuggestions={[]} store={store} contextRef={ctx} />
  );
  const frame = document.querySelector('iframe')!;
  const fromPreview = async (data: unknown) => act(async () => {
    window.dispatchEvent(new MessageEvent('message', { data, origin: window.location.origin, source: frame.contentWindow }));
  });
  const key = async (init: KeyboardEventInit, target: EventTarget = document.body) => {
    const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
    await act(async () => { target.dispatchEvent(e); });
    return e;
  };
  const types = () => ctx.current!.doc.sections.map((s) => s.type);
  return { ctx, fromPreview, key, types };
}

describe('copying a section', () => {
  it('puts the copy just below, without the link name, and Undo takes it away', async () => {
    const { ctx, fromPreview, key, types } = await editor();
    await fromPreview({ type: 'section', id: 'words', act: 'copy' });
    expect(types()).toEqual(['text', 'text', onlyOnce.type]);
    const [first, copy] = ctx.current!.doc.sections;
    expect(copy.id).not.toBe(first.id);
    expect(copy.content).toEqual(first.content);
    expect(copy.anchor).toBeUndefined();
    await key({ key: 'z', ctrlKey: true });
    expect(types()).toEqual(['text', onlyOnce.type]);
  });

  it('never makes a second of a part a page has once', async () => {
    const { fromPreview, key, types } = await editor();
    await fromPreview({ type: 'section', id: 'once', act: 'copy' });
    await fromPreview({ type: 'select', id: 'once' });
    const e = await key({ key: 'd', ctrlKey: true });
    // Still taken from the browser, which would otherwise offer a bookmark.
    expect(e.defaultPrevented).toBe(true);
    expect(types()).toEqual(['text', onlyOnce.type]);
    expect(document.body.textContent).toContain('A page can have only one of these.');
  });

  it('answers Ctrl+D and ⌘D for the selected section only, once per press, not while typing', async () => {
    const { fromPreview, key, types } = await editor();
    expect((await key({ key: 'd', ctrlKey: true })).defaultPrevented).toBe(false);
    await fromPreview({ type: 'select', id: 'words' });
    const box = document.body.appendChild(document.createElement('input'));
    expect((await key({ key: 'd', ctrlKey: true }, box)).defaultPrevented).toBe(false);
    await key({ key: 'd', ctrlKey: true, repeat: true });
    expect(types()).toHaveLength(2);
    await key({ key: 'd', metaKey: true });
    expect(types()).toEqual(['text', 'text', onlyOnce.type]);
  });

  it('isCopyKey leaves boxes, typed words and other shortcuts alone', () => {
    const at = (html: string, init: KeyboardEventInit = { key: 'd', ctrlKey: true }) => {
      document.body.innerHTML = html;
      let said = false;
      const target = document.querySelector('[data-t]')!;
      target.addEventListener('keydown', (e) => { said = isCopyKey(e as KeyboardEvent); });
      target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, ...init }));
      return said;
    };
    expect(at('<div data-t></div>')).toBe(true);
    for (const html of ['<textarea data-t></textarea>', '<select data-t></select>', '<div contenteditable="true"><p data-t></p></div>', '<div role="textbox" data-t></div>']) {
      expect(at(html), html).toBe(false);
    }
    for (const init of [{ key: 'd' }, { key: 'd', ctrlKey: true, shiftKey: true }, { key: 'd', ctrlKey: true, altKey: true }, { key: 'z', ctrlKey: true }]) {
      expect(at('<div data-t></div>', init)).toBe(false);
    }
  });
});

describe('the bar on the page', () => {
  it('has Copy only where a copy may be made, and asks the editor for it (button and Ctrl+D)', async () => {
    const doc = page();
    const said: unknown[] = [];
    vi.spyOn(window, 'postMessage').mockImplementation((m: unknown) => void said.push(m));
    await mount(<Canvas initialDoc={doc} labelOf={(s) => s.type}>{(d, wrap) => <>{d.sections.map((s) => wrap(s, <section data-section={s.type} />))}</>}</Canvas>);
    const tell = async (data: unknown) => act(async () => {
      window.dispatchEvent(new MessageEvent('message', { data, origin: window.location.origin, source: window.parent }));
    });
    await tell({ type: 'mode', mode: 'full' });
    await tell({ type: 'doc', doc });
    await tell({ type: 'easy', on: true, fixed: [], single: ['once'] });
    await tell({ type: 'select', id: 'words' });
    expect(document.querySelector('[aria-label="Copy once"], [data-sid="once"] [aria-label^="Copy"]')).toBeNull();
    await act(async () => (document.querySelector('[data-sid="words"] [aria-label="Copy text"]') as HTMLButtonElement).click());
    expect(said).toContainEqual({ type: 'section', id: 'words', act: 'copy' });
    said.length = 0;
    await act(async () => { document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'd', ctrlKey: true, bubbles: true, cancelable: true })); });
    expect(said).toEqual([{ type: 'section', id: 'words', act: 'copy' }]);
    vi.mocked(window.postMessage).mockRestore();
  });
});
