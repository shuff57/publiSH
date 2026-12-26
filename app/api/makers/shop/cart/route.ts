import { getD1 } from '@/lib/db';
import { marketCart, publicMarketShop } from '@/lib/market-shop';
import { publicShopListing } from '@/lib/market-shop-catalog';
import { shopCheckoutConfig, shopOrderStripeConfig, shopReceipt, syncShopCheckout } from '@/lib/market-shop-checkout';
import { CART_LISTING_LIMIT, CART_QUANTITY_LIMIT, parseCartQuantity, shopCartCookie } from '@/lib/market-shop-cart';
import { SHOP_CART, marketShopEnabled, shopListingValid, shopSlugValid } from '@/lib/market-shop-pilot';
import { refuse, see } from '@/app/api/publish/card/_shared';

export async function POST(req: Request) {
  if (!marketShopEnabled()) return new Response('Not found', { status: 404 });
  const denied = refuse(req);
  if (denied) return denied;
  const origin = new URL(req.url).origin;
  const back = (notice: string) => see(origin, SHOP_CART + '?notice=' + notice);
  const form = await req.formData().catch(() => null);
  const action = form?.get('action');
  const listing = form?.get('listing');
  if (!form || !shopListingValid(listing)) return back('unavailable');

  const db = getD1();
  const current = await marketCart(db, req.headers.get('cookie'));
  const state = current?.order
    ? await syncShopCheckout(db, current.order, shopOrderStripeConfig(current.order)).catch(() => 'open')
    : null;
  if (current?.order && state === 'open') return see(origin, shopReceipt(current.order));
  const cart = state === 'paid' ? null : current?.cart;
  const items = cart?.items ?? [];

  if (action === 'add') {
    const shop = form.get('shop');
    if (!shopSlugValid(shop)) return back('unavailable');
    const [store, item] = await Promise.all([publicMarketShop(db, shop), publicShopListing(db, shop, listing)]);
    if (!store || !shopCheckoutConfig(store) || !item) return back('unavailable');
    if (cart && cart.shop !== shop) return back('different_shop');
    const existing = items.find(item => item.id === listing);
    if (existing ? existing.quantity >= CART_QUANTITY_LIMIT : items.length >= CART_LISTING_LIMIT) return back('limit');
    const updated = existing ? items.map(item => item.id === listing ? { ...item, quantity: item.quantity + 1 } : item)
      : [...items, { id: listing, quantity: 1 }];
    return see(origin, SHOP_CART, shopCartCookie({ id: crypto.randomUUID(), shop, items: updated }));
  }

  if (!cart || form.get('cart') !== cart.id || !items.some(item => item.id === listing)) return back('changed');
  if (action === 'remove') {
    const updated = items.filter(item => item.id !== listing);
    return see(origin, SHOP_CART, shopCartCookie(updated.length ? { ...cart, id: crypto.randomUUID(), items: updated } : null));
  }
  const quantity = parseCartQuantity(form.get('quantity'));
  if (action !== 'update' || quantity === null) return back('quantity');
  const updated = items.map(item => item.id === listing ? { ...item, quantity } : item);
  return see(origin, SHOP_CART, shopCartCookie({ ...cart, id: crypto.randomUUID(), items: updated }));
}
