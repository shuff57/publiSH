'use client';

import { useRef } from 'react';

// "Can't come? Cancel my booking" on a booking's own page. It opens without a script; with one, what a person opened comes
// into sight: at the bottom of a phone it opened below the screen, as if nothing had happened. A page that arrives with it
// open stays at its top, and a site with its own CSS stays as it was. When the page moves, "Yes, cancel" never stops under the
// mouse or the finger that opened the box, and a second press right after the first one cancels nothing.
export default function CancelBox({ className, open, children }: { className: string; open?: boolean; children: React.ReactNode }) {
  const pressed = useRef(false), at = useRef<{ x: number; y: number } | null>(null), openedAt = useRef(0);
  return (
    <details
      className={className}
      open={open || undefined}
      onClick={(e) => {
        pressed.current = true;
        // From the keyboard there is no place on the screen (detail 0).
        at.current = e.detail ? { x: e.clientX, y: e.clientY } : null;
        // "No, keep my booking": the box closes, and the keyboard is on what opens it.
        if (!(e.target as Element).closest('[data-keep]')) return;
        e.currentTarget.open = false;
        e.currentTarget.querySelector('summary')?.focus();
      }}
      onSubmitCapture={(e) => { if (pressed.current && Date.now() - openedAt.current < 700) e.preventDefault(); }}
      onToggle={(e) => {
        if (e.currentTarget.open) openedAt.current = Date.now();
        if (!pressed.current || !e.currentTarget.open || document.documentElement.hasAttribute('data-own-css')) return;
        e.currentTarget.scrollIntoView({ block: 'nearest' });
        // The page's title is whole or gone, never cut in two by the site's bar.
        const title = document.querySelector('main h1, h1')?.getBoundingClientRect(), bar = document.querySelector('header')?.getBoundingClientRect().bottom ?? 0;
        if (title && title.top < bar && title.bottom > bar) window.scrollBy({ top: title.bottom - bar + 4, behavior: 'instant' });
        const yes = e.currentTarget.querySelector('[type=submit]'), from = at.current;
        const under = () => {
          const r = yes?.getBoundingClientRect();
          return !!r && !!from && from.x > r.left - 12 && from.x < r.right + 12 && from.y > r.top - 12 && from.y < r.bottom + 12 ? r : null;
        };
        // A little further, so it is above that place; where the page ends first, back, so it is below.
        const up = under();
        if (up) window.scrollBy({ top: up.bottom + 24 - from!.y, behavior: 'instant' });
        const down = under();
        if (down) window.scrollBy({ top: down.top - 24 - from!.y, behavior: 'instant' });
      }}
    >
      {children}
    </details>
  );
}
