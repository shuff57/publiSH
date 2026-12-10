// Addresses for pages the owner makes (/<slug>). Anything the shop already uses is reserved, so a
// new page can never hide the cart, the admin or a policy page. __tests__/page-slugs.test.ts checks
// that every top-level folder in app/ is on this list.

export const RESERVED_SLUGS = new Set([
  // app/ routes
  'accessibility', 'account', 'admin', 'api', 'booking', 'builder', 'cart', 'classes', 'checkout', 'custom', 'demo', 'forgot-password',
  'join', 'login', 'maker', 'menus', 'not-found', 'offline', 'orders', 'p', 'piece', 'privacy', 'reset-password', 'returns',
  'review', 'indexnow.txt', 'robots.txt', 'shipping', 'signup', 'sitemap.xml', 'terms',
  // files and framework paths
  '_next', 'brand', 'placeholders', 'favicon', 'icon', 'robots', 'sitemap', 'manifest', 'static', 'assets',
  // words that would confuse visitors or later features
  'home', 'index', 'shop', 'menu', 'pages', 'page', 'search', 'blog', 'contact', 'logout', 'register', 'auth',
]);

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

/** null when the address can be used; otherwise what is wrong with it, in words. */
export function slugProblem(slug: string): string | null {
  if (slug.length < 2) return 'The address needs at least 2 letters.';
  if (slug.length > 60) return 'The address can be at most 60 characters.';
  if (!SLUG.test(slug)) return 'Use only small letters, numbers and dashes in the address (for example gift-guide).';
  if (RESERVED_SLUGS.has(slug)) return `/${slug} is already used by the shop. Pick another address.`;
  return null;
}
