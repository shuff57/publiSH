'use client';

// The people booked on one day of a class: the name and how many are coming, and under it their phone and email to tap,
// in the same place for everyone. Used on Admin → Classes and on a class's own page. Never in pages: a very long list opens with one press.
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { peopleWords } from '@/lib/class-words';
import styles from './Classes.module.css';

export interface PersonLine {
  id: number;
  name: string;
  email: string;
  phone: string | null;
  seats: number;
}

/** Bookings shown before "Show everyone". */
export const SHOWN_AT_ONCE = 30;

/** One person. On a phone "Cancel booking" sits on the name's own line, so a closed booking takes no line for it; on a
 *  computer it is beside the phone and email, not across the page. */
function Person({ p, says, note, ask }: { p: PersonLine; says?: string; note?: ReactNode; ask?: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const opener = useRef<HTMLButtonElement>(null), question = useRef<HTMLDivElement>(null);
  // The question takes the keyboard, and gives it back when they keep the booking.
  useEffect(() => {
    if (!open) return;
    const from = opener.current;
    question.current?.focus();
    return () => from?.focus();
  }, [open]);
  const close = () => setOpen(false);
  return (
    <li className={styles.person}>
      <div className={styles.personHead}>
        <span className={styles.who}>
          <strong>{p.name}</strong>
          <span>{says ? `${peopleWords(p.seats)} · ${says}` : peopleWords(p.seats)}</span>
        </span>
        <div className={styles.reach}>
          {p.phone && <a href={`tel:${p.phone.replace(/[^\d+]/g, '')}`} aria-label={`Call ${p.name}, ${p.phone}`}>{p.phone}</a>}
          <a href={`mailto:${p.email}`} aria-label={`Email ${p.name}, ${p.email}`}>{p.email}</a>
        </div>
        {ask && (
          <button ref={opener} type="button" className={styles.moreButton} aria-expanded={open} aria-controls={id} aria-label={`Cancel booking: ${p.name}`} onClick={() => setOpen(!open)}>
            Cancel booking
          </button>
        )}
      </div>
      {note && <p className={styles.note}>{note}</p>}
      {ask && <div id={id} ref={question} tabIndex={-1} role="group" aria-label={`Cancel ${p.name}’s booking?`} hidden={!open} className={styles.question}>{open && ask(close)}</div>}
    </li>
  );
}

/** `says`: how they pay, beside how many come. `note`: what they wrote, always in sight. `ask`: the question that opens under a person, on the class's own page. */
export default function ClassPeople<P extends PersonLine>({ people, says, note, ask }: { people: P[]; says?: (p: P) => string; note?: (p: P) => ReactNode; ask?: (p: P, close: () => void) => ReactNode }) {
  const line = (p: P) => <Person key={p.id} p={p} says={says?.(p)} note={note?.(p)} ask={ask && ((close) => ask(p, close))} />;
  const rest = people.slice(SHOWN_AT_ONCE);
  return (
    <>
      <ul className={styles.people}>{people.slice(0, SHOWN_AT_ONCE).map(line)}</ul>
      {rest.length > 0 && (
        <details className={styles.more}>
          <summary>
            <span className={styles.closed}>Show everyone ({rest.length} more {rest.length === 1 ? 'name' : 'names'})</span>
            <span className={styles.opened}>Show fewer names</span>
          </summary>
          <ul className={styles.people}>{rest.map(line)}</ul>
        </details>
      )}
    </>
  );
}
