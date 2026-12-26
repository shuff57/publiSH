// @vitest-environment happy-dom
// The end of a new owner's first visit: after Publish on a site that is still being made, one page says who can see it and
// one press asks the team to open it (components/admin-ui/OpenMySite.tsx; the request itself: open-site.test.ts).
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PageDoc, Section } from '@/lib/builder/types';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('next/navigation', async (orig) => ({ ...(await orig<typeof import('next/navigation')>()), usePathname: () => '/admin/open' }));

const { default: OpenMySite } = await import('@/components/admin-ui/OpenMySite');
const { default: PublishDialog } = await import('@/components/builder/PublishDialog');
const { stepsDid } = await import('@/lib/builder/did');
const { applyTour, isTourAction, tourView, EMPTY_TOUR } = await import('@/lib/make-it-yours');
const { getShopStatus } = await import('@/lib/go-live');
// A made-up candle shop on a preview: the public copy of this code has no client sites.
await import('./helpers/test-sites');
const { setSiteKey } = await import('@/lib/site');

const words = (html: string) => { const el = document.createElement('div'); el.innerHTML = html; return el.textContent!.replace(/\s+/g, ' ').trim(); };

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  setSiteKey('testcandles');
});
afterEach(() => { vi.unstubAllEnvs(); setSiteKey(undefined); document.body.innerHTML = ''; });

describe('Open my site', () => {
  let root: Root;
  let box: HTMLElement;
  beforeEach(() => { (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true; box = document.body.appendChild(document.createElement('div')); root = createRoot(box); });
  afterEach(() => act(() => root.unmount()));

  it('says who sees the site now, has one main button, and the answer takes its place', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ success: true, data: { sent: true } })));
    act(() => root.render(<OpenMySite siteName="Juniper" initial="direct" />));
    expect(box.textContent).toContain('Visitors can’t come in yet');
    const buttons = [...box.querySelectorAll('button')];
    expect(buttons.map((b) => b.textContent)).toEqual(['Open my site to everyone']);
    await act(async () => buttons[0].click());
    expect(box.querySelector('h1')!.textContent).toBe('We are opening your site');
    // Never said to be open before it is, and who "we" are is said.
    expect(box.textContent).toContain('We look at it first. We usually open it within one business day. You get an email when everyone can visit.');
    expect(box.textContent).toContain('We are publiSH, the people who look after your site.');
    expect(document.activeElement).toBe(box.querySelector('h1'));
    expect(box.querySelector('button')).toBeNull();
    vi.unstubAllGlobals();
  });

  it('keeps the button and says what to do when the answer is lost', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    act(() => root.render(<OpenMySite siteName="Juniper" initial="direct" />));
    await act(async () => box.querySelector('button')!.click());
    expect(box.querySelector('[role=alert]')!.textContent).toMatch(/could not check/);
    expect(box.querySelector('button')!.disabled).toBe(false);
    vi.unstubAllGlobals();
  });
});

describe('after Publish', () => {
  const dialog = (over: object) => words(renderToStaticMarkup(
    <PublishDialog open close={() => {}} pageName="Home" changed look={false} publish={() => {}} busy={false} warnings={[]} fix={() => {}} empty={false} policy={false}
      done={{ note: 'NOTE', href: '/' }} {...over} />));
  it('a site that is not open leads to opening it; an open one is simply up to date', () => {
    expect(dialog({ notPublic: true, openHref: '/admin/open' })).toBe('Your changes are on your siteNOTEOpen my site to everyoneSee my siteKeep editing');
    expect(dialog({})).not.toContain('Open my site');
  });
  it('asks for it right there: the answer takes the question’s place, and the top of the admin follows', async () => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ success: true, data: { sent: true } })));
    const heard = vi.fn(), asked = vi.fn();
    window.addEventListener('publish:open-asked', heard);
    const box = document.body.appendChild(document.createElement('div'));
    const root = createRoot(box);
    await act(async () => root.render(<PublishDialog open close={() => {}} pageName="Home" changed look={false} publish={() => {}} busy={false} warnings={[]} fix={() => {}} empty={false} policy={false}
      notPublic openHref="/admin/open" onAsked={asked} done={{ note: 'NOTE', href: '/' }} />));
    const ask = [...box.querySelectorAll('button')].find((b) => b.textContent === 'Open my site to everyone')!;
    await act(async () => ask.click());
    expect(fetch).toHaveBeenCalledWith('/api/admin/open-site', { method: 'POST' });
    expect(box.querySelector('h2')!.textContent).toBe('Well done!');
    expect(document.activeElement).toBe(box.querySelector('h2'));
    expect([...box.querySelectorAll('li')].map((l) => l.textContent!.replace(/^[0-9]? /, ''))).toEqual(['Your page is ready', 'We check your site, then open it to everyone', 'We email you when it is open']);
    expect(box.querySelector('a[href^="mailto:support@"]')).toBeTruthy();
    expect(box.textContent).not.toContain('Open my site');
    expect(heard).toHaveBeenCalledTimes(1);
    expect(asked).toHaveBeenCalledTimes(1);
    // The next Publish answers for itself: nothing of this box is left in it.
    const again = (over: object) => act(async () => root.render(<PublishDialog open close={() => {}} pageName="Home" changed look={false} publish={() => {}} busy={false} warnings={[]} fix={() => {}} empty={false} policy={false}
      notPublic openNote="You have asked us to open it." onAsked={asked} {...over} />));
    await again({ open: false });
    await act(async () => { box.querySelector('dialog')!.dispatchEvent(new Event('close')); });
    await again({});
    expect(box.textContent).toContain('You have asked us to open it.');
    await again({ done: { note: 'NOTE', href: '/' } });
    expect(box.querySelector('h2')!.textContent).toBe('Your changes are on your site');
    expect(box.textContent).not.toContain('Open my site');
    // Closed while it was still being sent: the answer that comes later says nothing about the next Publish either.
    let answer: (r: Response) => void = () => {};
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((r) => { answer = r; })));
    await again({ openHref: '/admin/open', done: { note: 'NOTE', href: '/' } });
    await act(async () => [...box.querySelectorAll('button')].find((b) => b.textContent === 'Open my site to everyone')!.click());
    await again({ open: false, openHref: '/admin/open', done: { note: 'NOTE', href: '/' } });
    await act(async () => { box.querySelector('dialog')!.dispatchEvent(new Event('close')); });
    await act(async () => answer(Response.json({ success: true })));
    await again({});
    await again({ done: { note: 'NOTE', href: '/' } });
    expect(box.querySelector('h2')!.textContent).toBe('Your changes are on your site');
    window.removeEventListener('publish:open-asked', heard);
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  });
  describe('one press for the one thing they want', () => {
    let root: Root, box: HTMLElement;
    const base = { open: true, close: () => {}, pageName: 'Home', changed: true, look: false, publish: () => {}, busy: false, warnings: [], fix: () => {}, empty: false, policy: false, notPublic: true, openHref: '/admin/open', openNote: 'THEN' };
    const show = (over: object = {}) => act(async () => root.render(<PublishDialog {...base} {...over} />));
    const press = (name: string) => act(async () => [...box.querySelectorAll('button')].find((b) => b.textContent === name)!.click());
    beforeEach(() => {
      (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
      vi.stubGlobal('fetch', vi.fn(async () => Response.json({ success: true })));
      box = document.body.appendChild(document.createElement('div'));
      root = createRoot(box);
    });
    afterEach(async () => { await act(async () => root.unmount()); vi.unstubAllGlobals(); });

    it('publishes first, and asks for the site to be opened only once the page is there', async () => {
      const publish = vi.fn();
      await show({ publish });
      expect(box.querySelector('h2')!.textContent).toBe('Open your site to everyone?');
      await press('Yes, open my site');
      expect(publish).toHaveBeenCalledTimes(1);
      await show({ publish, busy: true });
      expect(fetch).not.toHaveBeenCalled();
      await show({ publish, done: { note: 'NOTE', href: '/' } });
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(box.querySelector('h2')!.textContent).toBe('Well done!');
    });
    it('says what happens in three short lines, the colors in the first; what is not the usual is said in words', async () => {
      const lines = () => [...box.querySelectorAll('li')].map((l) => l.textContent!.replace(/^[0-9] /, ''));
      await show({ openSteps: true, look: true });
      expect(lines()).toEqual(['Your changes go on your site, and your new colors on every page', 'We check your site, then open it to everyone', 'We email you when it is open']);
      expect(box.textContent).not.toContain('THEN');
      expect(box.textContent).not.toContain('Your new colors show on');
      await show({ openSteps: true, asItIs: true });
      expect(lines()[0]).toBe('Your Home page goes on your site');
      await show({ look: true });
      expect(lines()).toEqual([]);
      expect(box.textContent).toContain('THEN');
      expect(box.textContent).toContain('Your new colors show on every page');
    });
    it('says that a new logo, or none any more, goes on every page too', async () => {
      const first = () => box.querySelector('li')!.textContent!.replace(/^[0-9] /, '');
      await show({ openSteps: true, logo: 'new' });
      expect(first()).toBe('Your changes go on your site, and your new logo on every page');
      await show({ openSteps: true, look: true, logo: 'new' });
      expect(first()).toBe('Your changes go on your site, and your new colors and your new logo on every page');
      await show({ logo: 'new' });
      expect(box.textContent).toContain('Your new logo shows on every page.');
      await show({ look: true, logo: 'new' });
      expect(box.textContent).toContain('Your new colors and your new logo show on every page.');
      await show({ logo: 'gone' });
      expect(box.textContent).toContain('Your business name instead of a logo shows on every page.');
    });
    it('says how long opening usually takes, once it was asked for', async () => {
      await show();
      await press('Yes, open my site');
      await show({ done: { note: 'NOTE', href: '/' } });
      expect(box.textContent).toContain('Your part is done. We usually open it within one business day. Until then, people can’t see your site.');
    });
    it('publishing without the colors after a failed try asks for nothing', async () => {
      const publishWithoutLook = vi.fn();
      await show({ look: true, publishWithoutLook });
      await press('Yes, open my site');
      await show({ look: true, publishWithoutLook, error: 'No connection.' });
      await press('Leave the colors as they were. Publish the rest.');
      expect(publishWithoutLook).toHaveBeenCalledTimes(1);
      await show({ done: { note: 'NOTE', href: '/' } });
      expect(fetch).not.toHaveBeenCalled();
    });
    it('stays open while it is asking, and never offers a second try when the first may have arrived', async () => {
      let drop: (e: Error) => void = () => {};
      vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((_, no) => { drop = no; })));
      await show();
      await press('Yes, open my site');
      await show({ done: { note: 'NOTE', href: '/' } });
      const named = (name: string) => [...box.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent) === name);
      expect(named('Close')).toBeUndefined();
      expect(named('Keep editing')!.disabled).toBe(true);
      await act(async () => drop(new Error('dropped')));
      expect(box.textContent).toContain('We could not check if it went through.');
      expect(named('Try again')).toBeUndefined();
      expect(box.querySelector('a[href="/admin/open"]')).not.toBeNull();
      expect(named('Keep editing')!.disabled).toBe(false);
    });
    it('asks for nothing when the page could not be published', async () => {
      await show();
      await press('Yes, open my site');
      await show({ error: 'No connection.' });
      expect(fetch).not.toHaveBeenCalled();
      expect(box.textContent).toContain('It didn’t go through.');
      // Trying again is the same wish.
      await press('Try again');
      await show({ done: { note: 'NOTE', href: '/' } });
      expect(fetch).toHaveBeenCalledTimes(1);
    });
    it('says which half worked when only the request got lost', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => Response.json({ success: false, error: 'No mail today.' }, { status: 503 })));
      await show();
      await press('Yes, open my site');
      await show({ done: { note: 'NOTE', href: '/' } });
      expect(box.querySelector('h2')!.textContent).toBe('Your changes are on your site');
      expect(box.textContent).toContain('But your site is not open yet. No mail today.'.replace('. No', '.No'));
      expect(fetch).toHaveBeenCalledTimes(1);
      await press('Try again');
      expect(fetch).toHaveBeenCalledTimes(2);
    });
    it('can publish and keep the site closed', async () => {
      await show();
      await press('Put it on my site, but don’t open it yet');
      await show({ done: { note: 'NOTE', href: '/' } });
      expect(fetch).not.toHaveBeenCalled();
      expect(box.querySelector('h2')!.textContent).toBe('Your changes are on your site');
    });
    it('offers it too when there is nothing new to publish', async () => {
      await show({ changed: false });
      expect(box.textContent).not.toContain('You have no new changes');
      await press('Open my site to everyone');
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(box.querySelector('h2')!.textContent).toBe('Well done!');
    });
  });
  it('a page that was never published goes out as it is, with nothing to change first', () => {
    const said = dialog({ done: null, notPublic: true, asItIs: true, openNote: 'AFTER' });
    expect(said).toContain('Publish this page?Your Home page goes on your site as it is now. AFTER');
    expect(said).toContain('Yes, publish');
    // Only where the owner still has to ask for it to be opened (components/builder/Editor.tsx).
    expect(readFileSync('components/builder/Editor.tsx', 'utf8')).toContain('const publishable = unpublished || (!published && !!props.notPublic);');
  });
  it('the editor offers to ask only once Home is on the site, and remembers that it was asked', () => {
    const editor = readFileSync('components/builder/Editor.tsx', 'utf8');
    expect(editor).toContain("openHref={props.notPublic && !openAsked && !props.openEarly && props.viewLink !== false ? '/admin/open' : undefined}");
    expect(editor).toContain('const openAsked = props.openAsked || askedNow;');
    expect(editor).toContain('onAsked={() => setAskedNow(true)}');
    expect(readFileSync('app/(admin)/admin/pages/[key]/page.tsx', 'utf8')).toContain("openEarly={openMode === 'early' && info.key !== 'home'}");
  });
});

describe('the first steps know what was done', () => {
  const section = (id: string, content: Section['content']): Section => ({ id, type: 'hero', content, layout: {} });
  const page = (...sections: Section[]): PageDoc => ({ version: 1, sections });
  const live = page(section('a', { title: 'Candles', image: '/api/images/a.jpg', imageAlt: 'Old', align: 'left' }));
  it('words, a photo, something new and a look, each only when it changed', () => {
    expect(stepsDid(live, live)).toEqual([]);
    // A new photo takes the old one's description with it. That is not changing the words (and it said "Done!" for them).
    const described = page(section('a', { ...live.sections[0].content, imageAlt: 'A lit candle by a window' }));
    expect(stepsDid(page(section('a', { ...live.sections[0].content, imageAlt: '' })), described)).toEqual([]);
    const focused = page(section('a', { ...live.sections[0].content, imageFocus: '50% 30%' }));
    expect(stepsDid(page(section('a', { ...live.sections[0].content, imageFocus: '10% 30%' })), focused)).toEqual([]);
    const gallery = (...items: string[]) => page(section('a', { items: items.map((x) => ({ image: `/api/images/${x}.jpg`, caption: `Our ${x} candle` })) }));
    expect(stepsDid(gallery('b', 'c'), gallery('a', 'b', 'c'))).toEqual([]);
    expect(stepsDid(page(section('a', { ...live.sections[0].content, title: '' })), live)).toEqual(['words']);
    expect(stepsDid(page(section('a', { ...live.sections[0].content, title: 'Honey candles' })), live)).toEqual(['words']);
    expect(stepsDid(page(section('a', { ...live.sections[0].content, title: 'candles' })), live)).toEqual(['words']);
    expect(stepsDid(page(section('a', { ...live.sections[0].content, image: '/api/images/b.jpg' })), live)).toEqual(['photos']);
    expect(stepsDid(page(section('a', { ...live.sections[0].content, align: 'center' })), live)).toEqual([]);
    expect(stepsDid({ ...page(live.sections[0], section('b', { title: 'New' })), look: { palette: 'x' } }, live)).toEqual(['look', 'add']);
  });
  it('publishing ends them: what was done is done, the rest waits as Later', () => {
    const at = '2026-12-22T10:00:00.000Z';
    const tour = applyTour(applyTour(EMPTY_TOUR, { action: 'done', step: 'look' }, at), { action: 'finish', did: ['words'] }, at);
    expect(tourView(tour).finished).toBe(true);
    expect(tour.marks).toEqual({ look: 'done', photos: 'skipped', words: 'done', add: 'skipped' });
    expect(isTourAction({ action: 'finish', did: ['words'] })).toBe(true);
    expect(isTourAction({ action: 'finish', did: ['publish'] })).toBe(false);
    expect(isTourAction({ action: 'finish' })).toBe(false);
  });
});

describe('the closed page', () => {
  it('speaks plainly, except in the shop whose words the database starts with', async () => {
    expect((await getShopStatus(d1(sqlite))).offlineMessage).toBe('Opening soon. Until then, you can send us a message.');
    setSiteKey('4u3d');
    expect((await getShopStatus(d1(sqlite))).offlineMessage).toContain('bespoke piece');
  });
});
