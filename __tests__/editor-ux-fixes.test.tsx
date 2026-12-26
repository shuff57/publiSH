// UX fixes to the page editor and the admin pages around it (2026-12-18 review): source-level and
// renderToStaticMarkup checks, because jsdom cannot start in this repo.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

// Check site's "Check again" asks the router for fresh findings; there is no app router outside Next.js.
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {} }) }));
import NoSuchPage, { readableKey } from '@/app/(admin)/admin/pages/[key]/NoSuchPage';
import SiteCheckReport from '@/components/admin-ui/SiteCheckReport';
import { checkedPagesLine, fixCountLine, reviewCountLine } from '@/components/admin-ui/site-check-summary';
import { usedLine } from '@/components/admin-ui/photo-use';
import { COMMON_SECTIONS, MORE_SECTIONS, isMoreSection, splitTiles } from '@/components/builder/add-order';
import { fixButtonLabel, fixesLeftNote, liveAddress, liveUrl, publishedMessage } from '@/components/builder/publish-message';
import { PAGE_GROUPS, PAGE_INFO, PAGE_KEYS } from '@/components/site-sections/defaults';
import { SECTION_DEFS } from '@/components/site-sections/defs';
import { builtInStatus, ownStatus, pageMeta, showablePath } from '@/components/site-sections/page-status';
import { findSiteIssues } from '@/lib/site-check';
import { newSection } from '@/lib/builder/ops';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
const editor = read('components/builder/Editor.tsx');
const review = read('components/builder/SimpleEditor.tsx');
const editorCss = read('components/builder/Editor.module.css');

describe('1. A wrong page address stays in the admin', () => {
  it('shows what is missing with a Back to Pages button, not the public 404', () => {
    const html = renderToStaticMarkup(createElement(NoSuchPage, { pageKey: 'does-not-exist' }));
    expect(html).toContain('There is no page called');
    expect(html).toContain('does-not-exist');
    expect(html).toMatch(/<a [^>]*href="\/admin\/pages"[^>]*>Back to Pages<\/a>/);
    expect(html).toMatch(/class="[^"]*primary/);
  });

  it('escapes the name and reads an encoded one', () => {
    expect(renderToStaticMarkup(createElement(NoSuchPage, { pageKey: '<b>x</b>' }))).not.toContain('<b>x</b>');
    expect(readableKey('my%20page')).toBe('my page');
    expect(readableKey('%E0%A4%A')).toBe('%E0%A4%A');
  });

  it('is what the editor route returns when the page is missing (no notFound())', () => {
    const route = read('app/(admin)/admin/pages/[key]/page.tsx');
    expect(route).toContain('<NoSuchPage');
    expect(route).not.toMatch(/\bnotFound\(\)/);
  });
});

describe('2. Before you publish: Fix first is the filled button', () => {
  it('Fix first is primary and Publish anyway is the quiet one, each keeping its action', () => {
    expect(review).toContain('className={ui.primary} onClick={() => {');
    expect(review).toContain('p.openChecks();');
    expect(review).toContain('}}>Fix first</button>');
    expect(review).toContain('className={warning ? ui.secondary : ui.primary}');
    expect(review).toContain('else p.publish();');
    expect(review).toContain(" + ' anyway'");
  });
});

describe('3. After publishing', () => {
  it('builds the address from the site address and the page path', () => {
    expect(liveUrl('https://example.test', '/maker')).toBe('https://example.test/maker');
    expect(liveAddress(liveUrl('https://example.test', '/maker'))).toBe('example.test/maker');
    expect(liveAddress(liveUrl('https://example.test', '/'))).toBe('example.test');
    expect(liveUrl(undefined, '/maker')).toBeNull();
    expect(liveAddress(null)).toBe('');
  });

  it('says which page is live, where, and keeps the visitors-see-it note; what is left is a button', () => {
    const text = publishedMessage({ page: 'Our story', address: 'example.test/maker', note: 'Visitors see it within a minute.' });
    expect(text).toBe('Published. Our story is live at example.test/maker. Visitors see it within a minute.');
    expect(publishedMessage({ address: '', note: 'Visitors see it now.' })).toBe('Published. Your page is live. Visitors see it now.');
    expect(fixButtonLabel(2)).toBe('Fix 2 things');
    expect(fixButtonLabel(1)).toBe('Fix 1 thing');
    expect(fixButtonLabel(0)).toBe('');
    expect(fixesLeftNote(1)).toBe('1 thing still to fix.');
    expect(fixesLeftNote(0)).toBe('');
  });

  it('shows View live page and Fix N things on the receipt, from the Publish code', () => {
    expect(review).toContain('>View live page</a>');
    expect(review).toContain('onClick={p.openChecks}>{p.fixLabel}</button>');
    expect(editor).toContain("openChecks={() => show('checks')}");
    expect(editor).toContain('fixLabel={fixButtonLabel(fixes.length)}');
    expect(editor).toContain('siteOrigin');
    expect(read('components/site-sections/PageEditor.tsx')).toContain('siteOrigin={info.liveOrigin ?? info.origin}');
    expect(read('app/(admin)/admin/pages/[key]/page.tsx')).toContain('liveOrigin: siteDomainUrl() ?? siteOrigin()');
  });
});

describe('4. The section picker puts common sections first', () => {
  const tiles = Object.values(SECTION_DEFS)
    .filter((d) => d.group === 'content' && !d.required)
    .flatMap((d) => [{ key: d.type }, ...(d.starters ?? []).map((s) => ({ key: `${d.type}:${s.id}` }))]);

  it('Text, Photo and text and Columns come before every board; the boards are under More sections', () => {
    const { common, more } = splitTiles(tiles);
    const keys = common.map((t) => t.key);
    expect(keys.indexOf('text')).toBeLessThan(keys.indexOf('imageText'));
    expect(keys.indexOf('imageText')).toBeLessThan(keys.indexOf('features'));
    expect(keys.slice(0, 4)).toEqual(['text', 'imageText', 'photo', 'gallery'].filter((k) => keys.includes(k)).slice(0, 4));
    expect(keys.some((k) => k.startsWith('movableBoard'))).toBe(false);
    const moreKeys = more.map((t) => t.key);
    for (const k of ['movableBoard', 'movableBoard:classroom', 'movableBoard:chalkboard', 'movableBoard:corkboard']) expect(moreKeys).toContain(k);
  });

  it('removes nothing: every tile is in one list or the other', () => {
    const { common, more } = splitTiles(tiles);
    expect(common.length + more.length).toBe(tiles.length);
    expect(new Set([...common, ...more].map((t) => t.key))).toEqual(new Set(tiles.map((t) => t.key)));
  });

  it('knows every content section type (a new one has to be placed on purpose)', () => {
    const types = Object.values(SECTION_DEFS).filter((d) => d.group === 'content' && !d.required).map((d) => d.type);
    for (const t of types) expect(COMMON_SECTIONS.includes(t) || MORE_SECTIONS.includes(t), `${t} is not placed`).toBe(true);
    expect(isMoreSection('movableBoard:classroom')).toBe(true);
    expect(isMoreSection('features:people')).toBe(false);
  });

  it('opens all section categories and keeps descriptions', () => {
    expect(editor).toContain('onClick={() => setBrowse(true)}>More sections</button>');
    expect(editor).toContain('groups.map(g =>');
    expect(editor).toContain('const popular = splitTiles(');
    expect(editor).toContain('t.full ? \'Already on this page.\' : t.description');
  });
});

describe('5. The Add hint on a touch screen', () => {
  it('has a Tap hint, swapped in by CSS on touch and phone widths', () => {
    expect(editor).toContain('Tap one to add it.');
    expect(editor).toContain('Click one to add it, or drag it onto the page where you want it.');
    expect(editorCss).toMatch(/@media \(pointer: coarse\), \(max-width: 767px\) \{\s*\.hintPointer \{ display: none; \}\s*\.hintTouch \{ display: inline; \}/);
    expect(editorCss).toMatch(/\.hintTouch \{ display: none; \}/);
  });
});

describe('6. Delete is the last thing in the section panel', () => {
  it('is not in the toolbar under Close, but after the panel\'s last fold, still asking first', () => {
    const tools = editor.slice(editor.indexOf('<div className={styles.secTools}>'), editor.lastIndexOf('{sharedParts}'));
    expect(tools).toContain('styles.toolName');
    expect(tools).not.toContain('Delete');
    const panelEnd = editor.lastIndexOf('{moreFields}');
    const del = editor.indexOf('<div className={styles.deleteRow}>');
    expect(del).toBeGreaterThan(panelEnd);
    expect(del).toBeLessThan(editor.lastIndexOf('{dialogs}'));
    expect(editor.slice(del - 80, del)).toContain('{!locked && (');
    expect(editor.slice(del, del + 800)).toContain('onClick={deleteSelected}');
    const ask = editor.slice(editor.indexOf('const deleteSelected = '), editor.indexOf('const deleteSelected = ') + 300);
    expect(ask).toContain('window.confirm(`Delete “${names[sel.id]}”? You can Undo.`)');
    expect(ask).toContain('commit(removeSection(doc, sel.id))');
    expect(editorCss).toMatch(/\.deleteRow \{[^}]*border-top/);
    expect(editorCss).toMatch(/\n\.danger \{ color: var\(--form-error-text/);
  });

  it('and the page editor deletes at once, with a message that offers Undo', () => {
    const own = editor.slice(editor.indexOf('<div className={panelCss.tools}'), editor.indexOf('{arranging && ('));
    expect(own.lastIndexOf('<button')).toBe(own.indexOf('<button type="button" data-danger=""'));
    expect(own).toMatch(/\{!locked && <button type="button" data-danger="" onClick=\{\(\) => sectionAct\(sel\.id, 'delete'\)\}/);
    const act = editor.slice(editor.indexOf('const sectionAct = '), editor.indexOf('const sectionActRef'));
    expect(act).toMatch(/announce\('Section deleted\.'\);\s*commit\(removeSection\(doc, id\)\);/);
    // The page's own part can't be deleted from the bar on the page either.
    expect(act).toContain('!defs[s.type]?.required');
  });

  it('labels the share icon and gives the toolbar icons visible names', () => {
    expect(editor).toContain('aria-label="Reuse this section on other pages"');
    expect(editor).toContain('data-tip="Use on other pages"');
    expect(editorCss).toContain('content: attr(data-tip)');
  });
});

describe('7. Get started', () => {
  const gs = read('components/admin-ui/GetStarted.tsx');
  it('keeps one filled button: checking launch replaces the send action once details were sent', () => {
    expect(gs).toMatch(/finished \? \([\s\S]*?View launch checklist<\/button>[\s\S]*?onClick=\{done\}>Notify setup team/);
  });
  it('leaves room under the send bar for the phone tab bar', () => {
    expect(read('app/(admin)/admin/admin-layout.module.css')).toMatch(/\.main \{ padding: 20px 16px 92px; \}/);
  });
  it('words the checklist item plainly', () => {
    const source = read('lib/site-profile-checklist.ts');
    expect(source).toContain("stored.submittedAt ? 'Team notified' : 'Review answers and notify the team'");
    expect(source).not.toContain('Send your details to Left Hand Dev');
  });
});

describe('8. Page lists use plain status', () => {
  it('says Published or Unpublished changes, with the address where there is one', () => {
    expect(builtInStatus(false)).toBe('Published');
    expect(builtInStatus(true)).toBe('Unpublished changes');
    expect(ownStatus({ isPublished: false, hasDraft: true })).toBe('Not on the site yet');
    expect(ownStatus({ isPublished: true, hasDraft: true })).toBe('Unpublished changes');
    expect(pageMeta('Published', '/maker')).toBe('Published · /maker');
    for (const bad of ['/', '/piece/…', '/menus/…', '/not-found']) expect(showablePath(bad)).toBeNull();
    expect(pageMeta('Published', '/piece/…')).toBe('Published');
    expect(`${pageMeta(builtInStatus(false), '/custom')}`).not.toMatch(/original layout|,/);
  });

  it('moves Page not found into a System pages group', () => {
    expect(PAGE_INFO.notFound.group).toBe('system');
    expect(PAGE_GROUPS.map((g) => g.id)).toContain('system');
    expect(PAGE_GROUPS.find((g) => g.id === 'system')?.title).toBe('System pages');
    expect(PAGE_KEYS.filter((k) => PAGE_INFO[k].group === 'pages')).not.toContain('notFound');
  });

  it('is used by both page lists', () => {
    expect(read('app/(admin)/admin/pages/page.tsx')).toContain('servedPath({ key: k, ...PAGE_INFO[k] }, served)');
    expect(read('app/(admin)/admin/pages/page.tsx')).toContain('pageMeta(status, path, { host, fixes })');
    expect(read('app/(admin)/admin/pages/[key]/page.tsx')).toContain('pageMeta(builtInStatus(!!s?.hasDraft), servedPath({ key: k, ...PAGE_INFO[k] }, served))');
    expect(read('app/(admin)/admin/pages/page.tsx')).not.toContain('original layout');
  });
});

describe('9. Photos on this site: one plain line each', () => {
  it('says where a photo shows or that it is not used yet', () => {
    expect(usedLine([], false)).toBe('Not used yet');
    expect(usedLine(['Page: Home'], false)).toBe('Used on Home');
    expect(usedLine(['Page: Home', 'Page history: Home', 'Get started answers'], false)).toBe('Used on Home, your Get started answers');
    expect(usedLine(['Page history: Home'], false)).toBe('Only in older versions of Home');
    expect(usedLine(['Page: A', 'Product: B', 'Menu: C', 'Class: D'], false)).toBe('Used on A, B, C and 1 more');
    expect(usedLine(['Page: Home'], true)).toBe('In this field');
  });
  it('shows no file sizes', () => {
    const lib = read('components/admin-ui/PhotoLibrary.tsx');
    expect(lib).not.toMatch(/\bKB\b|\bMB\b|kb\(/);
    expect(lib).toContain('usedLine(p.usedIn');
  });
});

describe('10. Check site', () => {
  it('counts problems and names the pages checked', () => {
    expect(fixCountLine(2)).toBe('2 things to fix');
    expect(fixCountLine(1)).toBe('1 thing to fix');
    expect(fixCountLine(0)).toBe('Nothing to fix');
    expect(reviewCountLine(3)).toBe('3 more to look over');
    expect(checkedPagesLine(['Home', 'About', 'Contact'])).toBe('Pages checked: Home, About and Contact.');
    expect(checkedPagesLine(['Home'])).toBe('Pages checked: Home.');
  });

  it('gives each problem on a page its own finding', () => {
    const a = newSection(SECTION_DEFS.photo);
    a.content.image = '/templates/photos/one.webp';
    a.content.imageAlt = '';
    const b = newSection(SECTION_DEFS.photo);
    b.content.image = '/templates/photos/two.webp';
    b.content.imageAlt = '';
    const page = { info: { key: 'home', name: 'Home', path: '/', description: 'Small repairs.', searchTitle: '', shareImage: '', noindex: false }, doc: { version: 1 as const, sections: [a, b] } };
    const fixes = findSiteIssues([page], { header: [], footer: { heading: '', items: [], tagline: '' } }, new Set(['/']), new Set(), 'https://example.test').filter((f) => f.priority === 'fix');
    expect(fixes.length).toBeGreaterThan(0);
    for (const f of fixes) {
      expect(f.title).toBe('Fix on Home');
      expect(f.pages).toEqual([{ name: 'Home', href: '/admin/pages/home?panel=checks' }]);
    }
  });

  it('renders the count, the checked pages and one row with a link for each problem', () => {
    const html = renderToStaticMarkup(createElement(SiteCheckReport, {
      pages: [],
      unavailable: [],
      findings: [
        { priority: 'fix', title: 'Fix on Home', detail: 'The photo has no description.', pages: [{ name: 'Home', href: '/admin/pages/home?panel=checks' }] },
        { priority: 'fix', title: 'Fix on About', detail: 'A link is broken.', pages: [{ name: 'About', href: '/admin/pages/maker?panel=checks' }] },
      ],
    }));
    // Before the layout frames have run (the server's first paint), the count is "so far" and the time is not known yet.
    expect(html).toContain('2 to fix so far');
    expect(html).toContain('Checking…');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*data-check-again=""[^>]*>.*Check again<\/button>/);
    expect(html).not.toMatch(/Checked \d+ pages?\./);
    expect(html).toContain('Fix it on Home');
    expect(html).toContain('Fix it on About');
    expect(html.match(/<li class="[^"]*finding[^"]*"/g)?.length).toBe(2);
  });

  it('uses the admin typeface', () => {
    expect(read('components/admin-ui/SiteCheckReport.module.css')).toContain('font-family: var(--font-ui)');
  });
});
