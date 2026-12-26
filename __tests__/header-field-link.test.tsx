// A header note can link somewhere (Admin → Menus → Header notes → Links to): e.g. "Name: Test Club" back to the home
// page, as a worksheet-style header does. Checked on save like a menu link; a note without one is plain words as before.
// Made-up sites only.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import './helpers/test-sites';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('next/navigation', () => ({ usePathname: () => '/' }));

const menus = await import('@/lib/site-menus');
const { default: Header } = await import('@/components/Header');
const { CartProvider } = await import('@/lib/cart');
const { default: SiteProvider } = await import('@/components/SiteProvider');
const { publicSite } = await import('@/lib/site');

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  menus.resetMenusCache();
});

const base = { header: [{ label: 'Home', href: '/' }, { label: 'Gifts', href: '/gift-guide' }], footer: { heading: 'Pages', items: [{ label: 'Gifts', href: '/gift-guide' }] } };
const withNotes = (fields: unknown[]) => ({ ...base, headerInfo: { logo: null, fields } });
const ok = (b: unknown) => {
  const v = menus.validateMenus(b);
  if (!v.ok) throw new Error(v.error);
  return v.value;
};
const bad = (b: unknown, why: RegExp) => expect(menus.validateMenus(b)).toMatchObject({ ok: false, error: expect.stringMatching(why) });
const wrap = (el: React.ReactNode) =>
  renderToStaticMarkup(
    <SiteProvider site={publicSite()}>
      <CartProvider>{el}</CartProvider>
    </SiteProvider>
  );

describe('checked on save', () => {
  it('keeps a page here or an https link, trimmed; no link stays no link', () => {
    expect(ok(withNotes([{ label: 'Name', value: 'Test Club', href: ' / ' }])).headerInfo?.fields).toEqual([{ label: 'Name', value: 'Test Club', href: '/' }]);
    expect(ok(withNotes([{ label: 'Name', value: 'Test Club', href: 'https://club.example/' }])).headerInfo?.fields[0].href).toBe('https://club.example/');
    for (const href of [undefined, '', '  ', 7]) expect(ok(withNotes([{ label: 'Name', value: 'Test Club', href }])).headerInfo?.fields[0], String(href)).toEqual({ label: 'Name', value: 'Test Club' });
  });

  it('refuses a link that isn’t safe, and a link with no words', () => {
    for (const href of ['javascript:alert(1)', 'data:text/html,x', '//evil.example/', 'http://plain.example/', 'vbscript:x'])
      bad(withNotes([{ label: 'Name', value: 'Test Club', href }]), /Header note 1: .* is not a link we can use/);
    bad(withNotes([{ label: 'Name', value: '', href: '/' }]), /Header note 1: give the link some words/);
  });

  it('a stored row with an unsafe link shows no notes, as any row the owner couldn’t have saved', async () => {
    sqlite.exec(`INSERT INTO site_menus (key, data) VALUES ('header', '{"items":[{"label":"Home","href":"/"}],"fields":[{"label":"Name","value":"X","href":"javascript:alert(1)"}]}')`);
    expect(await menus.getSiteMenus(d1(sqlite))).not.toHaveProperty('headerInfo');
  });
});

describe('stored, read back, and following the page', () => {
  it('comes back as saved', async () => {
    const db = d1(sqlite);
    const m = ok(withNotes([{ label: 'Name', value: 'Test Club', href: '/' }, { label: 'Date', value: '{today}' }]));
    await menus.saveSiteMenus(db, m);
    expect((await menus.getSiteMenus(db)).headerInfo).toEqual(m.headerInfo);
  });

  it('follows a page to its new address, and becomes plain words when the page is gone', async () => {
    const db = d1(sqlite);
    await menus.saveSiteMenus(db, ok(withNotes([{ label: 'See', value: 'Gift ideas', href: '/gift-guide#top' }, { label: 'Name', value: 'Test Club', href: '/' }])));
    await menus.relinkMenus(db, '/gift-guide', '/gifts');
    let m = await menus.getSiteMenus(db);
    expect(m.headerInfo?.fields).toEqual([{ label: 'See', value: 'Gift ideas', href: '/gifts#top' }, { label: 'Name', value: 'Test Club', href: '/' }]);
    expect(m.header[1].href).toBe('/gifts');
    await menus.relinkMenus(db, '/gifts', null);
    m = await menus.getSiteMenus(db);
    expect(m.headerInfo?.fields).toEqual([{ label: 'See', value: 'Gift ideas' }, { label: 'Name', value: 'Test Club', href: '/' }]);
    // Another page's move leaves the notes alone.
    await menus.relinkMenus(db, '/elsewhere', '/new');
    expect((await menus.getSiteMenus(db)).headerInfo?.fields[1]).toEqual({ label: 'Name', value: 'Test Club', href: '/' });
  });

  it('a note link alone (no menu link to the page) still follows it', async () => {
    const db = d1(sqlite);
    await menus.saveSiteMenus(db, ok({ header: [{ label: 'Home', href: '/' }], footer: { heading: 'Pages', items: [] }, headerInfo: { logo: null, fields: [{ label: 'See', value: 'Gift ideas', href: '/gift-guide' }] } }));
    await menus.relinkMenus(db, '/gift-guide', '/gifts');
    expect((await menus.getSiteMenus(db)).headerInfo?.fields[0].href).toBe('/gifts');
  });
});

describe('shown on the page', () => {
  it('the words are a link, with a hook for custom CSS; a note without one is exactly as before', () => {
    const html = wrap(<Header nav={[]} today={{ date: 'Dec 11, 2026', year: '2026' }} info={{ logo: null, fields: [{ label: 'Name', value: 'Test Club', href: '/' }, { label: 'Date', value: '{today}' }] }} />);
    const a = html.match(/<dd data-part="header-field-value">(<a [^>]*>)<span>Test Club<\/span><\/a><\/dd>/)![1];
    expect(a).toMatch(/ href="\/"/);
    expect(a).toMatch(/ data-part="header-field-link"/);
    expect(html).toContain('<dd data-part="header-field-value"><span>Dec 11, 2026</span></dd>');
    const plain = wrap(<Header nav={[]} today={{ date: 'Dec 11, 2026', year: '2026' }} info={{ logo: null, fields: [{ label: 'Name', value: 'Test Club' }] }} />);
    expect(plain).toContain('<dd data-part="header-field-value"><span>Test Club</span></dd>');
    expect(plain).not.toContain('header-field-link');
  });

  it('a link with {today} in its words links the date too', () => {
    const html = wrap(<Header nav={[]} today={{ date: 'Dec 11, 2026', year: '2026' }} info={{ logo: null, fields: [{ label: 'Due', value: 'by {today}', href: '/gift-guide' }] }} />);
    expect(html).toMatch(/<a [^>]*href="\/gift-guide"[^>]*><span>by <\/span><span>Dec 11, 2026<\/span><\/a>/);
  });

  it('Admin → Menus has a "links to" picker for each note, offering the site’s pages by name', () => {
    const src = readFileSync('components/admin-ui/MenusForm.tsx', 'utf8');
    // The "Goes to" picker (components/builder/LinkField.tsx) in place of the raw box and its datalist.
    expect(src).toMatch(/<LinkField\s+label=\{`Note \$\{i \+ 1\} links to \(optional\)`\}\s+value=\{f\.href \?\? ''\}\s+pages=\{pages\}/);
    expect(src).not.toContain('<datalist');
    // No link leaves the href out, as before.
    expect(src).toContain('(href ? { ...x, href } : { label: x.label, value: x.value })');
  });
});
