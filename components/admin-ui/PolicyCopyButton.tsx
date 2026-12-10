'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import ui from '@/app/(admin)/admin/admin-ui.module.css';

/** "Make my own copy" of one policy page, after the warning about what it means. */
export default function PolicyCopyButton({ page, title, stay = false }: { page: string; title: string; stay?: boolean }) {
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function copy() {
    setBusy(true);
    setError('');
    const res = await fetch(`/api/admin/policies/${page}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'copy' }) });
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string };
    setBusy(false);
    if (!res.ok || !json.success) return setError(json.error || 'That did not work. Try again.');
    if (stay) router.refresh();
    else router.push(`/admin/policies/${page}`);
  }

  return asking ? (
    <div role="group" aria-label={`Make your own copy of ${title}`}>
      <p className={ui.help} role="alert">
        Once you edit, this is your policy. We stop updating it for you, and you are responsible for it. You can go back to the ready-made one any time.
      </p>
      <p>
        <button type="button" className={ui.primary} onClick={copy} disabled={busy}>{busy ? 'Making your copy…' : 'Make my own copy'}</button>{' '}
        <button type="button" className={ui.ghost} onClick={() => setAsking(false)}>Cancel</button>
      </p>
      {error && <p className="form-error" role="alert">{error}</p>}
    </div>
  ) : (
    <button type="button" className={ui.secondary} onClick={() => setAsking(true)}>
      Make my own copy<span style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap' }}> of {title}</span>
    </button>
  );
}
