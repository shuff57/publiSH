'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Minus, Plus, X } from '@phosphor-icons/react';
import Photo from '@/components/Photo';
import { lineKey, useCart } from '@/lib/cart';
import { menuPrice } from '@/lib/format';
import { formatPrice } from '@/lib/utils';
import type { Fulfillment } from '@/lib/checkout/pricing';
import type { ShopSettings } from '@/lib/catalog-types';
import { CART_TOTAL_NOTE, cartPaymentLine } from '@/lib/legal';
import { cartQuote, ONE_DISCOUNT_NOTE, type PublicOffer } from '@/lib/checkout/offers';
import styles from './cart.module.css';
import { useSite } from '@/components/SiteProvider';
import { isDropStore, quotedShipping } from '@/lib/storefront';
import DropCart from '@/components/storefront/drop/Cart';
import { shopWords } from '@/lib/shop-words';

export default function CartClient({ settings, offers = [], firstOrder = null, paymentsOpen = true, taxEnabled = false }: {
  settings: ShopSettings;
  offers?: PublicOffer[];
  firstOrder?: string | null;
  /** False means email ordering. Null means the payment check failed. */
  paymentsOpen?: boolean | null;
  /** Checkout charges sales tax. */
  taxEnabled?: boolean;
}) {
  const { items, hydrated, subtotal, updateQty, removeItem } = useCart();
  const shop = useSite();
  const words = shopWords(shop);
  const [fulfillment, setFulfillment] = useState<Fulfillment>('ship');
  // The cart priced as checkout prices it (lib/checkout/offers.ts, through checkout's own chooser): its automatic
  // discount, and shipping counted after that discount, as checkout counts free shipping; and the nudges.
  // Private listings (/p/ links carry a token) count for no automatic discount.
  const quote = cartQuote(offers, items.map((i) => ({ productId: i.productId, price: i.price, qty: i.qty, private: !!i.choice?.token })), settings.pickupEnabled ? fulfillment : 'ship', settings);
  const nudges = quote.nudges;
  const discount = quote.discountCents / 100;
  const shipping = quote.shippingCents / 100;
  const quoted = quotedShipping(shop.shippingNote, settings.shippingFlat, fulfillment === 'pickup', taxEnabled);
  const toFree = quote.toFreeCents === null ? null : quote.toFreeCents / 100;

  // A drop shop shows its own cart, priced by the same quote.
  if (isDropStore(shop)) {
    const notes = [
      discount > 0 ? `Discount (${quote.discountLabel}): −${formatPrice(discount)}` : null,
      quoted ?? (shipping > 0 ? `Includes ${formatPrice(shipping)} shipping.` : null),
      taxEnabled && paymentsOpen ? 'Sales tax is added at checkout.' : null,
      toFree !== null && toFree > 0 ? `Add ${menuPrice(toFree)} more for free shipping.` : null,
      ...nudges,
      nudges.length > 0 ? ONE_DISCOUNT_NOTE : null,
      firstOrder,
      paymentsOpen ? null : paymentsOpen === null ? 'We couldn’t confirm whether card payments are available. Check again at checkout.' : cartPaymentLine(paymentsOpen),
    ].filter((n): n is string => Boolean(n));
    return <DropCart total={(quote.subtotalCents - quote.discountCents + quote.shippingCents) / 100} notes={notes} />;
  }

  if (!hydrated) {
    return (
      <div className={`site-container ${styles.page}`}>
        <h1 className={styles.title}>Your cart</h1>
        <div className={styles.skeleton} aria-hidden="true" />
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className={`site-container ${styles.page} ${styles.empty}`}>
        <h1 className={styles.title}>Your cart is empty</h1>
        <p className={styles.emptyText}>{words.cartEmpty}</p>
        <Link href={words.backHref} className="btn">{words.backHome.replace(/^Back to/, 'See')}</Link>
      </div>
    );
  }

  return (
    <div className={`site-container ${styles.page}`}>
      <h1 className={styles.title}>Your cart</h1>

      <div className={styles.grid}>
        <ul className={styles.lines}>
          {items.map((item) => {
            const key = lineKey(item);
            return (
              <li key={`${item.productId}-${key}`} className={styles.line}>
                <Link href={item.href ?? `/piece/${item.slug}`} className={styles.thumb} tabIndex={-1} aria-hidden="true">
                  {item.image && <Photo src={item.image} alt="" ratio="4 / 5" sizes="120px" />}
                </Link>
                <div className={styles.lineInfo}>
                  <Link href={item.href ?? `/piece/${item.slug}`} className={styles.lineName}>{item.name}</Link>
                  {item.optionsLabel && <p className={styles.lineOpts}>{item.optionsLabel}</p>}
                  <div className={styles.lineControls}>
                    <div className={styles.qty} role="group" aria-label={`Quantity of ${item.name}`}>
                      <button type="button" aria-label="One fewer" onClick={() => updateQty(item.productId, key, item.qty - 1)}>
                        <Minus size={13} />
                      </button>
                      <output>{item.qty}</output>
                      <button type="button" aria-label="One more" onClick={() => updateQty(item.productId, key, item.qty + 1)}>
                        <Plus size={13} />
                      </button>
                    </div>
                    <button type="button" className={styles.remove} onClick={() => removeItem(item.productId, key)}>
                      <X size={13} aria-hidden="true" /> Remove
                    </button>
                  </div>
                </div>
                <p className={styles.linePrice}>{menuPrice(item.price * item.qty)}</p>
              </li>
            );
          })}
        </ul>

        <aside className={styles.summary} aria-label="Order summary">
          <fieldset className={styles.fulfil}>
            <legend className={styles.label}>Delivery</legend>
            <label className={styles.option}>
              <input type="radio" name="fulfillment" checked={fulfillment === 'ship'} onChange={() => setFulfillment('ship')} />
              <span>
                <strong>Ship it</strong>
                <small>
                  Anywhere in the US.{' '}
                  {quoted
                    ? null
                    : settings.shippingFlat === 0
                    ? 'Free.'
                    : `${menuPrice(settings.shippingFlat)}${settings.freeShippingOver !== null ? `, free over ${menuPrice(settings.freeShippingOver)}` : ''}.`}
                </small>
              </span>
            </label>
{settings.pickupEnabled && (
            <label className={styles.option}>
              <input type="radio" name="fulfillment" checked={fulfillment === 'pickup'} onChange={() => setFulfillment('pickup')} />
              <span>
                <strong>Local pickup</strong>
                <small>{settings.pickupNote || 'Free.'}</small>
              </span>
            </label>
            )}
          </fieldset>

          <dl className={styles.sums}>
            <div><dt>Subtotal</dt><dd>{menuPrice(subtotal)}</dd></div>
            {discount > 0 && <div><dt>Discount ({quote.discountLabel})</dt><dd>−{menuPrice(discount)}</dd></div>}
            {!quoted && <div><dt>{fulfillment === 'pickup' ? 'Pickup' : 'Shipping'}</dt><dd>{shipping === 0 ? 'Free' : menuPrice(shipping)}</dd></div>}
          </dl>
          {quoted && <p className={styles.hint}>{quoted}</p>}
          {toFree !== null && toFree > 0 && (
            <p className={styles.hint}>Add {menuPrice(toFree)} more for free shipping{discount > 0 ? ' (it counts your order after its discount)' : ''}.</p>
          )}
          {/* The shop's automatic discounts (lib/checkout/offers.ts): what applies, and what a little more would unlock. The
              live region is always there, so the first nudge is read out when it appears. */}
          <div className={nudges.length > 0 ? styles.hint : undefined} role="status">
            {nudges.length > 0 && (
              <>
                {nudges.map((n) => <p key={n} style={{ margin: 0 }}>{n}</p>)}
                <p style={{ margin: '4px 0 0', opacity: 0.8 }}>{ONE_DISCOUNT_NOTE}</p>
              </>
            )}
          </div>
          {/* The first-order discount (lib/checkout/first-order.ts): the same line for every visitor, given back after paying. */}
          {firstOrder && <p className={styles.hint}>{firstOrder}</p>}
          <div className={styles.totalRow}>
            <span>Total before tax</span>
            <span className={styles.total}>{menuPrice((quote.subtotalCents - quote.discountCents + quote.shippingCents) / 100)}</span>
          </div>

          {!paymentsOpen && (
            <p className={styles.paymentNote} id="cart-payment-note">
              {paymentsOpen === null ? 'We couldn’t confirm whether card payments are available. Check again at checkout.' : cartPaymentLine(paymentsOpen)}
            </p>
          )}
          <Link href={`/checkout?f=${settings.pickupEnabled ? fulfillment : 'ship'}`} className={`btn ${styles.checkout}`}
            aria-describedby={paymentsOpen ? undefined : 'cart-payment-note'}>
            Checkout
          </Link>
          {paymentsOpen && <p className={styles.note}>{CART_TOTAL_NOTE} {cartPaymentLine(paymentsOpen)}</p>}
        </aside>
      </div>
    </div>
  );
}
