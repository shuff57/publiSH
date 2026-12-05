'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { loadStripe, type Appearance, type Stripe, type StripeElementsOptions } from '@stripe/stripe-js';
import { AddressElement, Elements, LinkAuthenticationElement, PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js';
import { ArrowLeft, LockSimple } from '@phosphor-icons/react';
import Photo from '@/components/Photo';
import { useCart } from '@/lib/cart';
import { menuPrice } from '@/lib/format';
import { shippingFor, toCents, type Fulfillment } from '@/lib/checkout/pricing';
import type { ShopSettings } from '@/lib/catalog-types';
import type { ApiResponse } from '@/lib/types';
import type { CheckoutSession } from '@/app/api/checkout/session/route';
import type { TaxPreview } from '@/app/api/checkout/tax/route';
import { rateLimitedMessage } from '@/lib/rate-limit-message';
import { TOTAL_NOTE } from '@/lib/legal';
import styles from './checkout.module.css';
import { useSite } from '@/components/SiteProvider';

/**
 * Stripe's fields styled to sit inside the page: colours and corners come from the site style
 * (lib/site-theme.ts, as CSS variables on <html>), read once in the browser. Before that (on the
 * server) the original dark look is used.
 */
function appearanceFromPage(): Appearance {
  const css = typeof document === 'undefined' ? null : getComputedStyle(document.documentElement);
  const v = (name: string, fallback: string) => css?.getPropertyValue(name).trim() || fallback;
  const accent = v('--accent-hover', '#BD8A5F');
  const border = v('--border-strong', '#3A342E');
  const muted = v('--text-muted', '#A39C90');
  const radius = v('--radius-box', '0px');
  return {
    theme: v('color-scheme', 'dark') === 'light' ? 'stripe' : 'night',
    variables: {
      colorPrimary: accent,
      colorBackground: v('--bg', '#0D0C0B'),
      colorText: v('--text', '#ECE6DA'),
      colorTextSecondary: muted,
      colorTextPlaceholder: v('--text-subtle', '#8F887C'),
      colorDanger: v('--form-error-text', '#F08A7E'),
      colorIcon: muted,
      // System fonts on purpose: loading the site's fonts inside Stripe's fields would fetch them from
      // Google and send the buyer's IP there (the privacy page says fonts are self-hosted).
      fontFamily: '"Helvetica Neue", Arial, sans-serif',
      fontSizeBase: '15px',
      borderRadius: radius,
      spacingUnit: '4px',
    },
    rules: {
      '.Input': { border: `1px solid ${border}`, boxShadow: 'none', padding: '13px 14px' },
      '.Input:focus': { border: `1px solid ${accent}`, boxShadow: `0 0 0 1px ${accent}` },
      '.Label': { fontSize: '11px', fontWeight: '500', letterSpacing: '0.14em', textTransform: 'uppercase', color: muted },
      '.Tab': { border: `1px solid ${border}`, boxShadow: 'none' },
      '.Tab--selected': { border: `1px solid ${accent}`, boxShadow: `0 0 0 1px ${accent}` },
    },
  };
}

interface Props {
  settings: ShopSettings;
  initialFulfillment: Fulfillment;
  publishableKey: string | null;
  /** Sales tax (Stripe Tax) is on: show it before paying. */
  taxEnabled?: boolean;
}

/** The sales tax line: waiting for an address, being worked out, known, or failed. */
type TaxState = { status: 'off' | 'waiting' | 'loading' | 'ready' | 'error'; cents: number };

export default function CheckoutClient({ settings, initialFulfillment, publishableKey, taxEnabled = false }: Props) {
  const [appearance] = useState(appearanceFromPage);
  const { items, hydrated, subtotal } = useCart();
  const [fulfillment, setFulfillment] = useState<Fulfillment>(initialFulfillment);
  const [stripePromise] = useState<Promise<Stripe | null> | null>(() => (publishableKey ? loadStripe(publishableKey) : null));
  const shipping = shippingFor(subtotal, fulfillment, settings);
  const [tax, setTax] = useState<TaxState>({ status: taxEnabled ? 'waiting' : 'off', cents: 0 });
  const totalCents = toCents(subtotal) + toCents(shipping) + (tax.status === 'ready' ? tax.cents : 0);

  if (!hydrated) {
    return (
      <div className={`site-container ${styles.page}`}>
        <h1 className={styles.title}>Checkout</h1>
        <p role="status" className={styles.muted}>Loading your order&hellip;</p>
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className={`site-container ${styles.page}`}>
        <h1 className={styles.title}>Checkout</h1>
        <p className={styles.muted}>Your cart is empty.</p>
        <Link href="/#menu" className="btn">See the menu</Link>
      </div>
    );
  }

  const summary = (
    <aside className={styles.summary} aria-label="Order summary">
      <h2 className={styles.summaryTitle}>Your order</h2>
      <ul className={styles.lines}>
        {items.map((i) => (
          <li key={`${i.productId}-${i.variant ?? i.size ?? ''}`} className={styles.line}>
            <span className={styles.thumb}>
              <Photo src={i.image} alt="" ratio="4 / 5" sizes="64px" />
              <span className={styles.qty}>{i.qty}</span>
            </span>
            <span className={styles.lineText}>
              <span className={styles.lineName}>{i.name}</span>
              {i.optionsLabel && <span className={styles.lineOpts}>{i.optionsLabel}</span>}
            </span>
            <span className={styles.linePrice}>{menuPrice(i.price * i.qty)}</span>
          </li>
        ))}
      </ul>
      <dl className={styles.sums}>
        <div><dt>Subtotal</dt><dd>{menuPrice(subtotal)}</dd></div>
        <div><dt>{fulfillment === 'pickup' ? 'Local pickup' : 'Shipping'}</dt><dd>{shipping === 0 ? 'Free' : menuPrice(shipping)}</dd></div>
        {tax.status !== 'off' && (
          <div aria-live="polite">
            <dt>Sales tax</dt>
            <dd>
              {tax.status === 'ready'
                ? tax.cents === 0 ? 'None' : menuPrice(tax.cents / 100)
                : tax.status === 'loading'
                  ? 'Working it out\u2026'
                  : tax.status === 'error'
                    ? 'Not available yet'
                    : 'After your address'}
            </dd>
          </div>
        )}
        <div className={styles.total}><dt>Total</dt><dd>{menuPrice(totalCents / 100)}</dd></div>
      </dl>
      <p className={styles.fine} style={{ marginTop: 14, textAlign: 'left' }}>{TOTAL_NOTE}</p>
    </aside>
  );

  // Deferred PaymentIntent: Stripe's fields collect everything first; the order and the
  // PaymentIntent are created on the server, for the exact amount, when the buyer presses Pay.
  const options: StripeElementsOptions = {
    mode: 'payment',
    amount: Math.max(totalCents, 50),
    currency: 'usd',
    paymentMethodTypes: ['card', 'link'],
    appearance,
  };

  return (
    <div className={`site-container ${styles.page}`}>
      <Link href="/cart" className={styles.back}>
        <ArrowLeft size={14} weight="light" aria-hidden="true" /> Cart
      </Link>
      <h1 className={styles.title}>Checkout</h1>
      <div className={styles.grid}>
        <div className={styles.formCol}>
          {stripePromise ? (
            <Elements stripe={stripePromise} options={options}>
              <PayForm
                fulfillment={fulfillment}
                setFulfillment={setFulfillment}
                settings={settings}
                totalCents={totalCents}
                tax={tax}
                setTax={setTax}
              />
            </Elements>
          ) : (
            <p className={styles.error} role="alert">Payments are not set up yet (no Stripe key).</p>
          )}
        </div>
        {summary}
      </div>
    </div>
  );
}

function PayForm({
  fulfillment,
  setFulfillment,
  settings,
  totalCents,
  tax,
  setTax,
}: {
  fulfillment: Fulfillment;
  setFulfillment: (f: Fulfillment) => void;
  settings: ShopSettings;
  totalCents: number;
  tax: TaxState;
  setTax: (t: TaxState) => void;
}) {
  const stripe = useStripe();
  const elements = useElements();
  const router = useRouter();
  const { items } = useCart();
  const brand = useSite();
  const [email, setEmail] = useState('');
  const [pickupName, setPickupName] = useState('');
  const [pickupPhone, setPickupPhone] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // The last order this page started. Reused if nothing changed; replaced (and its held
  // stock released) if the cart, delivery or address changed before payment succeeded.
  const lastSession = useRef<{ key: string; session: CheckoutSession } | null>(null);

  // Keep the amount Stripe shows (wallet sheets, Link) in step with the total.
  useEffect(() => {
    elements?.update({ amount: Math.max(totalCents, 50) });
  }, [elements, totalCents]);

  const lineItems = useMemo(
    () => items.map((i) => ({ productId: i.productId, qty: i.qty, ...(i.choice ?? {}) })),
    [items]
  );

  // ── Sales tax preview (only when tax is on) ──────────────────────────
  // Shipped orders are taxed at the delivery address once it is complete; pickup orders at the shop.
  const [taxAddress, setTaxAddress] = useState<Record<string, string | null> | null>(null);
  const taxOn = tax.status !== 'off';
  const taxKey = taxOn ? JSON.stringify({ lineItems, fulfillment, a: fulfillment === 'ship' ? taxAddress : null }) : '';
  useEffect(() => {
    if (!taxOn) return;
    if (fulfillment === 'ship' && !taxAddress) {
      setTax({ status: 'waiting', cents: 0 });
      return;
    }
    let cancelled = false;
    setTax({ status: 'loading', cents: 0 });
    const timer = setTimeout(async () => {
      try {
        const res = await fetch('/api/checkout/tax', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ items: lineItems, fulfillment, address: fulfillment === 'ship' ? taxAddress : undefined }),
        });
        if (res.status === 429) {
          if (!cancelled) setTax({ status: 'error', cents: 0 });
          return;
        }
        const json = (await res.json().catch(() => ({}))) as ApiResponse<TaxPreview>;
        if (cancelled) return;
        if (res.ok && json.success && json.data) setTax({ status: json.data.enabled ? 'ready' : 'off', cents: json.data.taxCents });
        else setTax({ status: 'error', cents: 0 });
      } catch {
        if (!cancelled) setTax({ status: 'error', cents: 0 });
      }
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // taxKey stands for lineItems, fulfillment and the address.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taxKey]);

  async function pay(e: React.FormEvent) {
    e.preventDefault();
    if (!stripe || !elements || busy) return;
    setError('');

    if (fulfillment === 'pickup' && !pickupName.trim()) {
      setError('Add the name the order should be held under.');
      return;
    }
    // The buyer sees the sales tax before paying.
    if (taxOn && tax.status !== 'ready') {
      setError(tax.status === 'error' ? 'We could not work out the sales tax. Check your address, or try again in a minute.' : 'One moment: working out the sales tax.');
      return;
    }
    setBusy(true);

    // 1. Let Stripe validate its own fields (email, address, card) before anything is created.
    const { error: submitError } = await elements.submit();
    if (submitError) {
      setBusy(false);
      return; // Stripe shows the message next to the field.
    }

    let shippingBody: unknown;
    let name = pickupName.trim();
    if (fulfillment === 'ship') {
      const address = elements.getElement(AddressElement);
      const value = address ? await address.getValue() : null;
      if (!value?.complete) {
        setBusy(false);
        setError('Add a complete shipping address.');
        return;
      }
      name = value.value.name;
      shippingBody = { name: value.value.name, phone: value.value.phone, address: value.value.address };
    }

    const payload = {
      items: lineItems,
      fulfillment,
      customer: { name, email, phone: fulfillment === 'pickup' ? pickupPhone.trim() || undefined : undefined },
      shipping: shippingBody,
      notes: notes.trim() || undefined,
    };
    const key = JSON.stringify(payload);

    // 2. Create (or reuse) the order and its PaymentIntent on the server.
    let session = lastSession.current?.key === key ? lastSession.current.session : null;
    if (!session) {
      const prev = lastSession.current?.session;
      const res = await fetch('/api/checkout/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, ...(prev ? { replaces: { orderId: prev.orderId, viewToken: prev.viewToken } } : {}) }),
      });
      if (res.status === 429) {
        setBusy(false);
        setError(rateLimitedMessage(res.headers.get('Retry-After')));
        return;
      }
      const json = (await res.json()) as ApiResponse<CheckoutSession>;
      if (!json.success || !json.data) {
        setBusy(false);
        setError(json.error ?? 'Checkout failed. Please try again.');
        return;
      }
      session = json.data;
      lastSession.current = { key, session };
    }

    // The server prices the order (and its sales tax) itself. If that differs from what this page
    // shows, show the new total and let the buyer press Pay again; the same order is reused.
    if (taxOn && session.amountCents !== totalCents) {
      setTax({ status: 'ready', cents: Math.max(0, tax.cents + session.amountCents - totalCents) });
      setBusy(false);
      setError('The sales tax changed slightly. Check the new total and press Pay again.');
      return;
    }

    const successPath = `/checkout/success/${session.orderId}?view=${encodeURIComponent(session.viewToken)}`;

    if (session.devMode || !session.clientSecret) {
      setBusy(false);
      setError('Payments are not configured on this server.');
      return;
    }

    // 3. Confirm the payment with the details Stripe already holds.
    const { error: payError } = await stripe.confirmPayment({
      elements,
      clientSecret: session.clientSecret,
      confirmParams: { return_url: `${window.location.origin}${successPath}`, receipt_email: email },
      redirect: 'if_required',
    });
    if (payError) {
      setBusy(false);
      setError(payError.message ?? 'The payment did not go through.');
      return;
    }
    router.push(successPath);
  }

  return (
    <form onSubmit={pay} className={styles.form} noValidate>
      {settings.pickupEnabled && (
        <section className={styles.section} aria-labelledby="co-delivery">
          <h2 id="co-delivery" className={styles.sectionTitle}>Delivery</h2>
          <div className={styles.choices} role="radiogroup" aria-labelledby="co-delivery">
            <label className={styles.choice}>
              <input type="radio" name="fulfillment" checked={fulfillment === 'ship'} onChange={() => setFulfillment('ship')} />
              <span><strong>Ship it</strong><small>Anywhere in the US</small></span>
            </label>
            <label className={styles.choice}>
              <input type="radio" name="fulfillment" checked={fulfillment === 'pickup'} onChange={() => setFulfillment('pickup')} />
              <span><strong>Local pickup</strong><small>Free</small></span>
            </label>
          </div>
          {fulfillment === 'pickup' && settings.pickupNote && <p className={styles.muted}>{settings.pickupNote}</p>}
        </section>
      )}

      <section className={styles.section} aria-labelledby="co-contact">
        <h2 id="co-contact" className={styles.sectionTitle}>Contact</h2>
        <p className={styles.muted}>Paid with Link before? Enter your email and confirm the code to use your saved details.</p>
        <LinkAuthenticationElement onChange={(e) => setEmail(e.value.email)} />
        {fulfillment === 'pickup' && (
          <div className={styles.two}>
            <div className={styles.field}>
              <label htmlFor="co-name" className={styles.label}>Name for pickup</label>
              <input id="co-name" className={styles.input} autoComplete="name" value={pickupName} onChange={(e) => setPickupName(e.target.value)} />
            </div>
            <div className={styles.field}>
              <label htmlFor="co-phone" className={styles.label}>Phone <span className={styles.optional}>optional</span></label>
              <input id="co-phone" className={styles.input} type="tel" autoComplete="tel" value={pickupPhone} onChange={(e) => setPickupPhone(e.target.value)} />
            </div>
          </div>
        )}
      </section>

      {fulfillment === 'ship' && (
        <section className={styles.section} aria-labelledby="co-ship">
          <h2 id="co-ship" className={styles.sectionTitle}>Shipping address</h2>
          <AddressElement
            onChange={(e) => {
              if (!taxOn) return;
              const a = e.value.address;
              setTaxAddress(e.complete ? { line1: a.line1, line2: a.line2 ?? null, city: a.city, state: a.state, postal_code: a.postal_code } : null);
            }}
            options={{
              mode: 'shipping',
              allowedCountries: ['US'],
              fields: { phone: 'always' },
              validation: { phone: { required: 'never' } },
            }}
          />
        </section>
      )}

      <section className={styles.section} aria-labelledby="co-pay">
        <h2 id="co-pay" className={styles.sectionTitle}>Payment</h2>
        <PaymentElement options={{ layout: 'tabs', wallets: { applePay: 'auto', googlePay: 'auto' } }} />
      </section>

      <section className={styles.section}>
        <div className={styles.field}>
          <label htmlFor="co-notes" className={styles.label}>Note for the maker <span className={styles.optional}>optional</span></label>
          <textarea id="co-notes" className={`${styles.input} ${styles.textarea}`} rows={3} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
      </section>

      {error && <p className={styles.error} role="alert">{error}</p>}

      <button type="submit" className={`btn ${styles.pay}`} disabled={!stripe || busy}>
        <LockSimple size={16} aria-hidden="true" /> {busy ? 'Processing…' : `Pay ${menuPrice(totalCents / 100)}`}
      </button>
      <p className={styles.fine}>Payments are processed by Stripe. {brand.name} never sees or stores your card number.</p>
    </form>
  );
}
