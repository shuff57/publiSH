'use client';

import { createContext, useContext } from 'react';

export interface EditApi {
  /** A picture link is being resized with buttons (SceneEdit): the editor gives the page more room meanwhile. */
  onResizeMode?(active: boolean): void;
  /** Change a field from the preview. Discrete actions can start separate undo steps. */
  onEdit(sectionId: string, path: string, value: string, separateUndo?: boolean, undoGroup?: string): void;
  /**
   * The words as saved, before site facts are filled in (lib/builder/facts.ts): the preview shows
   * "555 0100", typing starts from "{phone}". Undefined when the path holds no text.
   */
  raw?(sectionId: string, path: string): string | undefined;
  /** One more in a section's list (a question, a price), after the `count` it has. Only where the page has a button for it. */
  addItem?(sectionId: string, key: string, count: number): void;
  /** One more in a list with these values, as one undo step, in every view (the free canvas's own add buttons). */
  addWith?(sectionId: string, key: string, values: Record<string, string>): void;
}

/** Present only inside the editor's preview; on the real site it is null and text is just text. */
export const EditContext = createContext<EditApi | null>(null);

export const useEdit = () => useContext(EditContext);

/** The same, for a free canvas's own dragging and buttons: it stays on in "Move & resize", where typing is off. */
export const CanvasEditContext = createContext<EditApi | null>(null);
