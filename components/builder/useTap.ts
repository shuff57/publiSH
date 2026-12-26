'use client';

// "Tap" is a phone's word: with a mouse the same thing is a click. Words are written with "tap" and said the other way
// where a mouse is used. The server, and the first drawing, say "tap".
import { useSyncExternalStore } from 'react';

const MOUSE = '(hover: hover) and (pointer: fine)';
const watch = (changed: () => void) => {
  const m = window.matchMedia?.(MOUSE);
  m?.addEventListener?.('change', changed);
  return () => m?.removeEventListener?.('change', changed);
};

/** The words as they are said on this device. */
export const inWords = (text: string, mouse: boolean) => (mouse ? text.replace(/\bTap\b/g, 'Click').replace(/\btap\b/g, 'click') : text);

/** Gives back the words for this device: "Tap a photo" on a phone, "Click a photo" with a mouse. */
export function useTap(): (text: string) => string {
  const mouse = useSyncExternalStore(watch, () => !!window.matchMedia?.(MOUSE)?.matches, () => false);
  return (text) => inWords(text, mouse);
}
