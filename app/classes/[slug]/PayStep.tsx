'use client';

// Paying for a class booked online (lib/class-payments.ts): Stripe's card fields on the same page, then
// on to the private booking page, which confirms the payment.
import { useState } from 'react';
import { loadStripe } from '@stripe/stripe-js';
import { Elements, PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js';
import { appearanceFromPage } from '@/components/stripe-appearance';
import { formatPrice } from '@/lib/utils';
import styles from '../classes.module.css';

function Pay({ token, totalCents, taxCents, giftCents = 0 }: { token: string; totalCents: number; taxCents: number; giftCents?: number }) {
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
        {busy ? 'Paying…' : `Pay ${formatPrice((totalCents - giftCents) / 100)}`}
      </button>
      <p className={styles.note}>
        {giftCents ? `Your gift card pays ${formatPrice(giftCents / 100)} of ${formatPrice(totalCents / 100)}. ` : ''}
        {taxCents ? `Includes ${formatPrice(taxCents / 100)} sales tax. ` : ''}We keep your places for 30 minutes while you pay.
      </p>
    </form>
  );
}

export default function PayStep({ publishableKey, stripeAccount, clientSecret, token, totalCents, taxCents, giftCents }: { publishableKey: string; stripeAccount?: string | null; clientSecret: string; token: string; totalCents: number; taxCents: number; giftCents?: number }) {
  const [stripePromise] = useState(() => loadStripe(publishableKey, stripeAccount ? { stripeAccount } : undefined));
  const [appearance] = useState(appearanceFromPage);
  return (
    <Elements stripe={stripePromise} options={{ clientSecret, appearance }}>
      <Pay token={token} totalCents={totalCents} taxCents={taxCents} giftCents={giftCents} />
    </Elements>
  );
}
