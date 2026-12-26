'use client';

// Checkout's gift card field (app/api/checkout/gift-card): a code typed in, checked by the server, shown by its last 4
// characters and balance. Checkout checks it again on Pay and holds what it pays (lib/gift-redeem.ts). The code is
// kept in this page only, never stored.
import { useState } from 'react';
import { menuPrice } from '@/lib/format';
import { rateLimitedMessage } from '@/lib/rate-limit-message';
import styles from './checkout.module.css';

export interface AppliedGift {
  code: string;
  last4: string;
  balanceCents: number;
}

export function useGiftCard() {
  const [applied, setApplied] = useState<AppliedGift | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function apply(raw: string) {
    const code = raw.trim();
    if (!code) return;
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/checkout/gift-card', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) });
      if (res.status === 429) throw new Error(rateLimitedMessage(res.headers.get('Retry-After')));
      const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; data?: { last4: string; balanceCents: number } };
      if (!res.ok || !json.success || !json.data) throw new Error(json.error || 'That gift card could not be checked. Try again.');
      setApplied({ code, ...json.data });
    } catch (e) {
      setApplied(null);
      setError(e instanceof Error ? e.message : 'That gift card could not be checked.');
    } finally {
      setBusy(false);
    }
  }

  function remove() {
    setApplied(null);
    setError('');
  }

  return { applied, error, busy, apply, remove, setApplied };
}

export function GiftBox({ g, paysCents }: { g: ReturnType<typeof useGiftCard>; paysCents: number }) {
  const [text, setText] = useState('');
  if (g.applied) {
    return (
      <div className={styles.codeBox}>
        <p className={styles.codeOn} aria-live="polite">
          Gift card <strong translate="no">••{g.applied.last4}</strong>: pays {menuPrice(paysCents / 100)} of its {menuPrice(g.applied.balanceCents / 100)}
        </p>
        <button type="button" className={styles.codeRemove} onClick={g.remove}>Remove</button>
      </div>
    );
  }
  return (
    <form
      className={styles.codeBox}
      onSubmit={(e) => {
        e.preventDefault();
        void g.apply(text);
      }}
    >
      <label htmlFor="co-gift" className={styles.codeLabel}>Gift card</label>
      <div className={styles.codeRow}>
        <input id="co-gift" name="gift-card" className={styles.codeInput} value={text} maxLength={40} autoComplete="off" spellCheck={false} autoCapitalize="characters" onChange={(e) => setText(e.target.value)} aria-describedby={g.error ? 'co-gift-error' : undefined} aria-invalid={g.error ? true : undefined} />
        <button type="submit" className={styles.codeApply} disabled={g.busy || !text.trim()}>{g.busy ? 'Checking…' : 'Apply'}</button>
      </div>
      {g.error && <p id="co-gift-error" className={styles.codeError} role="alert">{g.error}</p>}
    </form>
  );
}
