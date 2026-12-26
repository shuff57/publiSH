// Pages with no moved or resized blocks must render exactly as they did before pixel layout existed
// (docs/pixel-layout-design.md). The hashes in __snapshots__ were taken from the renderer before that change.
import { createHash } from 'node:crypto';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import PageView from '@/components/site-sections/render';
import { SECTION_DEFS } from '@/components/site-sections/defs';
import { TEMPLATES, templateDoc } from '@/components/site-sections/templates';
import { sampleShopData } from '@/components/site-sections/sample-shop';
import type { Content, FieldDef, PageDoc, Section } from '@/lib/builder/types';

const PHOTO = '/templates/photos/ceramics-cups.webp';

/** A value for every field, so optional parts (photos, buttons, captions) are drawn too. */
function value(f: FieldDef, n = 1): Content[string] {
  switch (f.kind) {
    case 'text': return f.key === 'url' ? '' : `${f.label} ${n}`;
    case 'textarea':
    case 'rich': return `Some words about ${f.label.toLowerCase()} ${n}.`;
    case 'image': return PHOTO;
    case 'link': return { label: `Go ${n}`, href: '/menus' };
    case 'toggle': return true;
    case 'select': return f.options[0].value;
    case 'geo': return '39.7 -121.8 12';
    case 'area': return '10 10 20 20';
    case 'list': return Array.from({ length: Math.min(3, f.max) }, (_, i) => Object.fromEntries(f.fields.map((s) => [s.key, value(s, i + 1) as string])));
  }
}

const shop = () => sampleShopData(TEMPLATES.find((t) => sampleShopData(t.key, 'Corner Bakery').view)!.key, 'Corner Bakery');
const hash = (doc: PageDoc, editing = false) => {
  const html = renderToStaticMarkup(<PageView doc={doc} shop={shop()} title="Page" editing={editing} />);
  expect(html).not.toMatch(/data-adj|data-block|--dx|--px-|data-adjusted/);
  return createHash('sha256').update(html).digest('hex').slice(0, 16);
};

describe('an unadjusted page renders as before', () => {
  for (const def of Object.values(SECTION_DEFS)) {
    it(def.type, () => {
      const plain: Section = { id: 's-one', type: def.type, content: def.defaults(), layout: { ...def.layout } };
      const full: Section = { id: 's-two', type: def.type, content: Object.fromEntries(def.fields.map((f) => [f.key, value(f)])), layout: { ...def.layout } };
      expect({
        plain: hash({ version: 1, sections: [plain] }),
        full: hash({ version: 1, sections: [full] }),
      }).toMatchSnapshot();
    });
  }
  for (const t of TEMPLATES) {
    it(`template ${t.key}`, () => {
      expect(hash(templateDoc(t.key, 'Corner Bakery'))).toMatchSnapshot();
    });
  }
});
