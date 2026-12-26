'use client';

// A block moved sideways is placed relative to the column, but its preset place and its own size may be fixed pixels
// (a button). On a narrower screen of the same layout that could push it past the column's edge: bring it back in.
// Only sections with sideways moves draw this; the editor's preview shows blocks exactly where they were put.
import { useEffect, useRef } from 'react';

/** Distance from the page's left, by layout: transforms (sections sliding into view) don't count. */
function leftOf(el: HTMLElement): number {
  let x = 0;
  for (let node: HTMLElement | null = el; node; node = node.offsetParent as HTMLElement | null) x += node.offsetLeft;
  return x;
}

export default function KeepInside() {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const section = ref.current?.closest<HTMLElement>('[data-section]');
    if (!section) return;
    const keep = () => {
      const blocks = Array.from(section.querySelectorAll<HTMLElement>('[data-adj]'));
      blocks.forEach((el) => el.style.removeProperty('translate'));
      if (section.querySelector('[data-block]')) return;
      const box = section.querySelector<HTMLElement>('.site-container, [data-column]') ?? section;
      const css = getComputedStyle(box);
      const left = leftOf(box) + (parseFloat(css.paddingLeft) || 0);
      const right = leftOf(box) + box.clientWidth - (parseFloat(css.paddingRight) || 0);
      for (const el of blocks) {
        // The sideways move in force at this width; none where the preset shows.
        const moved = parseFloat(getComputedStyle(el).left) || 0;
        if (!moved) continue;
        const at = leftOf(el);
        const preset = at - moved;
        const over = at + el.offsetWidth - Math.max(right, preset + el.offsetWidth);
        const under = Math.min(left, preset) - at;
        if (over > 0.5) el.style.translate = `${-Math.min(over, Math.max(0, at - left))}px 0`;
        else if (under > 0.5) el.style.translate = `${under}px 0`;
      }
    };
    keep();
    const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(keep);
    watch?.observe(section);
    void document.fonts?.ready.then(keep);
    return () => watch?.disconnect();
  });
  return <span ref={ref} hidden />;
}
