'use client';

// The gift card form (app/api/gift-cards/buy): Stripe's own fields first, then the server makes the purchase for exactly
// the amount chosen, then the payment is confirmed. A changed form replaces this page's earlier purchase (stopped only
// where Stripe confirms nothing was paid).
import { useId, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { loadStripe } from '@stripe/stripe-js';
import { Elements, PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js';
import { LockSimple } from '@phosphor-icons/react';
import { appearanceFromPage } from '@/components/stripe-appearance';
import { menuPrice } from '@/lib/format';
import styles from '@/app/checkout/checkout.module.css';

type Props = { amounts: number[]; other: { min: number; max: number } | null; scheduled: boolean; today: string; aheadDays: number; noteMax: number; publishableKey: string | null; stripeAccount?: string | null };
type Session = { purchaseId: number; viewToken: string; amountCents: number; clientSecret?: string; devMode?: boolean };

const addDays = (ymd: string, n: number) => {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

export default function GiftBuy(props: Props) {
  const { publishableKey, stripeAccount } = props;
  const [stripePromise] = useState(() => (publishableKey ? loadStripe(publishableKey, stripeAccount ? { stripeAccount } : undefined) : null));
  const [appearance] = useState(appearanceFromPage);
  const [amount, setAmount] = useState<number>(props.amounts[0] ?? props.other?.min ?? 2500);
  if (!stripePromise) return <p className={styles.error} role="alert">Payments are not set up yet.</p>;
  return (
    <Elements stripe={stripePromise} options={{ mode: 'payment', amount: Math.max(amount, 50), currency: 'usd', ...(stripeAccount ? {} : { paymentMethodTypes: ['card', 'link'] }), appearance }}>
      <BuyForm {...props} amount={amount} setAmount={setAmount} />
    </Elements>
  );
}

function BuyForm({ amounts, other, scheduled, today, aheadDays, noteMax, amount, setAmount }: Props & { amount: number; setAmount: (n: number) => void }) {
  const stripe = useStripe();
  const elements = useElements();
  const router = useRouter();
  const id = useId();
  const [otherOn, setOtherOn] = useState(!amounts.length);
  const [otherText, setOtherText] = useState(other ? String(other.min / 100) : '');
  const [delivery, setDelivery] = useState<'recipient' | 'self'>('recipient');
  // A new card, or money added to one the buyer holds (by its code; app/api/gift-cards/load).
  const [mode, setMode] = useState<'buy' | 'load'>('buy');
  const [when, setWhen] = useState<'now' | 'date'>('now');
  const [sendOn, setSendOn] = useState(addDays(today, 1));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const last = useRef<{ key: string; session: Session } | null>(null);

  function pickOther(text: string) {
    setOtherText(text);
    const n = Math.round(Number(text) * 100);
    if (Number.isFinite(n) && n > 0) {
      setAmount(n);
      elements?.update({ amount: Math.max(n, 50) });
    }
  }
  function pickFixed(n: number) {
    setOtherOn(false);
    setAmount(n);
    elements?.update({ amount: n });
  }

  async function pay(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!stripe || !elements || busy) return;
    setError('');
    const f = new FormData(e.currentTarget);
    const body =
      mode === 'load'
        ? { amountCents: amount, buyerName: f.get('buyerName'), buyerEmail: f.get('buyerEmail'), code: f.get('code') }
        : {
            amountCents: amount,
            buyerName: f.get('buyerName'),
            buyerEmail: f.get('buyerEmail'),
            delivery,
            recipientName: delivery === 'recipient' ? f.get('recipientName') : null,
            recipientEmail: delivery === 'recipient' ? f.get('recipientEmail') : null,
            note: delivery === 'recipient' ? f.get('note') : null,
            sendOn: delivery === 'recipient' && when === 'date' ? sendOn : null,
          };
    setBusy(true);
    const { error: submitError } = await elements.submit();
    if (submitError) {
      setBusy(false);
      return;
    }
    const key = JSON.stringify(body);
    let session = last.current?.key === key ? last.current.session : null;
    if (!session) {
      const replaces = last.current ? { purchaseId: last.current.session.purchaseId, viewToken: last.current.session.viewToken } : undefined;
      const res = await fetch(mode === 'load' ? '/api/gift-cards/load' : '/api/gift-cards/buy', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, replaces }) }).catch(() => null);
      const json = (await res?.json().catch(() => ({}))) as { success?: boolean; error?: string; data?: Session } | undefined;
      if (!res || !json?.success || !json.data) {
        setBusy(false);
        setError(json?.error || 'The payment could not start. Please try again.');
        return;
      }
      session = json.data;
      last.current = { key, session };
    }
    const thanks = `/gift-cards/thanks/${session.purchaseId}?view=${encodeURIComponent(session.viewToken)}`;
    if (session.devMode || !session.clientSecret) {
      router.push(thanks);
      return;
    }
    const { error: payError } = await stripe.confirmPayment({ elements, clientSecret: session.clientSecret, confirmParams: { return_url: `${window.location.origin}${thanks}` }, redirect: 'if_required' });
    if (payError) {
      // The next press starts a new purchase (replacing this one), so a payment stopped meanwhile (say a daily limit
      // cleared it) never keeps answering with Stripe's error.
      if (last.current) last.current = { key: '', session: last.current.session };
      setBusy(false);
      setError(payError.message ?? 'The payment did not go through.');
      return;
    }
    router.push(thanks);
  }

  return (
    <form onSubmit={pay} className={styles.form} noValidate>
      <div className={styles.choices} role="radiogroup" aria-label="What you’d like to do">
        <label className={styles.choice}>
          <input type="radio" name="mode" checked={mode === 'buy'} onChange={() => setMode('buy')} />
          <span><strong>Buy a gift card</strong></span>
        </label>
        <label className={styles.choice}>
          <input type="radio" name="mode" checked={mode === 'load'} onChange={() => setMode('load')} />
          <span><strong>Add to a card</strong><small>One you already have</small></span>
        </label>
      </div>
      {mode === 'load' && (
        <section className={styles.section} aria-labelledby={`${id}-card`}>
          <h2 id={`${id}-card`} className={styles.sectionTitle}>Your gift card</h2>
          <div className={styles.field}>
            <label className={styles.label} htmlFor={`${id}-code`}>Its code</label>
            <input id={`${id}-code`} name="code" className={styles.input} autoComplete="off" spellCheck={false} maxLength={40} placeholder="XXXXX-XXXXX-XXXXX-XXXXX" required />
          </div>
        </section>
      )}
      <section className={styles.section} aria-labelledby={`${id}-amount`}>
        <h2 id={`${id}-amount`} className={styles.sectionTitle}>Amount</h2>
        <div className={styles.choices} role="radiogroup" aria-labelledby={`${id}-amount`}>
          {amounts.map((a) => (
            <label key={a} className={styles.choice}>
              <input type="radio" name="amount" checked={!otherOn && amount === a} onChange={() => pickFixed(a)} />
              <span><strong>{menuPrice(a / 100)}</strong></span>
            </label>
          ))}
          {other && (
            <label className={styles.choice}>
              <input type="radio" name="amount" checked={otherOn} onChange={() => { setOtherOn(true); pickOther(otherText); }} />
              <span><strong>Other</strong><small>{menuPrice(other.min / 100)} to {menuPrice(other.max / 100)}</small></span>
            </label>
          )}
        </div>
        {other && otherOn && (
          <div className={styles.field}>
            <label className={styles.label} htmlFor={`${id}-other`}>Amount in dollars</label>
            <input id={`${id}-other`} className={styles.input} inputMode="decimal" value={otherText} onChange={(e) => pickOther(e.target.value)} />
          </div>
        )}
      </section>

      {mode === 'buy' && (
      <section className={styles.section} aria-labelledby={`${id}-to`}>
        <h2 id={`${id}-to`} className={styles.sectionTitle}>Who it’s for</h2>
        <div className={styles.choices} role="radiogroup" aria-labelledby={`${id}-to`}>
          <label className={styles.choice}>
            <input type="radio" name="delivery" checked={delivery === 'recipient'} onChange={() => setDelivery('recipient')} />
            <span><strong>Send it to them</strong><small>By email</small></span>
          </label>
          <label className={styles.choice}>
            <input type="radio" name="delivery" checked={delivery === 'self'} onChange={() => setDelivery('self')} />
            <span><strong>Send it to me</strong><small>To print or forward</small></span>
          </label>
        </div>
        {delivery === 'recipient' && (
          <>
            <div className={styles.two}>
              <div className={styles.field}>
                <label className={styles.label} htmlFor={`${id}-rn`}>Their name</label>
                <input id={`${id}-rn`} name="recipientName" className={styles.input} autoComplete="off" maxLength={60} required />
              </div>
              <div className={styles.field}>
                <label className={styles.label} htmlFor={`${id}-re`}>Their email</label>
                <input id={`${id}-re`} name="recipientEmail" type="email" className={styles.input} autoComplete="off" required />
              </div>
            </div>
            <div className={styles.field}>
              <label className={styles.label} htmlFor={`${id}-note`}>A note <span className={styles.optional}>(optional)</span></label>
              <textarea id={`${id}-note`} name="note" className={`${styles.input} ${styles.textarea}`} maxLength={noteMax} />
            </div>
            {scheduled && (
              <div className={styles.choices} role="radiogroup" aria-label="When it goes">
                <label className={styles.choice}>
                  <input type="radio" name="when" checked={when === 'now'} onChange={() => setWhen('now')} />
                  <span><strong>Now</strong></span>
                </label>
                <label className={styles.choice}>
                  <input type="radio" name="when" checked={when === 'date'} onChange={() => setWhen('date')} />
                  <span><strong>On a date</strong></span>
                </label>
              </div>
            )}
            {scheduled && when === 'date' && (
              <div className={styles.field}>
                <label className={styles.label} htmlFor={`${id}-date`}>Send it on</label>
                <input id={`${id}-date`} type="date" className={styles.input} min={today} max={addDays(today, aheadDays)} value={sendOn} onChange={(e) => setSendOn(e.target.value)} />
              </div>
            )}
          </>
        )}
      </section>
      )}

      <section className={styles.section} aria-labelledby={`${id}-you`}>
        <h2 id={`${id}-you`} className={styles.sectionTitle}>You</h2>
        <div className={styles.two}>
          <div className={styles.field}>
            <label className={styles.label} htmlFor={`${id}-bn`}>Your name</label>
            <input id={`${id}-bn`} name="buyerName" className={styles.input} autoComplete="name" maxLength={60} required />
          </div>
          <div className={styles.field}>
            <label className={styles.label} htmlFor={`${id}-be`}>Your email</label>
            <input id={`${id}-be`} name="buyerEmail" type="email" className={styles.input} autoComplete="email" required />
          </div>
        </div>
        <p className={styles.muted}>Your receipt goes here{mode === 'buy' && delivery === 'self' ? ', with the gift card' : ''}.</p>
      </section>

      <section className={styles.section} aria-labelledby={`${id}-pay`}>
        <h2 id={`${id}-pay`} className={styles.sectionTitle}>Payment</h2>
        <PaymentElement options={{ layout: 'tabs', wallets: { applePay: 'auto', googlePay: 'auto' } }} />
      </section>
      {error && <p className={styles.error} role="alert">{error}</p>}
      <button type="submit" className={`btn ${styles.pay}`} disabled={busy || !stripe}>
        <LockSimple size={16} aria-hidden="true" /> {busy ? 'Processing…' : `Pay ${menuPrice(amount / 100)}`}
      </button>
    </form>
  );
}
