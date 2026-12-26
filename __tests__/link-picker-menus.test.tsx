// Admin → Menus (components/admin-ui/MenusForm.tsx): each header and footer link, and each header note's link, is
// chosen with the "Goes to" picker (components/builder/LinkField.tsx) in place of a raw box with a datalist. The
// stored value is the same string as before. Made-up pages only.
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { buildTarget, parseTarget } from '@/components/builder/link-target';
import type { SiteMenus } from '@/lib/site-menus';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh() {}, push() {} }), usePathname: () => '/' }));
const { default: MenusForm, LinkRows, MENU_LINK_KINDS } = await import('@/components/admin-ui/MenusForm');

const pages = [
  { href: '/', label: 'Home' },
  { href: '/custom', label: 'Requests' },
  { href: '/gift-guide', label: 'Gift guide' },
];

const menus = (header: SiteMenus['header'], items: SiteMenus['footer']['items'] = [], fields?: { label: string; value: string; href?: string }[]): SiteMenus => ({
  header,
  ...(fields ? { headerInfo: { logo: null, fields } } : {}),
  footer: { heading: 'Pages', items, tagline: '' },
});
// The two bulk lists mount on demand through Edit all links.
const render = (m: SiteMenus) => renderToStaticMarkup(<>
  <MenusForm menus={m} pages={pages} />
  <LinkRows legend="Header menu" links={m.header} max={12} pages={pages} buttons onChange={() => {}} />
  <LinkRows legend="Footer menu" links={m.footer.items} max={12} pages={pages} onChange={() => {}} />
</>);

describe('every stored menu link reads back as the same string through the picker', () => {
  const values = ['/', '/custom', '/custom#form', '/gift-guide', 'tel:555 0100', 'tel:+1 (555) 010-0100', 'mailto:hi@example.com', 'https://example.com/a?b=1', '/not-listed', '#form', '/#menu', ''];
  it.each(values)('keeps %j', (v) => {
    // A menu has no "section on this page": the picker gets no sections, as MenusForm passes it.
    expect(buildTarget(parseTarget(v, pages, []))).toBe(v);
  });

  it('never offers "a section on this page" in a menu', () => {
    expect(MENU_LINK_KINDS).toEqual(['page', 'phone', 'email', 'web']);
    const html = render(menus([{ label: 'Home', href: '/' }], [{ label: 'Gifts', href: '/gift-guide' }], [{ label: 'Name', value: 'Test Club', href: '/' }]));
    expect(html).not.toContain('A section on this page');
    expect(html.match(/<span>A page on this site<\/span>/g)).toHaveLength(3);
  });
});

describe('the menu rows', () => {
  it('each link has its words box and a picker named for its place; no raw box, no datalist', () => {
    const html = render(menus([{ label: 'Home', href: '/' }, { label: 'Ask', href: '/custom#form' }], [{ label: 'Gifts', href: '/gift-guide' }]));
    expect(html).not.toContain('<datalist');
    expect(html).not.toContain('placeholder="/page"');
    expect(html).not.toMatch(/ list="/);
    // Two header links and one footer link, each a fieldset with its own legend (screen readers can tell them apart).
    expect(html).toMatch(/<legend[^>]*>Link 1 goes to<\/legend>/);
    expect(html).toMatch(/<legend[^>]*>Link 2 goes to<\/legend>/);
    expect(html.match(/<legend[^>]*>Link 1 goes to<\/legend>/g)).toHaveLength(2);
    expect(html).toContain('>Link 1 words</label>');
    // Pages by name, with the stored path selected.
    expect(html).toMatch(/<option value="\/" selected="">Home<\/option>/);
    expect(html).toMatch(/<option value="\/gift-guide" selected="">Gift guide<\/option>/);
    expect(html).toContain('Goes to the Requests page, then to its “form” section.');
    // Every label points at a control that exists.
    for (const m of html.matchAll(/<label[^>]*for="([^"]+)"/g)) expect(html).toContain(`id="${m[1]}"`);
  });

  it('shows phone, email and web links in their own boxes, and keeps an unknown one as typed', () => {
    const html = render(menus([{ label: 'Call', href: 'tel:555 0100' }, { label: 'Write', href: 'mailto:hi@example.com' }, { label: 'Shop', href: 'https://shop.example.com' }], [{ label: 'Old', href: '/not-listed' }]));
    expect(html).toContain('type="tel"');
    expect(html).toContain('value="555 0100"');
    expect(html).toContain('value="hi@example.com"');
    expect(html).toContain('value="https://shop.example.com"');
    expect(html).toMatch(/<input[^>]*value="\/not-listed"/);
    expect(html).toContain('Goes to /not-listed.');
  });

  it('a new, empty link asks where it goes in menu words, not a button’s', () => {
    const html = render(menus([{ label: '', href: '' }]));
    expect(html).toContain('Not set yet. Choose where the link goes.');
    expect(html).toContain('>Choose a page…</option>');
  });

  it('keeps the row tools: move, remove, Button and shows-on', () => {
    const html = render(menus([{ label: 'Home', href: '/' }, { label: 'Gifts', href: '/gift-guide', button: true, show: 'home' }]));
    expect(html).toContain('aria-label="Move link 1 down"');
    expect(html).toContain('aria-label="Remove link 2"');
    expect(html).toContain('Drag to move link 2.');
    expect(html.match(/shows on<\/label>/g)).toHaveLength(2);
    expect(html).toMatch(/<input type="checkbox" checked=""\/><span>Button<\/span>/);
  });
});

describe('the header notes', () => {
  it('a note’s link is the same picker, optional, and says when there is none', () => {
    const html = render(menus([], [], [{ label: 'Name', value: 'Test Club', href: '/' }, { label: 'Date', value: '{today}' }]));
    expect(html).toMatch(/<legend[^>]*>Note 1 links to \(optional\)<\/legend>/);
    expect(html).toMatch(/<legend[^>]*>Note 2 links to \(optional\)<\/legend>/);
    expect(html).toContain('No link: the note is plain words.');
    expect(html).toContain('Goes to the Home page.');
    expect(html).not.toContain('placeholder="Links to (optional), e.g. /"');
  });
});

describe('saving reads the same state as before', () => {
  const src = readFileSync('components/admin-ui/MenusForm.tsx', 'utf8');
  it('PUTs the same menus shape to the same place', () => {
    expect(src.replace(/\s+/g, ' ')).toContain("const next: SiteMenus = { header, ...(info ? { headerInfo: info } : {}), footer: { heading, items: footer, tagline, ...(note ? { note } : {}), ...(layout === 'line' ? { layout } : {}) }, };");
    expect(src).toContain("fetch('/api/admin/site-menus', {\n      method: 'PUT',");
  });
  it('a picked page still names a link that has no words yet', () => {
    expect(src).toContain('set(i, { href, ...(page && !l.label ? { label: page.label } : {}) });');
  });
});

describe('layout and reach', () => {
  const css = readFileSync('components/admin-ui/MenusForm.module.css', 'utf8');
  it('gives the picker its own full line under the words and tools, in every layout', () => {
    expect(css).toMatch(/\.row > \.pick \{ grid-column: 2 \/ -1; grid-row: 2;/);
    expect(css).toMatch(/\.compact \.row > \.tools \{ grid-column: 2; grid-row: 3;/);
    expect(css).toMatch(/\.fieldRow \.fieldHref \{ grid-column: 1 \/ -1; grid-row: 2;/);
  });
});
