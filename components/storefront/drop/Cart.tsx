'use client';

import Link from 'next/link';
import { useSession } from 'next-auth/react';
import Photo from '@/components/Photo';
import { lineKey, useCart } from '@/lib/cart';
import { formatPrice } from '@/lib/utils';
import styles from './Cart.module.css';

/** The cart of a drop shop (lib/storefront.ts). CartClient prices it; `notes` are the lines under the total. */
export default function DropCart({ total, notes }: { total: number; notes: string[] }) {
  const { items, hydrated, subtotal, updateQty, removeItem } = useCart();
  const { status } = useSession();

  if (!hydrated || items.length === 0) {
    return (
      <div className={`site-container ${styles.pageEmpty}`}>
        <h1 className={`page-title ${styles.titleEmpty}`}>Your Cart</h1>
        {hydrated ? (
          <div className={styles.empty}>
            <p className={styles.emptyText}>Your cart is empty.</p>
            <Link href="/products" className="btn">Browse Products</Link>
          </div>
        ) : (
          <div className={styles.skeleton} aria-hidden="true" />
        )}
      </div>
    );
  }

  return (
    <div className={`site-container ${styles.page}`}>
      <h1 className={`page-title ${styles.title}`}>Your Cart</h1>
      <ul className={styles.list}>
        {items.map((item) => {
          const key = lineKey(item);
          const href = item.href ?? `/product/${item.slug}`;
          const size = item.optionsLabel || item.size;
          return (
            <li key={`${item.productId}-${key}`} className={styles.row}>
              <Link href={href} className={styles.thumb} tabIndex={-1} aria-hidden="true">
                {item.image && <Photo src={item.image} alt="" ratio="1 / 1" sizes="80px" />}
              </Link>
              <div className={styles.details}>
                <Link href={href} className={styles.name}>{item.name}</Link>
                {size && <p className={styles.size}>Size: {size}</p>}
                <p className={styles.each}>{formatPrice(item.price)} each</p>
                {item.finalSale && (
                  <p className={styles.size}>
                    Final sale: not returnable unless it arrives damaged, defective or wrong. See{' '}
                    <Link href="/returns" className={styles.link}>Returns</Link>.
                  </p>
                )}
                <div className={styles.qtyRow} role="group" aria-label={`Quantity of ${item.name}`}>
                  <button type="button" className={styles.qtyBtn} aria-label="Decrease quantity" onClick={() => updateQty(item.productId, key, item.qty - 1)}>−</button>
                  <output className={styles.qtyVal}>{item.qty}</output>
                  <button type="button" className={styles.qtyBtn} aria-label="Increase quantity" onClick={() => updateQty(item.productId, key, item.qty + 1)}>+</button>
                  <button type="button" className={styles.remove} onClick={() => removeItem(item.productId, key)}>Remove</button>
                </div>
              </div>
              <div className={styles.lineTotal}>{formatPrice(item.price * item.qty)}</div>
            </li>
          );
        })}
      </ul>

      <div className={styles.totals}>
        <div>
          <p className={styles.totalLabel}>{total === subtotal ? 'Subtotal' : 'Total before tax'}</p>
          <p className={styles.totalValue}>{formatPrice(total)}</p>
        </div>
        <Link href="/checkout" className="btn">Checkout</Link>
      </div>

      {/* Always there, so a discount line that appears after a quantity change is read out. */}
      <div role="status">
        {notes.map((n) => <p key={n} className={styles.note}>{n}</p>)}
      </div>

      {status === 'unauthenticated' && (
        <p className={styles.signIn}>
          Have an account?{' '}
          <Link href="/login?callbackUrl=%2Fcheckout" className={styles.link}>Sign in</Link> to see your orders in your account.
        </p>
      )}
    </div>
  );
}
