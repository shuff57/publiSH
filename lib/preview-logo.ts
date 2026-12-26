// The page editor's preview shows the logo the open draft carries (PageDoc.logo) before visitors get it. The preview page
// hears it from the editor (components/builder/Canvas.tsx) and the header asks here, so one that wakes up late still gets it.
import { useSyncExternalStore } from 'react';
import type { PageLogo } from './builder/types';

let shown: { logo: PageLogo | null } | null = null;
const listeners = new Set<() => void>();
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };

export function setPreviewLogo(logo: PageLogo | null): void {
  if (shown && JSON.stringify(shown.logo) === JSON.stringify(logo)) return;
  shown = { logo };
  listeners.forEach((f) => f());
}

/** The site's own uploaded logo, or in the preview the one being tried. */
export function useShownLogo(saved: PageLogo | null | undefined): PageLogo | null {
  const trying = useSyncExternalStore(subscribe, () => shown, () => null);
  return trying ? trying.logo : saved ?? null;
}
