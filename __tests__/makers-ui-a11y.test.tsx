// @vitest-environment happy-dom
// Accessibility of the makers market and Try it screens (the 2026-12 web-design and WCAG 2.2 AA review): focus goes
// somewhere real when a panel swaps itself, errors are tied to their field, live regions are on the page before
// their words, and repeated buttons say which one they are. Made-up sites, makers and pages only.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import './helpers/test-sites';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }), useSearchParams: () => new URLSearchParams(), usePathname: () => '/' }));

const { default: TryPanel } = await import('@/components/site-sections/TryPanel');
const { SECTION_DEFS } = await import('@/components/site-sections/defs');
const { newSection } = await import('@/lib/builder/ops');
const { default: EtsyImport } = await import('@/components/admin-ui/EtsyImport');
const { default: CardEditor } = await import('@/components/showcase/CardEditor');
const { MakerGrid } = await import('@/components/showcase/Makers');
const { default: CollabBoard } = await import('@/components/owner/CollabBoard');
import type { PanelContext } from '@/components/builder/Editor';
import type { TryDraft } from '@/components/site-sections/TryPanel';
import type { TryOverview, TryTestView } from '@/lib/try-admin';
import type { Maker } from '@/lib/market';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let el: HTMLElement;
beforeEach(() => {
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = null;
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

const click = async (b: Element | null | undefined) => {
  expect(b).toBeTruthy();
  await act(async () => (b as HTMLElement).click());
};
const buttonStarting = (text: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim().startsWith(text));

describe('Try it panel: the keyboard follows the panel', () => {
  const def = Object.values(SECTION_DEFS).find((d) => d.group === 'content' && d.fields.some((f) => f.kind === 'text'))!;
  const sec = { ...newSection(def), id: 's1' };
  const sec2 = { ...newSection(def), id: 's2' };
  const listing: TryOverview = {
    blocked: null,
    sections: [
      { id: 's1', name: 'Opening words', problem: null, section: sec },
      { id: 's2', name: 'About the maker', problem: null, section: sec2 },
    ],
    running: null,
    ended: [],
    ideas: [],
  };
  const running: TryTestView = {
    id: 1,
    sectionId: 's1',
    sectionName: 'Opening words',
    status: 'running',
    startedAt: '2026-12-01 10:00:00',
    endedAt: null,
    a: sec,
    b: sec,
    counts: { a: { views: 0, clicks: 0 }, b: { views: 0, clicks: 0 } },
    rates: { a: '–', b: '–' },
    headline: 'Not enough visitors yet.',
    detail: '',
  };

  function Harness() {
    const [data, setData] = useState<TryOverview>(listing);
    const [draft, setDraft] = useState<TryDraft | null>(null);
    const [previewB, setPreviewB] = useState(false);
    const ctx = { reloadPreview: () => {}, fieldEnv: { ImageField: () => null, linkSuggestions: [], folder: 'test' } } as unknown as PanelContext;
    return (
      <TryPanel
        ctx={ctx}
        data={data}
        error=""
        draft={draft}
        setDraft={setDraft}
        previewB={previewB}
        setPreviewB={setPreviewB}
        act={async (body) => {
          setData(body.start ? { ...listing, running } : listing);
          return null;
        }}
      />
    );
  }

  it('says which section each Try another version button is for', async () => {
    await act(async () => root!.render(<Harness />));
    const names = [...el.querySelectorAll('button')].filter((b) => b.textContent?.startsWith('Try another version')).map((b) => b.textContent);
    expect(names).toEqual(['Try another version: Opening words', 'Try another version: About the maker']);
  });

  it('goes to B’s heading, back to the panel’s heading on Cancel, and to what happened on Start and Stop', async () => {
    await act(async () => root!.render(<Harness />));
    await click(buttonStarting('Try another version'));
    expect(document.activeElement?.hasAttribute('data-try-b-head')).toBe(true);
    expect(document.activeElement?.textContent).toBe('Version B ofOpening words');

    await click(buttonStarting('Cancel'));
    expect(document.activeElement?.tagName).toBe('H2');
    expect(document.activeElement?.textContent).toBe('Try it');

    await click(buttonStarting('Try another version'));
    await click(buttonStarting('Start test'));
    expect(document.activeElement?.getAttribute('role')).toBe('status');
    expect(document.activeElement?.textContent).toContain('The test is running');

    vi.stubGlobal('confirm', () => true);
    await click(buttonStarting('Stop test'));
    expect(document.activeElement?.getAttribute('role')).toBe('status');
    expect(document.activeElement?.textContent).toBe('Test stopped. A stays on the page.');
  });
});

describe('Import from Etsy (Admin → Pieces)', () => {
  const choose = async (name: string, text: string) => {
    const input = el.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File([text], name, { type: 'text/csv' });
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    await act(async () => {
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await act(async () => {});
  };
  const CSV = 'TITLE,DESCRIPTION,PRICE,CURRENCY_CODE,QUANTITY\nTest Walnut Bowl,Made up.,65.00,USD,2\nTest Maple Base,Made up.,22.00,USD,4\n';

  it('ties a bad file’s error to the file field', async () => {
    await act(async () => root!.render(<EtsyImport />));
    const input = () => el.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input().getAttribute('aria-invalid')).toBeNull();
    await choose('notes.csv', 'just some words\n');
    expect(input().getAttribute('aria-invalid')).toBe('true');
    const id = input().getAttribute('aria-describedby')!;
    const error = document.getElementById(id);
    expect(error?.getAttribute('role')).toBe('alert');
    expect(error?.textContent).toContain('no TITLE column');
  });

  it('moves the keyboard to each step’s heading, and names the progress bar', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
      await gate;
      const n = (JSON.parse(String(init?.body)).listings as unknown[]).length;
      return new Response(JSON.stringify({ success: true, data: { outcomes: Array.from({ length: n }, (_, i) => ({ key: String(i), status: 'created' })) } }), { headers: { 'content-type': 'application/json' } });
    });
    await act(async () => root!.render(<EtsyImport />));
    await choose('EtsyListingsDownload.csv', CSV);
    expect(document.activeElement?.textContent).toBe('2 listings ready to import');

    await click(buttonStarting('Import 2 listings'));
    expect(document.activeElement?.textContent).toBe('Importing…');
    const progress = el.querySelector('progress')!;
    expect(document.getElementById(progress.getAttribute('aria-labelledby')!)?.textContent).toBe('Importing…');

    await act(async () => {
      release();
      await gate;
    });
    await act(async () => {});
    expect(document.activeElement?.textContent).toBe('Done');
  });
});

describe('the free card’s editor (/makers/card)', () => {
  const card = {
    name: 'Test Turnery',
    craft: 'wood',
    town: '',
    blurb: '',
    shopUrl: 'https://shop.example.test',
    toolsNote: 'Turned by hand.',
    pieces: [
      { name: 'Test Bowl', price: 40, currency: 'USD', url: '', photoKey: 'cards/aaaaaaaaaaaaaaaaaaaaaaaa/bbbbbbbbbbbbbbbbbbbbbbbb.jpg' },
      { name: 'Test Base', price: null, currency: 'USD', url: '', photoKey: '' },
    ],
  };

  it('names each piece’s photo and Remove buttons, and keeps its status lines on the page from the start', () => {
    const html = renderToStaticMarkup(<CardEditor initial={card as never} isNew={false} />);
    expect(html).toContain('Change photo<span class="sr-only"> for piece 1</span>');
    expect(html).toContain('Add a photo<span class="sr-only"> for piece 2</span>');
    expect(html).toContain('Remove<span class="sr-only"> piece 1</span>');
    expect(html).toContain('Remove<span class="sr-only"> piece 2</span>');
    // Empty now; their words arrive later, which a screen reader hears because the region was already there.
    expect(html).toMatch(/<p[^>]*role="status"[^>]*data-etsy-status[^>]*><\/p>/);
    expect(html).toMatch(/<p[^>]*role="status"[^>]*data-save-status[^>]*><\/p>/);
  });
});

describe('the makers directory’s headings', () => {
  const maker: Maker = {
    id: 1,
    slug: 'test-turnery',
    kind: 'card',
    name: 'Test Turnery',
    craft: 'wood',
    town: '',
    blurb: '',
    portrait: '',
    shopUrl: 'https://shop.example.test',
    toolsNote: '',
    pieces: [],
  } as unknown as Maker;

  it('puts an h2 between the page’s h1 and the cards’ h3s', () => {
    const html = renderToStaticMarkup(<MakerGrid makers={[maker]} />);
    expect(html).toMatch(/<h2 id="makers-list" class="sr-only">Listed makers<\/h2>/);
    expect(html.indexOf('<h2')).toBeLessThan(html.indexOf('<h3'));
  });

  it('has no hidden heading when nothing is listed', () => {
    expect(renderToStaticMarkup(<MakerGrid makers={[]} />)).not.toContain('<h2');
  });
});

describe('the owner’s Collab tab on a phone', () => {
  it('lets the long Block buttons wrap instead of pushing the page sideways', () => {
    const html = renderToStaticMarkup(
      <CollabBoard
        owner={{ email: 'owner@example.test', exp: 0 }}
        reported={[]}
        blocked={[{ id: 7, name: 'Test Wood Shop', blockedAt: '2026-12-01', posts: 1 }] as never}
        total={1}
      />
    );
    const unblock = html.match(/<button[^>]*>Unblock<\/button>/)?.[0] ?? '';
    expect(unblock).toContain('white-space:normal');
    expect(unblock).toContain('max-width:100%');
  });
});
