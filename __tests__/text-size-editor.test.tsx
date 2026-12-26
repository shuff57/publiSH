// @vitest-environment happy-dom
// "Text size" beside the words: the preview offers it while they are typed, and the editor applies it. Made-up page only.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }), useSearchParams: () => new URLSearchParams(), usePathname: () => '/admin/pages/home' }));

const { default: Editor } = await import('@/components/builder/Editor');
const { default: Canvas } = await import('@/components/builder/Canvas');
const { SECTION_DEFS } = await import('@/components/site-sections/defs');
const { newSection } = await import('@/lib/builder/ops');
import type { PanelContext } from '@/components/builder/Editor';
import type { PageDoc } from '@/lib/builder/types';
import { layoutControls } from '@/lib/builder/layout';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const page = (): PageDoc => ({ version: 1, sections: [{ ...newSection(SECTION_DEFS.cta), id: 'words' }] });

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
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function mount(node: React.ReactNode) {
  const el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => root!.render(node));
}

async function editor(doc: PageDoc = page()) {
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
  return { ctx, fromPreview };
}

describe('the editor', () => {
  it('takes a size picked on the page, and ignores the one it already has', async () => {
    const { ctx, fromPreview } = await editor();
    const before = ctx.current!.doc;
    await fromPreview({ type: 'textSize', id: 'words', size: 'M' });
    await fromPreview({ type: 'textSize', id: 'words', size: 'huge' });
    expect(ctx.current!.doc).toBe(before);
    await fromPreview({ type: 'textSize', id: 'words', size: 'XL' });
    expect(ctx.current!.doc.sections[0].layout.textSize).toBe('XL');
    expect(ctx.current!.doc.sections[0].content).toEqual(before.sections[0].content);
  });

  it('is as it was after Large and back to Medium: nothing to publish', async () => {
    const { ctx, fromPreview } = await editor();
    const before = JSON.stringify(ctx.current!.doc);
    await fromPreview({ type: 'textSize', id: 'words', size: 'L' });
    await fromPreview({ type: 'textSize', id: 'words', size: 'M' });
    expect(JSON.stringify(ctx.current!.doc)).toBe(before);
  });

  it('has Text size beside the words in the section settings, once', async () => {
    const { fromPreview } = await editor();
    await fromPreview({ type: 'select', id: 'words' });
    await fromPreview({ type: 'section', id: 'words', act: 'edit' });
    const panel = document.querySelector('aside[aria-label="Section settings"]')!;
    expect(panel.querySelector('section[aria-label="Words, pictures and links"]')!.textContent).toContain('Text size');
    expect(panel.textContent!.split('Text size')).toHaveLength(2);
  });
});

describe('a size on a section with moved blocks', () => {
  it('says the blocks went back, and Undo returns them', async () => {
    const moved = page();
    moved.sections[0].adjust = { desktop: { blocks: { title: { x: 10, y: 12 } } } };
    const { ctx, fromPreview } = await editor(moved);
    await fromPreview({ type: 'textSize', id: 'words', size: 'L' });
    expect(ctx.current!.doc.sections[0].adjust).toBeUndefined();
    expect(document.body.textContent).toContain('Moved and resized blocks in this section went back to their places.');
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true })); });
    expect(ctx.current!.doc.sections[0]).toEqual(moved.sections[0]);
  });
});

describe('the preview', () => {
  it('offers the four sizes only while words are typed, without taking the caret', async () => {
    const said: unknown[] = [];
    vi.spyOn(window, 'postMessage').mockImplementation((m: unknown) => void said.push(m));
    await mount(<Canvas initialDoc={page()} labelOf={(s) => s.type}>{(d, wrap) => <>{d.sections.map((s) => wrap(s, <section><p contentEditable suppressContentEditableWarning tabIndex={0}>Words</p></section>))}</>}</Canvas>);
    const tell = async (data: unknown) => act(async () => {
      window.dispatchEvent(new MessageEvent('message', { data, origin: window.location.origin, source: window.parent }));
    });
    await tell({ type: 'mode', mode: 'full' });
    await tell({ type: 'doc', doc: page() });
    await tell({ type: 'textSizes', sizes: { words: 'M' } });
    const group = () => document.querySelector('[role="group"][aria-label="Text size"]');
    expect(group()).toBeNull();
    const words = document.querySelector<HTMLElement>('[data-sid="words"] p')!;
    // happy-dom does not compute isContentEditable.
    Object.defineProperty(words, 'isContentEditable', { value: true });
    await act(async () => words.focus());
    const buttons = [...group()!.querySelectorAll('button')];
    expect(buttons.map((b) => [b.textContent, b.getAttribute('aria-pressed')])).toEqual([['Small', 'false'], ['Medium', 'true'], ['Large', 'false'], ['Very large', 'false']]);
    const press = new Event('pointerdown', { bubbles: true, cancelable: true });
    await act(async () => { buttons[2].dispatchEvent(press); });
    expect(press.defaultPrevented).toBe(true);
    await act(async () => buttons[2].click());
    expect(said).toContainEqual({ type: 'textSize', id: 'words', size: 'L' });
    await act(async () => words.blur());
    expect(group()).toBeNull();
  });
});

// Preview redraws the page without the boxes that report "finished typing", so leaving it has to say so itself.
describe('words being typed when Preview is opened', () => {
  it('are no longer being typed in the editor once back, so the settings show again', async () => {
    const { fromPreview } = await editor();
    // The bar's buttons carry a second, smaller line of words, so match how the name starts.
    const press = (name: string) => act(async () => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim().startsWith(name))!.click());
    await fromPreview({ type: 'typing', active: true });
    expect(document.querySelector('[data-typing]')).not.toBeNull();
    await press('Preview');
    await press('Back to editing');
    expect(document.querySelector('[data-typing]')).toBeNull();
  });

  it('leave no Text size strip over the page once back', async () => {
    vi.spyOn(window, 'postMessage').mockImplementation(() => {});
    await mount(<Canvas initialDoc={page()} labelOf={(s) => s.type}>{(d, wrap) => <>{d.sections.map((s) => wrap(s, <section><p contentEditable suppressContentEditableWarning tabIndex={0}>Words</p></section>))}</>}</Canvas>);
    const tell = async (data: unknown) => act(async () => {
      window.dispatchEvent(new MessageEvent('message', { data, origin: window.location.origin, source: window.parent }));
    });
    await tell({ type: 'mode', mode: 'full' });
    await tell({ type: 'doc', doc: page() });
    await tell({ type: 'textSizes', sizes: { words: 'M' } });
    const words = document.querySelector<HTMLElement>('[data-sid="words"] p')!;
    Object.defineProperty(words, 'isContentEditable', { value: true });
    await act(async () => words.focus());
    const strip = () => document.querySelector('[role="group"][aria-label="Text size"]');
    expect(strip()).not.toBeNull();
    await tell({ type: 'mode', mode: 'preview' });
    await tell({ type: 'mode', mode: 'full' });
    expect(strip()).toBeNull();
  });
});

it('names a Text section’s biggest choice for what it does', () => {
  expect(layoutControls({ type: 'text', layout: { textSize: 'M' } })[0].options.at(-1)!.label).toBe('Big heading');
  expect(layoutControls({ type: 'faq', layout: {} })[0].options.at(-1)!.label).toBe('Very large');
});
