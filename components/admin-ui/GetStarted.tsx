'use client';

// Get started (a new site's preview admin): the checklist and the questionnaire about the business
// (lib/site-profile.ts). Answers save as they are typed; "Notify setup team" tells the platform owner. In the
// page editor, Tools → Answers → Fill this page puts them into a page.
import { useEffect, useRef, useState } from 'react';
import Choices from './Choices';
import { firstOpenGroup, progressLine } from './GetStartedGuide';
import { usePaymentRequest } from './PaymentSetupRequest';
import { useSetupReminder } from './useSetupReminder';
import Tasks from './Tasks';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, CaretRight, CheckCircle, Plus, X } from '@phosphor-icons/react';
import PhotoPicker from '@/components/admin-ui/PhotoPicker';
import { LIST_MAX, PHRASE_MAX, PHRASES_MAX, TEXT_MAX, setupAnswers, type SiteProfile, SITE_FACT_FIELDS } from '@/lib/site-profile';
import type { ChecklistStep } from '@/lib/site-profile-checklist';
import { normalizeGoogleReview } from '@/lib/review-link-url';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from './GetStarted.module.css';

type TextKey = keyof typeof TEXT_MAX & keyof SiteProfile;

interface RowField {
  key: string;
  label: string;
  max: number;
  long?: boolean;
  placeholder?: string;
}

/** A list of small rows (opening hours, services, questions, reviews), each with a remove button. */
function Rows<T extends Record<string, string>>({
  items,
  fields,
  max,
  addLabel,
  blank,
  onChange,
  name,
}: {
  items: T[];
  fields: RowField[];
  max: number;
  addLabel: string;
  blank: T;
  onChange: (v: T[]) => void;
  name: string;
}) {
  return (
    <div className={styles.rows}>
      <Choices noun={name + ' entries'} followAdds>
        {items.map((it, i) => (
          <div key={i} className={styles.row} data-cols={fields.length}>
            {fields.map((f) => {
              const id = `${name}-${i}-${f.key}`;
              const set = (v: string) => onChange(items.map((x, j) => (j === i ? { ...x, [f.key]: v } : x)));
              return (
                <div key={f.key} className={styles.cell} data-long={f.long || undefined}>
                  <label htmlFor={id} className={ui.label}>
                    {f.label}
                  </label>
                  {f.long ? (
                    <textarea
                      id={id}
                      className={ui.textarea}
                      rows={2}
                      maxLength={f.max}
                      value={it[f.key] ?? ''}
                      placeholder={f.placeholder}
                      onChange={(e) => set(e.target.value)}
                    />
                  ) : (
                    <input
                      id={id}
                      className={ui.input}
                      maxLength={f.max}
                      value={it[f.key] ?? ''}
                      placeholder={f.placeholder}
                      onChange={(e) => set(e.target.value)}
                    />
                  )}
                </div>
              );
            })}
            <button
              type="button"
              className={`${ui.iconBtn} ${styles.remove}`}
              onClick={() => onChange(items.filter((_, j) => j !== i))}
              aria-label={`Remove ${name} ${i + 1}`}
            >
              <X size={14} />
            </button>
          </div>
        ))}
      </Choices>
      {items.length < max && (
        <button type="button" className={ui.secondary} onClick={() => onChange([...items, { ...blank }])}>
          <Plus size={14} aria-hidden="true" /> {addLabel}
        </button>
      )}
    </div>
  );
}

const pickFacts = (x: SiteProfile) => ({ ...Object.fromEntries(SITE_FACT_FIELDS.map((k) => [k, x[k]])), googleReview: x.googleReview, phrases: x.phrases });

const parts = ['questions', 'look', 'content', 'launch', 'review'];
const nextLabels = ['Photos', 'Services', 'Contact', 'Review'];

export default function GetStarted({
  initial,
  live = false,
  submittedAt,
  checklist: initialChecklist,
  siteName,
  phraseBoxes = PHRASES_MAX,
}: {
  initial: SiteProfile;
  live?: boolean;
  submittedAt: string | null;
  checklist: ChecklistStep[];
  siteName: string;
  phraseBoxes?: number;
}) {
  const router = useRouter();
  const [resumed] = useState(() => !!submittedAt || setupAnswers(initial).some(Boolean));
  // A new browser can show the saved answers without guessing which steps were skipped.
  // The explicit URL or this browser’s bookmark takes precedence on return.
  const [initialGroup] = useState(() => submittedAt ? firstOpenGroup(submittedAt, initialChecklist) : null);
  const [part, setPart] = useState(() => parts.indexOf(initialGroup ?? (resumed ? 'review' : 'questions')));
  const [editingReview, setEditingReview] = useState(false);
  const logoDrop = useRef<(files: FileList) => void>(null);
  const photosDrop = useRef<(files: FileList) => void>(null);
  const [currentCheck, setCurrentCheck] = useState(() => Math.max(0, initialChecklist.findIndex(st => !st.done)));
  const [checking, setChecking] = useState(() => !!submittedAt && !initialGroup);
  const checklistHeading = useRef<HTMLHeadingElement>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const questions = useRef<HTMLDivElement>(null);
  const [moreBelow, setMoreBelow] = useState(false);
  const [showNameOption, setShowNameOption] = useState(false);
  useEffect(() => {
    const area = questions.current;
    if (!area || checking) return;
    const update = () => setMoreBelow(area.clientHeight > 0 &&
      area.scrollHeight - area.scrollTop - area.clientHeight > 3);
    const observer = new ResizeObserver(update);
    observer.observe(area);
    for (const child of area.children) observer.observe(child);
    area.addEventListener('scroll', update);
    update();
    return () => {
      observer.disconnect();
      area.removeEventListener('scroll', update);
    };
  }, [checking, part]);

  // A fixed jump can skip over a partially visible field on short screens.
  function showMoreQuestions() {
    const area = questions.current;
    if (!area) return;
    const pane = area.getBoundingClientRect();
    const step = pane.height * 0.8;
    for (const control of area.querySelectorAll<HTMLElement>('input, textarea, select, summary, button')) {
      const rect = control.getBoundingClientRect();
      if (!rect.height || rect.bottom <= pane.bottom - 16) continue;
      const label = control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement || control instanceof HTMLSelectElement
        ? control.labels?.[0]?.getBoundingClientRect() : undefined;
      const start = label && rect.bottom - label.top <= pane.height - 24 ? label.top : rect.top;
      const offset = start - pane.top - 4;
      if (offset > 1) {
        area.scrollBy({ top: Math.min(step, offset) });
        return;
      }
    }
    area.scrollBy({ top: step });
  }

  const bookmark = 'publish:setup-step:' + siteName;
  useEffect(() => {
    const reveal = () => {
      let key = window.location.hash.slice(1);
      if (key === 'gs-send') key = 'review';
      if (key === 'checklist' || key === 'gs-steps') {
        setChecking(true);
        return;
      }
      if (!key) {
        try { key = localStorage.getItem(bookmark) ?? ''; } catch { /* Storage may be disabled. */ }
      }
      if (!parts.includes(key)) {
        if (!resumed) {
          try { localStorage.setItem(bookmark, parts[0]); } catch { /* Answers still save online. */ }
        }
        return;
      }
      setChecking(false);
      setEditingReview(false);
      setPart(parts.indexOf(key));
      if (window.location.hash) requestAnimationFrame(() => window.scrollTo(0, 0));
    };
    reveal();
    window.addEventListener('hashchange', reveal);
    return () => window.removeEventListener('hashchange', reveal);
  }, [bookmark, resumed]);

  function showPart(index: number, fromReview = false) {
    setEditingReview(fromReview);
    setChecking(false);
    setPart(index);
    window.history.replaceState(window.history.state, '', '#' + parts[index]);
    try { localStorage.setItem(bookmark, parts[index]); } catch { /* The URL still keeps the step. */ }
    requestAnimationFrame(() => {
      document.getElementById('gs-tasks')?.scrollTo(0, 0);
      stepHeading.current?.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    });
  }

  const [p, setP] = useState(initial);
  const [status, setStatus] = useState<{ tone: 'ok' | 'error' | 'info'; text: string } | null>(null);
  const saved = useRef(initial);
  const mounted = useRef(false);
  const pending = useRef<Promise<boolean> | null>(null);
  const latest = useRef(p);
  latest.current = p;
  // Preserve contact details and search phrases changed in another editor.
  const seen = useRef(pickFacts(initial));

  async function writeAnswers(): Promise<boolean> {
    setStatus({ tone: 'info', text: 'Saving…' });
    try {
      const sent = latest.current;
      const res = await fetch('/api/admin/profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profile: sent, seen: seen.current }),
      });
      const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string };
      if (!res.ok || !json.success) throw new Error(json.error || 'Could not save');
      seen.current = pickFacts(sent);
      saved.current = sent;
      if (latest.current === sent) setStatus({ tone: 'ok', text: 'Answers saved' });
      if (mounted.current) router.refresh();
      return true;
    } catch (err) {
      setStatus({ tone: 'error', text: `${(err as Error).message}. Your answers are still here. Try again.` });
      return false;
    }
  }

  // A slow earlier write must never replace newer answers. Next and Finish share the autosave.
  async function save(): Promise<boolean> {
    while (saved.current !== latest.current) {
      if (!pending.current) pending.current = writeAnswers().finally(() => { pending.current = null; });
      if (!(await pending.current)) return false;
    }
    return true;
  }

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      // Leaving via the admin navigation can unmount us during the debounce.
      if (saved.current !== latest.current && !pending.current) void save();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the exit save reads refs
  }, []);

  useEffect(() => {
    if (saved.current === p) return;
    setStatus({ tone: 'info', text: 'Saving…' });
    const t = setTimeout(() => void save(), 900);
    const warn = (event: BeforeUnloadEvent) => {
      if (saved.current !== latest.current) event.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => {
      clearTimeout(t);
      window.removeEventListener('beforeunload', warn);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- save reads the latest answers through a ref
  }, [p]);

  const tracked = phraseBoxes > PHRASES_MAX;
  const phraseSlots = Array.from({ length: phraseBoxes }, (_, i) => p.phrases[i] ?? '');
  const set = <K extends keyof SiteProfile>(k: K, v: SiteProfile[K]) => setP((x) => ({ ...x, [k]: v }));
  const text = (k: TextKey, label: string, opts: { long?: boolean; help?: string; placeholder?: string; type?: string } = {}) => (
    <div className={ui.field}>
      <label htmlFor={`gs-${k}`} className={ui.label}>
        {label}
      </label>
      {opts.long ? (
        <textarea
          id={`gs-${k}`}
          className={ui.textarea}
          rows={4}
          maxLength={TEXT_MAX[k]}
          value={p[k] as string}
          placeholder={opts.placeholder}
          onChange={(e) => set(k, e.target.value)}
        />
      ) : (
        <input
          id={`gs-${k}`}
          type={opts.type ?? 'text'}
          onFocus={k === 'name' ? () => setShowNameOption(true) : undefined}
          className={ui.input}
          maxLength={TEXT_MAX[k]}
          value={p[k] as string}
          placeholder={opts.placeholder}
          onChange={(e) => set(k, e.target.value)}
        />
      )}
      {opts.help && <p className={ui.help}>{opts.help}</p>}
      {k === 'name' && showNameOption && p.name.trim() !== siteName && siteName.trim() && siteName.length <= TEXT_MAX.name && (
        <button type="button" className={styles.copyName} onClick={() => {
          set('name', siteName);
          document.getElementById('gs-name')?.focus();
        }}>Use public site name · {siteName}</button>
      )}
    </div>
  );

  async function move(index: number | 'checklist') {
    setBusy(true);
    try {
      if (!(await save())) return false;
      if (index === 'checklist') {
        window.history.replaceState(window.history.state, '', '#checklist');
        setChecking(true);
        requestAnimationFrame(() => {
          checklistHeading.current?.focus({ preventScroll: true });
          window.scrollTo(0, 0);
        });
      } else if (index < 0) router.push('/admin/pages');
      else showPart(index);
      return true;
    } finally {
      setBusy(false);
    }
  }

  async function done() {
    setBusy(true);
    try {
      if (!(await save())) return;
      const res = await fetch('/api/admin/profile/done', { method: 'POST' });
      const result = await res.json().catch(() => null) as { success?: boolean; error?: string } | null;
      if (!res.ok || !result?.success) {
        setStatus({ tone: 'error', text: result?.error || 'Your answers are saved. We couldn’t send the notification. Try again.' });
        return;
      }
      setSent(true);
      setCurrentCheck(Math.max(0, initialChecklist.findIndex(st => st.id !== 'about' && !st.done)));
      setStatus({ tone: 'ok', text: 'Answers saved. The setup team has been notified.' });
      router.refresh();
    } catch {
      setStatus({ tone: 'error', text: 'Your answers are saved. We couldn’t confirm the notification. Reload to check before trying again.' });
    } finally {
      setBusy(false);
    }
  }

  const finished = sent || !!submittedAt;
  // The owner can open the checklist before the refreshed server data arrives.
  const steps = sent ? initialChecklist.map(step =>
    step.id === 'about' && !step.done
      ? { ...step, done: true, items: step.items.map(item => ({ ...item, done: true, label: 'Team notified' })) }
      : step
  ) : initialChecklist;
  const progress = progressLine(steps, p);
  const checklist = progress.groups.map((group, index) => group.items.length ? group : { ...group, done: steps[index].done });
  const stepNames = ['Business', 'Photos', 'Services and hours', 'Contact', finished ? 'Review' : 'Review and notify'];
  const hasAnswers = [...setupAnswers(p), finished];
  const shortNames = ['Business', 'Photos', 'Services', 'Contact', 'Review'];
  const previous = hasAnswers.slice(0, part);
  const previousAnswers = previous.filter(Boolean).length;
  const skipped = previous.flatMap((answered, i) => answered ? [] : [shortNames[i]]);
  const savedSections = hasAnswers.slice(0, 4).filter(Boolean).length;
  async function openPicker(picker: 'logo' | 'photos', files?: FileList) {
    if (busy || !(await move(parts.indexOf('look')))) return;
    const choice = document.querySelector<HTMLDetailsElement>(`#setup-${picker}`);
    if (choice) choice.open = true;
    if (files) (picker === 'logo' ? logoDrop : photosDrop).current?.(files);
  }
  const summaryDrop = (target: typeof logoDrop) => ({
    onDragOver(event: React.DragEvent<HTMLElement>) {
      if (event.dataTransfer.types.includes('Files')) event.preventDefault();
    },
    onDrop(event: React.DragEvent<HTMLElement>) {
      if (!event.dataTransfer.files.length) return;
      event.preventDefault();
      const details = event.currentTarget.closest('details');
      if (details) details.open = true;
      target.current?.(event.dataTransfer.files);
    },
  });
  const nextItem = (step: ChecklistStep) => step.items.find(item => item.href && !(item.tick ? p[item.tick] : item.done));
  const brief = (values: string[], empty: string) => {
    const lines = values.map(value => value.trim()).filter(Boolean);
    return !lines.length ? empty : lines.slice(0, 2).join(', ') + (lines.length > 2 ? ' and ' + (lines.length - 2) + ' more' : '');
  };
  const reviewingAnswers = !finished && savedSections > 0 && part === 4 && currentCheck !== 0;
  const firstOpen = checklist.findIndex(step => !step.done);
  const nextTask = checklist[firstOpen];
  const nextTitle = nextTask?.id === 'about' ? 'Business setup' : nextTask?.title;
  function showTask(index: number) {
    setCurrentCheck(index);
    requestAnimationFrame(() => {
      checklistHeading.current?.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    });
  }
  const stepsDone = checklist.filter((s) => s.done).length;
  // Saving answers starts the first launch task. Only notifying the team finishes it.
  const { requested } = usePaymentRequest();
  const needsPayments = checklist.some(st => st.id === 'golive' && st.items.some(item => item.href === '/admin/settings#launch' && !item.done));
  const { marked } = useSetupReminder(needsPayments ? true : undefined);
  const paymentStatus = needsPayments && (requested ? 'Waiting on support' : marked ? 'Email marked sent on this device' : null);
  const setupStarted = savedSections > 0 && checklist.some(step => step.id === 'about' && !step.done);
  const startedCount = Number(setupStarted) + Number(!!paymentStatus);
  const launchProgress = stepsDone === checklist.length ? 'All complete'
    : `${stepsDone} of ${checklist.length} done${startedCount ? ' · ' + startedCount + ' started' : ''}`;

  return (
    <div className={styles.page}>
      <div className={styles.head}>
        <div className={styles.titleRow}>
          <button className={ui.back} type="button" disabled={busy} onClick={() => move(-1)}><ArrowLeft size={14} aria-hidden="true" /> Pages</button>
          {checking ? <h1 className={ui.title}>Launch checklist</h1> :
            !(part === 4 && finished) && <button type="button" className={styles.readiness} disabled={busy} onClick={() => move('checklist')}>
              <strong>Launch checklist</strong><small>{!live && checklist[0]?.id === 'about' ? 'Task 1 · Business setup' : 'Business setup'}</small><CaretRight aria-hidden="true" size={18} />
            </button>}
        </div>
      </div>
      <form hidden={checking} className={styles.form} onSubmit={(e) => e.preventDefault()} aria-describedby="gs-status">
        <div className={styles.guideHead}>
          <div className={styles.guideNav}>
            <h1 className={styles.h2} ref={stepHeading} tabIndex={-1}>
              <small className={styles.parentTask}>{finished ? 'Review setup · ' : !live && checklist[0]?.id === 'about' ? 'Task 1 · ' : ''}Step {part + 1} of {parts.length}</small>
              {stepNames[part]}
            </h1>
            <details className={styles.guideSteps} key={part}>
              <summary>Setup questions</summary>
              <ol>{stepNames.map((name, i) => <li key={name} aria-current={part === i ? 'step' : undefined}>
                <span>{name}</span><strong>{i === part ? 'You’re here' : hasAnswers[i] ? i === 4 ? '✓ Notified' : '✓ Answers added' : i < part ? 'Skipped for now' : 'Up next'}</strong>
              </li>)}</ol>
            </details>
          </div>
          <div className={styles.position} aria-hidden="true">
            {parts.map((key, i) => <span key={key}
              data-state={i === part ? 'current' : hasAnswers[i] ? 'answered' : i < part ? 'skipped' : 'later'}>
              <small>{i !== part && hasAnswers[i] && '✓ '}{shortNames[i]}
                {i < part && !hasAnswers[i] && ' · Skipped'}</small>
            </span>)}
          </div>
          {part === 4 && <p className={styles.reviewCount}>{savedSections} answered · {4 - savedSections} skipped{!finished && <strong> · Team not notified</strong>}</p>}
          {part < 4 && <p className={styles.trail}>
            {part > 0 && !editingReview && <span>{previousAnswers} answered · {part - previousAnswers} skipped{skipped.length > 0 && ' (' + skipped.join(', ') + ')'} · </span>}
            {editingReview ? 'Next · Back to review' : 'Next · ' + shortNames[part + 1]}
          </p>}
        </div>
        <div id="gs-tasks" data-more={moreBelow || undefined} ref={questions} className={styles.questions}>
          <fieldset hidden={part !== 0} id="questions" className={styles.fieldset}>
            <legend className={styles.legend}>Your business</legend>
            {text('name', 'Business name for the setup team', { placeholder: siteName || 'Enter your business name',
              help: p.name.trim() ? 'Your public site name stays ' + siteName + '.' : 'Leave blank to use ' + siteName + '. Your public name won’t change.' })}
            {text('tagline', 'In one line, what you do', { placeholder: 'What you make and for whom' })}
            <details className={ui.disclosure}>
              <summary>Story, customers and location</summary>
              <div>
                {text('about', 'Your story', {
                  long: true,
                  help: 'How you started, what you do and what makes you different.',
                })}
                {text('audience', 'Who your customers are', { long: true })}
                {text('area', 'Town or area you serve')}
                <div className={ui.field} role="group" aria-labelledby="gs-phrases" aria-describedby="gs-phrases-help">
                  <span id="gs-phrases" className={ui.label}>What would a customer type to find you?</span>
                  {phraseSlots.map((_, i) => (
                    <input
                      key={i}
                      className={ui.input}
                      maxLength={PHRASE_MAX}
                      aria-label={`Search phrase ${i + 1}`}
                      placeholder={`Search phrase ${i + 1}`}
                      value={phraseSlots[i]}
                      onChange={(e) => set('phrases', phraseSlots.map((x, j) => (j === i ? e.target.value : x)))}
                    />
                  ))}
                  <p id="gs-phrases-help" className={ui.help}>
                    {tracked
                      ? `Up to ${phraseBoxes}, the way people really search. Each month we check where your site ranks on Google for them, in your monthly report.`
                      : 'Add two or three phrases, such as your service and the area you serve.'}{' '}
                    Checks on your Home page tell you when its heading and search description use none of them.
                  </p>
                </div>
              </div>
            </details>
          </fieldset>

          <fieldset hidden={part !== 1} id="look" className={styles.fieldset}>
            <legend className={styles.legend}>Photos and look</legend>
            <p className={ui.help}>Add images for {p.name.trim() || siteName}. {!live && checklist[1]?.id === 'photos' && 'These also count toward launch task 2. '}<span className={styles.pickHint}>Tap a row to choose photos. </span>Skip with Next.</p>
            <details className={`${ui.disclosure} ${styles.drop}`} name="brand" id="setup-logo">
              <summary {...summaryDrop(logoDrop)}><span>{p.logo ? 'Change logo' : 'Choose a logo'}</span><small>Drop logo here</small></summary>
              <div>
                <PhotoPicker dropRef={logoDrop} value={p.logo ? [p.logo] : []} onChange={(urls) => set('logo', urls[0] ?? '')} folder="profile-logo" single />
              </div>
            </details>
            <details className={`${ui.disclosure} ${styles.drop}`} name="brand" id="setup-photos">
              <summary {...summaryDrop(photosDrop)}>
                <span>{p.photos.length < 3 ? `Add photos · ${p.photos.length} of 3` : `Your photos · ${p.photos.length} added`}</span>
                <small>Drop photos here</small>
              </summary>
              <div>
                <PhotoPicker dropRef={photosDrop} value={p.photos} onChange={(urls) => set('photos', urls)} folder="profile" max={LIST_MAX.photos} />
                <p className={ui.help}>Add up to {LIST_MAX.photos} photos. Phone photos are fine.</p>
              </div>
            </details>
            <details className={ui.disclosure} name="brand">
              <summary>Colors and inspiration</summary>
              <div>
                {text('colours', 'Colors you like', { placeholder: 'Warm white, sage green, nothing too bright' })}
                {text('inspiration', 'Websites or pictures you like', { long: true, help: 'Links are welcome. Say what you like about each.' })}
              </div>
            </details>
          </fieldset>
          <fieldset hidden={part !== 2} id="content" className={styles.fieldset}>
            <legend className={styles.legend}>What goes on your pages</legend>
            <p className={ui.help}>These details are optional. Choose Next to skip them.</p>
            <Tasks label="Page information" names={['Services', 'Hours', 'More']}>
              <>
                <h3 className={styles.h3}>What you offer, with prices</h3>
                <Rows
                  name="service"
                  items={p.services}
                  max={LIST_MAX.services}
                  addLabel="Add a service"
                  blank={{ name: '', text: '', price: '' }}
                  onChange={(v) => set('services', v)}
                  fields={[
                    { key: 'name', label: 'Name', max: 80 },
                    { key: 'text', label: 'Short line', max: 200 },
                    { key: 'price', label: 'Price', max: 30, placeholder: '$25' },
                  ]}
                />
              </>
              <>
                <h3 className={styles.h3}>Opening hours</h3>
                <Rows
                  name="hours"
                  items={p.hours}
                  max={LIST_MAX.hours}
                  addLabel="Add a line"
                  blank={{ days: '', time: '' }}
                  onChange={(v) => set('hours', v)}
                  fields={[
                    { key: 'days', label: 'Days', max: 40, placeholder: 'Monday – Friday' },
                    { key: 'time', label: 'Hours', max: 60, placeholder: '10 AM to 6 PM, or Closed' },
                  ]}
                />
              </>
              <>
                <h3 className={styles.h3}>Questions customers ask</h3>
                <Rows
                  name="question"
                  items={p.faqs}
                  max={LIST_MAX.faqs}
                  addLabel="Add a question"
                  blank={{ q: '', a: '' }}
                  onChange={(v) => set('faqs', v)}
                  fields={[
                    { key: 'q', label: 'Question', max: 160 },
                    { key: 'a', label: 'Answer', max: 1500, long: true },
                  ]}
                />
                <h3 className={styles.h3}>What customers say</h3>
                <p className={ui.help}>Copy in reviews you already have, for example from Google. Use only the name the customer agreed to share.</p>
                <Rows
                  name="review"
                  items={p.reviews}
                  max={LIST_MAX.reviews}
                  addLabel="Add a review"
                  blank={{ text: '', name: '' }}
                  onChange={(v) => set('reviews', v)}
                  fields={[
                    { key: 'text', label: 'What they said', max: 500, long: true },
                    { key: 'name', label: 'Name', max: 60 },
                  ]}
                />
              </>
            </Tasks>
          </fieldset>

          <fieldset hidden={part !== 3} id="launch" className={styles.fieldset}>
            <legend className={styles.legend}>Contact details (optional)</legend>
            <p className={ui.help}>Your email and phone can appear on {siteName} {live ? 'right away' : 'when you go live'}. Check both in Review.</p>
            <div className={styles.two}>
              {text('email', 'Email for customers', { type: 'email', placeholder: 'hello@example.com' })}
              {text('phone', 'Phone for customers', { type: 'tel', placeholder: '(555) 123-4567' })}
            </div>
            <details className={ui.disclosure} name="contact">
              <summary>Where customers visit</summary>
              <div>{text('address', 'Address', { long: true, help: 'Leave empty if customers never come to you.' })}</div>
            </details>
            <details className={ui.disclosure} name="contact">
              <summary>Website, social links and notes</summary>
              <div>
                <div className={styles.two}>
                  {text('instagram', 'Instagram')}
                  {text('facebook', 'Facebook')}
                </div>
                {text('website', 'Your current website, if you have one')}
                {text('googleReview', 'Your Google review link', {
                  placeholder: 'https://g.page/r/…/review',
                  help:
                    p.googleReview && normalizeGoogleReview(p.googleReview) === null
                      ? 'That is not a Google review link yet. Copy it from your Google Business Profile: “Ask for reviews”.'
                      : 'From your Google Business Profile: “Ask for reviews”. We send it to customers after a class, and offer it next to your own reviews.',
                })}
                {text('domain', 'The web address you want', {
                  placeholder: 'yourbusiness.com',
                  help: 'If you already own one, write it here. If not, write the one you would like and we will check it is free.',
                })}
                {text('notes', 'Anything else', { long: true })}
              </div>
            </details>
          </fieldset>
          {part === 4 && <div className={styles.review}>
            {finished ? <p>You’ve already told the team. You can still edit your saved answers.</p> :
              <p>We’ll email the setup team a link to your answers. Your site won’t be published.{!live && checklist.length > 0 && ' See your next launch task on Pages.'}</p>}
            <div className={styles.business}>
              <div><small>Business · {hasAnswers[0] ? 'Answered' : 'Skipped'}</small><h3>{p.name || siteName}</h3>
                {p.name.trim() && p.name !== siteName && <small>Public name stays {siteName}</small>}
                {p.tagline && <p>{p.tagline}</p>}
                {p.phrases.some(phrase => phrase.trim()) && <p>Search phrases · {brief(p.phrases.filter(phrase => phrase.trim()), '')}</p>}</div>
              <button className={ui.secondary} type="button" disabled={busy} onClick={() => showPart(0, true)}>Edit business</button>
            </div>
            <div className={styles.business}>
              <div><small>Photos · {hasAnswers[1] ? 'Answered' : 'Skipped'}</small>{!!hasAnswers[1] && <>{p.logo ? 'Logo added' : 'No logo yet'} · {p.photos.length} {p.photos.length === 1 ? 'photo' : 'photos'}</>}</div>
              <button className={ui.secondary} type="button" disabled={busy} onClick={() => showPart(1, true)}>Edit photos</button>
            </div>
            <div className={styles.business}>
              <div>
                <small>Services and hours · {hasAnswers[2] ? 'Answered' : 'Skipped'}</small>
                {p.services.length > 0 && <p>{brief(p.services.map(service => service.name), 'No services yet')}</p>}
                {p.hours.length > 0 && <p>{brief(p.hours.map(row => [row.days, row.time].join(' ')), 'No hours yet')}</p>}
                {(p.faqs.length > 0 || p.reviews.length > 0) && <p>FAQs · {p.faqs.length} · Reviews · {p.reviews.length}</p>}
                <small>Contact · {hasAnswers[3] ? 'Answered' : 'Skipped'}</small>
                {(p.email || p.phone) && <p>{[p.email, p.phone].filter(Boolean).join(' · ')}</p>}
              </div>
              <details className={styles.editDetails}>
                <summary className={ui.secondary}>Edit services, hours or contact</summary>
                <button className={ui.secondary} type="button" disabled={busy} onClick={() => showPart(2, true)}>Edit services</button>
                <button className={ui.secondary} type="button" disabled={busy} onClick={() => showPart(3, true)}>Edit contact</button>
              </details>
            </div>
          </div>}
        </div>
        <div className={styles.doneBar}>
          <div className={styles.stepStatus}>
            <p id="gs-status" className={styles.status} role="status" data-tone={status?.tone}>
              {part === 4 && !finished && (!status || status.tone === 'ok')
                ? (savedSections ? 'Saved · Team not notified yet' : 'Team not notified yet')
                : status?.text ?? (resumed ? 'Answers saved' : part === 0 ? 'Auto-save is on. Skip any question.' : 'You can come back any time.')}
            </p>
            {moreBelow && <button className={styles.scrollMore} type="button" aria-controls="gs-tasks" onClick={showMoreQuestions}>More below ↓</button>}
          </div>
          {editingReview ? (
            <button key="return" type="button" className={ui.primary} disabled={busy} onClick={() => move(4)}>Back to review</button>
          ) : part < 4 ? (
            <button key="next" type="button" className={ui.primary} disabled={busy} onClick={() => move(part + 1)}>Next · {nextLabels[part]}</button>
          ) : finished ? (
            <button type="button" className={ui.primary} disabled={busy} onClick={() => move('checklist')}>View launch checklist</button>
          ) : (
            <button key="finish" type="button" className={ui.primary} disabled={busy} onClick={done}>Notify setup team</button>
          )}
          {part > 0 && part < 4 && !editingReview && <button type="button" className={ui.secondary} disabled={busy} onClick={() => move(part - 1)}>Back</button>}
        </div>
      </form>
      <section hidden={!checking} className={styles.checklist} aria-labelledby="launch-steps">
        {currentCheck === 0 && !finished && savedSections > 0 && <p className={styles.note}>
          <strong>Business setup · In progress</strong>
          <span>{savedSections} of 4 sections answered</span>
          <span>Answers saved for {p.name || siteName}</span>
          <span>Notify the setup team to finish this step.</span>
        </p>}
        <div className={styles.launchHeader}>
          <details className={styles.overview}>
            <summary><span><span>All launch steps</span> · See what’s left</span><small>{launchProgress}</small>
              {currentCheck !== firstOpen && <span className={styles.setupPending}>Viewing task {currentCheck + 1} · {checklist[currentCheck]?.title}</span>}
              {nextTask && <span className={styles.setupPending}>First unfinished · {nextTitle}</span>}
              {setupStarted && currentCheck !== 0 && !reviewingAnswers && <span className={styles.setupPending}>Business setup · Answers saved · Team not notified</span>}
              {paymentStatus && <span className={styles.setupPending}>Payments · {paymentStatus}</span>}
              <span className={styles.launchMeter} aria-hidden="true">
                {checklist.map((step, index) => (
                  <i key={step.id} data-state={step.done ? 'done' : (step.id === 'about' && setupStarted) || (step.id === 'golive' && paymentStatus) ? 'started' : 'todo'}
                    data-current={index === currentCheck || undefined}>{step.done ? '✓' : null}</i>
                ))}
              </span>
            </summary>
            {progress.total > 0 && (
              <p className={styles.itemProgress} role="progressbar" aria-label="Launch checklist items"
                aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done} aria-valuetext={progress.text}>
                {progress.text}
              </p>
            )}
            <ol aria-label="Launch progress">{checklist.map((st, index) => {
              const started = st.id === 'about' && setupStarted;
              const payment = st.id === 'golive' && st.items.find(item => item.href === '/admin/settings#launch' && !item.done);
              return <li key={st.id} aria-current={index === currentCheck ? 'step' : undefined}><span>{started ? 'Business setup' : st.title}{started && <small>In progress · {savedSections} of 4 sections answered · {finished ? 'Team notified' : 'Team not notified'}</small>}</span>
                {started && !finished ? <button className={styles.resume} type="button" onClick={() => move(4)} disabled={busy}>Resume review</button> :
                  payment ? <Link href={payment.href!} className={styles.resume}>{paymentStatus ? 'Check payments' : 'Set up payments'}</Link> :
                  <strong>{st.done ? '✓ Done' : started ? 'Finish answers' : index === currentCheck ? 'To do · Here' : 'To do'}</strong>}</li>;
            })}</ol>
          </details>
          {checking && reviewingAnswers ? (
            <aside className={styles.savedSetup} aria-label="Unfinished launch task">
              <strong className="sr-only">Task 1 · Business setup · In progress</strong>
              <p className="sr-only">Notify the team to finish business setup.</p>
              <button type="button" className={styles.resume} disabled={busy} onClick={() => move(4)}>
                Review answers before notifying
              </button>
            </aside>
          ) : nextTask && currentCheck !== firstOpen && (
            <button type="button" className={styles.resume} onClick={() => showTask(firstOpen)}>
              Go to first unfinished · {nextTitle}
            </button>
          )}
        </div>
        {currentCheck === 0 && !finished && !savedSections && <p className={styles.note}>You can skip questions. Business setup is done when you notify the team.</p>}
        <h2 id="launch-steps" ref={checklistHeading} tabIndex={-1} className={styles.taskPosition}>Launch task {currentCheck + 1} of {checklist.length}</h2>
        <Choices as="ol" noun="task" upcoming={checklist.map(step => step.title)} pageSize={1} className={styles.steps} pageStart={currentCheck} onPageChange={showTask}>
          {checklist.map((st) => (
            <li key={st.id} className={styles.step} data-done={st.done || undefined}>
              <h3 className={styles.stepTitle}>
                {st.done && <CheckCircle size={20} weight="fill" aria-hidden="true" />}
                {st.title}
                {st.done && <span className="sr-only"> (done)</span>}
              </h3>
              {st.id === 'photos' && <p className={styles.note}>{st.done ? 'Complete · Photos and logo added' : 'Photos and logo from business setup count here too.'}{!st.done && <strong> {p.logo ? 'Logo added' : 'Logo missing'}</strong>}</p>}
              <ul className={styles.items}>
                {st.items.map((it) => {
                  const done = it.tick ? p[it.tick] : it.done;
                  return (
                    <li key={it.label} data-next={nextItem(st) === it || undefined} data-done={done || undefined}>
                      {it.tick ? (
                        <>
                          <label className={styles.tick}>
                            <input type="checkbox" checked={p[it.tick]} onChange={(e) => set(it.tick!, e.target.checked)} />
                            <span>{it.label}</span>
                          </label>
                          {it.href && (
                            <Link
                              href={it.href}
                              className={styles.itemLink}
                              target={it.href.startsWith('/') && !it.href.startsWith('/admin') ? '_blank' : undefined}
                            >
                              Read privacy policy ↗
                            </Link>
                          )}
                        </>
                      ) : it.href?.startsWith('#') ? (
                        <button type="button" className={styles.itemLink} disabled={busy}
                          onClick={() => it.picker ? openPicker(it.picker) : move(parts.indexOf(it.href!.slice(1)))}
                          onDragOver={it.picker ? e => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); } : undefined}
                          onDrop={it.picker ? e => {
                            e.preventDefault();
                            if (!it.picker || !e.dataTransfer.files.length) return;
                            // The browser clears the event's FileList before an async save can finish.
                            const copy = new DataTransfer();
                            for (const file of Array.from(e.dataTransfer.files)) copy.items.add(file);
                            void openPicker(it.picker, copy.files);
                          } : undefined}>
                          {done ? '✓ ' : ''}{it.label}
                          {it.picker && !done && <small aria-hidden="true">Drop {it.picker} here</small>}
                        </button>
                      ) : it.href ? (
                        <a href={it.href} className={styles.itemLink}>
                          {done ? '✓ ' : ''}
                          {it.href === '/admin/settings#launch' && paymentStatus ? 'Payments · ' + paymentStatus + ' · Check status' : it.label}
                        </a>
                      ) : (
                        <span>{it.label}</span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </li>
          ))}
        </Choices>
        <p role="status" className={styles.status} data-tone={status?.tone}>{status?.tone !== 'ok' && status?.text}</p>
      </section>
      {checking && !reviewingAnswers && <button type="button" className={styles.resume} disabled={busy} onClick={() => move(part)}>
        Back to my answers
      </button>}
    </div>
  );
}
