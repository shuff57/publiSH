// "Move and resize" in the editor's own parts: how it starts and ends, the position panel, and that the other three views
// never turn it on. Markup and source checks, like __tests__/editor-designer.test.tsx.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DesignerBar } from '@/components/builder/DesignerBar';
import { PositionPanel } from '@/components/builder/PositionPanel';
import type { BlockReport } from '@/components/builder/Arrange';
import type { Section } from '@/lib/builder/types';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');

const section: Section = { id: 'hero0001', type: 'hero', content: { title: 'Words' }, layout: {} };
const block: BlockReport = { sid: 'hero0001', path: 'title', label: 'Heading', x: 12, y: 40, w: 300, h: 80, adjusted: false };
const panel = (extra: Partial<Parameters<typeof PositionPanel>[0]> = {}) =>
  renderToStaticMarkup(<PositionPanel section={section} device="desktop" block={block} adjustable command={() => {}} {...extra} />);
const button = (html: string, name: string) => html.match(new RegExp(`<button[^>]*>${name}</button>`))?.[0] ?? '';

describe('Move and resize', () => {
  const editor = read('components/builder/Editor.tsx');
  const more = [{ label: 'Move and resize things freely', onSelect: () => {} }];
  const bar = (extra: Partial<Parameters<typeof DesignerBar>[0]> = {}) =>
    renderToStaticMarkup(
      <DesignerBar backLabel="Exit" onBack={() => {}} pageName="Home" pagesOpen={false} status="" phone={false} setPhone={() => {}} previewing={false} setPreviewing={() => {}}
        publishLabel="Publish" canPublish={false} publishing={false} publish={() => {}} more={more} {...extra} />
    );

  it('waits in the More menu, not in the way on the bar', () => {
    expect(bar()).not.toContain('Move and resize');
    expect(editor).toMatch(/label: 'Move and resize things freely',[^\n]*onSelect: \(\) => \{ setArrange\(true\);/);
  });

  it('says it is on, with a named way to finish', () => {
    expect(editor).toMatch(/\{arranging && \(\s*<div className=\{panelCss\.arranging\} role="note">\s*<span>Drag anything to move it\.[^<]*<\/span>\s*<button type="button" onClick=\{\(\) => setArrange\(false\)\}>Done<\/button>/);
  });

  it('is wired to the page editor alone, and never stays on in Preview or another view', () => {
    expect(editor).toContain("const arranging = designerView && arrange && canvasMode === 'full' && !shownInstead;");
    // Guided has no toggle and no panel; Full canvas and Advanced draw no such bar.
    expect(read('components/builder/SimpleEditor.tsx')).not.toMatch(/PositionPanel|setArranging|type: 'arrange'/);
    expect(editor.match(/setArrange\(true\)/g)).toHaveLength(1);
    expect(editor).toMatch(/setPreviewing=\{\(on\) => \{[\s\S]{0,700}?setPreviewing\(on\);\s+setArrange\(false\);/);
  });
});

describe('the position panel', () => {
  it('names the layout being changed and shows the block in pixels', () => {
    const html = panel();
    expect(html).toContain('<strong>computer layout</strong>');
    expect(html).toContain('The phone layout stays as it is.');
    for (const [label, value] of [['X (from left)', 12], ['Y (from top)', 40], ['Width', 300], ['Height', 80]] as const) {
      expect(html).toContain(`>${label}</label>`);
      expect(html).toContain(`value="${value}"`);
    }
    expect(panel({ device: 'phone' })).toContain('<strong>phone layout</strong>');
  });

  it('offers the resets only when there is something to reset', () => {
    expect(button(panel(), 'Reset to preset')).toContain('disabled');
    expect(button(panel(), 'Reset section to preset')).toContain('disabled');
    const moved: Section = { ...section, adjust: { desktop: { blocks: { title: { y: 4 } } } } };
    const html = panel({ section: moved, block: { ...block, adjusted: true } });
    expect(button(html, 'Reset to preset')).not.toContain('disabled');
    expect(button(html, 'Reset section to preset')).not.toContain('disabled');
    // A change to the computer layout is nothing to reset on the phone.
    expect(button(panel({ section: moved, device: 'phone' }), 'Reset section to preset')).toContain('disabled');
  });

  it('says what to do with nothing chosen, and when there is nothing to move', () => {
    expect(panel({ block: null })).toContain('Tap a heading, photo, button or card');
    expect(panel({ adjustable: false })).toContain('This section stays where the preset puts it.');
    expect(panel({ device: null })).toContain('visitors see the preset layout');
  });
});
