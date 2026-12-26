// ==words== set apart in headings, lines and rich text (lib/builder/rich-text.ts): a circled word in a heading, a
// brand's capitals. Rendered as <mark data-part="mark">, words only, never markup.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { linksIn } from '@/lib/policy-blocks';
import { markedParts, parseInline, plainText, stripMarks } from '@/lib/builder/rich-text';
import RichBody from '@/components/builder/RichBody';
import Editable from '@/components/builder/Editable';
import { sectionName } from '@/lib/builder/ops';
import { SECTION_DEFS } from '@/components/site-sections/defs';
import { newSection } from '@/lib/builder/ops';

describe('reading the marks', () => {
  it('in rich text, a mark can hold bold, italic and links', () => {
    expect(parseInline('the ==other== hand')).toEqual([{ t: 'text', v: 'the ' }, { t: 'm', c: [{ t: 'text', v: 'other' }] }, { t: 'text', v: ' hand' }]);
    expect(parseInline('==**bold** [x](/a)==')).toEqual([{ t: 'm', c: [{ t: 'b', c: [{ t: 'text', v: 'bold' }] }, { t: 'text', v: ' ' }, { t: 'a', href: '/a', c: [{ t: 'text', v: 'x' }] }] }]);
    expect(linksIn('see ==[the key](/key)==')).toEqual(['/key']);
  });

  it('a lone "==" (or an empty pair) is just what was typed', () => {
    expect(parseInline('if a == b then')).toEqual([{ t: 'text', v: 'if a == b then' }]);
    expect(parseInline('a ==== b')).toEqual([{ t: 'text', v: 'a ==== b' }]);
    expect(markedParts('if a == b')).toEqual([{ text: 'if a == b', marked: false }]);
    expect(markedParts('a ==== b')).toEqual([{ text: 'a ==== b', marked: false }]);
  });

  it('in a line, and gone where words are used plainly', () => {
    expect(markedParts('rā==SH==io and ver==SH==ion')).toEqual([
      { text: 'rā', marked: false },
      { text: 'SH', marked: true },
      { text: 'io and ver', marked: false },
      { text: 'SH', marked: true },
      { text: 'ion', marked: false },
    ]);
    expect(stripMarks('the ==other== hand')).toBe('the other hand');
    expect(plainText('the ==other== **hand**')).toBe('the other hand');
    const sec = newSection(SECTION_DEFS.text);
    sec.content = { ...sec.content, title: 'Software written with the ==other== hand' };
    expect(sectionName(sec, SECTION_DEFS)).toBe('Software written with the other hand');
  });
});

describe('on the page', () => {
  it('rich text and headings set the words apart, as words', () => {
    expect(renderToStaticMarkup(<RichBody src={'They are the initials: rā==SH==io.'} />)).toBe('<p>They are the initials: rā<mark data-part="mark">SH</mark>io.</p>');
    const h = renderToStaticMarkup(<Editable sid="s" path="title" value="the ==other== hand, A+B" as="h1" />);
    expect(h).toBe('<h1 data-part="title">the <mark data-part="mark">other</mark> hand, A<span class="lift-plus">+</span>B</h1>');
    expect(renderToStaticMarkup(<Editable sid="s" path="label" value="Open ==it==" />)).toBe('<span data-part="label">Open <mark data-part="mark">it</mark></span>');
  });

  it('a mark can’t carry markup', () => {
    const out = renderToStaticMarkup(<Editable sid="s" path="title" value={'==<img src=x onerror=alert(1)>=='} as="h2" />);
    expect(out).not.toMatch(/<img/);
    expect(out).toContain('<mark data-part="mark">&lt;img src=x onerror=alert(1)&gt;</mark>');
    expect(renderToStaticMarkup(<RichBody src={'==<script>alert(1)</script>=='} />)).not.toMatch(/<script/);
  });

  it('words without marks are exactly as before', () => {
    expect(renderToStaticMarkup(<Editable sid="s" path="title" value="A plain heading" as="h2" />)).toBe('<h2 data-part="title">A plain heading</h2>');
    expect(renderToStaticMarkup(<RichBody src={'**Bold** and *italic*.'} />)).toBe('<p><strong>Bold</strong> and <em>italic</em>.</p>');
  });
});
