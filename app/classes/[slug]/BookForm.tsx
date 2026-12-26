'use client';

// The booking form on a class page (app/api/classes/book). In publiSH's template demos it books nothing.
import { useContext, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { SampleFormContext } from '@/components/ContactEmbed';
import PayStep from './PayStep';
import { ENDS_IN_COM, FIX_ONE, emailProblem, emailSuggestion, emailWords, keepButtonInSight, nameProblem, notYet, onlyAddsCom, withEnding } from '@/lib/form-help';
import { formatPrice } from '@/lib/utils';
import styles from '../classes.module.css';

interface DateOption {
  id: number;
  when: string;
  /** "Sunday, December 27" and "10 AM to noon". */
  day: string;
  time: string;
  left: number;
  online: boolean;
}

type Problems = { day?: string; name?: string; email?: string };
/** What is still wrong, in the order of the form. */
const toFix = (w: Problems) => (['day', 'name', 'email'] as const).flatMap((k) => (w[k] ? [[k, w[k]] as const] : []));
/** To the box itself: for the day, the first one that can be picked. */
const toBox = (form: HTMLFormElement, field: keyof Problems) => form.querySelector<HTMLInputElement>(`[name="${field === 'day' ? 'date' : field}"]:not([disabled])`)?.focus();

export default function BookForm({
  classId,
  kind,
  dates,
  courseLeft,
  open,
  cancelHours,
  pay,
  paid,
  publishableKey,
  stripeAccount,
  remind = false,
  pick = { dateId: null, seats: null },
  giftCards = false,
  passes = false,
  tax = false,
  priceCents = 0,
  who = '',
}: {
  classId: number;
  kind: 'class' | 'course';
  dates: DateOption[];
  courseLeft: number;
  open: boolean;
  cancelHours: number;
  pay: 'online' | 'there';
  paid: boolean;
  publishableKey?: string | null;
  stripeAccount?: string | null;
  /** Offer the unticked "Email me a reminder if I don't finish" box (lib/cart-reminders.ts). */
  remind?: boolean;
  /** The date and seats a cart reminder's link chose; only used if that date still has the seats. */
  pick?: { dateId: number | null; seats: number | null };
  /** A gift card can pay for it (lib/gift-redeem.ts): offered when paying online. */
  giftCards?: boolean;
  /** Offer "Use a class pass" (lib/class-pass-booking.ts): a single class that costs something, where passes are used. */
  passes?: boolean;
  /** Sales tax is added to a class paid online (Admin → Settings), so the total before paying says so. */
  tax?: boolean;
  /** The price of one place, for the total above the button. */
  priceCents?: number;
  /** What the class's own words say about children and grown-ups (lib/class-words.ts whoCanCome): said where they count, unless the
   *  page says them right above the form. */
  who?: string;
}) {
  const router = useRouter();
  const sample = useContext(SampleFormContext);
  const firstOpen = dates.find((d) => d.left > 0)?.id ?? null;
  const picked = pick.dateId !== null && dates.some((d) => d.id === pick.dateId && d.left > 0) ? pick.dateId : null;
  // One day only is chosen for them; of more, or when the day they came for is full, they choose: a day booked by not looking is the worst mistake here.
  const openDays = dates.filter((d) => d.left > 0).length;
  const [dateId, setDateId] = useState<number | null>(kind === 'class' ? (picked ?? (openDays === 1 && pick.dateId === null ? firstOpen : null)) : null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  /** What to fix, by box. A box's message goes as soon as it is typed in again. */
  const [wrong, setWrong] = useState<Problems>({});
  const [guess, setGuess] = useState<string | null>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const [people, setPeople] = useState(pick.seats ?? 1);
  const [withPass, setWithPass] = useState(false);
  const [paying, setPaying] = useState<{ token: string; clientSecret: string; totalCents: number; taxCents: number; giftCents?: number } | null>(null);
  const left = kind === 'course' ? courseLeft : (dates.find((d) => d.id === dateId)?.left ?? Math.max(0, ...dates.map((d) => d.left)));
  const most = Math.min(left, 20);
  /** Never more than the chosen day has room for. */
  const seats = Math.max(1, Math.min(people, most));
  const fixes = toFix(wrong);
  const chosen = kind === 'class' ? dates.find((d) => d.id === dateId) : dates[0];

  if (paying && publishableKey) return <PayStep publishableKey={publishableKey} stripeAccount={stripeAccount} {...paying} />;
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
    const form = e.currentTarget;
    const f = new FormData(form);
    const problems = { day: kind === 'class' && dateId === null ? 'Pick a day.' : undefined, name: nameProblem(String(f.get('name') ?? '')) ?? undefined, email: emailProblem(String(f.get('email') ?? '')) ?? undefined };
    setWrong(problems);
    const first = toFix(problems)[0];
    if (first) {
      toBox(form, first[0]);
      // After the move: leaving the email box looks for a guess of its own.
      if (problems.email && !document.documentElement.hasAttribute('data-own-css')) setGuess(withEnding(String(f.get('email') ?? '')));
      // The days are far above the button: there "Pick a day." over them is what has to stay in sight.
      if (first[0] !== 'day') keepButtonInSight(form, document.activeElement instanceof HTMLElement && form.contains(document.activeElement) ? document.activeElement : null);
      return;
    }
    if (withPass && !String(f.get('passCode') ?? '').trim()) {
      setError('Type the pass code from your pass email.');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/classes/book', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ classId, dateId, seats: Number(f.get('seats')), name: f.get('name'), email: f.get('email'), phone: f.get('phone'), website: f.get('website'), remind: remind && !withPass && f.get('remind') === 'on', giftCode: !withPass && giftCards && paid && pay === 'online' ? f.get('giftCode') || undefined : undefined, ...(withPass ? { passCode: f.get('passCode') } : {}) }),
      });
      const json = (await res.json().catch(() => null)) as { success?: boolean; error?: string; data?: { token: string; status: string; clientSecret?: string; totalCents?: number; taxCents?: number; giftCents?: number; paidByGiftCard?: boolean } } | null;
      const d = json?.data;
      if (res.ok && json?.success && d?.paidByGiftCard) router.push(`/booking/${d.token}?new=1`);
      else if (res.ok && json?.success && d?.clientSecret && publishableKey) setPaying({ token: d.token, clientSecret: d.clientSecret, totalCents: d.totalCents ?? 0, taxCents: d.taxCents ?? 0, giftCents: d.giftCents });
      else if (res.ok && json?.success && d) router.push(`/booking/${d.token}?new=1`);
      else setError(json?.error ?? 'Something went wrong. Please try again.');
    } catch {
      setError('Could not reach the site. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className={styles.panel} onSubmit={submit} noValidate aria-label="Book">
      {kind === 'class' && (
        <fieldset id="bk-day" className={styles.step}>
          <legend className={styles.stepTitle}>Pick a day</legend>
          {/* Over the days: under a long list it would be off a phone's screen. */}
          {wrong.day && <p id="bk-day-e" className={styles.fieldError} role="alert">{wrong.day}</p>}
          <ul className={styles.dates}>
            {dates.map((d) => (
              <li key={d.id}>
                <label className={styles.date} data-full={d.left === 0 || undefined}>
                  <input type="radio" name="date" value={d.id} checked={dateId === d.id} disabled={d.left === 0} aria-describedby={wrong.day ? 'bk-day-e' : undefined} onChange={() => { setDateId(d.id); if (wrong.day) setWrong((w) => ({ ...w, day: undefined })); }} />
                  <span className={styles.dateWhen}>
                    <strong>{d.day}</strong>
                    <span>{d.time}{d.online ? ', online' : ''}</span>
                  </span>
                  <span className={styles.dateLeft}>{d.left === 0 ? 'Full' : `${d.left} ${d.left === 1 ? 'place' : 'places'} left`}</span>
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
      )}
      <div className={styles.step} role="group" aria-labelledby="bk-people">
        <p id="bk-people" className={styles.stepTitle}>How many people?</p>
        {who && <p className={`${styles.who} plain-only`}>{who}</p>}
        <div className={styles.stepper}>
          <button type="button" onClick={() => setPeople(seats - 1)} disabled={seats <= 1} aria-label="One person fewer">&minus;</button>
          <output aria-live="polite">{seats}</output>
          <button type="button" onClick={() => setPeople(seats + 1)} disabled={seats >= most} aria-label="One person more">+</button>
        </div>
        <p className={styles.note} role="status">{people > most && <strong>{`Only ${most} ${most === 1 ? 'place is' : 'places are'} left${kind === 'class' && dateId !== null ? ' on this day' : ''}.`}{' '}</strong>}Count everyone who will be there. <span className={styles.whole}>Grown-ups</span> count too.</p>
        <input type="hidden" name="seats" value={seats} />
      </div>
      <fieldset className={styles.step}>
        <legend className={styles.stepTitle}>Your details</legend>
        <div className={styles.field}>
          <label htmlFor="bk-name" className={styles.label}>Your name</label>
          <input id="bk-name" name="name" required maxLength={100} autoComplete="name" className={styles.input}
            aria-invalid={!!wrong.name} aria-describedby={wrong.name ? 'bk-name-e' : undefined} onChange={() => wrong.name && setWrong((w) => ({ ...w, name: undefined }))} />
          {wrong.name && <p id="bk-name-e" className={styles.fieldError} role="alert">{wrong.name}</p>}
        </div>
        <div className={styles.field}>
          <label htmlFor="bk-email" className={styles.label}>Your email</label>
          <input id="bk-email" ref={emailRef} name="email" type="email" required maxLength={254} autoComplete="email" className={styles.input}
            aria-invalid={!!wrong.email} aria-describedby={wrong.email ? (guess ? 'bk-email-g' : 'bk-email-e') : undefined}
            onChange={() => { if (wrong.email) setWrong((w) => ({ ...w, email: undefined })); if (guess) setGuess(null); }}
            onBlur={(e) => {
              // Offered beside the mistake: it stays until it is pressed or something is typed.
              if (wrong.email && guess) return;
              const slip = document.documentElement.hasAttribute('data-own-css') ? emailSuggestion : withEnding;
              const offer = slip(e.currentTarget.value);
              // On the way to a button the line waits: showing it at once would move the button from under the press.
              if (offer && e.relatedTarget instanceof HTMLButtonElement) setTimeout(() => setGuess(slip(emailRef.current?.value ?? '')), 300);
              else setGuess(offer);
            }} />
          {/* One thing to read for one slip: the question under it says what is missing, with its answer beside it. */}
          {wrong.email && <p id="bk-email-e" className={`${styles.fieldError} ${guess ? 'own-css-only' : ''}`} role="alert">{wrong.email}</p>}
          {guess && (
            <p id="bk-email-g" className={styles.guess} data-wrong={!!wrong.email || undefined} role={wrong.email ? 'alert' : 'status'}>
              <span>{onlyAddsCom(guess) ? <>{ENDS_IN_COM.split('Is it')[0]}<span className={styles.oneLine}>Is it .com?</span></> : <>Did you mean<span className="plain-only"> this?</span></>}</span>{' '}
              <button type="button" onClick={() => { if (emailRef.current) { emailRef.current.value = guess; emailRef.current.focus(); } setGuess(null); setWrong((w) => ({ ...w, email: undefined })); }}><span className="plain-only">Use </span>{guess}</button><span className="own-css-only">?</span>
            </p>
          )}
        </div>
        <div className={styles.field}>
          <label htmlFor="bk-phone" className={styles.label}>Phone (you can leave this empty)</label>
          <input id="bk-phone" name="phone" type="tel" maxLength={30} autoComplete="tel" className={styles.input} />
        </div>
      </fieldset>
      <input name="website" type="text" tabIndex={-1} autoComplete="off" aria-hidden="true" className={styles.trap} />
      {passes && (
        <div className={styles.field}>
          <label className={styles.remind}>
            <input type="checkbox" checked={withPass} onChange={(e) => setWithPass(e.target.checked)} /> Use a class pass
          </label>
          {withPass && (
            <>
              <label htmlFor="bk-pass" className={styles.label}>Pass code</label>
              <input id="bk-pass" name="passCode" required autoComplete="off" spellCheck={false} placeholder="XXXXX-XXXXX-XXXXX-XXXXX" className={styles.input} />
              <p className={styles.note}>From your pass email. Use the email the pass was bought with. <Link href="/classes/passes/lost" style={{ textDecoration: 'underline' }}>Lost your code?</Link></p>
            </>
          )}
        </div>
      )}
      {remind && !withPass && (
        <div className={styles.field}>
          <label className={styles.remind}>
            <input type="checkbox" name="remind" /> Email me a reminder if I don&rsquo;t finish
          </label>
          <p className={styles.note}>One email, about 3 hours later, only if you don&rsquo;t finish paying. We keep your email for it until then.</p>
        </div>
      )}
      {giftCards && paid && pay === 'online' && !withPass && (
        <div className={styles.field}>
          <label htmlFor="bk-gift" className={styles.label}>Gift card code <span className={styles.note}>(you can leave this empty)</span></label>
          <input id="bk-gift" name="giftCode" maxLength={40} autoComplete="off" spellCheck={false} autoCapitalize="characters" className={styles.input} />
        </div>
      )}
      <p className={styles.sum} aria-live="polite">
        {chosen && <strong>{chosen.day}, <span className={chosen.time.includes(',') ? undefined : 'on-one-line'}>{chosen.time}</span>{kind === 'course' && dates.length > 1 ? `, and ${dates.length - 1} more` : ''}</strong>}
        <span>
          {seats} {seats === 1 ? 'person' : 'people'}
          {withPass ? ', with your class pass' : priceCents ? `, ${formatPrice((priceCents * seats) / 100)} ${pay === 'online' ? `${tax ? 'plus sales tax, ' : ''}to pay next` : 'to pay at the class'}` : ', free'}
        </span>
      </p>
      {fixes.length > 0 && (
        <div className="form-problems plain-only" data-one={fixes.length === 1 || undefined}>
          <p>{notYet('booked', fixes.length)}</p>
          <ul>
            {fixes.map(([field, says]) => (
              <li key={field}>
                <a href={`#bk-${field}`} onClick={(e) => { e.preventDefault(); toBox(e.currentTarget.closest('form')!, field); }}>{fixes.length === 1 ? FIX_ONE[field] : says}</a>
              </li>
            ))}
          </ul>
        </div>
      )}
      {error && <p className={styles.error} role="alert">{error}</p>}
      {note && <p className={styles.note} role="status">{note}</p>}
      <button type="submit" className={`btn ${styles.go}`} disabled={busy} data-working={busy || undefined}>
        {busy ? 'Booking…' : withPass ? 'Book with my pass' : paid && pay === 'online' ? 'Book and pay' : `Book ${seats === 1 ? 'my place' : `${seats} places`}`}
      </button>
      <p className={styles.note}>
        We email you a link where you can {dates.length > 1 && kind === 'class' && !withPass && !(paid && pay === 'online') ? 'see, change or cancel' : 'see or cancel'} your booking.{' '}
        {withPass
          ? `Cancel more than ${cancelHours} hours before and the class goes back on your pass.`
          : paid && pay === 'online'
            ? `Cancel more than ${cancelHours} hours before and you get your money back.`
            : kind === 'class' && cancelHours > 0 && dates.length > 1
              ? `You can change the day until ${cancelHours} hours before, and cancel until the class begins.`
              : 'You can cancel until the class begins.'}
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
      if (res.ok && json?.success) setDone('You’re on the waiting list. We’ll email you if there is room again. The first to book gets it.');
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
          <label htmlFor="wl-seats" className={styles.label}>How many people?</label>
          <select id="wl-seats" name="seats" className={styles.input} defaultValue="1">
            {[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </div>
      </div>
      <div className={styles.field}>
        <label htmlFor="wl-email" className={styles.label}>Email</label>
        <input id="wl-email" {...emailWords} name="email" type="email" required maxLength={254} autoComplete="email" className={styles.input} />
      </div>
      <input name="website" type="text" tabIndex={-1} autoComplete="off" aria-hidden="true" className={styles.trap} />
      {error && <p className={styles.error} role="alert">{error}</p>}
      <button type="submit" className="btn-outline" disabled={busy} data-working={busy || undefined}>{busy ? 'Saving…' : 'Join the waiting list'}</button>
    </form>
  );
}
