'use client';

import { useState } from 'react';
import ui from '../admin-ui.module.css';
import { useRouter } from 'next/navigation';
import { requestDataDeletion } from '@/lib/delete-data-action';

export default function DeleteDataButton({ id, email }: { id: number; email: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function run() {
    setBusy(true);
    setError('');
    const out = await requestDataDeletion(id, email);
    if (out.status === 'error') setError(out.message);
    else if (out.status === 'done') router.refresh();
    setBusy(false);
  }

  return (
    <div style={{ marginBottom: 8 }}>
      <p style={{ margin: '0 0 4px' }}>Reply to <strong>{email}</strong> first. The button erases this address from the log.</p>
      <button type="button" className={ui.secondary} onClick={run} disabled={busy}>Delete this person&rsquo;s data</button>
      {error && <span role="alert"> {error}</span>}
    </div>
  );
}
