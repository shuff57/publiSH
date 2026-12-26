export const MARKET_SHOP = '/makers/shop';
export const SHOP_CART = MARKET_SHOP + '/cart';
export const SHOP_ORDERS = MARKET_SHOP + '/orders';
export const STRIPE_CHECKOUT_ORIGIN = 'https://checkout.stripe.com';
export const STRIPE_ONBOARDING_ORIGINS = ['https://accounts.stripe.com', 'https://connect.stripe.com'];
export const MARKET_SHOP_POSTS: ReadonlySet<string> = new Set([
  '/api/makers/shop/save',
  '/api/makers/shop/checkout',
  '/api/makers/shop/cancel',
  '/api/makers/shop/cart',
  '/api/makers/shop/listing',
  '/api/makers/shop/photo',
  '/api/makers/shop/messages',
  '/api/makers/shop/orders',
  '/api/makers/shop/connect',
]);

export const shopSlugValid = (value: unknown): value is string => typeof value === 'string' && /^[a-z0-9-]{1,63}$/.test(value);
export const shopUuidValid = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);
export const shopListingValid = (value: unknown): value is string => value === 'first' || shopUuidValid(value);
export const isMarketShopPage = (path: string) => /^\/makers\/shop(?:\/[a-z0-9-]{1,63}(?:\/receipt|\/[a-z0-9-]{1,63}|\/item\/[a-z0-9-]{1,63})?)?\/?$/.test(path);
export const marketShopEnabled = (env = process.env) => env.SHOP_ENV === 'staging' && env.PUBLISH_MARKET_SHOP_PILOT === '1';

export function shopMessagePath(slug: string, listing: string) {
  return `${MARKET_SHOP}/messages?shop=${slug}&item=${listing}`;
}

export function shopMessageReturn(value: unknown) {
  if (typeof value !== 'string') return '';
  if (value === MARKET_SHOP + '/messages') return value;
  const thread = /^\/makers\/shop\/messages\?thread=([^&]+)$/.exec(value);
  if (thread && shopUuidValid(thread[1])) return value;
  const match = /^\/makers\/shop\/messages\?shop=([^&]+)&item=([^&]+)$/.exec(value);
  return match && shopSlugValid(match[1]) && shopListingValid(match[2]) ? value : '';
}

export const shopSignInPath = (next: string = '') => `/makers/new?shop=1${next ? `&next=${encodeURIComponent(next)}` : ''}`;
export const shopOrderDetailsPath = (id: string) => `${SHOP_ORDERS}/${encodeURIComponent(id)}`;
