'use client';

// "Your booking" on the class pages: the bookings made on this device (lib/my-bookings.ts), each with the way to see or
// cancel it. None kept here: a line under the classes says where the link is (BookedHint).
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { forgetAll, forgetBooking, myBookings, rememberBooking, type MyBooking } from '@/lib/my-bookings';
import styles from './MyBookings.module.css';

export default function MyBookings() {
  const [list, setList] = useState<MyBooking[] | null>(null);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- this device's storage is only there in the browser
  useEffect(() => setList(myBookings()), []);
  // The button that was pressed is gone: say that it worked, and keep the keyboard here.
  const [off, setOff] = useState(false);
  const said = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (off) said.current?.focus(); }, [off]);
  if (!list?.length) return off ? <p ref={said} tabIndex={-1} role="status" className={styles.off}>Taken off this screen. Nothing was cancelled. The link in our email still opens the booking.</p> : null;
  return (
    <section className={styles.mine} aria-labelledby="my-bookings">
      <h2 id="my-bookings">{list.length === 1 ? 'Your booking' : 'Your bookings'}</h2>
      <ul>
        {list.map((b) => {
          const see = b.change === true ? 'See, change or cancel' : 'See or cancel';
          return (
          <li key={b.token}>
            <span><strong>{b.name}</strong>{b.when}</span>
            <Link href={`/booking/${encodeURIComponent(b.token)}?change=1`} className="btn-outline" aria-label={`${see} ${b.name}`}>{see}</Link>
          </li>
          );
        })}
      </ul>
      <p className={styles.notMine}><button type="button" onClick={() => { forgetAll(); setList([]); setOff(true); }}>
        {/* What the button does, never whether they are booked: the shop may have called it off since. */}
        <span className="plain-only">{list.length === 1 ? 'Hide this box. Your booking does not change.' : 'Hide this box. Your bookings do not change.'}</span>
        <span className="own-css-only">{list.length === 1 ? 'Take it off this screen' : 'Take them off this screen'}</span>
      </button></p>
    </section>
  );
}

/** Under the classes, for someone who booked and has none kept here. */
export function BookedHint({ contact }: { /** Where to write to the business. */ contact: string }) {
  const [none, setNone] = useState(false);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- this device's storage is only there in the browser
  useEffect(() => setNone(!myBookings().length), []);
  return none ? <p className={styles.hint}>Booked already? To see, change or cancel it, open the link in our email. Can’t find it? <Link href={contact}>Contact us</Link></p> : null;
}

/** On the booking page itself: keeps it on this device just after it was made, drops it once it is cancelled (also when
 *  the shop called it off, and it has no dates left). */
export function KeepBooking({ booking, fresh, cancelled }: { booking: MyBooking; fresh: boolean; cancelled: boolean }) {
  const { token, name, when, begins, change } = booking;
  useEffect(() => {
    if (cancelled) forgetBooking(token);
    // Only where it was made: opening the emailed link on a borrowed computer leaves nothing behind.
    // One that is kept here already follows its booking to another day.
    else if (begins > 0 && (fresh || myBookings().some((b) => b.token === token))) rememberBooking({ token, name, when, begins, change });
  }, [token, name, when, begins, change, fresh, cancelled]);
  return null;
}
