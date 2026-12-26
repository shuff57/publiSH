// Heading levels a site can choose (components/site-sections/defs.ts): a Feed list's names as small headings (h3,
// the default), headings (h2) or plain words (p); the contact/bespoke page's step titles as headings (h2, the default) or
// plain words (p). The default is the first option, so lists and pages saved before the settings read as they did.
// Made-up sites and feeds only.
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import './helpers/test-sites';

vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children?: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock('next/navigation', () => ({ usePathname: () => '/' }));

const feed = await import('@/lib/feed');
const { default: PageView } = await import('@/components/site-sections/render');
const { SECTION_DEFS } = await import('@/components/site-sections/defs');
const { newSection } = await import('@/lib/builder/ops');
const { validateDoc } = await import('@/lib/builder/validate');
const { sampleShopData } = await import('@/components/site-sections/sample-shop');

beforeEach(() => feed.resetFeedCache());

type Section = ReturnType<typeof newSection>;
const FEED_URL = 'https://feeds.example/tools.json';
const TOOLS = { tools: [{ id: 'calc', name: 'calcSHio', tagline: 'A calculator.', url: 'https://calc.example/' }, { id: 'notes', name: 'Notebook', tagline: 'Notes for a course.', url: 'https://notes.example/' }] };
const shop = { ...sampleShopData('shop', 'Test'), feeds: { [feed.feedKey(FEED_URL, 'tools')]: feed.feedItems(TOOLS, 'tools') } };
const section = (type: string, content: Record<string, unknown>) => {
  const s = newSection(SECTION_DEFS[type]);
  // A fixed id, so the same section renders the same page.
  s.id = `t-${type}`;
  s.content = { ...s.content, ...content } as typeof s.content;
  return s;
};
/** The saved section's content, after the checks a save runs. */
const savedContent = (sec: Section, kind = 'page') => {
  const v = validateDoc({ version: 1, sections: [sec] }, SECTION_DEFS, { strict: true, isImageUrl: () => true, kind });
  if (!v.ok) throw new Error(v.error);
  return v.value.sections[0].content as Record<string, unknown>;
};
const html = (editing: boolean, ...sections: Section[]) => renderToStaticMarkup(<PageView doc={{ version: 1, sections }} shop={shop} title="Test" editing={editing} />);
const list = (content: Record<string, unknown> = {}) => section('feedList', { url: FEED_URL, list: 'tools', title: 'Our tools', nameLink: '{url}', mark: 'SH', text: '{tagline}', ...content });
/** The tag each name is in, in order. */
const nameTags = (out: string) => [...out.matchAll(/<(\w+)[^>]*data-part="feed-name"/g)].map((m) => m[1]);
const steps = [
  { title: 'Write it here.', text: 'It comes straight to us.' },
  { title: '', text: 'which tool, and the page you were on;' },
];
const stepTitles = (out: string) => [...out.matchAll(/<(\w+)[^>]*data-part="steps\.title"[^>]*>([^<]*)</g)].map((m) => `${m[1]}:${m[2]}`);

describe('a Feed list’s names', () => {
  it('are small headings (h3) by default, as every list saved before the setting', () => {
    const before = list();
    delete (before.content as Record<string, unknown>).nameAs;
    const out = html(false, before);
    expect(nameTags(out)).toEqual(['h3', 'h3']);
    // The same page, whether the setting is missing, says h3, or holds something unknown.
    expect(html(false, list({ nameAs: 'h3' }))).toBe(out);
    expect(html(false, list({ nameAs: 'h4' }))).toBe(out);
    expect(html(false, list({ nameAs: '' }))).toBe(out);
  });

  it('can be headings (h2) or plain words (p), keeping their class, hook, link and marked letters', () => {
    const h3 = html(false, list());
    for (const tag of ['h2', 'p'] as const) {
      const out = html(false, list({ nameAs: tag }));
      expect(nameTags(out)).toEqual([tag, tag]);
      // Only the tag changes.
      expect(out).toBe(h3.replace(/<h3( [^>]*data-part="feed-name")/g, `<${tag}$1`).replace(/<\/h3>/g, `</${tag}>`));
      expect(out).toContain('<a href="https://calc.example/">calc<span data-part="mark"');
    }
    // The list's own heading stays.
    expect(html(false, list({ nameAs: 'p' }))).toMatch(/<h2[^>]*>Our tools<\/h2>/);
  });

  it('saves h3, h2 or p, and anything else as h3', () => {
    const saved = (nameAs: unknown) => savedContent(list({ nameAs })).nameAs;
    expect(saved(undefined)).toBe('h3');
    expect(saved('h2')).toBe('h2');
    expect(saved('p')).toBe('p');
    expect(saved('h1')).toBe('h3');
    expect(SECTION_DEFS.feedList.fields.find((f) => f.key === 'nameAs')).toMatchObject({ kind: 'select', options: [{ value: 'h3' }, { value: 'h2' }, { value: 'p' }] });
  });
});

describe('the contact page’s step titles', () => {
  it('are headings (h2) by default, as every page saved before the setting, empty ones too', () => {
    const before = section('bespokeIntro', { title: 'Contact', steps });
    delete (before.content as Record<string, unknown>).stepTitles;
    const out = html(false, before);
    expect(stepTitles(out)).toEqual(['h2:Write it here.', 'h2:']);
    expect(html(false, section('bespokeIntro', { title: 'Contact', steps, stepTitles: 'h2' }))).toBe(out);
    expect(html(false, section('bespokeIntro', { title: 'Contact', steps, stepTitles: 'bogus' }))).toBe(out);
  });

  it('can be plain words (p), leaving an empty one out for visitors but not in the editor', () => {
    const out = html(false, section('bespokeIntro', { title: 'Contact', steps, stepTitles: 'p' }));
    expect(stepTitles(out)).toEqual(['p:Write it here.']);
    expect(out).not.toMatch(/<h2[^>]*data-part="steps\.title"/);
    expect(out).toContain('which tool, and the page you were on;');
    // The page's own heading stays the h1.
    expect(out).toMatch(/<h1[^>]*>Contact<\/h1>/);
    // In the editor the empty one is there to type into.
    expect(stepTitles(html(true, section('bespokeIntro', { title: 'Contact', steps, stepTitles: 'p' })))).toHaveLength(2);
  });

  it('saves h2 or p, and anything else as h2', () => {
    const saved = (stepTitles: unknown) => savedContent(section('bespokeIntro', { title: 'Contact', steps, stepTitles }), 'custom').stepTitles;
    expect(saved(undefined)).toBe('h2');
    expect(saved('p')).toBe('p');
    expect(saved('h3')).toBe('h2');
  });
});
