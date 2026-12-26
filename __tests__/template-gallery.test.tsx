// The Templates gallery: a "Kind of business" picker in place of filter chips, and a few templates at a time, also
// inside the page editor, whose panels otherwise show every choice at once (ShowAllChoices).
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { ShowAllChoices } from '@/components/admin-ui/Choices';
import TemplateGallery, { type GalleryTemplate } from '@/components/builder/TemplateGallery';

const templates: GalleryTemplate[] = ['One', 'Two', 'Three', 'Four', 'Five'].map((label, i) => ({
  key: label.toLowerCase(), label, description: `Words about ${label}`, category: i < 4 ? 'food' : 'craft', preview: '/x.webp',
  doc: { version: 1, sections: [] },
}));
const categories = [{ key: 'food', label: 'Food and drink' }, { key: 'craft', label: 'Makers' }, { key: 'empty', label: 'Nothing here' }];

it('asks the kind of business and shows three templates at a time', () => {
  const out = renderToStaticMarkup(
    <ShowAllChoices.Provider value>
      <TemplateGallery templates={templates} categories={categories} previewUrl={() => ''} onUse={() => {}} onClose={() => {}} />
    </ShowAllChoices.Provider>
  );
  expect(out).toContain('Kind of business');
  expect(out).toContain('All templates');
  expect(out).not.toContain('aria-label="Kinds of business"');
  expect(out.match(/<li/g)).toHaveLength(3);
  expect(out).toContain('1–3 of 5');
  expect(out).toContain('aria-label="Next templates"');
  expect(out).not.toContain('Words about Four');
});
