// The page editor everyone opens (2026-12-21): top bar, panel buttons, one panel at a time and the page itself, on the
// same draft and handlers as Guided, Full canvas and Advanced. Source-level and renderToStaticMarkup checks.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRef } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import EditorMode from '@/components/builder/EditorMode';
import { DesignerBar, DesignerRail, EditorToast } from '@/components/builder/DesignerBar';
import { EDITOR_VIEW_KEY, rememberView, rememberedView } from '@/components/builder/editor-shell';
import PublishDialog from '@/components/builder/PublishDialog';
import { SECTION_DEFS } from '@/components/site-sections/defs';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
const editor = read('components/builder/Editor.tsx');
const editorCss = read('components/builder/Editor.module.css');
const modeCss = read('components/builder/EditorMode.module.css');
const shellCss = read('components/builder/DesignerShell.module.css');

afterEach(() => vi.unstubAllGlobals());

const page = read('app/(admin)/admin/pages/[key]/page.tsx');

describe('the page editor opens for everyone; another way of editing is remembered per browser, never throwing', () => {
  it('keeps and forgets an explicit choice', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
      },
    });
    expect(rememberedView()).toBeNull();
    for (const view of ['guided', 'page', 'advanced'] as const) {
      rememberView(view);
      expect(store.get(EDITOR_VIEW_KEY)).toBe(view);
      expect(rememberedView()).toBe(view);
    }
    rememberView('designer');
    expect(store.has(EDITOR_VIEW_KEY)).toBe(false);
    expect(rememberedView()).toBeNull();
    // Something else under that name is not a view.
    store.set(EDITOR_VIEW_KEY, 'other');
    expect(rememberedView()).toBeNull();
  });
  it('works without storage (blocked, private window)', () => {
    const boom = () => {
      throw new Error('blocked');
    };
    vi.stubGlobal('window', { localStorage: { getItem: boom, setItem: boom, removeItem: boom } });
    expect(rememberedView()).toBeNull();
    expect(() => rememberView('advanced')).not.toThrow();
    expect(() => rememberView('designer')).not.toThrow();
  });
});

describe('the way back from the other views', () => {
  const render = (current: Parameters<typeof EditorMode>[0]['current']) =>
    renderToStaticMarkup(<EditorMode controls={createRef()} name="Home" publication="Published" current={current} choose={() => {}} />);

  it('comes first, before Guided, Full canvas and Advanced, with its hint', () => {
    const html = render('guided');
    const order = ['designer', 'guided', 'page', 'advanced'].map((id) => html.indexOf(`data-view="${id}"`));
    expect(order.every((i, n) => i > 0 && (n === 0 || i > order[n - 1]))).toBe(true);
    expect(html).toMatch(/aria-label="Page editor"/);
    expect(html).toContain('Usual');
    expect(html).toContain('<small>Published</small>');
  });
  it('marks the current view in words (aria-current), not by colour alone', () => {
    const html = render('guided');
    expect(html).toMatch(/<strong aria-current="true" tabindex="-1" data-view="guided">Guided/);
    expect(html).not.toMatch(/<button[^>]*data-view="guided"/);
  });
  it('is in one row with the three views at every width: a second row took the page’s place on a phone', () => {
    expect(modeCss).toMatch(/\.views \{[^}]*grid-template-columns:repeat\(4,minmax\(0,1fr\)\)/);
    expect(modeCss).not.toContain('data-view=designer');
    expect(modeCss).not.toContain('display:none');
  });
});

describe('the page editor’s bar and panel buttons', () => {
  const bar = (extra: Partial<Parameters<typeof DesignerBar>[0]> = {}) =>
    renderToStaticMarkup(
      <DesignerBar backLabel="Exit" onBack={() => {}} pageName="Home" openPages={() => {}} pagesOpen={false} status="Saved. Only you can see it"
        phone={false} setPhone={() => {}} previewing={false} setPreviewing={() => {}} undo={() => {}}
        publishLabel="Publish" canPublish publishing={false} publish={() => {}} more={[]} {...extra} />
    );

  it('has the way out, the page and its state, both sizes, Undo and Redo, Preview, Publish and More', () => {
    const html = bar();
    expect(html).toContain('<span>Exit</span>');
    expect(html).toContain('aria-label="Home, change to another page"');
    expect(html).toMatch(/role="status" aria-live="polite"[^>]*>Saved\. Only you can see it</);
    expect(html).toMatch(/aria-pressed="true"[^>]*>.*?Computer<\/button>/);
    expect(html).toMatch(/aria-pressed="false"[^>]*>.*?Phone<\/button>/);
    expect(html).toContain('<span>Undo</span>');
    // Redo only once there is something to do again.
    expect(html).not.toContain('aria-label="Redo"');
    expect(bar({ redo: () => {} })).toContain('aria-label="Redo"');
    expect(html).toContain('<span>Preview</span>');
    expect(html).toContain('<span>Publish<small> to my site</small></span></button>');
    expect(html).toContain('aria-label="More"');
    expect(html).not.toContain('Try saving again');
  });
  it('offers Try saving again when a save failed, with the whole message', () => {
    const html = bar({ retry: () => {}, tone: 'error', status: 'Not saved yet. Your changes are still here.' });
    expect(html).toContain('Try saving again');
    expect(html).toMatch(/data-tone="error" data-long="true"[^>]*>Not saved yet\./);
  });
  it('keeps Publish answering with nothing to publish, only quieter, and stops it while one is on its way', () => {
    expect(bar()).not.toContain('data-quiet');
    expect(bar({ canPublish: false })).toMatch(/<button[^>]*data-quiet="true"[^>]*><span>Publish<small> to my site<\/small><\/span><\/button>/);
    expect(bar({ canPublish: false })).not.toMatch(/disabled=""[^>]*><span>Publish<small> to my site<\/small><\/span><\/button>/);
    expect(bar({ publishing: true })).toMatch(/<button[^>]*disabled=""[^>]*><span>Publish<small> to my site<\/small><\/span><\/button>/);
  });
  it('says so once all of it is on the site', () => {
    expect(bar({ canPublish: false, published: true })).toContain('<span>Published</span>');
    // Visitors can't come in yet: "Published" would say they can.
    expect(bar({ canPublish: false, published: true, closed: 'ask' })).toContain('<span>Open my site<small> to everyone</small></span>');
    expect(bar({ canPublish: false, published: true, closed: 'wait' })).toContain('Nothing new<small> to publish</small>');
    expect(bar({ canPublish: false, published: true, closed: 'wait' })).not.toContain('Published');
    expect(bar({ canPublish: false, published: true })).not.toContain('to my site');
  });
  it('puts the tools away in Preview: only the way back, the sizes and Publish', () => {
    const html = bar({ previewing: true });
    expect(html).toContain('Back to editing');
    expect(html).toContain('This is how your page will look');
    for (const gone of ['Undo', 'More', '<span>Preview</span>', 'Exit']) expect(html).not.toContain(gone);
  });
  it('draws the panel buttons with words, the open one pressed, and says when a new look is not on the site yet', () => {
    const html = renderToStaticMarkup(
      <DesignerRail items={[{ id: 'add', label: 'Add' }, { id: 'sections', label: 'Sections' }, { id: 'looks', label: 'Colors', dot: true }]}
        pressed={(id) => id === 'sections'} choose={() => {}} />
    );
    expect(html).toContain('aria-label="Change your page"');
    expect(html).toMatch(/data-rail="sections"[^>]*aria-pressed="true"[^>]*>.*Sections/);
    expect(html).toContain('sr-only');
  });
  it('lays out panel buttons, panel, page and settings in its own grid, and keeps 44px targets', () => {
    expect(editorCss).toMatch(/\.editor\[data-designer\] \{[^}]*grid-template-columns: 92px var\(--pw\) minmax\(0, 1fr\) var\(--sw\)/);
    expect(shellCss).toMatch(/\.icon \{[^}]*width: 4[4-8]px;[^}]*height: 4[4-8]px/);
    expect(shellCss).toMatch(/\.back, \.undo, \.ghost, \.primary \{[^}]*min-height: 48px/);
  });
  it('says what a change did, with a way back when there is one', () => {
    const undo = renderToStaticMarkup(<EditorToast text="Section deleted." undo={() => {}} close={() => {}} />);
    expect(undo).toMatch(/role="status"[^>]*>.*Section deleted\..*Undo/);
    expect(renderToStaticMarkup(<EditorToast text="Menu saved." close={() => {}} />)).not.toContain('Undo</button>');
  });
});

describe('publishing asks once, and says what happened', () => {
  type P = Parameters<typeof PublishDialog>[0];
  const dialog = (extra: Partial<P> = {}) =>
    renderToStaticMarkup(<PublishDialog open close={() => {}} pageName="Home" changed look={false} publish={() => {}} busy={false} warnings={[]} fix={() => {}} empty={false} policy={false} {...extra} />);

  it('asks before anything goes on the site', () => {
    expect(editor).toMatch(/publish=\{\(\) => \{ setDone\(null\); setPublishError\(''\); if \(canPreview\) setAsking\(true\); else void flush\(\); \}\}/);
    expect(dialog()).toContain('Publish your changes?');
  });
  it('says new colors go on every page, and offers the page without them', () => {
    const html = dialog({ look: true, publishWithoutLook: () => {} });
    expect(html).toMatch(/every page/);
    expect(html).toContain('Leave the colors as they were. Publish the rest.');
    expect(dialog()).not.toContain('Leave the colors as they were. Publish the rest.');
  });
  it('names what could be missing, and why it could not be published', () => {
    expect(dialog({ warnings: [{ id: 'a', level: 'fix', text: 'A photo has no words for people who can’t see it.' }] as P['warnings'] })).toContain('A photo has no words');
    expect(dialog({ error: 'The page changed in another tab.' })).toMatch(/<p role="alert"[^>]*>.*The page changed in another tab\..*<\/p>/);
  });
  it('ends with a link to the page itself, by its path', () => {
    const html = dialog({ done: { note: 'People who visit now see your new Home page.', href: '/' } });
    expect(html).toContain('Published! Your site is up to date');
    expect(html).toMatch(/<a [^>]*href="\/"[^>]*>[^<]*See my site/);
    expect(editor).toContain('href: props.viewLink !== false && !props.offline ? props.pagePath : null,');
  });
});

describe('the page editor reuses the editor, it does not fork it', () => {
  it('is what opens, at every width, unless another way was picked on this browser', () => {
    expect(editor).toMatch(/const \[designer, setDesigner\] = useState\(true\);/);
    expect(editor).toContain('if (other && !props.initialPanel) chooseEditorRef.current(other);');
    expect(editor).not.toContain('DESIGNER_QUERY');
  });
  it('remembers only an explicit choice and keeps focus on the chosen view', () => {
    expect(editor.match(/rememberView\(/g)).toHaveLength(1);
    expect(editor).toMatch(/function chooseEditor\(next: EditorView\) \{\s*switchingView\.current = [^\n]*\n\s*rememberView\(next\);/);
    expect(editor).toContain('}, [mode, active, designer]);');
  });
  it('keeps the page in direct editing and one copy of Ask AI', () => {
    expect(editor).toContain("const canvasMode = designerView ? (previewing ? 'preview' : comparingText ? 'guided' : 'full')");
    expect(editor.match(/ai=\{askAi\}/g)).toHaveLength(1);
    expect(editor.match(/<AskAi\b/g)).toHaveLength(1);
  });
  it('leaves to Home on a client’s site and to Pages on publiSH’s own', () => {
    expect(page).toContain("exitHref={site().showcase ? undefined : '/admin'}");
    expect(editor).toContain('onBack={() => leaveEditor(props.exitHref)}');
  });
});

describe('changing a photo and adding a section leave the page where it is', () => {
  const editor = readFileSync('components/builder/Editor.tsx', 'utf8');
  const css = readFileSync('components/builder/Editor.module.css', 'utf8');
  const canvas = readFileSync('components/builder/Canvas.tsx', 'utf8');
  it('a photo tapped on the page opens its picker alone, not the section\u2019s settings', () => {
    expect(editor).toMatch(/setRailPanel\(null\);\s*setPhotoFor\(m\.id\);/);
    expect(editor).toContain('data-unseen={photoOnly || undefined}');
    // The unseen panel takes no width: only settings that show widen the grid.
    expect(editor).toContain("data-settings={showSettings ? '' : undefined}");
    expect(css).toMatch(/\.right\[data-unseen\] \{[^}]*position: absolute;[^}]*visibility: hidden;/);
    expect(css).toMatch(/\.right\[data-unseen\] dialog\[open\] \{ visibility: visible;/);
  });
  it('a field few people need waits under More options until it is used', () => {
    const hero = SECTION_DEFS.hero.fields.find((f) => f.key === 'video');
    expect(hero?.rare).toBe(true);
    // Settled when the section is chosen, so the field stays put while somebody types in it.
    expect(editor).toMatch(/rareHeld = useMemo\([\s\S]{0,160}f\.rare && sel\?\.content\[f\.key\][\s\S]{0,160}\[sel\?\.id\]\)/);
    expect(editor).toContain('designerView && !!f.rare && !rareHeld.has(f.key)');
    expect(editor).toContain('selDef.fields.filter(waits).map(fieldOf)');
  });
  it('goes back to a new section\u2019s first line when a closing panel resizes the page, unless the person moved on', () => {
    expect(canvas).toMatch(/if \(held && performance\.now\(\) < held\.until\) toTop\(held\.id, 'instant'\)/);
    expect(canvas).toMatch(/\['wheel', 'touchstart', 'pointerdown', 'keydown'\]/);
  });
});
