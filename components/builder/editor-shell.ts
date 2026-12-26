// Small decisions of the editor's shell (rail, tab bar, phone hint, "More options"), kept apart from Editor.tsx so they
// can be tested without drawing it.
import type { Section } from '@/lib/builder/types';

/** Side panels that get a button of their own in the rail (and not only a place in Tools) on a computer. */
export const RAIL_PANEL_IDS = ['style'];

/** The width at which the editor's parts become tabs (Editor.module.css, the 900px rule). */
export const PHONE_QUERY = '(max-width: 900px)';
/** Below this the page editor has its buttons along the bottom and its panels over the page. */
export const SMALL_QUERY = '(max-width: 760px)';

export type CanvasSize = 'fit' | 'desktop' | 'phone';

/** Keep the page readable in the stacked editor. Device views use their own layout widths. */
export function canvasWidth(size: CanvasSize, available: number, stacked: boolean): number {
  if (size === 'phone') return 390;
  if (size === 'fit' && available > 0 && (stacked || available < 540)) return available;
  return Math.max(1280, available);
}

/** Remembers, in this browser, that the owner has been told once how to edit on a phone. */
export const PHONE_HINT_KEY = 'publish-editor-phone-hint';

/** Remembers, in this browser, that the owner picked one of the other ways to edit. Nothing kept: the page editor. */
export const EDITOR_VIEW_KEY = 'publish-editor-view';
export type OtherView = 'guided' | 'page' | 'advanced';

/** The other way of editing picked on this browser, or null for the page editor (also when storage is blocked). */
export function rememberedView(): OtherView | null {
  try {
    const v = window.localStorage.getItem(EDITOR_VIEW_KEY);
    return v === 'guided' || v === 'page' || v === 'advanced' ? v : null;
  } catch {
    return null;
  }
}

/** Keeps an explicit pick; going back to the page editor forgets it. Never throws: a private window just forgets. */
export function rememberView(view: OtherView | 'designer') {
  try {
    if (view === 'designer') window.localStorage.removeItem(EDITOR_VIEW_KEY);
    else window.localStorage.setItem(EDITOR_VIEW_KEY, view);
  } catch {
    // Blocked storage: the next visit opens the page editor.
  }
}

/** Does a new section of this kind need its settings open at once? A map, a video or a feed shows nothing until it has an address. */
export function needsAddress(fields: readonly { key: string; kind: string }[]): boolean {
  return fields.some((f) => f.kind === 'geo' || /^(video|url|block)$/.test(f.key));
}

/** The words for the Checks badge and for a screen reader: "1 thing to fix", "3 things to fix". */
export const fixesLabel = (n: number) => `${n} ${n === 1 ? 'thing' : 'things'} to fix`;

/** What the small badge shows: the number, or "99+" so it stays small. */
export const badgeText = (n: number) => (n > 99 ? '99+' : String(n));

/** Said after a dot on a button: the panel holds something the visitors do not see yet. */
export const UNPUBLISHED_NOTE = ' (has unpublished changes)';

/**
 * True when "When it shows" or "Link to this section" has a value: then "More options" opens by itself, so a set
 * schedule or link name is never hidden away.
 */
export function hasAdvancedSet(s: Pick<Section, 'show' | 'anchor'>): boolean {
  return !!(s.show && (s.show.from || s.show.until || s.show.yearly)) || !!s.anchor;
}
