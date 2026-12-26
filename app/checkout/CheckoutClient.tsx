'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { loadStripe, type Stripe, type StripeElementsOptions } from '@stripe/stripe-js';
import { AddressElement, Elements, LinkAuthenticationElement, PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js';
import { ArrowLeft, LockSimple } from '@phosphor-icons/react';
import Photo from '@/components/Photo';
import { useCart } from '@/lib/cart';
import { menuPrice } from '@/lib/format';
import { shippingFor, toCents, type Fulfillment } from '@/lib/checkout/pricing';
import type { ShopSettings } from '@/lib/catalog-types';
import type { ApiResponse } from '@/lib/types';
import type { CheckoutSession, SessionBreakdown } from '@/app/api/checkout/session/route';
import { useChosenDiscount } from './useChosenDiscount';
import type { TaxPreview } from '@/app/api/checkout/tax/route';
import { CODE_TRIES_MESSAGE, rateLimitedMessage } from '@/lib/rate-limit-message';
import { CHECKOUT_TOTAL_NOTE } from '@/lib/legal';
import styles from './checkout.module.css';
import { appearanceFromPage } from '@/components/stripe-appearance';
import { useSite } from '@/components/SiteProvider';
import { dropPrice, isDropStore, quotedShipping } from '@/lib/storefront';
import { MAX_PROUD_TO_PAY_CENTS, type ArtistPickInput } from '@/lib/artist-pick-pricing';
import { CodeBox, useDiscount } from './CodeBox';
import { GiftBox, useGiftCard, type AppliedGift } from './GiftBox';
import { giftPart } from '@/lib/gift-part';
import type { AppliedDiscount } from '@/lib/checkout/discount';
import RemindBox from './RemindBox';


type ArtistCheckout = Omit<ArtistPickInput, 'extraCents'> & { title: string; slug: string; email: string };
type CheckoutLine = { productId: number; qty: number };

interface Props {
  artist?: ArtistCheckout;
  settings: ShopSettings;
  initialFulfillment: Fulfillment;
  publishableKey: string | null;
  stripeAccount?: string | null;
  /** Sales tax (Stripe Tax) is on: show it before paying. */
  taxEnabled?: boolean;
  /** Offer the unticked "Email me a reminder if I don't finish" box (lib/cart-reminders.ts). */
  remind?: boolean;
  /** Gift cards can be spent here (lib/gift-redeem.ts). */
  giftCards?: boolean;
}

/** The sales tax line: waiting for an address, being worked out, known, or failed. */
type TaxState = { status: 'off' | 'waiting' | 'loading' | 'ready' | 'error'; cents: number };

function ToCart() {
  const router = useRouter();
  useEffect(() => router.replace('/cart'), [router]);
  return null;
}

export default function CheckoutClient({ settings, initialFulfillment, publishableKey, stripeAccount, taxEnabled = false, remind = false, giftCards = false, artist }: Props) {
  const [appearance] = useState(appearanceFromPage);
  const { items, hydrated: cartHydrated, subtotal: cartSubtotal } = useCart();
  const shop = useSite();
  const [extra, setExtra] = useState('0');
  const [custom, setCustom] = useState(false);
  const extraCents = Math.round(Number(extra) * 100);
  const validExtra = /^\d+(?:\.\d{1,2})?$/.test(extra) && extraCents <= MAX_PROUD_TO_PAY_CENTS;
  const artistPick = artist ? { menuId: artist.menuId, baseCents: artist.baseCents, extraCents: validExtra ? extraCents : 0 } : undefined;
  const subtotal = artist ? artist.baseCents / 100 : cartSubtotal;
  const [fulfillment, setFulfillment] = useState<Fulfillment>(initialFulfillment);
  const [stripePromise] = useState<Promise<Stripe | null> | null>(() => (publishableKey ? loadStripe(publishableKey, stripeAccount ? { stripeAccount } : undefined) : null));
  const lineItems = useMemo(() => artist ? [] : items.map((i) => ({ productId: i.productId, qty: i.qty, ...(i.choice ?? {}) })), [artist, items]);
  const discount = useDiscount(lineItems);
  const d = artist ? null : discount.applied;
  // The one discount: an automatic rule or the code, whichever leaves the lowest total, as the server works it out
  // (lib/checkout/auto-discount.ts). Until it answers, the code alone, as before.
  const { preview: asked } = useChosenDiscount(lineItems, fulfillment, d?.pass ?? null);
  // A code with no pass (no usable AUTH_SECRET, or a pass that ran out) can't be counted by the preview, which would
  // then show the code with no discount: count the code alone instead, as before. Pay's own answer settles it.
  const chosen = d && !d.pass ? null : asked;
  // What the server charged at the last Pay, when it differed from this page (PayForm): shown as it is, so the next press
  // goes ahead even if the preview can't be asked. Cleared when the cart, delivery, code, address or email changes.
  const [server, setServer] = useState<SessionBreakdown | null>(null);
  // A drop shop's summary folds away on a phone; a code refused at Pay is explained inside it, so open it again.
  const fold = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (server?.codeError && fold.current) fold.current.open = true;
  }, [server?.codeError]);
  // Pay skipped the code (too many tries from here): take it off the order, so the page and the next Pay agree without it.
  const dropCode = discount.drop;
  const onServerTotals = useCallback(
    (b: SessionBreakdown | null) => {
      if (b?.codeError === CODE_TRIES_MESSAGE) dropCode(b.codeError);
      setServer(b);
    },
    [dropCode],
  );
  const subtotalCents = server ? server.subtotalCents : toCents(subtotal);
  const discountCents = server ? server.discountCents : chosen ? chosen.discountCents : Math.min(toCents(subtotal), d?.discountCents ?? 0);
  // Same rule as the server (lib/checkout/pricing.ts orderSums): the free-shipping threshold looks at
  // the pieces after the discount, and a free-shipping code makes it 0.
  const shipping = server ? server.shippingCents / 100 : chosen ? chosen.shippingCents / 100 : d?.freeShipping ? 0 : shippingFor((toCents(subtotal) - discountCents) / 100, fulfillment, settings);
  const quoted = quotedShipping(shop.shippingNote, settings.shippingFlat, fulfillment === 'pickup', taxEnabled);
  const discountLabel = server ? server.label : chosen ? (chosen.source === 'auto' ? chosen.label : chosen.source === 'code' ? d?.code ?? '' : '') : d?.code ?? '';
  const autoApplies = server ? server.source === 'auto' : chosen?.source === 'auto';
  const [tax, setTax] = useState<TaxState>({ status: taxEnabled ? 'waiting' : 'off', cents: 0 });
  const totalCents = subtotalCents - discountCents + toCents(shipping) + (artistPick?.extraCents ?? 0) + (tax.status === 'ready' ? tax.cents : 0);
  // A gift card pays after discounts, shipping and tax (the server works it out again, the same way).
  const gift = useGiftCard();
  const giftCents = !artist && gift.applied ? giftPart(totalCents, gift.applied.balanceCents) : 0;
  const chargeCents = totalCents - giftCents;
  // No payment key (the shop is not taking card payments yet): the page says so plainly and offers an email, and a
  // code or gift card box would only promise something that cannot be used.
  const paymentsOff = !stripePromise;
  // A drop shop's checkout is its old site's: one narrow column, a plain summary above the form, always with cents.
  const drop = isDropStore(shop) && !artist;
  const pageClass = drop ? `site-container ${styles.page} ${styles.dropPage}` : `site-container ${styles.page}`;

  const hydrated = Boolean(artist) || cartHydrated;
  if (!hydrated) {
    return (
      <div className={pageClass}>
        <h1 className={styles.title}>Checkout</h1>
        <p role="status" className={styles.muted}>Loading your order&hellip;</p>
      </div>
    );
  }

  if (!artist && items.length === 0) {
    // A drop shop has one empty-cart page, the cart.
    if (isDropStore(shop)) return <ToCart />;
    return (
      <div className={`site-container ${styles.page}`}>
        <h1 className={styles.title}>Checkout</h1>
        <p className={styles.muted}>Your cart is empty.</p>
        <Link href="/#menu" className="btn">See the menu</Link>
      </div>
    );
  }

  const orderLines = artist
    ? [`Artist’s Pick · ${artist.title}`]
    : items.map((i) => `${i.qty} × ${i.name}${i.optionsLabel ? ` (${i.optionsLabel})` : ''}`);
  const orderEmail = `mailto:${shop.supportEmail}?subject=${encodeURIComponent('I’d like to order')}&body=${encodeURIComponent(
    `Hello,\n\nI’d like to order:\n${orderLines.join('\n')}\n\nTotal shown: ${menuPrice(totalCents / 100)}\n\nThank you!`,
  )}`;

  const money = drop ? dropPrice : menuPrice;
  const summaryBody = (
    <>
      {artist ? (
        <p className={styles.lineName}>Artist’s Pick · {artist.title}</p>
      ) : drop ? <ul className={styles.dropLines}>
        {items.map((i) => (
          <li key={`${i.productId}-${i.variant ?? i.size ?? ''}`}>
            <span>{i.name}{i.optionsLabel ? ` (${i.optionsLabel})` : ''} × {i.qty}</span>
            <span>{money(i.price * i.qty)}</span>
          </li>
        ))}
      </ul> : <ul className={styles.lines}>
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
      </ul>}
      {artist ? (
        <fieldset className={styles.proud}>
          <legend className={styles.label}>Proud to Pay</legend>
          <p className={styles.muted}>Add a little extra for the artist if you’d like.</p>
          <div className={styles.proudChoices}>
            {['0', '5', '10'].map((amount) => (
              <button key={amount} type="button" className="btn-outline" aria-pressed={!custom && extra === amount}
                onClick={() => { setCustom(false); setExtra(amount); }}>
                {amount === '0' ? 'Base price' : `+$${amount}`}
              </button>
            ))}
            <button type="button" className="btn-outline" aria-pressed={custom} onClick={() => setCustom(true)}>Custom</button>
          </div>
          {custom && (
            <div className={styles.field}>
              <label htmlFor="proud-extra" className={styles.label}>Extra for the artist ($)</label>
              <input id="proud-extra" className={styles.input} inputMode="decimal" maxLength={6}
                value={extra} aria-invalid={!validExtra} onChange={(e) => setExtra(e.target.value)} />
              {!validExtra && <p className={styles.muted}>Enter an amount from $0 to $999, with up to two decimal places.</p>}
            </div>
          )}
        </fieldset>
      ) : paymentsOff ? null : (
        <>
      <CodeBox d={discount} />
      {giftCards && <GiftBox g={gift} paysCents={giftCents} />}
      {server?.codeError && (
        <p className={styles.muted} role="alert" style={{ marginTop: 8 }}>
          Your code couldn’t be used: {server.codeError}{server.source === 'auto' ? ` “${server.label}” applies instead.` : ''}
        </p>
      )}
      {chosen?.codeLost && (
        <p className={styles.muted} role="status" style={{ marginTop: 8 }}>
          Your code saves less than {chosen.source === 'auto' ? `“${chosen.label}”` : 'paying without it'}, so {chosen.source === 'auto' ? 'that applies' : 'it isn’t used'} instead. Only one discount applies to an order.
        </p>
      )}
        </>
      )}
      <dl className={styles.sums}>
        {(!drop || totalCents !== subtotalCents || discountCents > 0) && <div><dt>Subtotal</dt><dd>{money(subtotalCents / 100)}</dd></div>}
        {artist && <div><dt>Proud to Pay</dt><dd>{money((artistPick?.extraCents ?? 0) / 100)}</dd></div>}
        {discountCents > 0 && (
          <div>
            <dt>Discount <span translate={autoApplies ? undefined : 'no'}>({discountLabel})</span></dt>
            <dd>−{money(discountCents / 100)}</dd>
          </div>
        )}
        {!quoted && <div><dt>{fulfillment === 'pickup' ? 'Local pickup' : 'Shipping'}</dt><dd>{shipping === 0 ? 'Free' : money(shipping)}</dd></div>}
        {tax.status !== 'off' && (
          <div aria-live="polite">
            <dt>Sales tax</dt>
            <dd>
              {tax.status === 'ready'
                ? tax.cents === 0 ? 'None' : money(tax.cents / 100)
                : tax.status === 'loading'
                  ? 'Working it out\u2026'
                  : tax.status === 'error'
                    ? 'Not available yet'
                    : 'After your address'}
            </dd>
          </div>
        )}
        <div className={styles.total}><dt>{artist && !['off', 'ready'].includes(tax.status) ? 'Before tax' : 'Total'}</dt><dd>{money(totalCents / 100)}</dd></div>
        {giftCents > 0 && (
          <>
            <div>
              <dt>Gift card <span translate="no">(••{gift.applied!.last4})</span></dt>
              <dd>−{money(giftCents / 100)}</dd>
            </div>
            <div className={styles.total}><dt>To pay</dt><dd>{chargeCents === 0 ? 'Nothing' : money(chargeCents / 100)}</dd></div>
          </>
        )}
      </dl>
      {quoted && <p className={styles.muted} style={{ marginTop: 10 }}>{quoted}</p>}
      {discountCents > 0 && settings.freeShippingOver !== null && fulfillment === 'ship' && (
        <p className={styles.muted} style={{ marginTop: 10 }}>Free shipping over {money(settings.freeShippingOver)} counts your order after its discount.</p>
      )}
      {/* A shop that quotes shipping has already said what its total leaves out. */}
      {!(drop && quoted) && <p className={styles.fine} style={{ marginTop: 14, textAlign: 'left' }}>{CHECKOUT_TOTAL_NOTE}</p>}
    </>
  );
  const summary = drop ? (
    // A phone's header folds the summary away, so it names what is left to pay.
    <aside className={styles.dropAside} aria-label="Order summary">
      <details ref={fold} className={styles.dropSummary} open>
        <summary className={styles.dropToggle}>
          <span>Order summary</span>
          {/* The arrow sits beside the amount, not in it, so it takes the header's type as the old shop's did. */}
          <span>
            <span className={styles.dropToggleAmount}>{giftCents > 0 && chargeCents === 0 ? 'Nothing' : money(chargeCents / 100)}</span>
            <span className={styles.dropChevron} aria-hidden="true">▾</span>
          </span>
        </summary>
        <div className={styles.dropBox}>
          <h2 className={styles.dropTitle}>Order summary</h2>
          {summaryBody}
        </div>
      </details>
    </aside>
  ) : (
    <aside className={styles.summary} aria-label="Order summary">
      <h2 className={styles.summaryTitle}>Your order</h2>
      {summaryBody}
    </aside>
  );

  // Deferred PaymentIntent: Stripe's fields collect everything first; the order and the
  // PaymentIntent are created on the server, for the exact amount, when the buyer presses Pay.
  const options: StripeElementsOptions = {
    mode: 'payment',
    amount: Math.max(chargeCents, 50),
    currency: 'usd',
    ...(stripeAccount ? {} : { paymentMethodTypes: ['card', 'link'] }),
    appearance,
  };

  return (
    <div className={pageClass}>
      <Link href={artist ? `/menus/${artist.slug}/artist-pick` : "/cart"} className={styles.back}>
        <ArrowLeft size={14} weight="light" aria-hidden="true" /> {artist ? artist.title : "Cart"}
      </Link>
      <h1 className={styles.title}>{artist ? "Artist’s Pick" : "Checkout"}</h1>
      <div className={styles.grid}>
        <div className={`${styles.formCol} ${paymentsOff ? styles.formColFirst : ''}`}>
          {stripePromise ? (
            <Elements stripe={stripePromise} options={options}>
              <PayForm
                fulfillment={fulfillment}
                setFulfillment={setFulfillment}
                settings={settings}
                totalCents={totalCents}
                gift={gift.applied}
                giftCents={giftCents}
                onGiftChanged={gift.setApplied}
                tax={tax}
                setTax={setTax}
                discount={d}
                onServerTotals={onServerTotals}
                remind={!artist && remind}
                lineItems={lineItems}
                artistPick={artistPick}
                artistEmail={artist?.email}
                extraValid={!artist || validExtra}
              />
            </Elements>
          ) : (
            <section className={styles.paused} aria-labelledby="pay-paused-title">
              <h2 id="pay-paused-title" className={styles.pausedTitle}>Card payment isn’t open yet</h2>
              <p className={styles.pausedText}>Nothing has been charged. Email us and we’ll arrange your order with you.</p>
              <a className="btn" href={orderEmail}>Email us to order</a>
              <p className={styles.pausedAlt}>Or write to {shop.supportEmail}.</p>
            </section>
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
  discount,
  onServerTotals,
  remind = false,
  gift,
  giftCents,
  onGiftChanged,
  lineItems,
  artistPick,
  artistEmail,
  extraValid,
}: {
  fulfillment: Fulfillment;
  setFulfillment: (f: Fulfillment) => void;
  settings: ShopSettings;
  totalCents: number;
  /** A gift card checked for this page (GiftBox.tsx); checked again, and held, on Pay. */
  gift: AppliedGift | null;
  giftCents: number;
  onGiftChanged: (g: AppliedGift | null) => void;
  tax: TaxState;
  setTax: (t: TaxState) => void;
  /** A code the server has checked for this cart (CodeBox.tsx); checked again on Pay. */
  discount: AppliedDiscount | null;
  /** The server's own breakdown when its total at Pay differed from this page's (null: back to this page's own). */
  onServerTotals?: (b: SessionBreakdown | null) => void;
  remind?: boolean;
  lineItems: CheckoutLine[];
  artistPick?: ArtistPickInput;
  artistEmail?: string;
  extraValid: boolean;
}) {
  const stripe = useStripe();
  const elements = useElements();
  const router = useRouter();
  const brand = useSite();
  const [email, setEmail] = useState(artistEmail ?? '');
  const [pickupName, setPickupName] = useState('');
  const [pickupPhone, setPickupPhone] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // The last order this page started. Reused if nothing changed; replaced (and its held
  // stock released) if the cart, delivery or address changed before payment succeeded.
  const lastSession = useRef<{ key: string; session: CheckoutSession } | null>(null);
  const retryKey = artistPick && artistEmail ? `artist-pick:${artistPick.menuId}:${artistEmail}` : null;

  // Keep the amount Stripe shows (wallet sheets, Link) in step with what the bank card pays.
  const chargeCents = totalCents - giftCents;
  const giftPaysAll = !!gift && chargeCents === 0;
  useEffect(() => {
    elements?.update({ amount: Math.max(chargeCents, 50) });
  }, [elements, chargeCents]);

  // ── Sales tax preview (only when tax is on) ──────────────────────────
  // Shipped orders are taxed at the delivery address once it is complete; pickup orders at the shop.
  const [taxAddress, setTaxAddress] = useState<Record<string, string | null> | null>(null);

  // The server's figures from an earlier Pay stand until something Pay sends that can change the price does: the cart,
  // delivery, code, address or email (a code can be once per customer). The name, phone and note can't, so typing one
  // keeps them. When they go, so does the server's tax: the page's own preview comes back with its own discount.
  const serverKey = JSON.stringify({ lineItems, fulfillment, c: discount?.code ?? null, a: taxAddress, email });
  const taxBeforeServer = useRef<TaxState | null>(null);
  // The server's figures on screen now (null: the page's own).
  const serverShown = useRef<SessionBreakdown | null>(null);
  useEffect(() => {
    onServerTotals?.(null);
    if (serverShown.current) {
      serverShown.current = null;
      setError(''); // "The total changed" was about those figures.
    }
    if (taxBeforeServer.current) {
      setTax(taxBeforeServer.current);
      taxBeforeServer.current = null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverKey, onServerTotals]);
  const taxOn = tax.status !== 'off';
  const code = discount?.code ?? null;
  // The previews take the code check's pass, never the code (lib/checkout/code-token.ts); Pay sends the code itself.
  const codePassValue = (discount as { pass?: string | null } | null)?.pass ?? null;
  const taxKey = taxOn ? JSON.stringify({ lineItems, fulfillment, a: fulfillment === 'ship' ? taxAddress : null, code, codePassValue, artistPick }) : '';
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
          body: JSON.stringify({ items: lineItems, fulfillment, address: fulfillment === 'ship' ? taxAddress : undefined, artistPick, ...(codePassValue ? { codePass: codePassValue } : {}) }),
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
    if (!stripe || !elements || busy || !extraValid) return;
    setError('');

    if (fulfillment === 'pickup' && !pickupName.trim()) {
      setError('Add the name the order should be held under.');
      return;
    }
    // The buyer sees the sales tax before paying. If the preview failed (a limit, the network), Pay goes ahead: the
    // server works out the tax itself, and a total this page didn't show is shown before anything is charged.
    if (taxOn && tax.status !== 'ready' && tax.status !== 'error') {
      setError('One moment: working out the sales tax.');
      return;
    }
    setBusy(true);

    // 1. Let Stripe validate its own fields (email, address, card) before anything is created. A gift card paying it
    // all needs no card: only the email (and the address when shipping) are checked.
    if (giftPaysAll) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
        setBusy(false);
        setError('Add your email.');
        return;
      }
    } else {
      const { error: submitError } = await elements.submit();
      if (submitError) {
        setBusy(false);
        return; // Stripe shows the message next to the field.
      }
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
      artistPick,
      fulfillment,
      customer: { name, email, phone: fulfillment === 'pickup' ? pickupPhone.trim() || undefined : undefined },
      shipping: shippingBody,
      notes: notes.trim() || undefined,
      // With the code check's pass, Pay checking the code again costs no try (app/api/checkout/session).
      ...(code ? { discountCode: code, ...(codePassValue ? { codePass: codePassValue } : {}) } : {}),
      ...(gift ? { giftCode: gift.code } : {}),
      // Showing the gift card paying all of it: the total shown goes too, and only then may the server let the card pay it
      // all. Showing the card paying part (or the tax line with no figure, its preview failed), nothing goes, so a card
      // that turns out to cover everything (money landed on it since it was checked) comes back unpaid, its figures shown.
      ...(gift && chargeCents === 0 && !(taxOn && tax.status === 'error') ? { shownCents: totalCents } : {}),
    };
    // The order is reused for the same cart, delivery, code and card (the total shown isn't part of that). One that came
    // back without a payment to confirm (a gift card's total that differed from the page's) is never reused: the next
    // press asks the server again, which replaces it.
    const { shownCents: _shown, ...keyed } = payload;
    void _shown;
    const key = JSON.stringify(keyed);

    // 2. Create (or reuse) the order and its PaymentIntent on the server.
    const prior = lastSession.current;
    let session = prior?.key === key && (prior.session.clientSecret || prior.session.devMode) ? prior.session : null;
    if (!session) {
      let prev: Pick<CheckoutSession, 'orderId' | 'viewToken'> | null = lastSession.current?.session ?? null;
      if (!prev && retryKey) {
        try { prev = JSON.parse(sessionStorage.getItem(retryKey) ?? 'null'); } catch { /* Storage is optional. */ }
      }
      const res = await fetch('/api/checkout/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, ...(prev ? { replaces: { orderId: prev.orderId, viewToken: prev.viewToken } } : {}) }),
      }).catch(() => null);
      if (!res) {
        setBusy(false);
        setError('Checkout could not connect. Check your connection and try again.');
        return;
      }
      if (res.status === 429) {
        setBusy(false);
        setError(rateLimitedMessage(res.headers.get('Retry-After')));
        return;
      }
      const json = (await res.json().catch(() => ({}))) as ApiResponse<CheckoutSession>;
      if (!json.success || !json.data) {
        setBusy(false);
        setError(json.error ?? 'Checkout failed. Please try again.');
        return;
      }
      session = json.data;
      lastSession.current = { key, session };
      if (retryKey) {
        try { sessionStorage.setItem(retryKey, JSON.stringify({ orderId: session.orderId, viewToken: session.viewToken })); } catch { /* Storage is optional. */ }
      }
    }

    const successPath = `/checkout/success/${session.orderId}?view=${encodeURIComponent(session.viewToken)}`;

    // The gift card paid it all: the order is paid already (by the card alone; nothing goes to the bank card).
    if (session.paidByGiftCard) {
      router.push(successPath);
      return;
    }

    // The server prices the order (its discount, shipping and tax) itself, and the gift card's part from that total. If
    // that differs from what this page shows, show the server's own figures (the gift card's part with them) and let the
    // buyer press Pay again: the same order is reused, and its total now matches. Never charge a total the buyer hasn't
    // seen; never get stuck when a preview can't be asked. Shown too when:
    // - the server's figures from an earlier Pay are on screen and this order's differ (a new order after the note
    //   changed: its discount's name, not only its total, must be the one on screen);
    // - the tax preview failed, so the tax line hasn't shown a figure yet (even a total that matches, e.g. $0 tax).
    const shown = serverShown.current;
    const differs =
      session.amountCents !== totalCents ||
      (shown !== null && JSON.stringify(session.breakdown) !== JSON.stringify(shown)) ||
      (taxOn && tax.status === 'error');
    if (differs) {
      onServerTotals?.(session.breakdown);
      serverShown.current = session.breakdown;
      // The card's balance as the server read it (not its part of this total), so the page works the part out as it does.
      if (gift && session.giftBalanceCents !== undefined && session.giftBalanceCents !== gift.balanceCents) onGiftChanged({ ...gift, balanceCents: session.giftBalanceCents });
      if (taxOn) {
        taxBeforeServer.current ??= tax;
        setTax({ status: 'ready', cents: session.breakdown.taxCents });
      }
      setBusy(false);
      setError(session.amountCents !== totalCents ? 'The total changed. Check the new total and press Pay again.' : 'Check the total, with the sales tax and discount shown, and press Pay again.');
      return;
    }
    // The gift card's balance changed since it was checked: show what it pays now, and ask for Pay again (the same
    // order is reused, its hold kept).
    if (gift && (session.giftCents ?? 0) !== giftCents) {
      onGiftChanged({ ...gift, balanceCents: session.giftBalanceCents ?? session.giftCents ?? 0 });
      setBusy(false);
      setError('Your gift card covers a little less than shown. Check the new amount and press Pay again.');
      return;
    }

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
      // Stripe answers payment_intent_unexpected_state for a payment that can't be confirmed again, whatever its state:
      // only one it CANCELLED (its reservation ended after 35 minutes, lib/shop-fee.ts) starts a new order on the next
      // press. One already paid or being paid goes to the confirmation page: never a second charge.
      if (payError.code === 'payment_intent_unexpected_state') {
        const state = payError.payment_intent?.status;
        if (state === 'succeeded' || state === 'processing' || state === 'requires_capture') {
          router.push(successPath);
          return;
        }
        if (state === 'canceled' && lastSession.current) {
          lastSession.current = { key: '', session: lastSession.current.session };
          setBusy(false);
          setError('This checkout was open too long, so it was stopped and nothing was charged. Press Pay to start again.');
          return;
        }
      }
      setBusy(false);
      setError(payError.message ?? 'The payment did not go through.');
      return;
    }
    if (retryKey) {
      try { sessionStorage.removeItem(retryKey); } catch { /* Storage is optional. */ }
    }
    router.push(successPath);
  }

  return (
    <form onSubmit={pay} className={styles.form} noValidate>
      {artistPick && (
        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>What are you drawn to?</h2>
          <p className={styles.muted}>Tell the artist about favorite colors, textures, or pieces you already own.</p>
          <div className={styles.field}>
            <label htmlFor="co-notes" className={styles.label}>Taste note <span className={styles.optional}>optional</span></label>
            <textarea id="co-notes" className={`${styles.input} ${styles.textarea}`} maxLength={1000}
              placeholder="Earthy colors, darker glazes, uneven edges…" value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
        </section>
      )}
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
        <LinkAuthenticationElement options={artistEmail ? { defaultValues: { email: artistEmail } } : undefined} onChange={(e) => setEmail(e.value.email)} />
        {remind && <RemindBox email={email} items={lineItems} />}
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

      <section className={styles.section} aria-labelledby="co-pay" hidden={giftPaysAll}>
        <h2 id="co-pay" className={styles.sectionTitle}>Payment</h2>
        <PaymentElement options={{ layout: 'tabs', wallets: { applePay: 'auto', googlePay: 'auto' } }} />
      </section>
      {giftPaysAll && <p className={styles.muted}>Your gift card pays for all of it: no card needed.</p>}

      {!artistPick && <section className={styles.section}>
        <div className={styles.field}>
          <label htmlFor="co-notes" className={styles.label}>{isDropStore(brand) ? 'Notes' : 'Note for the maker'} <span className={styles.optional}>optional</span></label>
          <textarea id="co-notes" className={`${styles.input} ${styles.textarea}`} rows={3} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
      </section>}
      {artistPick && <p className={styles.muted}>Payment places your order now. The artist chooses your piece and includes a note in the package.</p>}

      {error && <p className={styles.error} role="alert">{error}</p>}

      <button type="submit" className={`btn ${styles.pay}`} disabled={!stripe || busy || !extraValid || Boolean(artistPick && taxOn && tax.status !== "ready")}>
        <LockSimple size={16} aria-hidden="true" /> {busy ? 'Processing…' : artistPick && taxOn && tax.status !== 'ready'
          ? 'Waiting for the final total'
          : giftPaysAll ? 'Place order' : `Pay ${(isDropStore(brand) && !artistPick ? dropPrice : menuPrice)(chargeCents / 100)}`}
      </button>
      <p className={styles.fine}>Payments are processed by Stripe. {brand.name} never sees or stores your card number.</p>
    </form>
  );
}
