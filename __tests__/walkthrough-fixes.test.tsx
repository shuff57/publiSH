// @vitest-environment happy-dom
// Fixes from the 2026-12-21 first-time-client walkthrough: the logo panel, whose logo waits for Publish
// like everything else (owner, 2026-12-23), next to menu edits still waiting in the tab. The guide's look is preselected only until the style is published.
import { readFileSync } from 'node:fs';
import { act, useContext, useEffect, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorNavigation, PointAtWords, type EditorNavigate } from '@/components/admin-ui/EditorNavigation';
import { inWords } from '@/components/builder/useTap';
import LogoPanel, { sameLogo } from '@/components/admin-ui/LogoPanel';
import MenusForm, { carryLogo } from '@/components/admin-ui/MenusForm';
import TourBar from '@/components/admin-ui/TourBar';
import { DID_EVENT, GUIDE_ADD, GUIDE_CLOSE, GUIDE_LOOKS, GUIDE_PHOTO, GUIDE_PUBLISH, GUIDE_SECTIONS, LOGO_HREF, PUBLISHED_EVENT, PUBLISH_HREF, TOUR_STEPS, applyTour, noPublishSince, onStepPage, tourView, type Tour } from '@/lib/make-it-yours';
import type { PageLogo } from '@/lib/builder/types';
import type { SiteMenus } from '@/lib/site-menus';

vi.mock('@/components/admin-ui/PhotoPicker', () => ({
  default: ({ onChange, children }: { onChange: (urls: string[]) => void; children?: React.ReactNode }) => (
    <><button type="button" onClick={() => onChange(['/api/images/products/header-logo/new.png'])}>Choose a photo</button>{children}</>
  ),
}));

const menus: SiteMenus & { revision: string } = {
  header: [{ label: 'Menu', href: '/menu' }],
  footer: { heading: 'Links', items: [], tagline: 'Kept' },
  revision: 'r1',
};
let root: Root;
let container: HTMLDivElement;
const choose = async () => { await act(async () => container.querySelector('button')!.click()); };

beforeEach(() => {
  sessionStorage.clear();
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

describe('the logo panel', () => {
  /** The browser measures the picture first (components/admin-ui/LogoPanel.tsx isWide). */
  const measures = (naturalWidth: number, naturalHeight: number) => vi.stubGlobal('Image', class {
    naturalWidth = naturalWidth;
    naturalHeight = naturalHeight;
    onload = () => {};
    set src(_: string) { queueMicrotask(() => this.onload()); }
  });
  beforeEach(() => { measures(300, 300); vi.stubGlobal('fetch', vi.fn()); });

  const src = '/api/images/products/header-logo/new.png';
  const old = { src: '/api/images/products/header-logo/old.png', height: 36 };
  const press = (name: string) => act(async () => [...container.querySelectorAll('button')].find((b) => b.textContent === name)!.click());
  const buttons = () => [...container.querySelectorAll('button')].map((b) => b.textContent);
  /** The panel beside an open page: what it chooses goes into that page's draft. */
  let draft: PageLogo | null | undefined;
  const show = async (live: PageLogo | null, start?: PageLogo | null) => {
    draft = start;
    const Page = () => {
      const [logo, setLogo] = useState<PageLogo | null | undefined>(start);
      return <LogoPanel draft={logo} live={live} onChange={(l) => { draft = sameLogo(l, live) ? undefined : l; setLogo(draft); }} />;
    };
    await act(async () => root.render(<Page />));
  };

  it('a wide logo stands alone; the size and the name can be changed after', async () => {
    measures(900, 200);
    await show(null);
    await choose();
    expect(draft).toEqual({ src, height: 52 });
    await press('Big');
    expect(draft).toEqual({ src, height: 72 });
    await act(async () => container.querySelector<HTMLInputElement>('input[type=checkbox]')!.click());
    expect(draft).toEqual({ src, height: 72, name: true });
    await act(async () => container.querySelector<HTMLInputElement>('input[type=checkbox]')!.click());
    expect(draft).toEqual({ src, height: 72 });
  });

  it('a picked logo waits in the draft: nothing is sent to the site, and the message says when visitors get it', async () => {
    await show(null);
    expect(container.textContent).toContain('Your logo goes at the top of every page.');
    expect(container.querySelector('[data-logo-added]')).toBeNull();
    await choose();
    expect(draft).toEqual({ src, height: 52, name: true });
    expect(fetch).not.toHaveBeenCalled();
    expect(container.querySelector('[role=status]')!.textContent).toBe('Done! Every page gets it when you publish.');
    expect(container.textContent).not.toContain('on your site now');
    // What the guide's bar looks for (TourBar.module.css).
    expect(container.querySelector('[data-logo-added]')).not.toBeNull();
    // No logo was there before, so there is none to go back to.
    expect(buttons()).not.toContain('Go back to the logo on my site');
  });

  it('a new picture keeps the size the owner had, and the logo on the site is one press away', async () => {
    await show(old);
    expect(container.querySelector('[role=status]')!.textContent).toBe('');
    await choose();
    expect(draft).toEqual({ src, height: 36, name: true });
    await press('Go back to the logo on my site');
    expect(draft).toBeUndefined();
    expect(container.querySelector('[role=status]')!.textContent).toBe('');
    expect(buttons()).not.toContain('Go back to the logo on my site');
  });

  it('a logo taken away waits too, and says what shows instead', async () => {
    await show(old, null);
    expect(container.querySelector('[role=status]')!.textContent).toBe('Your business name shows instead. Every page gets it when you publish.');
    expect(container.querySelector('[data-logo-added]')).toBeNull();
    await press('Go back to the logo on my site');
    expect(draft).toBeUndefined();
  });

  it('going back while the new picture is still being measured stays gone back', async () => {
    let loaded = () => {};
    vi.stubGlobal('Image', class { naturalWidth = 300; naturalHeight = 300; onload = () => {}; set src(_: string) { loaded = () => this.onload(); } });
    await show(old, { src: '/api/images/products/header-logo/first.png', height: 52 });
    await choose();
    await press('Go back to the logo on my site');
    await act(async () => loaded());
    expect(draft).toBeUndefined();
  });
});

describe('the logo at the top of the page', () => {
  it('is the saved one for visitors, and in the preview the one being tried, or none', async () => {
    const { setPreviewLogo, useShownLogo } = await import('@/lib/preview-logo');
    const Top = () => <>{useShownLogo({ src: '/old.png', height: 36 })?.src ?? 'name'}</>;
    await act(async () => root.render(<Top />));
    expect(container.textContent).toBe('/old.png');
    await act(async () => setPreviewLogo({ src: '/new.png', height: 52 }));
    expect(container.textContent).toBe('/new.png');
    await act(async () => setPreviewLogo(null));
    expect(container.textContent).toBe('name');
    // A header that wakes up after the editor spoke still gets it.
    await act(async () => root.render(null));
    await act(async () => root.render(<Top />));
    expect(container.textContent).toBe('name');
  });
});

describe('menu edits waiting in this tab, once Publish put a new logo on the site', () => {
  const KEY = 'publish:site-menus-draft';
  const logo = { src: '/api/images/products/header-logo/new.png', height: 52, name: true };
  const asSaved = (m: SiteMenus, header: unknown, l: unknown) => JSON.stringify([header, m.footer.heading, m.footer.items, m.footer.tagline, '', 'columns', l, []]);
  const edited = [{ label: 'My shop', href: '/menu' }];
  const open = (m: SiteMenus) => act(async () => root.render(<MenusForm menus={m} pages={[]} />));
  const restore = () => [...container.querySelectorAll('button')].find((b) => b.textContent === 'Restore my edits');

  it('keep the new logo and can still be restored', async () => {
    sessionStorage.setItem(KEY, JSON.stringify({ base: asSaved(menus, menus.header, null), snapshot: asSaved(menus, edited, null) }));
    const after = { ...menus, headerInfo: { logo, fields: [] }, revision: 'r2' };
    carryLogo(menus, after);
    await open(after);
    expect(restore()).toBeDefined();
    await act(async () => restore()!.click());
    expect(container.textContent).toContain('My shop');
    expect(JSON.parse(JSON.parse(sessionStorage.getItem(KEY)!).snapshot)[6]).toEqual(logo);
  });

  it('can be restored when a saved word had a space too many, which the server took away', async () => {
    const typed = [{ label: 'Our  menu ', href: '/menu', show: 'home', button: true }] as SiteMenus['header'];
    sessionStorage.setItem(KEY, JSON.stringify({ base: asSaved(menus, typed, null), snapshot: asSaved(menus, edited, null) }));
    const after = { ...menus, header: [{ label: 'Our menu', href: '/menu', button: true, show: 'home' }] as SiteMenus['header'], headerInfo: { logo, fields: [] }, revision: 'r2' };
    carryLogo({ ...menus, header: typed }, after);
    await open(after);
    expect(restore()).toBeDefined();
  });

  it('never go on top of menus another tab saved', async () => {
    const copy = JSON.stringify({ base: asSaved(menus, menus.header, null), snapshot: asSaved(menus, edited, null) });
    sessionStorage.setItem(KEY, copy);
    const theirs = { ...menus, header: [{ label: 'Shop', href: '/shop' }], headerInfo: { logo, fields: [] }, revision: 'r10' };
    carryLogo(menus, theirs);
    expect(sessionStorage.getItem(KEY)).toBe(copy);
    await open(theirs);
    expect(container.textContent).toContain('The menus changed since this copy was saved');
    expect(restore()).toBeUndefined();
  });

  it('are left alone when the copy is not one of the menus as they were', () => {
    const copy = JSON.stringify({ base: 'x', snapshot: 'y' });
    sessionStorage.setItem(KEY, copy);
    carryLogo(menus, { ...menus, headerInfo: { logo, fields: [] } });
    expect(sessionStorage.getItem(KEY)).toBe(copy);
  });

  it('a link half typed in the simple list has a copy of its own', async () => {
    const copy = JSON.stringify({ base: asSaved(menus, menus.header, null), snapshot: asSaved(menus, edited, null) });
    await open(menus);
    sessionStorage.setItem(KEY, copy);
    const edit = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Menu');
    expect(edit).toBeDefined();
    await act(async () => edit!.click());
    expect(sessionStorage.getItem(KEY)).toBe(copy);
    expect(sessionStorage.getItem('publish:site-menu-link:Header menu')).toContain('/menu');
  });
});

describe('what the owner chose stays chosen', () => {
  const editor = readFileSync('components/builder/Editor.tsx', 'utf8');
  it('"Home only" is not turned back into "Home + style"', () => {
    expect(editor).toMatch(/if \(only\) setStyleByDefault\(false\)/);
  });
  it('an uploaded logo keeps its colors: only the built-in dark logo is turned light', () => {
    expect(readFileSync('components/Header.module.css', 'utf8')).toMatch(/\[data-uploaded\]/);
  });
});

describe('the guide addresses', () => {
  it('open Guided panels on Home', () => {
    expect(onStepPage(LOGO_HREF, '/admin/pages/home', 'logo')).toBe(true);
    expect(PUBLISH_HREF).toBe('/admin/pages/home?panel=publish');
  });
});

describe('whether Home has been published since the guide started', () => {
  const started = '2026-12-21T15:00:00.500Z';
  it.each([
    ['never published', null, true],
    ['published during the first build, before the guide', '2026-12-21 14:59:59', true],
    ['published in the same second as the start', '2026-12-21 15:00:00', false],
    ['published after the guide started, with any look', '2026-12-22 09:00:00', false],
  ])('%s', (_name, publishedAt, expected) => {
    expect(noPublishSince(publishedAt, started)).toBe(expected);
  });
});

describe('the steps above the editor', () => {
  const at = '2026-12-21T15:00:00.000Z';
  /** A guide with the first `n` steps done. */
  /** What the bar says in its step. The words about the logo are there too, and show in its place only while the logo is open (TourBar.module.css). */
  const said = (at = '') => {
    const copy = container.cloneNode(true) as HTMLElement;
    copy.querySelectorAll('[class*="ofLogo"]').forEach((el) => el.remove());
    return (at ? copy.querySelector(at) : copy)?.textContent ?? '';
  };
  const upTo = (n: number) => TOUR_STEPS.slice(0, n).reduce<Tour>((t, step) => applyTour(t, { action: 'done', step }, at), { startedAt: at, marks: {} });
  /** "Next" says where it goes too: "Next: the words". */
  const button = (name: string) => [...container.querySelectorAll('button')].find(b => b.textContent?.trim() === name || b.getAttribute('aria-label') === name || (name === 'Next' && b.textContent?.startsWith('Next: ')));
  const press = async (name: string) => { await act(async () => button(name)!.click()); };
  /** Draws the bar with `n` steps done, over an editor that only notes what it is asked for. The server answers as it would. */
  async function draw(n: number, home = true, closed = false) {
    let tour = upTo(n);
    const sent: unknown[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      const action = JSON.parse(String(init.body));
      sent.push(action);
      tour = applyTour(tour, action, at);
      return new Response(JSON.stringify({ success: true, data: tourView(tour) }));
    }));
    const editor = vi.fn(async (href: string) => { void href; });
    function FakeEditor() {
      const ref = useContext(EditorNavigation);
      const pointing = useContext(PointAtWords);
      useEffect(() => { if (ref) ref.current = editor as EditorNavigate; }, [ref]);
      return <i data-pointing={pointing || undefined} />;
    }
    await act(async () => root.render(<TourBar initial={tourView(tour)} home={home} closed={closed}><FakeEditor /></TourBar>));
    return { editor, sent };
  }

  it('starts on the looks, with nothing to find first', async () => {
    const { editor } = await draw(0);
    expect(said()).toContain('Step 1 of 5 Choose your colors');
    expect(editor.mock.calls).toEqual([[GUIDE_LOOKS]]);
    expect(button('Back')).toBeUndefined();
  });

  it('the last step says what comes after it while the site is closed to visitors', async () => {
    await draw(3, true, true);
    await press('Next');
    expect(said()).toContain('Happy with it? Publish it, and we open your site.');
    await act(async () => root.unmount());
    root = createRoot(container);
    await draw(3);
    await press('Next');
    expect(said()).toContain('on your site.');
    expect(said()).not.toContain('we open your site');
  });

  it.each([
    [0, 'Change the words', GUIDE_SECTIONS],
    [1, 'Change a photo', GUIDE_PHOTO],
    [2, 'Add a part', GUIDE_ADD],
    [3, 'Publish your page', GUIDE_SECTIONS],
  ] as const)('Next after step %i goes to “%s” and opens what it needs', async (done, title, opens) => {
    const { editor, sent } = await draw(done);
    await press('Next');
    expect(sent).toEqual([{ action: 'done', step: TOUR_STEPS[done] }]);
    expect(editor.mock.lastCall).toEqual([opens]);
    expect(editor.mock.calls).toHaveLength(done === 0 ? 2 : 1); // the first step opens the looks by itself
    expect(said('[data-tour-title]')).toBe(`Step ${done + 2} of 5 ${title}`);
  });

  // What was done out of turn is ticked and said; going on to something else takes the bar along, over nothing they are doing.
  const did = (...detail: string[]) => act(async () => { window.dispatchEvent(new CustomEvent(DID_EVENT, { detail })); });
  it('says what was done out of turn, and goes along once this step is done and they do the next thing', async () => {
    const { editor, sent } = await draw(1);
    await did('photos');
    expect(said()).toContain('Step 2 of 5 Change the words');
    expect(said()).toContain('You changed a photo. Now click any words.');
    expect(container.querySelectorAll('[data-done]')).toHaveLength(2);
    await did('words', 'photos');
    expect(said()).toContain('Step 2 of 5 Change the words Done!');
    expect(sent).toEqual([]);
    // Nothing left to do: asking to publish waits for "Next", which says what it passes over.
    await did('words', 'photos', 'add');
    expect(sent).toEqual([]);
    expect(said()).toContain('Step 2 of 5 Change the words Done!');
    expect(editor).not.toHaveBeenCalled();
    await press('Next');
    expect(sent).toEqual(['words', 'photos', 'add'].map((step) => ({ action: 'done', step })));
    expect(said()).toContain('Step 5 of 5 Publish your page');
    expect(said()).toContain('You changed a photo. You added a part. Happy with it?');
  });
  it('goes along by itself while something is left to do, and opens nothing over their work', async () => {
    const { editor, sent } = await draw(1);
    await did('words');
    await did('photos', 'words');
    expect(sent).toEqual(['words', 'photos'].map((step) => ({ action: 'done', step })));
    expect(said()).toContain('Step 4 of 5');
    expect(editor).not.toHaveBeenCalled();
  });
  it('closes the colors when it goes along from the first step: they would cover the page', async () => {
    const { editor, sent } = await draw(0);
    await did('look');
    editor.mockClear();
    await did('look', 'words');
    expect(sent).toEqual(['look', 'words'].map((step) => ({ action: 'done', step })));
    expect(said()).toContain('Step 3 of 5 Change a photo');
    expect(editor.mock.calls).toEqual([[GUIDE_CLOSE]]);
  });
  it('does not take back a step somebody went back to', async () => {
    const { sent } = await draw(1);
    await did('look', 'photos');
    await press('Back');
    sent.length = 0;
    await did('look', 'photos');
    expect(sent).toEqual([]);
    expect(said()).toContain('Step 1 of 5');
  });

  it('Back returns to the step before, with what it needs open', async () => {
    const { editor, sent } = await draw(1);
    await press('Back');
    expect(sent).toEqual([{ action: 'again', step: 'look' }]);
    expect(editor.mock.calls).toEqual([[GUIDE_LOOKS]]);
    expect(said()).toContain('Step 1 of 5');
  });

  it('the words are pointed at while they are what is asked for, and no longer once some are changed', async () => {
    const pointing = () => container.querySelector('[data-pointing]') !== null;
    await draw(0);
    expect(pointing()).toBe(false);
    await press('Next');
    expect(said()).toContain('Step 2 of 5');
    expect(pointing()).toBe(true);
    await did('words');
    expect(pointing()).toBe(false);
  });

  it('says “tap” on a phone and “click” with a mouse', () => {
    expect(inWords('Tap a photo, or any words. Then tap Next.', true)).toBe('Click a photo, or any words. Then click Next.');
    expect(inWords('Tap a photo, or any words.', false)).toBe('Tap a photo, or any words.');
    expect(inWords('A tapestry', true)).toBe('A tapestry');
  });

  it('the photo step asks for one thing, and Next says what comes after it', async () => {
    await draw(2);
    // This browser has a mouse; on a phone it says "Tap" (inWords).
    expect(said()).toContain('Click a photo to change it.');
    // The logo has its own button beside the page (DesignerBar.tsx), always in sight.
    expect(said()).not.toContain('logo');
    // While it is open, the bar is about it.
    expect(container.querySelector('[data-logo-hint]')?.textContent).toContain('Logo added. Click Next to go on.');
    expect(button('Next')?.textContent?.trim()).toBe('Next: a new part');
    await did('add');
    expect(button('Next')?.textContent?.trim()).toBe('Next: publish');
  });

  it('over another page it only leads back to Home, so nobody publishes the wrong page', async () => {
    const { editor } = await draw(2, false);
    for (const gone of ['Next', 'Publish to my site', 'Back']) expect(button(gone)).toBeUndefined();
    await press('Back to the steps');
    expect(editor.mock.calls).toEqual([['/admin/pages/home']]);
    await act(async () => { window.dispatchEvent(new Event(PUBLISHED_EVENT)); });
    expect(button('Back to the steps')).toBeDefined();
  });

  it('ends on Publish, and goes away once the page is published', async () => {
    const { editor } = await draw(3);
    await press('Next');
    editor.mockClear();
    await press('Publish to my site');
    expect(editor.mock.calls).toEqual([[GUIDE_PUBLISH]]);
    await act(async () => { window.dispatchEvent(new Event(PUBLISHED_EVENT)); });
    // The box that published says well done (PublishDialog.tsx): not a second time up here.
    expect(container.querySelector('[aria-label="Make it yours"]')).toBeNull();
  });

  it('stays out of the way for someone who has finished it, or closes it', async () => {
    await draw(4);
    expect(container.querySelector('[aria-label="Make it yours"]')).toBeNull();
    await act(async () => root.unmount());
    root = createRoot(container);
    await draw(2);
    await press('Hide steps');
    expect(container.querySelector('[aria-label="Make it yours"]')).toBeNull();
  });

  it('keeps the step when it could not be saved, and says so', async () => {
    const { editor } = await draw(1);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    await press('Next');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('couldn’t be saved');
    expect(container.textContent).toContain('Step 2 of 5');
    expect(editor).not.toHaveBeenCalled();
  });
});
