'use client';

// "Make it yours" above the page editor (lib/make-it-yours.ts): one step at a time, with Back and Next. Next opens what
// the next step needs, so nobody has to find it; the last step is Publish.
// Rendered from app/(admin)/admin/pages/[key]/page.tsx around the editor, never inside it: the editor is a
// fixed full-screen workspace whose top edge follows --editor-top, so the bar sets that to its own height.
// Saving a step changes only the tour; the page's draft and Publish work exactly as without the bar.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, CheckCircle, X } from '@phosphor-icons/react';
import { DID_EVENT, GUIDE_ADD, GUIDE_CLOSE, GUIDE_LOOKS, GUIDE_PHOTO, GUIDE_PUBLISH, GUIDE_SECTIONS, PUBLISHED_EVENT, type TourStep, type TourView } from '@/lib/make-it-yours';
import { useTap } from '@/components/builder/useTap';
import { EditorNavigation, GuideStep, PointAtWords, type EditorNavigate } from './EditorNavigation';
import { useTour } from './useTour';
import styles from './TourBar.module.css';

const HOME_EDITOR = '/admin/pages/home';

/** What each step needs open: its panel, or only the page. */
const OPENS: Record<TourStep, string> = { look: GUIDE_LOOKS, photos: GUIDE_PHOTO, words: GUIDE_SECTIONS, add: GUIDE_ADD };

/** What is still asked for, after something done out of turn. One short line, so the bar keeps its height. */
const NOW: Record<TourStep, string> = { look: 'Now tap a look.', photos: 'Now tap a photo.', words: 'Now tap any words.', add: 'Now add a part.' };
/** The step after this one, on its button. */
const NEXT: Record<TourStep, string> = { look: 'colors', photos: 'a photo', words: 'the words', add: 'a new part' };

/** A done step says so, and one thing that can still be done here. What comes next is on the button beside it. */
const DONE: Record<TourStep, string> = { look: 'Done! Try more, or tap Next.', photos: 'Done! Go on, or change more.', words: 'Done! Go on, or change more.', add: 'Done! Tap its words to edit.' };

const DONE_TOO: Record<TourStep, string> = { look: 'You chose your colors.', photos: 'You changed a photo.', words: 'You changed the words.', add: 'You added a part.' };

export default function TourBar({ initial, home = true, closed = false, children }: { initial: TourView; /** The steps are about Home: over another page's editor the bar only leads back to it. */ home?: boolean; /** Visitors can’t come in yet: publishing is not the very last thing. */ closed?: boolean; children: React.ReactNode }) {
  const { tour, busy, error, act } = useTour(initial);
  const say = useTap();
  // Someone who has been through the steps before gets their editor back without them.
  const [hidden, setHidden] = useState(initial.finished);
  const bar = useRef<HTMLDivElement>(null);
  const editorNavigate = useRef<EditorNavigate | null>(null);
  const [height, setHeight] = useState(0);
  const step = tour.current;
  const total = tour.steps.length + 1;
  const number = step ? step.number : total;
  const title = !home ? 'You are on another page' : step ? step.title : 'Publish your page';
  const show = !hidden;
  const finish = useRef(act);
  useEffect(() => { finish.current = act; });

  useEffect(() => {
    const el = bar.current;
    // Hidden: the editor's top is 0 whatever height was last measured.
    if (!el) return;
    const update = () => setHeight(Math.ceil(el.getBoundingClientRect().height));
    const observer = new ResizeObserver(update);
    observer.observe(el);
    update();
    return () => observer.disconnect();
  }, [show]);

  // What they have really done, in whatever order: a step that is done says so. Before the editor's own effects, so the
  // first word from it (a draft from yesterday) is heard too.
  const [did, setDid] = useState<TourStep[]>([]);
  const goOn = useRef<(before: TourStep[]) => unknown>(() => {});
  const heard = useRef<TourStep[]>([]);
  useLayoutEffect(() => {
    if (!home) return;
    const hear = (e: Event) => {
      const before = heard.current;
      heard.current = (e as CustomEvent<TourStep[]>).detail;
      setDid(heard.current);
      goOn.current(before);
    };
    window.addEventListener(DID_EVENT, hear);
    return () => window.removeEventListener(DID_EVENT, hear);
  }, [home]);
  const ready = !!step && did.includes(step.id);
  /** Steps "Next" passed over because they were done already: the last step says so. */
  const [skipped, setSkipped] = useState<TourStep[]>([]);
  // Done out of turn: said in the bar, so nobody thinks it was missed.
  const other = step && !ready ? did.filter((d) => d !== step.id && tour.steps.find((s) => s.id === d)?.status === 'todo').at(-1) : undefined;

  // Published: the page is on the site, so the steps are over and the bar goes. The box that published says well done, once.
  // Any step left out can be done from the page like anything else.
  useEffect(() => {
    // Another page being published says nothing about Home.
    if (!home) return;
    const done = () => { setHidden(true); void finish.current({ action: 'finish', did: heard.current }); };
    window.addEventListener(PUBLISHED_EVENT, done);
    return () => window.removeEventListener(PUBLISHED_EVENT, done);
  }, [home]);

  // Coming back to a step, or arriving some other way: what it needs is open. The editor sets its side of this up first.
  const first = useRef(true);
  useEffect(() => {
    if (!first.current) return;
    first.current = false;
    if (home && step?.id === 'look') void editorNavigate.current?.(GUIDE_LOOKS);
  }, [step, home]);

  // This step is done and they went on by themselves (another photo step's words, a new part): the bar goes along, and opens
  // nothing over what they are doing. The colors, open for the first step, close: they would cover what the next one is about.
  const goingOn = useRef(false);
  /** A press on the bar ends the typing first: the bar must not go on by itself under that press. */
  const pressed = useRef(false);
  useEffect(() => {
    goOn.current = async (before) => {
      const now = heard.current;
      if (!step || goingOn.current || pressed.current || !now.includes(step.id) || !now.some((d) => d !== step.id && !before.includes(d))) return;
      // All of them done: that is for "Next" to say. Asking to publish in the middle of their work would surprise them.
      if (tour.steps.every((s) => s.status !== 'todo' || now.includes(s.id))) return;
      goingOn.current = true;
      let next = await act({ action: 'done', step: step.id });
      if (step.id === 'look' && next) void editorNavigate.current?.(GUIDE_CLOSE);
      while (next?.current && heard.current.includes(next.current.id)) next = await act({ action: 'done', step: next.current.id });
      goingOn.current = false;
    };
  });

  const move = async (action: 'done' | 'again', id: TourStep) => {
    const passed: TourStep[] = [];
    let next = await act({ action, step: id });
    // Going on: what is done already, in whatever order, is not asked for again.
    // A step that could not be saved stops there, with its own panel open.
    while (action === 'done' && next?.current && heard.current.includes(next.current.id)) {
      const on = await act({ action, step: next.current.id });
      if (!on) break;
      passed.push(next.current.id);
      next = on;
    }
    if (!next) return;
    setSkipped(passed);
    void editorNavigate.current?.(next.current ? OPENS[next.current.id] : GUIDE_SECTIONS);
    requestAnimationFrame(() => bar.current?.querySelector<HTMLElement>('[data-tour-title]')?.focus());
  };
  const before = tour.steps[number - 2];
  const after = step && tour.steps.slice(number).find((s) => s.status === 'todo' && !did.includes(s.id));
  const next = after ? NEXT[after.id] : 'publish';

  return (
    <EditorNavigation.Provider value={editorNavigate}><GuideStep.Provider value={show && home ? step?.id ?? 'publish' : null}><PointAtWords.Provider value={show && home && step?.id === 'words' && !ready}><div className={styles.wrap} data-guide={show && home ? (step ? 'steps' : 'last') : undefined} style={{ '--editor-top': `${show ? height : 0}px` } as React.CSSProperties}>
      {show && (
        <div ref={bar} className={styles.bar} role="region" aria-label="Make it yours"
          onPointerDownCapture={() => { pressed.current = true; setTimeout(() => { pressed.current = false; }, 1500); }}>
          <div className={styles.text}>
            <strong className={styles.title} data-tour-title="" tabIndex={-1}>{home && <small>Step {number} of {total}<span className={styles.dots} aria-hidden="true">{[...tour.steps.map((s) => s.status === 'done' || did.includes(s.id)), false].map((on, i) => <i key={i} title={[...tour.steps.map((s) => s.title), 'Publish your page'][i]} data-done={on || undefined} data-here={i === number - 1 || undefined}>{on && <Check size={10} weight="bold" />}</i>)}</span></small>} <span>{title}</span></strong>
            <p className={`${styles.hint} ${home ? styles.ofStep : ''}`}>
              {!home ? 'The steps are for your home page.' : step ? (ready ? <><CheckCircle size={20} weight="fill" aria-hidden="true" className={styles.tick} /> {say(DONE[step.id])}</> : <>{other && <><CheckCircle size={20} weight="fill" aria-hidden="true" className={styles.tick} /> {DONE_TOO[other]} {say(NOW[step.id])}</>}{!other && say(step.hint)}</>) : <>{skipped.length > 0 && `${skipped.map((s) => DONE_TOO[s]).join(' ')} `}{closed ? <><span className={styles.wide}>Happy with it? Publish it, and we open your site.</span><span className={styles.short} aria-hidden="true">Publish it, and we open your site.</span></> : <><span className={styles.wide}>Happy with it? Publish puts your changes on your site.</span><span className={styles.short} aria-hidden="true">Publish puts it on your site.</span></>}</>}
            </p>
            {/* The caret is in their words: how to finish. The step is ticked once they have (Editor.tsx holds it back until then). */}
            {home && <p className={`${styles.hint} ${styles.ofTyping}`}>{say('Finished? Tap Done typing.')}</p>}
            {/* The logo is part of making it yours, but not everybody has one: it is offered beside the colors, and while it is open
                the line under the step is about it. The step keeps its own name: the count and the name must agree. */}
            {home && <p className={`${styles.hint} ${styles.ofLogo}`} data-logo-hint=""><span>Choose a picture of your logo.</span><span data-added=""><CheckCircle size={20} weight="fill" aria-hidden="true" className={styles.tick} /> {step ? say('Logo added. Tap Next to go on.') : 'Logo added. Now publish your page.'}</span></p>}
            {error && <p className={styles.error} role="alert">{error}</p>}
          </div>
          <div className={styles.actions}>
            {!home && <button type="button" className={styles.next} onClick={() => void editorNavigate.current?.(step?.href ?? HOME_EDITOR)}>Back to the steps</button>}
            {home && before && <button type="button" className={styles.back} disabled={busy} onClick={() => move('again', before.id)}><ArrowLeft size={18} aria-hidden="true" /> <span>Back</span></button>}
            {home && (step
              ? <button type="button" className={styles.next} disabled={busy} onClick={() => move('done', step.id)}><span>Next<span className={styles.where}>: {next}</span></span> <ArrowRight size={18} weight="bold" aria-hidden="true" /></button>
              : <button type="button" className={styles.next} onClick={() => void editorNavigate.current?.(GUIDE_PUBLISH)}><span>Publish <span className={styles.toSite}>to my site</span></span></button>)}
          </div>
          {/* Away from Next: a press that lands a little beside it must not throw the steps away. */}
          <button type="button" className={styles.close} onClick={() => setHidden(true)}><X size={20} aria-hidden="true" /> <span>Hide steps</span></button>
          <p className="sr-only" role="status">{home ? `Step ${number} of ${total}: ${title}${ready ? '. Done!' : ''}` : title}</p>
        </div>
      )}
      {children}
    </div></PointAtWords.Provider></GuideStep.Provider></EditorNavigation.Provider>
  );
}
