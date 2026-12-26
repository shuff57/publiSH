import Link from 'next/link';
import type { ShopListing, ShopPhoto } from '@/lib/market-shop-catalog';
import type { ShopCardPaymentStatus } from '@/lib/market-shop';
import { MARKET_SHOP, SHOP_ORDERS } from '@/lib/market-shop-pilot';
import { cardStyles as styles } from '@/components/showcase/CardShell';
import css from './shop.module.css';

export function ShopNavigation({ current, seller = true }: { current: 'listings' | 'orders' | 'messages'; seller?: boolean }) {
  return (
    <nav aria-label="Shop workspace" className={css.navigation}>
      <a href={MARKET_SHOP} aria-current={current === 'listings' ? 'page' : undefined}>{seller ? 'Listings' : 'Open a shop'}</a>
      {seller && <Link href={SHOP_ORDERS} aria-current={current === 'orders' ? 'page' : undefined}>Orders</Link>}
      <Link href={MARKET_SHOP + '/messages'} aria-current={current === 'messages' ? 'page' : undefined}>Messages</Link>
    </nav>
  );
}

export function ListingPhoto({ listing, photo, detail }: { listing: ShopListing; photo?: ShopPhoto; detail?: boolean }) {
  const src = photo ? `${MARKET_SHOP}/photo/${photo.id}` : listing.sample_photo;
  if (!src) return null;
  // eslint-disable-next-line @next/next/no-img-element -- Worker-served images must use the listing's access rules
  return <img className={detail ? css.detailPhoto : css.photo} src={src} alt={photo?.alt ?? listing.name} width={560} height={420} loading="lazy" />;
}

export function AddToCart({ listing }: { listing: ShopListing }) {
  return (
    <form method="post" action="/api/makers/shop/cart">
      <input type="hidden" name="shop" value={listing.shop_slug} />
      <input type="hidden" name="listing" value={listing.id} />
      <button type="submit" name="action" value="add" className="btn" aria-label={`Add to cart: ${listing.name}`}>Add to cart</button>
    </form>
  );
}

export function ShopCheckoutNotice({ notice }: { notice?: string }) {
  if (notice === 'busy') return <p role="status">A test checkout is already open for this shop. Finish or close it first.</p>;
  if (notice === 'unavailable') return <p role="status">This listing is unavailable for checkout.</p>;
  return null;
}

export function ShopCheckoutUnavailable({ status }: { status: ShopCardPaymentStatus | null }) {
  if (status === 'pending') {
    return <p role="status"><strong>Stripe verification pending.</strong> Checkout will open after Stripe verifies this seller.</p>;
  }
  return <p role="status">Checkout is currently unavailable for this shop.</p>;
}

export function ShopSignOut() {
  return (
    <form method="post" action="/api/publish/card/signout" className={styles.actions}>
      <button type="submit" className="btn-outline">Sign out</button>
    </form>
  );
}
