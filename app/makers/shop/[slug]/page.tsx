import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CardShell, cardStyles as styles } from '@/components/showcase/CardShell';
import { getD1 } from '@/lib/db';
import { makersLink } from '@/lib/makers-menu';
import { publicMarketShop } from '@/lib/market-shop';
import { shopListings, shopPhotos } from '@/lib/market-shop-catalog';
import { shopCheckoutConfig } from '@/lib/market-shop-checkout';
import { MARKET_SHOP, SHOP_CART, marketShopEnabled, shopMessagePath } from '@/lib/market-shop-pilot';
import { dollars } from '@/lib/owner-input';
import { site } from '@/lib/site';
import { AddToCart, ListingPhoto, ShopCheckoutNotice, ShopCheckoutUnavailable } from '../shop-ui';
import css from '../shop.module.css';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Makers Market storefront', robots: { index: false, follow: false } };

export default async function MarketStorefront({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ notice?: string }> }) {
  if (!site().showcase || !marketShopEnabled()) notFound();
  const { slug } = await params;
  const db = getD1();
  const shop = await publicMarketShop(db, slug);
  if (!shop) notFound();
  const [{ notice }, listings, photos, makers] = await Promise.all([searchParams, shopListings(db, slug, true), shopPhotos(db, slug), makersLink()]);
  const checkout = !!shopCheckoutConfig(shop);
  return (
    <CardShell wide makers={makers}>
      <section className={styles.card}>
        <header className={css.heading}>
          <div>
            <p className={styles.hint}>Makers Market · Staging</p>
            <h1 className={styles.title}>{shop.name}</h1>
          </div>
          <a href={SHOP_CART}>Cart</a>
        </header>
        <ShopCheckoutNotice notice={notice} />
        {!checkout && listings.length > 0 && <ShopCheckoutUnavailable status={shop.stripe_card_status} />}
        {listings.length === 0 ? <p>This shop has no published listings yet.</p> : (
          <ul className={css.grid} aria-label="Listings">
            {listings.map((listing) => (
              <li className={css.tile} key={listing.id}>
                <ListingPhoto listing={listing} photo={photos.find((photo) => photo.listing_id === listing.id)} />
                <article className={css.tileBody}>
                  <h2 className={css.itemTitle}><Link href={`${MARKET_SHOP}/${slug}/item/${listing.id}`}>{listing.name}</Link></h2>
                  <p><strong>{dollars(listing.price_cents)}</strong> · USD</p>
                  <div className={css.actions}>
                    <Link href={shopMessagePath(slug, listing.id)}>Message the maker</Link>
                    {checkout && <AddToCart listing={listing} />}
                  </div>
                </article>
              </li>
            ))}
          </ul>
        )}
        <p><Link href="/makers/join">Join the Makers Market</Link></p>
      </section>
    </CardShell>
  );
}
