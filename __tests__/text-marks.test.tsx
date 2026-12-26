// Marks and links in two more text fields, and the contact section's smaller line:
//   - a step's text (the bespoke/contact page's steps) and a numbered list's small line take **bold**, *italic*,
//     ==marks== and [links](/page) (lib/builder/rich-text.ts), with no paragraph around them;
//   - the contact section has an optional smaller line under its text, shown only when it has words.
// Every template, starter and default holds plain words in those fields, so no site's page changes. Made-up sites only.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import './helpers/test-sites';

vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children?: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock('next/navigation', () => ({ usePathname: () => '/' }));

const { default: PageView } = await import('@/components/site-sections/render');
const { SECTION_DEFS } = await import('@/components/site-sections/defs');
const { newSection } = await import('@/lib/builder/ops');
const { validateDoc } = await import('@/lib/builder/validate');
const { parseInline } = await import('@/lib/builder/rich-text');
const { sampleShopData } = await import('@/components/site-sections/sample-shop');
const { TEMPLATES, templateDoc } = await import('@/components/site-sections/templates');
const { PAGE_KEYS, defaultDoc, STARTERS, starterDoc } = await import('@/components/site-sections/defaults');
const { SAMPLE_MAKER } = await import('@/lib/maker');

type Section = ReturnType<typeof newSection>;
const shop = sampleShopData('boosters', 'Cedar Valley Ag Boosters');
const html = (...sections: Section[]) => renderToStaticMarkup(<PageView doc={{ version: 1, sections }} shop={shop} title="Test" />);
const section = (type: string, content: Record<string, unknown>) => {
  const s = newSection(SECTION_DEFS[type]);
  s.content = { ...s.content, ...content } as typeof s.content;
  return s;
};

describe('a step’s text', () => {
  it('takes bold, italic, marks and links, inside its own paragraph', () => {
    const out = html(section('bespokeIntro', { title: 'Contact', steps: [{ title: '', text: '“privacy request” if you want your data (see [your choices](/privacy#choices)). **Please** don’t send *passwords*: ==never==.' }] }));
    expect(out).toContain('<a href="/privacy#choices">your choices</a>');
    expect(out).toContain('<strong>Please</strong>');
    expect(out).toContain('<em>passwords</em>');
    expect(out).toContain('<mark data-part="mark">never</mark>');
    expect(out).not.toMatch(/<p[^>]*>[^]*<p/);
  });

  it('an unsafe or broken mark stays as the words that were typed', () => {
    const out = html(section('bespokeIntro', { title: 'C', steps: [{ title: '', text: 'go [here](javascript:alert(1)) or [there](//evil.example) and 2 * 3 and **open' }] }));
    expect(out).not.toMatch(/href="(javascript|\/\/)/);
    expect(out).toContain('[here](javascript:alert(1))');
    expect(out).toContain('2 * 3 and **open');
  });

  it('a line break stays a line break', () => {
    expect(html(section('bespokeIntro', { title: 'C', steps: [{ title: '', text: 'one\ntwo' }] }))).toContain('one<br/>two');
  });
});

describe('a numbered list’s small line', () => {
  it('takes bold for a lead-in, as “Given:”', () => {
    const out = html(section('numberedList', { items: [{ name: 'rāSHio', text: 'A calculator.', small: '**Given:** browser, D3, Cloudflare D1' }] }));
    expect(out).toMatch(/data-part="num-small"><strong>Given:<\/strong> browser, D3, Cloudflare D1<\/p>/);
  });
});

describe('the contact section’s smaller line', () => {
  it('shows under the text when it has words, and not at all when empty', () => {
    const withSub = html(section('contact', { title: 'Contact', text: 'A question?', sub: 'Write it here.' }));
    expect(withSub).toMatch(/data-part="text">A question\?<\/p><p[^>]*data-part="sub">Write it here\.<\/p>/);
    const without = html(section('contact', { title: 'Contact', text: 'A question?' }));
    expect(without).not.toContain('data-part="sub"');
  });

  it('is checked like the text: words only, a length limit, and an old section without it is still valid', () => {
    const ok = (content: Record<string, unknown>) => validateDoc({ version: 1, sections: [{ ...section('contact', {}), content }] }, SECTION_DEFS, { strict: true, isImageUrl: () => true });
    expect(ok({ title: 'Contact', text: 'Hi' }).ok).toBe(true);
    expect(ok({ title: 'Contact', text: 'Hi', sub: 'Write it here.' }).ok).toBe(true);
    expect(ok({ title: 'Contact', text: 'Hi', sub: 'x'.repeat(301) }).ok).toBe(false);
  });
});

describe('no site’s page changes', () => {
  it('every template, built-in page, starter and section default holds plain words in a step’s text and a small line', () => {
    const docs = [
      ...TEMPLATES.map((t) => templateDoc(t.key, 'Sample')),
      ...PAGE_KEYS.flatMap((k) => [defaultDoc(k, SAMPLE_MAKER), defaultDoc(k, SAMPLE_MAKER, true)]),
      ...STARTERS.map((s) => starterDoc('Sample', s.key)),
      { version: 1, sections: Object.values(SECTION_DEFS).flatMap((d) => [newSection(d), ...(d.starters ?? []).map((st) => newSection(d, st.id))]) },
    ];
    const values: string[] = [];
    for (const doc of docs)
      for (const s of doc.sections) {
        const items = (k: string) => (Array.isArray(s.content[k]) ? (s.content[k] as Record<string, unknown>[]) : []);
        if (s.type === 'bespokeIntro') values.push(...items('steps').map((st) => String(st.text ?? '')));
        if (s.type === 'numberedList') values.push(...items('items').map((it) => String(it.small ?? '')));
      }
    expect(values.filter(Boolean).length).toBeGreaterThanOrEqual(3);
    for (const v of values) expect(parseInline(v).every((n) => n.t === 'text' || n.t === 'br'), v).toBe(true);
  });
});
