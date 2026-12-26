// The template viewer (Viewer.tsx) and the sample site in its frame (/demo/<key>?in=viewer, TryIt.tsx) talk
// through window.postMessage, so the viewer's own bar can carry the demo's Try it button: nothing floats over the
// sample site. Same origin only, checked on both sides. Kept apart from TryIt.tsx so the viewer does not load the
// whole panel and every section to learn one name.

/** Every message, both ways, has this type. */
export const TRY_FRAME = 'publish:try-it';

/** Viewer → frame: open or close the panel. */
export interface TryFrameSet {
  type: typeof TRY_FRAME;
  open: boolean;
}

/** Frame → viewer: whether the panel is open (sent once when it has loaded, then on every change); with `focus`,
 *  the panel was closed from inside (Escape or Close), so the viewer puts the keyboard back on its button. */
export interface TryFrameState {
  type: typeof TRY_FRAME;
  open: boolean;
  focus?: boolean;
}

export const isTryFrameMessage = (d: unknown): d is TryFrameState =>
  !!d && typeof d === 'object' && (d as { type?: unknown }).type === TRY_FRAME && typeof (d as { open?: unknown }).open === 'boolean';
