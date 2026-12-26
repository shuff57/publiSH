'use client';

import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import Choices from './Choices';
import { Plus } from '@phosphor-icons/react';
import { slugFromTitle } from '@/lib/page-slugs';
import { STARTERS, type StarterKey } from '@/components/site-sections/defaults';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from './NewPageForm.module.css';

/** New page: a name, an address and a starting layout; it opens in the editor as a draft.
 *  `go`: how to open it (the page editor saves its own draft first). */
export default function NewPageForm({ go }: { go?: (href: string) => void } = {}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const uid = useId();
  const [starter, setStarter] = useState<StarterKey>('blank');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const shown = slugTouched ? slug : slugFromTitle(title);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    const res = await fetch('/api/admin/pages', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title, slug: shown, starter }) }).catch(() => null);
    if (!res) {
      setBusy(false);
      setError('Could not connect. Check your pages before trying again.');
      return;
    }
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; data?: { key: string } };
    if (!res.ok || !json.success || !json.data) {
      setBusy(false);
      setError(json.error || 'Could not make the page');
      return;
    }
    const href = `/admin/pages/${json.data.key}`;
    if (go) go(href);
    else router.push(href);
  }

  if (!open) {
    return (
      <div>
        <button type="button" className={ui.primary} onClick={() => setOpen(true)}>
          <Plus size={14} aria-hidden="true" /> New page
        </button>
      </div>
    );
  }

  return (
    <form className={ui.section} onSubmit={create} noValidate aria-labelledby="np-title">
      <h2 id="np-title" className={ui.sectionTitle}>New page</h2>
      <div className={ui.field}>
        <label htmlFor="np-name" className={ui.label}>Name</label>
        <input id="np-name" className={ui.input} value={title} maxLength={60} placeholder="Gift guide" autoFocus onChange={(e) => setTitle(e.target.value)} />
      </div>
      <div className={ui.field}>
        <label htmlFor="np-slug" className={ui.label}>Address</label>
        <input
          id="np-slug"
          className={ui.input}
          value={shown ? `/${shown}` : ''}
          placeholder="/gift-guide"
          maxLength={61}
          autoCapitalize="none"
          spellCheck={false}
          onChange={(e) => {
            setSlugTouched(true);
            setSlug(e.target.value.replace(/^\/+/, '').toLowerCase());
          }}
        />
        <p className={ui.help}>Made from the name; you can change it. Visitors see the page only after you publish it.</p>
      </div>
      <fieldset className={styles.starters}>
        <legend className={ui.label}>Start from</legend>
        <Choices className={styles.grid} noun="layouts">
          {STARTERS.map((st) => (
            <label key={st.key} className={styles.starter}>
              {/* Named by its title only; the line under it is its description (so "Address" names one box). */}
              <input type="radio" name="np-starter" value={st.key} checked={starter === st.key} onChange={() => setStarter(st.key)} aria-labelledby={`${uid}-${st.key}`} aria-describedby={`${uid}-${st.key}-d`} />
              <span className={styles.sketch} data-starter={st.key} aria-hidden="true">
                <i /><i /><i />
              </span>
              <strong id={`${uid}-${st.key}`}>{st.label}</strong>
              <span id={`${uid}-${st.key}-d`} className={styles.desc}>{st.description}</span>
            </label>
          ))}
        </Choices>
        <p className={ui.help}>Starting with {STARTERS.find(s => s.key === starter)?.label}. You can change it later.</p>
      </fieldset>
      {error && <p className={ui.help} role="alert" style={{ color: 'var(--form-error-text)' }}>{error}</p>}
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <button type="submit" className={ui.primary} disabled={busy || !title.trim()}>Make the page</button>
        <button type="button" className={ui.ghost} onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </form>
  );
}
