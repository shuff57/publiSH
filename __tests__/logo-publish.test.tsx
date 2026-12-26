// @vitest-environment happy-dom
// A new logo waiting in the open page (PageDoc.logo), in the real editor: what else is going on while it is picked and published stays,
// and once it is out no Undo and no late upload brings it back into the draft.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PageDoc } from '@/lib/builder/types';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }), useSearchParams: () => new URLSearchParams(), usePathname: () => '/admin/pages/home' }));
const { default: Editor } = await import('@/components/builder/Editor');
type Props = React.ComponentProps<typeof Editor>;
type Ctx = NonNullable<NonNullable<Props['contextRef']>['current']>;
const { SECTION_DEFS } = await import('@/components/site-sections/defs');
const { newSection } = await import('@/lib/builder/ops');

const OLD = '/api/images/pages/old.webp', NEW = '/api/images/pages/new.webp';
const logo = { src: '/api/images/products/header-logo/b.png', height: 52 };
const second = { src: '/api/images/products/header-logo/c.png', height: 52 };
const look = { palette: 'ivory' };
let root: Root;
beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ success: true, data: { items: [], revision: 'x' } })));
});
afterEach(async () => { await act(async () => root.unmount()); document.body.innerHTML = ''; vi.unstubAllGlobals(); });

/** Home with one photo section; `words`: its title was changed in the draft. */
async function open(extra: Partial<PageDoc>, { words = true, ownStore = true } = {}) {
  const base = newSection(SECTION_DEFS.imageText);
  const section = { ...base, id: 'one', type: 'imageText', content: { ...base.content, image: OLD } };
  const live: PageDoc = { version: 1, sections: [section] };
  const draft: PageDoc = { version: 1, sections: [words ? { ...section, content: { ...section.content, title: 'Changed words' } } : section], ...extra };
  const ctx: { current: Ctx | null } = { current: null };
  const saved: PageDoc[] = [], sent: [PageDoc, unknown][] = [], told: PageDoc[] = [];
  let finish = () => {}, arrive = () => {};
  const store = {
    saveDraft: async (d: PageDoc) => { saved.push(d); },
    publish: (d: PageDoc, l: unknown) => { sent.push([d, l]); return new Promise((r) => { finish = () => r({}); }); },
    schedule: async () => ({ scheduledAt: '' }), unschedule: async () => {}, discard: async () => {}, version: async () => null,
  } as unknown as NonNullable<Props['store']>;
  /** An upload that comes in when the test says so, into the field as it was when it began. */
  const Upload = ({ onChange }: { onChange: (v: string) => void }) => <button type="button" id="upload" onClick={() => { arrive = () => onChange(NEW); }}>Upload</button>;
  const el = document.body.appendChild(document.createElement('div'));
  root = createRoot(el);
  await act(async () => root.render(<Editor pageName="Home" pagePath="/" api="/api/admin/pages/home" initialPanel="sections" canvasUrl="about:blank" backHref="/admin/pages" defs={SECTION_DEFS}
    initial={{ draft, published: live, builtIn: live, publishedAt: null, versions: [], editRevision: 'r' } as unknown as Props['initial']} ImageField={Upload as unknown as Props['ImageField']}
    linkSuggestions={[]} store={ownStore ? store : undefined} contextRef={ctx} onPublished={(d) => told.push(d)} />));
  const press = (find: (b: HTMLButtonElement) => boolean) => act(async () => { const b = [...document.querySelectorAll('button')].find(find); expect(b).toBeDefined(); b!.click(); });
  return {
    saved, sent, told,
    doc: () => ctx.current!.doc,
    photo: () => ctx.current!.doc.sections[0].content.image,
    ctx: () => ctx.current!,
    pick: (l: PageDoc['logo']) => act(async () => ctx.current!.commit({ ...ctx.current!.doc, logo: l }, 'logo')),
    upload: async () => {
      await act(async () => { window.dispatchEvent(new MessageEvent('message', { data: { type: 'photo', id: 'one', key: 'image' }, origin: window.location.origin, source: document.querySelector('iframe')!.contentWindow })); });
      await press((b) => b.id === 'upload');
    },
    arrive: () => act(async () => arrive()),
    ask: () => press((b) => b.hasAttribute('data-publish')),
    yes: () => press((b) => /^(Yes, publish|Publish anyway)$/.test(b.textContent!.trim())),
    finish: () => act(async () => { finish(); await new Promise((r) => setTimeout(r, 50)); }),
    undo: () => press((b) => b.textContent!.trim() === 'Undo'),
    canUndo: () => [...document.querySelectorAll('button')].find((b) => b.textContent!.trim() === 'Undo')!.disabled === false,
  };
}

describe('publishing a page with a new logo', () => {
  it('sends it once, and the page keeps none', async () => {
    const e = await open({ logo });
    await e.ask(); await e.yes(); await e.finish();
    expect(e.sent[0][0].logo).toEqual(logo);
    expect(e.told[0].logo).toEqual(logo);
    expect(e.doc()).not.toHaveProperty('logo');
    expect(e.doc().sections[0].content.title).toBe('Changed words');
  });

  for (const [what, extra] of [['nothing else', {}], ['a new logo', { logo }], ['new colors', { look }], ['both', { look, logo }]] as const) {
    it(`a photo that comes in while the page with ${what} goes out stays, and is saved`, async () => {
      const e = await open(extra);
      await e.upload();
      await e.ask(); await e.yes();
      await e.arrive();
      await e.finish();
      expect(e.photo()).toBe(NEW);
      expect(e.doc()).not.toHaveProperty('logo');
      expect(e.doc()).not.toHaveProperty('look');
      expect(e.saved.at(-1)?.sections[0].content.image).toBe(NEW);
      expect(e.saved.at(-1)).not.toHaveProperty('logo');
    });
  }

  it('another logo picked meanwhile still waits', async () => {
    const e = await open({ logo });
    await e.ask(); await e.yes();
    await e.pick(second);
    await e.finish();
    expect(e.doc().logo).toEqual(second);
    expect(e.saved.at(-1)?.logo).toEqual(second);
  });

  it('Undo still takes back words, but never brings the published logo back', async () => {
    const e = await open({}, { words: false });
    await e.pick(second);
    await act(async () => { const d = e.doc(); e.ctx().commit({ ...d, sections: [{ ...d.sections[0], content: { ...d.sections[0].content, title: 'Typed' } }] }); });
    await e.pick(logo);
    await e.ask(); await e.yes(); await e.finish();
    expect(e.doc()).not.toHaveProperty('logo');
    await e.undo();
    expect(e.doc().sections[0].content.title).not.toBe('Typed');
    expect(e.doc()).not.toHaveProperty('logo');
    // The steps that only changed the logo are gone: no press that does nothing.
    expect(e.canUndo()).toBe(false);
  });
});

describe('a new logo and what else is going on', () => {
  it('a photo that takes a while keeps the logo picked meanwhile, and does not bring a published one back', async () => {
    const e = await open({});
    await e.upload();
    await e.pick(logo);
    await e.arrive();
    expect(e.doc().logo).toEqual(logo);
    expect(e.photo()).toBe(NEW);
    await e.upload();
    await e.ask(); await e.yes(); await e.finish();
    await e.arrive();
    expect(e.doc()).not.toHaveProperty('logo');
  });

  it('a photo for a part taken off the page meanwhile changes nothing, and nothing is said about it later', async () => {
    const e = await open({});
    await e.upload();
    await act(async () => e.ctx().commit({ ...e.doc(), sections: [] }));
    await e.arrive();
    expect(e.doc().sections).toEqual([]);
    await e.pick(logo);
    expect(document.body.textContent).not.toContain('Photo changed.');
  });

  it('gives way to one changed in the menus, for good', async () => {
    const e = await open({});
    await e.pick(logo);
    await act(async () => e.ctx().forgetLogo());
    expect(e.doc()).not.toHaveProperty('logo');
    expect(e.canUndo()).toBe(false);
  });

  it('can go out from Home without the new colors, also when no words changed', async () => {
    const e = await open({ look, logo }, { words: false, ownStore: false });
    await e.ask();
    expect(document.querySelector('[data-publish-dialog]')!.textContent).toContain('Leave the colors as they were. Publish the rest.');
  });
});
