// The visitor's Light / Dark switch (SiteTheme.toggle, the header's SiteThemeToggle): their choice is kept in this
// browser and set on <html data-theme> before the page paints, so a dark-mode visitor never sees a light flash.
// With no choice kept, the device decides (lib/site-theme.ts themeCss), unless the palette's dark is by the switch only
// (Palette.manualDark): app/layout.tsx then marks <html data-theme-device="ignore"> and the page opens light.

export const THEME_MODE_KEY = 'site-theme-mode';

/** Inline in <head> (a fixed string, no site data in it). Storage can be blocked: then the device decides. */
export const THEME_MODE_JS = `try{var m=localStorage.getItem(${JSON.stringify(THEME_MODE_KEY)});if(m==="light"||m==="dark")document.documentElement.dataset.theme=m}catch(e){}`;

export type ThemeMode = 'light' | 'dark';

/** The mode shown now: the visitor's choice, else light on a palette that ignores the device, else the device's. */
export function currentMode(doc: Document = document, win: Window = window): ThemeMode {
  const set = doc.documentElement.dataset.theme;
  if (set === 'light' || set === 'dark') return set;
  if (doc.documentElement.dataset.themeDevice === 'ignore') return 'light';
  return win.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

/** Switches to the other mode and keeps the choice. */
export function flipMode(doc: Document = document, win: Window = window): ThemeMode {
  const next: ThemeMode = currentMode(doc, win) === 'dark' ? 'light' : 'dark';
  doc.documentElement.dataset.theme = next;
  try {
    win.localStorage.setItem(THEME_MODE_KEY, next);
  } catch {
    // Blocked storage: the switch still works for this page.
  }
  return next;
}

/** What the switch says to a screen reader: the mode it switches to ("Switch to dark mode"), whatever it shows. */
export function switchLabel(mode: ThemeMode): string {
  return mode === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
}

/** Calls `onChange` whenever the mode shown can change: the switch (<html data-theme>) or the device's setting. */
export function subscribeMode(onChange: () => void, doc: Document = document, win: Window = window): () => void {
  const watch = new (win as Window & typeof globalThis).MutationObserver(onChange);
  watch.observe(doc.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  const device = win.matchMedia?.('(prefers-color-scheme: dark)');
  device?.addEventListener?.('change', onChange);
  return () => {
    watch.disconnect();
    device?.removeEventListener?.('change', onChange);
  };
}
