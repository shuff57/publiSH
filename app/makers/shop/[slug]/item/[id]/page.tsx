import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CardShell, cardStyles as styles } from '@/components/showcase/CardShell';
import { getD1 } from '@/lib/db';
import { makersLink } from '@/lib/makers-menu';
import { publicMarketShop } from '@/lib/market-shop';
import { publicShopListing, shopPhotos } from '@/lib/market-shop-catalog';
import { shopCheckoutConfig } from '@/lib/market-shop-checkout';
import { MARKET_SHOP, SHOP_CART, marketShopEnabled, shopListingValid, shopMessagePath } from '@/lib/market-shop-pilot';
import { dollars } from '@/lib/owner-input';
import { site } from '@/lib/site';
import { AddToCart, ListingPhoto, ShopCheckoutUnavailable } from '../../../shop-ui';
import css from '../../../shop.module.css';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Makers Market listing', robots: { index: false, follow: false } };

export default async function MarketListingPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  if (!site().showcase || !marketShopEnabled() || !shopListingValid(id)) notFound();
  const db = getD1();
  const [shop, listing, photos, makers] = await Promise.all([publicMarketShop(db, slug), publicShopListing(db, slug, id), shopPhotos(db, slug, id), makersLink()]);
  if (!shop || !listing) notFound();
  const hasPhotos = photos.length > 0 || !!listing.sample_photo;
  const checkout = !!shopCheckoutConfig(shop);
  const details = (
    <div>
      <h1 className={styles.title}>{listing.name}</h1>
      <p><strong>{dollars(listing.price_cents)}</strong> · USD</p>
      <p className={css.description}>{listing.description}</p>
      {!checkout && <ShopCheckoutUnavailable status={shop.stripe_card_status} />}
      <div className={css.actions}>
        {checkout && <AddToCart listing={listing} />}
        <Link href={shopMessagePath(slug, id)} className="btn-outline">Message the maker</Link>
      </div>
    </div>
  );
  return (
    <CardShell wide makers={makers}>
      <article className={styles.card}>
        <p className={css.heading}><Link href={`${MARKET_SHOP}/${slug}`}>Back to {shop.name}</Link><a href={SHOP_CART}>Cart</a></p>
        <div className={hasPhotos ? css.split : undefined}>
          {hasPhotos && (
            <div>
              <ListingPhoto listing={listing} photo={photos[0]} detail />
              {photos.length > 1 && (
                <ul className={css.photos} aria-label="More listing photos">
                  {photos.slice(1).map((photo) => <li key={photo.id}><ListingPhoto listing={listing} photo={photo} detail /></li>)}
                </ul>
              )}
            </div>
          )}
          {details}
        </div>
      </article>
    </CardShell>
  );
}
