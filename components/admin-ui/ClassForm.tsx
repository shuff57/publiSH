'use client';

// A class's details (Admin → Classes). New: one short screen that saves the class and its first day together, then says
// people can book it. Change: the same boxes in the same order, without the days (those are above it on the page). It
// looks as the product form does, with its styles (PieceForm.module.css).
import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import SeeOnSite from '@/components/admin-ui/SeeOnSite';
import PhotoPicker from '@/components/admin-ui/PhotoPicker';
import {
  NO_DAY,
  changesSaved,
  classNameProblem,
  classSaved,
  dayProblems,
  dayTimes,
  hoursProblem,
  peopleWords,
  placesProblem,
  priceProblem,
  type DayFields,
} from '@/lib/class-words';
import { Box, DayBoxes, LastDayBox, LinkBox, Said, callClasses, goToProblem, type DayProblems, type Say } from './ClassParts';
import Stepper from './Stepper';
import { useKeptClass, type KeptClass, type NewClass } from './ClassDraft';
import { useUnsaved } from './useUnsaved';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from './Classes.module.css';
import StillNeeded, { type Needed } from './StillNeeded';
import look from './PieceForm.module.css';

export interface ClassFields {
  name: string;
  kind: 'class' | 'course';
  summary: string;
  description: string;
  image: string;
  price: string;
  free: boolean;
  pay: 'online' | 'there';
  seats: string;
  place: string;
  cancelHours: string;
  visible: boolean;
}

// The price starts empty on purpose: nobody can make a free class without meaning to.
const BLANK: ClassFields = {
  name: '',
  kind: 'class',
  summary: '',
  description: '',
  image: '',
  price: '',
  free: false,
  pay: 'there',
  seats: '',
  place: '',
  cancelHours: '24',
  visible: true,
};

type Problems = Partial<Record<'name' | 'image' | 'price' | 'seats' | 'pay' | 'cancelHours' | 'onlineUrl', string>> & { days?: DayProblems[] };
type Saved = { id: number; slug: string; days: string[]; name: string; visible: boolean };

/** One more day at the same hours as the one before it. */
const anotherDay = (d: DayFields): DayFields => ({ ...NO_DAY, starts: d.starts, ends: d.ends });
const clean = (d: DayProblems) => Object.keys(d).length === 0;

interface Props {
  id?: number;
  slug?: string;
  initial?: ClassFields;
  canPayOnline?: boolean;
  /** Whether the website takes bookings now (lib/class-booking-open.ts), so a save never promises what isn't so. */
  open?: boolean;
  /** An existing class: whether a day still to come has room. */
  bookable?: 'yes' | 'full' | 'none';
  /** The site's own day, "2027-01-09". */
  today?: string;
  /** The business's own address: where a new class is, until the owner says otherwise. */
  address?: string;
  /** The times of the last class that was added, offered in one press. */
  lastTimes?: { starts: string; ends: string };
  /** How many people a new class is for, until the owner says otherwise: as many as the last one. */
  people?: number;
}

export default function ClassForm(props: Props) {
  return props.id ? <Fields {...props} /> : <AddClass {...props} />;
}

/** Add a class: its title, what was typed here before, and a way to start again. */
function AddClass(props: Props) {
  const found = useKeptClass();
  const [run, setRun] = useState(0);
  const [title, setTitle] = useState('Add a class');
  const kept = found && run ? { ...found, draft: null } : found;
  function added(name: string) {
    setTitle(name);
    document.title = document.title.replace('Add a class', name);
  }
  return (
    <>
      <div className={ui.head}>
        <h1 className={ui.title}>{title}</h1>
      </div>
      {kept ? <Fields key={run} {...props} kept={kept} onAdded={added} onRestart={() => setRun(run + 1)} /> : <p role="status">Looking for what you typed last time…</p>}
    </>
  );
}

/** The answer never came: a second press could add it twice. */
const MAY_BE_ADDED = 'We could not check that it was saved. Look in Classes first to see if it is already there.';
const START_AGAIN = 'Start again with an empty form? What you typed for this class goes.';

function Fields({
  id,
  slug,
  initial = BLANK,
  canPayOnline = false,
  open = true,
  bookable = 'none',
  today,
  address = '',
  people = 8,
  lastTimes,
  kept: device,
  onAdded,
  onRestart,
}: Props & { kept?: KeptClass; onAdded?: (name: string) => void; onRestart?: () => void }) {
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  // What a new class starts with. Only what differs from this was typed by the owner, and is worth keeping.
  const [start] = useState<NewClass>(() => ({ f: id ? initial : { ...initial, place: initial.place || address, seats: initial.seats || String(people) }, days: [NO_DAY], url: '' }));
  const [was] = useState(() => device?.draft ?? null);
  const [f, setF] = useState<ClassFields>(was ? { ...start.f, ...was.f } : start.f);
  // The days of a new class: one, or all of them when they are booked together.
  const [days, setDays] = useState<DayFields[]>(was?.days.length ? was.days : start.days);
  const [url, setUrl] = useState(was?.url ?? '');
  const [counted, setCounted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<Problems>({});
  const [say, setSay] = useState<Say | null>(null);
  const [saved, setSaved] = useState<Saved | null>(null);
  const [tries, setTries] = useState(0);
  const course = f.kind === 'course';

  useEffect(() => {
    if (tries) goToProblem(form.current);
  }, [tries]);
  // "See it on my site" leaves this page: ask before that loses anything typed.
  const [unsure, setUnsure] = useState(!!was?.unsure);
  const now = JSON.stringify({ f, days, url, ...(unsure ? { unsure: true } : {}) } satisfies NewClass);
  const [kept, setKept] = useState(() => JSON.stringify(start));
  const typed = now !== kept;
  // A new class is kept on this device as it is typed, so leaving loses nothing and nobody is asked.
  const [onDevice, setOnDevice] = useState(was ? now : '');
  const disk = device?.disk;
  useEffect(() => {
    if (!disk || saved) return;
    let here = true;
    disk.write(typed ? now : null).then((written) => { if (here && written) setOnDevice(typed ? now : ''); }).catch(() => { if (here) setOnDevice(''); });
    return () => { here = false; };
  }, [disk, saved, typed, now]);
  useUnsaved(!saved && typed && onDevice !== now);

  function set<K extends keyof ClassFields>(k: K, v: ClassFields[K]) {
    setF((x) => ({ ...x, [k]: v }));
    setProblems((p) => ({ ...p, [k === 'free' ? 'price' : k]: undefined }));
    setSay(null);
  }
  function setDay(i: number, d: DayFields) {
    setDays((all) => all.map((x, n) => (n === i ? d : x)));
    setProblems((p) => ({ ...p, days: p.days?.map((x, n) => (n === i ? {} : x)) }));
    setSay(null);
  }
  function setKind(kind: ClassFields['kind']) {
    set('kind', kind);
    // Days booked together need at least two; back to one day keeps the first.
    setDays((all) => (kind === 'course' ? [{ ...all[0], endDay: '' }, anotherDay(all[0])] : all.slice(0, 1)));
    setProblems((p) => ({ ...p, days: undefined }));
  }
  /** Shows the problems beside their boxes and puts the cursor in the first. */
  function show(p: Problems) {
    setProblems(p);
    const n = Object.entries(p).reduce((sum, [k, v]) => sum + (k === 'days' ? (v as DayProblems[]).reduce((m, d) => m + Object.keys(d).length, 0) : v ? 1 : 0), 0);
    setSay({ tone: 'error', text: n === 1 ? 'One box still needs you. It is marked above.' : `${n} boxes still need you. They are marked above.` });
    setTries((t) => t + 1);
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (form.current?.querySelector('[data-uploading]')) return setSay({ tone: 'error', text: 'Your photo is still being added. Wait a moment, then save again.' });
    const found: Problems = {
      name: classNameProblem(f.name) ?? undefined,
      price: priceProblem(f.price, f.free) ?? undefined,
      seats: placesProblem(f.seats) ?? undefined,
      cancelHours: hoursProblem(f.cancelHours) ?? undefined,
      ...(id ? {} : { days: days.map((d) => dayProblems(d, today)) }),
    };
    if (found.name || found.price || found.seats || found.cancelHours || !(found.days ?? []).every(clean)) return show(found);
    setBusy(true);
    setSay(null);
    const { free, ...fields } = f;
    const r = await callClasses(id ? `/api/admin/classes/${id}` : '/api/admin/classes', id ? 'PUT' : 'POST', {
      ...fields,
      price: free ? '0' : f.price,
      pay: free ? 'there' : f.pay,
      seats: Number(f.seats),
      cancelHours: Number(f.cancelHours),
      ...(id ? {} : { dates: days.map((d) => ({ ...dayTimes(d), onlineUrl: url.trim() })) }),
    }, id ? undefined : MAY_BE_ADDED);
    setBusy(false);
    if (!r.ok) {
      const at = r.field;
      if (at === 'day' || at === 'starts' || at === 'ends' || at === 'endDay') show({ days: days.map((_, i) => (i === (r.index ?? 0) ? { [at]: r.error } : {})) });
      else if (at === 'name' || at === 'price' || at === 'seats' || at === 'pay' || at === 'image' || at === 'cancelHours' || at === 'onlineUrl') show({ [at]: r.error });
      else setSay({ tone: 'error', text: r.error! });
      if (r.error === MAY_BE_ADDED) setUnsure(true);
      return;
    }
    if (id) {
      setKept(now);
      setSay({ tone: 'ok', text: changesSaved({ visible: f.visible, open, bookable }) });
      router.refresh();
    } else {
      const d = r.data as { id: number; slug: string; days: string[] };
      void disk?.write(null).catch(() => {});
      onAdded?.(f.name.trim());
      setSaved({ ...d, name: f.name.trim(), visible: f.visible });
    }
  }

  async function remove() {
    if (!id || !window.confirm(`Delete ${f.name}? It comes off your site. The people who came before stay in your records.`)) return;
    const r = await callClasses(`/api/admin/classes/${id}`, 'DELETE');
    if (r.ok) router.push('/admin/classes');
    else setSay({ tone: 'error', text: r.error! });
  }

  if (saved) return <ClassSaved saved={saved} open={open} course={course} />;

  const words = (k: 'summary' | 'place', label: string, max: number, help: string) => (
    <Box id={`cl-${k}`} label={label} optional help={help}>
      {(p) => <input {...p} className={ui.input} maxLength={max} value={f[k]} onChange={(e) => set(k, e.target.value)} />}
    </Box>
  );

  // On the class's own page this form is under a heading of its own.
  const Title = id ? 'h3' : 'h2';
  const part = (key: string, title: string, children: ReactNode) => (
    <section className={styles.formPart} aria-labelledby={`cl-part-${key}`}>
      <Title id={`cl-part-${key}`} className={styles.formTitle}>{title}</Title>
      {children}
    </section>
  );
  const seats = Number(f.seats);
  // Said before the button is pressed: the day and the price are below the screen while the name is typed.
  const missing = id ? [] : days.map((d) => dayProblems(d, today));
  const late = missing.findIndex((d) => d.starts || d.ends);
  const needed: Needed[] = [
    ...(classNameProblem(f.name) ? [{ says: 'name', box: 'cl-name' }] : []),
    ...(missing.some((d) => d.day) ? [{ says: 'day', box: `cl-${missing.findIndex((d) => d.day)}-day` }] : []),
    ...(late >= 0 ? [{ says: 'time', box: `cl-${late}-${missing[late].starts ? 'starts' : 'ends'}` }] : []),
    ...(priceProblem(f.price, f.free) ? [{ says: 'price', box: 'cl-price' }] : []),
    ...(placesProblem(f.seats) ? [{ says: 'how many people', box: 'cl-seats' }] : []),
  ];

  return (
    <form ref={form} className={look.form} data-adding={id ? undefined : ''} onSubmit={save} noValidate>
      <div className={`${look.body} ${styles.formBody}`}>
        {was && (
          <p className={styles.quiet} role="status">
            We kept what you typed.{' '}
            <button type="button" className={styles.linkButton} onClick={() => { if (window.confirm(START_AGAIN)) void disk?.write(null).catch(() => {}).then(onRestart); }}>Start again</button>
          </p>
        )}

        {/* What a class can't do without comes first; what may stay empty comes after. */}
        <Box id="cl-name" label="Name of the class" problem={problems.name}>
          {(p) => <input {...p} className={ui.input} aria-required maxLength={90} placeholder="Candle making for beginners" value={f.name} onChange={(e) => set('name', e.target.value)} />}
        </Box>

        {!id && part('when', 'When', <DayBoxes id="cl-0" value={days[0]} onChange={(d) => setDay(0, d)} problems={problems.days?.[0]} today={today} lastDay={!course} lastTimes={lastTimes} />)}

        {part('price', 'Price and places', <>
          <div className={look.pair}>
            <div className={styles.price}>
              <Box id="cl-price" label="Price for one person" problem={problems.price} className={styles.short}>
                {(p) => (
                  <span className={ui.money}>
                    <input {...p} className={ui.input} inputMode="decimal" aria-required={!f.free} disabled={f.free} value={f.free ? '' : f.price} onChange={(e) => set('price', e.target.value)} />
                  </span>
                )}
              </Box>
              <label className={styles.tick}>
                <input type="checkbox" checked={f.free} onChange={(e) => set('free', e.target.checked)} />
                It&rsquo;s free
              </label>
              {!f.free && <p className={ui.help}>{f.pay === 'online' ? 'People pay by card when they book.' : 'People pay you at the class.'}</p>}
            </div>
            <div>
              <Box id="cl-seats" label="How many people can come?" problem={problems.seats}>
                {(p) => <Stepper {...p} aria-required min={1} max={500} value={f.seats} onChange={(v) => { set('seats', v); setCounted(true); }} />}
              </Box>
              {!id && !was && !counted && <p className={ui.help} style={{ marginTop: 8 }}>Is this right? Press − or + to change it.</p>}
              <span className="sr-only" aria-live="polite">{counted && seats > 0 ? peopleWords(seats) : ''}</span>
            </div>
          </div>
          {words('place', 'Where is it?', 200, 'The address people come to.')}
        </>)}

        {part('more', 'Photo and words', <>
          <div className={ui.field}>
            <span className={ui.label}>Photo <span className={ui.optional}>(you can leave this empty)</span></span>
            <PhotoPicker tile={{ id: 'cl-photo', describedBy: problems.image ? 'cl-photo-problem' : undefined }} value={f.image ? [f.image] : []} onChange={(u) => set('image', u[0] ?? '')} folder="classes" single />
            {/* Focusable, so a refused photo is read out like any other box. */}
            {problems.image && <p id="cl-photo-problem" className={ui.fieldError} tabIndex={-1} data-problem>{problems.image}</p>}
          </div>
          <Box id="cl-description" label="A few words about it" optional help="What people make or learn, what to bring, and who it is for.">
            {(p) => <textarea {...p} className={`${ui.textarea} ${look.words}`} rows={3} maxLength={4000} value={f.description} onChange={(e) => set('description', e.target.value)} />}
          </Box>
        </>)}

        <details className={`${styles.more} ${styles.box}`}>
          <summary><span>More choices<small className={styles.hint}>Several days, when people pay, money back</small></span></summary>
          <div className={styles.inside}>
            {!id && (
              <fieldset className={styles.oneDay} style={{ borderTop: 0, padding: 0 }}>
                <legend>One day, or several?</legend>
                <div className={ui.segmented}>
                  {(['class', 'course'] as const).map((k) => (
                    <label key={k} className={ui.segment}>
                      <input type="radio" name="kind" checked={f.kind === k} onChange={() => setKind(k)} />
                      <span>
                        {k === 'class' ? 'One day' : 'Several days'}
                        <small>{k === 'class' ? 'People pick the day they want' : 'People book all the days together'}</small>
                      </span>
                    </label>
                  ))}
                </div>
                {course && (
                  <div className={styles.days}>
                    <p className={ui.help}>The first day is under When. Add the other days here. Once somebody has booked, the days can&rsquo;t change.</p>
                    {days.slice(1).map((d, n) => (
                      <fieldset key={n} className={styles.oneDay}>
                        <legend>Day {n + 2}</legend>
                        <DayBoxes id={`cl-${n + 1}`} value={d} onChange={(v) => setDay(n + 1, v)} problems={problems.days?.[n + 1]} today={today} lastDay={false} />
                      </fieldset>
                    ))}
                    <div className={styles.buttons}>
                      <button type="button" className={ui.secondary} onClick={() => setDays((all) => [...all, anotherDay(all[all.length - 1])])}>
                        Add one more day
                      </button>
                      {days.length > 2 && (
                        <button type="button" className={ui.secondary} onClick={() => { setDays((all) => all.slice(0, -1)); setProblems((p) => ({ ...p, days: undefined })); }}>
                          Take day {days.length} away
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </fieldset>
            )}
            {words('summary', 'About it, in one line', 200, 'People see this in your list of classes.')}
            {!id && (
              <>
                <LinkBox id="cl-url" value={url} onChange={(v) => { setUrl(v); if (v && address && f.place === address) set('place', ''); else if (!v && address && !f.place) set('place', address); setProblems((p) => ({ ...p, onlineUrl: undefined })); }} problem={problems.onlineUrl} />
                {!course && <LastDayBox id="cl-0" value={days[0]} onChange={(d) => setDay(0, d)} problem={problems.days?.[0]?.endDay} today={today} />}
              </>
            )}
            {!f.free && (
              <fieldset className={styles.oneDay} style={{ borderTop: 0, padding: 0 }}>
                <legend>When do people pay?</legend>
                <div className={ui.segmented}>
                  <label className={ui.segment}>
                    <input type="radio" name="pay" checked={f.pay === 'there'} onChange={() => set('pay', 'there')} />
                    <span>At the class</span>
                  </label>
                  <label className={ui.segment} aria-disabled={!canPayOnline || undefined}>
                    <input type="radio" name="pay" checked={f.pay === 'online'} disabled={!canPayOnline} onChange={() => set('pay', 'online')} />
                    <span>By card, when they book</span>
                  </label>
                </div>
                {problems.pay && <p className={ui.fieldError} tabIndex={-1} data-problem>{problems.pay}</p>}
                {!canPayOnline && (
                  <p className={ui.help}>
                    To take cards when people book, set up payments first. <Link href="/admin/settings" className={styles.link}>Go to Settings</Link>
                  </p>
                )}
              </fieldset>
            )}
            <Box id="cl-cancel" label="Money back if they cancel at least this many hours before" className={styles.short} problem={problems.cancelHours} help="24 means one day before it starts. Until then, people who pay at the class can also change their day.">
              {(p) => <input {...p} className={ui.input} inputMode="numeric" value={f.cancelHours} onChange={(e) => set('cancelHours', e.target.value)} />}
            </Box>
            <label className={ui.toggle}>
              <span className={ui.toggleText}>
                Show it on my site
                <small>Turn this off to hide it. You can show it again any time.</small>
              </span>
              <span className={ui.switch}>
                <input type="checkbox" checked={f.visible} onChange={(e) => set('visible', e.target.checked)} />
                <span />
              </span>
            </label>
            {id && (
              <div>
                <button type="button" className={ui.danger} onClick={remove}>
                  Delete this class
                </button>
              </div>
            )}
          </div>
        </details>

      </div>

      {/* Always on screen, as on the product form: pressing it early says what is still missing. */}
      <div className={look.bar}>
        <div className={look.barNote}>
          {/* A problem box takes the focus itself (goToProblem), so this line is only read out. */}
          {say ? (say.tone === 'error' && tries ? <span data-tone="error" role="alert">{say.text}</span> : (
            <Said say={say}>
              {say.tone === 'ok' && slug && f.visible && <SeeIt slug={slug} className={styles.link} />}
            </Said>
          )) : !typed ? null
            : id ? <span className={look.unsaved}>Unsaved changes</span>
            : <span>{disk && onDevice ? <StillNeeded items={needed} otherwise="Not on your site yet." /> : 'Not saved yet. Save it before you leave this page.'}</span>}
        </div>
        {/* It is kept on this device already: this goes back to Classes, where it can be finished. */}
        {!id && typed && !unsure && disk && onDevice && <Link href="/admin/classes" className={ui.secondary} onClick={(e) => {
          if (!form.current?.querySelector('[data-uploading]')) return;
          e.preventDefault();
          setSay({ tone: 'error', text: 'Your photo is still being added. Wait a moment, then press it again.' });
        }}>Save for later</Link>}
        <button type="submit" className={ui.primary} disabled={busy} data-working={busy || undefined}>
          {busy ? 'Saving…' : id ? 'Save changes' : 'Add this class'}
        </button>
      </div>
    </form>
  );
}

/** The class's page as customers see it, with a bar there that leads back to the classes. */
export function SeeIt({ slug, className }: { slug: string; className: string }) {
  return (
    <SeeOnSite href={`/classes/${slug}`} back="/admin/classes" to="my classes" className={className}>
      See it on my site
    </SeeOnSite>
  );
}

/** After "Add this class": what happened, the day said back in full, and the next step. */
function ClassSaved({ saved, open, course }: { saved: Saved; open: boolean; course: boolean }) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus(), []);
  return (
    <div className={styles.done}>
      <h2 ref={title} tabIndex={-1} className={styles.doneTitle}>
        {classSaved(saved.name, { visible: saved.visible, open })}
      </h2>
      <ul className={styles.people}>
        {saved.days.map((d) => (
          <li key={d} className={styles.quiet}>{d}</li>
        ))}
      </ul>
      <div className={styles.buttons}>
        {saved.visible && <SeeIt slug={saved.slug} className={ui.primary} />}
        {/* A course already has all its days. */}
        <Link href={`/admin/classes/${saved.id}${course ? '' : '#add-day'}`} className={saved.visible ? ui.secondary : ui.primary}>
          {course || !saved.visible ? 'Open this class' : 'Add another day'}
        </Link>
      </div>
      <Link href={`/admin/classes?added=${saved.id}`} className={styles.link}>Back to my classes</Link>
    </div>
  );
}
