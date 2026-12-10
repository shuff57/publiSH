// publiSH's own site and its template demos. The Worker "publish-demo" runs this build with
// SITE=showcase (lib/sites.ts). It has no database, shop or admin. It serves publiSH's pages (/,
// /templates, /pricing, /start: components/showcase/), each template as a sample site
// (/demo/<template>) and its viewer (/demo/<template>/view), and the files those pages load.
// No real site has `showcase`: there /demo is a 404 and /, /pricing, ... are the site's own pages
// (__tests__/showcase.test.ts).
import type { SiteTheme } from './site-theme';
import { loginSiteOrigins } from './publish-login-sites';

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
    // publiSH's own admin, for the platform owner only (lib/publish-owner.ts): exactly the board and its
    // Marketing and Notes tabs, nothing else under /admin/ (the hosted sites' admin pages are not publiSH's). Not in the sitemap.
    OWNER_PAGES.has(pathname) ||
    /^\/demo\/[a-z0-9-]+(\/(view|edit|canvas))?\/?$/.test(pathname) ||
    pathname.startsWith('/_next/') ||
    pathname.startsWith('/templates/')
  );
}

/** The invite-only intake page (app/join/page.tsx). */
export const JOIN_PATH = '/join';

/**
 * The invite page (and its POST) is never cached, indexed or referred anywhere: the link that opens it holds a
 * one-time code in its #fragment. Everything else is left as it was.
 */
export function withJoinHeaders(request: Request, res: Response): Response {
  const { pathname } = new URL(request.url);
  if (pathname !== JOIN_PATH && pathname !== '/api/publish/join') return res;
  const out = new Response(res.body, res);
  out.headers.set('cache-control', 'private, no-store');
  out.headers.set('referrer-policy', 'no-referrer');
  out.headers.set('x-robots-tag', 'noindex, nofollow');
  return out;
}

/** publiSH's own admin page (app/(admin)/admin/page.tsx, showcase branch). */
export const OWNER_ADMIN_PATH = '/admin';
/** publiSH's owner-only pages: the board, its Marketing tab (app/(admin)/admin/marketing, components/owner/MarketingBoard.tsx)
 * and its Notes tab (app/(admin)/admin/notes, components/owner/NotesBoard.tsx: clients' notes on their previews). */
export const OWNER_PAGES: ReadonlySet<string> = new Set([OWNER_ADMIN_PATH, '/admin/marketing', '/admin/notes']);
/** The only POSTs it makes: open a hosted site's admin, change a site's trial record, ask Stripe for a link, make a
 * preview password (app/api/publish/owner/preview-password), answer an intake request (app/api/publish/owner/join), add a hand-made site (app/api/publish/owner/site), save the
 * Marketing tab's checklists, notes and switches (app/api/publish/owner/marketing), mark a preview's note done or open
 * again (app/api/publish/owner/notes), add, check or remove a client site's own domain (app/api/publish/owner/domain), and sign out. */
const OWNER_POSTS = new Set(['/api/publish/owner/open', '/api/publish/owner/trial', '/api/publish/owner/billing', '/api/publish/owner/preview-password', '/api/publish/owner/join', '/api/publish/owner/site', '/api/publish/owner/marketing', '/api/publish/owner/notes', '/api/publish/owner/domain', '/api/publish/owner/signout']);

/**
 * The one POST that comes from outside a browser: Stripe's hosting-billing webhook. It carries no session
 * and no Origin header; the route believes it only if Stripe's signature checks out (and answers 503
 * until PUBLISH_STRIPE_WEBHOOK_SECRET is set).
 */
const EXTERNAL_POSTS = new Set(['/api/publish/billing/webhook']);

/** publiSH's own pages (components/showcase/publish-pages.ts). */
const PUBLISH_PATHS = new Set(['/', '/templates', '/pricing', '/start']);

const ORIGIN = 'https://publish.lefthanddev.com';

/** For search engines: publiSH's own pages. The demos and viewers say noindex themselves. */
export function showcaseRobots(): string {
  return `User-agent: *\nAllow: /\n\nSitemap: ${ORIGIN}/sitemap.xml\n`;
}

export function showcaseSitemap(): string {
  const urls = [...PUBLISH_PATHS].map((p) => `  <url><loc>${ORIGIN}${p === '/' ? '/' : p}</loc></url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

/**
 * Cloudflare's visitor counts (Web Analytics: no cookies, no personal data) are added to
 * lefthanddev.com pages by Cloudflare. Every site's Content-Security-Policy blocks them; publiSH's own
 * site allows them (decided 2026-12-05). Real sites keep theirs, so their privacy policies stay true.
 */
export function withShowcaseAnalytics(res: Response, pathname = ''): Response {
  // Never on the invite page: its address may carry a one-time code for a moment, and its form holds a person's answers.
  if (pathname === JOIN_PATH) return res;
  const csp = res.headers.get('content-security-policy');
  if (!csp) return res;
  const add = (policy: string, directive: string, source: string) =>
    policy.includes(`${directive} `) ? policy.replace(new RegExp(`${directive} ([^;]*)`), (_m, v) => `${directive} ${v} ${source}`) : `${policy}; ${directive} 'self' ${source}`;
  const next = add(add(csp, 'script-src', 'https://static.cloudflareinsights.com'), 'connect-src', 'https://cloudflareinsights.com');
  const out = new Response(res.body, res);
  out.headers.set('content-security-policy', next);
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
export function withOwnerAdminHeaders(request: Request, res: Response, env: { PUBLISH_LOGIN_SITES?: unknown } = {}): Response {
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
    const sites = loginSiteOrigins(env);
    if (sites.length) next = add(next, 'form-action', sites);
    out.headers.set('content-security-policy', next);
  }
  return out;
}

/** For custom-worker.js on a showcase Worker: null lets the request through. */
export function showcaseGate(request: Request): Response | null {
  const { pathname } = new URL(request.url);
  // The editor sandbox's Ask AI (app/api/sandbox/ai), the login page's password step
  // (app/api/publish/login) and the invite-only intake (app/api/publish/join) are the only things that take a public POST.
  if (request.method === 'POST' && (pathname === '/api/sandbox/ai' || pathname === '/api/publish/login' || pathname === '/api/publish/join' || OWNER_POSTS.has(pathname) || EXTERNAL_POSTS.has(pathname))) return null;
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Not allowed', { status: 405 });
  if (pathname === '/robots.txt') return new Response(showcaseRobots(), { headers: { 'content-type': 'text/plain; charset=utf-8' } });
  if (pathname === '/sitemap.xml') return new Response(showcaseSitemap(), { headers: { 'content-type': 'application/xml; charset=utf-8' } });
  if (showcaseAllows(pathname)) return null;
  // A demo page prefetching one of the sample site's links (pages the demo does not have): nothing.
  if (request.headers.has('rsc')) return new Response(null, { status: 204 });
  return Response.redirect(PUBLISH_GALLERY, 302);
}

/**
 * The look the simple templates are shown in on the demos. The simple templates keep the site's own
 * style, but the demo Worker has no site style, and the platform default is 4U3D's.
 */
export const NEUTRAL_LOOK: SiteTheme = { palette: 'paper', accent: null, fonts: 'modern', buttons: 'soft' };

/** publiSH's own pages: Left Hand Dev's look, light or dark with the visitor's device. */
export const SHOWCASE_THEME: SiteTheme = { palette: 'lhd', accent: null, fonts: 'lhd', buttons: 'pill' };
