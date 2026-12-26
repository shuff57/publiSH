'use client';

import { useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CaretDown, CaretRight } from '@phosphor-icons/react/dist/ssr';
import type { BulkCloseOutcome } from '@/lib/admin-orders';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from './OrdersList.module.css';

type Badge = { label: string; tone?: 'current' | 'warning' };
export type OrderListEntry = {
  href: string;
  reference: string;
  title: string;
  badges: Badge[];
  date: Date;
  dateLabel: string;
  context?: string[];
  /** What is in the order, one line under the name. */
  items?: string;
  /** A row that can be completed in bulk. Use the same pickup rule as the order detail. */
  selectable?: boolean;
  pickup?: boolean;
  total: string;
  refunded?: string;
  /** A heading to list this row under ("Needs you"). Rows with the same group must be next to each other. */
  group?: string;
};

type BulkResult = { success: boolean; error?: string; data?: BulkCloseOutcome };

export default function OrdersList({ basePath, filters, selected, rows, visibleFilters, bulkLimit = 0, query }: {
  basePath: string;
  filters: readonly { value: string; label: string }[];
  selected: string;
  rows: OrderListEntry[];
  label?: string;
  /** Omit for lists that don't support search, such as the Makers shop. */
  query?: string;
  /** Show only the first N filters as chips; the rest sit under "More statuses" (open when one of them is selected). */
  visibleFilters?: number;
  /** The server's per-request cap. Omit for read-only lists. */
  bulkLimit?: number;
}) {
  const router = useRouter();
  const bulk = bulkLimit > 0;
  const id = useId();
  const reviewStart = useRef<HTMLParagraphElement>(null);
  const bulkBar = useRef<HTMLDivElement>(null);
  const [reviewing, setReviewing] = useState(false);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  // Past two seconds of waiting the bar says it is still working, so a slow answer does not look frozen.
  const [slow, setSlow] = useState(false);
  const [sending, setSending] = useState(0);
  const [message, setMessage] = useState('');
  const [details, setDetails] = useState<BulkCloseOutcome['skipped']>([]);
  const [error, setError] = useState('');
  const idOf = (r: OrderListEntry) => r.reference.replace('#', '');
  // A failure is about the orders that were ticked then: changing the ticks clears it, so Try again always resends exactly what the bar says.
  const selectableRows = rows.filter(r => r.selectable);
  const chosen = selectableRows.filter(r => ticked.has(idOf(r)));
  const full = chosen.length === bulkLimit;
  const remaining = selectableRows.length - chosen.length;
  const review = reviewing && chosen.length > 0;
  useEffect(() => {
    if (!review) return;
    // The button is sticky and may be hundreds of rows down. Bring the first selected row into view too.
    focusOrdersPart(reviewStart.current);
  }, [review]);
  const pick = (next: Set<string>) => {
    if (busy || next.size > bulkLimit) return;
    if (!next.size) setReviewing(false);
    setTicked(next); setError(''); setMessage(''); setDetails([]);
  };
  function toggle(id: string, on: boolean) {
    const next = new Set(chosen.map(idOf));
    if (on) next.add(id); else next.delete(id);
    pick(next);
  }
  // Fill unused places in list order. Never replace orders the owner picked by hand.
  function selectBatch() {
    const next = new Set(chosen.map(idOf));
    for (const r of selectableRows) {
      if (next.size === bulkLimit) break;
      next.add(idOf(r));
    }
    pick(next);
  }
  const limited = selectableRows.length > bulkLimit;
  const selectLabel = selectableRows.length === 1 ? `Select order ${selectableRows[0].reference}`
    : !limited ? `Select all ${selectableRows.length} that are ready, shipped or on their way`
    : chosen.length ? `Select ${bulkLimit - chosen.length} more in list order`
    : `Select first ${bulkLimit} of ${selectableRows.length} eligible orders`;

  useEffect(() => {
    if (!busy) return;
    const timer = setTimeout(() => setSlow(true), 2000);
    return () => clearTimeout(timer);
  }, [busy]);

  async function markDelivered() {
    if (busy || !chosen.length || chosen.length > bulkLimit) return;
    setBusy(true); setSlow(false); setSending(chosen.length); setMessage(''); setError('');
    try {
      const res = await fetch('/api/admin/orders/bulk', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: chosen.map(r => Number(idOf(r))) }),
      });
      const json = (await res.json()) as BulkResult;
      if (!json.success || !json.data) { setError(json.error ?? 'Could not update those orders. Try again.'); return; }
      const { closed, skipped } = json.data;
      const pickups = chosen.filter(r => r.pickup && closed.includes(Number(idOf(r)))).length;
      const delivered = closed.length - pickups;
      const alreadyComplete = skipped.filter(order => order.alreadyComplete).length;
      const needsAttention = skipped.length - alreadyComplete;
      const alreadyDone = alreadyComplete > 1 && alreadyComplete === chosen.length
        ? `All ${orders(alreadyComplete)} were already complete.`
        : `${orders(alreadyComplete)} ${alreadyComplete === 1 ? 'was' : 'were'} already complete.`;
      const result = [
        pickups && `${orders(pickups)} marked as picked up.`,
        delivered && `${orders(delivered)} marked delivered.`,
        alreadyComplete > 0 && alreadyDone,
        needsAttention > 0 && `${orders(needsAttention)} ${needsAttention === 1 ? 'needs' : 'need'} attention.`,
        'No emails were sent.',
      ].filter(Boolean);
      setTicked(new Set()); setReviewing(false);
      setMessage(result.join(' '));
      setDetails(skipped);
      router.refresh();
    } catch {
      setError('Could not confirm whether those orders were updated. Try again to complete any selected orders that are still eligible.');
    } finally {
      setBusy(false);
      setSlow(false);
    }
  }
  const shown = visibleFilters ? filters.slice(0, visibleFilters) : filters;
  const more = visibleFilters ? filters.slice(visibleFilters) : [];
  const filterUrl = (value: string, search = query) => {
    const params = new URLSearchParams({ filter: value });
    if (search) params.set('q', search);
    return `${basePath}?${params}`;
  };
  const chip = (filter: { value: string; label: string }) => (
    <Link key={filter.value} href={filterUrl(filter.value)}
      className={ui.preset} aria-current={filter.value === selected ? 'page' : undefined}>
      {filter.label}
    </Link>
  );

  const row = (r: OrderListEntry) => (
    <li key={r.href} className={ui.row}>
      {bulk && (r.selectable ? (
        <label className={styles.pick}>
          <input type="checkbox" checked={ticked.has(idOf(r))} disabled={busy || (full && !ticked.has(idOf(r)))}
            onChange={e => toggle(idOf(r), e.target.checked)} />
          <span className={styles.srOnly}>Select order {r.reference}</span>
        </label>
      ) : <span className={styles.pickGap} aria-hidden="true" />)}
      <Link href={r.href} className={`${ui.rowLink} ${styles.order}`}>
        <span className={styles.num}>{r.reference}</span>
        <span className={ui.rowText}>
          <span className={ui.rowName}>{r.title}</span>
          {r.items && <span className={styles.items}>{r.items}</span>}
          <span className={styles.badges}>
            {r.badges.map(badge => (
              <span key={badge.label} className={`${ui.badge} ${badge.tone === 'current' ? ui.badgeCurrent : badge.tone === 'warning' ? ui.badgeHidden : ''}`}>
                {badge.label}
              </span>
            ))}
          </span>
          <span className={`${ui.rowMeta} ${styles.meta}`}>
            <time dateTime={r.date.toISOString()} title={r.date.toLocaleDateString('en-US', { timeZone: 'UTC' })}>
              {r.dateLabel}
            </time>
            {r.context?.map((detail, index) => <span key={index}> &middot; {detail}</span>)}
          </span>
        </span>
        <span className={styles.money}>
          {r.total}
          {r.refunded && <small>&minus;{r.refunded} refunded</small>}
        </span>
      </Link>
      <CaretRight size={16} aria-hidden="true" className={styles.caret} />
    </li>
  );

  // Rows that name a group are listed under a heading per group, in the order given.
  const groups: { name: string | null; rows: OrderListEntry[] }[] = [];
  for (const r of review ? chosen : rows) {
    const name = r.group ?? null;
    const last = groups[groups.length - 1];
    if (last && last.name === name) last.rows.push(r);
    else groups.push({ name, rows: [r] });
  }

  return (
    <>
      {query !== undefined && (
        <form role="search" aria-label="Search orders" action={basePath} className={styles.search}>
          <input type="hidden" name="filter" value={selected} />
          <label htmlFor="order-search">Order number, name or email</label>
          <input id="order-search" className={ui.input} type="search" name="q" defaultValue={query}
            maxLength={254} autoComplete="off" enterKeyHint="search" />
          <button type="submit" className={ui.secondary} disabled={busy}>Search</button>
          {query && (
            <div className={styles.searchResult}>
              <span>{orders(rows.length)} shown</span>
              <Link className={styles.linkButton} href={filterUrl(selected, '')}>Clear search</Link>
            </div>
          )}
        </form>
      )}
      <nav className={styles.filters} aria-label="Filter orders">
        {shown.map(chip)}
      </nav>
      {more.length > 0 && (
        <details className={styles.more} open={more.some(f => f.value === selected)}>
          <summary>More statuses <CaretDown size={14} aria-hidden="true" className={styles.moreCaret} /></summary>
          <nav className={styles.moreList} aria-label="More statuses">{more.map(chip)}</nav>
        </details>
      )}
      {bulk && selectableRows.length > 0 && (
        <p ref={reviewStart} tabIndex={-1} className={styles.selectAll}>
          {review ? (
            <>
              <button type="button" className={styles.linkButton} onClick={() => {
                setReviewing(false);
                focusOrdersPart(reviewStart.current);
              }}>Show all results</button>
              <button type="button" className={`${styles.linkButton} ${styles.shortJump}`} aria-controls={id}
                onClick={() => focusOrdersPart(bulkBar.current)}>Batch actions</button>
            </>
          ) : (
            <button type="button" className={styles.linkButton} disabled={busy}
              onClick={() => (full || !remaining) ? pick(new Set()) : selectBatch()}>
              {full || !remaining ? 'Clear selection' : selectLabel}
            </button>
          )}
          {review ? <span>Showing only the {orders(chosen.length)} you selected.</span>
            : limited && <span>Choose up to {bulkLimit} at a time. {full && 'Uncheck an order to choose another.'}</span>}
        </p>
      )}
      {rows.length === 0 ? (
        <div className={ui.empty}>
          <p>{query ? 'No matching orders in this view.' : 'No orders in this view.'}</p>
          {query && selected !== 'all' && <Link className={ui.secondary} href={filterUrl('all')}>Search all orders</Link>}
        </div>
      ) : (
        groups.map((g, i) => (
          <section key={i} className={g.name ? styles.group : undefined} aria-label={g.name ?? undefined}>
            {g.name && <h2 className={styles.groupTitle}>{g.name} <span className={styles.groupCount}>{g.rows.length}</span></h2>}
            <ul className={ui.rows} aria-label={g.name ?? 'Orders'}>
              {g.rows.map(row)}
            </ul>
          </section>
        ))
      )}
      {bulk && (chosen.length > 0 || busy || message || error) && (
        <BulkBar count={chosen.length} pickups={chosen.filter(r => r.pickup).length} remaining={limited ? remaining : 0}
          busy={busy} slow={slow} sending={sending} message={message} details={details} error={error}
          barId={id} barRef={bulkBar} onBackToReview={review ? () => focusOrdersPart(reviewStart.current) : undefined}
          onReview={review || chosen.length === rows.length ? undefined : () => setReviewing(true)}
          onMark={markDelivered} onClear={() => pick(new Set())} onDismiss={() => { setMessage(''); setDetails([]); focusOrdersPart(reviewStart.current); }} />
      )}
    </>
  );
}

function focusOrdersPart(part: HTMLElement | null) {
  part?.focus({ preventScroll: true });
  part?.scrollIntoView?.({ block: 'start' });
}

const orders = (n: number) => `${n} ${n === 1 ? 'order' : 'orders'}`;

/**
 * The bar the owner pressed is where the answer shows: the wait, the result and, on a failure, Try again (which
 * resends the same ticked orders; the ticks stay). One status region stays mounted so screen readers hear each change.
 */
export function BulkBar({ count, pickups = 0, remaining = 0, busy, slow, sending, message, details = [], error, barId, barRef, onBackToReview, onReview, onMark, onClear, onDismiss }: {
  count: number;
  pickups?: number;
  remaining?: number;
  busy: boolean;
  /** Still waiting two seconds after pressing. */
  slow: boolean;
  /** How many orders went in the request being waited on. */
  sending: number;
  message: string;
  details?: BulkCloseOutcome['skipped'];
  barId?: string;
  barRef?: React.Ref<HTMLDivElement>;
  onBackToReview?: () => void;
  error: string;
  onReview?: () => void;
  onMark: () => void;
  onClear: () => void;
  onDismiss: () => void;
}) {
  const done = !busy && !error && count === 0 && Boolean(message);
  const mixed = pickups > 0 && pickups < count;
  const action = mixed ? 'Complete selected orders' : pickups ? 'Mark picked up' : 'Mark delivered';
  const working = mixed ? 'Completing selected orders…' : pickups ? 'Marking as picked up…' : 'Marking as delivered…';
  return (
    <div className={`${styles.bulkBar} ${error ? styles.bulkBarError : ''}`} id={barId} ref={barRef} tabIndex={-1}
      data-review={!!onBackToReview || undefined} role="region" aria-label="Selected orders">
      {!done && (
        <span>
          {onReview && !busy
            ? <button type="button" className={styles.linkButton} onClick={onReview}>Review {count} selected</button>
            : `${count} selected`}
          {remaining > 0 && ` · ${remaining} unselected`}
        </span>
      )}
      {!done && mixed && <span>{pickups} {pickups === 1 ? 'pickup' : 'pickups'} · {count - pickups} {count - pickups === 1 ? 'delivery' : 'deliveries'}</span>}
      {error && <p className={styles.bulkError} role="alert">{error}</p>}
      {!done && (
        <button type="button" className="btn btn-sm" onClick={onMark} disabled={busy}>
          {busy ? working : error ? 'Try again' : action}
        </button>
      )}
      {!done && <button type="button" className={styles.linkButton} onClick={onClear} disabled={busy}>Clear</button>}
      <p className={done || (busy && slow) ? styles.bulkStatus : styles.srOnly} role="status">
        {done ? message : busy && slow ? `Still updating ${orders(sending)}\u2026`
          : busy ? working : `${count} selected. ${action}.`}
      </p>
      {done && details.length > 0 && (
        <details className={styles.resultDetails}>
          <summary>Details for {orders(details.length)}</summary>
          <ul>
            {details.map(({ id, reason }) => <li key={id}>#{id}: {reason}</li>)}
          </ul>
        </details>
      )}
      {done && <button type="button" className={styles.linkButton} onClick={onDismiss}>Dismiss</button>}
      {onBackToReview && <button type="button" className={`${styles.linkButton} ${styles.shortJump}`}
        onClick={onBackToReview}>Back to selected orders</button>}
      {!done && !error && !(busy && slow) && <small>No email goes to the buyers.</small>}
    </div>
  );
}
