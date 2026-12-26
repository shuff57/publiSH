import { shopListingValid, shopSlugValid, shopUuidValid } from './market-shop-pilot';

const CART_COOKIE = '__Host-publish_shop_cart';
const CART_LIFETIME = 60 * 60 * 24 * 30;
export const CART_LISTING_LIMIT = 12;
export const CART_QUANTITY_LIMIT = 10;

// The cookie carries only the selected listing IDs and quantities. Prices always come from the catalog.
export type CartItem = { id: string; quantity: number };
export type CartQuoteLine = CartItem & { price_cents: number };
export type MarketCart = { id: string; shop: string; items: CartItem[] };

function validQuantity(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= CART_QUANTITY_LIMIT;
}

function validCartItems(value: unknown): value is CartItem[] {
  return Array.isArray(value) && value.length > 0 && value.length <= CART_LISTING_LIMIT &&
    value.every(item => item && shopListingValid(item.id) && validQuantity(item.quantity)) &&
    new Set(value.map(item => item.id)).size === value.length;
}

export function cartQuote(value: FormDataEntryValue | null): CartQuoteLine[] | null {
  if (typeof value !== 'string' || value.length > 2400) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    if (!validCartItems(parsed)) return null;
    const lines = parsed as CartQuoteLine[];
    return lines.every(({ price_cents }) => Number.isSafeInteger(price_cents) && price_cents >= 50 && price_cents <= 1_000_000)
      ? lines.map(({ id, quantity, price_cents }) => ({ id, quantity, price_cents }))
      : null;
  } catch {
    return null;
  }
}

export function readShopCart(cookie: string | null): MarketCart | null {
  const value = cookie?.split(';').map(part => part.trim()).find(part => part.startsWith(CART_COOKIE + '='))?.slice(CART_COOKIE.length + 1);
  if (!value || value.length > 2300) return null;
  try {
    const cart = JSON.parse(decodeURIComponent(value));
    if (!cart || !shopUuidValid(cart.id) || !shopSlugValid(cart.shop) || !validCartItems(cart.items)) return null;
    return { id: cart.id, shop: cart.shop, items: cart.items.map(({ id, quantity }: CartItem) => ({ id, quantity })) };
  } catch {
    return null;
  }
}

export function shopCartCookie(cart: MarketCart | null) {
  const value = cart ? encodeURIComponent(JSON.stringify(cart)) : '';
  return `${CART_COOKIE}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${cart ? CART_LIFETIME : 0}`;
}

export function parseCartQuantity(input: FormDataEntryValue | null) {
  if (typeof input !== 'string' || !/^\d{1,2}$/.test(input)) return null;
  const value = Number(input);
  return validQuantity(value) ? value : null;
}

export function cartMatchesQuote(cart: MarketCart, quote: CartQuoteLine[]) {
  return cart.items.length === quote.length && cart.items.every((item, i) => item.id === quote[i].id && item.quantity === quote[i].quantity);
}
