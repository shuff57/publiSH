// publiSH's own site and its template demos. The Worker "publish-demo" runs this build with
// SITE=showcase (lib/sites.ts). It has no database, shop or admin. It serves publiSH's pages (/,
// /templates, /pricing, /start: components/showcase/), each template as a sample site
// (/demo/<template>) and its viewer (/demo/<template>/view), and the files those pages load.
// No real site has `showcase`: there /demo is a 404 and /, /pricing, ... are the site's own pages
// (__tests__/showcase.test.ts).
import { SELLING_PATH } from './selling-auth';
import type { SiteTheme } from './site-theme';
import { loginSiteOrigins, type ProvisionedSite } from './publish-login-sites';
import { aiCrawlerGroups, aiCrawlerRefusal, isAiTrainingCrawler } from './ai-crawlers';
import { MAKERS_MENU_MIN, MAKER_PAGE, MARKET_PATHS, makerPath } from './market-crafts';
import { CREDITS_PATH } from './signed-credits';
import { DOMAIN_CONNECT_RETURN } from './shop-domain-types';
import { CLOUDFLARE_DOMAIN_CALLBACK, CLOUDFLARE_DOMAIN_LAUNCH } from './shop-domain-cloudflare-oauth';
import { isMarketShopPage, MARKET_SHOP, MARKET_SHOP_POSTS, SHOP_CART, STRIPE_CHECKOUT_ORIGIN, STRIPE_ONBOARDING_ORIGINS } from './market-shop-pilot';

/** Where anything else goes: publiSH's Templates page. */
export const PUBLISH_GALLERY = 'https://publish.lefthanddev.com/templates';

/**
 * What a showcase Worker answers: publiSH's own pages, the demos and their viewer, and the Next files
 * and template pictures they load. Everything else, including /admin, /api, /login and the shop, is a
 * redirect.
 */
export function showcaseAllows(pathname: string): boolean {
  return (
    PUBLISH_PATHS.has(pathname.replace(/(.)\/$/, '$1')) ||
    // The makers directory (lib/market.ts, app/makers): its list, about and craft pages, and each listed maker's page.
    MARKET_PAGES.has(pathname.replace(/(.)\/$/, '$1')) ||
    MAKER_PAGE.test(pathname.replace(/(.)\/$/, '$1')) ||
    isMarketShopPage(pathname) ||
    // Free link cards (lib/market-cards.ts): ask for a sign-in link, use it, edit your card, and the card photos
    // (served from publiSH's own R2). Never cached or indexed (withJoinHeaders), and not in the sitemap: a listed
    // card's public page is its /makers/m/<slug>.
    CARD_PAGES.has(pathname) ||
    CARD_PHOTO.test(pathname) ||
    // A hosted seller's piece photo on a "Made together" credit, kept by publiSH (lib/credit-photos.ts): public only
    // while the credit shows (app/makers/credit-photo/[id]).
    CREDIT_PHOTO.test(pathname) ||
    // The makers' collab board (lib/collab.ts, app/makers/collab): for signed-in approved makers only. Never in the
    // sitemap and never indexed (withCollabHeaders); a visitor who isn't an approved maker gets only a sign-in prompt.
    isCollabPath(pathname) ||
    // The one login page for hosted sites' owners (lib/publish-login.ts); not in the sitemap.
    pathname === '/login' ||
    // The invite-only intake (lib/join.ts, app/join): the invite code is in the link's #fragment, never in the path. Not in the sitemap.
    pathname === '/join' ||
    // What this site collects (app/privacy/page.tsx PlatformPrivacy).
    pathname === '/privacy' ||
    // The hosting terms (lib/hosting-terms.ts): the page itself answers 404 to everyone but the signed-in
    // owner until every choice in them is made and PUBLISH_TERMS is "live". Not in the sitemap.
    pathname === '/terms' ||
    // ...and the two GET endpoints of its "Log in with LeftHandDev" (lib/publish-lhd.ts).
    pathname === '/api/publish/login/start' ||
    pathname === '/api/publish/login/callback' ||
    // A free-trial site asking whether it should still show (lib/trial-state.ts): one word, no secrets.
    pathname === '/api/publish/trial-status' ||
    // The publish-domains forwarder asking which site a client's own domain belongs to (app/api/publish/domain-site).
    pathname === '/api/publish/domain-site' ||
    (pathname.startsWith(`${DOMAIN_CONNECT_RETURN}/`) && !pathname.slice(DOMAIN_CONNECT_RETURN.length + 1).includes('/')) ||
    pathname === CLOUDFLARE_DOMAIN_CALLBACK ||
    // A client site asking for its own Marketing add-ons (app/api/publish/marketing-flags): answered only when signed
    // with that site's own report key (lib/signed-flags.ts). Not an owner route: it has no owner session.
    pathname === '/api/publish/marketing-flags' ||
    // A hosted site asking for its "Made together" credits (app/api/publish/credits): answered only when signed with that
    // site's own report key (lib/signed-credits.ts).
    pathname === CREDITS_PATH ||
    // The SEO tracking job asking for the month's list (app/api/publish/seo-targets): answered only when signed with the
    // job's key (lib/signed-seo-targets.ts).
    pathname === '/api/publish/seo-targets' ||
    // A client site asking for its SEO tracking month, for Admin → Report (app/api/publish/seo-report): answered only when
    // signed with that site's own SEO report key (lib/signed-seo-report.ts).
    pathname === '/api/publish/seo-report' ||
    // A client site asking for its Google Search Console month (app/api/publish/search-report): answered only when signed
    // with that site's own search report key (lib/signed-search-report.ts).
    pathname === '/api/publish/search-report' ||
    // publiSH's own admin, for the platform owner only (lib/publish-owner.ts): exactly the board and its
    // Marketing, Notes and Policies tabs, nothing else under /admin/ (the hosted sites' admin pages are not publiSH's). Not in the sitemap.
    OWNER_PAGES.has(pathname) ||
    /^\/demo\/[a-z0-9-]+(\/(view|edit|canvas))?\/?$/.test(pathname) ||
    pathname.startsWith('/_next/') ||
    pathname.startsWith('/templates/')
  );
}

/** The invite-only intake page (app/join/page.tsx). */
export const JOIN_PATH = '/join';

/** The free link card's pages (app/makers/new, signin, card), and the makers' "Made together" credits (app/makers/credits). */
export const CARD_PAGES: ReadonlySet<string> = new Set(['/makers/new', '/makers/signin', '/makers/card', '/makers/credits']);
/** A card photo (app/makers/photo/[...key], lib/market-cards.ts isCardPhotoKey). */
const CARD_PHOTO = /^\/makers\/photo\/cards\/[a-f0-9]{24}\/[a-f0-9]{24}\.(jpg|png|webp)$/;
/** A "Made together" credit's kept photo (app/makers/credit-photo/[id], lib/credit-photos.ts). */
const CREDIT_PHOTO = /^\/makers\/credit-photo\/\d{1,12}$/;
/**
 * The card maker's POSTs (app/api/publish/card): ask for a sign-in link, use it, save the card, add a photo, bring
 * pieces in from Etsy, delete the card, sign out. Each checks its own session and origin.
 */
export const CARD_POSTS: ReadonlySet<string> = new Set([
  '/api/publish/card/link',
  '/api/publish/card/signin',
  '/api/publish/card',
  '/api/publish/card/photo',
  '/api/publish/card/etsy',
  '/api/publish/card/delete',
  '/api/publish/card/signout',
  // Ask for, answer or remove a "Made together" credit (lib/credits.ts).
  '/api/publish/card/credit',
]);
/** Pages and answers that hold a sign-in token, a card maker's own card or their address: never cached or indexed. */
const PRIVATE_PATHS: ReadonlySet<string> = new Set([JOIN_PATH, '/api/publish/join', ...CARD_PAGES, ...CARD_POSTS]);

/**
 * The invite page (and its POST) and the free card's pages and POSTs are never cached, indexed or referred anywhere:
 * the links that open them hold a one-time code in their #fragment, and the card pages show a maker's own card.
 * Everything else is left as it was.
 */
export function withJoinHeaders(request: Request, res: Response): Response {
  const { pathname } = new URL(request.url);
  const shop = isMarketShopPage(pathname) || MARKET_SHOP_POSTS.has(pathname);
  if (!PRIVATE_PATHS.has(pathname) && !shop) return res;
  const out = new Response(res.body, res);
  out.headers.set('cache-control', 'private, no-store');
  // The card pages post forms to publiSH itself, and their routes check the Origin header: under no-referrer a
  // browser sends "Origin: null" on a form POST. same-origin still tells no other site anything, and a #fragment
  // (where the sign-in token is) is never sent in a Referer.
  out.headers.set('referrer-policy', shop || CARD_PAGES.has(pathname) || CARD_POSTS.has(pathname) ? 'same-origin' : 'no-referrer');
  const page = pathname.replace(/\/$/, '');
  // Links to these pages use document navigation so Stripe forms receive the destination's CSP.
  const stripeOrigins = page === SHOP_CART ? [STRIPE_CHECKOUT_ORIGIN] : page === MARKET_SHOP ? STRIPE_ONBOARDING_ORIGINS : null;
  const csp = out.headers.get('content-security-policy');
  if (stripeOrigins && csp) {
    out.headers.set('content-security-policy', csp.replace(/(form-action [^;]*)/, (_match, action) => [action, ...stripeOrigins].join(' ')));
  }
  out.headers.set('x-robots-tag', 'noindex, nofollow');
  return out;
}

/** The collab board's pages (app/makers/collab): the board and one post. Kept out of MARKET_PAGES (no sitemap, no wider img-src). */
export const COLLAB_PATH = '/makers/collab';
const COLLAB_PAGE = /^\/makers\/collab(\/p\/[1-9][0-9]{0,11})?$/;
/** A post's one photo, served only to signed-in approved makers (app/api/makers/collab/photo/[id]). */
const COLLAB_PHOTO = /^\/api\/makers\/collab\/photo\/[1-9][0-9]{0,11}$/;
/** The board's only POST: post, edit, close, delete, report and reply (app/api/makers/collab). Same-origin and signed in. */
export const COLLAB_POST = '/api/makers/collab';

/** A GET the collab board answers: its pages and its gated photos. */
export function isCollabPath(pathname: string): boolean {
  const p = pathname.replace(/(.)\/$/, '$1');
  return COLLAB_PAGE.test(p) || COLLAB_PHOTO.test(p);
}

/** Everything the board answers is private: never cached, never indexed, no referrer sent onward. */
export function withCollabHeaders(request: Request, res: Response): Response {
  const { pathname } = new URL(request.url);
  if (!isCollabPath(pathname) && pathname !== COLLAB_POST) return res;
  const out = new Response(res.body, res);
  out.headers.set('cache-control', 'private, no-store');
  out.headers.set('referrer-policy', 'same-origin');
  out.headers.set('x-robots-tag', 'noindex, nofollow');
  return out;
}

/** publiSH's own admin page (app/(admin)/admin/page.tsx, showcase branch). */
export const OWNER_ADMIN_PATH = '/admin';
/** publiSH's owner-only pages: the board, its Marketing tab (app/(admin)/admin/marketing, components/owner/MarketingBoard.tsx)
 * its Notes tab (app/(admin)/admin/notes, components/owner/NotesBoard.tsx: clients' notes on their previews) and its
 * Policies tab (app/(admin)/admin/policies, components/owner/PolicyLocksBoard.tsx: each site's policy wording and lock) and
 * its Makers tab (app/(admin)/admin/makers, components/owner/MakersBoard.tsx: approve or hide each maker on the directory) and
 * its Collab tab (app/(admin)/admin/collab, components/owner/CollabBoard.tsx: reported posts and blocked makers). */
export const OWNER_PAGES: ReadonlySet<string> = new Set([OWNER_ADMIN_PATH, '/admin/marketing', '/admin/notes', '/admin/policies', '/admin/makers', '/admin/collab']);
/** The only POSTs it makes: open a hosted site's admin, change a site's trial record, ask Stripe for a link, make a
 * preview password (app/api/publish/owner/preview-password), check one site's answer again (app/api/publish/owner/reach), answer an intake request (app/api/publish/owner/join), add a hand-made site (app/api/publish/owner/site), save the
 * Marketing tab's report switches, add-ons, client details, minutes log and hourly rate (app/api/publish/owner/marketing), mark a preview's note done or open
 * again (app/api/publish/owner/notes), add, check or remove a client site's own domain (app/api/publish/owner/domain), save a client site's mail domain and its
 * "Move their mail here" tick (app/api/publish/owner/mail), lock a site's policy wording (app/api/publish/owner/policy-lock),
 * approve or hide a maker on the directory (app/api/publish/owner/makers), restore or delete a reported collab post and
 * block or unblock a maker from the collab board (app/api/publish/owner/collab), and sign out. */
const OWNER_POSTS = new Set(['/api/publish/owner/open', '/api/publish/owner/trial', '/api/publish/owner/billing', '/api/publish/owner/preview-password', '/api/publish/owner/reach', '/api/publish/owner/join', '/api/publish/owner/site', '/api/publish/owner/marketing', '/api/publish/owner/notes', '/api/publish/owner/domain', '/api/publish/owner/mail', '/api/publish/owner/search', '/api/publish/owner/policy-lock', '/api/publish/owner/makers', '/api/publish/owner/collab', '/api/publish/owner/signout']);

/**
 * The POSTs that come from outside a browser. They carry no session and no Origin header, and each route believes a
 * request only when its own signature checks out:
 * - Stripe's hosting-billing webhook (Stripe's signature; 503 until PUBLISH_STRIPE_WEBHOOK_SECRET is set);
 * - the setup-call script sending ONE site's mail records (app/api/publish/mail-records, lib/signed-mail-records.ts:
 *   that site's own key; 503 until PUBLISH_MAIL_SECRET is set). Not an owner POST: it has no owner session;
 * - a hosted site's "Refresh now" for its makers directory card (app/api/publish/market-refresh, lib/signed-market.ts:
 *   that site's own key). It carries no data; publiSH only pulls that site again;
 * - a hosted site asking a maker for a "Made together" credit, or removing one (app/api/publish/credits,
 *   lib/signed-credits.ts: that site's own key);
 * - the SEO tracking job's monthly results for one client (app/api/publish/seo-results, lib/signed-seo-results.ts: that
 *   site's own key; 503 until PUBLISH_SEO_SECRET is set). Stored only for a client with SEO tracking ticked.
 * - a hosted site saying its owner switched selling on or off (app/api/publish/selling, lib/selling-auth.ts: that
 *   site's own key).
 */
const EXTERNAL_POSTS = new Set(['/api/publish/billing/webhook', '/api/publish/mail-records', '/api/publish/shop-domain', '/api/publish/market-refresh', '/api/publish/seo-results', CREDITS_PATH, SELLING_PATH]);

/** publiSH's own pages (components/showcase/publish-pages.ts). */
export const HOSTED_SITES_SLUG = 'hosted-sites';
export const HOSTED_SITES_PATH = `/${HOSTED_SITES_SLUG}`;
const PUBLISH_PATHS = new Set(['/', '/templates', '/pricing', '/start', HOSTED_SITES_PATH]);
/** The makers directory's fixed pages (lib/market-crafts.ts). Kept apart from PUBLISH_PATHS: they are not Try it pages. */
const MARKET_PAGES: ReadonlySet<string> = new Set(MARKET_PATHS);

const ORIGIN = 'https://publish.lefthanddev.com';

/**
 * Everything of the makers directory: its pages, crafts, makers' pages, about, join, the cards and their photos, the
 * credit photos and the collab board (and its photos under /api/makers). AI training crawlers are always kept off these
 * (owner, 2026-12-13): /makers/join promises makers their work isn't training data, whatever any setting says.
 */
export const MAKERS_PREFIXES = ['/makers', '/api/makers'] as const;

/**
 * Whether a path is under the makers directory (MAKERS_PREFIXES), read as a prefix the way robots.txt reads
 * `Disallow: /makers`. Decoded and in any case first, so /%6Dakers or /Makers is no way round it.
 */
export function isMakersPath(pathname: string): boolean {
  let p = pathname;
  try {
    p = decodeURIComponent(pathname);
  } catch {
    // A broken escape: checked as it came.
  }
  p = p.toLowerCase();
  return MAKERS_PREFIXES.some((m) => p.startsWith(m));
}

/**
 * For search engines: publiSH's own pages. The demos and viewers say noindex themselves. AI search bots are welcome
 * everywhere, and so are AI training crawlers on publiSH's own pages; the makers directory is closed to them
 * (lib/ai-crawlers.ts).
 */
export function showcaseRobots(): string {
  return `User-agent: *\nAllow: /\n\n${aiCrawlerGroups(MAKERS_PREFIXES)}\n\nSitemap: ${ORIGIN}/sitemap.xml\n`;
}

/**
 * publiSH's own pages, the makers directory's pages, and each listed maker's page (`makers`: their slugs, from the D1).
 * While fewer than MAKERS_MENU_MIN makers are listed the directory itself (its list, about and craft pages) is left out,
 * as it is from the menu; the join page stays, so people can still be invited in.
 */
export function showcaseSitemap(makers: readonly string[] = []): string {
  const listed = makers.filter((m) => /^[a-z0-9-]{1,63}$/.test(m));
  const market = listed.length >= MAKERS_MENU_MIN ? [...MARKET_PAGES] : [...MARKET_PAGES].filter((p) => p === '/makers/join');
  const paths = [...PUBLISH_PATHS, ...market, ...listed.map(makerPath)];
  const urls = paths.map((p) => `  <url><loc>${ORIGIN}${p === '/' ? '/' : p}</loc></url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

/**
 * Cloudflare's visitor counts (Web Analytics: no cookies, no personal data) are added to
 * lefthanddev.com pages by Cloudflare. Every site's Content-Security-Policy blocks them; publiSH's own
 * site allows them (decided 2026-12-05). Real sites keep theirs, so their privacy policies stay true.
 */
export function withShowcaseAnalytics(res: Response, pathname = ''): Response {
  // Never on the invite page or the card pages: their address may carry a one-time code for a moment, and their forms
  // hold a person's answers.
  if (pathname === JOIN_PATH || CARD_PAGES.has(pathname)) return res;
  const csp = res.headers.get('content-security-policy');
  if (!csp) return res;
  const add = (policy: string, directive: string, source: string) =>
    policy.includes(`${directive} `) ? policy.replace(new RegExp(`${directive} ([^;]*)`), (_m, v) => `${directive} ${v} ${source}`) : `${policy}; ${directive} 'self' ${source}`;
  const next = add(add(csp, 'script-src', 'https://static.cloudflareinsights.com'), 'connect-src', 'https://cloudflareinsights.com');
  const out = new Response(res.body, res);
  out.headers.set('content-security-policy', next);
  return out;
}

/**
 * The makers directory's pages show photos straight from each maker's own site (lib/market.ts: nothing is copied),
 * which may be a lefthanddev address or the maker's own domain. On those pages only, img-src also allows any https
 * address. Every other page of publiSH, and every hosted site, keeps its policy as it was ("Made together" credit
 * photos are served by publiSH itself, lib/credit-photos.ts).
 */
export function withMakersImages(request: Request, res: Response): Response {
  const p = new URL(request.url).pathname.replace(/(.)\/$/, '$1');
  if (!MARKET_PAGES.has(p) && !MAKER_PAGE.test(p)) return res;
  const csp = res.headers.get('content-security-policy');
  if (!csp || !/(^|;\s*)img-src /.test(csp)) return res;
  const out = new Response(res.body, res);
  out.headers.set('content-security-policy', csp.replace(/(^|;\s*)img-src ([^;]*)/, (m, pre, v) => (v.split(/\s+/).includes('https:') ? m : `${pre}img-src ${v.trim()} https:`)));
  return out;
}

/** The LeftHandDev app switcher's pinned release (LHD repo switcher/integrity.json, v1.3.0). */
export const LHD_SWITCHER = {
  src: 'https://lefthanddev.com/switcher/v1.3.0.js',
  integrity: 'sha384-7OBZaroyooW1I+kRpTvV7pNNan2JIwgDdNvJjmbmDrzJHlwiXCUx+Z5xu0YOJMqu',
} as const;

/**
 * publiSH's own /admin, /admin/marketing and /admin/notes (owner only): never cached or indexed, and its policy also lets the pinned app
 * switcher script in. "Open admin" is a form POST answered with a redirect to the hosted site's /login,
 * and browsers apply form-action to that redirect too, so on this page form-action also lists every site
 * the owner can open (lib/publish-login-sites.ts, the same list publiSH asks). Every other response, and
 * every hosted site, keeps its policy as it was.
 */
export function withOwnerAdminHeaders(request: Request, res: Response, env: { PUBLISH_LOGIN_SITES?: unknown } = {}, provisioned: readonly ProvisionedSite[] = []): Response {
  if (!OWNER_PAGES.has(new URL(request.url).pathname)) return res;
  const out = new Response(res.body, res);
  out.headers.set('cache-control', 'private, no-store');
  out.headers.set('x-robots-tag', 'noindex, nofollow');
  const csp = out.headers.get('content-security-policy');
  if (csp) {
    const add = (policy: string, directive: string, sources: string[]) => {
      const missing = (have: string) => sources.filter((src) => !have.split(/\s+/).includes(src));
      return new RegExp(`(^|;\\s*)${directive} `).test(policy)
        ? policy.replace(new RegExp(`(^|;\\s*)${directive} ([^;]*)`), (_m, pre, v) => `${pre}${directive} ${[v.trim(), ...missing(v)].join(' ')}`)
        : `${policy}; ${directive} 'self' ${sources.join(' ')}`;
    };
    let next = add(csp, 'script-src', [new URL(LHD_SWITCHER.src).origin]);
    // "Open admin" answers with a redirect to the site, which form-action checks: every site publiSH hands off to,
    // the provisioned ones included (custom-worker.js reads them from the ledger for these pages only).
    const sites = loginSiteOrigins(env, provisioned);
    if (sites.length) next = add(next, 'form-action', sites);
    out.headers.set('content-security-policy', next);
  }
  return out;
}

/** For custom-worker.js on a showcase Worker: null lets the request through. */
export function showcaseGate(request: Request): Response | null {
  const { pathname } = new URL(request.url);
  // AI training crawlers that name themselves never get a makers page, card, photo or collab answer (isMakersPath).
  // publiSH's own pages are open to them. No setting is read: this holds on publiSH's site whatever any setting says.
  const cf = (request as Request & { cf?: { verifiedBotCategory?: unknown } }).cf;
  if (isMakersPath(pathname) && isAiTrainingCrawler(request.headers.get('user-agent'), cf?.verifiedBotCategory)) return aiCrawlerRefusal();
  // The editor sandbox's Ask AI (app/api/sandbox/ai), the login page's password step
  // (app/api/publish/login), the invite-only intake (app/api/publish/join) and the free card's forms
  // (app/api/publish/card) are the only things that take a public POST.
  // The collab board's one POST (app/api/makers/collab) checks its own origin and the maker's sign-in.
  if (request.method === 'POST' && (pathname === '/api/sandbox/ai' || pathname === '/api/publish/login' || pathname === '/api/publish/join' || CARD_POSTS.has(pathname) || MARKET_SHOP_POSTS.has(pathname) || pathname === COLLAB_POST || OWNER_POSTS.has(pathname) || EXTERNAL_POSTS.has(pathname) || pathname === CLOUDFLARE_DOMAIN_LAUNCH)) return null;
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Not allowed', { status: 405 });
  if (pathname === '/robots.txt') return new Response(showcaseRobots(), { headers: { 'content-type': 'text/plain; charset=utf-8' } });
  if (pathname === '/sitemap.xml') return new Response(showcaseSitemap(), { headers: { 'content-type': 'application/xml; charset=utf-8' } });
  if (showcaseAllows(pathname)) return null;
  // A demo page prefetching one of the sample site's links (pages the demo does not have): nothing.
  if (request.headers.has('rsc')) return new Response(null, { status: 204 });
  // A page address nobody serves (a typo, an old link): publiSH's own "Page not found", answered by custom-worker.js
  // through showcaseRequest below, not a redirect to a page the visitor did not ask for.
  if (isUnknownPage(pathname)) return null;
  return Response.redirect(PUBLISH_GALLERY, 302);
}

/**
 * No showcase route has this address: it is the styled 404, never a redirect. Machine addresses (/api, /_next), /demo
 * and the admin keep the redirect to the gallery, as before.
 */
function isUnknownPage(pathname: string): boolean {
  return !showcaseAllows(pathname) && !/^\/(api|_next|demo|admin)(\/|$)/.test(pathname);
}

/** Next draws "Page not found" (app/not-found.tsx, status 404) for any address that is no page; this one is never a page. */
export const SHOWCASE_NOT_FOUND_PATH = '/page-not-found';

/**
 * For custom-worker.js on a showcase Worker, after showcaseGate let the request through: an unknown page address is
 * handed to the app as SHOWCASE_NOT_FOUND_PATH, so the visitor sees the styled 404 at the address they typed (the
 * shop's and the admin's real routes are never run: only their address is dropped). Anything else is the same request.
 */
export function showcaseRequest(request: Request): Request {
  const url = new URL(request.url);
  if ((request.method !== 'GET' && request.method !== 'HEAD') || request.headers.has('rsc') || !isUnknownPage(url.pathname)) return request;
  url.pathname = SHOWCASE_NOT_FOUND_PATH;
  url.search = '';
  return new Request(url, request);
}

/**
 * The look the simple templates are shown in on the demos. The simple templates keep the site's own
 * style, but the demo Worker has no site style, and the platform default is 4U3D's.
 */
export const NEUTRAL_LOOK: SiteTheme = { palette: 'paper', accent: null, fonts: 'modern', buttons: 'soft' };

/** publiSH's own pages: Left Hand Dev's look, light or dark with the visitor's device. */
export const SHOWCASE_THEME: SiteTheme = { palette: 'lhd', accent: null, fonts: 'lhd', buttons: 'pill' };
