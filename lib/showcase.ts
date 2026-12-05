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
    /^\/demo\/[a-z0-9-]+(\/view)?\/?$/.test(pathname) ||
    pathname.startsWith('/_next/') ||
    pathname.startsWith('/templates/')
  );
}

/** publiSH's own pages (components/showcase/publish-pages.ts). */
const PUBLISH_PATHS = new Set(['/', '/templates', '/pricing', '/start']);

/** For custom-worker.js on a showcase Worker: null lets the request through. */
export function showcaseGate(request: Request): Response | null {
  const { pathname } = new URL(request.url);
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Not allowed', { status: 405 });
  if (showcaseAllows(pathname)) return null;
  // A demo page prefetching one of the sample site's links (pages the demo does not have): nothing.
  if (request.headers.has('rsc')) return new Response(null, { status: 204 });
  return Response.redirect(PUBLISH_GALLERY, 302);
}

/**
 * The look the simple templates are shown in on the demos. The simple templates keep the site's own
 * style, but the demo Worker has no site style, and the platform default is 3D4U's.
 */
export const NEUTRAL_LOOK: SiteTheme = { palette: 'paper', accent: null, fonts: 'modern', buttons: 'soft' };

/** publiSH's own pages: Left Hand Dev's look, light or dark with the visitor's device. */
export const SHOWCASE_THEME: SiteTheme = { palette: 'lhd', accent: null, fonts: 'lhd', buttons: 'pill' };
