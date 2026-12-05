'use client';

import { createContext, useContext } from 'react';

export interface EditApi {
  /** Text typed straight onto the preview: section id, field path ("title", "items.1.text"), new value. */
  onEdit(sectionId: string, path: string, value: string): void;
}

/** Present only inside the editor's preview; on the real site it is null and text is just text. */
export const EditContext = createContext<EditApi | null>(null);

export const useEdit = () => useContext(EditContext);
