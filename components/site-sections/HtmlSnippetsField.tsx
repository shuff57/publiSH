'use client';

import { useEffect, useState } from 'react';
import styles from './PageEditor.module.css';

/**
 * Style → HTML snippets, for the publiSH owner only (the server decides who sees it; the API is the real gate:
 * app/api/admin/html-snippets). Each snippet is saved on its own, straight to the site, and shows wherever an HTML
 * block names it. The markup is checked on save (lib/html-snippets.ts): anything outside the allowlist is refused
 * with a message, never quietly changed.
 */
interface Snippet {
  id: string;
  name: string;
  html: string;
}

const NEW = '';
const mono = { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: '0.8125rem' };

export default function HtmlSnippetsField() {
  const [list, setList] = useState<Snippet[] | null>(null);
  const [pick, setPick] = useState(NEW);
  const [form, setForm] = useState<Snippet>({ id: '', name: '', html: '' });
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    fetch('/api/admin/html-snippets')
      .then((r) => r.json() as Promise<{ data?: { snippets?: Snippet[] }; error?: string }>)
      .then((j) => {
        if (!live) return;
        if (j.data?.snippets) setList(j.data.snippets);
        else setError(j.error ?? 'Could not load the snippets.');
      })
      .catch(() => live && setError('Could not load the snippets.'));
    return () => {
      live = false;
    };
  }, []);

  function choose(id: string) {
    setPick(id);
    setError('');
    setNote('');
    const s = list?.find((x) => x.id === id);
    setForm(s ? { id: s.id, name: s.name, html: s.html } : { id: '', name: '', html: '' });
  }

  async function save() {
    setBusy(true);
    setError('');
    setNote('');
    try {
      const res = await fetch('/api/admin/html-snippets', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(form) });
      const j = (await res.json()) as { data?: { snippet?: Snippet }; error?: string };
      const saved = j.data?.snippet;
      if (!res.ok || !saved) setError(j.error ?? 'Could not save the snippet.');
      else {
        setList((l) => [...(l ?? []).filter((x) => x.id !== saved.id), saved].sort((a, b) => a.id.localeCompare(b.id)));
        setPick(saved.id);
        setForm(saved);
        setNote(`Saved. Every HTML block named “${saved.id}” shows it now; reload the preview to see it.`);
      }
    } catch {
      setError('Could not save the snippet.');
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!pick || !window.confirm(`Remove the snippet “${pick}”? Blocks that name it show nothing.`)) return;
    setBusy(true);
    setError('');
    setNote('');
    try {
      const res = await fetch(`/api/admin/html-snippets?id=${encodeURIComponent(pick)}`, { method: 'DELETE' });
      const j = (await res.json()) as { error?: string };
      if (!res.ok) setError(j.error ?? 'Could not remove the snippet.');
      else {
        setList((l) => (l ?? []).filter((x) => x.id !== pick));
        choose(NEW);
        setNote('Removed.');
      }
    } catch {
      setError('Could not remove the snippet.');
    } finally {
      setBusy(false);
    }
  }

  const editing = pick !== NEW;
  return (
    <div className={styles.field}>
      <label htmlFor="html-snippet-pick" className={styles.label}>
        HTML snippets <span className={styles.optional}>publiSH only</span>
      </label>
      <select id="html-snippet-pick" className={styles.input} value={pick} disabled={list === null} onChange={(e) => choose(e.target.value)}>
        <option value={NEW}>New snippet…</option>
        {(list ?? []).map((s) => (
          <option key={s.id} value={s.id}>
            {s.name ? `${s.name} (${s.id})` : s.id}
          </option>
        ))}
      </select>
      <label htmlFor="html-snippet-id" className={styles.label}>Short name</label>
      <input id="html-snippet-id" className={styles.input} value={form.id} readOnly={editing} maxLength={40} placeholder="app-mockup" onChange={(e) => setForm({ ...form, id: e.target.value })} style={mono} />
      <label htmlFor="html-snippet-name" className={styles.label}>Name</label>
      <input id="html-snippet-name" className={styles.input} value={form.name} maxLength={80} onChange={(e) => setForm({ ...form, name: e.target.value })} />
      <label htmlFor="html-snippet-html" className={styles.label}>HTML</label>
      <textarea id="html-snippet-html" className={styles.input} rows={10} spellCheck={false} value={form.html} maxLength={20000} onChange={(e) => setForm({ ...form, html: e.target.value })} style={mono} aria-describedby="html-snippet-help" />
      <p id="html-snippet-help" className={styles.help}>
        Text tags, links and pictures, styled with <code>class</code> and the custom CSS. No style, scripts, forms or frames. Links go to this site, https or
        mailto; pictures must be uploaded to this site. Place it with an HTML block section.
      </p>
      {error && <p className={styles.error} role="alert">{error}</p>}
      {note && <p className={styles.help} role="status">{note}</p>}
      <div style={{ display: 'flex', gap: '0.5rem' }}>
        <button type="button" className={styles.secondary} disabled={busy || list === null || !form.id} onClick={save}>
          {busy ? 'Saving…' : 'Save snippet'}
        </button>
        {editing && (
          <button type="button" className={styles.secondary} disabled={busy} onClick={remove}>
            Remove
          </button>
        )}
      </div>
    </div>
  );
}
