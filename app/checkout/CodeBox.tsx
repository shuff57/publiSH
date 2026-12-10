'use client';

import { useEffect, useRef, useState } from 'react';
import type { AppliedDiscount } from '@/lib/checkout/discount';
import type { ApiResponse } from '@/lib/types';
import { rateLimitedMessage } from '@/lib/rate-limit-message';
import { storeCode, storedCode } from '@/components/DiscountLink';
import styles from './checkout.module.css';

type Line = { productId: number; qty: number };

/**
 * The discount code at checkout: typed, or kept from a share link. Checked by the server for this cart
 * (again whenever the cart changes, since the amount depends on it); the checkout checks it once more.
 */
export function useDiscount(lineItems: Line[]) {
  const [applied, setApplied] = useState<AppliedDiscount | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const key = JSON.stringify(lineItems);
  const current = useRef('');

  async function apply(raw: string, quiet = false) {
    const code = raw.trim().toUpperCase();
    if (!code) return;
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/checkout/code', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code, items: lineItems }) });
      if (res.status === 429) throw new Error(rateLimitedMessage(res.headers.get('Retry-After')));
      const json = (await res.json().catch(() => ({}))) as ApiResponse<AppliedDiscount>;
      if (!res.ok || !json.success || !json.data) throw new Error(json.error || 'That code could not be checked. Try again.');
      current.current = json.data.code;
      setApplied(json.data);
      storeCode(json.data.code);
    } catch (e) {
      setApplied(null);
      current.current = '';
      // A code from a share link that does not fit this cart says why, but never blocks paying.
      setError(e instanceof Error ? e.message : 'That code could not be checked.');
      if (quiet) storeCode(null);
    } finally {
      setBusy(false);
    }
  }

  function remove() {
    current.current = '';
    setApplied(null);
    setError('');
    storeCode(null);
  }

  // A code from a share link, and again after the cart changes.
  useEffect(() => {
    const code = current.current || storedCode();
    if (code && lineItems.length) void apply(code, !current.current);
    // key stands for lineItems.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return { applied, error, busy, apply, remove };
}

export function CodeBox({ d }: { d: ReturnType<typeof useDiscount> }) {
  const [text, setText] = useState('');
  if (d.applied) {
    return (
      <div className={styles.codeBox}>
        <p className={styles.codeOn} aria-live="polite">
          Code <strong translate="no">{d.applied.code}</strong>: {d.applied.label}
        </p>
        <button type="button" className={styles.codeRemove} onClick={d.remove}>Remove</button>
      </div>
    );
  }
  return (
    <form
      className={styles.codeBox}
      onSubmit={(e) => {
        e.preventDefault();
        void d.apply(text);
      }}
    >
      <label htmlFor="discount-code" className={styles.codeLabel}>Discount code</label>
      <div className={styles.codeRow}>
        <input id="discount-code" name="discount-code" className={styles.codeInput} value={text} maxLength={30} autoComplete="off" spellCheck={false} autoCapitalize="characters" onChange={(e) => setText(e.target.value)} aria-describedby={d.error ? 'discount-code-error' : undefined} aria-invalid={d.error ? true : undefined} />
        <button type="submit" className={styles.codeApply} disabled={d.busy || !text.trim()}>{d.busy ? 'Checking…' : 'Apply'}</button>
      </div>
      {d.error && <p id="discount-code-error" className={styles.codeError} role="alert">{d.error}</p>}
    </form>
  );
}
