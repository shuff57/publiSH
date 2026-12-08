// Reviews, Price list, Hours and location, and the People and Logos styles of Columns (added after
// the Wix review, 2026-12-08): each starts valid, publishes as it is, and draws what it should.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { validateDoc } from '@/lib/builder/validate';
import { newSection } from '@/lib/builder/ops';
import type { PageDoc, Section } from '@/lib/builder/types';
import { SECTION_DEFS } from '@/components/site-sections/defs';
import PageView from '@/components/site-sections/render';
import { sampleShopData } from '@/components/site-sections/sample-shop';
import { IMAGE_URL } from '@/lib/catalog-validate';

const strict = { strict: true, isImageUrl: (u: string) => IMAGE_URL.test(u) };
const shop = sampleShopData('pantry', 'Corner Bakery');
const page = (...sections: Section[]): PageDoc => ({ version: 1, sections });
const html = (doc: PageDoc, editing = false) => renderToStaticMarkup(<PageView doc={doc} shop={shop} title="Test" editing={editing} />);

describe('new sections', () => {
  it('every new section and starter starts valid and publishes unchanged', () => {
    const fresh = [
      newSection(SECTION_DEFS.reviews),
      newSection(SECTION_DEFS.priceList),
      newSection(SECTION_DEFS.hours),
      newSection(SECTION_DEFS.newsletter),
      newSection(SECTION_DEFS.features, 'people'),
      newSection(SECTION_DEFS.features, 'logos'),
    ];
    const v = validateDoc(page(...fresh), SECTION_DEFS, strict);
    expect(v.ok, v.ok ? '' : v.error).toBe(true);
    if (v.ok) expect(v.value.sections).toEqual(fresh);
  });

  it('a starter is the same section type with its own layout and content', () => {
    const people = newSection(SECTION_DEFS.features, 'people');
    expect(people.type).toBe('features');
    expect(people.layout).toMatchObject({ style: 'people', align: 'center', ratio: 'landscape' });
    expect(people.content.title).toBe('Who we are');
    // An unknown starter falls back to the plain section.
    expect(newSection(SECTION_DEFS.features, 'nope').layout.style).toBe('cards');
  });

  it('Columns saved before styles existed read as plain columns', () => {
    const old = { id: 'c', type: 'features', content: { title: 'T', numbered: false, items: [{ title: 'A', text: '', image: '', link: { label: '', href: '' } }] }, layout: { columns: '3' } };
    const v = validateDoc(page(old as Section), SECTION_DEFS, strict);
    expect(v.ok && v.value.sections[0].layout.style).toBe('cards');
  });

  it('reviews show stars only when set, and an empty review only in the editor', () => {
    const r = newSection(SECTION_DEFS.reviews);
    r.content.items = [
      { text: 'Lovely bread.', name: 'Ana', detail: 'Google review', stars: '5' },
      { text: 'Kind people.', name: 'Ben', detail: '', stars: '' },
      { text: '', name: '', detail: '', stars: '' },
    ];
    const out = html(page(r));
    expect(out).toContain('Lovely bread.');
    expect(out).toContain('Google review');
    expect(out.match(/out of 5 stars/g)).toHaveLength(1);
    expect(out.match(/<blockquote>/g)).toHaveLength(2);
    expect(html(page(r), true).match(/<blockquote>/g)).toHaveLength(3);
  });

  it('a price list groups items under the headings set on them', () => {
    const p = newSection(SECTION_DEFS.priceList);
    p.content.items = [
      { heading: '', name: 'Loose', text: '', price: '$1' },
      { heading: 'Bread', name: 'Sourdough', text: 'Long rise.', price: '$9' },
      { heading: '', name: 'Rye', text: '', price: '$8' },
      { heading: 'Cakes', name: 'Lemon', text: '', price: 'from $30' },
    ];
    const out = html(page(p));
    expect(out.match(/<h3/g)).toHaveLength(2);
    expect(out.match(/<ul/g)).toHaveLength(3);
    expect(out.indexOf('Bread')).toBeLessThan(out.indexOf('Rye'));
    expect(out).toContain('from $30');
  });

  it('hours: a callable phone, no map without a place, nothing at all when empty', () => {
    const h = newSection(SECTION_DEFS.hours);
    h.content.phone = '(209) 555-0134';
    h.content.address = '1 Main St';
    const out = html(page(h));
    expect(out).toContain('href="tel:2095550134"');
    expect(out).toContain('Monday – Friday');
    expect(out).not.toMatch(/Show map/i);
    const short = { ...h, content: { ...h.content, phone: '911' } };
    expect(html(page(short))).not.toContain('tel:');
    const empty = { ...h, content: { ...h.content, hours: [], address: '', phone: '', note: '' } };
    expect(html(page(empty))).not.toContain('<section');
  });

  it('logos use the name as the picture’s text, and show the name when there is no logo', () => {
    const l = newSection(SECTION_DEFS.features, 'logos');
    l.content.items = [
      { title: 'Valley Farms', text: '', image: '/api/images/logo-a.png', link: { label: '', href: 'https://example.com' } },
      { title: 'Mill & Co', text: '', image: '', link: { label: '', href: '' } },
    ];
    const out = html(page(l));
    expect(out).toContain('alt="Valley Farms"');
    expect(out).toContain('href="https://example.com"');
    expect(out).toContain('Mill &amp; Co');
  });
});
