'use client';

// "Make it yours" on Get started (lib/make-it-yours.ts): after the owner has built the first version, four short
// steps the client does in their own editor. One next step at a time; any step can be skipped, and leaving keeps
// the place. The setup answers and the launch checklist stay one tap away (GetStarted.tsx, shown instead of this).
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { CheckCircle } from '@phosphor-icons/react';
import { PUBLISH_HREF, type TourView } from '@/lib/make-it-yours';
import { useTour } from './useTour';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from './MakeItYours.module.css';

const STATUS = { done: 'Done', skipped: 'Later' } as const;

function MakeItYours({ initial, onSetup }: { initial: TourView; onSetup: () => void }) {
  const { tour, busy, error, act } = useTour(initial);
  const step = tour.current;

  async function open(href: string) {
    if (!tour.started && !(await act({ action: 'start' }))) return;
    window.location.assign(href);
  }
  async function again(id: (typeof tour.steps)[number]['id'], href: string) {
    if (await act({ action: 'again', step: id })) window.location.assign(href);
  }

  return (
    <section className={styles.panel} aria-labelledby="miy-title">
      <h1 id="miy-title" tabIndex={-1} className={styles.title}>Make it yours</h1>
      <p className={styles.lead}>
        {tour.finished ? 'You have been through every step. You can do any of them again.' : 'A few short steps. Stop any time: you can carry on later from the same place.'}
      </p>
      <ol className={styles.steps}>
        {tour.steps.map((s) => {
          const current = step?.id === s.id;
          return (
            <li key={s.id} className={styles.step} data-status={s.status} aria-current={current ? 'step' : undefined}>
              <span className={styles.num} aria-hidden="true">
                {s.status === 'done' ? <CheckCircle size={26} weight="fill" /> : s.number}
              </span>
              <div className={styles.body}>
                <div className={styles.row}>
                  <h2 className={styles.stepTitle} data-current-tour-step={current || undefined} tabIndex={current ? -1 : undefined}>{s.title}</h2>
                  {s.status !== 'todo' && <span className={styles.state}>{STATUS[s.status]}</span>}
                </div>
                {current && (
                  <button type="button" className={ui.primary} disabled={busy} onClick={() => open(s.href)}>
                    {tour.started ? 'Keep going' : 'Start'}
                  </button>
                )}
                {s.status !== 'todo' && (
                  <button type="button" className={styles.again} disabled={busy} onClick={() => again(s.id, s.href)}>{s.status === 'skipped' ? 'Do this now' : 'Do this again'}</button>
                )}
              </div>
            </li>
          );
        })}
        <li className={styles.step} data-status="todo" aria-current={tour.finished ? 'step' : undefined}>
          <span className={styles.num} aria-hidden="true">{tour.steps.length + 1}</span>
          <div className={styles.body}>
            <div className={styles.row}><h2 className={styles.stepTitle}>Publish your page</h2></div>
            {tour.finished && <Link href={PUBLISH_HREF} className={ui.primary}>Publish</Link>}
          </div>
        </li>
      </ol>
      {error && <p className={styles.error} role="alert">{error}</p>}
      <div className={styles.footer}>
        <button type="button" className={styles.setup} onClick={onSetup}>Your answers about your business</button>
      </div>
    </section>
  );
}

/**
 * Get started: "Make it yours" while it is offered, else the setup answers and checklist. A link to a
 * setup step (a #part address) or ?setup=1 opens the setup view straight away.
 */
export default function GetStartedSwitch({ tour, setup, children }: { tour: TourView | null; setup: boolean; children: React.ReactNode }) {
  const [showSetup, setShowSetup] = useState(setup || !tour);
  useEffect(() => {
    // The address's #part is only readable in the browser, on arrival or when a link changes it.
    const reveal = () => {
      const hash = window.location.hash.slice(1);
      if (hash && hash !== 'make-it-yours') {
        if (!setup && tour) window.location.replace(`/admin/get-started?setup=1#${encodeURIComponent(hash)}`);
        else setShowSetup(true);
      }
    };
    reveal();
    window.addEventListener('hashchange', reveal);
    return () => window.removeEventListener('hashchange', reveal);
  }, [setup, tour]);
  useEffect(() => {
    if (!setup) return;
    const timer = requestAnimationFrame(() => {
      const heading = document.querySelector<HTMLElement>('main h1');
      if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
    });
    return () => cancelAnimationFrame(timer);
  }, [setup]);
  if (showSetup || !tour) return <>
    {tour && <div className={styles.setupReturn}>
      <button type="button" className={styles.setup} onClick={() => window.location.assign('/admin/get-started')}>Back to Make it yours</button>
    </div>}
    {children}
  </>;
  return (
    <MakeItYours
      initial={tour}
      onSetup={() => window.location.assign('/admin/get-started?setup=1')}
    />
  );
}
