// The drop-shop storefront (SiteConfig.storefront 'drop'): its own header, footer, announcement and tab bar, off for
// every site that doesn't ask. Made-up shops only.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';

let sqlite: DatabaseSync;
let noDb = false;
let pathname = '/';
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => {
  if (noDb) throw new Error('no database here');
  return d1(sqlite);
} }));
vi.mock('next/navigation', () => ({ usePathname: () => pathname }));
vi.mock('next-auth/react', () => ({ useSession: () => ({ data: null, status: 'unauthenticated' }) }));

const { isDropStore } = await import('@/lib/storefront');
const { SITES } = await import('@/lib/sites');
const { getAnnouncement, saveAnnouncement, tickerGroup, validateAnnouncement, MAX_ANNOUNCEMENT } = await import('@/lib/announcement');
const { PALETTES, themeCss } = await import('@/lib/site-theme');
const { default: Header } = await import('@/components/storefront/drop/Header');
const { default: AnnouncementBar } = await import('@/components/storefront/drop/AnnouncementBar');
const { default: TabBar } = await import('@/components/storefront/drop/TabBar');
const { currentMode, flipMode } = await import('@/lib/theme-mode');
const { paletteDescription } = await import('@/components/admin-ui/SiteStyleControls');
const { default: Footer } = await import('@/components/storefront/drop/Footer');
const { CartProvider } = await import('@/lib/cart');
const { default: SiteProvider } = await import('@/components/SiteProvider');
const { publicSite } = await import('@/lib/site');

beforeEach(() => {
  noDb = false;
  pathname = '/';
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
});

const nav = [{ label: 'Pieces', href: '/products' }, { label: 'Story', href: '/about' }];
const footer = { heading: 'Company', items: [{ label: 'Story', href: '/about' }], tagline: 'One of a kind.' };
const wrap = (el: React.ReactNode) =>
  renderToStaticMarkup(
    <SiteProvider site={publicSite()}>
      <CartProvider>{el}</CartProvider>
    </SiteProvider>
  );

describe('who gets it', () => {
  it('only a site that asks: 4U3D and publiSH keep the usual storefront', () => {
    expect(isDropStore({ storefront: 'drop' })).toBe(true);
    for (const s of [{}, { storefront: undefined }, { storefront: 'other' }]) expect(isDropStore(s)).toBe(false);
    expect(isDropStore(SITES['4u3d'])).toBe(false);
    expect(isDropStore(SITES.showcase)).toBe(false);
  });
});

describe('its own look and its own ways around', () => {
  it('keeps the sizes and words it was built with, like a site with its own CSS', () => {
    expect(readFileSync('app/layout.tsx', 'utf8')).toContain("data-own-css={customCss || drop ? '' : undefined}");
  });
  it('the owner\u2019s way back lies over the tabs on a phone', () => {
    const z = (css: string, at: RegExp) => Number(css.match(at)![1]);
    const bar = z(readFileSync('components/OwnerLook.module.css', 'utf8'), /data-storefront='drop'\]\) \.bar \{ z-index: (\d+)/);
    expect(bar).toBeGreaterThan(z(readFileSync('components/storefront/drop/MobileTabBar.module.css', 'utf8'), /z-index: (\d+)/));
  });
  it('"Shop" lands on the products of its page', async () => {
    const { DropProducts } = await import('@/components/storefront/drop/sections');
    const products = (shopHere: boolean) => wrap(<DropProducts sec={{ id: 'p', type: 'products', content: {} } as never} shop={{ view: null, sample: false } as never} level={2} editing={false} shopHere={shopHere} />);
    expect(products(true)).toContain('id="menu"');
    expect(products(false)).not.toContain('id="menu"');
  });
});

describe('header and footer', () => {
  it('the header shows the menu, Instagram and the switch when the site has them', () => {
    const html = wrap(<Header name="Thread Club" logo={null} nav={nav} instagram="https://www.instagram.com/threadclub" themeToggle />);
    expect(html).toContain('href="/products"');
    expect(html).toContain('>Story<');
    expect(html).toContain('href="https://www.instagram.com/threadclub"');
    expect(html).toContain('Switch to dark mode');
    expect(html).toContain('Open search');
    expect(html).toContain('Thread Club');
  });

  it('without an account to show or a night mode, neither is there', () => {
    const html = wrap(<Header name="Thread Club" logo={null} nav={nav} instagram={null} themeToggle={false} />);
    expect(html).not.toContain('instagram.com');
    expect(html).not.toContain('Switch to');
  });

  it('the footer always has the legal pages, and Copyright only once that page is published', () => {
    const without = wrap(<Footer name="Thread Club" menus={footer} social={[]} copyright={false} />);
    for (const href of ['/products', '/cart', '/account', '/shipping', '/returns', '/privacy', '/terms', '/accessibility']) expect(without).toContain(`href="${href}"`);
    expect(without).not.toContain('href="/copyright"');
    expect(wrap(<Footer name="Thread Club" menus={footer} social={[]} copyright />)).toContain('href="/copyright"');
  });

  it('shows a link only on the pages it is for, and keeps each one\u2019s place in the menu for dragging', () => {
    const some = [{ label: 'New here', href: '/start', show: 'home' as const }, { label: 'Pieces', href: '/products', show: 'others' as const }, { label: 'Story', href: '/about' }];
    const header = () => wrap(<Header name="Thread Club" logo={null} nav={some} instagram={null} themeToggle={false} />);
    expect(header()).toContain('data-nav="header"');
    expect(header()).toMatch(/href="\/start"[^>]*data-nav-item="0"|data-nav-item="0"[^>]*href="\/start"/);
    expect(header()).not.toContain('>Pieces<');
    pathname = '/products/red-hoodie';
    expect(header()).not.toContain('>New here<');
    const link = header().match(/<a [^>]*>Pieces</)![0];
    expect(link).toContain('data-nav-item="1"');
    expect(link).toContain('aria-current="page"');
    expect(header().match(/<a [^>]*>Story</)![0]).not.toContain('aria-current');
  });

  it('shows the owner\u2019s uploaded logo instead of the site\u2019s own', () => {
    const html = wrap(<Header name="Thread Club" logo={{ src: '/brand/a.png', width: 10, height: 10, recolor: false }} ownLogo={{ src: '/api/images/own.png', height: 40 }} nav={nav} instagram={null} themeToggle={false} />);
    expect(html).toContain('src="/api/images/own.png"');
    expect(html).not.toContain('a.png');
  });

  it('the cart says how many items are in it, and the tab bar marks this page', () => {
    pathname = '/products';
    expect(wrap(<Header name="Thread Club" logo={null} nav={nav} instagram={null} themeToggle={false} />)).toContain('aria-label="Cart, 0 items"');
    const tabs = wrap(<TabBar />);
    expect(tabs).toContain('aria-label="Cart, 0 items"');
    expect(tabs.match(/aria-current="page"/g)).toHaveLength(1);
    expect(tabs).toMatch(/<a [^>]*href="\/products"[^>]*aria-current="page"|<a [^>]*aria-current="page"[^>]*href="\/products"/);
  });

  it('the footer has gift cards when they are sold, the note, and every account', () => {
    const social = [{ network: 'instagram' as const, label: 'Instagram', url: 'https://www.instagram.com/threadclub' }, { network: 'tiktok' as const, label: 'TikTok', url: 'https://www.tiktok.com/@threadclub' }];
    const html = wrap(<Footer name="Thread Club" menus={{ ...footer, note: 'Made in small runs.' }} social={social} giftCards copyright={false} />);
    for (const t of ['href="/gift-cards"', 'Made in small runs.', social[0].url, social[1].url]) expect(html).toContain(t);
    expect(wrap(<Footer name="Thread Club" menus={footer} social={[]} copyright={false} />)).not.toContain('/gift-cards');
  });
});

describe('announcement', () => {
  it('a new database shows none, until the owner writes one', async () => {
    const db = d1(sqlite);
    expect(await getAnnouncement(db)).toBeNull();
    expect(await AnnouncementBar()).toBeNull();
    await saveAnnouncement(db, { text: 'New drop Friday', visible: true, bgColor: '#ff0000', textColor: '#ffffff' });
    expect(wrap(await AnnouncementBar())).toContain('New drop Friday');
  });

  it('the starter words count as written once they are saved again', async () => {
    const row = sqlite.prepare('SELECT text FROM banner').all()[0] as { text: string } | undefined;
    if (!row) return; // The public copy has no starter row.
    const v = validateAnnouncement({ text: row.text, visible: true, bgColor: '#000000', textColor: '#ffffff' });
    if (!v.ok) throw new Error(v.error);
    await saveAnnouncement(d1(sqlite), v.value);
    expect(await getAnnouncement(d1(sqlite))).toMatchObject({ visible: true });
  });

  it('without a database there is no bar, rather than no page', async () => {
    noDb = true;
    expect(await AnnouncementBar()).toBeNull();
  });

  it('long words ending in a separator scroll as four plain copies, with a button to pause them', async () => {
    const text = `${'NEW PIECES | '.repeat(3)}|`;
    expect(text).toHaveLength(40);
    await saveAnnouncement(d1(sqlite), { text, visible: true, bgColor: '#000000', textColor: '#ffffff' });
    const html = wrap(await AnnouncementBar());
    expect(html).toContain(`aria-hidden="true">${`<span>${text}</span>`.repeat(4)}</div>`);
    expect(html).toContain('Pause announcement');
  });

  it('adds a gap only where the words do not end in a separator, and repeats short ones to fill the bar', () => {
    const long = 'A long line about the new drop this Friday at noon';
    expect(tickerGroup(long)).toBe(long + '\u00A0'.repeat(4));
    expect(tickerGroup(`${long} \u2022  `)).toBe(`${long} \u2022  `);
    expect(tickerGroup('Sale |')).toMatch(/^(Sale \|)+$/);
    expect(tickerGroup('Sale')).toMatch(/^(Sale\u00A0{4})+$/);
    expect(tickerGroup('Sale').replaceAll('\u00A0', '').length).toBeGreaterThanOrEqual(100);
  });

  it('keeps the words and colours, one row, and shows nothing until written', async () => {
    const db = d1(sqlite);
    sqlite.exec('DELETE FROM banner');
    expect(await getAnnouncement(db)).toBeNull();
    const v = validateAnnouncement({ text: '  New   drop Friday ', visible: true, bgColor: '#ff0000', textColor: '#ffffff' });
    if (!v.ok) throw new Error(v.error);
    await saveAnnouncement(db, v.value);
    await saveAnnouncement(db, { ...v.value, text: 'Sold out, more soon', visible: false });
    expect(await getAnnouncement(db)).toMatchObject({ text: 'Sold out, more soon', visible: false, bgColor: '#ff0000' });
    expect(sqlite.prepare('SELECT id FROM banner').all()).toEqual([{ id: 1 }]);
  });

  it('refuses an empty bar switched on, a long one and a colour that is not a colour', () => {
    const base = { text: 'x', visible: true, bgColor: '#000000', textColor: '#ffffff' };
    expect(validateAnnouncement({ ...base, text: '' })).toMatchObject({ ok: false });
    expect(validateAnnouncement({ ...base, text: 'y'.repeat(MAX_ANNOUNCEMENT + 1) })).toMatchObject({ ok: false });
    expect(validateAnnouncement({ ...base, bgColor: 'red;}body{' })).toMatchObject({ ok: false });
    expect(validateAnnouncement({ ...base, visible: false, text: '' })).toMatchObject({ ok: true });
  });
});

describe('a palette whose dark is by the switch only', () => {
  const theme = { palette: 'gallery', accent: null, fonts: 'classic', buttons: 'square' } as const;

  it('never follows the device, with the switch or without it', () => {
    expect(PALETTES.find((p) => p.id === 'gallery')?.manualDark).toBe(true);
    const on = themeCss({ ...theme, toggle: true });
    expect(on).not.toContain('prefers-color-scheme');
    expect(on).toContain(':root[data-theme="dark"]');
    const off = themeCss({ ...theme });
    expect(off).not.toContain('prefers-color-scheme');
    expect(off).not.toContain('data-theme');
  });

  it('leaves a palette that follows the device as it was', () => {
    expect(themeCss({ palette: 'lhd', accent: null, fonts: 'classic', buttons: 'square', toggle: true })).toContain('prefers-color-scheme: dark');
  });

  it('the switch reads it as light on a dark device, so the first press shows dark; other palettes still follow the device', () => {
    const saved: string[] = [];
    const win = { matchMedia: () => ({ matches: true }), localStorage: { setItem: (_: string, m: string) => saved.push(m) } } as unknown as Window;
    const page = (dataset: Record<string, string>) => ({ documentElement: { dataset } }) as unknown as Document;
    const manual = page({ themeDevice: 'ignore' });
    expect(currentMode(manual, win)).toBe('light');
    expect(flipMode(manual, win)).toBe('dark');
    expect(currentMode(manual, win)).toBe('dark');
    expect(flipMode(manual, win)).toBe('light');
    expect(saved).toEqual(['dark', 'light']);
    expect(currentMode(page({}), win)).toBe('dark');
    expect(flipMode(page({}), win)).toBe('light');
  });

  it('is not described as following the device', () => {
    const of = (id: string) => paletteDescription(PALETTES.find((p) => p.id === id)!);
    expect(of('gallery')).not.toContain('device');
    expect(of('lhd')).toBe('Follows the device');
  });
});
