'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { SlidersHorizontal } from '@phosphor-icons/react';
import styles from './Viewer.module.css';
import Wordmark from './Wordmark';
import { TRY_FRAME, isTryFrameMessage, type TryFrameSet } from './try-frame';

/** The viewer's bar and frame (app/demo/[key]/view). */
export default function Viewer({ templateKey, label, sample, medium }: { templateKey: string; label: string; sample: string; medium?: string }) {
  const [size, setSize] = useState<'desktop' | 'phone'>('desktop');
  // The sample site's Try it panel lives in the frame; its button lives here, in the bar, so it never covers the
  // sample site (UX council, 2026-12-20). They talk by message (try-frame.ts): `open` is what the frame last said.
  const [open, setOpen] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  const tryButton = useRef<HTMLButtonElement>(null);
  // Heard from the frame yet? A press before then is kept and sent when it has loaded.
  const ready = useRef(false);
  const pending = useRef<boolean | null>(null);

  const send = (want: boolean) => {
    const win = frame.current?.contentWindow;
    if (!win || !ready.current) {
      pending.current = want;
      return;
    }
    // Opening: the keyboard goes into the frame, where the panel takes it.
    if (want) win.focus();
    win.postMessage({ type: TRY_FRAME, open: want } satisfies TryFrameSet, location.origin);
  };

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== location.origin || !frame.current || e.source !== frame.current.contentWindow || !isTryFrameMessage(e.data)) return;
      ready.current = true;
      setOpen(e.data.open);
      // Closed from inside (Escape or Close): the keyboard comes back to this button.
      if (e.data.focus) tryButton.current?.focus();
      const want = pending.current;
      pending.current = null;
      if (want !== null && want !== e.data.open) send(want);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  // Escape while the keyboard is still in this bar (the frame hears its own).
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') send(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <div className={styles.viewer}>
      <div className={styles.bar}>
        <Link href="/" className={styles.brand} aria-label="publiSH home">
          <Wordmark className={styles.mark} />
        </Link>
        <Link href={medium ? "/templates?art=1#template-gallery" : "/templates"} className="btn btn-outline">{medium ? 'Art studies' : 'All templates'}</Link>
        <div className={styles.name}>
          <h1>{label}</h1>
          <span>{medium ?? `Sample: ${sample}`}</span>
        </div>
        <div className={styles.size} role="group" aria-label="Preview size">
          <button type="button" aria-pressed={size === 'desktop'} onClick={() => setSize('desktop')}>Computer</button>
          <button type="button" aria-pressed={size === 'phone'} onClick={() => setSize('phone')}>Phone</button>
        </div>
        {/* Beside the size buttons: like them, it changes the sample on show, and it stays outlined when open. Its panel
            is in the frame's document, so there is no aria-controls to point at. */}
        <button ref={tryButton} type="button" className={styles.try} aria-expanded={open} onClick={() => send(!open)} data-try-fab="">
          <SlidersHorizontal size={16} aria-hidden="true" /> Try it
        </button>
        <Link href={`/demo/${templateKey}/edit${medium ? '?art=1' : ''}`} className="btn btn-outline">Try the editor</Link>
        {!medium && <Link href={`/start?template=${templateKey}`} className="btn">Start with this one</Link>}
      </div>
      <div className={styles.stage} data-size={size}>
        <iframe ref={frame} src={`/demo/${templateKey}?in=viewer${medium ? '&art=1' : ''}`} title={`${label} template, as a sample site`} />
      </div>
    </div>
  );
}
