'use client';

import ui from '../../admin-ui.module.css';
import { useState } from 'react';
import { useRouter } from 'next/navigation';

interface Props {
  orderId: number;
  total: number;
  refunded: number;
  hasPayment: boolean;
  /** Paid partly or wholly by a gift card (lib/gift-redeem.ts): a refund goes back the way it was paid. */
  via?: 'stripe' | 'card' | 'both';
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

export default function RefundForm({ orderId, total, refunded, hasPayment, via = 'stripe' }: Props) {
  const where = via === 'card' ? 'to the gift card' : via === 'both' ? 'through Stripe and to the gift card, the way it was paid' : 'through Stripe';
  const router = useRouter();
  const remaining = Math.max(0, Math.round((total - refunded) * 100) / 100);
  const [partial, setPartial] = useState(false);
  const [amount, setAmount] = useState('');
  const [restock, setRestock] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  if (remaining <= 0) {
    return <p>This order is fully refunded. If its status is not &ldquo;refunded&rdquo; yet, set it under Update.</p>;
  }
  if (!hasPayment) {
    return <p>No Stripe payment is recorded on this order. Refund it in the Stripe dashboard.</p>;
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const dollars = partial ? Number(amount) : undefined;
    // A mistyped amount must never fall back to "refund everything" (NaN becomes null in JSON).
    if (dollars !== undefined && (!Number.isFinite(dollars) || dollars <= 0 || dollars > remaining)) {
      setMessage('');
      setError(`Enter an amount from $0.01 to $${remaining.toFixed(2)}.`);
      return;
    }
    const label = dollars === undefined ? `$${remaining.toFixed(2)} (everything not yet refunded)` : `$${Number(dollars).toFixed(2)}`;
    if (!window.confirm(`Refund ${label} on order #${orderId} ${where}? This cannot be undone.`)) return;
    setBusy(true);
    setMessage('');
    setError('');
    try {
      const res = await fetch(`/api/admin/orders/${orderId}/refund`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...(dollars === undefined ? {} : { amount: dollars }), restock: !partial && restock, expectedRefunded: refunded }),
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
        setRestock(false);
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
      <label className="form-checkbox-row">
        <input type="radio" name="refund" checked={!partial} onChange={() => setPartial(false)} />
        All remaining (${remaining.toFixed(2)})
      </label>
      <label className="form-checkbox-row">
        <input type="radio" name="refund" checked={partial} onChange={() => setPartial(true)} />
        Other amount
      </label>
      {partial ? (
        <div className="form-row--tight">
          <label className={ui.label} htmlFor="r-amount">
            Amount in dollars
          </label>
          <input
            id="r-amount"
            className={ui.input}
            type="number"
            required
            inputMode="decimal"
            min="0.01"
            step="0.01"
            max={remaining}
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </div>
      ) : (
        <label className="form-checkbox-row">
          <input type="checkbox" checked={restock} onChange={(e) => setRestock(e.target.checked)} />
          Put the returned items back in stock
        </label>
      )}
      <button type="submit" className={ui.danger} disabled={busy}>
        {busy ? 'Refunding…' : via === 'card' ? 'Refund to the gift card' : via === 'both' ? 'Refund (Stripe and gift card)' : 'Refund through Stripe'}
      </button>
      {message && <p role="status">{message}</p>}
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
    </form>
  );
}
