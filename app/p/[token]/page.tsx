import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import PieceGallery from '../../piece/[slug]/PieceGallery';
import PieceBuy from '../../piece/[slug]/PieceBuy';
import { getD1 } from '@/lib/db';
import { getListingByToken } from '@/lib/private-listings';
import { menuPrice } from '@/lib/format';
import styles from '../../piece/[slug]/piece.module.css';

// A private listing for a custom print (Admin → Custom). Only someone with the link can see it; it is
// never indexed and never linked from the shop. The cart and checkout carry the token.
export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ token: string }> }): Promise<Metadata> {
  const listing = await getListingByToken(getD1(), (await params).token);
  return { title: listing ? listing.piece.name : 'Your bespoke piece', robots: { index: false, follow: false } };
}

const dateLabel = (sql: string) =>
  new Date(sql.includes('T') ? sql : `${sql.replace(' ', 'T')}Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' });

export default async function PrivateListingPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const listing = await getListingByToken(getD1(), token);
  if (!listing) notFound();
  const { piece, status, expiresAt } = listing;

  return (
    <div className={`site-container ${styles.page}`}>
      <div className={styles.grid}>
        {piece.images.length > 0 ? <PieceGallery images={piece.images} name={piece.name} /> : <div />}

        <div className={styles.details}>
          <p className={styles.course}>Your bespoke piece</p>
          <h1 className={styles.title}>{piece.name}</h1>

          {status === 'open' && (
            <PieceBuy
              piece={piece}
              available
              privateToken={token}
              stock={`Made for you.${expiresAt ? ` This quote is good until ${dateLabel(expiresAt)}.` : ''}`}
            />
          )}
          {status === 'paid' && (
            <div className={styles.buy}>
              <p className={styles.price}>{menuPrice(piece.price)}</p>
              <p className={styles.stock}>Paid. Thank you! You will get an email when it is ready.</p>
            </div>
          )}
          {status === 'expired' && (
            <div className={styles.buy}>
              <p className={styles.stock}>This quote has expired. Ask the maker for a new link.</p>
              <Link href="/custom" className="btn-outline">Contact the maker</Link>
            </div>
          )}

          <div className={styles.info}>
            {piece.story && (
              <details open>
                <summary>About this print</summary>
                <p style={{ whiteSpace: 'pre-line' }}>{piece.story}</p>
              </details>
            )}
            <details>
              <summary>Shipping and pickup</summary>
              <p>
                Ships anywhere in the US, or pick it up locally for free. You choose at checkout.{' '}
                <Link href="/shipping">Shipping details</Link>
              </p>
            </details>
          </div>
        </div>
      </div>
    </div>
  );
}
