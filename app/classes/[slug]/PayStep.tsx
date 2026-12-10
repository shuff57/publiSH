'use client';

// Paying for a class booked online (lib/class-payments.ts): Stripe's card fields on the same page, then
// on to the private booking page, which confirms the payment.
import { useState } from 'react';
import { loadStripe, type Stripe } from '@stripe/stripe-js';
import { Elements, PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js';
import { appearanceFromPage } from '@/components/stripe-appearance';
import { formatPrice } from '@/lib/utils';
import styles from '../classes.module.css';

let stripePromise: Promise<Stripe | null> | null = null;

function Pay({ token, totalCents, taxCents }: { token: string; totalCents: number; taxCents: number }) {
  const stripe = useStripe();
  const elements = useElements();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function pay(e: React.FormEvent) {
    e.preventDefault();
    if (!stripe || !elements) return;
    setBusy(true);
    setError('');
    const { error: err } = await stripe.confirmPayment({ elements, confirmParams: { return_url: `${location.origin}/booking/${token}?paid=1` } });
    // Only reached when the card was refused (otherwise the browser goes to the booking page).
    setError(err?.message ?? 'The payment did not go through. Please try again.');
    setBusy(false);
  }
  return (
    <form className={styles.panel} onSubmit={pay}>
      <p className={styles.label} style={{ margin: 0 }}>Pay to book</p>
      <PaymentElement />
      {error && <p className={styles.error} role="alert">{error}</p>}
      <button type="submit" className="btn" disabled={busy || !stripe}>
        {busy ? 'Paying…' : `Pay ${formatPrice(totalCents / 100)}`}
      </button>
      <p className={styles.note}>
        {taxCents ? `Includes ${formatPrice(taxCents / 100)} sales tax. ` : ''}Your seats are held for 30 minutes while you pay.
      </p>
    </form>
  );
}

export default function PayStep({ publishableKey, clientSecret, token, totalCents, taxCents }: { publishableKey: string; clientSecret: string; token: string; totalCents: number; taxCents: number }) {
  stripePromise ??= loadStripe(publishableKey);
  const [appearance] = useState(appearanceFromPage);
  return (
    <Elements stripe={stripePromise} options={{ clientSecret, appearance }}>
      <Pay token={token} totalCents={totalCents} taxCents={taxCents} />
    </Elements>
  );
}
