'use client';

import { useState } from 'react';
import { Browsers, LinkBreak } from '@phosphor-icons/react';
import { SHARED_NAME_MAX, type SharedInfo } from '@/lib/builder/shared';
import styles from './Editor.module.css';

const list = (names: string[]) => (names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

/**
 * At the top of a shared section's settings: where it shows, whether its changes are live, its own
 * Publish, and "Make it this page's own".
 */
export function SharedNote({ item, waiting, busy, onPublish, onUnlink }: { item: SharedInfo; waiting: boolean; busy: boolean; onPublish: () => void; onUnlink: () => void }) {
  const { live, draft } = item.usage;
  return (
    <div className={styles.sharedNote} role="note" aria-label="Shared section">
      <p className={styles.sharedHead}>
        <Browsers size={15} aria-hidden="true" /> Shared: <strong>{item.name}</strong>
      </p>
      <p>
        {live.length ? <>Shows on {list(live)}.</> : <>No published page shows it yet.</>}
        {draft.length > 0 && <> {list(draft)} will show it once published.</>} Its words, photos, layout and dates are the same everywhere; Hide is only for this
        page.
      </p>
      <p className={styles.sharedState} data-waiting={waiting || undefined}>
        {waiting ? 'Changes not published: visitors still see the last published words.' : 'Published: visitors see these words.'}
      </p>
      <div className={styles.sharedButtons}>
        <button type="button" className={styles.primary} disabled={!waiting || busy} onClick={onPublish}>
          {busy ? 'Publishing…' : live.length > 1 ? `Publish on ${live.length} pages` : 'Publish shared section'}
        </button>
        <button type="button" className={styles.secondary} onClick={onUnlink}>
          <LinkBreak size={14} aria-hidden="true" /> Make it this page’s own
        </button>
      </div>
    </div>
  );
}

/** "Share this section": a name, then it can go on any page from Add. */
export function ShareForm({ initialName, onShare, onCancel }: { initialName: string; onShare: (name: string) => Promise<string | null>; onCancel: () => void }) {
  const [name, setName] = useState(initialName.slice(0, SHARED_NAME_MAX));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <form
      className={styles.sharedNote}
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        const problem = await onShare(name);
        setBusy(false);
        if (problem) setError(problem);
      }}
    >
      <label htmlFor="share-name" className={styles.label}>Name for the shared section</label>
      <input id="share-name" className={styles.input} value={name} maxLength={SHARED_NAME_MAX} autoFocus onChange={(e) => setName(e.target.value)} aria-describedby="share-help" />
      <p id="share-help" className={styles.help}>
        Then add it to any page from Add → Shared sections. A change to it reaches every page that uses it when you publish the shared section.
      </p>
      {error && <p className={styles.schedError} role="alert">{error}</p>}
      <div className={styles.sharedButtons}>
        <button type="submit" className={styles.primary} disabled={busy || !name.trim()}>{busy ? 'Sharing…' : 'Share it'}</button>
        <button type="button" className={styles.ghost} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
