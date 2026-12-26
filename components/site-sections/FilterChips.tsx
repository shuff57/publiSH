'use client';

import { useState, useSyncExternalStore } from 'react';
import styles from './sections.module.css';

const subscribe = () => () => {};
/** How many numbered items the whole page has (every numbered list), once the page is in the browser. */
const pageCount = () => document.querySelectorAll('[data-part="num-item"]').length;

/**
 * Filter chips (the Numbered list section): "All 24", then one chip per group. A chip shows only that group's items
 * in every numbered list on the page (each carries data-filter-group); a group of rows with nothing left is hidden too.
 */
export default function FilterChips({ all, groups, own }: { all: string; groups: { key: string; label: string }[]; own: number }) {
  const [on, setOn] = useState<string | null>(null);
  // The server counts this list; the browser counts the whole page.
  const count = useSyncExternalStore(subscribe, () => pageCount() || own, () => own);
  const pick = (key: string | null) => {
    setOn(key);
    // Every item and group of rows on the page: shown when it is in the chosen group (an item with no group is in none).
    for (const el of document.querySelectorAll<HTMLElement>('[data-part="num-item"], [data-part="num-group"]')) el.hidden = key !== null && el.dataset.filterGroup !== key;
  };
  return (
    <div className={styles.chips} role="group" aria-label="Show one group" data-part="chips">
      <button type="button" aria-pressed={on === null} onClick={() => pick(null)}>
        {all} {count}
      </button>
      {groups.map((g) => (
        <button key={g.key} type="button" aria-pressed={on === g.key} onClick={() => pick(g.key)}>
          {g.label}
        </button>
      ))}
    </div>
  );
}
