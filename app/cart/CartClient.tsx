'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Minus, Plus, X } from '@phosphor-icons/react';
import Photo from '@/components/Photo';
import { lineKey, useCart } from '@/lib/cart';
import { menuPrice } from '@/lib/format';
import { shippingFor, type Fulfillment } from '@/lib/checkout/pricing';
import type { ShopSettings } from '@/lib/catalog-types';
import { TOTAL_NOTE } from '@/lib/legal';
import styles from './cart.module.css';
import { useSite } from '@/components/SiteProvider';
import { shopWords } from '@/lib/shop-words';

export default function CartClient({ settings }: { settings: ShopSettings }) {
  const { items, hydrated, subtotal, updateQty, removeItem } = useCart();
  const words = shopWords(useSite());
  const [fulfillment, setFulfillment] = useState<Fulfillment>('ship');
  const shipping = shippingFor(subtotal, settings.pickupEnabled ? fulfillment : 'ship', settings);
  const toFree =
    fulfillment === 'ship' && settings.freeShippingOver !== null && shipping > 0 ? settings.freeShippingOver - subtotal : null;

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
                  {settings.shippingFlat === 0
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
            <div><dt>{fulfillment === 'pickup' ? 'Pickup' : 'Shipping'}</dt><dd>{shipping === 0 ? 'Free' : menuPrice(shipping)}</dd></div>
          </dl>
          {toFree !== null && toFree > 0 && (
            <p className={styles.hint}>Add {menuPrice(toFree)} more for free shipping.</p>
          )}
          <div className={styles.totalRow}>
            <span>Total</span>
            <span className={styles.total}>{menuPrice(subtotal + shipping)}</span>
          </div>

          <Link href={`/checkout?f=${settings.pickupEnabled ? fulfillment : 'ship'}`} className={`btn ${styles.checkout}`}>
            Checkout
          </Link>
          <p className={styles.note}>{TOTAL_NOTE} Secure payment by Stripe; returning Link customers pay in one tap.</p>
        </aside>
      </div>
    </div>
  );
}
