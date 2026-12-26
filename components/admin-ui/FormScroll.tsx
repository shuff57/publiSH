'use client';

import { useEffect, useState, type RefObject } from 'react';
import ui from '@/app/(admin)/admin/admin-ui.module.css';

/** Keep the next part reachable even when the phone hides the scrollbar. */
export default function FormScroll({ area }: { area: RefObject<HTMLElement | null> }) {
  const [more, setMore] = useState(false);
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    const update = () => setMore(el.clientHeight > 0 && el.scrollHeight - el.clientHeight - el.scrollTop > 4);
    const resize = new ResizeObserver(update);
    const observe = () => {
      resize.disconnect();
      resize.observe(el);
      for (const child of el.children) resize.observe(child);
      update();
    };
    const changes = new MutationObserver(observe);
    changes.observe(el, { childList: true });
    el.addEventListener('scroll', update);
    observe();
    return () => {
      changes.disconnect();
      resize.disconnect();
      el.removeEventListener('scroll', update);
    };
  }, [area]);
  if (!more) return null;
  return <button type="button" className={ui.formMore} onClick={() => {
    const el = area.current;
    if (el) el.scrollBy({ top: el.clientHeight * 0.8 });
  }}>More below ↓</button>;
}
