import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import Editable from '@/components/builder/Editable';
import { CanvasEditContext } from '@/components/builder/EditContext';

const words = <Editable sid="s1" path="items.2.title" value="Third" as="h3" />;

describe('which card words belong to', () => {
  it('is marked in the editor even while typing is off, so turning a section keeps every card', () => {
    const html = renderToStaticMarkup(<CanvasEditContext.Provider value={{ onEdit: () => {} }}>{words}</CanvasEditContext.Provider>);
    expect(html).toContain('data-card-index="2"');
    // Not data-item: the page editor's card handles look for that.
    expect(html).not.toContain('data-item');
  });

  it('is left off the public page', () => {
    expect(renderToStaticMarkup(words)).not.toContain('data-card-index');
  });
});
