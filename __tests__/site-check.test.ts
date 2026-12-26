import { describe, it, expect } from 'vitest';
import { findSiteIssues } from '@/lib/site-check';
import { newSection } from '@/lib/builder/ops';
import { SECTION_DEFS } from '@/components/site-sections/defs';
import type { Section } from '@/lib/builder/types';

const origin = 'https://example.test';
const known = new Set(['/', '/maker', '/about-our-work']);
const redirects = new Set(['/old-page']);
const menu = { header: [], footer: { heading: '', items: [], tagline: '' } };
const make = (key: string, name: string, path: string, sections: Section[], description = '') => ({
  info: { key, name, path, description, searchTitle: '', shareImage: '', noindex: false },
  doc: { version: 1 as const, sections },
});
const home = (...sections: Section[]) => make('home', 'Home', '/', sections, 'Small repairs.');
const maker = (...sections: Section[]) => make('maker', 'About', '/maker', sections, 'Small repairs.');
function hours(address: string, phone: string, days: string, time: string) {
  const section = newSection(SECTION_DEFS.hours);
  section.content = { title: 'Our hours', address, phone, hours: [{ days, time }] };
  return section;
}

describe('Check site', () => {
  it('flags a missing or unpublished page from navigation, buttons and rich text', () => {
    const text = newSection(SECTION_DEFS.text);
    text.content.body = '[Upcoming event](/future-page#schedule) and [Our site](https://example.test/about-our-work).';
    const hero = newSection(SECTION_DEFS.hero);
    hero.content.primary = { label: 'Old page', href: '/old-page' };
    hero.content.secondary = { label: 'Reach us', href: '/missing-page' };
    const hidden = { ...hero, hidden: true, content: { ...hero.content, primary: { label: 'Draft', href: '/hidden-link' } } };
    const report = findSiteIssues([home(text, hero, hidden)], {
      ...menu,
      header: [
        { label: 'Missing', href: '/future-page' },
        { label: 'Open shop route', href: '/cart' },
        { label: 'External', href: 'https://example.com/gone' },
      ],
    }, known, redirects, origin);

    expect(report).toMatchObject([
      { title: 'Header has a link to /future-page', pages: [{ href: '/admin/pages/home?panel=menus' }] },
      { title: 'Home links to a missing or unpublished page', detail: expect.stringContaining('/future-page, /missing-page') },
    ]);
  });

  it('finds day-level conflicts and duplicate metadata without flagging differently formatted equivalent facts', () => {
    const first = home(hours('10 Main St, Chico', '+1 (530) 555-0100', 'Mon - Fri', '9 am – 5 pm'));
    const same = maker(hours('10 Main St. Chico', '530-555-0100', 'Weekdays', '09:00–17:00'));
    const ok = findSiteIssues([first, same], menu, known, redirects, origin);
    expect(ok.map((finding) => finding.title)).toEqual(['Repeated search description']);

    const different = maker(hours('12 Main St, Chico', '530-555-0120', 'Monday', '10 am – 5 pm'));
    const result = findSiteIssues([first, different], menu, known, redirects, origin);
    expect(result[0]).toMatchObject({
      priority: 'review',
      detail: expect.stringContaining('different opening hours for Monday, different addresses, and different phone numbers'),
      pages: [{ name: 'Home', href: '/admin/pages/home' }, { name: 'About', href: '/admin/pages/maker' }],
    });
    expect(result[1].pages).toEqual([
      { name: 'Home', href: '/admin/pages/home?panel=settings' },
      { name: 'About', href: '/admin/pages/maker?panel=settings' },
    ]);
  });

  it('keeps findings from the existing page checks and links to the right editor panel', () => {
    const image = newSection(SECTION_DEFS.photo);
    image.content.image = '/templates/photos/bagels.webp';
    image.content.imageAlt = '';
    expect(findSiteIssues([home(image)], menu, known, redirects, origin)[0]).toMatchObject({
      priority: 'fix',
      detail: expect.stringContaining('has no description'),
      pages: [{ href: '/admin/pages/home?panel=checks' }],
    });
  });
});
