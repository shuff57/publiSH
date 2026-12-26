'use client';

import { useId, useState } from 'react';
import Link from 'next/link';
import { Check, Minus, Plus } from '@phosphor-icons/react';
import { useCart } from '@/lib/cart';
import { useSite } from '@/components/SiteProvider';
import { menuPrice } from '@/lib/format';
import Price from '@/components/Price';
import { maxOrderQty } from '@/lib/catalog-format';
import { optionName, type Piece } from '@/lib/catalog-types';
import styles from './piece.module.css';

/** The second way to ask, in the words of the first ("Ask to buy this"); null when the address does not say what it is. */
export function otherWay(href: string): string | null {
  if (href.startsWith('mailto:')) return 'Or ask us by email';
  let host = '';
  try { host = new URL(href).hostname.replace(/^www\./, ''); } catch { return null; }
  if (host === 'ig.me' || host === 'instagram.com') return 'Or ask us on Instagram';
  return ['m.me', 'facebook.com', 'messenger.com'].includes(host) ? 'Or ask us on Facebook' : null;
}

export default function PieceBuy({
  piece,
  available,
  stock,
  privateToken,
}: {
  piece: Piece;
  available: boolean;
  stock: string;
  /** Private listing (/p/<token>): the cart links back to the secret page and checkout gets the token. */
  privateToken?: string;
}) {
  const { addItem } = useCart();
  const { orderBy, contactForm } = useSite();
  const ids = useId();
  const [finish, setFinish] = useState(piece.finishes[0]?.name);
  const [size, setSize] = useState(piece.sizes[0]?.label);
  const [text, setText] = useState('');
  const [qty, setQty] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState(false);

  const sizeOpt = piece.sizes.find((s) => s.label === size);
  const finishOpt = piece.finishes.find((f) => f.name === finish);
  const perso = piece.personalization;
  const unitPrice = piece.price + (finishOpt?.priceDelta ?? 0) + (sizeOpt?.priceDelta ?? 0) + (perso && text.trim() ? perso.price : 0);
  // The owner's names for the two choices (Scent, Wick...), else Finish and Size.
  const firstName = optionName(piece.optionNames, 1);
  const secondName = optionName(piece.optionNames, 2);
  // Colour swatches when every choice has a colour; otherwise named buttons, like sizes.
  const swatches = piece.finishes.length > 0 && piece.finishes.every((f) => f.hex);
  const maxQty = maxOrderQty(piece);
  // What was chosen here starts the message (components/ContactPage.tsx).
  const wanted = new URLSearchParams(Object.entries({ piece: piece.slug, first: finish, second: size, words: perso && text.trim() }).filter((x): x is [string, string] => !!x[1]));
  const here = !!orderBy && !!contactForm && !/^(\/|tel:)/.test(orderBy.href);

  if (!available) {
    return (
      <div className={styles.buy}>
        <p className={styles.price}><Price piece={piece} format={menuPrice} /></p>
        <p className={styles.stock}>{stock}</p>
        {here ? (
          <Link href={`/custom?piece=${piece.slug}#form`} className={`btn-outline ${styles.addBtn}`}>
            Ask about this one
          </Link>
        ) : orderBy ? (
          <a href={orderBy.href} className={`btn-outline ${styles.addBtn}`} target={orderBy.href.startsWith('http') ? '_blank' : undefined} rel="noopener noreferrer">
            Ask about this one
          </a>
        ) : (
          <Link href={`/custom?piece=${piece.slug}`} className={`btn-outline ${styles.addBtn}`}>
            Ask about a bespoke piece
          </Link>
        )}
      </div>
    );
  }

  function add() {
    const name = text.trim();
    if (perso?.required && !name) {
      setError(`Add the ${perso.label.toLowerCase()} before adding this to your cart.`);
      return;
    }
    setError(null);
    const parts = [finish, sizeOpt && `${sizeOpt.label}${sizeOpt.note ? ` (${sizeOpt.note})` : ''}`, name && `“${name}”`].filter(Boolean);
    addItem({
      productId: piece.id,
      slug: piece.slug,
      name: piece.name,
      image: piece.images[0],
      price: unitPrice,
      qty,
      variant: [finish, size, name].map((v) => v ?? '').join('|'),
      optionsLabel: parts.join(', '),
      choice: { finish, size, text: name || undefined, ...(privateToken ? { token: privateToken } : {}) },
      ...(privateToken ? { href: `/p/${privateToken}` } : {}),
    });
    setAdded(true);
  }

  // Any change after adding clears the confirmation so it never describes a stale choice.
  const touch = () => { setAdded(false); setError(null); };

  return (
    // The cart needs the server: a static copy of the site (lib/static-export.ts) shows a note here instead.
    <div className={styles.buy} {...(!orderBy ? { 'data-needs-server': 'order' } : {})}>
      <p className={styles.price} aria-live="polite"><Price piece={piece} extra={unitPrice - piece.price} format={menuPrice} /></p>
      {/* Orders by message: shipping and pickup are agreed in the message, so no "Ready to ship". */}
      {!orderBy && <p className={styles.stock}>{stock}</p>}

      {swatches && (
        <fieldset className={styles.field}>
          <legend className={styles.label}>
            {firstName} <span className={styles.chosen}>{finish}{finishOpt?.priceDelta ? ` +${menuPrice(finishOpt.priceDelta)}` : ''}</span>
          </legend>
          <div className={styles.swatches}>
            {piece.finishes.map((f) => (
              <label key={f.name} className={styles.swatch} title={f.name}>
                <input
                  type="radio"
                  name={`${ids}-finish`}
                  value={f.name}
                  checked={finish === f.name}
                  onChange={() => { setFinish(f.name); touch(); }}
                />
                <span style={{ background: f.hex }} aria-hidden="true" />
                <span className="sr-only">{f.name}{f.priceDelta ? `, ${menuPrice(f.priceDelta)} more` : ''}</span>
              </label>
            ))}
          </div>
        </fieldset>
      )}

      {piece.finishes.length > 0 && !swatches && (
        <fieldset className={styles.field}>
          <legend className={styles.label}>{firstName}</legend>
          <div className={styles.sizes}>
            {piece.finishes.map((f) => (
              <label key={f.name} className={styles.size}>
                <input
                  type="radio"
                  name={`${ids}-finish`}
                  value={f.name}
                  checked={finish === f.name}
                  onChange={() => { setFinish(f.name); touch(); }}
                />
                <span>
                  {f.name}
                  {(f.priceDelta ?? 0) > 0 && <small>+{menuPrice(f.priceDelta!)}</small>}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      )}

      {piece.sizes.length > 0 && (
        <fieldset className={styles.field}>
          <legend className={styles.label}>{secondName}</legend>
          <div className={styles.sizes}>
            {piece.sizes.map((s) => (
              <label key={s.label} className={styles.size}>
                <input
                  type="radio"
                  name={`${ids}-size`}
                  value={s.label}
                  checked={size === s.label}
                  onChange={() => { setSize(s.label); touch(); }}
                />
                <span>
                  {s.label}
                  {s.note && <small>{s.note}</small>}
                  {s.priceDelta > 0 && <small>+{menuPrice(s.priceDelta)}</small>}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      )}

      {perso && (
        <div className={styles.field}>
          <label htmlFor={`${ids}-text`} className={styles.label}>
            {perso.label}
            {!perso.required && <span className={styles.chosen}>Optional{perso.price ? `, +${menuPrice(perso.price)}` : ''}</span>}
          </label>
          <input
            id={`${ids}-text`}
            className={styles.input}
            value={text}
            maxLength={perso.maxLength}
            aria-invalid={!!error}
            aria-describedby={`${ids}-count${error ? ` ${ids}-err` : ''}`}
            onChange={(e) => { setText(e.target.value); touch(); }}
          />
          <p id={`${ids}-count`} className={styles.help}>{text.length} of {perso.maxLength} characters</p>
          {error && <p id={`${ids}-err`} className={styles.error} role="alert">{error}</p>}
        </div>
      )}

      {orderBy ? (
        <div className={styles.orderWays}>
          {/* Everyone can use the site's own form (the message starts with this item); not everyone has the app. Only where
              there is a form, and not beside a number to call: that order is taken by phone. */}
          {here && <p className={styles.orderNote}><strong className="plain-only">You don’t pay now.</strong>{orderBy.note && ` ${orderBy.note}`}</p>}
          {here && (
            // Not fetched ahead: the address changes with every letter typed.
            <Link className={`btn ${styles.addBtn}`} href={`/custom?${wanted}#form`} prefetch={false}>
              Ask to buy this
            </Link>
          )}
          <a className={here ? styles.orderOther : `btn ${styles.addBtn}`} href={orderBy.href} target={orderBy.href.startsWith('http') ? '_blank' : undefined} rel="noopener noreferrer">
            {here && otherWay(orderBy.href) ? <><span className="plain-only">{otherWay(orderBy.href)}</span><span className="own-css-only">{orderBy.label}</span></> : orderBy.label}
          </a>
          {!here && orderBy.note && <p className={styles.orderNote}>{orderBy.note}</p>}
        </div>
      ) : (
      <div className={styles.actions}>
        <div className={styles.qty} role="group" aria-label="Quantity">
          <button type="button" onClick={() => { setQty((q) => Math.max(1, q - 1)); touch(); }} disabled={qty <= 1} aria-label="One fewer">
            <Minus size={14} />
          </button>
          <output aria-live="polite">{qty}</output>
          <button type="button" onClick={() => { setQty((q) => Math.min(maxQty, q + 1)); touch(); }} disabled={qty >= maxQty} aria-label="One more">
            <Plus size={14} />
          </button>
        </div>
        <button type="button" className={`btn ${styles.addBtn}`} onClick={add}>
          Add to cart
        </button>
      </div>
      )}

      {added && (
        <p className={styles.added} role="status">
          <Check size={16} aria-hidden="true" /> Added to your cart. <Link href="/cart">View cart</Link>
        </p>
      )}
    </div>
  );
}
