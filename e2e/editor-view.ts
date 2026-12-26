// The page editor opens for everyone in one view (components/builder/Editor.tsx). The older ones,
// Guided, Full canvas and Advanced, are under its three dots, and the browser remembers a pick.
import type { BrowserContext, Page } from '@playwright/test';

/**
 * For a spec about an older view: this browser picked it before, as an owner who likes it has.
 * Call it before the page opens. A pick made during the test is kept, and so is going back to the
 * page editor. An address with ?panel= always opens the page editor, whatever was picked.
 */
export async function pickEditorView(target: Page | BrowserContext, view: 'guided' | 'page' | 'advanced') {
  await target.addInitScript((picked) => {
    try {
      if (sessionStorage.getItem('e2e-editor-view')) return;
      sessionStorage.setItem('e2e-editor-view', picked);
      localStorage.setItem('publish-editor-view', picked);
    } catch {
      // A frame without storage of its own has no editor in it.
    }
  }, view);
}
