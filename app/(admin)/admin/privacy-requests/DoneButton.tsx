'use client';

import { useState } from 'react';
import ui from '../admin-ui.module.css';
import { useRouter } from 'next/navigation';

export default function DoneButton({ id }: { id: number }) {
  const router = useRouter();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function done() {
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`/api/admin/privacy-requests/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ note }),
      });
      const json = (await res.json()) as { success: boolean; error?: string };
      if (!json.success) setError(json.error ?? 'Failed');
      else router.refresh();
    } catch {
      setError('Network error');
    }
    setBusy(false);
  }

  return (
    <div>
      <div className={ui.field} style={{ marginBottom: 12 }}>
        <label className={ui.label} htmlFor={`note-${id}`}>What you did (you can leave this empty)</label>
        <input id={`note-${id}`} className={ui.input} value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} />
      </div>
      <button type="button" className={ui.secondary} onClick={done} disabled={busy}>Mark done</button>
      {error && <span role="alert"> {error}</span>}
    </div>
  );
}
