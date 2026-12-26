import Link from 'next/link';
import { notFound } from 'next/navigation';
import Photo from '@/components/Photo';
import { auth } from '@/lib/auth/config';
import { canReserveArtistPick, collectionPieces, getArtistCollection } from '@/lib/artist-picks';
import { getD1 } from '@/lib/db';
import { menuPrice } from '@/lib/format';
import Price from '@/components/Price';
import { expireArtistPickHolds } from '@/lib/payments';
import { hasOrderPolicies } from '@/lib/legal';
import styles from './pick.module.css';

export const metadata = { title: 'Artist’s Pick' };

export default async function ArtistPickPage({ params }: { params: Promise<{ slug: string }> }) {
  if (!hasOrderPolicies()) notFound();
  const db = getD1();
  const { slug } = await params;
  const collection = await getArtistCollection(db, slug);
  if (!collection || collection.status === 'draft') notFound();
  if (collection.enabled && collection.status === 'current') await expireArtistPickHolds(db, collection.menu_id);
  const [session, pieces] = await Promise.all([auth(), collectionPieces(db, collection.menu_id)]);
  const available = collection.enabled === 1 && collection.status === 'current'
    && await canReserveArtistPick(db, collection.menu_id, session?.user.customerId);
  const cover = collection.cover ?? pieces.find((p) => p.image)?.image;
  const checkout = `/checkout?pick=${collection.slug}`;

  return (
    <div className={`site-container ${styles.page}`}>
      <div className={styles.hero}>
        <div>
          <p className={styles.kicker}>{pieces.length} {pieces.length === 1 ? 'piece' : 'pieces'} in the collection</p>
          <h1 className={styles.title}>{collection.title}</h1>
          {collection.note && <p className={styles.intro}>{collection.note}</p>}
          <p className={styles.intro}>Choose a piece below, or tell the artist what you like and let them pick something new for your collection.</p>
          <p className={styles.fact}>{menuPrice(collection.price_cents / 100)} for an Artist’s Pick{collection.size_note ? ` · ${collection.size_note}` : ''}</p>
          <div className={styles.actions}>
            {available && <Link className="btn" href={session?.user.customerId ? checkout : `/login?callbackUrl=${encodeURIComponent(checkout)}`}>Let the artist pick</Link>}
            {session?.user.customerId && <Link className="btn-outline" href="/account/collection">My collection</Link>}
          </div>
          {!available && <p className={styles.intro}>Artist’s Pick is currently unavailable{session?.user.customerId ? ' for your collection' : ''}.</p>}
        </div>
        {cover && <Photo src={cover} alt="" ratio="5 / 4" sizes="(max-width: 690px) 100vw, 50vw" priority />}
      </div>
      <section className={styles.section}>
        <h2 className={styles.heading}>Shop the pieces</h2>
        <ul className={styles.tiles}>
          {pieces.map((piece) => (
            <li className={styles.tile} key={piece.id}>
              <Link href={`/piece/${piece.slug}`}>
                <Photo src={piece.image} alt="" ratio="5 / 4" sizes="(max-width: 690px) 50vw, 25vw" />
                <span className={styles.tileName}>
                  <span>{piece.name}</span>
                  <span>{!piece.available && collection.status === 'current' ? 'Unavailable' : <Price piece={piece} format={menuPrice} />}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
