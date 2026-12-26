import Link from 'next/link';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { CardShell, cardStyles as styles } from '@/components/showcase/CardShell';
import { getD1 } from '@/lib/db';
import { makersLink } from '@/lib/makers-menu';
import { sessionSignIn } from '@/lib/market-cards';
import { ownedMarketShop } from '@/lib/market-shop';
import { shopCheckoutConfig } from '@/lib/market-shop-checkout';
import { marketShopConnectKey, refreshShopCardStatus } from '@/lib/market-shop-connect';
import { shopListings, shopPhotos } from '@/lib/market-shop-catalog';
import { MARKET_SHOP, marketShopEnabled, shopSignInPath } from '@/lib/market-shop-pilot';
import { dollars } from '@/lib/owner-input';
import { site } from '@/lib/site';
import { ListingPhoto, ShopNavigation, ShopSignOut } from './shop-ui';
import css from './shop.module.css';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Your Makers Market shop', robots: { index: false, follow: false } };

export default async function MarketShopSetup({ searchParams }: { searchParams: Promise<{ notice?: string; stripe?: string }> }) {
  if (!site().showcase || !marketShopEnabled()) notFound();
  const db = getD1();
  const session = await sessionSignIn(db, (await headers()).get('cookie'));
  if (!session) redirect(shopSignInPath());
  const shop = await ownedMarketShop(db, session.email);
  const { notice, stripe } = await searchParams;
  const key = marketShopConnectKey();
  const [listings, photos, cardStatus] = shop ? await Promise.all([
    shopListings(db, shop.slug, false),
    shopPhotos(db, shop.slug),
    key && shop.stripe_account ? refreshShopCardStatus(db, shop, key).catch(error => {
      console.error('[market-shop] Stripe card status could not be checked', error instanceof Error ? error.message : 'error');
      return null;
    }) : null,
  ]) : [[], [], null];
  const checkoutReady = shop && (shop.stripe_account ? cardStatus === 'active' : !!shopCheckoutConfig(shop)?.account);
  const address = shop ? `${MARKET_SHOP}/${shop.slug}` : '';
  const settings = (
    <form method="post" action="/api/makers/shop/save">
      <div className={styles.row}>
        <label htmlFor="shop-name" className="form-label">Shop name</label>
        <input id="shop-name" name="name" className="form-input" required maxLength={80} defaultValue={shop?.name} />
      </div>
      <div className={styles.actions}>
        {!shop && <button type="submit" name="action" value="draft" className="btn">Create shop</button>}
        {shop && (
          <>
            <button type="submit" name="action" value="publish" className="btn">{shop.published ? 'Save storefront' : 'Publish storefront'}</button>
            <button type="submit" name="action" value="draft" className="btn-outline">{shop.published ? 'Save and hide storefront' : 'Save draft'}</button>
          </>
        )}
      </div>
    </form>
  );
  return (
    <CardShell wide makers={await makersLink()}>
      <section className={styles.card}>
        <header className={css.heading}>
          <h1 className={styles.title}>{shop?.name ?? 'Open a Makers Market shop'}</h1>
          {shop?.published === 1 && <Link href={address}>View your storefront</Link>}
        </header>
        <ShopNavigation current="listings" seller={!!shop} />
        {notice === 'invalid' && <p role="alert">Enter a shop name of up to 80 characters.</p>}
        {notice === 'saved' && <p role="status">Shop saved.</p>}
        {!shop ? settings : (
          <>
            <div className={css.heading}>
              <h2 className={styles.sub}>Listings</h2>
              <Link className="btn" href={MARKET_SHOP + '/listing/new'}>Add a listing</Link>
            </div>
            {listings.length === 0 ? <p>Add your first item, then publish the storefront when it’s ready.</p> : (
              <ul className={css.grid}>
                {listings.map((listing) => (
                  <li className={css.tile} key={listing.id}>
                    <ListingPhoto listing={listing} photo={photos.find((photo) => photo.listing_id === listing.id)} />
                    <div className={css.tileBody}>
                      <h3 className={css.itemTitle}><Link href={`${MARKET_SHOP}/listing/${listing.id}`}>{listing.name}</Link></h3>
                      <p>{dollars(listing.price_cents)} · {listing.active ? 'Published listing' : 'Draft'}</p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {!shop.published && <p>Your storefront is a draft. Publish it in Shop settings when you’re ready.</p>}
            {key && (
              <section aria-labelledby="shop-payments">
                <h2 id="shop-payments" className={styles.sub}>Payments</h2>
                {stripe === 'error' && <p role="alert">Stripe setup couldn’t start. Try again.</p>}
                {stripe === 'expired' && !checkoutReady && <p role="status">The Stripe link expired. Continue setup for a fresh link.</p>}
                {checkoutReady ? <p>Stripe connected. This shop can accept test payments.</p> : (
                  <>
                    <p>{cardStatus === 'pending' ? 'Stripe is reviewing your details.' :
                      shop.stripe_account ? cardStatus === null ? 'Stripe status is unavailable. Check again shortly.' : 'Finish setting up Stripe to accept test payments.' :
                        'Connect Stripe to accept test payments on this shop.'}</p>
                    {cardStatus !== 'pending' && (
                      <form method="post" action="/api/makers/shop/connect">
                        <button type="submit" className="btn-outline">{shop.stripe_account ? 'Continue Stripe setup' : 'Connect Stripe'}</button>
                      </form>
                    )}
                    {shop.stripe_account && (
                      <form method="get" action={MARKET_SHOP + '#shop-payments'}>
                        <input type="hidden" name="stripe" value="return" />
                        <button type="submit" className="btn-outline">Check Stripe status</button>
                      </form>
                    )}
                  </>
                )}
              </section>
            )}
            <details className={css.details} open={!shop.published || !!notice}>
              <summary>Shop settings</summary>
              {settings}
            </details>
          </>
        )}
        <ShopSignOut />
      </section>
    </CardShell>
  );
}
