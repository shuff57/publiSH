'use client';

// A drop shop's buy box: size, quantity, Add to cart, a short toast, and the same again in a bar on phones once the
// button is scrolled away. Pieces with finishes or personalization use the platform's own box (PieceBuy).
import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import Link from '@/components/SiteLink';
import { useCart } from '@/lib/cart';
import { madeToOrderLine, maxOrderQty } from '@/lib/catalog-format';
import { optionName, type Piece, type SizeOption } from '@/lib/catalog-types';
import { dropPrice } from '@/lib/storefront';
import Price from '@/components/Price';
import styles from './AddToCart.module.css';
import sticky from './StickyAddToCart.module.css';

/** What a size says about itself wherever it is named: "Large (9 cm)". */
const sizeWords = (s: SizeOption) => `${s.label}${s.note ? ` (${s.note})` : ''}`;

export default function AddToCart({ piece, available }: { piece: Piece; available: boolean }) {
  const { addItem } = useCart();
  const sizeRef = useRef<HTMLSelectElement>(null);
  const toastRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState('');
  // What is typed in the box, which may be empty or half typed; `qty` is what it comes to.
  const [typed, setTyped] = useState('1');
  const [error, setError] = useState('');
  const [added, setAdded] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  // Counts completed adds so a second add while the toast is open restarts its timer.
  const [addCount, setAddCount] = useState(0);
  const [barUp, setBarUp] = useState(false);

  const max = maxOrderQty(piece);
  const needsSize = piece.sizes.length > 0;
  const qty = Math.max(1, Math.min(max, parseInt(typed, 10) || 1));
  const picked = piece.sizes.find((s) => s.label === size);
  const unitPrice = piece.price + (picked?.priceDelta ?? 0);
  // The owner's word for the choice ("Wick"), else Size.
  const sizeName = optionName(piece.optionNames, 2);
  const sizeWord = sizeName === 'Size' ? 'size' : sizeName;

  // The toast goes by itself, but never from under a keyboard user who is on its buttons.
  useEffect(() => {
    if (!added) return;
    document.body.dataset.cartToast = 'true';
    let t: ReturnType<typeof setTimeout>;
    const schedule = (ms: number) => {
      t = setTimeout(() => {
        if (toastRef.current?.contains(document.activeElement)) return schedule(2000);
        setAdded(false);
        setAnnouncement('');
      }, ms);
    };
    schedule(6000);
    return () => {
      clearTimeout(t);
      delete document.body.dataset.cartToast;
    };
  }, [added, addCount]);

  useEffect(() => {
    const el = sentinelRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(([entry]) => setBarUp(!entry.isIntersecting), { rootMargin: '0px 0px -64px 0px' });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // While the bar is up the view-cart bar gives way and the page keeps room for it.
  useEffect(() => {
    if (!barUp) return;
    document.body.dataset.mobileChrome = 'cta';
    document.body.classList.add('has-sticky-cta');
    return () => {
      delete document.body.dataset.mobileChrome;
      document.body.classList.remove('has-sticky-cta');
    };
  }, [barUp]);

  function add() {
    if (!available) return;
    if (needsSize && !size) {
      setError(`Please select ${/^[aeio]/i.test(sizeWord) ? 'an' : 'a'} ${sizeWord}.`);
      sizeRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      sizeRef.current?.focus();
      return;
    }
    setError('');
    const chosen = needsSize ? size : undefined;
    setTyped(String(qty));
    addItem({
      productId: piece.id,
      slug: piece.slug,
      name: piece.name,
      image: piece.images[0],
      price: unitPrice,
      qty,
      // The same line shape as PieceBuy, so checkout prices and checks it the same way.
      variant: ['', chosen ?? '', ''].join('|'),
      optionsLabel: picked ? sizeWords(picked) : '',
      choice: { finish: undefined, size: chosen, text: undefined },
    });
    setAdded(true);
    setAddCount((n) => n + 1);
    setAnnouncement(`${qty > 1 ? `${qty} × ` : ''}${piece.name}${chosen ? `, ${sizeWord} ${chosen}` : ''} added to cart.`);
  }

  return (
    <div data-needs-server="order">
      {!available ? (
        <>
          <p className={styles.soldOutLabel}>Sold Out</p>
          <button type="button" className={`btn ${styles.btnFull} ${styles.btnDisabled}`} disabled>Add to Cart</button>
        </>
      ) : (
        <>
          {needsSize && (
            <div className="form-row--tight">
              <label htmlFor="size-select" className="form-label">{sizeName}</label>
              <select id="size-select" ref={sizeRef} className={`form-input ${styles.sizeSelect}`} value={size} onChange={(e) => setSize(e.target.value)}>
                <option value="">Select {sizeWord}</option>
                {piece.sizes.map((s) => (
                  <option key={s.label} value={s.label}>{`${sizeWords(s)}${s.priceDelta > 0 ? `, +${dropPrice(s.priceDelta)}` : ''}`}</option>
                ))}
              </select>
              {/* Always there, so a screen reader hears the new price. */}
              <p className={styles.sizePrice} aria-live="polite">{picked && picked.priceDelta > 0 ? <>Price: <Price piece={piece} extra={picked.priceDelta} format={dropPrice} /></> : ''}</p>
            </div>
          )}
          <div className="form-row">
            <label htmlFor="qty-input" className="form-label">Qty</label>
            <input
              id="qty-input"
              type="number"
              min={1}
              max={max}
              value={typed}
              onChange={(e) => {
                // Never more than there are; empty is fine until the box is left, so a new number can be typed.
                setTyped(parseInt(e.target.value, 10) > max ? String(max) : e.target.value);
              }}
              onBlur={() => setTyped(String(qty))}
              className={`form-input ${styles.qtyInput}`}
            />
            {piece.stock.kind !== 'made-to-order' && max <= 5 && <p className={styles.lowStock}>Only {max} left in stock.</p>}
            {piece.stock.kind === 'made-to-order' && <p className={styles.leadTime}>{madeToOrderLine(piece.stock.leadDays)}</p>}
          </div>
          {error && <p role="alert" className="form-error">{error}</p>}
          <button type="button" className={`btn ${styles.btnFull}`} onClick={add} data-track="add_to_cart">Add to Cart</button>
          {piece.note && <p className={styles.note}>{piece.note}</p>}
        </>
      )}

      {/* Always there so a screen reader hears the change; the toast itself is not a live region. */}
      <p role="status" aria-live="polite" className="sr-only">{announcement}</p>
      {added && (
        <div className={styles.toast} ref={toastRef}>
          <p className={styles.toastText} aria-hidden="true">Added to cart</p>
          <div className={styles.toastActions}>
            <Link href="/cart" className={`btn ${styles.toastBtn}`}>View cart</Link>
            <button type="button" className={`btn-outline ${styles.toastBtn}`} onClick={() => { setAdded(false); setAnnouncement(''); }}>
              Keep shopping
            </button>
          </div>
        </div>
      )}

      <div ref={sentinelRef} className={sticky.sentinel} aria-hidden="true" />
      <div className={sticky.bar} data-active={barUp} role="region" aria-label="Add to cart">
        {piece.images[0] && (
          <div className={sticky.thumb}>
            <Image src={piece.images[0]} alt="" fill sizes="44px" className="img-cover" />
          </div>
        )}
        <div className={sticky.info}>
          <span className={sticky.name}>{piece.name}</span>
          <span className={sticky.price}>{available ? <Price piece={piece} extra={picked?.priceDelta ?? 0} format={dropPrice} /> : 'Sold Out'}</span>
        </div>
        <button type="button" className={`btn ${sticky.cta}`} data-soldout={!available} onClick={add} disabled={!available}>
          {available ? 'Add to Cart' : 'Sold Out'}
        </button>
      </div>
    </div>
  );
}
