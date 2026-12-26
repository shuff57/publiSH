'use client';

// A person's tags in Admin → Contacts (lib/contact-tags.ts): the owner's own labels, only seen here. Typing a new name
// makes the tag; × takes it off this person only.
import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { X } from '@phosphor-icons/react';
import { TAG_NAME_MAX } from '@/lib/contact-tag-limits';
import ui from '../../admin-ui.module.css';
import styles from '../contacts.module.css';

async function call(url: string, method: string, body: object): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string };
    return { ok: res.ok && !!json.success, error: json.error };
  } catch {
    return { ok: false, error: 'You seem to be offline. Please try again.' };
  }
}

export default function PersonTags({ email, tags, allTags }: { email: string; tags: { id: number; name: string }[]; allTags: { id: number; name: string }[] }) {
  const id = useId();
  const router = useRouter();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const unused = allTags.filter((t) => !tags.some((x) => x.id === t.id));

  async function add() {
    if (!name.trim()) return;
    setBusy(true);
    setMsg(null);
    const r = await call('/api/admin/contacts/tags/people', 'POST', { email, name });
    setBusy(false);
    if (!r.ok) return setMsg({ tone: 'error', text: r.error || 'Could not add the tag.' });
    setName('');
    setMsg({ tone: 'ok', text: 'Tag added.' });
    router.refresh();
  }

  async function remove(t: { id: number; name: string }) {
    setMsg(null);
    const r = await call('/api/admin/contacts/tags/people', 'DELETE', { email, tagId: t.id });
    if (!r.ok) return setMsg({ tone: 'error', text: r.error || 'Could not take the tag off.' });
    setMsg({ tone: 'ok', text: `“${t.name}” taken off.` });
    router.refresh();
  }

  return (
    <div className={ui.field}>
      <span className={ui.label} id={`${id}-label`}>Tags</span>
      {tags.length > 0 ? (
        <ul className={styles.tagList} aria-labelledby={`${id}-label`}>
          {tags.map((t) => (
            <li key={t.id} className={styles.tag}>
              {t.name}
              <button type="button" className={styles.tagRemove} aria-label={`Take the tag “${t.name}” off`} onClick={() => void remove(t)}>
                <X size={14} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className={ui.help}>No tags yet.</p>
      )}
      <form
        className={styles.tagAdd}
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <label htmlFor={`${id}-new`} className="sr-only">Add a tag</label>
        <input id={`${id}-new`} name="tag" className={ui.input} list={`${id}-tags`} value={name} maxLength={TAG_NAME_MAX} autoComplete="off" spellCheck={false} placeholder="Add a tag, e.g. Wholesale…" onChange={(e) => setName(e.target.value)} />
        <datalist id={`${id}-tags`}>
          {unused.map((t) => (
            <option key={t.id} value={t.name} />
          ))}
        </datalist>
        <button type="submit" className={ui.secondary} disabled={busy || !name.trim()}>{busy ? 'Adding…' : 'Add tag'}</button>
      </form>
      <p className={ui.help}>Only you see tags. An email from Admin → Email can go to the people on your list with a tag.</p>
      {msg && <p className={styles.msg} data-tone={msg.tone} role={msg.tone === 'error' ? 'alert' : 'status'}>{msg.text}</p>}
    </div>
  );
}
