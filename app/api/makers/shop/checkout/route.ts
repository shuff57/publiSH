import { getD1 } from '@/lib/db';
import { site } from '@/lib/site';
import { MARKET_SHOP, SHOP_CART, marketShopEnabled, shopListingValid, shopSlugValid } from '@/lib/market-shop-pilot';
import { marketCart, openShopOrder, publicMarketShop, reserveShopCartOrder, reserveShopOrder } from '@/lib/market-shop';
import { cartMatchesQuote, cartQuote } from '@/lib/market-shop-cart';
import { beginShopCheckout, shopCheckoutConfig, shopOrderStripeConfig, shopReceipt, syncShopCheckout } from '@/lib/market-shop-checkout';
import { refreshShopCardStatus } from '@/lib/market-shop-connect';
import { limitByIp } from '@/lib/rate-limit';
import { refuse, see } from '@/app/api/publish/card/_shared';

export async function POST(req: Request) {
  if (!site().showcase || !marketShopEnabled()) return new Response('Not found', { status: 404 });
  const denied = refuse(req);
  if (denied) return denied;
  const limited = await limitByIp(req, 'marketShopCheckout');
  if (limited) return limited;
  const form = await req.formData().catch(() => null);
  const fromCart = form?.get('checkout') === 'cart';
  const slug = String(form?.get('shop') ?? '');
  const listing = form?.get('listing') ?? 'first';
  const origin = new URL(req.url).origin;
  const publicPath = fromCart ? SHOP_CART : `${MARKET_SHOP}/${encodeURIComponent(slug)}`;
  if (!form || !shopSlugValid(slug) || !shopListingValid(listing)) return new Response('Test checkout is unavailable', { status: 404 });
  const db = getD1();
  const shop = await publicMarketShop(db, slug);
  const config = shop ? shopCheckoutConfig(shop) : null;
  if (!shop || !config) return fromCart ? see(origin, SHOP_CART + '?notice=unavailable') : new Response('Test checkout is unavailable', { status: 404 });
  const cart = fromCart ? (await marketCart(db, req.headers.get('cookie')))?.cart : null;
  const quote = fromCart ? cartQuote(form.get('quote')) : null;
  if (fromCart && (!cart || cart.shop !== slug || cart.id !== form.get('cart') || !quote || !cartMatchesQuote(cart, quote))) {
    return see(origin, SHOP_CART + '?notice=changed');
  }
  const active = await openShopOrder(db, slug);
  if (active) {
    const state = await syncShopCheckout(db, active, shopOrderStripeConfig(active)).catch(() => 'open');
    if (cart && active.cart_id === cart.id && state !== 'expired') return see(origin, shopReceipt(active));
    if (state === 'open') return see(origin, publicPath + '?notice=busy');
  }
  if (shop.stripe_account && await refreshShopCardStatus(db, shop, config.key).catch(() => null) !== 'active') {
    return see(origin, publicPath + '?notice=unavailable');
  }
  const order = cart && quote ? await reserveShopCartOrder(db, cart, config.account, quote)
    : await reserveShopOrder(db, slug, config.account, listing);
  if (!order) return see(origin, publicPath + (fromCart ? '?notice=changed' : '?notice=unavailable'));
  try {
    const checkout = await beginShopCheckout(db, order, config, origin);
    return new Response(null, { status: 303, headers: { location: checkout, 'cache-control': 'no-store' } });
  } catch (error) {
    console.error('[market shop] checkout could not start', error instanceof Error ? error.message : 'error');
    return see(origin, shopReceipt(order) + '&notice=failed');
  }
}
