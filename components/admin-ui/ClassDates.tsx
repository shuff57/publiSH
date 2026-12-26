'use client';

// A class's own page (Admin → Classes → a class): each day with the people on it first (ClassDays), and at the bottom a
// form for one more day (AddDay). Cancelling a day or a booking emails the people and gives paid money back.
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { MAX_WEEKS, NO_DAY, WEEKS_WRONG, bookedWords, dayAdded, dayProblems, dayTimes, daysAdded, peopleWords, shortDay, weeksOn, type ClassState } from '@/lib/class-words';
import { dayWords, timeWords } from '@/lib/day-time-words';
import Stepper from './Stepper';
import ClassPeople, { type PersonLine } from './ClassPeople';
import { SeeIt } from './ClassForm';
import { Box, DayBoxes, LastDayBox, LinkBox, Said, callClasses, goToProblem, type DayProblems, type Say } from './ClassParts';
import { useUnsaved } from './useUnsaved';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from './Classes.module.css';

export interface Booked extends PersonLine {
  /** "Pays at the class", "Paid online", "Used a class pass", "Nothing to pay". */
  how: string;
  /** Paid by card on the website: cancelling gives the money back. */
  paidOnline: boolean;
  note: string | null;
  addedByYou: boolean;
}

export interface DayView {
  id: number;
  day: string;
  hours: string;
  /** It has started (or is over): nobody can be added any more. */
  begun: boolean;
  onlineUrl: string;
}

/** A day with its own people; a course is one of these for all its days. */
export interface Group {
  key: string;
  /** The day to cancel, or null for a whole course. */
  dateId: number | null;
  days: DayView[];
  coming: number;
  left: number;
  seats: number;
  people: Booked[];
  cancelled: Booked[];
}

/** Days shown before "Later days". */
const SOON = 12;

const first = (name: string) => name.trim().split(/\s+/)[0];

export function ClassDays({ classId, groups, earlier, called }: {
  classId: number;
  groups: Group[];
  /** Days that are over, and days that were cancelled. */
  earlier: Group[];
  called: Group[];
}) {
  const router = useRouter();
  // What just happened, and where on the page to say it: beside the day it is about, or above them all.
  const [said, setSaid] = useState<{ at: string; say: Say } | null>(null);
  const base = `/api/admin/classes/${classId}`;
  const tell = (at: string, tone: Say['tone'], text: string) => setSaid({ at, say: { tone, text } });

  // Which day is on the screen: its button says so. A press names the day it goes to, also when the page can't scroll that far.
  const [day, setDay] = useState(groups[0]?.key);
  const keys = groups.map((g) => g.key).join(' ');
  useEffect(() => {
    if (!keys.includes(' ')) return;
    const look = () => {
      const seen = keys.split(' ').map((k) => ({ k, top: document.getElementById(`day-${k}`)?.getBoundingClientRect().top ?? Infinity }));
      setDay((seen.filter((d) => d.top <= window.innerHeight / 3).at(-1) ?? seen[0]).k);
    };
    // Only a hand on the page changes it, not the page moving by itself after a press.
    let hand = 0;
    const moved = () => { cancelAnimationFrame(hand); hand = requestAnimationFrame(look); };
    window.addEventListener('wheel', moved, { passive: true });
    window.addEventListener('touchmove', moved, { passive: true });
    window.addEventListener('keyup', moved);
    return () => {
      cancelAnimationFrame(hand);
      window.removeEventListener('wheel', moved);
      window.removeEventListener('touchmove', moved);
      window.removeEventListener('keyup', moved);
    };
  }, [keys]);
  const here = groups.some((g) => g.key === day) ? day : groups[0]?.key;

  async function cancelDay(g: Group) {
    const what = g.dateId === null ? 'this class and all its days' : `${g.days[0].day}, ${g.days[0].hours}`;
    const then = g.coming ? ` We will email the people who booked (${peopleWords(g.coming)}), and give back any money paid online.` : '';
    if (!window.confirm(`Cancel ${what}?${then}`)) return;
    const r = await callClasses(`${base}/dates`, 'DELETE', g.dateId === null ? { course: true } : { dateId: g.dateId });
    if (!r.ok) return tell(g.key, 'error', r.error!);
    const told = Number(r.data?.cancelled ?? 0);
    const failed = Number(r.data?.refundsFailed ?? 0);
    router.refresh();
    tell('top', failed ? 'error' : 'ok', `Cancelled.${told ? ' We emailed everyone who booked.' : ''}${failed ? ' Some money did not go back. See the note on this page.' : ''}`);
  }

  async function removeBooking(g: Group, p: Booked) {
    const r = await callClasses(`${base}/bookings`, 'DELETE', { bookingId: p.id });
    if (!r.ok) { tell(g.key, 'error', r.error!); return false; }
    router.refresh();
    if (r.data?.refundFailed) tell(g.key, 'error', `${p.name}’s booking is cancelled, but the money did not go back. See the note on this page.`);
    else tell(g.key, 'ok', `${p.name}’s booking is cancelled. We emailed them.`);
    return true;
  }

  const card = (g: Group, state: 'next' | 'past' | 'called') => (
    <li key={g.key} id={`day-${g.key}`} className={styles.card} data-listed={(state === 'next' && groups.length > 1 && groups.indexOf(g) < SOON && g.days.length === 1) || undefined}>
      {g.days.map((d) => (
        <h3 key={d.id} className={styles.day}>
          {d.day}{' '}
          <span className={styles.hours}>{d.hours}</span>
        </h3>
      ))}
      {said?.at === g.key && <Said say={said.say} />}
      {state === 'next' && (
        <p className={styles.count}>
          <strong>{bookedWords(g.coming, g.seats)}</strong>
        </p>
      )}
      {state === 'past' && <p className={styles.count}>{g.coming ? <strong>{peopleWords(g.coming)} booked</strong> : 'Nobody booked'}</p>}
      {state === 'called' && <p className={styles.count}>You cancelled {g.days.length > 1 ? 'these days' : 'this day'}.</p>}
      {g.people.length > 0 && (
        <ClassPeople
          people={g.people}
          says={(p) => p.how}
          note={(p) => p.note && `${first(p.name)} wrote: ${p.note}`}
          ask={(p, close) => <AskCancel p={p} keep={close} cancel={() => removeBooking(g, p)} />}
        />
      )}
      {g.cancelled.length > 0 && (
        <details className={styles.more}>
          <summary>{g.cancelled.length === 1 ? '1 booking was cancelled' : `${g.cancelled.length} bookings were cancelled`}</summary>
          <ClassPeople people={g.cancelled} />
        </details>
      )}
      {state === 'next' && (
        <>
          {!g.days[0].begun && (
            <details className={styles.more}>
              <summary>Add someone who called or came in</summary>
              <AddPerson base={base} group={g} onAdded={(text) => { router.refresh(); tell(g.key, 'ok', text); }} />
            </details>
          )}
          <details className={styles.more}>
            <summary>{g.dateId === null ? 'Change or cancel these days' : 'Change or cancel this day'}</summary>
            <div className={styles.inside}>
              {g.days.map((d) => (
                <DayLink key={d.id} base={base} d={d} several={g.days.length > 1} />
              ))}
              <button type="button" className={ui.danger} onClick={() => cancelDay(g)}>
                {g.dateId === null ? 'Cancel all the days' : 'Cancel this day'}
              </button>
            </div>
          </details>
        </>
      )}
    </li>
  );

  return (
    <section className={styles.part} aria-labelledby="cl-days">
      <h2 id="cl-days" className={styles.partTitle}>Who is coming</h2>
      {said?.at === 'top' && <div style={{ marginBottom: 14 }}><Said say={said.say} /></div>}
      {groups.length > 1 && (
        <ul className={styles.jump} aria-label="Days to come">
          {groups.slice(0, SOON).map((g) => <li key={g.key}><a href={`#day-${g.key}`} aria-current={g.key === here || undefined} onClick={() => setDay(g.key)}><span className={styles.longDay}>{g.days[0].day}</span><span className={styles.shortDay} aria-hidden="true">{shortDay(g.days[0].day)}</span> {groups.filter((o) => o.days[0].day === g.days[0].day).length > 1 && <small>{g.days[0].hours}</small>} <small>{g.coming} of {g.seats}</small></a></li>)}
        </ul>
      )}
      {groups.length ? <ul className={styles.cards}>{groups.slice(0, SOON).map((g) => card(g, 'next'))}</ul> : <p className={styles.quiet}>No days to come. Add a day, so people can book.</p>}
      {groups.length > SOON && (
        <details className={styles.more}>
          <summary>Later days ({groups.length - SOON} more)</summary>
          <ul className={styles.cards}>{groups.slice(SOON).map((g) => card(g, 'next'))}</ul>
        </details>
      )}
      {earlier.length > 0 && (
        <details className={styles.more}>
          <summary>Days that are over ({earlier.length})</summary>
          <ul className={styles.cards}>{earlier.map((g) => card(g, 'past'))}</ul>
        </details>
      )}
      {called.length > 0 && (
        <details className={styles.more}>
          <summary>Days you cancelled ({called.length})</summary>
          <ul className={styles.cards}>{called.map((g) => card(g, 'called'))}</ul>
        </details>
      )}
    </section>
  );
}

/** "Cancel booking" pressed: what happens then, and both answers. Nothing is cancelled before the second one. */
function AskCancel({ p, keep, cancel }: { p: Booked; keep: () => void; cancel: () => Promise<boolean> }) {
  const [busy, setBusy] = useState(false);
  return (
    <>
      <p><strong>Cancel {first(p.name)}&rsquo;s booking?</strong> {peopleWords(p.seats)}{p.addedByYou && ', added by you'}. We will email them{p.paidOnline ? ' and give their money back' : ''}.</p>
      <div className={styles.buttons}>
        <button type="button" className={ui.secondary} disabled={busy} onClick={keep}>No, keep it</button>
        <button type="button" className={ui.danger} disabled={busy} data-working={busy || undefined} onClick={() => { setBusy(true); void cancel().then((done) => setBusy(done), () => setBusy(false)); }}>{busy ? 'Cancelling…' : 'Yes, cancel it'}</button>
      </div>
    </>
  );
}

/** The video call link of one day, for people who booked. */
function DayLink({ base, d, several }: { base: string; d: DayView; several: boolean }) {
  const router = useRouter();
  const [url, setUrl] = useState(d.onlineUrl);
  const [problem, setProblem] = useState('');
  const [say, setSay] = useState<Say | null>(null);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    const r = await callClasses(`${base}/dates`, 'PATCH', { dateId: d.id, onlineUrl: url.trim() });
    setSay(r.ok ? { tone: 'ok', text: url.trim() ? 'Saved. People who booked can see the link.' : 'Saved. There is no video link now.' } : null);
    setProblem(r.ok ? '' : r.error!);
    if (r.ok) router.refresh();
  }
  return (
    <form className={styles.form} onSubmit={save} noValidate>
      {several && <p className={styles.quiet}>{d.day}</p>}
      <LinkBox id={`link-${d.id}`} value={url} onChange={(v) => { setUrl(v); setProblem(''); setSay(null); }} problem={problem} />
      {say && <Said say={say} />}
      <div>
        <button type="submit" className={ui.secondary}>Save the link</button>
      </div>
    </form>
  );
}

/** A booking the owner makes for somebody. Past the last place only after a tick. */
function AddPerson({ base, group, onAdded }: { base: string; group: Group; onAdded: (text: string) => void }) {
  const blank = { name: '', email: '', phone: '', seats: '1' };
  const [b, setB] = useState(blank);
  const [force, setForce] = useState(false);
  const [full, setFull] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<Partial<Record<keyof typeof blank, string>>>({});
  const [say, setSay] = useState<Say | null>(null);
  const [tries, setTries] = useState(0);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (tries) goToProblem(form.current);
  }, [tries]);
  const id = `add-${group.key}`;
  const seats = Number(b.seats);
  const over = full || seats > group.left;
  const set = (k: keyof typeof blank, v: string) => {
    setB({ ...b, [k]: v });
    setProblems({ ...problems, [k]: undefined });
    setSay(null);
  };
  const box = (k: keyof typeof blank, label: string, props: React.InputHTMLAttributes<HTMLInputElement>, extra: { optional?: boolean; help?: string } = {}) => (
    <Box id={`${id}-${k}`} label={label} problem={problems[k]} {...extra}>
      {(p) => <input {...p} {...props} className={ui.input} value={b[k]} onChange={(e) => set(k, e.target.value)} />}
    </Box>
  );

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    const p: typeof problems = {
      name: b.name.trim() ? undefined : 'Type their name.',
      seats: Number.isInteger(seats) && seats >= 1 && seats <= 20 ? undefined : 'Type a whole number from 1 to 20.',
      email: /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(b.email.trim()) ? undefined : 'Type their email address, like name@example.com.',
    };
    if (p.name || p.seats || p.email) {
      setProblems(p);
      setTries((t) => t + 1);
      return;
    }
    if (over && !force) return setSay({ tone: 'error', text: group.left ? `There ${group.left === 1 ? 'is only 1 place' : `are only ${group.left} places`} left. To add them anyway, tick “Add them even if it is full”.` : 'It is full. To add them anyway, tick “Add them even if it is full”.' });
    setBusy(true);
    const r = await callClasses(`${base}/bookings`, 'POST', { ...b, dateId: group.dateId, seats, force }, 'We could not check that they were added. Load this page again and look for their name first.');
    setBusy(false);
    if (!r.ok) {
      // Somebody else booked meanwhile: offer the tick, whatever this page last knew.
      if (/places left|is full/.test(r.error ?? '')) {
        setFull(true);
        setSay({ tone: 'error', text: 'There are not enough places left. To add them anyway, tick “Add them even if it is full”.' });
      } else setSay({ tone: 'error', text: r.error! });
      return;
    }
    const text = `${b.name.trim()} is booked (${peopleWords(seats)}). We emailed them.`;
    setB(blank);
    setForce(false);
    setFull(false);
    onAdded(text);
  }

  return (
    <form ref={form} className={`${styles.form} ${styles.inside}`} style={{ justifyItems: 'stretch' }} onSubmit={add} noValidate>
      {box('name', 'Their name', { maxLength: 100, 'aria-required': true, autoComplete: 'off' })}
      {box('seats', 'How many people?', { inputMode: 'numeric', 'aria-required': true })}
      {box('email', 'Their email', { type: 'email', 'aria-required': true, autoComplete: 'off' }, { help: 'We send them their booking.' })}
      {box('phone', 'Their phone', { type: 'tel', maxLength: 30, autoComplete: 'off' }, { optional: true })}
      {over && (
        <label className={styles.tick}>
          <input type="checkbox" checked={force} onChange={(e) => { setForce(e.target.checked); setSay(null); }} />
          Add them even if it is full
        </label>
      )}
      {say && <Said say={say} />}
      <div>
        <button type="submit" className={ui.secondary} disabled={busy}>{busy ? 'Adding…' : 'Add them'}</button>
      </div>
    </form>
  );
}

/**
 * One more day for a class, or the same day for several weeks. `fixed`: a course somebody has booked, whose days can't
 * change any more. `times`: those of the class's last day. `taken`: the starts it has already, on the site's clock.
 */
export function AddDay({ classId, slug, state, today, fixed, times, taken = [] }: { classId: number; slug: string; state: ClassState; today: string; fixed: boolean; times?: { starts: string; ends: string }; taken?: string[] }) {
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  // The next day is usually at the same hours as the last, so they are filled in.
  const [blank, setBlank] = useState(() => ({ ...NO_DAY, ...times }));
  const [d, setD] = useState(blank);
  const [weeks, setWeeks] = useState('1');
  const [url, setUrl] = useState('');
  const [problems, setProblems] = useState<DayProblems & { onlineUrl?: string; weeks?: string }>({});
  const [say, setSay] = useState<Say | null>(null);
  const [busy, setBusy] = useState(false);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (tries) goToProblem(form.current);
  }, [tries]);
  useUnsaved(JSON.stringify([d, url, weeks]) !== JSON.stringify([blank, '', '1']));
  const n = Number(weeks);
  const counted = Number.isInteger(n) && n >= 1 && n <= MAX_WEEKS;
  // Every day a repeat would make, said before it is saved.
  const list = counted && n > 1 && d.day ? Array.from({ length: n }, (_, i) => {
    const start = weeksOn(dayTimes(d).start, i);
    return { day: start.slice(0, 10), there: !!d.starts && taken.includes(start) };
  }) : [];
  const fresh = list.filter((x) => !x.there).length;
  function show(p: typeof problems) {
    setProblems(p);
    setTries((t) => t + 1);
  }
  const change = (v: typeof d) => {
    setD(v);
    setProblems({});
    setSay(null);
  };

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setSay(null);
    const found: typeof problems = { ...dayProblems(d, today), ...(counted ? {} : { weeks: WEEKS_WRONG }) };
    if (Object.keys(found).length) return show(found);
    setBusy(true);
    const r = await callClasses(`/api/admin/classes/${classId}/dates`, 'POST', { ...dayTimes(d), onlineUrl: url.trim(), ...(n > 1 ? { weeks: n } : {}) }, 'We could not check that it was saved. Load this page again and look at the days first.');
    setBusy(false);
    if (!r.ok) return r.field ? show({ [r.field]: r.error }) : setSay({ tone: 'error', text: r.error! });
    setSay({ tone: 'ok', text: n > 1 ? daysAdded(Number(r.data?.added), Number(r.data?.skipped), state) : dayAdded(String(r.data?.when), state) });
    const next = { ...NO_DAY, starts: d.starts, ends: d.ends };
    setBlank(next);
    setD(next);
    setWeeks('1');
    setUrl('');
    router.refresh();
  }

  return (
    <section id="add-day" className={styles.part} aria-labelledby="cl-add-day">
      <h2 id="cl-add-day" className={styles.partTitle}>Add another day</h2>
      {fixed ? (
        <p className={styles.quiet}>People have booked, so the days can&rsquo;t change now. For other days, add a new class.</p>
      ) : (
        <form ref={form} className={styles.form} onSubmit={add} noValidate>
          <DayBoxes id="nd" value={d} onChange={change} problems={problems} today={today} />
          <Box id="nd-weeks" label="Repeat every week" className={styles.short} problem={problems.weeks} help="How many weeks in a row. 1 is this day only.">
            {(p) => <Stepper {...p} min={1} max={MAX_WEEKS} value={weeks} onChange={(v) => { setWeeks(v); setProblems({ ...problems, weeks: undefined }); setSay(null); }} />}
          </Box>
          {list.length > 0 && (
            <div>
              <p id="nd-list" className={styles.quiet}>
                {!fresh ? 'All of these are there already' : `${fresh === 1 ? '1 day' : `${fresh} days`} will be added${d.starts && d.ends ? `, each ${timeWords(d.starts)} to ${timeWords(d.ends)}` : ''}`}:
              </p>
              <ul className={styles.dates} aria-labelledby="nd-list">
                {list.map((x) => (
                  <li key={x.day} data-there={x.there || undefined}>{dayWords(x.day, today, 'short')}{x.there && ' (already there)'}</li>
                ))}
              </ul>
            </div>
          )}
          <details className={`${styles.more} ${styles.box}`}>
            <summary>More choices</summary>
            <div className={styles.inside}>
              <LinkBox id="nd-url" value={url} onChange={(v) => { setUrl(v); setProblems({ ...problems, onlineUrl: undefined }); }} problem={problems.onlineUrl} />
              <LastDayBox id="nd" value={d} onChange={change} problem={problems.endDay} today={today} />
            </div>
          </details>
          {say && <Said say={say}>{say.tone === 'ok' && state.visible && <SeeIt slug={slug} className={styles.link} />}</Said>}
          <div>
            <button type="submit" className={ui.secondary} disabled={busy || (list.length > 0 && !fresh)}>{busy ? 'Adding…' : fresh ? `Add ${fresh === 1 ? '1 day' : `${fresh} days`}` : 'Add this day'}</button>
          </div>
        </form>
      )}
    </section>
  );
}
