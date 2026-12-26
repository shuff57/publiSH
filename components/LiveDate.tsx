'use client';

import { useSyncExternalStore } from 'react';
import { formatToday } from '@/lib/today';

const subscribe = () => () => {};

/**
 * Today's date as the visitor's own clock has it. `serverText` is what the server wrote (in the site's time zone,
 * app/layout.tsx): the page starts with exactly that, then shows the visitor's, so a page cached overnight is right.
 */
export default function LiveDate({ year = false, serverText }: { year?: boolean; serverText: string }) {
  const text = useSyncExternalStore(subscribe, () => formatToday(new Date(), year), () => serverText);
  return <span>{text}</span>;
}
