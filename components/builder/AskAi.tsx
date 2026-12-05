'use client';

// Ask AI in the page editor: say what should change, for one section or the whole page. The answer
// comes back as a draft (the editor puts it on the page, and Undo takes it back); nothing goes live
// until Publish. The API checks the answer like any draft (lib/ai/page-edit.ts).
import { useRef, useState } from 'react';
import { Sparkle, X } from '@phosphor-icons/react';
import type { PageDoc } from '@/lib/builder/types';
import styles from './Editor.module.css';

export interface AiSetup {
  /** POST { doc, instruction, sectionId?, kind? } → { success, data: { doc, summary, credits? } }. */
  endpoint: string;
  /** This month's credits, when the site counts them. */
  credits?: { left: number; limit: number } | null;
  /** A line about limits, e.g. the sandbox's 3 a day. */
  note?: string;
  /** Credits per request, by size. */
  cost?: { section: number; page: number };
}

interface Props {
  ai: AiSetup;
  doc: PageDoc;
  kind?: string;
  selected: { id: string; name: string } | null;
  onResult: (doc: PageDoc, summary: string) => void;
}

const IDEAS = ['Make the words warmer and shorter', 'Add a questions section about delivery', 'Put the photo on the left', 'Write this for a dog groomer instead'];

export default function AskAi({ ai, doc, kind, selected, onResult }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState('');
  const [scope, setScope] = useState<'section' | 'page'>('page');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [credits, setCredits] = useState(ai.credits ?? null);
  const cost = ai.cost;
  const useSection = scope === 'section' && !!selected;

  function open() {
    setError('');
    setScope(selected ? 'section' : 'page');
    ref.current?.showModal();
  }

  async function send(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await fetch(ai.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ doc, instruction: text, sectionId: useSection ? selected!.id : undefined, kind }),
      });
      const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; data?: { doc: PageDoc; summary: string; credits?: { left: number; limit: number } } };
      if (!res.ok || !json.success || !json.data) throw new Error(json.error || 'Ask AI failed. Try again.');
      if (json.data.credits) setCredits(json.data.credits);
      onResult(json.data.doc, json.data.summary);
      setText('');
      ref.current?.close();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ask AI failed. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" className={styles.aiBtn} onClick={open} aria-haspopup="dialog">
        <Sparkle size={16} aria-hidden="true" /> Ask AI
      </button>
      <dialog ref={ref} className={styles.dialog} aria-labelledby="ai-title">
        <form onSubmit={send}>
          <div className={styles.dialogHead}>
            <h2 id="ai-title" className={styles.panelTitle}>Ask AI</h2>
            <button type="button" className={styles.iconBtn} onClick={() => ref.current?.close()} aria-label="Close"><X size={16} /></button>
          </div>
          <p className={styles.help}>Say what you would like changed. The result goes into your draft: look it over, keep changing it, or Undo. Visitors see nothing until you publish.</p>
          <label htmlFor="ai-text" className={styles.label} style={{ display: 'block', marginTop: 16 }}>What should change?</label>
          <textarea id="ai-text" className={`${styles.input} ${styles.textarea}`} rows={4} maxLength={600} value={text} onChange={(e) => setText(e.target.value)} required minLength={3} placeholder="For example: make the opening hours easier to find" style={{ width: '100%', marginTop: 6 }} />
          <div className={styles.aiIdeas} aria-label="Ideas">
            {IDEAS.map((i) => (
              <button key={i} type="button" onClick={() => setText(i)}>{i}</button>
            ))}
          </div>
          <fieldset className={styles.aiScope}>
            <legend className={styles.label}>Change</legend>
            <label>
              <input type="radio" name="ai-scope" checked={useSection} disabled={!selected} onChange={() => setScope('section')} />
              {selected ? <>Only “{selected.name}”</> : 'One section (pick it on the page first)'}
              {cost && <span>{cost.section} credit</span>}
            </label>
            <label>
              <input type="radio" name="ai-scope" checked={!useSection} onChange={() => setScope('page')} />
              The whole page{cost && <span>{cost.page} credits</span>}
            </label>
          </fieldset>
          {credits && <p className={styles.help}>{credits.left} of {credits.limit} AI credits left this month.</p>}
          {ai.note && <p className={styles.help}>{ai.note}</p>}
          {error && <p className={styles.help} role="alert" style={{ color: 'var(--form-error-text)' }}>{error}</p>}
          <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
            <button type="submit" className={styles.primary} disabled={busy || text.trim().length < 3}>{busy ? 'Working on it…' : 'Ask'}</button>
            <button type="button" className={styles.ghost} onClick={() => ref.current?.close()}>Cancel</button>
          </div>
        </form>
      </dialog>
    </>
  );
}
