'use client';

import { useEffect } from 'react';

/** Sent by "Find anything" when the part it leads to is on the screen already open (detail: the part's id). */
export const REVEAL_EVENT = 'admin:reveal';

/**
 * For a screen whose parts fold away: a link to /screen#part opens the folds around the part, picks its tab
 * (components/admin-ui/Tasks.tsx), brings it into view and moves the keyboard to it. A browser does none of that
 * for a part inside a closed fold or a hidden tab.
 */
export function reveal(id: string): boolean {
  const part = document.getElementById(id);
  if (!part) return false;
  for (let el: HTMLElement | null = part; el; el = el.parentElement) {
    if (el instanceof HTMLDetailsElement) el.open = true;
    // A hidden tab panel names its own tab button.
    if (el.hidden && el.getAttribute('role') === 'group') document.getElementById(el.getAttribute('aria-labelledby') ?? '')?.click();
  }
  // Once the tab has redrawn.
  requestAnimationFrame(() => requestAnimationFrame(() => {
    part.style.scrollMarginTop = '6rem';
    part.scrollIntoView?.({ block: 'start' });
    if (!part.matches('a[href], button, input, select, textarea, summary')) part.tabIndex = -1;
    part.focus({ preventScroll: true });
  }));
  return true;
}

export default function RevealOnHash() {
  useEffect(() => {
    const fromAddress = () => { const id = window.location.hash.slice(1); if (id) reveal(id); };
    const asked = (e: Event) => { reveal(String((e as CustomEvent).detail)); };
    fromAddress();
    window.addEventListener('hashchange', fromAddress);
    window.addEventListener(REVEAL_EVENT, asked);
    return () => {
      window.removeEventListener('hashchange', fromAddress);
      window.removeEventListener(REVEAL_EVENT, asked);
    };
  }, []);
  return null;
}
