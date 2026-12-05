'use client';

import { useEffect } from 'react';

/** Messages from the Site style screen to its preview. */
export type ToLook = { type: 'css'; css: string };

/**
 * The Site style preview: the real page in an iframe, restyled with whatever the owner is trying,
 * before it is saved. The parent sends CSS built from fixed choices (lib/site-theme.ts); it is added
 * after the saved style so it wins. Links do not navigate here.
 */
export default function LiveCss() {
  useEffect(() => {
    const style = document.createElement('style');
    style.id = 'site-theme-live';
    document.head.appendChild(style);
    function onMessage(e: MessageEvent<ToLook>) {
      if (e.origin !== window.location.origin || e.source !== window.parent) return;
      if (e.data?.type === 'css' && typeof e.data.css === 'string') style.textContent = e.data.css;
    }
    function onClick(e: MouseEvent) {
      if ((e.target as Element | null)?.closest?.('a[href]')) e.preventDefault();
    }
    window.addEventListener('message', onMessage);
    document.addEventListener('click', onClick, true);
    window.parent?.postMessage({ type: 'look-ready' }, window.location.origin);
    return () => {
      window.removeEventListener('message', onMessage);
      document.removeEventListener('click', onClick, true);
      style.remove();
    };
  }, []);
  return null;
}
