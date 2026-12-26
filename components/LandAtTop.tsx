'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useRef } from 'react';

/**
 * A new page starts at its top. Next.js keeps a small scroll when the new page's first part is still on the screen, but
 * here that part is then under the bar that stays at the top: half a heading. Going back, and links to a place on a page,
 * keep their own position.
 */
export default function LandAtTop() {
  const path = usePathname();
  const last = useRef(path);
  const back = useRef(false);
  useEffect(() => {
    // A press on a link with "#" says so too, but stays on this page.
    const wentBack = () => { back.current = window.location.pathname !== last.current; };
    window.addEventListener('popstate', wentBack);
    return () => window.removeEventListener('popstate', wentBack);
  }, []);
  useEffect(() => {
    if (last.current === path) return;
    last.current = path;
    const returned = back.current;
    back.current = false;
    if (returned || window.location.hash || window.scrollY === 0 || window.scrollY > 200) return;
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [path]);
  return null;
}
