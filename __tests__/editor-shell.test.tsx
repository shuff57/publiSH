// The page editor's shell (2026-12-18 UX pass): phone hint, Style in the rail, Checks badge, "More options", Get started
// and the phone tab bar. Source-level and renderToStaticMarkup checks, because jsdom cannot start in this repo.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { MoreOptions } from '@/components/builder/WhenFields';
import GetStarted from '@/components/admin-ui/GetStarted';
import { EMPTY_PROFILE } from '@/lib/site-profile';
import SiteStyleControls from '@/components/admin-ui/SiteStyleControls';
import { CUSTOM_PALETTE, DEFAULT_THEME, PALETTES } from '@/lib/site-theme';
import { PHONE_QUERY, RAIL_PANEL_IDS, UNPUBLISHED_NOTE, badgeText, canvasWidth, fixesLabel, hasAdvancedSet } from '@/components/builder/editor-shell';
import { firstOpenGroup, nextStep, progressLine } from '@/components/admin-ui/GetStartedGuide';
import type { ChecklistStep } from '@/lib/site-profile-checklist';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
const editor = read('components/builder/Editor.tsx');
const css = read('components/builder/Editor.module.css');
vi.mock('next/navigation', () => ({ useRouter: () => ({}) }));
const pageEditor = read('components/site-sections/PageEditor.tsx');

const step = (id: ChecklistStep['id'], done: boolean, items: { done: boolean }[] = []): ChecklistStep => ({
  id,
  title: id,
  done,
  items: items.map((i, n) => ({ label: `${id} ${n}`, done: i.done })),
});

describe('1. Phone: tapping the page says where the fields are', () => {
  it('shows a one-time "Tap Edit to change this" note with an Edit button, only on a phone-width window', () => {
    expect(PHONE_QUERY).toBe('(max-width: 900px)');
    expect(editor).toContain('window.matchMedia(PHONE_QUERY).matches && !phoneHintSeen()');
    expect(editor).toContain('Tap Edit to change this');
    expect(editor).toMatch(/phoneHint && sel && tab === 'page'/);
    expect(editor).toMatch(/onClick=\{\(\) => \{ setPhoneHint\(false\); setTab\('settings'\); \}\}>Edit</);
  });
  it('is remembered in the browser without ever throwing, and goes by itself', () => {
    expect(editor).toMatch(/function phoneHintSeen\(\)[\s\S]*try \{[\s\S]*catch/);
    expect(editor).toMatch(/function rememberPhoneHint\(\)[\s\S]*try \{[\s\S]*catch/);
    expect(editor).toContain('setTimeout(() => setPhoneHint(false), 8000)');
  });
  it('is not drawn on a computer (hidden by default, flex only inside the 900px rule)', () => {
    expect(css).toMatch(/\.phoneHint \{ display: none; \}/);
    const phone = css.slice(css.indexOf('@media (max-width: 900px)'));
    expect(phone).toMatch(/\.phoneHint \{[^}]*display: flex/);
    expect(phone).toMatch(/\.phoneHint \.primary, \.phoneHint \.iconBtn \{[^}]*min-height: 44px; min-width: 44px/);
  });
  it('gives the page name and state a separate row from Undo, Redo and Publish on narrow phones', () => {
    const header = read('components/builder/EditorMode.tsx');
    const headerCss = read('components/builder/EditorMode.module.css');
    expect(header).toContain('switch to another page');
    expect(header).toContain('<small>{publication}</small>');
    expect(headerCss).toMatch(/\.heading \{[^}]*grid-row: 1/);
    expect(headerCss).toMatch(/\.views \{[^}]*grid-row:2/);
    expect(headerCss).toMatch(/\.title\.title button \{[^}]*min-height: 44px/);
    expect(css).toMatch(/\.bottomBar \{ grid-row: 4;/);
    expect(css).not.toContain('max-width: calc(100vw - 260px)');
  });
});

describe('2. Style has its own place in the rail', () => {
  it('groups backgrounds in keyboard order and offers every palette once, including device and custom colours', () => {
    const html = renderToStaticMarkup(<SiteStyleControls value={{ ...DEFAULT_THEME, palette: 'lhd' }} onChange={() => {}} />);
    const group = (label: string) => html.split(`aria-label="${label}"`)[1].split('</div>')[0];
    const choices = (text: string) => [...text.matchAll(/<input [^>]*name="palette"[^>]*value="([^"]+)"/g)].map(m => m[1]);
    const ids = (mode: 'dark' | 'light') => PALETTES.filter(p => !p.dark && p.scheme === mode).map(p => p.id);
    expect(choices(group('Dark backgrounds'))).toEqual(ids('dark'));
    expect(choices(group('Light backgrounds'))).toEqual(ids('light'));
    expect(choices(group('Device and custom colors'))).toEqual([...PALETTES.filter(p => p.dark).map(p => p.id), CUSTOM_PALETTE]);
    expect(choices(html).sort()).toEqual([...PALETTES.map(p => p.id), CUSTOM_PALETTE].sort());
    expect(html).toContain('Selected · <strong>Left Hand Dev, light or dark</strong>');
    expect(html).toMatch(/<input [^>]*name="palette"[^>]*checked=""[^>]*value="lhd"/);
  });

  it('is a rail panel, listed between Sections and Checks on a computer', () => {
    expect(RAIL_PANEL_IDS).toEqual(['style']);
    const nav = editor.slice(editor.indexOf('aria-label="Editor parts"'), editor.indexOf('</nav>'));
    expect(nav).toContain('className={styles.styleTab}');
    expect(nav).toContain("onClick={() => show('style')}>Style");
    expect(nav.indexOf('>Style<')).toBeGreaterThan(nav.indexOf('Sections'));
    expect(nav.indexOf('>Style<')).toBeLessThan(nav.indexOf('Checks'));
  });
  it('stays in Tools on a phone (no room in the tab bar) and is hidden from Tools above 900px', () => {
    expect(editor).toContain("data-style-tool={p.id === 'style' || undefined}");
    expect(css).toMatch(/@media \(max-width: 900px\) \{[\s\S]*?\.editor \.actionsNav \.styleTab \{ display: none; \}/);
    expect(css).toMatch(/@media\s*\(min-width:901px\) \{[\s\S]*?\.toolList \[data-style-tool\] \{ display: none; \}/);
  });
  it('moves Custom CSS (and the HTML snippets) into a closed "Advanced" fold at the end of the Style panel', () => {
    const style = pageEditor.slice(pageEditor.indexOf('function StylePanel'), pageEditor.indexOf('/** 4U3D\'s page editor'));
    expect(style).toMatch(/<details className=\{styles\.advanced\}[^>]*>\s*<summary>Advanced<\/summary>\s*<CustomCssField \/>/);
    expect(style).not.toMatch(/<details[^>]* open/);
    expect(style.indexOf('<SiteStyleControls')).toBeLessThan(style.indexOf('<summary>Advanced</summary>'));
  });
});

describe('3. Checks shows how many things need fixing', () => {
  it('words the count for a screen reader and caps the badge', () => {
    expect(fixesLabel(1)).toBe('1 thing to fix');
    expect(fixesLabel(3)).toBe('3 things to fix');
    expect(badgeText(3)).toBe('3');
    expect(badgeText(150)).toBe('99+');
  });
  it('gives the Checks button the number (none at zero) instead of a bare dot, on the rail and the tab bar', () => {
    expect(editor).toMatch(/Checks\{fixes\.length > 0 && <>/);
    expect(editor).toContain('<b className={styles.badge} aria-hidden="true">{badgeText(fixes.length)}</b>');
    expect(editor).toContain('<span className="sr-only"> ({fixesLabel(fixes.length)})</span>');
    expect(css).toMatch(/\.badge \{/);
  });
  it('no longer reads "(changed in this draft)" aloud', () => {
    expect(editor).not.toContain('changed in this draft');
    expect(UNPUBLISHED_NOTE).toBe(' (has unpublished changes)');
  });
});

describe('4. "More options" folds the advanced groups of a section', () => {
  const sec = (extra: object) => ({ show: undefined, anchor: undefined, ...extra });
  it('knows when a schedule or link name is set', () => {
    expect(hasAdvancedSet(sec({}))).toBe(false);
    expect(hasAdvancedSet(sec({ anchor: 'hours' }))).toBe(true);
    expect(hasAdvancedSet(sec({ show: { from: '2026-12-20' } }))).toBe(true);
    expect(hasAdvancedSet(sec({ show: { until: '2027-01-02T10:00' } }))).toBe(true);
    expect(hasAdvancedSet(sec({ show: {} }))).toBe(false);
  });
  it('is closed with nothing set, and open by itself with a value', () => {
    const inside = createElement('p', null, 'inside');
    type Props = Parameters<typeof MoreOptions>[0];
    const closed = renderToStaticMarkup(createElement(MoreOptions, { set: false } as Props, inside));
    const open = renderToStaticMarkup(createElement(MoreOptions, { set: true } as Props, inside));
    expect(closed).toContain('<summary>More options</summary>');
    expect(closed).not.toMatch(/<details[^>]* open/);
    expect(open).toMatch(/<details[^>]* open=""/);
  });
  it('holds When it shows and Link to this section; Content and Layout stay out; saved fields are unchanged', () => {
    const fold = editor.slice(editor.indexOf('<MoreOptions'), editor.indexOf('</MoreOptions>'));
    expect(fold).toContain('<WhenFields');
    expect(fold).toContain('<AnchorField');
    expect(fold).toContain("`${sel.id}:show`");
    expect(fold).toContain("`${sel.id}:anchor`");
    expect(fold).toContain('set={hasAdvancedSet(sel)}');
    // One fold, drawn after the words and the layout in both the page editor and All settings.
    expect(editor.split('<MoreOptions')).toHaveLength(2);
    expect(editor.match(/\{moreFields\}/g)).toHaveLength(2);
    expect(editor.indexOf('aria-label="Content"')).toBeLessThan(editor.indexOf('aria-label="Layout"'));
    expect(editor.indexOf('aria-label="Layout"')).toBeLessThan(editor.lastIndexOf('{moreFields}'));
    // The page editor has one fold, not two: size and shape are its first group.
    const page = editor.slice(editor.indexOf('aria-label="Words, pictures and links"'));
    expect(page.indexOf('{moreFields}')).toBeGreaterThan(0);
    expect(fold).toMatch(/designerView && layoutControls\(selDef\)\.length > 0 && <section[^>]*aria-label="Size, shape and spacing"/);
    // A fresh fold for each section.
    expect(editor).toContain('key={`${sel.id}-more`}');
  });
});

describe('5. Get started opens on what is left', () => {
  const renderSetup = (checklist: ChecklistStep[]) => renderToStaticMarkup(
    <GetStarted siteName="Sample site" initial={EMPTY_PROFILE} submittedAt="2026-12-01" checklist={checklist} />,
  );
  const full = [step('about', true), step('photos', true), step('launch', true, [{ done: true }, { done: true }, { done: false }])];
  it('opens the first group with something to do', () => {
    expect(firstOpenGroup(null, [step('about', false)])).toBe('questions');
    expect(firstOpenGroup('2026-12-01', [step('about', false), step('photos', false)])).toBe('questions');
    expect(firstOpenGroup('2026-12-01', [step('about', true), step('photos', false)])).toBe('look');
    expect(firstOpenGroup('2026-12-01', [step('about', true), step('photos', true), step('launch', false, [{ done: true }, { done: false }, { done: false }])])).toBe('launch');
    expect(firstOpenGroup('2026-12-01', full)).toBeNull();
  });
  it('counts tasks in the bar even when their group is incomplete', () => {
    const checklist = [step('about', true, [{ done: true }]), step('photos', false, [{ done: false }, { done: true }, { done: false }])];
    const progress = progressLine(checklist);
    expect(progress).toMatchObject({ done: 2, total: 4, text: '2 of 4 tasks done', groupsText: '1 of 2 groups complete', percent: 50 });
    expect(progress.groups[1]).toMatchObject({ done: false, count: 1 });
    expect(progressLine([])).toMatchObject({ percent: 0, text: '0 of 0 tasks done' });
    expect(renderSetup(checklist)).toMatch(/role="progressbar"[^>]+aria-valuemax="4"[^>]+aria-valuenow="2"[^>]+aria-valuetext="2 of 4 tasks done"/);
  });
  it('uses the same ticks as the form while an answer saves, in both directions', () => {
    const group = step('pages', false, [{ done: true }, { done: false }]);
    group.items[1].tick = 'phoneChecked';
    const complete = progressLine([group], { phoneChecked: true, policyChecked: false });
    expect(complete).toMatchObject({ percent: 100, done: 2, groupsText: '1 of 1 group complete' });
    expect(complete.groups[0].done).toBe(true);
    expect(group.items[1].done).toBe(false);
    const partial = progressLine(complete.groups, { phoneChecked: false, policyChecked: false });
    expect(partial.groups[0].done).toBe(false);
    expect(partial).toMatchObject({ done: 1, total: 2, percent: 50 });
  });
  it('sends "Open home editor" straight to the Answers panel the editor already understands', () => {
    const n = nextStep('2026-12-01', true, false);
    expect(n.href).toBe('/admin/pages/home?panel=answers');
    expect(n.caption).not.toMatch(/open Tools/i);
    expect(editor).toContain("panelIds.includes(props.initialPanel)");
    expect(read('app/(admin)/admin/pages/[key]/page.tsx')).toContain('initialPanel={panel}');
    expect(nextStep('2026-12-01', true, true).checklist).toBe(true);
    expect(nextStep(null, false, false).href).toBe('#questions');
  });
  it('opens the checklist when it is all that is left, and a group per its first unfinished step', () => {
    const checklist = renderSetup([...full, step('pages', false)]);
    expect(checklist.match(/<section[^>]*aria-labelledby="launch-steps"[^>]*>/)?.[0]).not.toMatch(/ hidden=/);
    expect(checklist.match(/<form[^>]*aria-describedby="gs-status"[^>]*>/)?.[0]).toMatch(/ hidden=""/);
    expect(checklist).toMatch(/id="launch-steps"[^>]*>Launch task 4 of 4<\/h2>/);

    const photos = renderSetup([step('about', true), step('photos', false)]);
    expect(photos.match(/<fieldset[^>]*id="look"[^>]*>/)?.[0]).not.toMatch(/ hidden=/);
    expect(photos.match(/<section[^>]*aria-labelledby="launch-steps"[^>]*>/)?.[0]).toMatch(/ hidden=""/);

    const contact = renderSetup([step('about', true), step('photos', true), step('launch', false, [{ done: true }, { done: false }])]);
    expect(contact.match(/<fieldset[^>]*id="launch"[^>]*>/)?.[0]).not.toMatch(/ hidden=/);
    expect(contact.match(/<fieldset[^>]*id="look"[^>]*>/)?.[0]).toMatch(/ hidden=""/);
  });
});

describe('6. The phone tab bar is the bottom row', () => {
  const from = css.indexOf('@media (max-width: 900px)');
  const phone = css.slice(from, css.indexOf('/* The phone', from));
  it('puts editing navigation last, with safe-area padding', () => {
    expect(phone).toMatch(/grid-template-rows: auto auto minmax\(0, 1fr\) auto auto;/);
    expect(phone).toMatch(/\.actionsNav\[data-canvas\] \{[^}]*grid-row: 5;[^}]*border-top: 1px solid[^}]*env\(safe-area-inset-bottom, 0px\)/);
    expect(phone).toMatch(/\.stage \{ grid-column:1; grid-row:3; \}/);
    expect(phone).not.toMatch(/\.actionsNav \{[^}]*border-bottom/);
  });
  it('marks the current tab on its top edge', () => {
    expect(phone).toMatch(/\.actionsNav button\[aria-pressed=true\] \{[^}]*box-shadow: inset 0 3px/);
  });
});


describe('canvas preview sizes', () => {
  it.each([320, 390, 568, 844, 900])('uses the available width of the stacked editor at %i', (width) => {
    expect(canvasWidth('fit', width, true)).toBe(width);
    expect(canvasWidth('desktop', width, true)).toBe(1280);
    expect(canvasWidth('phone', width, true)).toBe(390);
  });

  it('preserves the fitted desktop canvas and the explicit desktop override', () => {
    expect(canvasWidth('fit', 480, false)).toBe(480);
    expect(canvasWidth('desktop', 480, false)).toBe(1280);
    expect(canvasWidth('fit', 700, false)).toBe(1280);
    expect(canvasWidth('fit', 1440, false)).toBe(1440);
  });
});
