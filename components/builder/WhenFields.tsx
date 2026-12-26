'use client';

// "When it shows" in a section's settings: a first and last day (a time only when it matters), and
// Every year. Empty means always. The dates are on the site's clock (lib/builder/when.ts).
import { useState } from 'react';
import { cleanShow, showLabel, showPhase, type ShowWhen } from '@/lib/builder/when';
import styles from './Editor.module.css';

/**
 * "More options" in a section's settings: the advanced groups (When it shows, Link to this section) in one fold,
 * closed unless one of them has a value (`set`). Once open (by the owner, or because a value arrived, e.g. from Undo)
 * it stays open, so clearing a box never closes the fold under the cursor. Give it a key per section.
 */
export function MoreOptions({ set, children }: { set: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(set);
  const [wasSet, setWasSet] = useState(set);
  // A value arriving while closed (Undo, a template) opens it: adjusted while drawing, not in an effect.
  if (set !== wasSet) {
    setWasSet(set);
    if (set) setOpen(true);
  }
  return (
    <details className={styles.moreOptions} open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>More options</summary>
      <div className={styles.moreOptionsBody}>{children}</div>
    </details>
  );
}

const datePart = (v?: string) => (v ? v.slice(0, 10) : '');
const timePart = (v?: string) => (v && v.length > 10 ? v.slice(11, 16) : '');
const join = (date: string, time: string) => (date ? (time ? `${date}T${time}` : date) : undefined);

export default function WhenFields({ id, show, now, onChange }: { id: string; show?: ShowWhen; now: string; onChange: (next: ShowWhen | undefined) => void }) {
  const s = show ?? {};
  const set = (patch: Partial<ShowWhen>) => {
    const next: ShowWhen = { ...s, ...patch };
    const from = next.from || undefined;
    const until = next.until || undefined;
    if (!from && !until) return onChange(undefined);
    onChange({ ...(from ? { from } : {}), ...(until ? { until } : {}), ...(next.yearly && from && until ? { yearly: true } : {}) });
  };
  const checked = cleanShow(show ?? null);
  const label = checked.ok ? showLabel(show, now) : null;
  const phase = checked.ok ? showPhase(show, now) : 'always';
  const status = !checked.ok
    ? null
    : phase === 'now'
      ? `${label}. Visitors see it now.`
      : phase === 'soon'
        ? `${label}. Visitors don’t see it yet.`
        : phase === 'ended'
          ? `${label}. Visitors no longer see it; change the dates to use it again.`
          : null;

  return (
    <section className={styles.group} aria-label="When it shows">
      <h3 className={styles.groupTitle}>When it shows</h3>
      <p className={styles.help}>Leave the days empty to show it all the time. It appears and goes by itself, with no need to publish again.</p>
      {(['from', 'until'] as const).map((k) => (
        <div key={k} className={styles.field}>
          <label htmlFor={`${id}-${k}`} className={styles.label}>{k === 'from' ? 'First day' : 'Last day'}</label>
          <div className={styles.two}>
            <input
              id={`${id}-${k}`}
              type="date"
              className={styles.input}
              value={datePart(s[k])}
              onChange={(e) => {
                // While a day is half typed the box reports "" (badInput): keep what was there.
                if (!e.target.value && e.target.validity.badInput) return;
                set({ [k]: join(e.target.value, timePart(s[k])) });
              }}
            />
            <input
              type="time"
              className={styles.input}
              aria-label={k === 'from' ? 'Starting time (optional)' : 'Ending time (optional)'}
              value={timePart(s[k])}
              disabled={!s[k]}
              onChange={(e) => {
                if (!e.target.value && e.target.validity.badInput) return;
                set({ [k]: join(datePart(s[k]), e.target.value) });
              }}
            />
          </div>
          <p className={styles.help}>{k === 'from' ? 'From the start of the day, or from a time.' : 'To the end of the day, or until a time.'}</p>
        </div>
      ))}
      <label className={styles.toggle}>
        <input type="checkbox" checked={!!s.yearly} disabled={!(s.from && s.until)} onChange={(e) => set({ yearly: e.target.checked })} />
        <span>Every year</span>
      </label>
      {!(s.from && s.until) && <p className={styles.help}>Every year needs both days, e.g. 20 Dec to 2 Jan for holiday hours.</p>}
      {!checked.ok && <p className={styles.schedError} role="alert">{checked.error}</p>}
      {status && <p className={styles.note} role="status">{status}</p>}
      {show && (
        <button type="button" className={styles.inlineLink} onClick={() => onChange(undefined)}>
          Show it all the time
        </button>
      )}
    </section>
  );
}
