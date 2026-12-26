'use client';

// Buying a class pass (app/api/class-passes/buy): pick a pass, name and email, then Stripe's card fields on the same page
// for the price with any sales tax. Paid, the browser goes to the page after paying (a view-only token), which confirms
// the payment; the code and the holder's own link are only ever emailed. A changed form replaces this page's earlier purchase
// (stopped only where Stripe confirms nothing was paid).
import { useId, useMemo, useRef, useState } from 'react';
import { loadStripe } from '@stripe/stripe-js';
import { Elements, PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js';
import { appearanceFromPage } from '@/components/stripe-appearance';
import { formatPrice } from '@/lib/utils';
import styles from '../classes.module.css';

export type BuyType = { id: number; name: string; size: string; priceCents: number; covers: string; terms: string };
type Session = { viewToken: string; clientSecret?: string; taxCents?: number; totalCents?: number; devMode?: boolean };

export default function PassBuy({ types, publishableKey, stripeAccount }: { types: BuyType[]; publishableKey: string | null; stripeAccount?: string | null }) {
  const id = useId();
  const [typeId, setTypeId] = useState(types[0]?.id ?? 0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [pay, setPay] = useState<Session | null>(null);
  const payOnline = Boolean(pay?.clientSecret);
  const stripePromise = useMemo(
    () => payOnline && publishableKey ? loadStripe(publishableKey, stripeAccount ? { stripeAccount } : undefined) : null,
    [payOnline, publishableKey, stripeAccount],
  );
  const last = useRef<{ key: string; session: Session } | null>(null);
  const chosen = types.find((t) => t.id === typeId) ?? types[0];

  async function start(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setError('');
    const f = new FormData(e.currentTarget);
    const body = { typeId, holderName: f.get('holderName'), holderEmail: f.get('holderEmail') };
    const key = JSON.stringify(body);
    if (last.current?.key === key) {
      setPay(last.current.session);
      return;
    }
    setBusy(true);
    const res = await fetch('/api/class-passes/buy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, replaces: last.current?.session.viewToken }),
    }).catch(() => null);
    const json = (await res?.json().catch(() => ({}))) as { success?: boolean; error?: string; data?: Session } | undefined;
    setBusy(false);
    if (!res || !json?.success || !json.data) {
      setError(json?.error || 'The payment could not start. Please try again.');
      return;
    }
    last.current = { key, session: json.data };
    if (json.data.devMode || !json.data.clientSecret) {
      window.location.assign(`/classes/passes/thanks/${encodeURIComponent(json.data.viewToken)}?paid=1`);
      return;
    }
    setPay(json.data);
  }

  if (!chosen) return null;
  if (pay?.clientSecret && stripePromise) {
    return (
      <Elements stripe={stripePromise} options={{ clientSecret: pay.clientSecret, appearance: appearanceFromPage() }}>
        <PayPass session={pay} name={chosen.name} onBack={() => setPay(null)} />
      </Elements>
    );
  }
  return (
    <form className={styles.panel} onSubmit={start} noValidate>
      <fieldset style={{ border: 0, margin: 0, padding: 0, display: 'grid', gap: 8 }}>
        <legend className={styles.label} style={{ marginBottom: 8 }}>Choose a pass</legend>
        <ul className={styles.dates}>
          {types.map((t) => (
            <li key={t.id}>
              <label className={styles.date}>
                <input type="radio" name="typeId" checked={t.id === typeId} onChange={() => setTypeId(t.id)} />
                <span className={styles.dateWhen}>
                  <strong>{t.name}</strong>
                  <span style={{ display: 'block', fontSize: 13, color: 'var(--text-muted)' }}>
                    {t.size}. {t.covers}
                  </span>
                </span>
                <span className={styles.dateLeft}>{formatPrice(t.priceCents / 100)}</span>
              </label>
            </li>
          ))}
        </ul>
      </fieldset>
      <div className={styles.two}>
        <div className={styles.field}>
          <label className={styles.label} htmlFor={`${id}-n`}>Your name</label>
          <input id={`${id}-n`} name="holderName" className={styles.input} autoComplete="name" maxLength={60} required />
        </div>
        <div className={styles.field}>
          <label className={styles.label} htmlFor={`${id}-e`}>Your email</label>
          <input id={`${id}-e`} name="holderEmail" type="email" className={styles.input} autoComplete="email" required />
        </div>
      </div>
      <p className={styles.note}>{chosen.terms}</p>
      {error && <p className={styles.error} role="alert">{error}</p>}
      <div className={styles.actions}>
        <button type="submit" className="btn" disabled={busy}>
          {busy ? 'One moment…' : `Continue to pay ${formatPrice(chosen.priceCents / 100)}`}
        </button>
      </div>
    </form>
  );
}

function PayPass({ session, name, onBack }: { session: Session; name: string; onBack: () => void }) {
  const stripe = useStripe();
  const elements = useElements();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const total = session.totalCents ?? 0;
  const tax = session.taxCents ?? 0;
  async function pay(e: React.FormEvent) {
    e.preventDefault();
    if (!stripe || !elements) return;
    setBusy(true);
    setError('');
    const { error: err } = await stripe.confirmPayment({
      elements,
      confirmParams: { return_url: `${location.origin}/classes/passes/thanks/${encodeURIComponent(session.viewToken)}?paid=1` },
    });
    // Only reached when the card was refused (otherwise the browser goes to the pass page).
    setError(err?.message ?? 'The payment did not go through. Please try again.');
    setBusy(false);
  }
  return (
    <form className={styles.panel} onSubmit={pay}>
      <p className={styles.label} style={{ margin: 0 }}>Pay for {name}</p>
      <PaymentElement />
      {error && <p className={styles.error} role="alert">{error}</p>}
      <div className={styles.actions}>
        <button type="submit" className="btn" disabled={busy || !stripe}>
          {busy ? 'Paying…' : `Pay ${formatPrice(total / 100)}`}
        </button>
        <button type="button" className="btn-outline" onClick={onBack} disabled={busy}>
          Back
        </button>
      </div>
      {tax > 0 && <p className={styles.note}>Includes {formatPrice(tax / 100)} sales tax.</p>}
    </form>
  );
}
