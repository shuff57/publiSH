// Addresses for pages the owner makes (/<slug>). Anything the shop already uses is reserved, so a
// new page can never hide the cart, the admin or a policy page. __tests__/page-slugs.test.ts checks
// that every top-level folder in app/ is on this list.

/** Top-level folders of app/ and the files and framework paths beside them: a page or a moved address can't use these. */
export const ROUTE_SLUGS = new Set([
  // app/ routes
  'accessibility', 'account', 'admin', 'api', 'booking', 'builder', 'cart', 'classes', 'checkout', 'contact', 'custom', 'demo', 'feeds', 'forgot-password', 'gift-cards',
  'join', 'login', 'maker', 'makers', 'menus', 'not-found', 'offline', 'orders', 'p', 'pass', 'piece', 'privacy', 'product', 'products', 'quote', 'reset-password', 'returns',
  'review', 'indexnow.txt', 'robots.txt', 'shipping', 'signup', 'sitemap.xml', 'terms',
  // files and framework paths (every first segment of lib/custom-css.ts ASSET_PATHS is here: a test keeps it so)
  '_next', 'brand', 'templates', 'placeholders', 'favicon', 'icon', 'robots', 'sitemap', 'manifest', 'static', 'assets',
]);

export const RESERVED_SLUGS = new Set([
  ...ROUTE_SLUGS,
  'hosted-sites',
  // words that would confuse visitors or later features
  'home', 'index', 'shop', 'menu', 'pages', 'page', 'search', 'blog', 'contact', 'logout', 'register', 'auth',
]);

/**
 * Routes that are only publiSH's own (the showcase): app/makers is the makers directory there, but on a hosted site
 * it draws the owner's own page at /makers (app/makers/page.tsx), so the address stays free for them.
 */
export const SHOWCASE_ONLY_SLUGS: ReadonlySet<string> = new Set(['makers', 'hosted-sites']);

/**
 * Routes only a drop shop answers (lib/storefront.ts): its /products and /product/<slug>. Every other site can still use
 * these words, above all for moved addresses: a shop coming from elsewhere often had its pieces there.
 */
export const DROP_ONLY_SLUGS: ReadonlySet<string> = new Set(['product', 'products']);

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function slugFromTitle(title: string): string {
  return title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
}

/** null when the address can be used; otherwise what is wrong with it, in words. `showcase`: on publiSH's own site. `drop`: on a drop shop. */
export function slugProblem(slug: string, opts: { showcase?: boolean; drop?: boolean } = {}): string | null {
  if (slug.length < 2) return 'The address needs at least 2 letters.';
  if (slug.length > 60) return 'The address can be at most 60 characters.';
  if (!SLUG.test(slug)) return 'Use only small letters, numbers and dashes in the address (for example gift-guide).';
  if (RESERVED_SLUGS.has(slug) && (opts.showcase || !SHOWCASE_ONLY_SLUGS.has(slug)) && (opts.drop || !DROP_ONLY_SLUGS.has(slug))) return `/${slug} is already used by the shop. Pick another address.`;
  return null;
}
