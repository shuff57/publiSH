// The drop-shop storefront (SiteConfig.storefront 'drop'): a shop that sells small runs of one-off pieces, with its
// own header, footer, phone tab bar, product list and product pages. Off unless a site asks for it.
// Plain data and relative imports only, so the Worker entry and client components can read it.

/** The cart link's name for a screen reader, with how many items are in it. */
export const cartName = (count: number): string => `Cart, ${count} ${count === 1 ? 'item' : 'items'}`;

export const isDropStore = (s: object): boolean => (s as { storefront?: unknown }).storefront === 'drop';

/** A piece's own address: a drop shop keeps its /product/<slug> links, every other site /piece/<slug>. */
export const piecePath = (s: object, slug: string): string => `/${isDropStore(s) ? 'product' : 'piece'}/${slug}`;

/** A drop shop's own Copyright & Artwork page, which its footer lists beside the policies: drawn as they are. */
export const isCopyrightPage = (s: object, path: string): boolean => isDropStore(s) && path === '/copyright';

/** A drop shop always writes the cents: "$250.00". */
export const dropPrice = (n: number): string => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(n);

/** The note that stands where a shipping price would, or null: a shipped order, on a shop that charges no flat rate and quotes shipping afterwards (SiteConfig.shippingNote). */
export function quotedShipping(note: string | undefined, shippingFlat: number, pickup: boolean, taxed = false): string | null {
  if (!note || shippingFlat !== 0 || pickup) return null;
  // With sales tax charged at checkout the site's note ("tax is not included") would be untrue.
  return taxed ? 'Shipping is not included in your total; if it applies, we will email you the amount for your approval before your order ships.' : note;
}
