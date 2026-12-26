import Link from 'next/link';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { CardShell, cardStyles as styles } from '@/components/showcase/CardShell';
import { getD1 } from '@/lib/db';
import { makersLink } from '@/lib/makers-menu';
import { sessionSignIn } from '@/lib/market-cards';
import { ownedMarketShop } from '@/lib/market-shop';
import { ownedShopListing, MARKET_SHOP_PHOTO_LIMIT, shopPhotos } from '@/lib/market-shop-catalog';
import { MARKET_SHOP, marketShopEnabled, shopListingValid, shopSignInPath } from '@/lib/market-shop-pilot';
import { site } from '@/lib/site';
import { ListingPhoto, ShopNavigation } from '../../shop-ui';
import css from '../../shop.module.css';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Shop listing', robots: { index: false, follow: false } };

const feedback: Record<string, string> = {
  saved: 'Listing saved.',
  invalid: 'Enter an item name, description, and price from $0.50 to $10,000. A shop can hold up to 50 listings.',
  photo_added: 'Photo added.',
  photo_removed: 'Photo removed.',
  photo_invalid: 'Choose a JPEG, PNG, or WebP up to 5 MB and describe it.',
  photo_full: 'This listing has four photos. Remove one to add another.',
  photo_busy: 'Too many uploads. Try again in an hour.',
  photo_error: 'Couldn’t update the photos. Try again in a minute.',
};

export default async function EditShopListing({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ notice?: string }> }) {
  if (!site().showcase || !marketShopEnabled()) notFound();
  const { id } = await params;
  if (id !== 'new' && !shopListingValid(id)) notFound();
  const db = getD1();
  const session = await sessionSignIn(db, (await headers()).get('cookie'));
  if (!session) redirect(shopSignInPath());
  const shop = await ownedMarketShop(db, session.email);
  if (!shop) redirect(MARKET_SHOP);
  const listing = id === 'new' ? null : await ownedShopListing(db, session.email, id);
  if (id !== 'new' && !listing) notFound();
  const photos = listing ? await shopPhotos(db, shop.slug, listing.id) : [];
  const { notice } = await searchParams;
  const status = notice && feedback[notice];
  return (
    <CardShell wide makers={await makersLink()}>
      <section className={styles.card}>
        <h1 className={styles.title}>{listing ? 'Edit listing' : 'Add a listing'}</h1>
        <ShopNavigation current="listings" />
        {status && <p role="status">{status}</p>}
        <form method="post" action="/api/makers/shop/listing">
          {listing && <input type="hidden" name="listing" value={listing.id} />}
          <div className={styles.row}>
            <label htmlFor="item-name" className="form-label">Item name</label>
            <input id="item-name" name="name" className="form-input" required maxLength={100} defaultValue={listing?.name} />
          </div>
          <div className={styles.row}>
            <label htmlFor="item-description" className="form-label">Description</label>
            <textarea id="item-description" name="description" className="form-input" rows={4} required maxLength={800} defaultValue={listing?.description} />
          </div>
          <div className={styles.row}>
            <label htmlFor="item-price" className="form-label">Price in USD</label>
            <input id="item-price" name="price" className="form-input" type="number" step=".01" min=".50" max="10000" required
              defaultValue={listing ? (listing.price_cents / 100).toFixed(2) : undefined} />
          </div>
          <div className={styles.actions}>
            <button type="submit" name="action" value="publish" className="btn">{listing?.active ? 'Update listing' : 'Publish listing'}</button>
            <button type="submit" name="action" value="draft" className="btn-outline">{listing?.active ? 'Save as draft and hide' : 'Save draft'}</button>
            {listing?.active === 1 && shop.published === 1 && <Link href={`${MARKET_SHOP}/${shop.slug}/item/${listing.id}`}>View listing</Link>}
          </div>
        </form>
      </section>
      {listing && (
        <section id="photos" className={styles.card} aria-labelledby="photos-heading">
          <h2 id="photos-heading" className={styles.sub}>Listing photos</h2>
          {photos.length > 0 ? (
            <ul className={css.photos}>
              {photos.map((photo) => (
                <li className={css.tile} key={photo.id}>
                  <ListingPhoto listing={listing} photo={photo} />
                  <form className={css.tileBody} method="post" action="/api/makers/shop/photo">
                    <input type="hidden" name="listing" value={listing.id} />
                    <button type="submit" name="remove" value={photo.id} className="btn-outline" aria-label={`Remove photo: ${photo.alt}`}>Remove photo</button>
                  </form>
                </li>
              ))}
            </ul>
          ) : listing.sample_photo ? <ListingPhoto listing={listing} detail /> : null}
          {photos.length < MARKET_SHOP_PHOTO_LIMIT && (
            <form method="post" action="/api/makers/shop/photo" encType="multipart/form-data">
              <input type="hidden" name="listing" value={listing.id} />
              <div className={styles.row}>
                <label htmlFor="item-file" className="form-label">Photo</label>
                <input type="file" id="item-file" name="file" required accept="image/jpeg,image/png,image/webp" className="form-input" />
              </div>
              <div className={styles.row}>
                <label htmlFor="photo-alt" className="form-label">Photo description</label>
                <input id="photo-alt" name="alt" className="form-input" required maxLength={150} />
                <p className={styles.hint}>Describe what the photo shows. The first uploaded photo appears on the storefront.</p>
              </div>
              <button type="submit" className="btn-outline">Upload photo</button>
            </form>
          )}
        </section>
      )}
    </CardShell>
  );
}
