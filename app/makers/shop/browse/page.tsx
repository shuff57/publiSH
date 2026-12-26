import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CardShell, cardStyles as styles } from '@/components/showcase/CardShell';
import { getD1 } from '@/lib/db';
import { makersLink } from '@/lib/makers-menu';
import { browseShopListings } from '@/lib/market-shop-catalog';
import { MARKET_SHOP, SHOP_CART, marketShopEnabled } from '@/lib/market-shop-pilot';
import { dollars } from '@/lib/owner-input';
import { site } from '@/lib/site';
import { ListingPhoto } from '../shop-ui';
import css from '../shop.module.css';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Browse Makers Market listings', robots: { index: false, follow: false } };

export default async function BrowseShops({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  if (!site().showcase || !marketShopEnabled()) notFound();
  const { q } = await searchParams;
  const search = typeof q === 'string' ? q.trim().slice(0, 80) : '';
  const listings = await browseShopListings(getD1(), search);
  return (
    <CardShell wide makers={await makersLink()}>
      <section className={styles.card}>
        <div className={css.heading}>
          <h1 className={styles.title}>Shop the Makers Market</h1>
          <div className={css.actions}><a href={MARKET_SHOP}>Open a shop</a><a href={SHOP_CART}>Cart</a></div>
        </div>
        <form method="get" action={MARKET_SHOP + '/browse'} className={css.actions} role="search">
          <div className={styles.row}>
            <label htmlFor="market-search" className="form-label">Search items or shops</label>
            <input name="q" id="market-search" type="search" defaultValue={search} maxLength={80} className="form-input" />
          </div>
          <button className="btn" type="submit">Search</button>
          {search && <Link href={MARKET_SHOP + '/browse'}>Clear search</Link>}
        </form>
        {listings.length === 0 ? <p>{search ? 'No listings match your search.' : 'There are no published listings yet.'}</p> : (
          <ul className={css.grid} aria-label={search ? 'Search results' : 'Listings'}>
            {listings.map((listing) => (
              <li className={css.tile} key={listing.shop_slug + '/' + listing.id}>
                <ListingPhoto listing={listing} photo={listing.photo_id ? { id: listing.photo_id, listing_id: listing.id, alt: listing.photo_alt ?? listing.name } : undefined} />
                <article className={css.tileBody}>
                  <h2 className={css.itemTitle}>
                    <Link href={`${MARKET_SHOP}/${listing.shop_slug}/item/${listing.id}`}>{listing.name}</Link>
                  </h2>
                  <p><strong>{dollars(listing.price_cents)}</strong> · USD</p>
                  <Link href={`${MARKET_SHOP}/${listing.shop_slug}`}>{listing.shop_name}</Link>
                </article>
              </li>
            ))}
          </ul>
        )}
      </section>
    </CardShell>
  );
}
