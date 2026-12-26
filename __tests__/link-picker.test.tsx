// The "Goes to" picker for a button (components/builder/LinkField.tsx, link-target.ts) and the quiet
// "Insert my business details" control (Fields.tsx). Made-up pages and sections only.
import { readFileSync } from 'node:fs';
import { createRef } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import LinkField from '@/components/builder/LinkField';
import { Field, FactPick, type FieldEnv } from '@/components/builder/Fields';
import { buildTarget, describeTarget, parseTarget, sectionOptions } from '@/components/builder/link-target';
import type { FieldDef } from '@/lib/builder/types';

const pages = [
  { href: '/', label: 'Home' },
  { href: '/custom', label: 'Requests' },
  { href: '/contact', label: 'Contact' },
  { href: '/#menu', label: 'The menu' },
];
const sections = [
  { anchor: 'steps', label: 'How it works' },
  { anchor: '', label: 'Hero' },
  { anchor: 'faq', label: 'Questions' },
];

describe('link value round trip (the stored string never changes shape)', () => {
  const values = ['', '/', '/custom', '/contact', '/#menu', '/custom#form', '/contact#hours', '#steps', '#faq', 'tel:555 0100', 'tel:+1 (555) 010-0100', 'mailto:hi@example.com', 'mailto:hi@example.com?subject=Hello', 'https://example.com/a?b=1#c', '#studio-steps-tit', '/not-listed', '/not-listed#x', 'TEL:5550100', 'tel:', 'mailto:', '/custom#', 'plain words', 'http://old.example.com'];
  it.each(values)('keeps %j exactly', (v) => {
    expect(buildTarget(parseTarget(v, pages, sections))).toBe(v);
  });

  it('reads each kind', () => {
    expect(parseTarget('/custom', pages, sections)).toMatchObject({ kind: 'page', path: '/custom', anchor: '' });
    expect(parseTarget('/custom#form', pages, sections)).toMatchObject({ kind: 'page', path: '/custom', anchor: 'form' });
    expect(parseTarget('/#menu', pages, sections)).toMatchObject({ kind: 'page', path: '/#menu' });
    expect(parseTarget('#steps', pages, sections)).toMatchObject({ kind: 'section', anchor: 'steps' });
    expect(parseTarget('tel:555 0100', pages, sections)).toMatchObject({ kind: 'phone', text: '555 0100' });
    expect(parseTarget('mailto:hi@example.com', pages, sections)).toMatchObject({ kind: 'email', text: 'hi@example.com' });
    expect(parseTarget('https://example.com', pages, sections)).toMatchObject({ kind: 'web', text: 'https://example.com' });
  });

  it('writes each kind back the way it was stored before', () => {
    expect(buildTarget({ kind: 'page', path: '/custom', anchor: 'form', text: '' })).toBe('/custom#form');
    expect(buildTarget({ kind: 'page', path: '', anchor: 'form', text: '' })).toBe('');
    expect(buildTarget({ kind: 'section', path: '', anchor: 'faq', text: '' })).toBe('#faq');
    expect(buildTarget({ kind: 'phone', path: '', anchor: '', text: '555 0100' })).toBe('tel:555 0100');
    expect(buildTarget({ kind: 'email', path: '', anchor: '', text: 'hi@example.com' })).toBe('mailto:hi@example.com');
    expect(buildTarget({ kind: 'web', path: '', anchor: '', text: 'https://example.com' })).toBe('https://example.com');
    expect(buildTarget({ kind: 'phone', path: '', anchor: '', text: '' })).toBe('');
  });

  it('keeps a value no list knows as a web address box, never lost', () => {
    expect(parseTarget('#studio-steps-tit', pages, sections)).toMatchObject({ kind: 'web', text: '#studio-steps-tit' });
    expect(parseTarget('/not-listed', pages, sections)).toMatchObject({ kind: 'web', text: '/not-listed' });
    // A link name that no section has (or a section with no link name yet) is not a section choice.
    expect(parseTarget('#hero', pages, sections).kind).toBe('web');
  });
});

describe('the target in words', () => {
  it('names the page, not the path', () => {
    expect(describeTarget('/contact', pages, sections)).toBe('Goes to the Contact page.');
    expect(describeTarget('/custom#form', pages, sections)).toBe('Goes to the Requests page, then to its “form” section.');
  });
  it('names the section, not the link name', () => {
    expect(describeTarget('#steps', pages, sections)).toBe('Goes to the “How it works” section on this page.');
  });
  it('says what phone, email and web do', () => {
    expect(describeTarget('tel:555 0100', pages, sections)).toBe('Calls 555 0100.');
    expect(describeTarget('mailto:hi@example.com', pages, sections)).toBe('Writes an email to hi@example.com.');
    expect(describeTarget('https://example.com', pages, sections)).toBe('Opens https://example.com.');
    expect(describeTarget('', pages, sections)).toMatch(/^Not set yet/);
  });
  it('tells two sections with one name apart', () => {
    const two = sectionOptions([{ anchor: 'a', label: 'Text' }, { anchor: 'b', label: 'Text' }, { anchor: 'c', label: 'Photo' }]);
    expect(two.map((s) => s.label)).toEqual(['Text (1)', 'Text (2)', 'Photo']);
  });
});

const render = (value: string) => renderToStaticMarkup(<LinkField value={value} onChange={() => {}} pages={pages} sections={sections} />);

describe('LinkField markup', () => {
  it('has a fieldset with a legend, five kinds as radios and real labels', () => {
    const html = render('/contact');
    expect(html).toMatch(/^<fieldset[^>]*>\s*<legend[^>]*>Goes to<\/legend>/);
    for (const k of ['A page on this site', 'A section on this page', 'A phone number', 'An email address', 'A web address']) expect(html).toContain(`<span>${k}</span>`);
    expect(html.match(/type="radio"/g)).toHaveLength(5);
    // Every label points at a control that exists.
    for (const m of html.matchAll(/<label[^>]*for="([^"]+)"/g)) expect(html).toContain(`id="${m[1]}"`);
  });

  it('lists pages by name, with the path only as the stored value', () => {
    const html = render('/contact');
    expect(html).toContain('>Requests</option>');
    expect(html).toContain('>Contact</option>');
    expect(html).toContain('>The menu</option>');
    expect(html).not.toMatch(/>\/custom</);
    expect(html).toMatch(/<option value="\/contact" selected="">Contact<\/option>/);
    expect(html).toContain('Goes to the Contact page.');
  });

  it('lists this page’s sections by name and marks one without a link name', () => {
    const html = render('#steps');
    expect(html).toMatch(/<option value="steps" selected="">How it works<\/option>/);
    expect(html).toContain('>Questions</option>');
    expect(html).toMatch(/<option value="" disabled="">Hero \(give it a link name first\)<\/option>/);
    expect(html).not.toMatch(/>#?steps</);
    expect(html).toContain('Goes to the “How it works” section on this page.');
  });

  it('shows a phone box, an email box and a web box for their values', () => {
    const phone = render('tel:555 0100');
    expect(phone).toContain('type="tel"');
    expect(phone).toContain('value="555 0100"');
    const email = render('mailto:hi@example.com');
    expect(email).toContain('value="hi@example.com"');
    expect(email).toContain('>Email address</label>');
    const web = render('https://example.com');
    expect(web).toContain('value="https://example.com"');
    expect(web).toContain('>Web address</label>');
  });

  it('shows an unknown value as typed, in the web address box', () => {
    const html = render('#studio-steps-tit');
    expect(html).toMatch(/<input[^>]*value="#studio-steps-tit"/);
    expect(html).toMatch(/<input[^>]*checked=""[^>]*value="web"/);
    expect(html).toContain('Goes to #studio-steps-tit.');
  });

  it('says what is wrong with a value that cannot be saved', () => {
    expect(render('tel:12')).toContain('A phone number uses digits');
    expect(render('mailto:nobody')).toContain('name@example.com');
    expect(render('example.com')).toContain('Start a web address with https://');
    expect(render('/contact')).not.toContain('Start a web address');
  });

  it('gives every choice a 44px tap target', () => {
    const css = readFileSync('components/builder/LinkField.module.css', 'utf8');
    expect(css).toMatch(/\.kind span \{[^}]*min-height: 44px/);
    expect(css).toMatch(/\.control \{[^}]*min-height: 44px/);
    expect(css).toMatch(/\.kind input:focus-visible/);
  });
});

const env = (extra: Partial<FieldEnv> = {}): FieldEnv => ({ ImageField: () => null, linkSuggestions: pages, folder: 'test', pageSections: sections, ...extra });
const linkDef: FieldDef = { kind: 'link', key: 'cta', label: 'Button' };

describe('a link field in the editor', () => {
  it('uses the picker, not a raw box with suggestions', () => {
    const html = renderToStaticMarkup(<Field def={linkDef} value={{ label: 'Ask us', href: '/custom#form' }} onChange={() => {}} env={env()} />);
    expect(html).toContain('>Words</label>');
    expect(html).toContain('value="Ask us"');
    expect(html).toContain('>Goes to</legend>');
    expect(html).toContain('Goes to the Requests page, then to its “form” section.');
    expect(html).not.toContain('<datalist');
    expect(html).not.toContain('placeholder="/custom"');
  });

  it('keeps a saved value nobody listed', () => {
    const html = renderToStaticMarkup(<Field def={linkDef} value={{ label: 'Steps', href: '#studio-steps-tit' }} onChange={() => {}} env={env()} />);
    expect(html).toMatch(/<input[^>]*value="#studio-steps-tit"/);
  });

  it('gets the page’s sections from the editor', () => {
    const editor = readFileSync('components/builder/Editor.tsx', 'utf8');
    expect(editor).toContain('pageSections: pageSectionChoices(doc.sections, defs)');
  });
});

describe('Insert my business details', () => {
  const facts = [
    { key: 'phone', label: 'Phone', value: '555 0100' },
    { key: 'email', label: 'Email', value: 'hi@example.com' },
    { key: 'address', label: 'Address', value: '' },
  ];
  const textDef: FieldDef = { kind: 'text', key: 'title', label: 'Headline', max: 100 };

  it('is one quiet button per field, not a select', () => {
    const html = renderToStaticMarkup(<Field def={textDef} value="" onChange={() => {}} env={env({ facts })} />);
    expect(html).not.toContain('<select');
    expect(html).not.toContain('Insert fact');
    expect(html).toMatch(/<button[^>]*aria-expanded="false"[^>]*>Insert my business details<span[^>]*> into Headline<\/span><\/button>/);
    expect(html).not.toContain('<ul');
  });

  it('shows eight text fields with eight small buttons and no selects', () => {
    const many = Array.from({ length: 8 }, (_, i) => ({ ...textDef, key: `t${i}`, label: `Line ${i + 1}` }));
    const html = renderToStaticMarkup(<>{many.map((d) => <Field key={d.key} def={d} value="" onChange={() => {}} env={env({ facts })} />)}</>);
    expect(html.match(/Insert my business details/g)).toHaveLength(8);
    expect(html).not.toContain('<select');
  });

  it('opens a list of the same facts it always inserted', () => {
    const html = renderToStaticMarkup(<FactPick facts={facts} box={createRef()} label="Headline" onChange={() => {}} initiallyOpen />);
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('>Phone: 555 0100</button>');
    expect(html).toContain('>Email: hi@example.com</button>');
    expect(html).toContain('>Address: (empty)</button>');
  });

  it('keeps what it inserts: {key} at the cursor, with a field-specific no-room message before offering a preview', () => {
    const src = readFileSync('components/builder/Fields.tsx', 'utf8');
    expect(src).toContain('const token = `{${key}}`;');
    expect(src).toContain('Shorten ${label} to make room for this detail.');
    expect(src.indexOf('next.length > el.maxLength')).toBeLessThan(src.indexOf('setPreview({ next, replaced:'));
    expect(src).toContain("e.key === 'Escape'");
  });

  it('is not offered in a web address box or a data template', () => {
    const url = renderToStaticMarkup(<Field def={{ kind: 'text', key: 'url', label: 'Address', max: 100 }} value="" onChange={() => {}} env={env({ facts })} />);
    expect(url).not.toContain('Insert my business details');
    const tmpl = renderToStaticMarkup(<Field def={{ kind: 'text', key: 'href', label: 'Goes to', max: 100, notWords: true }} value="" onChange={() => {}} env={env({ facts })} />);
    expect(tmpl).not.toContain('Insert my business details');
  });
});
