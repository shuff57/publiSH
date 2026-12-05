'use client';

import { useState } from 'react';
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
      <label className="form-label" htmlFor={`note-${id}`}>What was done (optional)</label>
      <input id={`note-${id}`} className="form-input" value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} />{' '}
      <button type="button" className="btn btn-outline" onClick={done} disabled={busy}>Mark done</button>
      {error && <span role="alert"> {error}</span>}
    </div>
  );
}
