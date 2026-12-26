'use client';

import { useEffect, useState } from 'react';

/** Counts the ticked pieces in the list with the given id. Locked pieces (disabled) always count: the save keeps them. */
export function countChosen(list: { querySelectorAll(selectors: string): { length: number } }) {
  return list.querySelectorAll('input[name="piece"]:checked, input[name="piece"]:disabled').length;
}

/** "3 of 8 chosen" under the pieces card title, kept current as boxes are ticked. The boxes stay uncontrolled. */
export default function PickCount({ listId, initial, total, className }: {
  listId: string; initial: number; total: number; className?: string;
}) {
  const [chosen, setChosen] = useState(initial);
  useEffect(() => {
    const list = document.getElementById(listId);
    if (!list) return;
    const update = () => setChosen(countChosen(list));
    list.addEventListener('change', update);
    return () => list.removeEventListener('change', update);
  }, [listId]);
  return <p className={className} aria-live="polite">{chosen} of {total} chosen</p>;
}
