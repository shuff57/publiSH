// The Numbered list section (components/site-sections/render.tsx NumberedList): numbered items as rows under group
// headings or as cards with a picture, numbered from a start, with filter chips. Made-up items only.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/link', () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));

const { default: PageView } = await import('@/components/site-sections/render');
const { SECTION_DEFS } = await import('@/components/site-sections/defs');
const { newSection } = await import('@/lib/builder/ops');
const { validateDoc } = await import('@/lib/builder/validate');
const { sampleShopData } = await import('@/components/site-sections/sample-shop');

const link = (label = '', href = '') => ({ label, href });
const item = (name: string, group = '', extra: Record<string, unknown> = {}) => ({ name, link: link('', `https://code.example/${name}`), text: `**${name}** does one thing.`, small: 'Given: a browser', group, primary: link('Open it →', `https://${name}.example/`), secondary: link('Source', `https://code.example/${name}`), image: '', imageAlt: '', stamp: '', caption: '', ...extra });
const page = (content: Record<string, unknown>) => {
  const sec = newSection(SECTION_DEFS.numberedList);
  sec.content = { ...sec.content, ...content } as typeof sec.content;
  return { version: 1, sections: [sec] };
};
const html = (content: Record<string, unknown>, editing = false) => renderToStaticMarkup(<PageView doc={page(content) as never} shop={sampleShopData('shop', 'T')} title="T" editing={editing} />);
const GROUPS = [{ key: 'class', label: 'The classroom' }, { key: 'make', label: 'Math & making' }, { key: 'lab', label: 'Home lab' }];

describe('rows', () => {
  const out = html({
    title: 'Loose-leaf',
    aside: 'source only.',
    look: 'rows',
    start: '17',
    mark: 'SH',
    arrows: true,
    groups: GROUPS,
    items: [item('graSHer', 'class'), item('quiz', 'class'), item('reSHape', 'make'), item('launcher', 'lab'), item('loose', '')],
  });

  it('numbers from the start, on across groups, with the ungrouped first', () => {
    expect(out.match(/data-part="num-n">(\d+)\./g)!.map((m) => m.match(/\d+/)![0])).toEqual(['21', '17', '18', '19', '20']);
    expect(out).toMatch(/<ol[^>]*start="21"/);
    expect(out).toMatch(/<ol[^>]*start="17"/);
  });

  it('each group under its heading, in the order of Groups, each marked for the chips', () => {
    const titles = [...out.matchAll(/data-part="num-group" data-filter-group="(\w+)"><h3[^>]*>([^<]+)</g)].map((m) => [m[1], m[2]]);
    expect(titles).toEqual([['class', 'The classroom'], ['make', 'Math &amp; making'], ['lab', 'Home lab']]);
    expect(out.match(/data-part="num-item" data-filter-group="class"/g)).toHaveLength(2);
  });

  it('names: letters set apart, a ↗ for links to other sites, words, the small line and links', () => {
    expect(out).toContain('gra<span data-part="mark"');
    expect(out).toMatch(/<a href="https:\/\/code.example\/graSHer">gra<span data-part="mark"[^>]*>SH<\/span>er<span[^>]*aria-hidden="true"> ↗<\/span><\/a>/);
    expect(out).toContain('<strong>graSHer</strong> does one thing.');
    expect(out).toContain('data-part="num-small">Given: a browser</p>');
    expect(out).toMatch(/data-part="num-links"><a href="https:\/\/graSHer.example\/"[^>]*>Open it →<\/a><a href="https:\/\/code.example\/graSHer">Source<\/a>/);
    expect(out).toContain('data-part="num-aside" aria-hidden="true">source only.</span>');
  });

  it('an item whose group isn’t in Groups still shows, with the ungrouped', () => {
    const out = html({ look: 'rows', groups: [{ key: 'class', label: 'The classroom' }], items: [item('a', 'class'), item('ghost', 'gone')] });
    expect(out).toContain('ghost');
    expect(out.indexOf('ghost')).toBeLessThan(out.indexOf('The classroom'));
  });

  it('no ↗ unless asked, and none for a link on this site', () => {
    const plain = html({ look: 'rows', items: [item('a'), { ...item('b'), link: link('', '/projects/b') }] });
    expect(plain).not.toContain('↗');
    const own = html({ look: 'rows', arrows: true, items: [{ ...item('b'), link: link('', '/projects/b') }] });
    expect(own).not.toContain('↗');
  });
});

describe('cards', () => {
  it('a picture with its stamp and note, then the number, name, words and links', () => {
    const out = html({ look: 'cards', items: [item('one', '', { image: '/api/images/products/a.webp', imageAlt: 'A chart', stamp: 'Live', caption: 'say it: one' }), item('two')] });
    expect(out).toMatch(/data-part="num-figure">.*alt="A chart".*data-part="stamp">Live<\/span><span data-part="num-caption">say it: one<\/span>/);
    expect(out.match(/data-part="num-figure"/g)).toHaveLength(1);
    expect(out.match(/data-part="num-n">(\d+)\./g)).toEqual(['data-part="num-n">1.', 'data-part="num-n">2.']);
  });
});

describe('chips', () => {
  it('only when switched on and there are groups: “All” with the count, then each group', () => {
    const on = html({ chips: true, allLabel: 'All', groups: GROUPS, items: [item('a', 'class'), item('b', 'lab')] });
    expect(on).toMatch(/data-part="chips"><button type="button" aria-pressed="true">All 2<\/button><button type="button" aria-pressed="false">The classroom<\/button>/);
    expect(html({ chips: false, groups: GROUPS, items: [item('a', 'class')] })).not.toContain('data-part="chips"');
    expect(html({ chips: true, groups: [], items: [item('a')] })).not.toContain('data-part="chips"');
  });
});

describe('safe and tidy', () => {
  it('a group key that isn’t letters, digits and hyphens is no group; words are text; bad links aren’t shown', () => {
    const out = html({
      look: 'rows',
      groups: [{ key: 'bad key', label: 'Bad' }, { key: '"><script>', label: 'X' }],
      items: [{ ...item('<img src=x onerror=alert(1)>', '"><script>'), link: link('', 'javascript:alert(1)'), primary: link('Go', 'javascript:alert(1)'), secondary: link('Away', '//evil.example') }],
    });
    expect(out).not.toMatch(/<img src=x|<script|javascript:|\/\/evil/);
    expect(out).not.toContain('data-filter-group');
    expect(out).not.toContain('data-part="num-links"');
    expect(out).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });

  it('the start is a whole number from 0 to 9999; anything else starts at 1', () => {
    const n = (start: string) => html({ start, items: [item('a')] }).match(/data-part="num-n">(\d+)\./)![1];
    expect([n('17'), n('abc'), n(''), n('-5'), n('123456')]).toEqual(['17', '1', '1', '0', '9999']);
  });

  it('nothing for visitors when there are no items; the editor still shows it', () => {
    expect(html({ items: [] })).not.toContain('data-section="numberedList"');
    expect(html({ items: [] }, true)).toContain('data-section="numberedList"');
  });

  it('the editor’s checks accept a full section', () => {
    const v = validateDoc(page({ look: 'cards', start: '17', mark: 'SH', arrows: true, chips: true, allLabel: 'All', groups: GROUPS, items: [item('a', 'class', { stamp: 'Live', caption: 'x' })] }) as never, SECTION_DEFS, { strict: true, isImageUrl: () => true });
    expect(v.ok, v.ok ? '' : JSON.stringify(v)).toBe(true);
  });
});
