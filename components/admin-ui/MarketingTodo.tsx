'use client';

// Admin → Report, "This month" (lib/marketing-todo.ts): the client's own marketing to-do, above the numbers. Like
// Get started: the items the site can see tick themselves (worked out on load); the client ticks the rest, saved
// at once (PUT /api/admin/marketing). A new month starts unticked; nothing says "behind". Below, the client's own
// switch for the report email on the 1st.
import { useState } from 'react';
import { CheckCircle, Circle } from '@phosphor-icons/react';
import { WEEKS, type HandTick } from '@/lib/marketing-todo-items';
import type { ClientTodo } from '@/lib/marketing-todo';
import styles from './MarketingTodo.module.css';

const external = (href: string) => /^https?:\/\//.test(href);

export default function MarketingTodo({ todo, monthLabel, beforeLive = false }: { todo: ClientTodo; monthLabel: string; beforeLive?: boolean }) {
  const [ticks, setTicks] = useState<Record<string, boolean>>(() => {
    const t: Record<string, boolean> = {};
    for (const l of todo.lines) {
      if (l.tick) t[l.tick] = l.done;
      l.weeks?.forEach((w, i) => (t[`gpost${i + 1}`] = w));
    }
    return t;
  });
  const [reportOff, setReportOff] = useState(todo.reportOff);
  const [status, setStatus] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  async function put(body: object, undo: () => void): Promise<void> {
    setStatus(null);
    try {
      const res = await fetch('/api/admin/marketing', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const json = (await res.json().catch(() => null)) as { success?: boolean; error?: string } | null;
      if (!res.ok || !json?.success) throw new Error(json?.error || 'not saved');
      setStatus({ tone: 'ok', text: 'Saved.' });
    } catch (err) {
      undo();
      setStatus({ tone: 'error', text: `That didn’t save (${err instanceof Error ? err.message : 'try again'}). Nothing changed.` });
    }
  }
  const tick = (t: HandTick, done: boolean) => {
    setTicks((x) => ({ ...x, [t]: done }));
    void put({ tick: t, done }, () => setTicks((x) => ({ ...x, [t]: !done })));
  };
  const switchReport = (off: boolean) => {
    setReportOff(off);
    void put({ reportOff: off }, () => setReportOff(!off));
  };

  const doneOf = (id: string, fallback: boolean) => {
    if (id === 'gposts') return Array.from({ length: WEEKS }, (_, i) => ticks[`gpost${i + 1}`]).every(Boolean);
    const line = todo.lines.find((l) => l.id === id);
    return line?.tick ? !!ticks[line.tick] : fallback;
  };
  const done = todo.lines.filter((l) => doneOf(l.id, l.done)).length;

  return (
    <section className={styles.box} aria-labelledby="todo-title">
      <div>
        <h2 id="todo-title" className={styles.h2}>
          This month · {done} of {todo.lines.length} done
        </h2>
        <p className={styles.lead}>Your marketing for {monthLabel}. Two items tick themselves when your site sees them done; tick the rest as you go. Next month starts fresh.</p>
      </div>
      <ul className={styles.items}>
        {todo.lines.map((l) => {
          const isDone = doneOf(l.id, l.done);
          const id = `todo-${l.id}`;
          const open = (
            <a className={styles.open} href={l.href} {...(external(l.href) ? { target: '_blank', rel: 'noreferrer' } : {})}>
              {l.auto ? (l.id === 'reviews' ? 'Reviews' : 'Checks') : 'Open'}
              {external(l.href) ? ' ↗' : ''}
            </a>
          );
          return (
            <li key={l.id} className={styles.item} data-done={isDone || undefined}>
              <span className={styles.mark}>
                {l.tick ? (
                  <input id={id} type="checkbox" checked={!!ticks[l.tick]} onChange={(e) => tick(l.tick!, e.target.checked)} aria-describedby={`${id}-why`} />
                ) : isDone ? (
                  <CheckCircle size={20} weight="fill" aria-hidden="true" />
                ) : (
                  <Circle size={20} aria-hidden="true" />
                )}
              </span>
              <span className={styles.text}>
                {l.tick ? (
                  <label htmlFor={id} className={styles.label}>{l.label}</label>
                ) : (
                  <span className={styles.label} style={{ cursor: 'default' }}>
                    {l.label}
                    <span className="sr-only">{isDone ? ' (done)' : ' (not yet)'}</span>
                  </span>
                )}
                <span id={`${id}-why`} className={styles.why}>{l.why}</span>
                {l.auto && (
                  <span className={styles.state}>
                    {l.status}
                    <span className={styles.tag}> · ticks itself</span>
                  </span>
                )}
                {l.weeks && (
                  <span className={styles.weeks} role="group" aria-label={`${l.label}: one tick a week`}>
                    {l.weeks.map((_, i) => {
                      const t = `gpost${i + 1}` as HandTick;
                      return (
                        <label key={t} className={styles.week}>
                          <input type="checkbox" checked={!!ticks[t]} onChange={(e) => tick(t, e.target.checked)} />
                          Week {i + 1}
                        </label>
                      );
                    })}
                  </span>
                )}
              </span>
              {open}
            </li>
          );
        })}
      </ul>
      <div className={styles.foot}>
        {beforeLive ? (
          <p className={styles.note}>The report email on the 1st of each month starts once your site is live.</p>
        ) : todo.flags.boardReportOff ? (
          <p className={styles.note}>The monthly report email is switched off for your site. Ask your web host to turn it back on.</p>
        ) : (
          <label className={styles.switch}>
            <input type="checkbox" checked={!reportOff} onChange={(e) => switchReport(!e.target.checked)} />
            Email me this report and list on the 1st of each month
          </label>
        )}
        {status && (
          <p className={styles.status} data-tone={status.tone} role={status.tone === 'error' ? 'alert' : 'status'}>
            {status.text}
          </p>
        )}
      </div>
    </section>
  );
}
