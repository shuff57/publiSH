'use client';

import { useEffect, useState } from 'react';
import { LATEST_ID, SEEN_KEY } from '@/lib/whats-new';

const read = () => {
  try {
    return localStorage.getItem(SEEN_KEY);
  } catch {
    return null;
  }
};

/** A dot next to "What's new" in the admin menu until this browser has opened the newest entry. */
export default function WhatsNewDot({ className }: { className?: string }) {
  const [unseen, setUnseen] = useState(false);
  useEffect(() => {
    const check = () => setUnseen(!!LATEST_ID && read() !== LATEST_ID);
    check();
    window.addEventListener('whats-new-seen', check);
    return () => window.removeEventListener('whats-new-seen', check);
  }, []);
  if (!unseen) return null;
  return (
    <span className={className} role="img" aria-label="new">
      <span aria-hidden="true" />
    </span>
  );
}

/** Marks the newest entry as seen in this browser (on the What's new page). */
export function MarkWhatsNewSeen() {
  useEffect(() => {
    try {
      localStorage.setItem(SEEN_KEY, LATEST_ID);
    } catch {
      // private mode: the dot just stays
    }
    window.dispatchEvent(new Event('whats-new-seen'));
  }, []);
  return null;
}
