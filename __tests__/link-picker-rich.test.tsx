// The rich-text Link button (components/builder/Fields.tsx RichTools): a small panel with the "Goes to" picker in
// place of window.prompt. What it writes into the words is the same [words](href) the prompt wrote. Made-up pages only.
import { readFileSync } from 'node:fs';
import { createRef } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { RichTools } from '@/components/builder/Fields';
import { applyRichLink, richLinkAt, richLinkProblem, richLinkWorks } from '@/components/builder/link-target';
import { parseInline } from '@/lib/builder/rich-text';

const pages = [
  { href: '/', label: 'Home' },
  { href: '/custom', label: 'Requests' },
];
const sections = [{ anchor: 'faq', label: 'Questions' }];

/** What the old prompt wrote: wrap('[', `](${href.trim()})`, 'link words'). */
function oldPrompt(text: string, a: number, b: number, href: string) {
  const picked = text.slice(a, b) || 'link words';
  return text.slice(0, a) + '[' + picked + `](${href.trim()})` + text.slice(b);
}

describe('a new link: the same markup the prompt wrote', () => {
  const text = 'Come and see our new menu today.';
  const a = text.indexOf('new menu');
  const b = a + 'new menu'.length;
  it.each(['/custom', '/custom#form', '#faq', 'tel:5550100', 'mailto:hi@example.com', 'https://example.com/a?b=1', '  /custom  '])('wraps the selection for %j', (href) => {
    const done = applyRichLink(text, a, b, href)!;
    expect(done.text).toBe(oldPrompt(text, a, b, href));
    expect(done.text.slice(done.select[0], done.select[1])).toBe('new menu');
  });

  it('with nothing selected, puts "link words" at the cursor, selected', () => {
    const done = applyRichLink(text, 4, 4, '/custom')!;
    expect(done.text).toBe('Come[link words](/custom) and see our new menu today.');
    expect(done.text).toBe(oldPrompt(text, 4, 4, '/custom'));
    expect(done.text.slice(...done.select)).toBe('link words');
  });

  it('the page reads each result as a link', () => {
    for (const href of ['/custom', '#faq', 'tel:5550100', 'mailto:hi@example.com', 'https://example.com']) {
      const nodes = parseInline(applyRichLink('see this', 4, 8, href)!.text);
      expect(nodes[1]).toMatchObject({ t: 'a', href, c: [{ t: 'text', v: 'this' }] });
    }
  });

  it('nothing chosen and no link there: nothing changes', () => {
    expect(applyRichLink(text, a, b, '')).toBeNull();
    expect(applyRichLink(text, a, b, '   ')).toBeNull();
  });
});

describe('a link that is there already', () => {
  const text = 'Ask [our team](/custom#form) or call.';
  const start = text.indexOf('[');
  const end = text.indexOf(')') + 1;

  it('is found from a cursor inside it or a selection of its words, not from a cursor just outside', () => {
    expect(richLinkAt(text, start + 3, start + 3)).toEqual({ start, end, words: 'our team', href: '/custom#form' });
    expect(richLinkAt(text, start + 1, start + 9)?.href).toBe('/custom#form');
    expect(richLinkAt(text, start, end)?.href).toBe('/custom#form');
    expect(richLinkAt(text, start, start)).toBeNull();
    expect(richLinkAt(text, end, end)).toBeNull();
    expect(richLinkAt(text, 0, text.length)).toBeNull();
  });

  it('applying the same place leaves the words byte for byte, an unknown one too', () => {
    expect(applyRichLink(text, start + 3, start + 3, '/custom#form')!.text).toBe(text);
    const odd = 'See [the steps](#studio-steps-tit).';
    expect(applyRichLink(odd, 6, 6, '#studio-steps-tit')!.text).toBe(odd);
  });

  it('changes only the href, never wraps it again', () => {
    const done = applyRichLink(text, start + 3, start + 3, 'tel:5550100')!;
    expect(done.text).toBe('Ask [our team](tel:5550100) or call.');
    expect(done.text.slice(...done.select)).toBe('our team');
  });

  it('cleared, takes the link off and keeps its words', () => {
    const done = applyRichLink(text, start + 3, start + 3, '')!;
    expect(done.text).toBe('Ask our team or call.');
    expect(done.text.slice(...done.select)).toBe('our team');
  });

  it('finds the right one of two', () => {
    const two = '[one](/) and [two](/custom)';
    expect(applyRichLink(two, two.indexOf('two'), two.indexOf('two'), '#faq')!.text).toBe('[one](/) and [two](#faq)');
  });
});

describe('a link that would show as typed is not written', () => {
  it('says why for a phone number with spaces or brackets, and for half an address', () => {
    expect(richLinkWorks('tel:555 0100')).toBe(false);
    expect(richLinkProblem('tel:555 0100')).toBe('A link in the words cannot hold spaces or brackets. Write it without them, like 5550100.');
    expect(richLinkProblem('tel:+1(555)0100')).toMatch(/cannot hold spaces or brackets/);
    expect(richLinkProblem('example.com')).toMatch(/not a link the page can use/);
    expect(richLinkProblem('/custom')).toBeNull();
    expect(richLinkProblem('')).toBeNull();
  });
});

describe('the panel', () => {
  const html = renderToStaticMarkup(<RichTools area={createRef()} onChange={() => {}} pages={pages} sections={sections} initiallyOpen />);

  it('is opened by the Link button, which says so', () => {
    expect(html).toMatch(/<button type="button"[^>]*aria-label="Link" aria-expanded="true" aria-controls="([^"]+)"/);
    const id = /aria-controls="([^"]+)"/.exec(html)![1];
    expect(html).toContain(`id="${id}"`);
  });

  it('holds the same picker, with every kind, the page list and this page’s sections', () => {
    expect(html).toMatch(/<legend[^>]*>Link goes to<\/legend>/);
    expect(html).toContain('<span>A section on this page</span>');
    expect(html).toContain('>Requests</option>');
    expect(html).toContain('Not set yet. Choose where the link goes.');
  });

  it('has Apply and Cancel as real buttons', () => {
    expect(html).toMatch(/<button type="button"[^>]*>Apply<\/button>/);
    expect(html).toMatch(/<button type="button"[^>]*>Cancel<\/button>/);
    expect(html).not.toContain('Remove link');
  });

  it('closed, there is just the toolbar', () => {
    const closed = renderToStaticMarkup(<RichTools area={createRef()} onChange={() => {}} pages={pages} sections={sections} />);
    expect(closed).toContain('aria-expanded="false"');
    expect(closed).not.toContain('Link goes to');
  });

  it('no prompt is left, and the editor passes its pages and sections', () => {
    const src = readFileSync('components/builder/Fields.tsx', 'utf8');
    expect(src).not.toContain('window.prompt');
    expect(src).toContain('<RichTools area={area} onChange={onChange} pages={env.linkSuggestions} sections={env.pageSections ?? []} />');
  });

  it('every button in it is at least 44px on a touch screen', () => {
    const css = readFileSync('components/builder/Editor.module.css', 'utf8');
    expect(css).toMatch(/\.linkActions :is\(\.primary, \.secondary, \.ghost\) \{ min-height: 44px; \}/);
    const coarse = css.slice(css.indexOf('@media (pointer: coarse) {'));
    expect(coarse.slice(0, coarse.indexOf('\n}'))).toContain('.toolBtn { width: 44px; height: 44px; }');
  });
});
