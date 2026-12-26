'use client';

// Choosing a day and a time without typing a date: a month to tap in, and a list of times. The day is said back in full
// ("Saturday, January 9"), so a wrong one shows before it is saved.
import { useEffect, useId, useRef, useState } from 'react';
import { CalendarBlank, CaretLeft, CaretRight } from '@phosphor-icons/react';
import { addDays, addMonths, dayWords, endChoices, monthWeeks, monthWords, timeChoices } from '@/lib/day-time-words';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import css from './DayTime.module.css';

const WEEK = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function DayPicker({ id, labelId, value, onChange, min, today, invalid, describedBy, optional = false }: {
  id: string;
  /** The label's own id: the button is read as "Day, Saturday, January 9". */
  labelId: string;
  value: string;
  onChange: (day: string) => void;
  /** The first day that can be chosen. */
  min?: string;
  /** The site's own day. */
  today?: string;
  invalid?: boolean;
  describedBy?: string;
  optional?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [now] = useState(() => today ?? new Date().toISOString().slice(0, 10));
  /** The day the keyboard is on; its month is the one shown. */
  const [at, setAt] = useState(value || min || now);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  /** Where the keyboard goes next: 'still' leaves the page where it is, 'follow' brings the day into sight. */
  const move = useRef<'still' | 'follow' | null>(null);
  const uid = useId();
  // Always six rows, so going to another month moves nothing below it.
  const weeks = monthWeeks(at);
  while (weeks.length < 6) weeks.push(Array<null>(7).fill(null));
  const tooEarly = (d: string) => !!min && d < min;

  function show(on: boolean, keyboard = false) {
    if (on) {
      const from = value || now;
      setAt(tooEarly(from) ? min! : from);
      move.current = keyboard ? 'follow' : 'still';
    } else trigger.current?.focus();
    setOpen(on);
  }
  // The keyboard goes to the day it is on, when the month opens and when an arrow key moved it.
  useEffect(() => {
    if (!open || !move.current) return;
    // A finger or mouse opened it right there, so the page stays still. Someone on the keyboard needs to see the day.
    root.current?.querySelector<HTMLElement>(`[data-day="${at}"]`)?.focus({ preventScroll: move.current === 'still' });
    // Unless it opened behind the save bar or under the edge of the screen: then it comes up just far enough.
    const month = root.current?.querySelector<HTMLElement>('[data-month]');
    if (month && month.getBoundingClientRect().bottom > window.innerHeight - (parseFloat(getComputedStyle(month).scrollMarginBottom) || 0)) month.scrollIntoView({ block: 'nearest' });
    move.current = null;
  }, [open, at]);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', away);
    document.addEventListener('focusin', away);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('focusin', away);
    };
  }, [open]);

  function keys(e: React.KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      return show(false);
    }
    const to = { ArrowLeft: addDays(at, -1), ArrowRight: addDays(at, 1), ArrowUp: addDays(at, -7), ArrowDown: addDays(at, 7), PageUp: addMonths(at, -1), PageDown: addMonths(at, 1) }[e.key];
    if (!to || !(e.target as HTMLElement).dataset.day) return;
    e.preventDefault();
    move.current = 'follow';
    setAt(tooEarly(to) ? min! : to);
  }

  return (
    <div className={css.day} ref={root}>
      <button ref={trigger} id={id} type="button" className={`${ui.input} ${css.trigger}`} aria-labelledby={`${labelId} ${uid}-value`} aria-describedby={describedBy}
        aria-haspopup="dialog" aria-expanded={open} data-problem={invalid || undefined} data-empty={!value || undefined} onClick={(e) => show(!open, e.detail === 0)}>
        <span id={`${uid}-value`}>{value ? dayWords(value, now, 'short') : 'Choose a day'}</span>
        <CalendarBlank size={22} aria-hidden="true" />
      </button>
      {open && (
        <div data-month="" className={css.month} role="dialog" aria-label="Choose a day" onKeyDown={keys}>
          <div className={css.head}>
            <button type="button" aria-label="Month before" disabled={!!min && addMonths(at, -1).slice(0, 7) < min.slice(0, 7)} onClick={() => { const to = addMonths(at, -1); setAt(tooEarly(to) ? min! : to); }}><CaretLeft size={20} weight="bold" aria-hidden="true" /></button>
            <strong aria-live="polite">{monthWords(at)}</strong>
            <button type="button" aria-label="Next month" onClick={() => setAt(addMonths(at, 1))}><CaretRight size={20} weight="bold" aria-hidden="true" /></button>
          </div>
          <table>
            <thead><tr>{WEEK.map((d) => <th key={d} scope="col" abbr={d}>{d.slice(0, 3)}</th>)}</tr></thead>
            <tbody>
              {weeks.map((w, i) => (
                <tr key={i}>
                  {w.map((d, n) => (
                    <td key={n}>
                      {d && (
                        <button type="button" data-day={d} tabIndex={d === at ? 0 : -1} disabled={tooEarly(d)} aria-pressed={d === value} aria-label={`${dayWords(d, now)}${d === now ? ', today' : ''}`} data-today={d === now || undefined}
                          onClick={() => { onChange(d); show(false); }}>
                          {Number(d.slice(8))}
                        </button>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {optional && value && <button type="button" className={css.clear} onClick={() => { onChange(''); show(false); }}>No day</button>}
        </div>
      )}
    </div>
  );
}

type TimeProps = { id: string; 'aria-invalid'?: true; 'aria-describedby'?: string; value: string; onChange: (time: string) => void };

export function StartTime({ value, onChange, ...p }: TimeProps) {
  return (
    <select {...p} className={ui.select} aria-required value={value.slice(0, 5)} onChange={(e) => onChange(e.target.value)}>
      <option value="">Choose a time</option>
      {timeChoices(value).map((g) => (
        <optgroup key={g.part} label={g.part}>
          {g.times.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
        </optgroup>
      ))}
    </select>
  );
}

/** After a start on the same day: only later times, each with how long that makes it. */
export function EndTime({ starts, sameDay = true, lastDay = true, value, onChange, ...p }: TimeProps & { starts: string; sameDay?: boolean; lastDay?: boolean }) {
  if (!starts || !sameDay) return <StartTime value={value} onChange={onChange} {...p} />;
  return (
    <select {...p} className={ui.select} aria-required value={value.slice(0, 5)} onChange={(e) => onChange(e.target.value)}>
      <option value="">Choose a time</option>
      {endChoices(starts, value).map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
      {lastDay && <option disabled>Midnight or later: also choose the last day, under More choices</option>}
    </select>
  );
}
