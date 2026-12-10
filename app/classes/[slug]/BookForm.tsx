'use client';

// The booking form on a class page (app/api/classes/book). In publiSH's template demos it books nothing.
import { useContext, useState } from 'react';
import { useRouter } from 'next/navigation';
import { SampleFormContext } from '@/components/ContactEmbed';
import PayStep from './PayStep';
import styles from '../classes.module.css';

interface DateOption {
  id: number;
  when: string;
  left: number;
  online: boolean;
}

export default function BookForm({ classId, kind, dates, courseLeft, open, cancelHours, pay, paid, publishableKey }: { classId: number; kind: 'class' | 'course'; dates: DateOption[]; courseLeft: number; open: boolean; cancelHours: number; pay: 'online' | 'there'; paid: boolean; publishableKey?: string | null }) {
  const router = useRouter();
  const sample = useContext(SampleFormContext);
  const firstOpen = dates.find((d) => d.left > 0)?.id ?? null;
  const [dateId, setDateId] = useState<number | null>(kind === 'class' ? firstOpen : null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [paying, setPaying] = useState<{ token: string; clientSecret: string; totalCents: number; taxCents: number } | null>(null);
  const left = kind === 'course' ? courseLeft : (dates.find((d) => d.id === dateId)?.left ?? 0);

  if (paying && publishableKey) return <PayStep publishableKey={publishableKey} {...paying} />;
  if (!open) {
    return (
      <div className={styles.panel}>
        <p className={styles.note}>Booking is closed for this one.</p>
      </div>
    );
  }
  if ((kind === 'class' && firstOpen === null) || (kind === 'course' && courseLeft === 0)) return <WaitForm classId={classId} kind={kind} dates={dates} sample={sample} />;

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError('');
    if (sample) {
      setNote('This is a sample site, so nothing was booked. On a real site, a confirmation email goes out with a private booking link.');
      return;
    }
    const f = new FormData(e.currentTarget);
    setBusy(true);
    try {
      const res = await fetch('/api/classes/book', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ classId, dateId, seats: Number(f.get('seats')), name: f.get('name'), email: f.get('email'), phone: f.get('phone'), website: f.get('website') }),
      });
      const json = (await res.json().catch(() => null)) as { success?: boolean; error?: string; data?: { token: string; status: string; clientSecret?: string; totalCents?: number; taxCents?: number } } | null;
      const d = json?.data;
      if (res.ok && json?.success && d?.clientSecret && publishableKey) setPaying({ token: d.token, clientSecret: d.clientSecret, totalCents: d.totalCents ?? 0, taxCents: d.taxCents ?? 0 });
      else if (res.ok && json?.success && d) router.push(`/booking/${d.token}?new=1`);
      else setError(json?.error ?? 'Something went wrong. Please try again.');
    } catch {
      setError('Could not reach the site. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className={styles.panel} onSubmit={submit}>
      {kind === 'class' && (
        <fieldset style={{ border: 0, margin: 0, padding: 0 }}>
          <legend className={styles.label} style={{ marginBottom: 8 }}>Pick a date</legend>
          <ul className={styles.dates}>
            {dates.map((d) => (
              <li key={d.id}>
                <label className={styles.date} data-full={d.left === 0 || undefined}>
                  <input type="radio" name="date" value={d.id} checked={dateId === d.id} disabled={d.left === 0} onChange={() => setDateId(d.id)} />
                  <span className={styles.dateWhen}>
                    {d.when}
                    {d.online ? ', online' : ''}
                  </span>
                  <span className={styles.dateLeft}>{d.left === 0 ? 'Full' : `${d.left} left`}</span>
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
      )}
      <div className={styles.field}>
        <label htmlFor="bk-seats" className={styles.label}>Seats</label>
        <select id="bk-seats" name="seats" className={styles.input} defaultValue="1">
          {Array.from({ length: Math.min(left, 20) }, (_, i) => (
            <option key={i + 1} value={i + 1}>{i + 1}</option>
          ))}
        </select>
      </div>
      <div className={styles.field}>
        <label htmlFor="bk-name" className={styles.label}>Your name</label>
        <input id="bk-name" name="name" required maxLength={100} autoComplete="name" className={styles.input} />
      </div>
      <div className={styles.two}>
        <div className={styles.field}>
          <label htmlFor="bk-email" className={styles.label}>Email</label>
          <input id="bk-email" name="email" type="email" required maxLength={254} autoComplete="email" className={styles.input} />
        </div>
        <div className={styles.field}>
          <label htmlFor="bk-phone" className={styles.label}>Phone (optional)</label>
          <input id="bk-phone" name="phone" type="tel" maxLength={30} autoComplete="tel" className={styles.input} />
        </div>
      </div>
      <input name="website" type="text" tabIndex={-1} autoComplete="off" aria-hidden="true" className={styles.trap} />
      {error && <p className={styles.error} role="alert">{error}</p>}
      {note && <p className={styles.note} role="status">{note}</p>}
      <button type="submit" className="btn" disabled={busy}>
        {busy ? 'Booking…' : paid && pay === 'online' ? 'Book and pay' : 'Book'}
      </button>
      <p className={styles.note}>
        You get an email with a private link to your booking. {paid && pay === 'online' ? `Cancel more than ${cancelHours} hours before and you get your money back.` : 'You can cancel from there until the class begins.'}
      </p>
    </form>
  );
}

/** When it is full: join the waiting list (app/api/classes/waitlist); the first in line is emailed when seats free up. */
function WaitForm({ classId, kind, dates, sample }: { classId: number; kind: 'class' | 'course'; dates: DateOption[]; sample: boolean }) {
  const [dateId, setDateId] = useState<number | null>(kind === 'class' ? (dates[0]?.id ?? null) : null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError('');
    if (sample) return setDone('This is a sample site, so nothing was saved.');
    const f = new FormData(e.currentTarget);
    setBusy(true);
    try {
      const res = await fetch('/api/classes/waitlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ classId, dateId, seats: Number(f.get('seats')), name: f.get('name'), email: f.get('email'), website: f.get('website') }),
      });
      const json = (await res.json().catch(() => null)) as { success?: boolean; error?: string } | null;
      if (res.ok && json?.success) setDone('You’re on the waiting list. We’ll email you if seats free up; the first to book gets them.');
      else setError(json?.error ?? 'Something went wrong. Please try again.');
    } catch {
      setError('Could not reach the site. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }
  if (done) return <div className={styles.panel}><p className={styles.note} role="status">{done}</p></div>;
  return (
    <form className={styles.panel} onSubmit={submit}>
      <p className={styles.label} style={{ margin: 0 }}>It’s full: join the waiting list</p>
      {kind === 'class' && dates.length > 1 && (
        <div className={styles.field}>
          <label htmlFor="wl-date" className={styles.label}>Date</label>
          <select id="wl-date" className={styles.input} value={dateId ?? ''} onChange={(e) => setDateId(Number(e.target.value))}>
            {dates.map((d) => <option key={d.id} value={d.id}>{d.when}</option>)}
          </select>
        </div>
      )}
      <div className={styles.two}>
        <div className={styles.field}>
          <label htmlFor="wl-name" className={styles.label}>Your name</label>
          <input id="wl-name" name="name" required maxLength={100} autoComplete="name" className={styles.input} />
        </div>
        <div className={styles.field}>
          <label htmlFor="wl-seats" className={styles.label}>Seats</label>
          <select id="wl-seats" name="seats" className={styles.input} defaultValue="1">
            {[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </div>
      </div>
      <div className={styles.field}>
        <label htmlFor="wl-email" className={styles.label}>Email</label>
        <input id="wl-email" name="email" type="email" required maxLength={254} autoComplete="email" className={styles.input} />
      </div>
      <input name="website" type="text" tabIndex={-1} autoComplete="off" aria-hidden="true" className={styles.trap} />
      {error && <p className={styles.error} role="alert">{error}</p>}
      <button type="submit" className="btn-outline" disabled={busy}>{busy ? 'Saving…' : 'Join the waiting list'}</button>
    </form>
  );
}
