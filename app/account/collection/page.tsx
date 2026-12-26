import Link from 'next/link';
import { ArrowLeft } from '@phosphor-icons/react/dist/ssr';
import { redirect } from 'next/navigation';
import Photo from '@/components/Photo';
import { auth } from '@/lib/auth/config';
import { canReserveArtistPick, collectionPieces, currentArtistCollection, customerCollectionOrders, revealArtistPick } from '@/lib/artist-picks';
import { getD1 } from '@/lib/db';
import styles from '../../menus/[slug]/artist-pick/pick.module.css';
import account from '../account.module.css';

async function reveal(orderId: number) {
  'use server';
  const customer = (await auth())?.user.customerId;
  if (!customer) redirect('/login?callbackUrl=/account/collection');
  await revealArtistPick(getD1(), orderId, customer);
  redirect('/account/collection');
}

export const metadata = { title: 'My collection' };

export default async function CollectionShelf() {
  const customer = (await auth())?.user.customerId;
  if (!customer) redirect('/login?callbackUrl=/account/collection');
  const db = getD1();
  const [orders, active] = await Promise.all([customerCollectionOrders(db, customer), currentArtistCollection(db)]);
  const series = new Map(orders.map((order) => [order.menu_id, order]));
  const shelves = await Promise.all([...series].map(async ([id, series]) => ({
    series,
    orders: orders.filter((order) => order.menu_id === id),
    pieces: await collectionPieces(db, id),
    available: active?.menu_id === id && await canReserveArtistPick(db, id, customer),
  })));

  return (
    <div className={`site-container ${styles.page}`}>
      <Link href="/account" className={account.back}>
        <ArrowLeft size={14} weight="light" aria-hidden="true" /> Account
      </Link>
      <h1 className={styles.title}>My collection</h1>
      {shelves.length === 0 && <p className={styles.intro}>Pieces from participating collections will appear here after purchase.</p>}
      {active && !series.has(active.menu_id) && <Link className="btn" href={`/menus/${active.slug}/artist-pick`}>Shop {active.title}</Link>}
      {shelves.map(({ series, orders, pieces, available }) => {
        const owned = new Map(orders.filter((order) => order.product_id !== null).map((order) => [order.product_id, order]));
        const pending = orders.filter((order) => order.product_id === null);
        const details = new Map(pieces.map((piece) => [piece.id, piece]));
        const remaining = Math.max(0, pieces.length - owned.size - pending.length);
        return (
          <section key={series.menu_id} className={styles.section}>
            <h2 className={styles.heading}>{series.title}</h2>
            <p className={styles.intro}>{owned.size} of {Math.max(pieces.length, owned.size + pending.length)} collected</p>
            <ul className={styles.tiles}>
              {[...owned].map(([id, order]) => {
                const piece = id === null ? undefined : details.get(id);
                return (
                  <li className={styles.tile} key={id}>
                    <Photo src={piece?.image ?? order.image} alt="" ratio="5 / 4" sizes="(max-width: 690px) 50vw, 25vw" />
                    <span className={styles.tileName}>{piece?.name ?? order.product_name ?? 'Collected piece'}</span>
                    {order.artist_note && <blockquote className={styles.note}>{order.artist_note}</blockquote>}
                  </li>
                );
              })}
              {pending.map((order) => (
                <li className={styles.tile} key={order.order_id}>
                  <div className={styles.locked} aria-hidden="true">◇</div>
                  <span className={styles.tileName}>{order.can_reveal ? 'Ready to reveal' : 'Artist’s Pick ordered'}</span>
                  {Boolean(order.can_reveal) && <form action={reveal.bind(null, order.order_id)}><button className="btn-outline">Reveal my piece</button></form>}
                </li>
              ))}
              {Array.from({ length: remaining }, (_, index) => (
                <li className={styles.tile} key={`unrevealed-${index}`}>
                  <div className={styles.locked} aria-hidden="true">◇</div>
                  <span className={styles.tileName}>Uncollected</span>
                </li>
              ))}
            </ul>
            <div className={styles.actions}>
              {available && <Link className="btn" href={`/checkout?pick=${series.slug}`}>Pick my next piece</Link>}
              <Link className="btn-outline" href={`/menus/${series.slug}/artist-pick`}>Shop the pieces</Link>
            </div>
          </section>
        );
      })}
    </div>
  );
}
