import { useEffect } from 'react';

const QUESTION = 'You have not saved this yet. Leave this page and lose it?';

/** While `on`, leaving the page asks first: in the browser's own words when it closes or loads another address, and here
 *  for the links on the page. Those move inside the admin without the browser asking, and an iPhone never asks. */
export function useUnsaved(on: boolean): void {
  useEffect(() => {
    if (!on) return;
    let leaving = false;
    const ask = (e: BeforeUnloadEvent) => { if (!leaving) e.preventDefault(); };
    const press = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      // Another tab, a call or an email, or a place on this page: nothing is left behind.
      if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || (a.target && a.target !== '_self') || a.hasAttribute('download')) return;
      if (!/^https?:$/.test(a.protocol) || (a.pathname === location.pathname && a.search === location.search && a.host === location.host)) return;
      if (window.confirm(QUESTION)) leaving = true;
      else {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('beforeunload', ask);
    document.addEventListener('click', press, true);
    return () => {
      window.removeEventListener('beforeunload', ask);
      document.removeEventListener('click', press, true);
    };
  }, [on]);
}
