'use client';

// "Tag everyone shown" in Admin → Contacts: the server works out the same list again from the filter (never a list of
// addresses from here), and refuses more than BULK_MAX at once.
import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { BULK_MAX, TAG_NAME_MAX } from '@/lib/contact-tag-limits';
import ui from '../admin-ui.module.css';
import styles from './contacts.module.css';

export default function BulkTag({ filter, shown, allTags }: { filter: { status: string; group?: string; tag?: string; q: string }; shown: number; allTags: { id: number; name: string }[] }) {
  const id = useId();
  const router = useRouter();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const tooMany = shown > BULK_MAX;

  async function tagAll() {
    if (!name.trim() || tooMany) return;
    if (!window.confirm(`Tag all ${shown} ${shown === 1 ? 'person' : 'people'} matching this filter with “${name.trim()}”?`)) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch('/api/admin/contacts/tags/bulk', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, filter }) });
      const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; data?: { added: number; shown: number } };
      if (!res.ok || !json.success || !json.data) setMsg({ tone: 'error', text: json.error || 'Could not tag them.' });
      else {
        const { added, shown: n } = json.data;
        setMsg({ tone: 'ok', text: `Tagged ${added} ${added === 1 ? 'person' : 'people'}${added < n ? ` (the other ${n - added} already had it)` : ''}.` });
        setName('');
        router.refresh();
      }
    } catch {
      setMsg({ tone: 'error', text: 'You seem to be offline. Please try again.' });
    }
    setBusy(false);
  }

  return (
    <form
      className={styles.bulk}
      onSubmit={(e) => {
        e.preventDefault();
        void tagAll();
      }}
    >
      <label htmlFor={`${id}-name`} className={ui.label}>Tag all matching contacts</label>
      <div className={styles.tagAdd}>
        <input id={`${id}-name`} name="tag" className={ui.input} list={`${id}-tags`} value={name} maxLength={TAG_NAME_MAX} autoComplete="off" spellCheck={false} placeholder="A tag, new or existing…" disabled={tooMany} onChange={(e) => setName(e.target.value)} />
        <datalist id={`${id}-tags`}>
          {allTags.map((t) => (
            <option key={t.id} value={t.name} />
          ))}
        </datalist>
        <button type="submit" className={ui.secondary} disabled={busy || tooMany || !name.trim()}>{busy ? 'Tagging…' : `Tag all ${shown}`}</button>
      </div>
      <p className={ui.help}>{tooMany ? `That’s more than ${BULK_MAX}. Narrow the list with a filter or a search first.` : `Includes all pages of results, up to ${BULK_MAX} people.`}</p>
      {msg && <p className={styles.msg} data-tone={msg.tone} role={msg.tone === 'error' ? 'alert' : 'status'}>{msg.text}</p>}
    </form>
  );
}
