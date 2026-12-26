'use client';

// Small parts the class screens share (ClassForm, ClassDates): what a save did, one box with its problem beside it, and
// one day with its two times.
import { useEffect, useRef, type ReactNode } from 'react';
import { twoHoursOn, type DayFields } from '@/lib/class-words';
import { timeWords } from '@/lib/day-time-words';
import { DayPicker, EndTime, StartTime } from './DayTime';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from './Classes.module.css';

export type Reply = { ok: boolean; error?: string; field?: string; index?: number; data?: Record<string, unknown> };

/** One request to the class API. No connection is an answer too: nothing typed is lost. `unsure`: what to say when
 *  something new may or may not have arrived, so that nobody adds it a second time. */
export async function callClasses(url: string, method: string, body?: object, unsure?: string): Promise<Reply> {
  const offline = navigator.onLine === false;
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).catch(() => null);
  // It may have arrived before the connection dropped, so adding it again could make a second one.
  if (!res) return { ok: false, error: unsure && !offline ? unsure : 'We could not connect. What you typed is still here. Check your internet, then try again.' };
  const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; field?: string; index?: number; data?: Record<string, unknown> };
  if (res.ok && json.success) return { ok: true, data: json.data };
  // An answer without words is a failure part-way: some of it may be saved, so never say that nothing was.
  return { ok: false, error: json.error || (unsure || 'Something went wrong. Load this page again to see what was saved, before you try again.'), field: json.field, index: json.index };
}

export type Say = { tone: 'ok' | 'error'; text: string };

/** What just happened, in words. It takes the focus, so it is seen, and read out, wherever the page was. */
export function Said({ say, children }: { say: Say; children?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus(), [say]);
  return (
    <div ref={ref} tabIndex={-1} className={styles.said} data-tone={say.tone} role={say.tone === 'error' ? 'alert' : 'status'}>
      {say.text}
      {children}
    </div>
  );
}

/** A labelled box; `problem` shows under it and is read out with it. */
export function Box({
  id,
  label,
  optional,
  help,
  problem,
  className,
  children,
}: {
  id: string;
  label: string;
  optional?: boolean;
  help?: ReactNode;
  problem?: string;
  className?: string;
  children: (props: { id: string; 'aria-invalid'?: true; 'aria-describedby'?: string }) => ReactNode;
}) {
  const about = [problem ? `${id}-problem` : '', help ? `${id}-help` : ''].filter(Boolean).join(' ');
  return (
    <div className={`${ui.field} ${className ?? ''}`}>
      <label id={`${id}-label`} htmlFor={id} className={ui.label}>
        {label}
        {optional && <> <span className={ui.optional}>(you can leave this empty)</span></>}
      </label>
      {children({ id, 'aria-invalid': problem ? true : undefined, 'aria-describedby': about || undefined })}
      {problem && <p id={`${id}-problem`} className={ui.fieldError} style={{ margin: 0 }}>{problem}</p>}
      {help && <p id={`${id}-help`} className={ui.help}>{help}</p>}
    </div>
  );
}

export type DayProblems = Partial<Record<keyof DayFields, string>>;

/**
 * Day, starts, ends: a month to tap in and two lists of times. The end follows the start by two hours until the owner
 * sets it.
 */
export function DayBoxes({ id, value, onChange, problems = {}, today, lastDay = true, lastTimes }: {
  id: string;
  value: DayFields;
  onChange: (d: DayFields) => void;
  problems?: DayProblems;
  today?: string;
  /** There is a "Last day" box to go with it (LastDayBox). */
  lastDay?: boolean;
  /** The times of the last class: one press while no time is chosen. */
  lastTimes?: { starts: string; ends: string };
}) {
  const follows = !value.ends || value.ends === twoHoursOn(value.starts);
  const sameDay = !value.endDay || value.endDay === value.day;
  return (
    <div className={styles.times}>
      <Box id={`${id}-day`} label="Day" problem={problems.day}>
        {(p) => <DayPicker id={p.id} labelId={`${p.id}-label`} invalid={p['aria-invalid']} describedBy={p['aria-describedby']} min={today} today={today} value={value.day} onChange={(day) => onChange({ ...value, day })} />}
      </Box>
      <Box id={`${id}-starts`} label="Starts" problem={problems.starts}>
        {(p) => (
          <StartTime {...p} value={value.starts}
            onChange={(starts) => onChange({ ...value, starts, ends: follows || (sameDay && value.ends <= starts) ? twoHoursOn(starts) : value.ends })} />
        )}
      </Box>
      <Box id={`${id}-ends`} label="Ends" problem={problems.ends}>
        {(p) => <EndTime {...p} starts={value.starts} sameDay={sameDay} lastDay={lastDay} value={value.ends} onChange={(ends) => onChange({ ...value, ends })} />}
      </Box>
      {lastTimes && !value.starts && !value.ends && (
        <button type="button" className={styles.lastTimes} onClick={() => { onChange({ ...value, ...lastTimes }); document.getElementById(`${id}-starts`)?.focus(); }}>
          Use {timeWords(lastTimes.starts)} to {timeWords(lastTimes.ends)} again
        </button>
      )}
    </div>
  );
}

/** Only for a class that goes past midnight or lasts several days in a row. */
export function LastDayBox({ id, value, onChange, problem, today }: { id: string; value: DayFields; onChange: (d: DayFields) => void; problem?: string; today?: string }) {
  return (
    <Box id={`${id}-endDay`} label="Last day, if it ends on a different day" optional problem={problem} className={styles.short}>
      {(p) => <DayPicker id={p.id} labelId={`${p.id}-label`} invalid={p['aria-invalid']} describedBy={p['aria-describedby']} min={value.day || today} today={today} optional value={value.endDay} onChange={(endDay) => onChange({ ...value, endDay })} />}
    </Box>
  );
}

export function LinkBox({ id, value, onChange, problem }: { id: string; value: string; onChange: (v: string) => void; problem?: string }) {
  return (
    <Box id={id} label="Video call link, if it is online" optional problem={problem} help="Only people who book get this link.">
      {(p) => <input {...p} type="url" className={ui.input} placeholder="https://zoom.us/j/123" value={value} onChange={(e) => onChange(e.target.value)} />}
    </Box>
  );
}

/** Puts the cursor in the first box with a problem, opening any closed part around it. Call once the problems are drawn. */
export function goToProblem(root: HTMLElement | null) {
  const el = root?.querySelector<HTMLElement>('[aria-invalid="true"], [data-problem]');
  if (!el) return;
  for (let d = el.closest('details'); d; d = d.parentElement?.closest('details') ?? null) d.open = true;
  el.focus();
}
