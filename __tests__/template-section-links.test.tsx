import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { buildTarget, describeTarget, pageSectionChoices, parseTarget } from '@/components/builder/link-target';
import LinkField from '@/components/builder/LinkField';
import { SECTION_DEFS } from '@/components/site-sections/defs';
import PageView from '@/components/site-sections/render';
import { sampleShopData } from '@/components/site-sections/sample-shop';
import { EDITOR_TEMPLATES, templateDoc } from '@/components/site-sections/templates';

const choices = (doc: ReturnType<typeof templateDoc>) => pageSectionChoices(doc.sections, SECTION_DEFS);
const render = (doc: ReturnType<typeof templateDoc>, value = '#studio-steps-title') =>
  renderToStaticMarkup(<LinkField value={value} pages={[]} sections={choices(doc)} onChange={() => {}} />);
const studio = () => templateDoc('studio', 'Test studio');

describe('template links to section headings', () => {
  it('uses the heading in the picker and description, retaining the saved link', () => {
    const doc = studio();
    const html = render(doc);
    expect(html).toContain('value="studio-steps-title" selected="">How it works</option>');
    expect(html).toContain('Goes to the “How it works” section on this page.');
    expect(html).not.toContain('value="#studio-steps-title"');
    doc.sections[1].content.title = 'Our process';
    doc.sections[1].anchor = 'steps';
    expect(render(doc)).toContain('value="studio-steps-title" selected="">Our process</option>');
    expect(render(doc, '#steps')).toContain('value="steps" selected="">Our process</option>');
    expect(choices(doc)[1].anchor).toBe('steps');
  });

  it('keeps unrecognised links editable and gives owner-defined link names priority', () => {
    const doc = studio();
    expect(render(doc, '#studio-steps-tit')).toContain('value="#studio-steps-tit"');
    doc.sections[1].hidden = true;
    expect(render(doc)).toContain('value="#studio-steps-title"');
    doc.sections[1].hidden = false;
    doc.sections[1].content.title = '';
    expect(render(doc)).toContain('value="#studio-steps-title"');
    doc.sections[1].content.title = 'Our process';
    doc.sections[2].anchor = 'studio-steps-title';
    expect(render(doc)).toContain('value="studio-steps-title" selected="">The person behind it</option>');
    const page = renderToStaticMarkup(<PageView doc={doc} shop={sampleShopData('studio', 'Studio')} title="Home" />);
    expect(page.match(/id="studio-steps-title"/g)).toHaveLength(1);
  });

  it('checks the actual link targets and labels across every design, including art studies', () => {
    const found = new Set<string>();
    for (const t of EDITOR_TEMPLATES) {
      const doc = templateDoc(t.baseKey, 'Example', t.art);
      const hrefs = Array.from(JSON.stringify(doc.sections).matchAll(/"href":"(#[^"]+-title)"/g), m => m[1]);
      if (!hrefs.length) continue;
      const page = renderToStaticMarkup(<PageView doc={doc} shop={sampleShopData(t.baseKey, 'Example')} title="Home" />);
      for (const href of hrefs) {
        const sections = choices(doc);
        const parts = parseTarget(href, [], sections);
        expect(parts.kind, t.key + ' ' + href).toBe('section');
        expect(buildTarget(parts)).toBe(href);
        expect(describeTarget(href, [], sections)).not.toContain(href.slice(1));
        expect(page.split('id="' + href.slice(1) + '"'), t.key + ' ' + href).toHaveLength(2);
        found.add(href);
      }
    }
    for (const id of ['studio-steps', 'candle-class', 'photo-work', 'boost-give']) expect(found.has('#' + id + '-title')).toBe(true);
  });
});
