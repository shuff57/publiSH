'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ORDER_STATUSES } from '@/lib/types';

// Cancelled and refunded come from the Refund button, never from this form, except that "refunded"
// is offered once the recorded refunds cover the whole total (a Stripe dashboard refund or a failed
// save after the button; the server enforces the same rule). An order already in one of them is
// final (see updateOrderFulfilment).
const SETTABLE: string[] = ORDER_STATUSES.filter((s) => s !== 'cancelled' && s !== 'refunded');

interface Props {
  orderId: number;
  status: string;
  carrier: string;
  tracking: string;
  /** Recorded refunds cover the whole total (e.g. a Stripe dashboard refund): "refunded" may be saved. */
  fullyRefunded?: boolean;
  /** 4U3D: which statuses make sense depends on how the order is delivered. */
  fulfillment?: 'ship' | 'pickup';
}

interface PatchResponse {
  success: boolean;
  error?: string;
  data?: { email: { sent: boolean; error?: string } | null };
}

export default function FulfilmentForm(props: Props) {
  const router = useRouter();
  const [status, setStatus] = useState(props.status);
  const [carrier, setCarrier] = useState(props.carrier);
  const [tracking, setTracking] = useState(props.tracking);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const final = props.status === 'cancelled' || props.status === 'refunded';

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage('');
    setError('');
    try {
      const res = await fetch(`/api/admin/orders/${props.orderId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, carrier, tracking }),
      });
      const json = (await res.json()) as PatchResponse;
      if (!json.success) {
        setError(json.error ?? 'Failed');
      } else {
        const email = json.data?.email;
        setMessage(
          email == null
            ? 'Saved. No email sent (status unchanged).'
            : email.sent
              ? 'Saved. Status email sent to the customer.'
              : `Saved, but the status email was NOT sent (${email.error ?? 'unknown'}). Email the customer yourself.`
        );
        router.refresh();
      }
    } catch {
      setError('Network error');
    }
    setBusy(false);
  }

  return (
    <form onSubmit={save} className="form-card">
      <div className="form-row--tight">
        <label className="form-label" htmlFor="o-status">Status</label>
        <select id="o-status" className="form-input" value={status} disabled={final} onChange={(e) => setStatus(e.target.value)}>
          {ORDER_STATUSES.filter((s) => s === props.status || SETTABLE.includes(s) || (s === 'refunded' && props.fullyRefunded === true))
            .filter((s) => s === props.status || (props.fulfillment === 'pickup' ? s !== 'shipped' && s !== 'out_for_delivery' : s !== 'ready_for_pickup'))
            .map((s) => (
            <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>
          ))}
        </select>
      </div>
      <div className="form-row--tight">
        <label className="form-label" htmlFor="o-carrier">Carrier (required to mark shipped)</label>
        <input id="o-carrier" className="form-input" value={carrier} maxLength={40} onChange={(e) => setCarrier(e.target.value)} placeholder="USPS, UPS, FedEx" />
      </div>
      <div className="form-row--tight">
        <label className="form-label" htmlFor="o-tracking">Tracking number (required to mark shipped)</label>
        <input id="o-tracking" className="form-input" value={tracking} maxLength={100} onChange={(e) => setTracking(e.target.value)} />
      </div>
      <button type="submit" className="btn btn-md" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
      {message && <p role="status">{message}</p>}
      {error && <p role="alert" className="form-error">{error}</p>}
    </form>
  );
}
