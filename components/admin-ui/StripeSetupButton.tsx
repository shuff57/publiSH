'use client';

import { useState } from 'react';
import ui from '@/app/(admin)/admin/admin-ui.module.css';

export default function StripeSetupButton({ label }: { label: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function openStripe() {
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/admin/stripe-connect', { method: 'POST', headers: { Accept: 'application/json' } });
      const result = await response.json().catch(() => null) as { url?: string; error?: string } | null;
      if (!response.ok || typeof result?.url !== 'string') throw new Error(result?.error || 'Stripe could not open. Try again.');
      window.location.assign(result.url);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Stripe could not open. Try again.');
      setBusy(false);
    }
  }

  return (
    <div>
      <button type="button" onClick={openStripe} disabled={busy} className={ui.primary}>
        {busy ? 'Opening Stripe…' : label}
      </button>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
