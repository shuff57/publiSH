// Header and footer slots (Admin → Menus, lib/site-menus.ts): an uploaded header logo, short notes beside it with a
// live date, a header link shown as a button, a footer note, and a one-line footer. All checked on save and on read.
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
const { default: Footer } = await import('@/components/Footer');
const { CartProvider } = await import('@/lib/cart');
const { default: SiteProvider } = await import('@/components/SiteProvider');
const { publicSite } = await import('@/lib/site');

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  menus.resetMenusCache();
});

const base = { header: [{ label: 'Home', href: '/' }, { label: 'Contact', href: '/custom', button: true }], footer: { heading: 'Pages', items: [{ label: 'About', href: '/maker' }] } };
const ok = (b: unknown) => {
  const v = menus.validateMenus(b);
  if (!v.ok) throw new Error(v.error);
  return v.value;
};
const bad = (b: unknown, why: RegExp) => expect(menus.validateMenus(b)).toMatchObject({ ok: false, error: expect.stringMatching(why) });

describe('checked on save', () => {
  it('keeps a button link, and only a real true', () => {
    expect(ok(base).header[1]).toEqual({ label: 'Contact', href: '/custom', button: true });
    expect(ok({ ...base, header: [{ label: 'Contact', href: '/custom', button: 'yes' }] }).header[0]).toEqual({ label: 'Contact', href: '/custom' });
  });

  it('header notes: at most three, short, empty ones dropped', () => {
    const v = ok({ ...base, headerInfo: { logo: null, fields: [{ label: 'Name', value: 'Test Club' }, { label: '', value: '' }, { label: 'Date', value: '{today}' }] } });
    expect(v.headerInfo).toEqual({ logo: null, fields: [{ label: 'Name', value: 'Test Club' }, { label: 'Date', value: '{today}' }] });
    bad({ ...base, headerInfo: { fields: Array(4).fill({ label: 'A', value: 'B' }) } }, /at most 3 notes/);
    bad({ ...base, headerInfo: { fields: [{ label: 'x'.repeat(21), value: 'B' }] } }, /label can be at most 20/);
    bad({ ...base, headerInfo: { fields: [{ label: 'A', value: 'x'.repeat(41) }] } }, /words can be at most 40/);
    bad({ ...base, headerInfo: { fields: 'Name' } }, /notes are missing/);
    // Nothing to show: no headerInfo at all.
    expect(ok({ ...base, headerInfo: { logo: null, fields: [{ label: ' ', value: '' }] } })).not.toHaveProperty('headerInfo');
  });

  it('the logo is a picture uploaded to this site, at a height from 16 to 96 px', () => {
    expect(ok({ ...base, headerInfo: { logo: { src: '/api/images/products/header-logo/1-mark.png', height: 30 }, fields: [] } }).headerInfo?.logo).toEqual({ src: '/api/images/products/header-logo/1-mark.png', height: 30 });
    for (const src of ['https://evil.example/x.png', '//evil.example/x.png', 'javascript:alert(1)', '/api/images/../admin', '/admin/x.png', 'data:image/png;base64,AAAA', '/api/images/x.png" onerror="alert(1)'])
      bad({ ...base, headerInfo: { logo: { src, height: 30 }, fields: [] } }, /uploaded to this site/);
    for (const height of [15, 97, 30.5, '30']) bad({ ...base, headerInfo: { logo: { src: '/api/images/a.png', height }, fields: [] } }, /16 to 96 pixels/);
  });

  it('the footer note is short; the layout is columns or line', () => {
    expect(ok({ ...base, footer: { ...base.footer, note: '  show your   work. ', layout: 'line' } }).footer).toMatchObject({ note: 'show your work.', layout: 'line' });
    expect(ok({ ...base, footer: { ...base.footer, layout: 'columns' } }).footer).not.toHaveProperty('layout');
    bad({ ...base, footer: { ...base.footer, note: 'x'.repeat(81) } }, /note can be at most 80/);
    bad({ ...base, footer: { ...base.footer, layout: 'grid' } }, /how the footer is laid out/);
  });
});

describe('stored and read back', () => {
  const full = () =>
    ok({
      ...base,
      headerInfo: { logo: { src: '/api/images/a.png', height: 30 }, fields: [{ label: 'Date', value: '{today}' }] },
      footer: { ...base.footer, note: 'show your work.', layout: 'line' },
    });

  it('everything comes back as saved', async () => {
    const db = d1(sqlite);
    await menus.saveSiteMenus(db, full());
    expect(await menus.getSiteMenus(db)).toEqual(full());
  });

  it('moving a header link keeps the logo, the notes and the button', async () => {
    const db = d1(sqlite);
    await menus.saveSiteMenus(db, full());
    expect(await menus.moveHeaderLink(db, 1, 0, (await menus.getEditableMenus(db)).revision)).toBeNull();
    const m = await menus.getSiteMenus(db);
    expect(m.header[0]).toEqual({ label: 'Contact', href: '/custom', button: true });
    expect(m.headerInfo).toEqual(full().headerInfo);
  });

  it('a row that isn’t one the owner could have saved shows no logo or notes, and the usual footer', async () => {
    sqlite.exec(`INSERT INTO site_menus (key, data) VALUES ('header', '{"items":[{"label":"Home","href":"/"}],"logo":{"src":"https://evil.example/x.png","height":30},"fields":[{"label":"A","value":"B"}]}')`);
    sqlite.exec(`INSERT INTO site_menus (key, data) VALUES ('footer', '{"heading":"Pages","items":[],"tagline":"","note":"${'x'.repeat(200)}","layout":"grid"}')`);
    const m = await menus.getSiteMenus(d1(sqlite));
    expect(m).not.toHaveProperty('headerInfo');
    expect(m.footer.note).toHaveLength(80);
    expect(m.footer).not.toHaveProperty('layout');
  });
});

describe('shown on the page', () => {
  const wrap = (el: React.ReactNode) =>
    renderToStaticMarkup(
      <SiteProvider site={publicSite()}>
        <CartProvider>{el}</CartProvider>
      </SiteProvider>
    );

  it('the header: the uploaded logo at its height, the notes with today’s date, the button link', () => {
    const html = wrap(<Header nav={ok(base).header} today={{ date: 'Dec 11, 2026', year: '2026' }} info={{ logo: { src: '/api/images/a.png', height: 30 }, fields: [{ label: 'Name', value: 'Test Club' }, { label: 'Date', value: 'due {today}' }] }} />);
    expect(html).toMatch(/<img src="\/api\/images\/a\.png" alt="" height="30" style="height:30px;width:auto"/);
    expect(html).toContain('<dt data-part="header-field-label">Name:</dt>');
    // The page starts with exactly the server's date (so the browser's first render matches it).
    expect(html).toContain('<dd data-part="header-field-value"><span>due </span><span>Dec 11, 2026</span></dd>');
    const contact = html.match(/<a [^>]*href="\/custom"[^>]*>/)![0];
    expect(contact).toMatch(/data-button=""/);
    expect(contact).toMatch(/class="[^"]*\bbtn\b/);
    const home = html.match(/<a [^>]*data-nav-item="0"[^>]*>/)![0];
    expect(home).not.toMatch(/data-button|\bbtn\b/);
  });

  it('with no notes the header is as before header slots: the logo link sits straight in the bar, no wrapper', () => {
    for (const info of [undefined, { logo: null, fields: [] }, { logo: { src: '/api/images/a.png', height: 30 }, fields: [] }]) {
      const html = wrap(<Header nav={ok(base).header} info={info} />);
      expect(html, JSON.stringify(info)).toMatch(/data-part="header-bar"><a [^>]*data-part="header-brand"/);
      expect(html).not.toMatch(/brandArea/);
    }
    // With notes, the logo and the notes share the brand's cell.
    const withNotes = wrap(<Header nav={[]} info={{ logo: null, fields: [{ label: 'Name', value: 'X' }] }} />);
    expect(withNotes).toMatch(/data-part="header-bar"><div class="[^"]*brandArea[^"]*"><a [^>]*data-part="header-brand"/);
  });

  it('words in the notes are text, never markup', () => {
    const html = wrap(<Header nav={[]} info={{ logo: null, fields: [{ label: '<b>x</b>', value: '<img src=x onerror=alert(1)>' }] }} />);
    expect(html).not.toMatch(/<img src=x|<b>x/);
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });

  it('the footer: the note in the columns, or everything in one line with the policies always there', () => {
    const cols = renderToStaticMarkup(<Footer studio={{ heading: 'Pages', items: [], tagline: 'A line', note: 'show your work.' }} />);
    expect(cols).toContain('<p class="');
    expect(cols).toMatch(/data-part="footer-note">show your work\.<\/p>/);
    const line = renderToStaticMarkup(<Footer studio={{ heading: 'Pages', items: [{ label: 'About', href: '/maker' }, { label: 'Privacy', href: '/privacy' }], tagline: '', note: 'show your work.', layout: 'line' }} />);
    expect(line).toContain('data-layout="line"');
    expect(line).toMatch(new RegExp(`data-part="footer-copyright">[^<]+ · ${new Date().getFullYear()}</p>`));
    expect(line).toContain('data-part="footer-note">show your work.</p>');
    for (const href of ['/maker', '/privacy', '/terms']) expect(line).toContain(`href="${href}"`);
    // Each link once, even when the owner also listed a policy.
    expect(line.match(/href="\/privacy"/g)).toHaveLength(1);
    expect(line).toContain('data-part="footer-credit"');
  });

  it('the date reads like "Dec 11, 2026" in the site’s time zone', async () => {
    const { formatToday } = await import('@/lib/today');
    const late = new Date('2026-12-12T06:30:00Z');
    expect(formatToday(late, false, 'America/Los_Angeles')).toBe('Dec 11, 2026');
    expect(formatToday(late, false, 'UTC')).toBe('Dec 12, 2026');
    expect(formatToday(late, true, 'UTC')).toBe('2026');
  });

  it('{today} and {year} are the only placeholders', () => {
    expect(menus.fieldParts('Due {today}, {year} {tomorrow}')).toEqual([{ text: 'Due ' }, { date: 'today' }, { text: ', ' }, { date: 'year' }, { text: ' {tomorrow}' }]);
  });
});

describe('the root layout runs on the server', () => {
  it('calls no function from a client file (Next refuses it: the page answers 500)', () => {
    const src = readFileSync('app/layout.tsx', 'utf8');
    for (const m of src.matchAll(/^import \{([^}]+)\} from '@\/(components\/[^']+)';$/gm)) {
      const file = ['tsx', 'ts'].map((e) => `${m[2]}.${e}`).find((f) => { try { readFileSync(f); return true; } catch { return false; } });
      if (file && /^['"]use client['"]/.test(readFileSync(file, 'utf8').trimStart())) {
        // Named imports from a client file are components or types only, never something the layout calls.
        const names = m[1].split(',').map((n) => n.trim().replace(/^type /, ''));
        for (const n of names) expect(src, `${n} from ${file}`).not.toMatch(new RegExp(`\\b${n}\\(`));
      }
    }
  });
});
