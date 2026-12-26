'use client';

import { Picker } from '@/components/admin-ui/Tasks';

import { useState } from 'react';
import ui from '../admin-ui.module.css';
import { useRouter } from 'next/navigation';
import { PRIVACY_REQUEST_SAID, PRIVACY_REQUEST_TYPES } from '@/lib/privacy-requests';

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
    <form onSubmit={submit} className={ui.form}>
      <div className={ui.field}>
        <label className={ui.label} htmlFor="p-email">Their email</label>
        <input id="p-email" type="email" required className={ui.input} value={email} onChange={(e) => setEmail(e.target.value)} />
      </div>
      <div className={ui.field}>
        <Picker label="What they ask for" value={type} onChange={setType}
          options={PRIVACY_REQUEST_TYPES.map(t => ({ value: t, label: PRIVACY_REQUEST_SAID[t] }))} />
      </div>
      <div className={ui.field}>
        <label className={ui.label} htmlFor="p-date">The day they asked (leave empty for today)</label>
        <input id="p-date" type="date" className={ui.input} value={receivedAt} onChange={(e) => setReceivedAt(e.target.value)} />
      </div>
      <div className={ui.field}>
        <label className={ui.label} htmlFor="p-details">Anything to remember (you can leave this empty)</label>
        <textarea id="p-details" className={ui.input} rows={3} maxLength={2000} value={details} onChange={(e) => setDetails(e.target.value)} />
      </div>
      <button type="submit" className={ui.primary} disabled={busy}>{busy ? 'Saving…' : 'Save this request'}</button>
      {error && <p role="alert" className="form-error">{error}</p>}
    </form>
  );
}
