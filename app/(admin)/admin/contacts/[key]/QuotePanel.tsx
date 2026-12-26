'use client';

// Quotes for one person in Admin → Contacts (lib/quotes.ts): write a price, what it's for, pickup or shipping and how
// long it can be paid; then copy its link or email it (at most 3 times). An open quote can be cancelled: its link stops
// working and any payment started on it is stopped. A payment that still landed after cancelling is flagged here.
import { useId, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import ui from '../../admin-ui.module.css';
import styles from '../contacts.module.css';

export interface QuoteView {
  id: number;
  description: string;
  amountCents: number;
  fulfillment: 'pickup' | 'ship';
  state: 'open' | 'expired' | 'cancelled' | 'paid';
  expires: string;
  sends: number;
  /** The pay link's path ("/quote/<link>"), for an open quote. */
  path: string | null;
  orderId: number | null;
  paidLate: boolean;
  /** A second order paid for this quote (a race): one payment must be refunded. */
  alsoPaidOrderId: number | null;
}

const money = (c: number) => `$${(c / 100).toFixed(2)}`;
const STATE: Record<QuoteView['state'], string> = { open: 'Open', expired: 'Expired', cancelled: 'Cancelled', paid: 'Paid' };

async function call(url: string, method: string, body?: object): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) });
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string };
    return { ok: res.ok && !!json.success, error: json.error };
  } catch {
    return { ok: false, error: 'You seem to be offline. Please try again.' };
  }
}

export default function QuotePanel({ email, quotes, maxSends }: { email: string; quotes: QuoteView[]; maxSends: number }) {
  const id = useId();
  const router = useRouter();
  const [price, setPrice] = useState('');
  const [description, setDescription] = useState('');
  const [fulfillment, setFulfillment] = useState<'pickup' | 'ship'>('pickup');
  const [days, setDays] = useState(14);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    const amountCents = Math.round(Number(price.replace(/[$,\s]/g, '')) * 100);
    setBusy(true);
    setMsg(null);
    const r = await call('/api/admin/quotes', 'POST', { email, description, amountCents, fulfillment, days });
    setBusy(false);
    if (!r.ok) return setMsg({ tone: 'error', text: r.error || 'Could not make the quote.' });
    setPrice('');
    setDescription('');
    setMsg({ tone: 'ok', text: 'Quote made. Copy its link or email it below.' });
    router.refresh();
  }

  async function copy(q: QuoteView) {
    if (!q.path) return;
    const url = `${window.location.origin}${q.path}`;
    try {
      await navigator.clipboard.writeText(url);
      setMsg({ tone: 'ok', text: 'Link copied.' });
    } catch {
      setMsg({ tone: 'error', text: `Copy this link: ${url}` });
    }
  }

  async function send(q: QuoteView) {
    if (!window.confirm(`Email this quote (${money(q.amountCents)}) to ${email}?`)) return;
    const r = await call(`/api/admin/quotes/${q.id}/send`, 'POST');
    if (!r.ok) return setMsg({ tone: 'error', text: r.error || 'Could not send it.' });
    setMsg({ tone: 'ok', text: 'Quote emailed.' });
    router.refresh();
  }

  async function withdraw(q: QuoteView) {
    if (!window.confirm('Cancel this quote? Its link stops working, and a payment someone has started on it is stopped.')) return;
    const r = await call(`/api/admin/quotes/${q.id}`, 'DELETE');
    if (!r.ok) return setMsg({ tone: 'error', text: r.error || 'Could not cancel it.' });
    setMsg({ tone: 'ok', text: 'Quote cancelled.' });
    router.refresh();
  }

  return (
    <section className={styles.panel} aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className={styles.restTitle}>Send a price for something you make</h2>
      <form className={ui.field} onSubmit={create} noValidate>
        <label htmlFor={`${id}-desc`} className={ui.label}>What it&rsquo;s for</label>
        <textarea id={`${id}-desc`} className={ui.textarea} rows={3} maxLength={500} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Repair the blue vase and glaze the rim…" />
        <div className={styles.tagAdd}>
          <label className="sr-only" htmlFor={`${id}-price`}>Price in dollars</label>
          <input id={`${id}-price`} className={ui.input} inputMode="decimal" autoComplete="off" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="Price, e.g. 85.00…" />
          <label className="sr-only" htmlFor={`${id}-days`}>Days it can be paid</label>
          <input id={`${id}-days`} className={ui.input} type="number" inputMode="numeric" min={1} max={90} value={days} onChange={(e) => setDays(Number(e.target.value))} style={{ maxWidth: 96 }} aria-describedby={`${id}-days-help`} />
        </div>
        <p id={`${id}-days-help`} className={ui.help}>Days it can be paid (1 to 90).</p>
        <fieldset style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
          <legend className="sr-only">Delivery</legend>
          <div className={ui.segmented}>
            <label className={ui.segment}>
              <input type="radio" name={`${id}-f`} checked={fulfillment === 'pickup'} onChange={() => setFulfillment('pickup')} />
              <span>Pickup</span>
            </label>
            <label className={ui.segment}>
              <input type="radio" name={`${id}-f`} checked={fulfillment === 'ship'} onChange={() => setFulfillment('ship')} />
              <span>Shipping<small>Included in the price</small></span>
            </label>
          </div>
        </fieldset>
        <div>
          <button type="submit" className={ui.primary} disabled={busy || !description.trim() || !price.trim()}>
            {busy ? 'Making…' : 'Make quote'}
          </button>
        </div>
        <p className={ui.help}>They pay it on your site with a card. Sales tax is added at payment if you collect it. Paid, it becomes an order.</p>
      </form>
      {msg && (
        <p className={styles.msg} data-tone={msg.tone} role={msg.tone === 'error' ? 'alert' : 'status'}>
          {msg.text}
        </p>
      )}
      {quotes.length > 0 && (
        <ul className={styles.notes}>
          {quotes.map((q) => (
            <li key={q.id} className={styles.note}>
              <p>{q.description}</p>
              <span className={styles.noteMeta}>
                <strong>{money(q.amountCents)}</strong> · {q.fulfillment === 'ship' ? 'shipping' : 'pickup'} · {STATE[q.state]}
                {q.state === 'open' ? ` until ${q.expires}` : ''}
                {q.orderId ? (
                  <>
                    {' '}· <Link href={`/admin/orders/${q.orderId}`}>order #{q.orderId}</Link>
                  </>
                ) : null}
              </span>
              {q.alsoPaidOrderId && q.orderId && (
                <p className={styles.msg} data-tone="error" role="note">
                  Paid twice: refund one. Orders <Link href={`/admin/orders/${q.orderId}`}>#{q.orderId}</Link> and{' '}
                  <Link href={`/admin/orders/${q.alsoPaidOrderId}`}>#{q.alsoPaidOrderId}</Link> were both paid for this quote.
                </p>
              )}
              {q.paidLate && (
                <p className={styles.msg} data-tone="error" role="note">
                  Paid after you cancelled it (or after it expired): refund it from the order, or honour it.
                </p>
              )}
              {q.state === 'open' && (
                <span className={styles.tagAdd}>
                  <button type="button" className={ui.secondary} onClick={() => void copy(q)}>Copy link</button>
                  <button type="button" className={ui.secondary} disabled={q.sends >= maxSends} onClick={() => void send(q)}>
                    Email it{q.sends ? ` (${maxSends - q.sends} left)` : ''}
                  </button>
                  <button type="button" className={ui.danger} onClick={() => void withdraw(q)}>Cancel quote</button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
