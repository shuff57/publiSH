'use client';

import { orderLabel } from '@/lib/admin-order-label';
import ui from '../../admin-ui.module.css';
import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ORDER_STATUSES } from '@/lib/types';

// Cancelled and refunded come from the Refund button, never from this form, except that "refunded"
// is offered once the recorded refunds cover the whole total (a Stripe dashboard refund or a failed
// save after the button; the server enforces the same rule). An order already in one of them is
// final (see updateOrderFulfilment).
const SETTABLE: string[] = ORDER_STATUSES.filter((s) => s !== 'cancelled' && s !== 'refunded');

interface Props {
  instructions?: string;
  offlinePickup?: boolean;
  recipient?: { name: string | null; email: string } | null;
  orderId: number;
  status: string;
  carrier: string;
  tracking: string;
  /** Recorded refunds cover the whole total (e.g. a Stripe dashboard refund): "refunded" may be saved. */
  fullyRefunded?: boolean;
  /** 4U3D: which statuses make sense depends on how the order is delivered (isPickupOrder), and a pickup order's
   *  "delivered" reads Picked up. */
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
  const defaultInstructions = props.instructions ?? '';
  const [instructions, setInstructions] = useState(defaultInstructions);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const changed = status !== props.status || carrier !== props.carrier || tracking !== props.tracking;
  const sendEmail = status !== props.status && status !== 'pending' && props.recipient !== null;
  const final = props.status === 'cancelled' || props.status === 'refunded';
  const pickup = props.fulfillment === 'pickup';
  const markingShipped = !pickup && status === 'shipped';
  const shipping = !pickup && (!final || Boolean(props.carrier || props.tracking));
  const pickupMessage = pickup && sendEmail && status === 'ready_for_pickup';

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !changed) return;
    if (markingShipped && (!carrier.trim() || !tracking.trim())) {
      setError('Shipped orders need a carrier and a tracking number');
      const input = document.getElementById(carrier.trim() ? 'o-tracking' : 'o-carrier');
      const group = input?.closest('details');
      if (group) group.open = true;
      input?.focus();
      return;
    }
    if (pickupMessage && !instructions.trim()) {
      setEditing(true);
      setError('Add pickup instructions before sending.');
      return;
    }
    setBusy(true);
    setMessage('');
    setError('');
    try {
      const res = await fetch(`/api/admin/orders/${props.orderId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status,
          ...(!pickup ? { carrier, tracking } : {}),
          ...(pickupMessage && instructions.trim() !== defaultInstructions ? { pickupInstructions: instructions.trim() } : {}),
        }),
      });
      const json = (await res.json()) as PatchResponse;
      if (!json.success) {
        setError(json.error ?? 'Failed');
      } else {
        const email = json.data?.email;
        setMessage(
          email == null || props.recipient === null
            ? 'Saved. No email sent.'
            : email.sent
              ? props.recipient ? 'Saved. Email sent to ' + props.recipient.email + '.' : 'Saved. Status email sent to the customer.'
              : `Saved, but the status email was NOT sent (${email.error ?? 'unknown'}). Email the customer yourself.`
        );
        setInstructions(defaultInstructions);
        setEditing(false);
        setGroup(0);
        router.refresh();
      }
    } catch {
      setError('Could not connect. Try saving again.');
    }
    setBusy(false);
  }

  const flow = pickup
    ? ['pending', 'processing', 'ready_for_pickup', 'delivered']
    : ['pending', 'processing', 'shipped', 'out_for_delivery', 'delivered'];
  const next = flow.includes(props.status) ? flow[flow.indexOf(props.status) + 1] : undefined;
  const options = ORDER_STATUSES.filter(
    (s) =>
      s === props.status ||
      (!final &&
        (SETTABLE.includes(s) || (s === 'refunded' && props.fullyRefunded)) &&
        (pickup ? s !== 'shipped' && s !== 'out_for_delivery' : s !== 'ready_for_pickup'))
  ).sort((a, b) => {
    const priority = (value: string) => value === next ? 0 : value === props.status ? 1 : 2;
    return priority(a) - priority(b);
  });
  const actions = useRef<HTMLDivElement>(null);
  const [group, setGroup] = useState(0);
  const top = options.filter(s => s === next || s === props.status);
  const other = options.filter(s => s !== next && s !== props.status);
  const groups = [top, other.slice(0, 3), other.slice(3)].filter(items => items.length);
  const current = Math.min(group, groups.length - 1);
  function choice(value: string) {
    return (
      <label className="form-checkbox-row" key={value}>
        <input
          type="radio"
          name="status"
          value={value}
          checked={status === value}
          disabled={final || busy}
          onChange={() => {
            setStatus(value);
            if (value === 'ready_for_pickup') {
              requestAnimationFrame(() => actions.current?.scrollIntoView({ block: 'nearest' }));
            }
            setMessage('');
            setError('');
          }}
        />
        <span>{orderLabel(value, pickup)}
          {value === props.status
            ? <small className={ui.notifyBuyer}>Current status</small>
            : value !== 'pending' && props.recipient !== null && <small className={ui.notifyBuyer}>Saving will email the customer</small>}
        </span>
      </label>
    );
  }

  return (
    <form onSubmit={save} className={ui.fulfilment}>
      <div className={ui.orderActions}>
        <h2 className={ui.sectionTitle}>Order status</h2>
      </div>
      {current > 0 && <button type="button" className={ui.secondary} disabled={busy} onClick={() => setGroup(current - 1)}>
        Back to earlier options
      </button>}
      <div id="o-status" role="radiogroup" aria-label="Order status">
        {groups.map((items, i) => <div key={i} hidden={current !== i}>{items.map(choice)}</div>)}
      </div>
      {current + 1 < groups.length && <button type="button" className={ui.secondary} disabled={busy} onClick={() => setGroup(current + 1)}>
        More statuses
      </button>}
      {shipping && (
        <details
          open={markingShipped || !!carrier || !!tracking}
          onInvalidCapture={(event) => { event.currentTarget.open = true; }}
        >
          <summary>Shipping details{markingShipped ? ' (required)' : ''}</summary>
          <div className="form-row--tight">
            <label className={ui.label} htmlFor="o-carrier">
              Carrier
            </label>
            <input
              id="o-carrier"
              className={ui.input}
              value={carrier}
              maxLength={40}
              list="o-carriers"
              autoComplete="off"
              required={markingShipped}
              disabled={busy}
              onChange={(e) => {
                setCarrier(e.target.value);
                setError('');
                setMessage('');
              }}
              placeholder="USPS, UPS, FedEx"
            />
            <datalist id="o-carriers">
              <option value="USPS" />
              <option value="UPS" />
              <option value="FedEx" />
              <option value="DHL" />
            </datalist>
          </div>
          <div className="form-row--tight">
            <label className={ui.label} htmlFor="o-tracking">
              Tracking number
            </label>
            <input
              id="o-tracking"
              className={ui.input}
              value={tracking}
              maxLength={100}
              required={markingShipped}
              disabled={busy}
              onChange={(e) => {
                setTracking(e.target.value);
                setError('');
                setMessage('');
              }}
            />
          </div>
        </details>
      )}
      {pickupMessage && <h3 className={ui.reviewHeading}>Review before sending</h3>}
      {!final && <p className={ui.help} role="status">
        {changed ? <><strong>{status !== props.status && <>{orderLabel(props.status, pickup)} → </>}{orderLabel(status, pickup)}</strong> · {sendEmail
            ? props.recipient
              ? <span style={{ overflowWrap: 'anywhere' }}>Email to {props.recipient.name} ({props.recipient.email})
                </span>
              : 'Saving will email the customer.'
            : 'No email will be sent.'}</>
          : pickup && status === 'processing' ? 'Choose Ready for pickup when the order is ready.' : 'Choose a different status to save.'}
      </p>}
      {pickupMessage && <>
        <div className={ui.pickupMessage}>
          <strong>Pickup instructions in the email</strong>
          {editing || !instructions.trim() ? <>
            <label className={ui.field}>For this order only
              <textarea className={ui.textarea} value={instructions} disabled={busy} maxLength={1000}
                onChange={event => { setInstructions(event.target.value); setError(''); }} />
            </label>
            <button type="button" className={ui.secondary} disabled={busy || !instructions.trim()}
              onClick={() => setEditing(false)}>Done editing</button>
          </> : <>
            <small>{instructions === defaultInstructions ? 'Shop default' : 'For this order only'}</small>
            <p>{instructions.trim()}</p>
            <button type="button" className={ui.secondary} disabled={busy} onClick={() => setEditing(true)}>Edit pickup for this order</button>
          </>}
        </div>
      </>}
      <div ref={actions} className={ui.fulfilmentActions}>
        {pickupMessage && props.offlinePickup && <small>You can email this customer while the shop is offline.</small>}
        {(!final || shipping) && (
          <button type="submit" className={ui.primary} disabled={busy || !changed}>
            {busy ? 'Saving…' : sendEmail ? 'Save and email customer' : status === props.status && changed ? 'Save shipping details' : 'Save status'}
          </button>
        )}
      </div>
      {message && <p role="status">{message}</p>}
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
    </form>
  );
}
