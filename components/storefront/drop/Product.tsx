// A drop shop's product page: breadcrumb, gallery, price, quick facts, buy box, the words about it. It is the
// piece layout's own part, so the owner's sections above and below still show.
import Link from '@/components/SiteLink';
import Editable from '@/components/builder/Editable';
import ShareButtons from '@/components/ShareButtons';
import PieceBuy from '@/app/piece/[slug]/PieceBuy';
import type { PageCtx } from '@/components/site-sections/context';
import type { Section } from '@/lib/builder/types';
import { pieceOfferLine } from '@/lib/checkout/offers';
import { dropPrice } from '@/lib/storefront';
import Price from '@/components/Price';
import AddToCart from './AddToCart';
import BackInStock from './BackInStock';
import Gallery from './Gallery';
import Reviews from './Reviews';
import styles from './product.module.css';

export default function Product({ sec, ctx, editing }: { sec: Section; ctx: PageCtx; editing: boolean }) {
  const p = ctx.piece!;
  const { piece } = p;
  // The layout's switch for the words about the piece, its material and care, and the small print.
  const showInfo = sec.content.showInfo !== false;
  // The layout's "Shipping and pickup" words: here, the small print under the piece.
  const small = typeof sec.content.shipping === 'string' ? sec.content.shipping : '';
  // Finishes and personalization need the platform's own buy box, which asks for them.
  const simple = piece.finishes.length === 0 && !piece.personalization;
  const facts = piece.quickFacts ?? [];
  // Sold out, not retired: something the shop can restock.
  const soldOut = !p.available && p.menu.status === 'current' && piece.stock.kind !== 'made-to-order';
  return (
    <div className={`site-container ${styles.page}`}>
      <nav className={styles.crumb} aria-label="Breadcrumb">
        <Link href="/products" className={styles.crumbLink}>Products</Link>
        <span className={styles.crumbSep}>/</span>
        {piece.course && (
          <>
            <span className={styles.crumbLink}>{piece.course}</span>
            <span className={styles.crumbSep}>/</span>
          </>
        )}
        <span className={styles.crumbCurrent} aria-current="page">{piece.name}</span>
      </nav>
      <div className={styles.layout}>
        <Gallery images={piece.images} name={piece.name} />
        <div className={styles.info}>
          <h1 className={styles.name}>{piece.name}</h1>
          {simple && <p className={styles.price}><Price piece={piece} format={dropPrice} /></p>}
          {facts.length > 0 && (
            <div className={styles.section}>
              <p className={`form-label ${styles.sectionLabel}`}>Quick facts</p>
              <ul className={styles.factList}>
                {facts.map((fact) => (
                  <li key={fact} className={styles.fact}>
                    <span className={styles.factDot} />
                    {fact}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {simple ? <AddToCart piece={piece} available={p.available} /> : <PieceBuy piece={piece} available={p.available} stock={p.stock} />}
          {soldOut && !editing && <BackInStock slug={piece.slug} productId={piece.id} />}
          {p.offers && p.offers.length > 0 && <p className={styles.policyBlurb}>{pieceOfferLine(p.offers)}</p>}
          {p.firstOrder && <p className={styles.policyBlurb}>{p.firstOrder}</p>}
          {ctx.share?.inline && <ShareButtons target={ctx.share.target} label="Share" preview={editing || ctx.share.preview} />}
          {showInfo && piece.story && (
            <div className={styles.about}>
              <p className={`form-label ${styles.aboutLabel}`}>About this piece</p>
              <p className={styles.aboutText}>{piece.story}</p>
            </div>
          )}
          {showInfo && (piece.material || piece.care) && (
            <div className={styles.about}>
              <p className={`form-label ${styles.aboutLabel}`}>Material and care</p>
              <p className={`${styles.aboutText} ${styles.lines}`}>{[piece.material, piece.care].filter(Boolean).join('\n')}</p>
            </div>
          )}
          {showInfo && (small || editing) && <Editable sid={sec.id} path="shipping" value={small} mode="rich" as="div" className={styles.policyBlurb} placeholder="Returns and shipping, in a line or two" />}
        </div>
      </div>
      {!editing && <Reviews productId={piece.id} />}
    </div>
  );
}
