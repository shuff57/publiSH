// robots.txt and sitemap.xml for every hosted site (decided 2026-12-08). publiSH's own site has its
// own (lib/showcase.ts). Search engines are asked to stay away until a site is really open: only a
// production site that is live (the Go Live switch, lib/go-live.ts) and not an open preview lists its
// pages. A staging copy, a preview or an offline shop says Disallow for everything.
import { getShopStatus } from './go-live';
import { isOpenPreview, isTrial } from './preview';
import { ORDER_POLICY_PATHS } from './legal';

type Env = Record<string, string | undefined>;

/** Whether search engines may index this site now. A free-trial site is open on purpose, whatever its Go Live switch says. */
export async function openToSearch(db: D1Database, env: Env = process.env as Env): Promise<boolean> {
  if (isTrial(env)) return true;
  if (env.SHOP_ENV !== 'production' || isOpenPreview(env)) return false;
  return (await getShopStatus(db)).live;
}

/** Pages a visitor never lands on from a search: the admin, the editor, accounts, the cart. */
const PRIVATE = ['/admin', '/api', '/builder', '/account', '/cart', '/checkout', '/login', '/signup', '/forgot-password', '/reset-password', '/p/', '/review/', '/booking/', '/offline'];

export function robotsTxt(open: boolean, origin: string): string {
  if (!open) return 'User-agent: *\nDisallow: /\n';
  return `User-agent: *\nAllow: /\n${PRIVATE.map((p) => `Disallow: ${p}`).join('\n')}\n\nSitemap: ${origin}/sitemap.xml\n`;
}

/** Pages every site has: Home, the maker, the menus, the request form and the policies. */
const FIXED = ['/', '/maker', '/menus', '/custom', '/shipping', '/returns', '/terms', '/privacy', '/accessibility'];

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Every public address: the fixed pages, published pages of the owner's own, public menus and pieces. */
/** `orderPolicies` false: orders are taken by message, so there is no /shipping or /returns (lib/legal.ts). */
export async function sitemapPaths(db: D1Database, opts: { classes?: boolean; orderPolicies?: boolean } = {}, env: Env = process.env as Env): Promise<string[]> {
  const all = async (sql: string) => ((await db.prepare(sql).all<{ slug: string }>().catch(() => ({ results: [] as { slug: string }[] }))).results ?? []).map((r) => r.slug);
  const [pages, menus, pieces, classes] = await Promise.all([
    all(`SELECT slug FROM site_pages WHERE slug IS NOT NULL AND published IS NOT NULL ORDER BY created_at, key`),
    all(`SELECT slug FROM menus WHERE status != 'draft' ORDER BY id`),
    all(`SELECT p.slug FROM products p JOIN menus m ON m.id = p.menu_id
          WHERE p.visible = 1 AND p.archived_at IS NULL AND p.private_token IS NULL AND m.status != 'draft' ORDER BY p.id`),
    opts.classes ? all(`SELECT slug FROM classes WHERE visible = 1 AND archived_at IS NULL ORDER BY id`) : Promise.resolve([] as string[]),
  ]);
  const ok = (s: string) => /^[a-z0-9][a-z0-9-]*$/.test(s);
  // A trial holds back the policies still written for the first site (lib/preview.ts).
  const heldBack = isTrial(env) ? ['/shipping', '/returns', '/terms', '/accessibility'] : [];
  const fixed = FIXED.filter((p) => !heldBack.includes(p) && !(opts.orderPolicies === false && ORDER_POLICY_PATHS.includes(p)));
  return [...fixed, ...pages.filter(ok).map((s) => `/${s}`), ...menus.filter(ok).map((s) => `/menus/${s}`), ...pieces.filter(ok).map((s) => `/piece/${s}`), ...(opts.classes ? ['/classes', ...classes.filter(ok).map((s) => `/classes/${s}`)] : [])];
}

export function sitemapXml(origin: string, paths: string[]): string {
  const urls = paths.map((p) => `  <url><loc>${esc(origin + p)}</loc></url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}
