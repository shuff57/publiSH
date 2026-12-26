'use client';

import { useId, useState } from 'react';
import { menuPrice } from '@/lib/format';
import styles from '@/app/checkout/checkout.module.css';

export default function BalanceForm() {
  const id = useId();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ tone: 'ok' | 'error'; text: string; front?: string } | null>(null);

  async function check(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !code.trim()) return;
    setBusy(true);
    setResult(null);
    const res = await fetch('/api/gift-cards/balance', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) }).catch(() => null);
    const json = (await res?.json().catch(() => ({}))) as { success?: boolean; error?: string; data?: { balanceCents: number; expiresAt?: string; expired?: boolean; front?: string } } | undefined;
    setBusy(false);
    if (res?.status === 429) setResult({ tone: 'error', text: 'Too many tries. Please wait a while and try again.' });
    else if (json?.success && json.data)
      setResult(
        json.data.expired
          ? { tone: 'error', text: 'This promotional gift card has expired.', front: json.data.front }
          : { tone: 'ok', text: `Balance: ${menuPrice(json.data.balanceCents / 100)}`, front: json.data.front }
      );
    else setResult({ tone: 'error', text: json?.error || 'That didn’t work. Please try again.' });
  }

  return (
    <form onSubmit={check} className={styles.form} noValidate>
      <div className={styles.field}>
        <label className={styles.label} htmlFor={`${id}-code`}>Gift card code</label>
        <input id={`${id}-code`} className={styles.codeInput} value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" spellCheck={false} placeholder="XXXXX-XXXXX-XXXXX-XXXXX" />
      </div>
      <button type="submit" className={`btn ${styles.pay}`} disabled={busy}>{busy ? 'Checking…' : 'Check balance'}</button>
      {result && (
        <div role="status">
          <p className={result.tone === 'error' ? styles.error : styles.codeOn}>{result.text}</p>
          {/* A promotional card's expiry, as on the card: in capitals, at least 10pt (California Civil Code 1749.5(e)(1)). */}
          {result.front && <p style={{ margin: '6px 0 0', fontSize: 14, fontWeight: 700, letterSpacing: '0.04em' }}>{result.front}</p>}
        </div>
      )}
    </form>
  );
}
