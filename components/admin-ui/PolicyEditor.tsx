'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import PolicyBlocks from '@/components/policies/PolicyBlocks';
import { fillBlocks, TOKEN_LABELS, type Block, type TokenName, type TokenValues } from '@/lib/policy-blocks';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from './PolicyEditor.module.css';

const KIND_LABEL = { h2: 'Heading', p: 'Paragraph', ul: 'Bullet list' } as const;

export interface VersionView {
  id: number;
  note: string;
  /** Already written out ("Dec 10, 2026, 3:04 PM"). */
  when: string;
}

/** What the editor shows for a bullet list: one bullet a line. */
const toText = (b: Block) => (b.t === 'ul' ? b.items.join('\n') : b.text);

function withText(b: Block, text: string): Block {
  if (b.t === 'ul') return { t: 'ul', items: text.split('\n') };
  if (b.t === 'h2') return { ...b, text: text.replace(/\n/g, ' ') };
  return { t: 'p', text };
}

/**
 * The block editor for the owner's own copy of one policy page (Admin → Policies → a page): headings,
 * paragraphs and bullets, the site's details as {{tokens}} from a menu, a preview as visitors see it, saved
 * versions, and "Back to ready-made". Text uses **bold**, *italic* and [links](/page); it is never HTML.
 */
export default function PolicyEditor({
  page,
  title,
  initial,
  values,
  versions,
  readyUrl,
  locked,
}: {
  page: string;
  title: string;
  initial: Block[];
  values: TokenValues;
  versions: VersionView[];
  /** Where an admin can read the ready-made wording for comparison. */
  readyUrl: string;
  /** Left Hand Dev locked the wording: nothing here can be changed. */
  locked: boolean;
}) {
  const router = useRouter();
  const [blocks, setBlocks] = useState<Block[]>(initial);
  const [saved, setSaved] = useState(JSON.stringify(initial));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean }>({ text: '', error: false });
  const [preview, setPreview] = useState(false);
  const [confirmBack, setConfirmBack] = useState(false);
  const fields = useRef<(HTMLInputElement | HTMLTextAreaElement | null)[]>([]);
  const lastFocus = useRef<number>(-1);
  const dirty = JSON.stringify(blocks) !== saved;

  // Leaving with unsaved changes asks first (a typed-in policy is easy to lose).
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const say = (text: string, error = false) => setMessage({ text, error });

  async function call(method: 'PUT' | 'POST' | 'DELETE', body?: unknown): Promise<boolean> {
    setBusy(true);
    say(method === 'PUT' ? 'Saving…' : 'Working…');
    const res = await fetch(`/api/admin/policies/${page}`, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string };
    setBusy(false);
    if (!res.ok || !json.success) {
      say(json.error || 'That did not work. Try again.', true);
      return false;
    }
    return true;
  }

  async function save() {
    if (await call('PUT', { blocks })) {
      setSaved(JSON.stringify(blocks));
      say('Saved. Your page now shows this wording.');
      router.refresh();
    }
  }

  async function back() {
    if (await call('DELETE')) {
      setSaved(JSON.stringify(blocks));
      router.push('/admin/policies');
      router.refresh();
    }
  }

  async function restore(id: number) {
    if (dirty && !window.confirm('Restoring replaces the changes you have not saved. Go on?')) return;
    if (await call('POST', { action: 'restore', id })) {
      router.refresh();
      say('Restored. Reload the page to see the restored text.');
      window.location.reload();
    }
  }

  const change = (i: number, text: string) => setBlocks((bs) => bs.map((b, j) => (j === i ? withText(b, text) : b)));
  const move = (i: number, d: -1 | 1) =>
    setBlocks((bs) => {
      const j = i + d;
      if (j < 0 || j >= bs.length) return bs;
      const next = bs.slice();
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  const remove = (i: number) => setBlocks((bs) => bs.filter((_, j) => j !== i));
  const add = (t: Block['t']) => {
    setBlocks((bs) => [...bs, t === 'ul' ? { t, items: [''] } : { t, text: '' }]);
    // The new block takes the focus once it is on the page.
    setTimeout(() => fields.current[fields.current.length - 1]?.focus(), 0);
  };

  function insertDetail(name: TokenName) {
    const i = lastFocus.current >= 0 && lastFocus.current < blocks.length ? lastFocus.current : -1;
    if (i < 0) return say('Click into a heading, paragraph or bullet first, then choose the detail to put there.', true);
    const el = fields.current[i];
    const text = toText(blocks[i]);
    const at = el ? el.selectionStart ?? text.length : text.length;
    const end = el ? el.selectionEnd ?? at : at;
    const token = `{{${name}}}`;
    change(i, text.slice(0, at) + token + text.slice(end));
    setTimeout(() => {
      el?.focus();
      el?.setSelectionRange(at + token.length, at + token.length);
    }, 0);
  }

  const readOnly = locked;
  return (
    <div>
      <p className={styles.status} role="status" aria-live="polite" data-error={message.error || undefined}>{message.text}</p>

      <div className={styles.bar}>
        <div className={ui.field}>
          <label htmlFor="pe-detail" className={ui.label}>Put one of your details in</label>
          <select
            id="pe-detail"
            className={ui.select}
            value=""
            disabled={readOnly}
            onChange={(e) => e.target.value && insertDetail(e.target.value as TokenName)}
          >
            <option value="">Choose a detail…</option>
            {(Object.keys(TOKEN_LABELS) as TokenName[]).map((n) => (
              <option key={n} value={n}>{TOKEN_LABELS[n]} ({values[n] || 'not set'})</option>
            ))}
          </select>
        </div>
        <p className={ui.help}>
          Details are filled in when the page shows, so a changed email or number follows by itself. Marks: <code>**bold**</code>, <code>*italic*</code>, <code>[link text](/page)</code>.
        </p>
      </div>

      <div className={styles.modes} role="group" aria-label="View">
        <button type="button" className={preview ? ui.ghost : ui.secondary} aria-pressed={!preview} onClick={() => setPreview(false)}>Edit</button>
        <button type="button" className={preview ? ui.secondary : ui.ghost} aria-pressed={preview} onClick={() => setPreview(true)}>Preview</button>
        <a className={ui.ghost} href={readyUrl} target="_blank" rel="noopener noreferrer">Read the ready-made version<span className={styles.sr}> (opens in a new tab)</span></a>
      </div>

      {preview ? (
        <article className={styles.preview} aria-label={`${title}, as visitors see it`}>
          <PolicyBlocks blocks={fillBlocks(blocks.filter((b) => (b.t === 'ul' ? b.items.some((i) => i.trim()) : b.text.trim())), values)} />
        </article>
      ) : (
        <ol className={styles.blocks}>
          {blocks.map((b, i) => {
            const id = `pe-${i}`;
            return (
              <li key={i} className={styles.block}>
                <div className={styles.blockHead}>
                  <label htmlFor={id} className={ui.label}>{KIND_LABEL[b.t]} {i + 1}</label>
                  {!readOnly && (
                    <div className={styles.tools}>
                      <button type="button" className={ui.iconBtn} onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move block ${i + 1} up`}>↑</button>
                      <button type="button" className={ui.iconBtn} onClick={() => move(i, 1)} disabled={i === blocks.length - 1} aria-label={`Move block ${i + 1} down`}>↓</button>
                      <button type="button" className={ui.ghost} onClick={() => remove(i)} aria-label={`Delete block ${i + 1}`}>Delete</button>
                    </div>
                  )}
                </div>
                {b.t === 'h2' ? (
                  <input
                    id={id}
                    ref={(el) => { fields.current[i] = el; }}
                    className={ui.input}
                    value={b.text}
                    maxLength={200}
                    readOnly={readOnly}
                    autoComplete="off"
                    onFocus={() => { lastFocus.current = i; }}
                    onChange={(e) => change(i, e.target.value)}
                  />
                ) : (
                  <textarea
                    id={id}
                    ref={(el) => { fields.current[i] = el; }}
                    className={`${ui.textarea} ${styles.text}`}
                    value={toText(b)}
                    rows={b.t === 'ul' ? Math.min(12, b.items.length + 1) : Math.min(14, Math.max(3, Math.ceil(b.text.length / 70)))}
                    readOnly={readOnly}
                    autoComplete="off"
                    onFocus={() => { lastFocus.current = i; }}
                    onChange={(e) => change(i, e.target.value)}
                  />
                )}
                {b.t === 'ul' && <p className={ui.help}>One bullet on each line.</p>}
              </li>
            );
          })}
        </ol>
      )}

      {!readOnly && !preview && (
        <div className={styles.add} role="group" aria-label="Add a block at the end">
          <button type="button" className={ui.secondary} onClick={() => add('h2')}>Add a heading</button>
          <button type="button" className={ui.secondary} onClick={() => add('p')}>Add a paragraph</button>
          <button type="button" className={ui.secondary} onClick={() => add('ul')}>Add bullets</button>
        </div>
      )}

      {!readOnly && (
        <div className={styles.save}>
          <button type="button" className={ui.primary} onClick={save} disabled={busy || !dirty}>{busy ? 'Saving…' : 'Save'}</button>
          {dirty && <span className={ui.help}>You have changes that are not saved.</span>}
        </div>
      )}

      <section className={ui.section} aria-labelledby="pe-versions">
        <h2 id="pe-versions" className={ui.sectionTitle}>Saved versions</h2>
        {versions.length === 0 ? (
          <p className={ui.help}>None yet.</p>
        ) : (
          <ul className={styles.versions}>
            {versions.map((v) => (
              <li key={v.id}>
                <span>{v.when} · {v.note}</span>
                {!readOnly && <button type="button" className={ui.ghost} disabled={busy} onClick={() => restore(v.id)}>Restore<span className={styles.sr}> the version from {v.when}</span></button>}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className={ui.section} aria-labelledby="pe-back">
        <h2 id="pe-back" className={ui.sectionTitle}>Go back to the ready-made policy</h2>
        <p className={ui.help}>Your page goes back to the ready-made wording, which Left Hand Dev keeps up to date. Your own text stays in the saved versions.</p>
        {confirmBack ? (
          <div className={styles.save}>
            <button type="button" className={ui.danger} onClick={back} disabled={busy}>Yes, go back to the ready-made policy</button>
            <button type="button" className={ui.ghost} onClick={() => setConfirmBack(false)}>Keep my copy</button>
          </div>
        ) : (
          <div className={styles.save}>
            <button type="button" className={ui.secondary} onClick={() => setConfirmBack(true)}>Back to ready-made…</button>
          </div>
        )}
      </section>
    </div>
  );
}
