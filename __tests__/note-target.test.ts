// @vitest-environment happy-dom
// Notes on previews, in the browser (lib/note-target.ts): which part a click picks, how it is put in words for
// the owner, and the short path that finds it again for the client's "Show me". Reads the page only.
import { beforeEach, describe, expect, it } from 'vitest';
import { anchorOf, describePart, findAnchor, pickPart } from '@/lib/note-target';
import { isAnchor } from '@/lib/preview-notes';

beforeEach(() => {
  document.body.innerHTML = `
    <header><nav><a href="/">Home</a><a href="/menu">Menu</a></nav></header>
    <main id="main-content">
      <section><div><h1>Fresh <em>every</em> morning</h1><p>Bread, buns and pies.</p><a class="btn" href="/order">Order now</a></div></section>
      <section><div><h2>Our candles</h2><figure><img src="/a.jpg" alt="Jars on a shelf"></figure><a href="/x"><img src="/b.jpg" alt="Wick"></a></div></section>
    </main>
    <footer><p>© Made up</p></footer>
    <div class="tags"><button>Preview</button></div>`;
});

const $ = (sel: string) => document.querySelector(sel)!;

describe('picking a part', () => {
  it('a word inside a heading picks the heading; a photo in a link picks the photo', () => {
    expect(pickPart($('em'))).toBe($('h1'));
    expect(pickPart($('a[href="/x"]'))).toBe($('a[href="/x"] img'));
    expect(pickPart($('figure'))).toBe($('figure img'));
  });

  it('nothing outside the page’s own regions (the corner tags, dialogs)', () => {
    expect(pickPart($('.tags button'))).toBeNull();
  });
});

describe('in words', () => {
  it('says what it is, its words, and the section it is in', () => {
    expect(describePart($('h1'))).toBe('Heading “Fresh every morning”');
    expect(describePart($('main p'))).toBe('Text “Bread, buns and pies.” in “Fresh every morning”');
    expect(describePart($('a.btn'))).toBe('Button “Order now” in “Fresh every morning”');
    expect(describePart($('figure img'))).toBe('Photo “Jars on a shelf” in “Our candles”');
    expect(describePart($('a[href="/menu"]'))).toBe('Link “Menu” in the header');
    expect(describePart($('footer p'))).toBe('Text “© Made up” in the footer');
  });

  it('a numbered scene hotspot reads as its label, without the number badge (aria-hidden) or with its aria-label', () => {
    document.querySelector('main')!.insertAdjacentHTML(
      'beforeend',
      `<section><div><h2>On the farm</h2>
        <a class="spot" href="/about"><span aria-hidden="true">1</span><span>About the boosters</span></a>
        <a class="spot2" href="/give" aria-label="Give to the boosters"><span aria-hidden="true">2</span>Give</a>
      </div></section>`,
    );
    expect(describePart($('a.spot'))).toBe('Link “About the boosters” in “On the farm”');
    expect(describePart($('a.spot2'))).toBe('Link “Give to the boosters” in “On the farm”');
  });

  it('cuts long words short', () => {
    $('main p').textContent = 'word '.repeat(80);
    expect(describePart($('main p')).length).toBeLessThanOrEqual(160);
  });
});

describe('found again', () => {
  it('a path from its region that the server accepts and that finds the same part', () => {
    for (const sel of ['h1', 'main p', 'figure img', 'a[href="/x"] img', 'a[href="/menu"]', 'footer p']) {
      const el = $(sel);
      const a = anchorOf(el);
      expect(isAnchor(a), `${sel}: ${a}`).toBe(true);
      expect(findAnchor(document, a), sel).toBe(el);
    }
    expect(anchorOf($('figure img'))).toBe('main>section:nth-of-type(2)>div>figure>img');
  });

  it('a part that is gone, or a path that isn’t one, finds nothing', () => {
    expect(findAnchor(document, 'main>section:nth-of-type(9)>div')).toBeNull();
    expect(findAnchor(document, '')).toBeNull();
    expect(anchorOf($('.tags button'))).toBe('');
  });
});
