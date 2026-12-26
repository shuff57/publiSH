// @vitest-environment happy-dom
// Try-it tests in the page editor (components/builder/Editor.tsx, components/site-sections/PageEditor.tsx): while the
// preview shows version B of a section, nothing done on the preview or in the side panel reaches A in the draft
// (which the next Publish would ship, or which a running test would call "edited"). Made-up page only.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }), useSearchParams: () => new URLSearchParams(), usePathname: () => '/admin/pages/home' }));

const { default: Editor } = await import('@/components/builder/Editor');
const { SECTION_DEFS } = await import('@/components/site-sections/defs');
const { newSection } = await import('@/lib/builder/ops');
const T = await import('@/lib/try-tests');
const { default: TryPanel, NOT_PEOPLE } = await import('@/components/site-sections/TryPanel');
import type { PanelContext, PreviewTake } from '@/components/builder/Editor';
import type { PageDoc, Section } from '@/lib/builder/types';
import type { TryOverview, TryTestView } from '@/lib/try-admin';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// A section with a list the preview can reorder.
const listDef = Object.values(SECTION_DEFS).find((d) => d.group === 'content' && d.fields.some((f) => f.kind === 'list'))!;
const listKey = listDef.fields.find((f) => f.kind === 'list')!.key;
function makePage(): PageDoc {
  const sec = { ...newSection(listDef), id: 'list1' };
  const items = (sec.content[listKey] as Record<string, unknown>[]) ?? [];
  // Three items whatever the section starts with, so a move has somewhere to go.
  const three = [0, 1, 2].map((i) => ({ ...(items[0] ?? {}), _n: `item ${i}` }));
  return { version: 1, sections: [{ ...sec, content: { ...sec.content, [listKey]: three } }] };
}
const order = (s: Section) => (s.content[listKey] as { _n: string }[]).map((x) => x._n);

let root: Root | null = null;
beforeEach(() => {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
    observe() {}
    disconnect() {}
    unobserve() {}
  };
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ success: true, data: { items: [] } }), { headers: { 'content-type': 'application/json' } }));
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = null;
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

/** The panels these tests read stand side by side in Advanced (⋯ → Other ways to edit). */
async function openAllSettings() {
  await act(async () => (document.querySelector('button[aria-label="More"]') as HTMLElement).click());
  await act(async () => ([...document.querySelectorAll('[data-more-list] button')].find((b) => b.textContent?.trim() === 'Advanced: all settings') as HTMLElement).click());
}

/** Draws the editor with B shown on the preview for list1, and returns its context and a way to talk as the preview. */
async function draw(opts: { newEditor?: boolean; onMoveItem?: (id: string, key: string, from: number, to: number) => PreviewTake; onAddItem?: (id: string, key: string, item: unknown) => PreviewTake; lock?: (s: Section) => string | null; bOrder?: Section }) {
  const doc = makePage();
  const b: Section = opts.bOrder ?? { ...doc.sections[0], content: { ...doc.sections[0].content } };
  const ctx: { current: PanelContext | null } = { current: null };
  const store = { saveDraft: async () => {}, publish: async () => ({}), schedule: async () => ({ scheduledAt: '' }), unschedule: async () => {}, discard: async () => {}, version: async () => null };
  const el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () =>
    root!.render(
      <Editor
        pageName="Home"
        pagePath="/"
        api="/api/admin/pages/home"
        initialPanel="sections"
        canvasUrl="about:blank"
        backHref="/admin/pages"
        defs={SECTION_DEFS}
        initial={{ draft: doc, published: doc, builtIn: doc, publishedAt: null, versions: [] }}
        ImageField={() => null}
        linkSuggestions={[]}
        store={store}
        contextRef={ctx}
        previewDoc={(d) => ({ ...d, sections: d.sections.map((s) => (s.id === 'list1' ? { ...s, content: b.content } : s)) })}
        onPreviewMoveItem={opts.onMoveItem}
        onPreviewAddItem={opts.onAddItem}
        sectionLock={opts.lock}
      />
    )
  );
  if (!opts.newEditor) await openAllSettings();
  const frame = document.querySelector('iframe')!;
  const fromPreview = async (data: unknown) =>
    act(async () => {
      window.dispatchEvent(new MessageEvent('message', { data, origin: window.location.origin, source: frame.contentWindow }));
    });
  return { ctx, fromPreview, doc };
}

describe('a list item moved on the preview while B shows there', () => {
  it('goes to B (or is refused), never to A in the draft', async () => {
    const calls: unknown[][] = [];
    const { ctx, fromPreview, doc } = await draw({ onMoveItem: (...a) => (calls.push(a), 'kept') });
    await fromPreview({ type: 'moveItem', id: 'list1', key: listKey, from: 0, to: 2 });
    expect(calls).toEqual([['list1', listKey, 0, 2]]);
    // A in the draft is exactly as it was.
    expect(order(ctx.current!.doc.sections[0])).toEqual(order(doc.sections[0]));
    expect(order(ctx.current!.doc.sections[0])).toEqual(['item 0', 'item 1', 'item 2']);
  });

  it('the draft still takes it when the site leaves it to the draft', async () => {
    const { ctx, fromPreview } = await draw({ onMoveItem: () => false });
    await fromPreview({ type: 'moveItem', id: 'list1', key: listKey, from: 0, to: 2 });
    expect(order(ctx.current!.doc.sections[0])).toEqual(['item 1', 'item 2', 'item 0']);
  });
});

describe('an item added on the preview while B shows there', () => {
  it('goes to B (or is refused), never to A in the draft', async () => {
    const calls: unknown[][] = [];
    const { ctx, fromPreview } = await draw({ onAddItem: (...a) => (calls.push(a), 'kept') });
    await fromPreview({ type: 'addItem', id: 'list1', key: listKey });
    expect(calls).toHaveLength(1);
    expect(calls[0].slice(0, 2)).toEqual(['list1', listKey]);
    expect(order(ctx.current!.doc.sections[0])).toEqual(['item 0', 'item 1', 'item 2']);
  });
  it('the draft takes it when the site leaves it to the draft', async () => {
    const { ctx, fromPreview } = await draw({ onAddItem: () => false });
    await fromPreview({ type: 'addItem', id: 'list1', key: listKey });
    expect(order(ctx.current!.doc.sections[0])).toHaveLength(4);
  });
  it('PageEditor sends it where a change on the preview goes', async () => {
    const src = (await import('node:fs')).readFileSync('components/site-sections/PageEditor.tsx', 'utf8');
    expect(src).toMatch(/onPreviewAddItem=\{\(id, key, item\) => \{\s*const goes = previewChangeGoesTo\(id, shownB, tryDraft, running\);/);
  });
});

describe('the section settings while B shows on the preview', () => {
  it('hide A’s fields and say why, in plain words', async () => {
    const { fromPreview } = await draw({ lock: (s) => (s.id === 'list1' ? T.LOOKING_AT_B : null) });
    await fromPreview({ type: 'select', id: 'list1' });
    const panel = document.querySelector('aside[aria-label="Section settings"]')!;
    expect(panel.textContent).toContain('You’re looking at version B. Switch to A to edit the page.');
    expect(panel.querySelector('section[aria-label="Content"]')).toBeNull();
    expect(panel.querySelector('section[aria-label="Layout"]')).toBeNull();
  });

  it('show them as usual otherwise', async () => {
    const { fromPreview } = await draw({ lock: () => null });
    await fromPreview({ type: 'select', id: 'list1' });
    const panel = document.querySelector('aside[aria-label="Section settings"]')!;
    expect(panel.querySelector('section[aria-label="Content"]')).not.toBeNull();
    expect(panel.querySelector('[data-section-lock]')).toBeNull();
  });

  it('and the page editor says the same when the section is opened with Edit', async () => {
    const { fromPreview } = await draw({ newEditor: true, lock: (s) => (s.id === 'list1' ? T.LOOKING_AT_B : null) });
    await fromPreview({ type: 'section', id: 'list1', act: 'edit' });
    const panel = document.querySelector('aside[aria-label="Section settings"]')!;
    expect(panel.querySelector('[data-section-lock]')?.textContent).toBe(T.LOOKING_AT_B);
    expect(panel.querySelector('section[aria-label="Words, pictures and links"]')).toBeNull();
  });

  it('which shows the fields as usual otherwise, and only once Edit is pressed', async () => {
    const { fromPreview } = await draw({ newEditor: true, lock: () => null });
    await fromPreview({ type: 'select', id: 'list1' });
    expect(document.querySelector('aside[aria-label="Section settings"]')).toBeNull();
    await fromPreview({ type: 'section', id: 'list1', act: 'edit' });
    const panel = document.querySelector('aside[aria-label="Section settings"]')!;
    expect(panel.querySelector('section[aria-label="Words, pictures and links"]')).not.toBeNull();
    expect(panel.querySelector('[data-section-lock]')).toBeNull();
  });
});

describe('where a change on the preview goes (PageEditor)', () => {
  const s = { sectionId: 'list1' };
  it('into B while it is written, refused while a test runs, the draft otherwise', () => {
    expect(T.previewChangeGoesTo('list1', s, s, null)).toBe('b');
    expect(T.previewChangeGoesTo('list1', s, null, s)).toBe('refuse');
    // Another section, or A showing: the draft.
    expect(T.previewChangeGoesTo('other', s, s, null)).toBe('draft');
    expect(T.previewChangeGoesTo('list1', null, s, s)).toBe('draft');
  });

  it('PageEditor routes list moves and side-panel locks through it', async () => {
    const src = (await import('node:fs')).readFileSync('components/site-sections/PageEditor.tsx', 'utf8');
    expect(src).toMatch(/onPreviewMoveItem=\{\(id, key, from, to\) => \{\s*\/\/[^\n]*\n\s*const goes = previewChangeGoesTo\(id, shownB, tryDraft, running\);/);
    expect(src).toMatch(/moveListItem\(\{ version: 1, sections: \[d\.b\] \}, id, key, from, to\)/);
    expect(src).toMatch(/sectionLock=\{\(sec\) => \(shownB\?\.sectionId === sec\.id \? LOOKING_AT_B : null\)\}/);
  });
});

describe('the results card', () => {
  it('says the numbers count clicks, not people', async () => {
    const view: TryTestView = {
      id: 1,
      sectionId: 'list1',
      sectionName: 'List',
      status: 'running',
      startedAt: '2026-12-01 10:00:00',
      endedAt: null,
      a: makePage().sections[0],
      b: makePage().sections[0],
      counts: { a: { views: 10, clicks: 2 }, b: { views: 10, clicks: 3 } },
      rates: { a: '20%', b: '30%' },
      headline: 'Not enough visitors yet.',
      detail: '',
    };
    const data: TryOverview = { blocked: null, sections: [], running: view, ended: [], ideas: [] };
    const el = document.createElement('div');
    document.body.appendChild(el);
    root = createRoot(el);
    const ctx = { reloadPreview: () => {} } as unknown as PanelContext;
    await act(async () => root!.render(<TryPanel ctx={ctx} data={data} error="" draft={null} setDraft={() => {}} previewB={false} setPreviewB={() => {}} act={async () => null} />));
    expect(el.textContent).toContain(NOT_PEOPLE);
    expect(NOT_PEOPLE).toBe('These numbers count clicks, not people, and can’t rule out someone gaming them.');
  });
});

// ── Whole-draft actions while B is shown before Start (Undo, Redo, Ask AI, a template...) ──
const { default: PageEditor } = await import('@/components/site-sections/PageEditor');
const { DEFAULT_THEME } = await import('@/lib/site-theme');

/** A two-section page: list1 can be tried; other is the rest of the page. */
function twoSections(): PageDoc {
  const p = makePage();
  const textDef = Object.values(SECTION_DEFS).find((d) => d.group === 'content' && d.type !== listDef.type)!;
  return { ...p, sections: [...p.sections, { ...newSection(textDef), id: 'other' }] };
}

/** Draws the real PageEditor with "Try another version" on list1, an AI that returns `aiDoc`, and talks as the preview. */
async function drawPageEditor(aiDoc: (sent: PageDoc) => PageDoc) {
  const doc = twoSections();
  const overview: TryOverview = { blocked: null, sections: [{ id: 'list1', name: 'List', problem: null, section: doc.sections[0] }], running: null, ended: [], ideas: [] };
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const json = (data: unknown) => new Response(JSON.stringify({ success: true, data }), { headers: { 'content-type': 'application/json' } });
    if (url === '/api/admin/pages/home/try') return json(overview);
    if (url === '/api/ai') return json({ doc: aiDoc(JSON.parse(String(init?.body)).doc), summary: 'Done.' });
    return json({ items: [] });
  });
  const store = { saveDraft: async () => {}, publish: async () => ({}), schedule: async () => ({ scheduledAt: '' }), unschedule: async () => {}, discard: async () => {}, version: async () => null };
  const el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () =>
    root!.render(
      <PageEditor
        info={{ key: 'home', name: 'Home', path: '/', custom: false, description: '', shareable: false, shareImage: '', inHeader: false, noindex: false, origin: 'https://example.test' }}
        ownPages={[]}
        siteLinks={[]}
        pageList={{ groups: [], own: [] }}
        siteTheme={DEFAULT_THEME}
        menus={{ header: [], footer: [] } as never}
        menuPages={[]}
        api="/api/admin/pages/home"
        initialPanel="sections"
        canvasUrl="about:blank"
        backHref="/admin/pages"
        initial={{ draft: doc, published: doc, builtIn: doc, publishedAt: null, versions: [] }}
        store={store}
        ai={{ endpoint: '/api/ai' }}
      />
    )
  );
  await openAllSettings();
  const frame = document.querySelector('iframe')!;
  const fromPreview = async (data: unknown) =>
    act(async () => {
      window.dispatchEvent(new MessageEvent('message', { data, origin: window.location.origin, source: frame.contentWindow }));
    });
  const click = async (b: Element | null | undefined) => {
    expect(b).toBeTruthy();
    await act(async () => (b as HTMLElement).click());
  };
  const button = (text: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === text || b.getAttribute('aria-label') === text);
  const lock = () => document.querySelector('[data-section-lock]');
  /** The lasting note under the tested section (the status line soon moves on to "Saving…" and "Draft saved"). */
  const note = () => document.querySelector('[data-try-note]')?.textContent ?? '';
  /** Selects list1 and turns B on over it (as "Try another version" does). */
  const showB = async () => {
    await fromPreview({ type: 'select', id: 'list1' });
    await click(button('Try another version'));
    expect(lock()?.textContent).toBe(T.LOOKING_AT_B);
  };
  const askAi = async () => {
    await click(button('Tools'));
    await click(document.querySelector('[role=group][aria-label=Tools] button:nth-child(2)'));
    await click(button('Ask AI'));
    const form = document.querySelector('dialog form') as HTMLFormElement;
    const box = form.querySelector('textarea') as HTMLTextAreaElement;
    await act(async () => {
      box.value = 'shorter';
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      form.requestSubmit();
    });
    await act(async () => {});
  };
  return { doc, fromPreview, click, button, lock, note, showB, askAi };
}

describe('whole-draft changes while B is shown on the preview', () => {
  const firstItem = `${listKey}.0._n`;

  it('Undo that changes A turns B off and says so', async () => {
    const e = await drawPageEditor((d) => d);
    // An edit to A while A shows, so there is something to undo.
    await e.fromPreview({ type: 'select', id: 'list1' });
    await e.fromPreview({ type: 'edit', id: 'list1', path: firstItem, value: 'changed in A' });
    await e.showB();
    await e.click(e.button('Undo'));
    expect(e.lock()).toBeNull();
    expect(e.note()).toBe(T.SHOWING_A_DRAFT_CHANGED);
    // Show B brings back the B being written, and the note goes.
    await e.click(e.button('Show B'));
    expect(e.lock()?.textContent).toBe(T.LOOKING_AT_B);
    expect(e.note()).toBe('');
  });

  it('Ask AI that changes A turns B off and says so', async () => {
    const e = await drawPageEditor((d) => ({ ...d, sections: d.sections.map((s) => (s.id === 'list1' ? { ...s, content: { ...s.content, [listKey]: [] } } : s)) }));
    await e.showB();
    await e.askAi();
    expect(e.lock()).toBeNull();
    expect(e.note()).toBe(T.SHOWING_A_DRAFT_CHANGED);
  });

  it('a change elsewhere on the page leaves B on', async () => {
    const e = await drawPageEditor((d) => ({ ...d, sections: d.sections.map((s) => (s.id === 'other' ? { ...s, hidden: true } : s)) }));
    await e.showB();
    await e.askAi();
    expect(e.lock()?.textContent).toBe(T.LOOKING_AT_B);
    expect(e.note()).toBe('');
    // The draft did change (it is being saved), only not the tested section.
    expect(document.querySelector('[role="status"][aria-live="polite"]')?.textContent).toBe('Saving…');
  });
});

describe('the keyboard after Try it controls swap themselves', () => {
  it('Try another version under a section goes to B’s heading; Show A and Show B hand focus to each other', async () => {
    const e = await drawPageEditor((d) => d);
    await e.showB();
    // The Try it panel opened on version B: the keyboard is on its heading, not left on the vanished button.
    await act(async () => new Promise<void>((r) => requestAnimationFrame(() => r())));
    expect(document.activeElement?.hasAttribute('data-try-b-head')).toBe(true);
    await e.click(e.button('Show A'));
    expect(document.activeElement?.textContent?.trim()).toBe('Show B');
    await e.click(e.button('Show B'));
    expect(document.activeElement?.textContent?.trim()).toBe('Show A');
  });
});

describe('the Earlier tests cards', () => {
  it('say the numbers count clicks, not people, on each card', async () => {
    const view: TryTestView = {
      id: 2,
      sectionId: 'list1',
      sectionName: 'List',
      status: 'stopped',
      startedAt: '2026-12-01 10:00:00',
      endedAt: '2026-12-05 10:00:00',
      a: makePage().sections[0],
      b: makePage().sections[0],
      counts: { a: { views: 10, clicks: 2 }, b: { views: 10, clicks: 3 } },
      rates: { a: '20%', b: '30%' },
      headline: 'Ended before there were enough visitors to tell.',
      detail: '',
      lately: 'Lately A is doing better; the result above is from earlier.',
    };
    const data: TryOverview = { blocked: null, sections: [], running: null, ended: [view], ideas: [] };
    const el = document.createElement('div');
    document.body.appendChild(el);
    root = createRoot(el);
    const ctx = { reloadPreview: () => {} } as unknown as PanelContext;
    await act(async () => root!.render(<TryPanel ctx={ctx} data={data} error="" draft={null} setDraft={() => {}} previewB={false} setPreviewB={() => {}} act={async () => null} />));
    const heading = [...el.querySelectorAll('h3')].find((h) => h.textContent === 'Earlier tests')!;
    const card = heading.parentElement!.querySelector('div')!;
    expect(card.textContent).toContain('Ended before there were enough visitors to tell.');
    expect(card.textContent).toContain(NOT_PEOPLE);
    expect(card.textContent).toContain('Lately A is doing better; the result above is from earlier.');
  });
});
