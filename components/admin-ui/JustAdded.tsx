'use client';

// Says which row of a list was just added, and brings that whole row into sight once, clear of the bars at the top and
// bottom of a phone. It never takes the keyboard: the message about the save has it.
import { useEffect, useRef } from 'react';
import ui from '@/app/(admin)/admin/admin-ui.module.css';

export default function JustAdded({ clean }: { /** The list's address without the note about what was added, so a reload is an ordinary visit. */ clean?: string }) {
  const mark = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const row = mark.current?.closest('li');
    if (row) {
      row.style.scrollMarginBlock = '90px 110px';
      // Where the page says at the top that it worked, that stays in sight: it matters more than the row.
      if (!document.getElementById('last-saved')) row.scrollIntoView?.({ block: 'nearest' });
    }
    if (clean) window.history.replaceState(null, '', clean);
  }, [clean]);
  return <span ref={mark} className={`${ui.badge} ${ui.badgeAdded}`}>Just added</span>;
}
