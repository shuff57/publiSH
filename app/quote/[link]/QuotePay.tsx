'use client';

// Paying a quote (app/api/quote/[link]/pay): Stripe's own fields first (card, Link, wallets; the address only when the
// quote ships), then the server makes the order for exactly the quote's amount plus any sales tax, then the payment is
// confirmed. If the tax changes the total, it shows the new total and asks for Pay again. Every press asks the server
// first (passing this page's last order, which it reuses while it is still waiting), so a quote that expired or was
// cancelled while the page was open can't be paid from it.
import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { loadStripe, type StripeElementsOptions } from '@stripe/stripe-js';
import { AddressElement, Elements, PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js';
import { LockSimple } from '@phosphor-icons/react';
import { appearanceFromPage } from '@/components/stripe-appearance';
import { menuPrice } from '@/lib/format';
import styles from '@/app/checkout/checkout.module.css';

type Session = { orderId: number; viewToken: string; amountCents: number; clientSecret?: string; devMode?: boolean };

export default function QuotePay({ link, amountCents, ship, taxOn, publishableKey, stripeAccount }: { link: string; amountCents: number; ship: boolean; taxOn: boolean; publishableKey: string | null; stripeAccount?: string | null }) {
  const [stripePromise] = useState(() => (publishableKey ? loadStripe(publishableKey, stripeAccount ? { stripeAccount } : undefined) : null));
  const [appearance] = useState(appearanceFromPage);
  if (!stripePromise) return <p className={styles.error} role="alert">Payments are not set up yet.</p>;
  const options: StripeElementsOptions = { mode: 'payment', amount: Math.max(amountCents, 50), currency: 'usd', ...(stripeAccount ? {} : { paymentMethodTypes: ['card', 'link'] }), appearance };
  return (
    <Elements stripe={stripePromise} options={options}>
      <PayForm link={link} amountCents={amountCents} ship={ship} taxOn={taxOn} />
    </Elements>
  );
}

function PayForm({ link, amountCents, ship, taxOn }: { link: string; amountCents: number; ship: boolean; taxOn: boolean }) {
  const stripe = useStripe();
  const elements = useElements();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [total, setTotal] = useState(amountCents);
  const last = useRef<{ key: string; session: Session } | null>(null);

  async function pay(e: React.FormEvent) {
    e.preventDefault();
    if (!stripe || !elements || busy) return;
    setError('');
    setBusy(true);
    const { error: submitError } = await elements.submit();
    if (submitError) {
      setBusy(false);
      return;
    }
    let shipping: unknown;
    if (ship) {
      const value = await elements.getElement(AddressElement)?.getValue();
      if (!value?.complete) {
        setBusy(false);
        setError('Add a complete shipping address.');
        return;
      }
      shipping = { name: value.value.name, phone: value.value.phone, address: value.value.address };
    }
    const key = JSON.stringify(shipping ?? null);
    const prior = last.current?.key === key ? last.current.session : null;
    const reuse = prior ? { orderId: prior.orderId, viewToken: prior.viewToken } : undefined;
    const res = await fetch(`/api/quote/${encodeURIComponent(link)}/pay`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ shipping, reuse }) }).catch(() => null);
    const json = (await res?.json().catch(() => ({}))) as { success?: boolean; error?: string; data?: Session } | undefined;
    if (!res || !json?.success || !json.data) {
      setBusy(false);
      setError(json?.error || 'The payment could not start. Please try again.');
      return;
    }
    const session = json.data;
    last.current = { key, session };
    // The server added sales tax: show the new total and ask for Pay again (the same order is reused).
    if (session.amountCents !== total) {
      setTotal(session.amountCents);
      elements.update({ amount: Math.max(session.amountCents, 50) });
      setBusy(false);
      setError(`With sales tax the total is ${menuPrice(session.amountCents / 100)}. Press Pay again to pay it.`);
      return;
    }
    if (session.devMode || !session.clientSecret) {
      setBusy(false);
      setError('Payments are not configured on this server.');
      return;
    }
    const successPath = `/checkout/success/${session.orderId}?view=${encodeURIComponent(session.viewToken)}`;
    const { error: payError } = await stripe.confirmPayment({ elements, clientSecret: session.clientSecret, confirmParams: { return_url: `${window.location.origin}${successPath}` }, redirect: 'if_required' });
    if (payError) {
      setBusy(false);
      setError(payError.message ?? 'The payment did not go through.');
      return;
    }
    router.push(successPath);
  }

  return (
    <form onSubmit={pay} className={styles.form} noValidate>
      {ship && (
        <section className={styles.section} aria-labelledby="q-ship">
          <h2 id="q-ship" className={styles.sectionTitle}>Shipping address</h2>
          <AddressElement options={{ mode: 'shipping', allowedCountries: ['US'], fields: { phone: 'always' }, validation: { phone: { required: 'never' } } }} />
        </section>
      )}
      <section className={styles.section} aria-labelledby="q-pay">
        <h2 id="q-pay" className={styles.sectionTitle}>Payment</h2>
        <PaymentElement options={{ layout: 'tabs', wallets: { applePay: 'auto', googlePay: 'auto' } }} />
      </section>
      {error && <p className={styles.error} role="alert">{error}</p>}
      <button type="submit" className={`btn ${styles.pay}`} disabled={busy || !stripe}>
        <LockSimple size={16} aria-hidden="true" /> {busy ? 'Processing…' : `Pay ${menuPrice(total / 100)}${taxOn && total === amountCents ? ' + tax' : ''}`}
      </button>
    </form>
  );
}
