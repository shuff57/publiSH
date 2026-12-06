// publiSH's own site and its template demos. The Worker "publish-demo" runs this build with
// SITE=showcase (lib/sites.ts). It has no database, shop or admin. It serves publiSH's pages (/,
// /templates, /pricing, /start: components/showcase/), each template as a sample site
// (/demo/<template>) and its viewer (/demo/<template>/view), and the files those pages load.
// No real site has `showcase`: there /demo is a 404 and /, /pricing, ... are the site's own pages
// (__tests__/showcase.test.ts).
import type { SiteTheme } from './site-theme';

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
    /^\/demo\/[a-z0-9-]+(\/(view|edit|canvas))?\/?$/.test(pathname) ||
    pathname.startsWith('/_next/') ||
    pathname.startsWith('/templates/')
  );
}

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
export function withShowcaseAnalytics(res: Response): Response {
  const csp = res.headers.get('content-security-policy');
  if (!csp) return res;
  const add = (policy: string, directive: string, source: string) =>
    policy.includes(`${directive} `) ? policy.replace(new RegExp(`${directive} ([^;]*)`), (_m, v) => `${directive} ${v} ${source}`) : `${policy}; ${directive} 'self' ${source}`;
  const next = add(add(csp, 'script-src', 'https://static.cloudflareinsights.com'), 'connect-src', 'https://cloudflareinsights.com');
  const out = new Response(res.body, res);
  out.headers.set('content-security-policy', next);
  return out;
}

/** For custom-worker.js on a showcase Worker: null lets the request through. */
export function showcaseGate(request: Request): Response | null {
  const { pathname } = new URL(request.url);
  // The editor sandbox's Ask AI (app/api/sandbox/ai) is the only thing that takes a POST.
  if (request.method === 'POST' && pathname === '/api/sandbox/ai') return null;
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
