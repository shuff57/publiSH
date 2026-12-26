'use client';

// "Change the day" on a booking's own page: the other days with room for everyone in it, one press, and the old place is
// kept until then (app/api/booking/[token]/move). A plain form: it works before its script has arrived.
import { useState } from 'react';
import styles from '../../classes/classes.module.css';

export interface OtherDay { id: number; day: string; time: string; left: number; online: boolean }

export default function MoveDay({ action, days, now, places, open = false }: { action: string; days: OtherDay[]; /** The day it is on now. */ now: string; places: number; open?: boolean }) {
  // One day only is chosen for them; of more, they choose, as when they booked.
  const [id, setId] = useState<number | null>(days.length === 1 ? days[0].id : null);
  const [wrong, setWrong] = useState(false);
  const [busy, setBusy] = useState(false);
  const to = days.find((d) => d.id === id);
  return (
    <details id="day" className={styles.move} open={open || undefined}>
      <summary className="btn-outline">Change the day</summary>
      <form
        method="post"
        action={action}
        aria-label="Change the day"
        onSubmit={(e) => {
          if (busy) return e.preventDefault();
          if (to) return setBusy(true);
          e.preventDefault();
          setWrong(true);
          e.currentTarget.querySelector<HTMLInputElement>('[name="date"]')?.focus();
        }}
      >
        <fieldset className={styles.step}>
          <legend className={styles.stepTitle}>Pick another day</legend>
          <p className={styles.note}>You keep your {places === 1 ? 'place' : `${places} places`} on {now} until you press the button.</p>
          {wrong && !to && <p id="mv-day-e" className={styles.fieldError} role="alert">Pick a day.</p>}
          <ul className={styles.dates}>
            {days.map((d) => (
              <li key={d.id}>
                <label className={styles.date}>
                  <input type="radio" name="date" value={d.id} checked={id === d.id} aria-describedby={wrong && !to ? 'mv-day-e' : undefined} onChange={() => setId(d.id)} />
                  <span className={styles.dateWhen}>
                    <strong>{d.day}</strong>
                    <span>{d.time}{d.online ? ', online' : ''}</span>
                  </span>
                  <span className={styles.dateLeft}>{`${d.left} ${d.left === 1 ? 'place' : 'places'} left`}</span>
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
        <button type="submit" className={`btn ${styles.go}`} data-working={busy || undefined}>{busy ? 'Moving…' : to ? `Move my booking to ${to.day}` : 'Move my booking'}</button>
      </form>
    </details>
  );
}
