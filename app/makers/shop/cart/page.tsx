import Link from 'next/link';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { CardShell, cardStyles as styles } from '@/components/showcase/CardShell';
import { getD1 } from '@/lib/db';
import { makersLink } from '@/lib/makers-menu';
import { CART_QUANTITY_LIMIT, type CartQuoteLine } from '@/lib/market-shop-cart';
import { marketCart, publicMarketShop } from '@/lib/market-shop';
import { shopListings } from '@/lib/market-shop-catalog';
import { shopCheckoutConfig, shopOrderStripeConfig, shopReceipt, syncShopCheckout } from '@/lib/market-shop-checkout';
import { MARKET_SHOP, marketShopEnabled } from '@/lib/market-shop-pilot';
import { dollars } from '@/lib/owner-input';
import { site } from '@/lib/site';
import css from '../shop.module.css';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Makers Market cart', robots: { index: false, follow: false } };

const notices = new Map([
  ['busy', 'Another test checkout is open for this shop. Try again when it closes.'],
  ['changed', 'Your cart has changed. Review the items and prices before checking out.'],
  ['different_shop', 'Your cart already has items from another shop. Finish that order or remove its items first.'],
  ['unavailable', 'That item is unavailable for checkout.'],
  ['quantity', `Choose a quantity from 1 to ${CART_QUANTITY_LIMIT}.`],
  ['limit', 'Your cart has reached the limit for this item or for the number of listings.'],
]);

export default async function MarketCartPage({ searchParams }: { searchParams: Promise<{ notice?: string }> }) {
  if (!site().showcase || !marketShopEnabled()) notFound();
  const db = getD1();
  const current = await marketCart(db, (await headers()).get('cookie'));
  const checkoutState = current?.order
    ? await syncShopCheckout(db, current.order, shopOrderStripeConfig(current.order)).catch(() => 'open' as const)
    : null;
  const cart = checkoutState === 'paid' ? null : current?.cart;
  const pending = checkoutState === 'open' ? current?.order : null;
  const [shop, listings, makers, { notice }] = await Promise.all([
    cart ? publicMarketShop(db, cart.shop) : null,
    cart ? shopListings(db, cart.shop, true) : [],
    makersLink(),
    searchParams,
  ]);
  const config = shop ? shopCheckoutConfig(shop) : null;
  const quote: CartQuoteLine[] = [];
  const rows = cart?.items.map(item => {
    const listing = shop ? listings.find(candidate => candidate.id === item.id) : null;
    if (listing) quote.push({ ...item, price_cents: listing.price_cents });
    return { item, listing };
  });
  const total = quote.reduce((sum, line) => sum + line.price_cents * line.quantity, 0);
  const feedback = notice ? notices.get(notice) : null;
  return (
    <CardShell wide makers={makers}>
      <section className={styles.card}>
        <div className={css.heading}>
          <h1 className={styles.title}>Your cart</h1>
          <Link href={shop ? `${MARKET_SHOP}/${shop.slug}` : MARKET_SHOP + '/browse'}>Continue shopping</Link>
        </div>
        {feedback && <p role="status">{feedback}</p>}
        {cart && rows ? (
          <>
            {shop && <p>{shop.name}</p>}
            {pending && <p role="status">Checkout is already open for this cart. <Link href={shopReceipt(pending)}>View checkout status</Link></p>}
            <ul aria-label="Items in your cart" className={css.rows}>
              {rows.map(({ item, listing }) => (
                <li key={item.id}>
                  <div className={css.heading}>
                    <div>
                      {listing ? (
                        <h2 className={css.itemTitle}><Link href={`${MARKET_SHOP}/${cart.shop}/item/${item.id}`}>{listing.name}</Link></h2>
                      ) : <h2 className={css.itemTitle}>Unavailable item</h2>}
                      {listing && <p>{dollars(listing.price_cents)} each · <strong>{dollars(listing.price_cents * item.quantity)}</strong></p>}
                    </div>
                    {pending ? <p>Quantity {item.quantity}</p> : (
                      <form method="post" action="/api/makers/shop/cart" className={css.actions}>
                        <input type="hidden" name="listing" value={item.id} />
                        <input type="hidden" name="cart" value={cart.id} />
                        {listing && (
                          <>
                            <label htmlFor={`quantity-${item.id}`}>Quantity<span className={css.srOnly}> for {listing.name}</span></label>
                            <input id={`quantity-${item.id}`} name="quantity" type="number" min={1} max={CART_QUANTITY_LIMIT}
                              required defaultValue={item.quantity} className={`form-input ${css.quantity}`} />
                            <button type="submit" name="action" value="update" className="btn-outline">Update</button>
                          </>
                        )}
                        <button type="submit" name="action" value="remove" formNoValidate className="btn-outline"
                          aria-label={listing ? `Remove ${listing.name}` : 'Remove unavailable item'}>Remove</button>
                      </form>
                    )}
                  </div>
                </li>
              ))}
            </ul>
            {!pending && quote.length !== rows.length && <p>Remove unavailable items to continue to checkout.</p>}
            {quote.length === rows.length && (
              <section aria-label="Cart total">
                <p className={styles.sub}>Subtotal {dollars(total)} USD</p>
                {!pending && config && (
                  <form method="post" action="/api/makers/shop/checkout">
                    <input type="hidden" name="checkout" value="cart" />
                    <input type="hidden" name="shop" value={cart.shop} />
                    <input type="hidden" name="cart" value={cart.id} />
                    <input type="hidden" name="quote" value={JSON.stringify(quote)} />
                    <button type="submit" className="btn">Check out with a test card</button>
                  </form>
                )}
                {!config && <p>Test checkout is unavailable for this shop.</p>}
              </section>
            )}
          </>
        ) : <p>Your cart is empty.</p>}
      </section>
    </CardShell>
  );
}
