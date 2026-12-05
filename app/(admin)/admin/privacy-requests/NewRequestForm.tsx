'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { PRIVACY_REQUEST_TYPES } from '@/lib/privacy-requests';

export default function NewRequestForm() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [type, setType] = useState<string>('export');
  const [receivedAt, setReceivedAt] = useState('');
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/admin/privacy-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, type, details, ...(receivedAt ? { receivedAt } : {}) }),
      });
      const json = (await res.json()) as { success: boolean; error?: string };
      if (!json.success) setError(json.error ?? 'Failed');
      else {
        setEmail('');
        setDetails('');
        setReceivedAt('');
        router.refresh();
      }
    } catch {
      setError('Network error');
    }
    setBusy(false);
  }

  return (
    <form onSubmit={submit} className="form-card">
      <div className="form-row--tight">
        <label className="form-label" htmlFor="p-email">Requester email</label>
        <input id="p-email" type="email" required className="form-input" value={email} onChange={(e) => setEmail(e.target.value)} />
      </div>
      <div className="form-row--tight">
        <label className="form-label" htmlFor="p-type">Type</label>
        <select id="p-type" className="form-input" value={type} onChange={(e) => setType(e.target.value)}>
          {PRIVACY_REQUEST_TYPES.map((t) => (
            <option key={t} value={t}>{t}</option>
          ))}
        </select>
      </div>
      <div className="form-row--tight">
        <label className="form-label" htmlFor="p-date">Date the request arrived (blank = today)</label>
        <input id="p-date" type="date" className="form-input" value={receivedAt} onChange={(e) => setReceivedAt(e.target.value)} />
      </div>
      <div className="form-row--tight">
        <label className="form-label" htmlFor="p-details">Details</label>
        <textarea id="p-details" className="form-input" rows={3} maxLength={2000} value={details} onChange={(e) => setDetails(e.target.value)} />
      </div>
      <button type="submit" className="btn btn-md" disabled={busy}>{busy ? 'Saving…' : 'Log request'}</button>
      {error && <p role="alert" className="form-error">{error}</p>}
    </form>
  );
}
