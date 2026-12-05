'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

interface Props {
  orderId: number;
  total: number;
  refunded: number;
  hasPayment: boolean;
}

interface RefundResponse {
  success: boolean;
  error?: string;
  data?: {
    refundedAmount: number;
    fullyRefunded: boolean;
    restockedUnits: number;
    restockError?: string | null;
    email: { sent: boolean; error?: string } | null;
  };
}

export default function RefundForm({ orderId, total, refunded, hasPayment }: Props) {
  const router = useRouter();
  const remaining = Math.max(0, Math.round((total - refunded) * 100) / 100);
  const [amount, setAmount] = useState('');
  const [restock, setRestock] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  if (remaining <= 0) {
    return <p>This order is fully refunded. If its status is not &ldquo;refunded&rdquo; yet, set it in the Fulfilment section above.</p>;
  }
  if (!hasPayment) {
    return <p>No Stripe payment is recorded on this order. Refund it in the Stripe dashboard (see docs/RUNBOOK.md).</p>;
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const dollars = amount.trim() === '' ? undefined : Number(amount);
    // A mistyped amount must never fall back to "refund everything" (NaN becomes null in JSON).
    if (dollars !== undefined && (!Number.isFinite(dollars) || dollars <= 0)) {
      setMessage('');
      setError('Amount must be a positive number of dollars, for example 12.50. Leave it blank to refund everything not yet refunded.');
      return;
    }
    const label = dollars === undefined ? `$${remaining.toFixed(2)} (everything not yet refunded)` : `$${Number(dollars).toFixed(2)}`;
    if (!window.confirm(`Refund ${label} on order #${orderId} through Stripe? This cannot be undone.`)) return;
    setBusy(true);
    setMessage('');
    setError('');
    try {
      const res = await fetch(`/api/admin/orders/${orderId}/refund`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...(dollars === undefined ? {} : { amount: dollars }), restock, expectedRefunded: refunded }),
      });
      const json = (await res.json()) as RefundResponse;
      if (!json.success || !json.data) {
        setError(json.error ?? 'Failed');
      } else {
        const d = json.data;
        setMessage(
          `Refunded. Total refunded so far: $${d.refundedAmount.toFixed(2)}.` +
            (d.restockedUnits ? ` ${d.restockedUnits} unit(s) returned to stock.` : '') +
            (d.email ? (d.email.sent ? ' Customer emailed.' : ` Customer email NOT sent (${d.email.error ?? 'unknown'}).`) : '')
        );
        if (d.restockError) setError(d.restockError);
        setAmount('');
        router.refresh();
      }
    } catch {
      setError('Network error');
    }
    setBusy(false);
  }

  return (
    <form onSubmit={submit} className="form-card">
      <p>Not yet refunded: ${remaining.toFixed(2)}. Shipping or tax paid separately (by payment link) is not covered here.</p>
      <div className="form-row--tight">
        <label className="form-label" htmlFor="r-amount">Amount in dollars (blank = everything not yet refunded)</label>
        <input id="r-amount" className="form-input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
      </div>
      <label className="form-checkbox-row">
        <input type="checkbox" checked={restock} onChange={(e) => setRestock(e.target.checked)} />
        Put the items back in stock (full refund only; skip if the goods are not coming back)
      </label>
      <button type="submit" className="btn-danger btn-md" disabled={busy}>{busy ? 'Refunding…' : 'Refund through Stripe'}</button>
      {message && <p role="status">{message}</p>}
      {error && <p role="alert" className="form-error">{error}</p>}
    </form>
  );
}
