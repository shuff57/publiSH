// What a new site says before its owner writes a word: every template and built-in page is in the visitor's voice, never a
// note to the owner, and nothing about somebody else's trade. A site with classes points at them.
import { describe, expect, it } from 'vitest';
import { TEMPLATES, templateDoc, withClasses } from '@/components/site-sections/templates';
import { STARTERS, starterDoc, storyDefault, untouchedMaker } from '@/components/site-sections/defaults';
import { SAMPLE_MAKER } from '@/lib/maker';

/** Every string a visitor could read in a page. */
const words = (v: unknown): string[] => (typeof v === 'string' ? [v] : Array.isArray(v) ? v.flatMap(words) : v && typeof v === 'object' ? Object.values(v).flatMap(words) : []);
/** How the notes to the owner used to start. */
const NOTE = /(^|[.!?] )(Say|Write the|Tell people|Replace this|Describe (?:it|the)|Name a|Add your own|Click any)\b/;

describe('template words', () => {
  it.each(TEMPLATES.map((t) => t.key))('%s speaks to the visitor, not the owner', (key) => {
    expect(words(templateDoc(key, 'Juniper')).filter((w) => NOTE.test(w))).toEqual([]);
  });

  it('new pages start in the visitor’s voice too (the plain-text and blank ones are for writing in)', () => {
    for (const s of STARTERS.filter((x) => x.key !== 'legal' && x.key !== 'blank')) expect(words(starterDoc('A page', s.key)).filter((w) => NOTE.test(w)), s.key).toEqual([]);
  });

  it('an unwritten story is plain and true of any business; a written one is left alone', () => {
    expect(untouchedMaker(SAMPLE_MAKER)).toBe(true);
    expect(untouchedMaker({ ...SAMPLE_MAKER, story: ['We began in 2019.'] })).toBe(false);
    expect(untouchedMaker({ ...SAMPLE_MAKER, portrait: '/api/images/me.webp' })).toBe(false);
    const doc = storyDefault({ name: 'Juniper', next: { label: 'Shop', href: '/' } });
    expect(words(doc).join(' ')).not.toMatch(/print|placeholder|bespoke|menu/i);
    expect(doc.sections[1].content).toMatchObject({ primary: { label: 'Shop', href: '/' }, secondary: { href: '/custom#form' } });
    // Nothing to sell or book: one button, to write.
    expect(storyDefault({ name: 'Juniper' }).sections[1].content).toMatchObject({ primary: { href: '/custom#form' }, secondary: { label: '', href: '' } });
  });
});

describe('a template on a site with classes', () => {
  it('opens the real classes from its buttons and lists them right after the part about them', () => {
    const doc = withClasses(templateDoc('candles', 'Juniper'));
    const types = doc.sections.map((s) => s.id);
    expect(types.indexOf('classes-next')).toBe(types.indexOf('candle-class') + 1);
    expect(doc.sections[0].content.secondary).toEqual({ label: 'Book a class', href: '/classes' });
    expect(doc.sections.find((s) => s.id === 'candle-class')!.content.link).toEqual({ label: 'Book a class', href: '/classes' });
    // The order button still asks by message.
    expect(doc.sections.find((s) => s.id === 'candle-cta')!.content.primary).toMatchObject({ href: '/custom#form' });
  });

  it('adds one classes list to any template, and never a second', () => {
    for (const t of TEMPLATES) expect(withClasses(withClasses(templateDoc(t.key, 'X'))).sections.filter((s) => s.type === 'classes'), t.key).toHaveLength(1);
  });
});
