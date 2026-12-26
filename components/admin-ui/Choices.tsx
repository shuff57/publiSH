'use client';

import { Children, createContext, useContext, useId, useState, type ReactNode } from 'react';
import { CaretLeft, CaretRight } from '@phosphor-icons/react';
import styles from './Choices.module.css';

/** Inside this, every list shows all of its choices at once: a panel that scrolls needs no pages (the page editor). */
export const ShowAllChoices = createContext(false);
/** A list longer than this keeps its search box when it is shown whole. */
const LONG_LIST = 12;

/** A small set of choices at a time, with a stable place in longer lists. */
export default function Choices({
  children,
  noun,
  className,
  initialIndex = 0,
  pageStart,
  pageSize = 3,
  expandLabel,
  onExpand,
  as: List = 'div',
  followAdds,
  labels,
  upcoming,
  pagerFirst,
  onPageChange,
}: {
  children: ReactNode;
  noun: string;
  className?: string;
  initialIndex?: number;
  pageStart?: number;
  pageSize?: number;
  expandLabel?: string;
  onExpand?: () => void;
  as?: 'div' | 'ul' | 'ol';
  followAdds?: boolean;
  labels?: string[];
  upcoming?: string[];
  /** Back and Next above the list: for one whose items open, which would push them out of sight. */
  pagerFirst?: boolean;
  onPageChange?: (index: number) => void;
}) {
  const whole = useContext(ShowAllChoices);
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState(false);
  const all = Children.toArray(children);
  const items = labels && query ? all.filter((_, i) => labels[i]?.toLowerCase().includes(query.trim().toLowerCase())) : all;
  const [count, setCount] = useState(all.length);
  const [offset, setOffset] = useState(() => Math.max(0, Math.floor(initialIndex / pageSize) * pageSize));
  if (followAdds && count !== all.length) {
    setCount(all.length);
    if (all.length > count) setOffset(Math.floor((all.length - 1) / pageSize) * pageSize);
  }
  const start = Math.min(pageStart ?? offset, Math.max(0, Math.floor((items.length - 1) / pageSize) * pageSize));
  function changePage(index: number) {
    setOffset(index);
    onPageChange?.(index);
  }
  const nextCount = Math.min(pageSize, items.length - start - pageSize);
  const nextSectionLabel = noun === 'sections' && nextCount > 0
    ? nextCount === 1 ? 'Next section' : `Next ${nextCount} sections` : null;
  const taskPager = noun === 'task';
  const nextTask = taskPager && upcoming?.[start + pageSize];
  const nextId = useId();
  const next = (
    <button type="button" disabled={start + pageSize >= items.length} onClick={() => changePage(start + pageSize)} aria-label={nextSectionLabel ?? `Next ${noun}`}
      aria-describedby={nextTask ? nextId : undefined}>
      {nextTask ? <span>Next task<small id={nextId}>{nextTask}</small></span> : nextSectionLabel ?? (taskPager ? 'Next task' : 'Next')}
      <CaretRight aria-hidden />
    </button>
  );
  const pager = whole ? null : items.length > pageSize && expandLabel && !query && !expanded ? (
    <button type="button" className={styles.returnToList} onClick={() => { setExpanded(true); onExpand?.(); setOffset(start + pageSize < items.length ? start + pageSize : 0); }}>
      {expandLabel}
    </button>
  ) : items.length > pageSize && (
    <div className={styles.pager} data-task={taskPager || undefined} data-sections={noun === 'sections' || undefined}>
      <button type="button" disabled={!start} onClick={() => changePage(start - pageSize)} aria-label={`Previous ${noun}`}>
        <CaretLeft /> {taskPager ? 'Previous task' : 'Back'}
      </button>
      <span role="status" className={taskPager ? 'sr-only' : undefined}>
        {taskPager ? 'Viewing ' : noun === 'fields' ? 'Fields ' : noun === 'sections' ? <span className="sr-only">Sections </span> : ''}{start + 1}{Math.min(start + pageSize, items.length) > start + 1 && '–' + Math.min(start + pageSize, items.length)} of {items.length}
      </span>
      {next}
    </div>
  );
  return (
    <>
      {labels && (!expandLabel || expanded || whole) && (labels.length > (whole ? LONG_LIST : Math.max(3, pageSize)) || query) && (
        <label className={styles.searchLabel}>Find {noun}
        <input
          className={styles.search}
          type="search"
          placeholder="Type a name"
          aria-label={'Find ' + noun}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setOffset(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.preventDefault();
          }}
        />
        </label>
      )}
      {query && !items.length && <p role="status">No matches. Try a shorter name.</p>}
      {pagerFirst && pager}
      <List className={className ?? styles.list}>{whole ? items : items.slice(start, start + pageSize)}</List>
      {!whole && !taskPager && !query && upcoming && start + pageSize < items.length && <small className={styles.next}>Up next · {upcoming[start + pageSize]}</small>}
      {!pagerFirst && pager}
    </>
  );
}
