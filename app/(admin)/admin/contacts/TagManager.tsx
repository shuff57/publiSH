'use client';

// Admin → Contacts → Tags: rename or delete a tag, or make a new one (lib/contact-tags.ts). Deleting takes it off
// everyone; a scheduled email for it goes back to a draft (never to the whole list).
import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { TAG_MAX, TAG_NAME_MAX, type Tag } from '@/lib/contact-tag-limits';
import ui from '../admin-ui.module.css';
import styles from './contacts.module.css';

async function call(url: string, method: string, body?: object): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) });
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string };
    return { ok: res.ok && !!json.success, error: json.error };
  } catch {
    return { ok: false, error: 'You seem to be offline. Please try again.' };
  }
}

export default function TagManager({ tags }: { tags: Tag[] }) {
  const id = useId();
  const router = useRouter();
  const [names, setNames] = useState<Record<number, string>>(() => Object.fromEntries(tags.map((t) => [t.id, t.name])));
  const [fresh, setFresh] = useState('');
  const [msg, setMsg] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  const done = (text: string) => {
    setMsg({ tone: 'ok', text });
    router.refresh();
  };

  async function create() {
    const r = await call('/api/admin/contacts/tags', 'POST', { name: fresh });
    if (!r.ok) return setMsg({ tone: 'error', text: r.error || 'Could not make the tag.' });
    setFresh('');
    done('Tag made.');
  }

  async function rename(t: Tag) {
    const r = await call(`/api/admin/contacts/tags/${t.id}`, 'PATCH', { name: names[t.id] ?? t.name });
    if (!r.ok) return setMsg({ tone: 'error', text: r.error || 'Could not rename the tag.' });
    done('Tag renamed.');
  }

  async function remove(t: Tag) {
    if (!window.confirm(`Delete the tag “${t.name}”? It comes off ${t.count} ${t.count === 1 ? 'person' : 'people'}. A scheduled email for it goes back to a draft; one already sending still goes out.`)) return;
    const r = await call(`/api/admin/contacts/tags/${t.id}`, 'DELETE');
    if (!r.ok) return setMsg({ tone: 'error', text: r.error || 'Could not delete the tag.' });
    done(`“${t.name}” deleted.`);
  }

  return (
    <div className={ui.field}>
      {tags.length > 0 ? (
        <ul className={styles.managerRows}>
          {tags.map((t) => (
            <li key={t.id} className={styles.managerRow}>
              <label htmlFor={`${id}-t${t.id}`} className="sr-only">Name of the tag “{t.name}”</label>
              <input id={`${id}-t${t.id}`} name={`tag-${t.id}`} className={ui.input} value={names[t.id] ?? t.name} maxLength={TAG_NAME_MAX} autoComplete="off" spellCheck={false} onChange={(e) => setNames((n) => ({ ...n, [t.id]: e.target.value }))} />
              <span className={ui.help}>{t.count} {t.count === 1 ? 'person' : 'people'}</span>
              <button type="button" className={ui.secondary} disabled={(names[t.id] ?? t.name).trim() === t.name} onClick={() => void rename(t)}>Rename</button>
              <button type="button" className={ui.danger} onClick={() => void remove(t)}>Delete</button>
            </li>
          ))}
        </ul>
      ) : (
        <p className={ui.help}>No tags yet. Add one on a person’s page, or tag everyone shown.</p>
      )}
      <form
        className={styles.tagAdd}
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <label htmlFor={`${id}-new`} className="sr-only">New tag</label>
        <input id={`${id}-new`} name="new-tag" className={ui.input} value={fresh} maxLength={TAG_NAME_MAX} autoComplete="off" spellCheck={false} placeholder="New tag, e.g. Wholesale…" onChange={(e) => setFresh(e.target.value)} />
        <button type="submit" className={ui.secondary} disabled={!fresh.trim() || tags.length >= TAG_MAX}>Make tag</button>
      </form>
      <p className={ui.help}>Up to {TAG_MAX} tags. Only you see them.</p>
      {msg && <p className={styles.msg} data-tone={msg.tone} role={msg.tone === 'error' ? 'alert' : 'status'}>{msg.text}</p>}
    </div>
  );
}
