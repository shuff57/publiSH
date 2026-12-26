import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { duplicateSection, newSection, setPath } from '@/lib/builder/ops';
import { allowedOn, validateDoc } from '@/lib/builder/validate';
import { EditContext } from '@/components/builder/EditContext';
import { SECTION_DEFS } from '@/components/site-sections/defs';
import { eraseBoardStrokes, formatBoardDrawing, readBoardDrawing } from '@/components/site-sections/board-ink';
import PageView from '@/components/site-sections/render';
import { sampleShopData } from '@/components/site-sections/sample-shop';
import { IMAGE_URL } from '@/lib/catalog-validate';

const strict = { strict: true, isImageUrl: (url: string) => IMAGE_URL.test(url) };
const shop = sampleShopData('bakery', 'A bakery');

describe('movable board section', () => {
  it.each([
    [undefined, 'whiteboard'],
    ['chalkboard', 'chalkboard'],
    ['corkboard', 'corkboard'],
  ])('publishes the %s starter with its edited note and position', (starter, material) => {
    const def = SECTION_DEFS.movableBoard;
    expect(allowedOn(def, 'page')).toBe(true);
    expect(allowedOn(def, 'maker')).toBe(true);
    const section = newSection(def, starter);
    section.content = setPath(section.content, 'pieces.2.text', 'A note from the editor');
    section.content = setPath(section.content, 'pieces.2.position', '25 65');
    const result = validateDoc({ version: 1, sections: [section] }, SECTION_DEFS, strict);
    if (!result.ok) throw new Error(result.error);
    const render = (editing: boolean) => renderToStaticMarkup(
      <PageView doc={result.value} shop={shop} title="Board page" editing={editing} />,
    );
    const published = render(false);
    expect(published).toContain(`data-material="${material}"`);
    expect(published).toContain('data-board-piece="piece-2" data-kind="note" data-note-tools="true" style="--piece-x:25%;--piece-y:65%');
    expect(published).toContain('A note from the editor');
    expect(published).toContain('aria-label="Board tools"');
    expect(published.match(/<h1\b/g)).toHaveLength(1);
    expect(render(true)).not.toContain('aria-label="Board tools"');
  });

  it('starts a classroom lesson with a movable worked example and editable prompts', () => {
    const section = newSection(SECTION_DEFS.movableBoard, 'classroom');
    const result = validateDoc({ version: 1, sections: [section] }, SECTION_DEFS, strict);
    if (!result.ok) throw new Error(result.error);
    const html = renderToStaticMarkup(<PageView doc={result.value} shop={shop} title="Board page" />);
    expect(html).toContain('Same fraction');
    expect(html).toContain('/templates/boards/fraction-bars.svg');
    expect(html).toContain('aria-label="Move Worked example: one half equals two fourths"');
    expect(html).toContain('aria-label="Sticky note 2"');
    expect(html).toContain('How would you show the same amount with six equal pieces?');
  });

  it.each([
    ['visitorDrawing', 'Draw</button>'],
    ['visitorNotes', 'Add note</button>'],
    ['visitorMovement', 'aria-label="Move sticky note 1"'],
  ])('disables only the requested visitor tools for %s', (key, hiddenControl) => {
    const section = newSection(SECTION_DEFS.movableBoard, 'classroom');
    section.content[key] = 'off';
    const result = validateDoc({ version: 1, sections: [section] }, SECTION_DEFS, strict);
    if (!result.ok) throw new Error(result.error);
    const html = renderToStaticMarkup(<PageView doc={result.value} shop={shop} title="Board page" />);
    for (const control of ['Draw</button>', 'Add note</button>', 'aria-label="Move sticky note 1"']) {
      expect(html.includes(control)).toBe(control !== hiddenControl);
    }
    if (key === 'visitorNotes') {
      expect(html).not.toContain('aria-label="Remove sticky note 1"');
      expect(html).not.toContain('<textarea');
    }
    if (key === 'visitorMovement') {
      expect(html).toContain('alt="Worked example: one half equals two fourths"');
      expect(html).not.toContain('Reset layout</button>');
    }
  });

  it('keeps author drawing and placement available when the visitor board is read-only', () => {
    const section = newSection(SECTION_DEFS.movableBoard, 'classroom');
    section.content = {
      ...section.content, visitorDrawing: 'off', visitorNotes: 'off', visitorMovement: 'off',
      drawing: '[[[25,50],[40,65]]]',
    };
    const result = validateDoc({ version: 1, sections: [section] }, SECTION_DEFS, strict);
    if (!result.ok) throw new Error(result.error);
    const html = renderToStaticMarkup(<PageView doc={result.value} shop={shop} title="Board page" />);
    expect(html).not.toContain('aria-label="Board tools"');
    expect(html).toContain('points="25,50 40,65"');

    const editor = renderToStaticMarkup(
      <EditContext.Provider value={{ onEdit: () => {} }}>
        <PageView doc={result.value} shop={shop} title="Board page" editing />
      </EditContext.Provider>,
    );
    expect(editor).toContain('Draw</button>');
    expect(editor).toContain('aria-label="Move sticky note 1"');
    expect(editor).toContain('data-part="pieces.text"');
  });

  it('keeps the author drawing through publishing and duplication, and exposes drawing tools in the editor', () => {
    const section = newSection(SECTION_DEFS.movableBoard, 'chalkboard');
    const drawing = '[[[25,50],[40,65]],{"points":[[100,200]],"color":"purple","size":"bold"}]';
    section.content = setPath(section.content, 'drawing', drawing);
    const { doc } = duplicateSection({ version: 1, sections: [section] }, section.id);
    const result = validateDoc(doc, SECTION_DEFS, strict);
    if (!result.ok) throw new Error(result.error);
    expect(result.value.sections.map((sec) => sec.content.drawing)).toEqual([drawing, drawing]);

    const published = renderToStaticMarkup(<PageView doc={result.value} shop={shop} title="Board page" />);
    expect(published.match(/data-authored-ink=/g)).toHaveLength(2);
    expect(published).toContain('points="25,50 40,65"');
    expect(published).toContain('points="100,200 100.01,200" data-pen-color="purple" stroke-width="7"');

    const editor = renderToStaticMarkup(
      <EditContext.Provider value={{ onEdit: () => {} }}>
        <PageView doc={result.value} shop={shop} title="Board page" editing />
      </EditContext.Provider>,
    );
    expect(editor).toContain('Draw</button>');
    expect(editor).toContain('Undo stroke</button>');
  });

  it('accepts a legacy board without a drawing and rejects invalid coordinates before saving', () => {
    const section = newSection(SECTION_DEFS.movableBoard);
    delete section.content.drawing;
    delete section.content.visitorDrawing;
    delete section.content.visitorNotes;
    delete section.content.visitorMovement;
    const doc = { version: 1, sections: [section] };
    const legacy = validateDoc(doc, SECTION_DEFS, strict);
    if (!legacy.ok) throw new Error(legacy.error);
    expect(legacy.value.sections[0].content.drawing).toBe('');
    expect(legacy.value.sections[0].content).toMatchObject({ visitorDrawing: 'on', visitorNotes: 'on', visitorMovement: 'on' });

    section.content.drawing = '[[[1001,30]]]';
    expect(validateDoc(doc, SECTION_DEFS, { ...strict, strict: false })).toMatchObject({ ok: false, error: expect.stringContaining('board drawing is invalid') });
    section.content.drawing = '[{"points":[[25,50]],"color":"url(#pattern)","size":"bold"}]';
    expect(validateDoc(doc, SECTION_DEFS, strict).ok).toBe(false);
  });

  it('cuts across the middle of a line and keeps both fragments and nearby marks', () => {
    const stored = '[{"points":[[200,300],[400,300],[600,300],[800,300]],"color":"purple","size":"bold"},[[500,400]]]';
    const ink = readBoardDrawing(stored)!;
    expect(ink[1]).toMatchObject({ color: 'ink', size: 'medium' });
    const remaining = eraseBoardStrokes(ink, [500, 260], [500, 340], [.4, 1]);
    expect(remaining).toEqual([
      { ...ink[0], points: [[200, 300], [400, 300], [469, 300]] },
      { ...ink[0], points: [[531, 300], [600, 300], [800, 300]] },
      ink[1],
    ]);
    expect(readBoardDrawing(formatBoardDrawing(remaining))).toEqual(remaining);
    expect(eraseBoardStrokes(remaining, [515, 400], [515, 400], [.4, 1])).toEqual(remaining.slice(0, 2));
    expect(eraseBoardStrokes(remaining, [550, 400], [550, 400], [.4, 1])).toBe(remaining);
  });

  it('trims the end of an older line with a tap and removes marks completely covered by a swipe', () => {
    const ink = readBoardDrawing('[[[200,300],[500,300]],[[500,320]]]')!;
    const result = eraseBoardStrokes(ink, [200, 300], [200, 300], [1, 1]);
    expect(result).toEqual([{ ...ink[0], points: [[211, 300], [500, 300]] }, ink[1]]);
    expect(eraseBoardStrokes(result, [200, 300], [500, 300], [1, 1])).toEqual([ink[1]]);
  });
});
