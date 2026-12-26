// One piece in a drop shop's grid: the photo flips to its quick facts on hover, sold out pieces say so.
import Image from 'next/image';
import Link from '@/components/SiteLink';
import { isAvailable } from '@/lib/catalog-format';
import type { Menu, Piece } from '@/lib/catalog-types';
import { dropPrice } from '@/lib/storefront';
import Price from '@/components/Price';
import styles from './ProductCard.module.css';

export default function ProductCard({ piece, menu, sample }: { piece: Piece; menu: Menu; sample?: boolean }) {
  const soldOut = !isAvailable(piece, menu);
  // Only a piece the shop can restock has the "Get notified" form on its page: not one from a past collection.
  const restockable = menu.status === 'current' && piece.stock.kind !== 'made-to-order';
  const facts = piece.quickFacts ?? [];
  const price = soldOut ? 'Sold out' : <Price piece={piece} format={dropPrice} />;
  const inner = (
    <>
      {/* Hidden from screen readers: the name and price are read once, from the lines under the photo, and the facts are
          on the piece's own page. */}
      <div className="jt-flip-inner" aria-hidden="true">
        <div className="jt-flip-front" data-soldout={soldOut}>
          {piece.images[0] ? (
            <Image src={piece.images[0]} alt={piece.name} fill sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 25vw" className="img-cover" />
          ) : (
            <div className={styles.noImage}>No Image</div>
          )}
          {soldOut && <span className="sold-out-badge">Sold out</span>}
          <div className="jt-flip-hint">
            <span className={`${styles.hoverHint} desktop-only`}>Hover for details</span>
            <span className={`${styles.hoverHint} mobile-only`}>View →</span>
          </div>
        </div>
        <div className="jt-flip-back">
          <p className={styles.backName}>{piece.name}</p>
          <div className={styles.divider} />
          <ul className={styles.factsList}>
            {facts.map((fact) => (
              <li key={fact} className={styles.fact}>{fact}</li>
            ))}
          </ul>
          <p className={styles.backPrice} data-soldout={soldOut}>{soldOut ? 'Sold Out' : price}</p>
          <span className={styles.backCta}>{soldOut && restockable ? "Get notified when it's back →" : 'Click to view →'}</span>
        </div>
      </div>
      <div className={styles.cardInfo}>
        <div className={styles.cardName}>{piece.name}</div>
        <div className={styles.cardPrice} data-soldout={soldOut}>{price}</div>
      </div>
    </>
  );
  // A template's sample pieces have no pages of their own.
  if (sample) return <div className="jt-flip-card">{inner}</div>;
  return (
    <Link href={`/product/${piece.slug}`} className="jt-flip-card" data-track="product_card">
      {inner}
    </Link>
  );
}
